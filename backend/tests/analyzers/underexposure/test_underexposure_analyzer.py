from app.analyzers.underexposure import UnderexposureAnalyzer, UnderexposureSettings
from app.imaging import PreparedImage
from tests.conftest import runway_image, solid_image, split_image, with_runway_face


def run(img):
    return UnderexposureAnalyzer().analyze(PreparedImage(img))


def test_black_image_is_underexposed():
    result = run(solid_image(0))
    assert result.flag == "UNDEREXPOSED"
    assert 0.0 <= result.score < 0.5
    assert result.metrics["shadow_ratio"] == 1.0
    assert set(result.metrics) == {"average_brightness", "highlight_ratio", "shadow_ratio"}


def test_midtone_image_is_ok():
    result = run(solid_image(128))
    assert result.flag == "OK"
    assert result.score >= 0.5


def test_dark_without_crushed_shadows_is_ok():
    # Low-key: dark overall but no pixel is at or below the shadow level.
    result = run(solid_image(30))
    assert result.metrics["average_brightness"] < 65
    assert result.metrics["shadow_ratio"] == 0.0
    assert result.flag == "OK"


def test_crushed_shadows_without_dark_average_is_ok():
    # 50% black but the average is ~127, so not "dark overall".
    assert run(split_image(0.5)).flag == "OK"


def test_bright_image_is_ok():
    assert run(solid_image(240)).flag == "OK"


def test_score_decreases_with_more_crushing():
    mostly_black = run(split_image(0.1))
    all_black = run(solid_image(0))
    assert mostly_black.flag == "UNDEREXPOSED"
    assert all_black.score <= mostly_black.score


# --- exposure on the face (Portrait preset) -----------------------------------------


FACE_ON = UnderexposureSettings(face_darkness=22)


def test_lit_face_in_dark_room_is_not_underexposed():
    image = with_runway_face(runway_image(face_value=120))
    assert UnderexposureAnalyzer().analyze(image).flag == "UNDEREXPOSED"  # the frame rule flags it
    result = UnderexposureAnalyzer(FACE_ON).analyze(image)
    assert result.flag == "OK"
    assert result.score >= 0.5
    assert result.metrics["face_brightness"] == 120


def test_dark_face_is_underexposed():
    result = UnderexposureAnalyzer(FACE_ON).analyze(with_runway_face(runway_image(face_value=12)))
    assert result.flag == "UNDEREXPOSED"
    assert result.score < 0.5


def test_dark_face_in_bright_frame_is_still_underexposed():
    result = UnderexposureAnalyzer(FACE_ON).analyze(with_runway_face(runway_image(12, room_value=200)))
    assert result.flag == "UNDEREXPOSED"


def test_without_a_face_the_frame_rule_decides():
    img = runway_image(face_value=120)
    expected = UnderexposureAnalyzer().analyze(PreparedImage(img)).flag
    assert UnderexposureAnalyzer(FACE_ON).analyze(with_runway_face(img, None)).flag == expected
