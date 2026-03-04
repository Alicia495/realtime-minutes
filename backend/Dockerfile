FROM nvidia/cuda:12.1.1-cudnn8-devel-ubuntu22.04

# Avoid timezone prompts during package installation
ENV DEBIAN_FRONTEND=noninteractive

WORKDIR /app

# Install system dependencies for audio processing (ffmpeg) and Python
RUN apt-get update && apt-get install -y \
    software-properties-common \
    ffmpeg \
    && add-apt-repository ppa:deadsnakes/ppa \
    && apt-get update \
    && apt-get install -y python3.11 python3.11-venv python3.11-dev \
    && rm -rf /var/lib/apt/lists/*

# Set python3.11 as default python
RUN ln -sf /usr/bin/python3.11 /usr/bin/python && \
    ln -sf /usr/bin/python3.11 /usr/bin/python3

# Install pip for Python 3.11
RUN apt-get update && apt-get install -y curl \
    && curl -sS https://bootstrap.pypa.io/get-pip.py | python3.11 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Download Moonshine Japanese model at build time
ENV MOONSHINE_VOICE_CACHE=/app/models
RUN python -m moonshine_voice.download --language ja

# Download Whisper models (original and Faster Whisper) at build time
# Needs huggingface_hub for faster-whisper and whisper to download the original weights.
RUN pip install --no-cache-dir huggingface_hub openai-whisper && \
    python -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-large-v3')" && \
    python -c "import whisper; whisper._download(whisper._MODELS['large-v3'], '/root/.cache/whisper', False)"

COPY . .

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
