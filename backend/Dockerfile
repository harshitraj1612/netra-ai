FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu && pip install --no-cache-dir -r requirements.txt
COPY . .
ENV DATA_DIR=/data MODEL_DIR=/models
EXPOSE 8000
CMD ["sh","-c","if [ \"$NETRA_INSTALL_MODELS\" = 1 ]; then python install_models.py --accept-yolo-license --face || exit 1; fi; exec uvicorn main:app --host 0.0.0.0 --port 8000"]
