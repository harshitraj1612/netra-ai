# syntax=docker/dockerfile:1
FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 libgomp1 && rm -rf /var/lib/apt/lists/*
ENV PIP_DEFAULT_TIMEOUT=120 PIP_RETRIES=10 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN --mount=type=cache,target=/root/.cache/pip python -m pip install --upgrade 'pip>=25.2,<27'
ARG NETRA_TORCH_INDEX=https://download.pytorch.org/whl/cpu
RUN --mount=type=cache,target=/root/.cache/pip python -m pip install --resume-retries 10 torch==2.7.1 torchvision==0.22.1 --index-url $NETRA_TORCH_INDEX
COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip python -m pip install --resume-retries 10 -r requirements.txt
RUN python -c "import torch, torchvision; from transformers import GroundingDinoForObjectDetection; assert hasattr(torch.jit, 'interface'); print(torch.__version__, torchvision.__version__)"
COPY . .
ENV DATA_DIR=/data MODEL_DIR=/models YOLO_AUTOINSTALL=false
EXPOSE 8000
CMD ["sh","-c","if [ \"$NETRA_INSTALL_MODELS\" = 1 ]; then python install_models.py --accept-yolo-license --face || exit 1; fi; exec uvicorn main:app --host 0.0.0.0 --port 8000"]
