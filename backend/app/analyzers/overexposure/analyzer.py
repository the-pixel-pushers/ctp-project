"""Overexposure detection from the luma histogram.

A photo is OVEREXPOSED only when it is bright overall *and* a large share of its pixels is
blown out. Either condition alone is not enough, so deliberately high-key shots (snow, white
backdrops) with intact highlights detail are not flagged.
"""

import numpy as np

from app.analyzers.base import AnalysisResult, Analyzer
from app.analyzers.luma import fraction_in_range, histogram_mean, severity
from app.analyzers.overexposure.settings import OverexposureSettings
from app.imaging import PreparedImage


class OverexposureAnalyzer(Analyzer):
    name = "overexposure"

    def __init__(self, settings: OverexposureSettings | None = None) -> None:
        self.settings = settings or OverexposureSettings()

    def analyze(self, image: PreparedImage) -> AnalysisResult:
        s = self.settings
        histogram = image.luma_histogram
        average = histogram_mean(histogram)
        highlights = fraction_in_range(histogram, s.highlight_level, 255)
        shadows = fraction_in_range(histogram, 0, 5)

        overexposed = average > s.brightness_threshold and highlights > s.highlight_ratio
        level = min(
            severity(average, s.brightness_threshold, 255.0),
            severity(highlights, s.highlight_ratio, 1.0),
        )
        metrics = {
            "average_brightness": round(average, 2),
            "highlight_ratio": round(highlights, 4),
            "shadow_ratio": round(shadows, 4),
        }
        face = image.face_luma if s.face_highlight > 0 or s.face_brightness > 0 else None
        if face is not None:
            # A blown face is overexposed however dark the room around it is. Either face measure
            # alone suffices, so the face severity is the larger of the two (each 0.5 at its cutoff).
            face_mean = float(face.mean())
            face_top = float(np.percentile(face, 99))
            face_levels = [
                severity(value, cutoff, 255.0)
                for value, cutoff in ((face_top, s.face_highlight), (face_mean, s.face_brightness))
                if cutoff > 0
            ]
            overexposed = overexposed or any(lv > 0.5 for lv in face_levels)
            level = max(level, *face_levels)
            metrics |= {"face_brightness": round(face_mean, 2), "face_highlight": round(face_top, 2)}
        return AnalysisResult(
            flag="OVEREXPOSED" if overexposed else "OK",
            score=round(1.0 - level, 4),
            metrics=metrics,
        )
