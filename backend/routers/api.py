from fastapi import APIRouter, HTTPException, UploadFile, File
import logging
import threading
from typing import Dict, Any

from models.schemas import LoadModelRequest, WhisperConfigRequest, GenerateRequest
from services.transcription import process_audio_file
from services.llm_service import generate_minutes_task

logger = logging.getLogger(__name__)

router = APIRouter()

# --- Global State References ---
# These are shared across routers and initialized in main.py
state: Dict[str, Any] = {
    "current_engine": None,
    "moonshine_transcriber": None,
    "moonshine_model_path": None,
    "moonshine_model_arch": None,
    "whisper_transcription_engine": None,
    "whisper_config": None,
}

model_load_lock = threading.Lock()


@router.get("/")
def read_root():
    return {
        "status": "ok",
        "message": "Real-time Minutes API is running",
        "current_engine": state.get("current_engine"),
    }


@router.get("/status")
def get_status():
    return {"status": "ok", "current_engine": state.get("current_engine")}


@router.post("/load_model")
def load_model(req: LoadModelRequest):
    engine = req.engine.lower()
    if engine not in ["moonshine", "whisper"]:
        raise HTTPException(status_code=400, detail="Invalid engine specified.")

    with model_load_lock:
        if state["current_engine"] == engine:
            return {"status": "success", "message": f"{engine} is already loaded."}

        logger.info(f"Unloading current engine: {state['current_engine']}")
        state["moonshine_transcriber"] = None
        state["whisper_transcription_engine"] = None
        import gc

        gc.collect()

        try:
            if engine == "moonshine":
                if state["moonshine_model_path"] is None:
                    raise HTTPException(status_code=500, detail="Moonshine model path not initialized.")
                logger.info("Loading Moonshine Voice transcriber (Japanese)...")
                from moonshine_voice import Transcriber

                state["moonshine_transcriber"] = Transcriber(
                    model_path=state["moonshine_model_path"],
                    model_arch=state["moonshine_model_arch"],
                    options={
                        "max_tokens_per_second": "13.0",
                        "return_audio_data": "false",
                    },
                )
                logger.info("Moonshine Voice transcriber initialized.")
                state["current_engine"] = "moonshine"

            elif engine == "whisper":
                if state["whisper_config"] is None:
                    raise HTTPException(status_code=500, detail="Whisper config not initialized.")
                logger.info("Loading Whisper TranscriptionEngine (large-v3, ja)...")
                from whisperlivekit import TranscriptionEngine

                state["whisper_transcription_engine"] = TranscriptionEngine(config=state["whisper_config"])
                logger.info("Whisper TranscriptionEngine initialized.")
                state["current_engine"] = "whisper"

            return {"status": "success", "message": f"{engine} model loaded successfully."}
        except Exception as e:
            logger.exception(f"Error loading {engine} model:")
            state["current_engine"] = None
            raise HTTPException(status_code=500, detail=str(e))


@router.post("/config_whisper")
def config_whisper(req: WhisperConfigRequest):
    try:
        from whisperlivekit import parse_args
        import sys

        sys.argv = [
            "main",
            "--model",
            "large-v3",
            "--language",
            req.language,
            "--pcm-input",
            "--buffer_trimming_sec",
            req.buffer_trimming_sec,
            "--backend-policy",
            "1",
            "--buffer_trimming",
            req.buffer_trimming,
        ]

        if req.diarization:
            sys.argv.append("--diarization")

        state["whisper_config"] = parse_args()

        if state["current_engine"] == "whisper":
            logger.info("Re-loading Whisper TranscriptionEngine with new config...")
            from whisperlivekit import TranscriptionEngine

            state["whisper_transcription_engine"] = None
            import gc

            gc.collect()
            state["whisper_transcription_engine"] = TranscriptionEngine(config=state["whisper_config"])
            logger.info("Whisper TranscriptionEngine re-initialized.")

        return {"status": "success", "message": "Whisper configuration updated."}
    except Exception as e:
        logger.exception("Error updating whisper config:")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/transcribe")
async def transcribe_audio(file: UploadFile = File(...)):
    try:
        transcript = await process_audio_file(
            file=file,
            current_engine=state.get("current_engine"),
            moonshine_transcriber=state.get("moonshine_transcriber"),
            whisper_transcription_engine=state.get("whisper_transcription_engine"),
        )
        return {"status": "success", "transcript": transcript}
    except Exception as e:
        logger.exception(f"Transcription error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/generate")
async def generate_minutes(req: GenerateRequest):
    prompt = (
        req.minutes_template.replace("{text}", req.text)
        .replace("{previous_minutes}", req.previous_minutes)
        .replace("{last_ai_minutes}", req.last_ai_minutes)
    )
    return await generate_minutes_task(req, prompt)
