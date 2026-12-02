from pydantic_settings import BaseSettings, SettingsConfigDict


class UnderexposureSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PHOTOSORT_UNDEREXPOSURE_", env_file=".env", extra="ignore")

    # Mean luma (0-255) below which the photo counts as dark overall.
    brightness_threshold: float = 80.0
    # A pixel is a crushed shadow when its luma is at or below this level.
    shadow_level: int = 5
    # Fraction of crushed shadows above which the photo is UNDEREXPOSED (together with darkness).
    shadow_ratio: float = 0.06
    # Exposure on the face (0 = off; enabled by the "Judge exposure on the face" slider, Portrait
    # preset). When a face (>= MIN_FACE_WIDTH) is found, it decides: UNDEREXPOSED when its mean luma is
    # below this. In dark venues the frame is dark by design, so the frame rule flags lit models.
    face_darkness: float = 0.0
