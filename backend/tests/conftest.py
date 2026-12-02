import os

# The real CLIP model needs torch + a ~600 MB download; unit tests use a fake encoder instead.
os.environ["PHOTOSORT_CLASSIFY_ENABLED"] = "false"

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import create_app  # noqa: E402


def sharp_image(width: int = 800, height: int = 600) -> np.ndarray:
    """High-frequency checkerboard + noise: very high Laplacian variance."""
    rng = np.random.default_rng(42)
    yy, xx = np.indices((height, width))
    board = (((xx // 8) + (yy // 8)) % 2 * 255).astype(np.uint8)
    noise = rng.integers(0, 40, size=(height, width), dtype=np.uint8)
    gray = cv2.add(board, noise)
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)


def blurry_image(width: int = 800, height: int = 600) -> np.ndarray:
    return cv2.GaussianBlur(sharp_image(width, height), (31, 31), 10)


def soft_background(width: int = 800, height: int = 600) -> np.ndarray:
    """Out-of-focus scene: smooth low-frequency shapes plus faint sensor noise.

    Unlike `blurry_image()`, which blurs down to an almost uniform gray, this keeps the
    tonal structure a real bokeh background has, so its tiles count as informative."""
    rng = np.random.default_rng(7)
    yy, xx = np.indices((height, width), dtype=np.float64)
    shapes = 128 + 50 * np.sin(xx / 37.0) * np.cos(yy / 53.0) + 30 * np.sin((xx + yy) / 71.0)
    noise = rng.normal(0, 1.5, size=(height, width))
    gray = np.clip(shapes + noise, 0, 255).astype(np.uint8)
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)


def bokeh_image(
    box: tuple[int, int, int, int], width: int = 800, height: int = 600, flat: bool = False
) -> np.ndarray:
    """In-focus subject at `box` = (x, y, w, h) on a soft background (or a flat one)."""
    img = np.full((height, width, 3), 128, dtype=np.uint8) if flat else soft_background(width, height)
    x, y, w, h = box
    img[y : y + h, x : x + w] = sharp_image(width, height)[y : y + h, x : x + w]
    return img


def landscape_image(sky_fraction: float = 0.8, width: int = 800, height: int = 600) -> np.ndarray:
    """Bright, smooth-but-not-flat sky (soft clouds) over a sharp, detailed lower band.

    Reproduces the landscape failure seen on real photos: the sky tiles are informative at the
    default `min_tile_contrast` yet have no detail, so they dilute `sharp_area`."""
    img = sharp_image(width, height)
    split = int(height * sky_fraction)
    # +25: brighter than the scene below (like a real sky) without reading as over-exposed overall
    sky = np.clip(soft_background(width, height).astype(np.int16) + 25, 0, 255).astype(np.uint8)
    img[:split] = sky[:split]
    return img


def solid_image(value: int, width: int = 200, height: int = 150) -> np.ndarray:
    """Uniform gray image; its luma equals `value`."""
    return np.full((height, width, 3), value, dtype=np.uint8)


def split_image(bright_fraction: float, width: int = 200, height: int = 100) -> np.ndarray:
    """Left `bright_fraction` of the columns white, the rest black."""
    img = np.zeros((height, width, 3), dtype=np.uint8)
    img[:, : round(width * bright_fraction)] = 255
    return img


def encode(img: np.ndarray, ext: str) -> bytes:
    ok, buf = cv2.imencode(ext, img)
    assert ok
    return buf.tobytes()


@pytest.fixture
def client():
    with TestClient(create_app()) as c:
        yield c


def runway_image(face_value: int, room_value: int = 20, width: int = 400, height: int = 300) -> np.ndarray:
    """Dark venue with a spot-lit face: a uniform `room_value` frame (deep shadows crushed to black on
    the left third) and a `face_value` square at `RUNWAY_FACE` (x, y, w, h)."""
    img = np.full((height, width, 3), room_value, dtype=np.uint8)
    img[:, : width // 3] = 0
    x, y, w, h = RUNWAY_FACE
    img[y : y + h, x : x + w] = face_value
    return img


RUNWAY_FACE = (200, 100, 60, 60)  # 15% of a 400 px frame


def with_runway_face(img: np.ndarray, box: tuple[int, int, int, int] | None = RUNWAY_FACE):
    """PreparedImage whose detected faces are fixed, as the blur tests do."""
    from app.imaging import Face, PreparedImage

    image = PreparedImage(img)
    image.__dict__["faces"] = [Face(*box, score=0.9)] if box else []
    return image
