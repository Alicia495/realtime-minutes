import asyncio
import tempfile
import os
import ffmpeg
import logging
from fastapi import UploadFile, HTTPException

logger = logging.getLogger(__name__)

async def process_audio_file(file: UploadFile, current_engine: str, moonshine_transcriber, whisper_transcription_engine) -> list[str]:
    """
    Accepts an audio/video file, converts it to 16kHz mono WAV via ffmpeg,
    and transcribes it using the currently loaded engine.
    """
    if current_engine is None:
        raise HTTPException(status_code=503, detail="No transcription model loaded.")

    suffix = os.path.splitext(file.filename)[1] if file.filename else ".audio"
    tmp_in_path = None
    tmp_wav_path = None
    collected_lines: list[str] = []

    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp_in:
            tmp_in.write(await file.read())
            tmp_in_path = tmp_in.name

        # Convert to 16kHz mono WAV using ffmpeg
        tmp_wav_path = tmp_in_path + ".wav"
        try:
            def _run_ffmpeg():
                (
                    ffmpeg
                    .input(tmp_in_path)
                    .output(tmp_wav_path, ar=16000, ac=1, format="wav")
                    .overwrite_output()
                    .run(quiet=True)
                )
            await asyncio.to_thread(_run_ffmpeg)
        except ffmpeg.Error as e:
            logger.error(f"ffmpeg error: {e.stderr}")
            raise HTTPException(status_code=422, detail="音声ファイルの変換に失敗しました。")

        from utils.text_processing import clean_japanese_spaces, split_sentences

        if current_engine == "moonshine":
            from moonshine_voice import TranscriptEventListener
            class FileListener(TranscriptEventListener):
                def on_line_completed(self, event):
                    text = clean_japanese_spaces(event.line.text.strip())
                    if text:
                        sentences, trailing = split_sentences(text)
                        collected_lines.extend(sentences)
                        if trailing:
                            collected_lines.append(trailing)
            
            # We don't want to mess up the global transcriber state if it's currently streaming
            file_transcriber = moonshine_transcriber
            file_transcriber.add_listener(FileListener())
            
            from moonshine_voice import load_wav_file
            def _run_transcribe():
                audio_data, sample_rate = load_wav_file(tmp_wav_path)
                file_transcriber.transcribe_without_streaming(audio_data, sample_rate)
            await asyncio.to_thread(_run_transcribe)
            
        elif current_engine == "whisper":
            from whisperlivekit import AudioProcessor
            audio_processor = AudioProcessor(transcription_engine=whisper_transcription_engine)
            results_generator = await audio_processor.create_tasks()
            
            # Start consumer task
            async def consume_results():
                nonlocal collected_lines
                async for response in results_generator:
                    data = response.to_dict()
                    lines = data.get("lines", [])
                    if lines:
                        new_lines = []
                        for line in lines:
                            txt = line.get("text", "") if isinstance(line, dict) else str(line)
                            txt = clean_japanese_spaces(txt.strip())
                            if txt:
                                new_lines.append(txt)
                        if len(new_lines) >= len(collected_lines):
                            collected_lines = new_lines
                            
            consumer_task = asyncio.create_task(consume_results())
            
            # Read and send audio data to the processor 
            with open(tmp_wav_path, "rb") as f:
                f.read(44) # skip wav header
                while True:
                    chunk = f.read(4096)
                    if not chunk:
                        break
                    await audio_processor.process_audio(chunk)
            
            await audio_processor.process_audio(b"")
            await consumer_task
            await audio_processor.cleanup()

        logger.info(f"File transcription completed: {len(collected_lines)} lines")
        return collected_lines

    finally:
        for path in [tmp_in_path, tmp_wav_path]:
            try:
                if path and os.path.exists(path):
                    os.remove(path)
            except Exception:
                pass
