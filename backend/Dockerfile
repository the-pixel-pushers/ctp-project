# PhotoCull API: a CPU-only image for Hugging Face Spaces (also runs on Fly.io, Cloud Run, Render...).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/opt/hf

# Some opencv-python-headless builds link against GLib, which slim images leave out. Debian trixie
# renamed the package (64-bit time_t), so try the new name first.
RUN apt-get update \
    && (apt-get install -y --no-install-recommends libglib2.0-0t64 \
        || apt-get install -y --no-install-recommends libglib2.0-0) \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# CPU-only torch first: the default Linux wheels bundle CUDA (several GB) this server never uses.
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch torchvision
COPY requirements.txt .
RUN pip install -r requirements.txt

# Bake the CLIP weights (~600 MB) into the image so a cold start doesn't download them. Only the
# settings file is copied first, so editing app code doesn't invalidate this layer.
COPY app/analyzers/classification/settings.py /tmp/clip_settings.py
RUN python -c "import sys; sys.path.insert(0, '/tmp'); \
from clip_settings import ClassificationSettings; import open_clip; s = ClassificationSettings(); \
open_clip.create_model_and_transforms(s.model_name, pretrained=s.pretrained)" \
    && chmod -R a+rX "$HF_HOME"

# Use only the baked weights at runtime. One analysis thread per vCPU: inside a container
# os.cpu_count() reports the host's CPUs, which oversubscribes the 2 vCPUs of a free Space.
ENV HF_HUB_OFFLINE=1 \
    PHOTOSORT_MAX_WORKERS=2

COPY app ./app

# Spaces run containers as uid 1000; match it so nothing depends on root.
RUN useradd -m -u 1000 user
USER user

EXPOSE 7860
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
