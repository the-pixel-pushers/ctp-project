from pydantic_settings import BaseSettings, SettingsConfigDict


class OverexposureSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PHOTOSORT_OVEREXPOSURE_", env_file=".env", extra="ignore")

    # Mean luma (0-255) above which the photo counts as bright overall.
    brightness_threshold: float = 160.0
    # A pixel is a blown highlight when its luma is at or above this level.
    highlight_level: int = 250
    # Fraction of blown highlights above which the photo is OVEREXPOSED (together with brightness).
    highlight_ratio: float = 0.06
    # Exposure on the face (both 0 = off; enabled by the "Judge exposure on the face" slider, Portrait
    # preset). In dark venues the frame averages far below `brightness_threshold` even when the
    # spot-lit face is blown, so a face (>= MIN_FACE_WIDTH) is also OVEREXPOSED when its 99th-percentile
    # luma is above `face_highlight` (skin highlights near white) or its mean is above `face_brightness`.
    face_highlight: float = 0.0
    face_brightness: float = 0.0
