"""Shared image loading. Every analyzer receives the same PreparedImage, so bytes are
decoded, resized and converted to grayscale at most once per upload."""

import logging
import threading
from datetime import UTC, datetime
from functools import cached_property
from io import BytesIO
from pathlib import Path
from typing import NamedTuple

import cv2
import numpy as np
from PIL import Image


class ImageDecodeError(ValueError):
    """Raised when bytes cannot be decoded into an image."""


# YuNet face detector (OpenCV model zoo, MIT licence, ~230 KB). Faces are found on a copy of the proxy
# scaled to this width: ~6 ms per photo, and on the 67 calibration photos it found more faces (39 vs
# 31) than detecting on the full 1000 px proxy, which takes ~35 ms.
FACE_MODEL = Path(__file__).parent / "models" / "face_detection_yunet_2023mar.onnx"
FACE_DETECT_WIDTH = 320
FACE_MIN_SCORE = 0.7
_face_detectors = threading.local()  # cv2.FaceDetectorYN is not thread-safe: one per worker thread

# Full-resolution face crop. The proxy hides slight camera shake and missed focus on high-res
# originals (a 61 MP frame is shrunk ~9.5x, so a few pixels of shake fall below one proxy pixel),
# so the largest face is cut from the decoded original before it is discarded. Faces narrower than
# this share of the frame are skipped (background people, false hits); the crop is capped in width
# so memory stays small (~0.3 MB). Costs ~2 ms on top of the decode that happens anyway.
FACE_CROP_MIN_WIDTH = 0.03
# Faces narrower than this share of the frame are background people / false hits for the face
# rules (blur override, exposure on the face, the "people" preset suggestion).
MIN_FACE_WIDTH = 0.05
FACE_CROP_MAX_PX = 512
# Up to this many faces (largest first) are cut at full resolution. In group shots the largest face is
# often a person close to the camera and out of focus while the subject further back is sharp, so the
# blur analyzer needs the other faces too.
FACE_CROP_MAX_FACES = 3

logger = logging.getLogger(__name__)


class Face(NamedTuple):
    """Detected face box in proxy pixel coordinates, plus the detector's confidence (0-1)."""

    x: int
    y: int
    width: int
    height: int
    score: float


def detect_faces(proxy: np.ndarray) -> list[Face]:
    """Faces in a BGR proxy, largest first. Raises if the model can't be loaded."""
    height, width = proxy.shape[:2]
    scale = min(1.0, FACE_DETECT_WIDTH / width)
    small = proxy
    if scale < 1.0:
        size = (max(1, round(width * scale)), max(1, round(height * scale)))
        small = cv2.resize(proxy, size, interpolation=cv2.INTER_AREA)
    detector = getattr(_face_detectors, "detector", None)
    if detector is None:
        detector = cv2.FaceDetectorYN.create(str(FACE_MODEL), "", (320, 320), FACE_MIN_SCORE)
        _face_detectors.detector = detector
    detector.setInputSize((small.shape[1], small.shape[0]))
    _, raw = detector.detect(small)
    if raw is None:
        return []
    faces = []
    for row in raw:
        x, y, w, h = (float(v) / scale for v in row[:4])
        x0, y0 = max(0, round(x)), max(0, round(y))
        x1, y1 = min(width, round(x + w)), min(height, round(y + h))
        if x1 > x0 and y1 > y0:
            faces.append(Face(x0, y0, x1 - x0, y1 - y0, float(row[-1])))
    return sorted(faces, key=lambda f: f.width * f.height, reverse=True)


class FaceCrop(NamedTuple):
    """A face cut from the full-resolution original (grayscale, at most `FACE_CROP_MAX_PX` wide),
    with the width of its box on the proxy (decides whether the face is big enough to count)."""

    pixels: np.ndarray
    proxy_width: int


class PreparedImage:
    """Downsampled working proxy of an uploaded image (BGR, uint8), plus the original bytes so
    metadata (EXIF) can be read. `raw` is None when built directly from pixels (tests).

    `face_hires` holds up to `FACE_CROP_MAX_FACES` faces cut from the full-resolution original,
    largest first, set by `prepare_image`; empty when no face is wide enough or the image was built
    directly from pixels."""

    def __init__(
        self, proxy: np.ndarray, raw: bytes | None = None, face_hires: list[FaceCrop] | None = None
    ) -> None:
        self.proxy = proxy
        self.raw = raw
        self.face_hires: list[FaceCrop] = face_hires or []

    @cached_property
    def exif(self) -> dict[str, float]:
        """Camera settings from EXIF, only the keys present (see `read_exif`). {} if none."""
        return read_exif(self.raw) if self.raw else {}

    @cached_property
    def gray(self) -> np.ndarray:
        return cv2.cvtColor(self.proxy, cv2.COLOR_BGR2GRAY)

    @cached_property
    def faces(self) -> list[Face]:
        """Detected faces, largest first (see `detect_faces`). Only computed when an analyzer asks."""
        return detect_faces(self.proxy)

    @cached_property
    def luma(self) -> np.ndarray:
        """Y (luma) channel of YCrCb, shared by the exposure analyzers."""
        return cv2.cvtColor(self.proxy, cv2.COLOR_BGR2YCrCb)[:, :, 0]

    @cached_property
    def rgb(self) -> np.ndarray:
        """RGB channel order, for ML models (e.g. CLIP) that expect it."""
        return cv2.cvtColor(self.proxy, cv2.COLOR_BGR2RGB)

    @cached_property
    def luma_histogram(self) -> np.ndarray:
        """256-bin histogram of `luma`, shared by the exposure analyzers."""
        return np.bincount(self.luma.ravel(), minlength=256)

    @cached_property
    def face_luma(self) -> np.ndarray | None:
        """Luma of the largest face at least `MIN_FACE_WIDTH` of the frame wide, or None. In dark
        venues the frame mostly shows the room, so exposure is judged on the face when asked to."""
        width = self.proxy.shape[1]
        face = next((f for f in self.faces if f.width >= MIN_FACE_WIDTH * width), None)
        if face is None:
            return None
        return self.luma[face.y : face.y + face.height, face.x : face.x + face.width]


def decode_image(data: bytes) -> np.ndarray:
    if not data:
        raise ImageDecodeError("Empty file")
    img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ImageDecodeError("File is corrupted or not a supported image")
    return img


def make_proxy(img: np.ndarray, max_width: int) -> np.ndarray:
    """Downsample to at most `max_width` px wide, preserving aspect ratio."""
    height, width = img.shape[:2]
    if width <= max_width:
        return img
    scale = max_width / width
    return cv2.resize(img, (max_width, max(1, round(height * scale))), interpolation=cv2.INTER_AREA)


def face_crop(full: np.ndarray, proxy_width: int, face: Face) -> np.ndarray | None:
    """Grayscale crop of a proxy-space face box from the full-resolution image, downsampled to at
    most `FACE_CROP_MAX_PX` wide. None when the face is narrower than `FACE_CROP_MIN_WIDTH`."""
    if face.width < FACE_CROP_MIN_WIDTH * proxy_width:
        return None
    scale = full.shape[1] / proxy_width
    x0, y0 = round(face.x * scale), round(face.y * scale)
    x1 = min(full.shape[1], round((face.x + face.width) * scale))
    y1 = min(full.shape[0], round((face.y + face.height) * scale))
    if x1 <= x0 or y1 <= y0:
        return None
    crop = cv2.cvtColor(full[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
    if crop.shape[1] > FACE_CROP_MAX_PX:
        height = max(1, round(crop.shape[0] * FACE_CROP_MAX_PX / crop.shape[1]))
        crop = cv2.resize(crop, (FACE_CROP_MAX_PX, height), interpolation=cv2.INTER_AREA)
    return crop


def prepare_image(data: bytes, max_width: int) -> PreparedImage:
    full = decode_image(data)
    image = PreparedImage(make_proxy(full, max_width), raw=data)
    # Faces are needed by the scene analyzer on every photo anyway; detecting them here, while the
    # original is still decoded, lets the blur analyzer judge the face at full resolution. A detector
    # failure must not fail the image: the lazy `faces` property then retries inside the analyzers,
    # where errors are isolated per analyzer.
    try:
        faces = image.faces
    except Exception:
        logger.exception("Face detection failed")
        image.__dict__.pop("faces", None)
        return image
    proxy_width = image.proxy.shape[1]
    for face in faces[:FACE_CROP_MAX_FACES]:
        crop = face_crop(full, proxy_width, face)
        if crop is not None:
            image.face_hires.append(FaceCrop(crop, face.width))
    return image


# EXIF tag ids (Exif sub-IFD unless noted).
_EXIF_IFD = 0x8769
_TAGS = {
    0x829A: "exposure_time",  # seconds
    0x829D: "f_number",
    0x8827: "iso",
    0x920A: "focal_length",  # mm, real (not 35mm-equivalent)
    0xA405: "focal_length_35mm",
    0x9206: "subject_distance",  # metres
}
_LENS_MODEL = 0xA434
_DATETIME_ORIGINAL = 0x9003  # "YYYY:MM:DD HH:MM:SS", camera wall-clock time


def _as_float(value: object) -> float | None:
    if isinstance(value, tuple):  # some cameras store a sequence, e.g. ISO
        value = value[0] if value else None
    try:
        number = float(value)  # IFDRational, int and float all convert
    except (TypeError, ValueError, ZeroDivisionError):
        return None
    return number if np.isfinite(number) and number > 0 else None


def read_exif(data: bytes) -> dict[str, float]:
    """Camera settings from a JPEG/PNG's EXIF, keyed as in `_TAGS` (plus `macro_lens` = 1.0 when the
    lens model says macro, and `capture_time` from DateTimeOriginal). Only present, positive values
    are returned. Never raises: files without EXIF (or with broken EXIF) give {}. Web downloads
    are usually stripped."""
    try:
        with Image.open(BytesIO(data)) as img:  # reads the header only, not the pixels
            exif = img.getexif()
            tags = {**exif, **exif.get_ifd(_EXIF_IFD)}
    except Exception:
        return {}
    out = {name: v for tag, name in _TAGS.items() if (v := _as_float(tags.get(tag))) is not None}
    lens = tags.get(_LENS_MODEL)
    if isinstance(lens, str) and "macro" in lens.lower():
        out["macro_lens"] = 1.0
    if (taken := _capture_time(tags.get(_DATETIME_ORIGINAL))) is not None:
        out["capture_time"] = taken
    return out


def _capture_time(value: object) -> float | None:
    """EXIF DateTimeOriginal as seconds since the epoch, reading the camera's wall clock as UTC
    (EXIF has no time zone), so the frontend shows the time the camera displayed."""
    if not isinstance(value, str):
        return None
    try:
        taken = datetime.strptime(value.strip("\x00 "), "%Y:%m:%d %H:%M:%S")
    except ValueError:
        return None
    return taken.replace(tzinfo=UTC).timestamp()
