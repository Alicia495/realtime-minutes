import asyncio
import logging
import struct
import subprocess
import tempfile
import os
import re
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import litellm
import ffmpeg
import sys
import threading

from moonshine_voice import Transcriber, TranscriptEventListener
from moonshine_voice.moonshine_api import ModelArch

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logging.getLogger().setLevel(logging.WARNING)
logger = logging.getLogger(__name__)
logger.setLevel(logging.DEBUG)


def clean_japanese_spaces(text: str) -> str:
    if not text:
        return text
    # Remove spaces between CJK characters (Hiragana, Katakana, Kanji, Fullwidth)
    return re.sub(r'(?<=[\u3040-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])\s+(?=[\u3040-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])', '', text)


def split_sentences(text: str) -> tuple[list[str], str]:
    if not text:
        return [], ""
    
    # First, split into individual sentences by punctuation while keeping it
    parts = re.split(r'([。！？!?])', text)
    all_sentences = []
    for i in range(0, len(parts) - 1, 2):
        all_sentences.append(parts[i] + parts[i+1])
    
    trailing = parts[-1] if len(parts) % 2 == 1 else ""
    
    finalized = []
    temp_chunk = ""
    sentence_count = 0
    
    for s in all_sentences:
        # Group sentences until we hit 3 or adding the next one exceeds 100 chars
        if temp_chunk and (len(temp_chunk) + len(s) > 100 or sentence_count >= 3):
            finalized.append(temp_chunk)
            temp_chunk = s
            sentence_count = 1
        else:
            temp_chunk += s
            sentence_count += 1
            
    # Combine remaining chunk with trailing text
    total_remaining = temp_chunk + trailing
    
    # If the combined remaining text is >= 50 chars, force split it even without punctuation
    while len(total_remaining) >= 100:
        finalized.append(total_remaining[:100])
        total_remaining = total_remaining[100:]
        
    return finalized, total_remaining


# Common Whisper hallucinations in Japanese
WHISPER_HALLUCINATIONS = [
    "ご視聴ありがとうございました",
    "ご視聴ありがとうございます",
    "チャンネル登録",
    "高評価",
    "ベルマーク",
    "お疲れ様でした",
    "ありがとうございました",
    "ご視聴の皆様",
    "最後までご視聴いただき",
    "視聴者の皆様",
    "ご視聴頂きありがとうございます",
    "ご覧いただきありがとうございます",
]

def is_hallucination(text: str, history: list) -> bool:
    """
    Detects if a segment is a likely Whisper hallucination.
    """
    if not text:
        return True
    
    clean_text = text.strip()
    
    # 1. Blacklist check
    for black in WHISPER_HALLUCINATIONS:
        if black in clean_text:
            return True
            
    # 2. Short repetition check (e.g. "はい はい はい")
    # Split by spaces or just look for repeated Japanese words
    words = clean_text.split()
    if len(words) >= 3 and len(set(words)) == 1 and len(words[0]) <= 3:
        return True
        
    # 3. Sequential identical segments (if same segment appears 3 times in a row)
    if history and len(history) >= 2:
        last_texts = [h.get("original", "") for h in history[-2:]]
        if all(t == clean_text for t in last_texts) and len(clean_text) <= 10:
            return True
            
    return False


def get_new_text(full_text: str, already_finalized: str) -> str:
    """
    Finds the truly new part of full_text by comparing it against already_finalized.
    Uses SequenceMatcher to robustly find the overlap even if the engine 
    has prepended words or modified the middle slightly.
    """
    if not already_finalized:
        return full_text
    
    # Check if it already starts with everything we finalized
    if full_text.startswith(already_finalized):
        return full_text[len(already_finalized):]
    
    # If already_finalized ends with full_text (engine corrected/shortened), no new text
    if already_finalized.endswith(full_text):
        return ""
        
    # Check for perfect suffix-prefix continuation
    max_check = min(len(already_finalized), len(full_text))
    
    for i in range(max_check, 0, -1):
        if full_text.startswith(already_finalized[-i:]):
            return full_text[i:]
            
    # If no strict suffix-prefix overlap, the engine might have prepended/modified text.
    # We find the longest common substring between the recent past and the new text.
    import difflib
    check_len = min(len(already_finalized), 200)
    prev_tail = already_finalized[-check_len:]
    
    sm = difflib.SequenceMatcher(None, prev_tail, full_text)
    match = sm.find_longest_match(0, len(prev_tail), 0, len(full_text))
    
    # If the overlap is significant (e.g., at least 5 chars), consider it an alignment point.
    # The new text is whatever comes AFTER this overlap in the new string.
    if match.size >= 5:
        match_end_in_full = match.b + match.size
        return full_text[match_end_in_full:]
            
    return full_text




# Shared transcriber state
current_engine: str = None  # "moonshine" or "whisper"
moonshine_transcriber: Transcriber = None
moonshine_model_path: str = None
moonshine_model_arch: ModelArch = None

# Whisper state
whisper_transcription_engine = None
whisper_config = None


def _get_moonshine_model_info() -> tuple[str, int]:
    """Run the moonshine download command to get cached model path and arch."""
    result = subprocess.run(
        ["python", "-m", "moonshine_voice.download", "--language", "ja"],
        capture_output=True, text=True
    )
    output = result.stdout + result.stderr
    model_path = None
    model_arch = None
    for line in output.splitlines():
        if "Downloaded model path:" in line:
            model_path = line.split("Downloaded model path:")[-1].strip()
        elif "Model arch:" in line:
            model_arch = int(line.split("Model arch:")[-1].strip())
    if model_path is None or model_arch is None:
        raise RuntimeError(f"Failed to get Moonshine model info. Output:\n{output}")
    return model_path, ModelArch(model_arch)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global moonshine_model_path, moonshine_model_arch, whisper_config

    logger.info("Initializing server state (models are not loaded yet)...")
    try:
        moonshine_model_path, moonshine_model_arch = _get_moonshine_model_info()
    except Exception as e:
        logger.warning(f"Failed to get Moonshine model info: {e}")

    # Set sys.argv for parse_args for Whisper
    sys.argv = [
        "main",
        "--model", "large-v3",
        "--language", "ja", # Changed from 'auto' to 'ja'
        "--pcm-input",
        "--buffer_trimming_sec", "3",
        "--backend-policy", "1",
        "--buffer_trimming", "segment",
    ]
    try:
        from whisperlivekit import parse_args
        whisper_config = parse_args()
    except ImportError:
        logger.warning("whisperlivekit could not be imported.")
        
    yield


app = FastAPI(lifespan=lifespan)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class GenerateRequest(BaseModel):
    text: str
    previous_minutes: str = ""
    last_ai_minutes: str = ""
    ollama_url: str = "http://192.168.0.156:11434"
    model: str = "ollama/gemma3:27b"
    minutes_template: str = """以下のテキストの内容を要約し、議事録の形式でまとめてください。

【テキスト】
{text}"""

DEFAULT_CORRECTION_TEMPLATE = """以下のテキストは音声認識システムによって書き起こされたものです。
一部に同音異義語の誤変換や、聞き間違いが含まれている可能性があります。
文脈から正しい単語を推測し、文章を自然な日本語に補正してください。
※補正後の文章のみを出力し、説明などは含めないでください。

【テキスト】
{text}"""


@app.get("/")
def read_root():
    return {"status": "ok", "message": "Real-time Minutes API is running", "current_engine": current_engine}

@app.get("/api/status")
def get_status():
    return {"status": "ok", "current_engine": current_engine}

class LoadModelRequest(BaseModel):
    engine: str  # "moonshine" or "whisper"

model_load_lock = threading.Lock()

@app.post("/api/load_model")
def load_model(req: LoadModelRequest):
    global current_engine, moonshine_transcriber, whisper_transcription_engine
    
    engine = req.engine.lower()
    if engine not in ["moonshine", "whisper"]:
        raise HTTPException(status_code=400, detail="Invalid engine specified.")
        
    with model_load_lock:
        if current_engine == engine:
            return {"status": "success", "message": f"{engine} is already loaded."}
            
        # Unload current models to free VRAM
        logger.info(f"Unloading current engine: {current_engine}")
        moonshine_transcriber = None
        whisper_transcription_engine = None
        import gc
        gc.collect()
        
        try:
            if engine == "moonshine":
                if moonshine_model_path is None:
                    raise HTTPException(status_code=500, detail="Moonshine model path not initialized.")
                logger.info("Loading Moonshine Voice transcriber (Japanese)...")
                moonshine_transcriber = Transcriber(
                    model_path=moonshine_model_path,
                    model_arch=moonshine_model_arch,
                    options={
                        "max_tokens_per_second": "13.0",
                        "return_audio_data": "false",
                    },
                )
                logger.info("Moonshine Voice transcriber initialized.")
                current_engine = "moonshine"
                
            elif engine == "whisper":
                if whisper_config is None:
                    raise HTTPException(status_code=500, detail="Whisper config not initialized.")
                logger.info("Loading Whisper TranscriptionEngine (large-v3, auto)...")
                from whisperlivekit import TranscriptionEngine
                whisper_transcription_engine = TranscriptionEngine(config=whisper_config)
                logger.info("Whisper TranscriptionEngine initialized.")
                current_engine = "whisper"
                
            return {"status": "success", "message": f"{engine} model loaded successfully."}
        except Exception as e:
            logger.exception(f"Error loading {engine} model:")
            current_engine = None
            raise HTTPException(status_code=500, detail=str(e))


class WhisperConfigRequest(BaseModel):
    language: str
    buffer_trimming_sec: str
    buffer_trimming: str

@app.post("/api/config_whisper")
def config_whisper(req: WhisperConfigRequest):
    global whisper_config, whisper_transcription_engine, current_engine
    try:
        if whisper_config is None:
            # Need to create it first time if not exists
            from whisperlivekit import parse_args
            sys.argv = [
                "main",
                "--model", "large-v3",
                "--language", req.language,
                "--pcm-input",
                "--buffer_trimming_sec", req.buffer_trimming_sec,
                "--backend-policy", "1",
                "--buffer_trimming", req.buffer_trimming,
            ]
            whisper_config = parse_args()
        else:
            whisper_config.language = req.language
            whisper_config.buffer_trimming_sec = int(req.buffer_trimming_sec)
            whisper_config.buffer_trimming = req.buffer_trimming

        # If whisper is currently loaded, re-instantiate the engine with new config
        if current_engine == "whisper":
            logger.info("Re-loading Whisper TranscriptionEngine with new config...")
            from whisperlivekit import TranscriptionEngine
            # Drop old engine
            whisper_transcription_engine = None
            import gc
            gc.collect()
            # Instantiate new
            whisper_transcription_engine = TranscriptionEngine(config=whisper_config)
            logger.info("Whisper TranscriptionEngine re-initialized.")
            
        return {"status": "success", "message": "Whisper configuration updated."}
    except Exception as e:
        logger.exception("Error updating whisper config:")
        raise HTTPException(status_code=500, detail=str(e))



@app.post("/api/transcribe")
async def transcribe_audio(file: UploadFile = File(...)):
    """
    Accepts an audio/video file, converts it to 16kHz mono WAV via ffmpeg,
    and transcribes it using the currently loaded engine.
    """
    global current_engine, moonshine_model_path, moonshine_model_arch, whisper_transcription_engine
    if current_engine is None:
        raise HTTPException(status_code=503, detail="No transcription model loaded.")

    suffix = os.path.splitext(file.filename)[1] if file.filename else ".audio"
    tmp_in_path = None
    tmp_wav_path = None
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

        collected_lines: list[str] = []

        if current_engine == "moonshine":
            # Transcribe with Moonshine Voice using transcribe_without_streaming
            file_transcriber = Transcriber(
                model_path=moonshine_model_path,
                model_arch=moonshine_model_arch,
                options={
                    "max_tokens_per_second": "13.0",
                    "return_audio_data": "false",
                },
            )
            class FileListener(TranscriptEventListener):
                def on_line_completed(self, event):
                    text = clean_japanese_spaces(event.line.text.strip())
                    if text:
                        sentences, trailing = split_sentences(text)
                        collected_lines.extend(sentences)
                        if trailing:
                            collected_lines.append(trailing)
            file_transcriber.add_listener(FileListener())
            # Load WAV and feed to transcriber
            from moonshine_voice import load_wav_file
            def _run_transcribe():
                audio_data, sample_rate = load_wav_file(tmp_wav_path)
                file_transcriber.transcribe_without_streaming(audio_data, sample_rate)
            await asyncio.to_thread(_run_transcribe)
            
        elif current_engine == "whisper":
            # For offline using whisperlivekit, we process as chunked audio blocks.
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
                        # Update with the latest complete list from the engine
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
            
            # Finalize
            await audio_processor.process_audio(b"") # Close the stream or EOF (implementation specific, optionally send empty bytes)
            
            # Wait for all audio to be transcribed and consumed before cancelling tasks
            await consumer_task
            await audio_processor.cleanup()

        logger.info(f"File transcription completed: {len(collected_lines)} lines")
        return {"status": "success", "transcript": collected_lines}

    except HTTPException:
        raise
    except Exception as e:
        logger.exception(f"Transcription error: {e}")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        for path in [tmp_in_path, tmp_wav_path]:
            try:
                if path and os.path.exists(path):
                    os.remove(path)
            except Exception:
                pass


@app.post("/api/generate")
async def generate_minutes(req: GenerateRequest):
    """
    Generates minutes using LiteLLM to route the request to a local/external Ollama instance.
    """
    try:
        prompt = req.minutes_template.replace("{text}", req.text).replace("{previous_minutes}", req.previous_minutes).replace("{last_ai_minutes}", req.last_ai_minutes)
        response = await litellm.acompletion(
            model=req.model,
            messages=[{"role": "user", "content": prompt}],
            api_base=req.ollama_url,
        )
        minutes = response.choices[0].message.content
        return {"status": "success", "minutes": minutes}
    except Exception as e:
        return {"status": "error", "message": str(e)}


@app.websocket("/ws/audio")
async def websocket_endpoint(websocket: WebSocket):
    """
    WebSocket endpoint for real-time audio transcription.
    """
    global current_engine, moonshine_transcriber, whisper_transcription_engine

    await websocket.accept()
    logger.info("WebSocket connection opened: /ws/audio")

    if current_engine is None:
        logger.warning("WebSocket connected but no model is loaded.")
        await websocket.send_json({"type": "error", "message": "No transcription model loaded."})
        await websocket.close(code=1011)
        return

    # default config
    client_config = {
        "ollama_url": "http://192.168.0.156:11434",
        "model": "ollama/gemma3:27b",
        "correction_template": DEFAULT_CORRECTION_TEMPLATE,
        "enable_correction": False
    }

    # Send config to client
    try:
        await websocket.send_json({"type": "config", "useAudioWorklet": False})
    except Exception as e:
        logger.warning(f"Failed to send config to client: {e}")

    if current_engine == "moonshine":
        await _handle_moonshine_ws(websocket, client_config)
    elif current_engine == "whisper":
        await _handle_whisper_ws(websocket, client_config)


async def _handle_moonshine_ws(websocket: WebSocket, client_config: dict):
    global moonshine_transcriber
    
    stream = moonshine_transcriber.create_stream()

    completed_lines: list[dict] = []
    session_finalized_text: str = ""  # Tracker for ALL text already moved to completed_lines
    sentence_buffer: str = ""        # Current growing sentence
    last_buffer_update: float = time.time()
    
    send_queue: asyncio.Queue = asyncio.Queue()
    correction_tasks = set()

    async def correct_line_async(line_index: int, original_text: str, config: dict):
        try:
            prompt = config["correction_template"].replace("{text}", original_text)
            response = await litellm.acompletion(
                model=config["model"],
                messages=[{"role": "user", "content": prompt}],
                api_base=config["ollama_url"],
            )
            corrected_text = response.choices[0].message.content.strip()
            if line_index < len(completed_lines):
                completed_lines[line_index]["text"] = corrected_text
                completed_lines[line_index]["is_correcting"] = False
                completed_lines[line_index]["is_corrected"] = True
                await send_queue.put("update")
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.error(f"Error correcting line {line_index}: {e}")
            if line_index < len(completed_lines):
                completed_lines[line_index]["is_correcting"] = False
                await send_queue.put("update")

    def finalize_buffer(text_to_finalize: str):
        nonlocal session_finalized_text
        if not text_to_finalize.strip():
            return
        
        line_idx = len(completed_lines)
        should_correct = client_config.get("enable_correction", True)
        
        completed_lines.append({
            "text": text_to_finalize,
            "is_correcting": should_correct,
            "is_corrected": False
        })
        
        if should_correct:
            task = asyncio.create_task(correct_line_async(line_idx, text_to_finalize, client_config))
            correction_tasks.add(task)
            task.add_done_callback(correction_tasks.discard)
            
        session_finalized_text += text_to_finalize
        send_queue.put_nowait("update")

    class RealtimeListener(TranscriptEventListener):
        def on_line_text_changed(self, event):
            nonlocal sentence_buffer, last_buffer_update
            full_text = clean_japanese_spaces(event.line.text or "")
            
            # Use overlap-based deduplication against session_finalized
            # BUT we also need to account for what's in sentence_buffer
            tracked_text = session_finalized_text + sentence_buffer
            new_text = get_new_text(full_text, tracked_text)
            
            if new_text:
                sentence_buffer += new_text
                last_buffer_update = time.time()
                
                # Check for punctuation splits
                sentences, trailing = split_sentences(sentence_buffer)
                for s in sentences:
                    finalize_buffer(s)
                
                sentence_buffer = trailing
                send_queue.put_nowait("update")

        def on_line_completed(self, event):
            # We DONT finalize to box here. We let it stay in sentence_buffer 
            # until punctuation or timeout.
            pass

        def on_line_started(self, event):
            pass

    listener = RealtimeListener()
    stream.add_listener(listener)
    stream.start()

    async def buffer_timeout_monitor():
        nonlocal sentence_buffer
        try:
            while True:
                await asyncio.sleep(1.0)
                # If no update for 3 seconds and we have text, finalize it
                if sentence_buffer and (time.time() - last_buffer_update > 3.0):
                    logger.debug(f"Timeout finalization: {sentence_buffer}")
                    finalize_buffer(sentence_buffer)
                    sentence_buffer = ""
        except asyncio.CancelledError:
            pass

    async def send_updates():
        try:
            while True:
                await send_queue.get()
                while not send_queue.empty():
                    try:
                        send_queue.get_nowait()
                    except asyncio.QueueEmpty:
                        break
                response = {
                    "lines": completed_lines,
                    "buffer_transcription": sentence_buffer,
                    "engine": "moonshine"
                }
                try:
                    await websocket.send_json(response)
                except Exception:
                    break
        except asyncio.CancelledError:
            pass

    send_task = asyncio.create_task(send_updates())
    monitor_task = asyncio.create_task(buffer_timeout_monitor())


    try:
        while True:
            message = await websocket.receive()
            if "text" in message:
                import json
                try:
                    data = json.loads(message["text"])
                    if "type" in data and data["type"] == "client_config":
                        client_config["ollama_url"] = data.get("ollamaUrl", client_config["ollama_url"])
                        client_config["model"] = data.get("model", client_config["model"])
                        client_config["correction_template"] = data.get("correctionTemplate", client_config["correction_template"])
                        client_config["enable_correction"] = data.get("enableCorrection", client_config["enable_correction"])
                except Exception as e:
                    logger.error(f"Failed to parse WS text message: {e}")
            elif "bytes" in message:
                audio_bytes = message["bytes"]
                num_samples = len(audio_bytes) // 2
                int16_samples = struct.unpack(f"<{num_samples}h", audio_bytes)
                float32_samples = [s / 32768.0 for s in int16_samples]
                stream.add_audio(float32_samples, 16000)
    except KeyError as e:
        if 'bytes' in str(e):
            logger.warning("Client has closed the connection.")
    except WebSocketDisconnect:
        logger.info("WebSocket disconnected by client.")
    except Exception as e:
        logger.error(f"Unexpected error in Moonshine WS: {e}", exc_info=True)
    finally:
        stream.stop()
        stream.remove_listener(listener)
        if not send_task.done():
            send_task.cancel()
        if not monitor_task.done():
            monitor_task.cancel()
        for task in correction_tasks:
            task.cancel()


async def _handle_whisper_ws(websocket: WebSocket, client_config: dict):
    global whisper_transcription_engine
    
    from whisperlivekit import AudioProcessor
    audio_processor = AudioProcessor(transcription_engine=whisper_transcription_engine)
    results_generator = await audio_processor.create_tasks()

    completed_lines_local = []
    
    correction_tasks = {}
    send_queue: asyncio.Queue = asyncio.Queue()
    
    async def correct_line_async(line_index: int, original_text: str, config: dict):
        try:
            prompt = config["correction_template"].replace("{text}", original_text)
            response = await litellm.acompletion(
                model=config["model"],
                messages=[{"role": "user", "content": prompt}],
                api_base=config["ollama_url"],
            )
            corrected_text = response.choices[0].message.content.strip()
            # Safety guard: only update if the segment hasn't been revised by the engine in the meantime
            if (line_index < len(completed_lines_local) and 
                completed_lines_local[line_index].get("original") == original_text):
                completed_lines_local[line_index]["text"] = corrected_text
                completed_lines_local[line_index]["is_correcting"] = False
                completed_lines_local[line_index]["is_corrected"] = True
                await send_queue.put({"lines": [dict(line) for line in completed_lines_local], "buffer_transcription": "", "engine": "whisper"})
        except Exception as e:
            logger.error(f"Error correcting line {line_index}: {e}")
            if line_index < len(completed_lines_local):
                completed_lines_local[line_index]["is_correcting"] = False
                await send_queue.put({"lines": [dict(line) for line in completed_lines_local], "buffer_transcription": "", "engine": "whisper"})



    async def consume_whisper_results():
        nonlocal completed_lines_local
        try:
            async for response in results_generator:
                data = response.to_dict()
                new_finalized_lines = data.get("lines", []) 
                partial = clean_japanese_spaces(data.get("buffer_transcription", "").strip())
                
                # logger.debug(f"Whisper raw data: lines_count={len(new_finalized_lines)}, partial='{partial}'")
                
                # Sync completed_lines_local with new_finalized_lines
                # Whisper's 'lines' is the source of truth for finalized segments.
                # If length increases, we add new lines.
                # If an existing line's text changes, we update it and re-trigger correction.
                
                # 1. Truncate if Whisper merged lines (rare but possible)
                if len(completed_lines_local) > len(new_finalized_lines):
                    completed_lines_local = completed_lines_local[:len(new_finalized_lines)]
                
                # 2. Sync each line
                for i, line in enumerate(new_finalized_lines):
                    txt = line.get("text", "") if isinstance(line, dict) else str(line)
                    txt = clean_japanese_spaces(txt.strip())
                    if not txt:
                        continue
                    
                    # Apply hallucination filter
                    if is_hallucination(txt, completed_lines_local):
                        # If the segment at this index matches a previous hallucination, 
                        # we either keep it (if it was already there) or ignore it (if it's new).
                        # For simplicity, if it's a hallucination, we treat it as "not present" unless it was already finalized.
                        if i >= len(completed_lines_local):
                            continue
                        # If it's already in completed_lines_local, we leave it as is to avoid UI flickering/shifting,
                        # but we won't re-correct it if it revised into a hallucination.
                        continue

                    should_correct = client_config.get("enable_correction", True)
                    
                    if i < len(completed_lines_local):
                        # Update existing line if the original text changed
                        if completed_lines_local[i].get("original") != txt:
                            completed_lines_local[i].update({
                                "text": txt,
                                "original": txt,
                                "is_correcting": should_correct,
                                "is_corrected": False
                            })
                            if should_correct:
                                task = asyncio.create_task(correct_line_async(i, txt, client_config))
                                correction_tasks[i] = task
                    else:
                        # Append new line
                        new_entry = {
                            "text": txt,
                            "original": txt,
                            "is_correcting": should_correct,
                            "is_corrected": False
                        }
                        completed_lines_local.append(new_entry)
                        if should_correct:
                            task = asyncio.create_task(correct_line_async(i, txt, client_config))
                            correction_tasks[i] = task

                data["lines"] = [dict(line) for line in completed_lines_local]
                data["buffer_transcription"] = partial
                data["engine"] = "whisper"
                await send_queue.put(data)
                
            await send_queue.put({"type": "ready_to_stop", "engine": "whisper"})

        except WebSocketDisconnect:
            pass
        except Exception as e:
            logger.exception(f"Error in Whisper consumer: {e}")

    async def buffer_timeout_monitor():
        # WhisperLiveKit handles chunk termination natively. We don't need a timeout-based finalizer.
        pass

    async def send_updates():
        try:
            while True:
                data = await send_queue.get()
                try:
                    await websocket.send_json(data)
                except Exception:
                    break
        except asyncio.CancelledError:
            pass

    consumer_task = asyncio.create_task(consume_whisper_results())
    send_task = asyncio.create_task(send_updates())
    monitor_task = asyncio.create_task(buffer_timeout_monitor())

    try:
        while True:
            # Use websocket.receive() but check for disconnection explicitly
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                raise WebSocketDisconnect(message.get("code", 1000))

            if "text" in message:
                try:
                    data = json.loads(message["text"])
                    if "type" in data and data["type"] == "client_config":
                        client_config["ollama_url"] = data.get("ollamaUrl", client_config["ollama_url"])
                        client_config["model"] = data.get("model", client_config["model"])
                        client_config["correction_template"] = data.get("correctionTemplate", client_config["correction_template"])
                        client_config["enable_correction"] = data.get("enableCorrection", client_config["enable_correction"])
                except Exception:
                    pass
            elif "bytes" in message:
                await audio_processor.process_audio(message["bytes"])
    except WebSocketDisconnect:
        logger.info("WebSocket disconnected by client.")
    except Exception as e:
        logger.error(f"Unexpected error in Whisper WS: {e}", exc_info=True)
    finally:
        if not consumer_task.done():
            consumer_task.cancel()
        if not send_task.done():
            send_task.cancel()
        if not monitor_task.done():
            monitor_task.cancel()
        for task in correction_tasks.values():
            task.cancel()
        await audio_processor.cleanup()



if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)

