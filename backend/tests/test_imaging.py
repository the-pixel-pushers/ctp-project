import numpy as np
import pytest

from app import imaging
from app.imaging import Face, ImageDecodeError, PreparedImage, face_crop, make_proxy, prepare_image
from tests.conftest import encode, sharp_image


def test_prepare_image_decodes_and_downsamples():
    image = prepare_image(encode(sharp_image(2000, 1000), ".png"), 1000)
    assert image.proxy.shape[:2] == (500, 1000)


def test_proxy_downsamples_wide_images():
    proxy = make_proxy(np.zeros((3000, 4000, 3), dtype=np.uint8), 1000)
    assert proxy.shape[:2] == (750, 1000)


def test_proxy_leaves_small_images_untouched():
    img = np.zeros((300, 400, 3), dtype=np.uint8)
    assert make_proxy(img, 1000) is img


def test_gray_is_computed_once():
    image = PreparedImage(np.zeros((10, 10, 3), dtype=np.uint8))
    assert image.gray.ndim == 2
    assert image.gray is image.gray


@pytest.mark.parametrize("data", [b"", b"not an image at all"])
def test_invalid_bytes_raise(data):
    with pytest.raises(ImageDecodeError):
        prepare_image(data, 1000)


def test_face_detection_runs_and_returns_boxes_inside_the_frame():
    # Synthetic images have no faces; this checks the bundled model loads and the output is sane.
    image = PreparedImage(sharp_image())
    for f in image.faces:
        assert f.x >= 0 and f.y >= 0 and f.x + f.width <= 800 and f.y + f.height <= 600
    assert image.faces is image.faces  # cached


def test_face_crop_maps_proxy_box_to_full_resolution():
    full = np.zeros((3000, 4000, 3), dtype=np.uint8)
    full[750:1500, 1000:1600] = 255  # the face, in full-resolution pixels
    crop = face_crop(full, 1000, Face(250, 188, 150, 187, 0.9))  # same box at proxy scale (/4)
    assert crop is not None and crop.ndim == 2
    assert crop.shape[1] == 512  # 600 px wide at full resolution, capped
    assert crop.mean() > 250  # cut from the right place


def test_face_crop_skips_tiny_faces_and_keeps_small_originals_unscaled():
    full = np.zeros((600, 800, 3), dtype=np.uint8)
    assert face_crop(full, 800, Face(10, 10, 20, 20, 0.9)) is None  # under FACE_CROP_MIN_WIDTH
    assert face_crop(full, 800, Face(100, 100, 200, 250, 0.9)).shape == (250, 200)


def test_prepare_image_keeps_only_a_face_crop(monkeypatch):
    monkeypatch.setattr(imaging, "detect_faces", lambda proxy: [Face(250, 125, 200, 250, 0.9)])
    image = prepare_image(encode(sharp_image(2000, 1000), ".png"), 1000)
    assert len(image.face_hires) == 1
    crop = image.face_hires[0]
    assert crop.pixels.shape == (500, 400)  # the box at full resolution (x2), not the proxy
    assert crop.proxy_width == 200
    assert not any(isinstance(v, np.ndarray) and v.shape[:2] == (1000, 2000) for v in vars(image).values())


def test_prepare_image_crops_several_faces_largest_first(monkeypatch):
    faces = [
        Face(50, 50, 200, 250, 0.9),
        Face(400, 60, 120, 150, 0.9),
        Face(700, 60, 100, 120, 0.9),
        Face(850, 60, 90, 110, 0.9),
        Face(950, 10, 10, 10, 0.9),
    ]
    monkeypatch.setattr(imaging, "detect_faces", lambda proxy: faces)
    image = prepare_image(encode(sharp_image(2000, 1000), ".png"), 1000)
    assert [c.proxy_width for c in image.face_hires] == [200, 120, 100]  # capped at FACE_CROP_MAX_FACES


def test_prepare_image_without_faces_has_no_crop(monkeypatch):
    monkeypatch.setattr(imaging, "detect_faces", lambda proxy: [])
    assert prepare_image(encode(sharp_image(), ".png"), 1000).face_hires == []
    assert PreparedImage(sharp_image()).face_hires == []


def test_face_detector_failure_does_not_fail_the_image(monkeypatch):
    def boom(proxy):
        raise RuntimeError("model missing")

    monkeypatch.setattr(imaging, "detect_faces", boom)
    image = prepare_image(encode(sharp_image(), ".png"), 1000)
    assert image.face_hires == []
    with pytest.raises(RuntimeError):  # still raised inside the analyzers, where it is isolated
        _ = image.faces


def test_face_luma_is_the_largest_big_face_or_none():
    img = np.full((300, 400, 3), 40, dtype=np.uint8)
    img[100:160, 200:260] = 200
    image = PreparedImage(img)
    image.__dict__["faces"] = [Face(200, 100, 60, 60, 0.9)]
    assert image.face_luma.shape == (60, 60) and image.face_luma.mean() > 190
    tiny = PreparedImage(img)
    tiny.__dict__["faces"] = [Face(200, 100, 10, 10, 0.9)]  # under MIN_FACE_WIDTH
    assert tiny.face_luma is None
