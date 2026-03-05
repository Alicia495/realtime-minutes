import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import subprocess
from moonshine_voice.moonshine_api import ModelArch

from routers.api import router as api_router, state
from routers.websocket import router as ws_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logging.getLogger().setLevel(logging.WARNING)
logger = logging.getLogger(__name__)
logger.setLevel(logging.DEBUG)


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
    logger.info("Initializing server state (models are not loaded yet)...")
    try:
        path, arch = _get_moonshine_model_info()
        state["moonshine_model_path"] = path
        state["moonshine_model_arch"] = arch
    except Exception as e:
        logger.warning(f"Failed to get Moonshine model info: {e}")

    # Set sys.argv for parse_args for Whisper
    import sys
    sys.argv = [
        "main",
        "--model", "large-v3",
        "--language", "ja", 
        "--pcm-input",
        "--buffer_trimming_sec", "3",
        "--backend-policy", "1",
        "--buffer_trimming", "segment",
    ]
    try:
        from whisperlivekit import parse_args
        state["whisper_config"] = parse_args()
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

# Include routers
app.include_router(api_router, prefix="/api")
app.include_router(ws_router)
