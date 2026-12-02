from app.analyzers.overexposure import OverexposureAnalyzer, OverexposureSettings
from app.imaging import PreparedImage
from tests.conftest import runway_image, solid_image, split_image, with_runway_face


def run(img):
    return OverexposureAnalyzer().analyze(PreparedImage(img))


def test_blown_out_image_is_overexposed():
    result = run(solid_image(255))
    assert result.flag == "OVEREXPOSED"
    assert 0.0 <= result.score < 0.5
    assert result.metrics["highlight_ratio"] == 1.0
    assert set(result.metrics) == {"average_brightness", "highlight_ratio", "shadow_ratio"}


def test_midtone_image_is_ok():
    result = run(solid_image(128))
    assert result.flag == "OK"
    assert result.score >= 0.5


def test_bright_without_clipping_is_ok():
    # High-key: bright overall but no pixel reaches the highlight level.
    result = run(solid_image(200))
    assert result.metrics["average_brightness"] > 190
    assert result.metrics["highlight_ratio"] == 0.0
    assert result.flag == "OK"


def test_clipping_without_bright_average_is_ok():
    # 5% blown out, rest black: average is low and highlights are under the ratio.
    assert run(split_image(0.05)).flag == "OK"
    # 50% blown out but average is only ~127, so not "bright overall".
    assert run(split_image(0.5)).flag == "OK"


def test_dark_image_is_ok():
    assert run(solid_image(10)).flag == "OK"


def test_score_decreases_with_more_clipping():
    mostly_white = run(split_image(0.9))
    all_white = run(solid_image(255))
    assert mostly_white.flag == "OVEREXPOSED"
    assert all_white.score <= mostly_white.score


# --- exposure on the face (Portrait preset) -----------------------------------------


FACE_ON = OverexposureSettings(face_highlight=240, face_brightness=160)


def test_blown_face_in_dark_room_is_overexposed():
    image = with_runway_face(runway_image(face_value=250))
    assert OverexposureAnalyzer().analyze(image).flag == "OK"  # the frame alone is dark
    result = OverexposureAnalyzer(FACE_ON).analyze(image)
    assert result.flag == "OVEREXPOSED"
    assert result.score < 0.5
    assert result.metrics["face_highlight"] == 250


def test_bright_but_not_blown_face_is_overexposed_by_its_mean():
    result = OverexposureAnalyzer(FACE_ON).analyze(with_runway_face(runway_image(face_value=180)))
    assert result.flag == "OVEREXPOSED"
    assert result.metrics["face_brightness"] == 180


def test_normally_lit_face_is_ok():
    result = OverexposureAnalyzer(FACE_ON).analyze(with_runway_face(runway_image(face_value=130)))
    assert result.flag == "OK"
    assert result.score >= 0.5


def test_face_rule_needs_a_big_enough_face_and_is_off_by_default():
    img = runway_image(face_value=250)
    tiny = (200, 100, 10, 10)  # under MIN_FACE_WIDTH
    assert OverexposureAnalyzer(FACE_ON).analyze(with_runway_face(img, tiny)).flag == "OK"
    default = OverexposureAnalyzer().analyze(with_runway_face(img))
    assert default.flag == "OK"
    assert "face_brightness" not in default.metrics
