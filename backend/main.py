import asyncio
import logging
import sys
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import litellm

from whisperlivekit import AudioProcessor, TranscriptionEngine, parse_args

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logging.getLogger().setLevel(logging.WARNING)
logger = logging.getLogger(__name__)
logger.setLevel(logging.DEBUG)

# Shared transcription engine (loaded once at startup)
transcription_engine = None
config = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global transcription_engine, config
    logger.info("Starting TranscriptionEngine with large-v3, language=auto, pcm-input")
    # Set sys.argv for parse_args (it reads from sys.argv internally)
    sys.argv = [
        "main",
        "--model", "large-v3",
        "--language", "auto",
        "--pcm-input",
    ]
    config = parse_args()
    transcription_engine = TranscriptionEngine(config=config)
    logger.info("TranscriptionEngine loaded.")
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
    ollama_url: str = "http://192.168.0.156:11434"
    model: str = "ollama/qwen3.5:9b"
    template: str = "以下のテキストの内容を要約し、議事録の形式でまとめてください。\n\n{text}"


@app.get("/")
def read_root():
    return {"status": "ok", "message": "Real-time Minutes API is running"}


@app.post("/api/generate")
async def generate_minutes(req: GenerateRequest):
    """
    Generates minutes using LiteLLM to route the request to a local/external Ollama instance.
    """
    try:
        prompt = req.template.replace("{text}", req.text)
        response = litellm.completion(
            model=req.model,
            messages=[{"role": "user", "content": prompt}],
            api_base=req.ollama_url,
        )
        minutes = response.choices[0].message.content
        return {"status": "success", "minutes": minutes}
    except Exception as e:
        return {"status": "error", "message": str(e)}


async def handle_websocket_results(websocket: WebSocket, results_generator):
    """Consumes results from WhisperLiveKit's AudioProcessor and sends them via WebSocket."""
    try:
        async for response in results_generator:
            await websocket.send_json(response.to_dict())
        logger.info("Results generator finished. Sending 'ready_to_stop' to client.")
        await websocket.send_json({"type": "ready_to_stop"})
    except WebSocketDisconnect:
        logger.info("WebSocket disconnected while handling results.")
    except Exception as e:
        logger.exception(f"Error in WebSocket results handler: {e}")


@app.websocket("/ws/audio")
async def websocket_endpoint(websocket: WebSocket):
    global transcription_engine

    audio_processor = AudioProcessor(
        transcription_engine=transcription_engine,
    )

    await websocket.accept()
    logger.info("WebSocket connection opened: /ws/audio")

    # Send config to client (pcm_input mode)
    try:
        await websocket.send_json({"type": "config", "useAudioWorklet": False})
    except Exception as e:
        logger.warning(f"Failed to send config to client: {e}")

    results_generator = await audio_processor.create_tasks()
    websocket_task = asyncio.create_task(
        handle_websocket_results(websocket, results_generator)
    )

    try:
        while True:
            message = await websocket.receive_bytes()
            await audio_processor.process_audio(message)
    except KeyError as e:
        if 'bytes' in str(e):
            logger.warning("Client has closed the connection.")
        else:
            logger.error(f"Unexpected KeyError in websocket_endpoint: {e}", exc_info=True)
    except WebSocketDisconnect:
        logger.info("WebSocket disconnected by client.")
    except Exception as e:
        logger.error(f"Unexpected error in websocket_endpoint: {e}", exc_info=True)
    finally:
        logger.info("Cleaning up WebSocket endpoint...")
        if not websocket_task.done():
            websocket_task.cancel()
        try:
            await websocket_task
        except asyncio.CancelledError:
            logger.info("WebSocket results handler task was cancelled.")
        except Exception as e:
            logger.warning(f"Exception while awaiting websocket_task: {e}")

        await audio_processor.cleanup()
        logger.info("WebSocket endpoint cleaned up.")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
