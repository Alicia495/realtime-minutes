import asyncio
import logging
import struct
import time
import json
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from utils.text_processing import clean_japanese_spaces, split_sentences, get_new_text, is_hallucination
from services.llm_service import correct_line_async
from routers.api import state

logger = logging.getLogger(__name__)

router = APIRouter()

DEFAULT_CORRECTION_TEMPLATE = """以下のテキストは音声認識システムによって書き起こされたものです。
一部に同音異義語の誤変換や、聞き間違いが含まれている可能性があります。
文脈から正しい単語を推測し、文章を自然な日本語に補正してください。
※補正後の文章のみを出力し、説明などは含めないでください。

【テキスト】
{text}"""


@router.websocket("/ws/audio")
async def websocket_endpoint(websocket: WebSocket):
    """
    WebSocket endpoint for real-time audio transcription.
    """
    await websocket.accept()
    logger.info("WebSocket connection opened: /ws/audio")

    current_engine = state.get("current_engine")

    if current_engine is None:
        logger.warning("WebSocket connected but no model is loaded.")
        await websocket.send_json({"type": "error", "message": "No transcription model loaded."})
        await websocket.close(code=1011)
        return

    client_config = {
        "ollama_url": "http://192.168.0.156:11434",
        "model": "ollama/gemma3:27b",
        "correction_template": DEFAULT_CORRECTION_TEMPLATE,
        "enable_correction": False,
    }

    try:
        await websocket.send_json({"type": "config", "useAudioWorklet": False})
    except Exception as e:
        logger.warning(f"Failed to send config to client: {e}")

    if current_engine == "moonshine":
        await _handle_moonshine_ws(websocket, client_config)
    elif current_engine == "whisper":
        await _handle_whisper_ws(websocket, client_config)


async def _handle_moonshine_ws(websocket: WebSocket, client_config: dict):
    from moonshine_voice import TranscriptEventListener

    moonshine_transcriber = state.get("moonshine_transcriber")
    stream = moonshine_transcriber.create_stream()

    completed_lines: list[dict] = []
    session_finalized_text: str = ""
    sentence_buffer: str = ""
    last_buffer_update: float = time.time()

    send_queue: asyncio.Queue = asyncio.Queue()
    correction_tasks = set()

    def finalize_buffer(text_to_finalize: str):
        nonlocal session_finalized_text
        if not text_to_finalize.strip():
            return

        line_idx = len(completed_lines)
        should_correct = client_config.get("enable_correction", True)

        new_line = {"text": text_to_finalize, "is_correcting": should_correct, "is_corrected": False}
        completed_lines.append(new_line)

        # Send new line event
        send_queue.put_nowait({"type": "line_add", "line": new_line, "index": line_idx, "engine": "moonshine"})

        if should_correct:
            task = asyncio.create_task(
                correct_line_async(line_idx, text_to_finalize, client_config, completed_lines, send_queue, "moonshine")
            )
            correction_tasks.add(task)
            task.add_done_callback(correction_tasks.discard)

        session_finalized_text += text_to_finalize
        # No need to send generic update here

    class RealtimeListener(TranscriptEventListener):
        def on_line_text_changed(self, event):
            nonlocal sentence_buffer, last_buffer_update
            full_text = clean_japanese_spaces(event.line.text or "")
            tracked_text = session_finalized_text + sentence_buffer
            new_text = get_new_text(full_text, tracked_text)

            if new_text:
                sentence_buffer += new_text
                last_buffer_update = time.time()

                sentences, trailing = split_sentences(sentence_buffer)
                for s in sentences:
                    finalize_buffer(s)

                sentence_buffer = trailing
                # Send buffer update
                send_queue.put_nowait(
                    {"type": "buffer_update", "buffer_transcription": sentence_buffer, "engine": "moonshine"}
                )

        def on_line_completed(self, event):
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
                if sentence_buffer and (time.time() - last_buffer_update > 3.0):
                    logger.debug(f"Timeout finalization: {sentence_buffer}")
                    finalize_buffer(sentence_buffer)
                    sentence_buffer = ""
        except asyncio.CancelledError:
            pass
        except Exception as e:
            logger.error(f"Error in buffer_timeout_monitor (moonshine): {e}")

    async def send_updates():
        try:
            while True:
                event = await send_queue.get()

                # If event is just "update" string (legacy), ignore
                if event == "update":
                    continue

                try:
                    await websocket.send_json(event)
                except Exception:
                    break
        except asyncio.CancelledError:
            pass
        except Exception as e:
            logger.error(f"Error in send_updates (moonshine): {e}")

    send_task = asyncio.create_task(send_updates())
    monitor_task = asyncio.create_task(buffer_timeout_monitor())

    try:
        while True:
            message = await websocket.receive()
            if "text" in message:
                try:
                    data = json.loads(message["text"])
                    if "type" in data and data["type"] == "client_config":
                        client_config["ollama_url"] = data.get("ollamaUrl", client_config["ollama_url"])
                        client_config["model"] = data.get("model", client_config["model"])
                        client_config["correction_template"] = data.get(
                            "correctionTemplate", client_config["correction_template"]
                        )
                        client_config["enable_correction"] = data.get(
                            "enableCorrection", client_config["enable_correction"]
                        )
                except Exception as e:
                    logger.error(f"Failed to parse WS text message: {e}")
            elif "bytes" in message:
                audio_bytes = message["bytes"]
                num_samples = len(audio_bytes) // 2
                int16_samples = struct.unpack(f"<{num_samples}h", audio_bytes)
                float32_samples = [s / 32768.0 for s in int16_samples]
                stream.add_audio(float32_samples, 16000)
    except KeyError as e:
        if "bytes" in str(e):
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
    from whisperlivekit import AudioProcessor

    whisper_transcription_engine = state.get("whisper_transcription_engine")
    audio_processor = AudioProcessor(transcription_engine=whisper_transcription_engine)
    results_generator = await audio_processor.create_tasks()

    completed_lines_local = []
    correction_tasks = {}
    send_queue: asyncio.Queue = asyncio.Queue()

    async def consume_whisper_results():
        nonlocal completed_lines_local
        try:
            async for response in results_generator:
                data = response.to_dict()
                new_finalized_lines = data.get("lines", [])

                if len(completed_lines_local) > len(new_finalized_lines):
                    completed_lines_local = completed_lines_local[: len(new_finalized_lines)]

                for i, line in enumerate(new_finalized_lines):
                    txt = line.get("text", "") if isinstance(line, dict) else str(line)
                    speaker = line.get("speaker") if isinstance(line, dict) else None
                    txt = clean_japanese_spaces(txt.strip())
                    if not txt:
                        continue

                    if is_hallucination(txt, completed_lines_local):
                        if i >= len(completed_lines_local):
                            continue
                        continue

                    should_correct = client_config.get("enable_correction", True)

                    if i < len(completed_lines_local):
                        # Check if text OR speaker changed
                        current_line = completed_lines_local[i]
                        if current_line.get("original") != txt or current_line.get("speaker") != speaker:
                            current_line.update(
                                {
                                    "text": txt,
                                    "original": txt,
                                    "is_correcting": should_correct,
                                    "is_corrected": False,
                                    "speaker": speaker,
                                }
                            )
                            # Send update event
                            await send_queue.put(
                                {
                                    "type": "line_update",
                                    "index": i,
                                    "line": completed_lines_local[i],
                                    "engine": "whisper",
                                }
                            )

                            if should_correct:
                                task = asyncio.create_task(
                                    correct_line_async(
                                        i, txt, client_config, completed_lines_local, send_queue, "whisper"
                                    )
                                )
                                correction_tasks[i] = task
                    else:
                        new_entry = {
                            "text": txt,
                            "original": txt,
                            "is_correcting": should_correct,
                            "is_corrected": False,
                            "speaker": speaker,
                        }
                        completed_lines_local.append(new_entry)

                        # Send new line event
                        await send_queue.put({"type": "line_add", "index": i, "line": new_entry, "engine": "whisper"})

                        if should_correct:
                            task = asyncio.create_task(
                                correct_line_async(i, txt, client_config, completed_lines_local, send_queue, "whisper")
                            )
                            correction_tasks[i] = task

                buffer_text = clean_japanese_spaces(data.get("buffer_transcription", "").strip())

                # Send buffer update
                await send_queue.put(
                    {
                        "type": "buffer_update",
                        "buffer_transcription": buffer_text,
                        "buffer_diarization": data.get("buffer_diarization"),
                        "remaining_time_transcription": data.get("remaining_time_transcription"),
                        "remaining_time_diarization": data.get("remaining_time_diarization"),
                        "engine": "whisper",
                    }
                )
        except asyncio.CancelledError:
            pass
        except Exception as e:
            logger.error(f"Error in consume_whisper_results: {e}", exc_info=True)

    async def send_updates():
        try:
            while True:
                event = await send_queue.get()
                # Process queue items... skipping logic for buffer updates could be added here
                # For now, just send

                if event == "update":
                    continue

                try:
                    await websocket.send_json(event)
                except Exception as e:
                    logger.warning(f"Failed to send dict via WS: {e}")
                    break
        except asyncio.CancelledError:
            pass
        except Exception as e:
            logger.error(f"Error in send_updates (whisper): {e}")

    consumer_task = asyncio.create_task(consume_whisper_results())
    send_task = asyncio.create_task(send_updates())

    try:
        while True:
            message = await websocket.receive()
            if "text" in message:
                try:
                    data = json.loads(message["text"])
                    if "type" in data and data["type"] == "client_config":
                        client_config["ollama_url"] = data.get("ollamaUrl", client_config["ollama_url"])
                        client_config["model"] = data.get("model", client_config["model"])
                        client_config["correction_template"] = data.get(
                            "correctionTemplate", client_config["correction_template"]
                        )
                        client_config["enable_correction"] = data.get(
                            "enableCorrection", client_config["enable_correction"]
                        )
                except Exception as e:
                    logger.error(f"Failed to parse WS text message: {e}")
            elif "bytes" in message:
                await audio_processor.process_audio(message["bytes"])
    except KeyError as e:
        if "bytes" in str(e):
            logger.warning("Client has closed the connection.")
    except WebSocketDisconnect:
        logger.info("WebSocket disconnected by client.")
    except Exception as e:
        logger.error(f"Unexpected error in Whisper WS: {e}", exc_info=True)
    finally:
        await audio_processor.cleanup()
        if not consumer_task.done():
            consumer_task.cancel()
        if not send_task.done():
            send_task.cancel()
        for task in correction_tasks.values():
            if not task.done():
                task.cancel()
