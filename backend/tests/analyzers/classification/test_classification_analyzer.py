"""Uses a fake encoder with hand-picked vectors, so no torch or model download is needed."""

import numpy as np
import pytest

from app.analyzers.classification import ClassificationAnalyzer, ClassificationSettings
from app.analyzers.classification.analyzer import (
    MATCH_SIMILARITY,
    OTHER,
    UNCATEGORIZED,
    category_embeddings,
    softmax,
)
from app.imaging import PreparedImage
from tests.conftest import sharp_image

# 3-D toy embedding space: each axis is one "concept".
PROMPTS = {
    "a dog": [1.0, 0.0, 0.0],
    "a cat": [0.8, 0.6, 0.0],
    "a pizza": [0.0, 1.0, 0.0],
    "a beach": [0.0, 0.0, 1.0],
    "an object": [-1.0, 0.0, 0.0],
}
CATEGORIES = {"animals": ["a dog", "a cat"], "food": ["a pizza"], "nature": ["a beach"]}


def unit(v) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64)
    return v / np.linalg.norm(v)


class FakeEncoder:
    logit_scale = 100.0

    def __init__(self, image_vector) -> None:
        self.image_vector = unit(image_vector)
        self.seen_image: np.ndarray | None = None

    def encode_image(self, rgb: np.ndarray) -> np.ndarray:
        self.seen_image = rgb
        return self.image_vector

    def encode_texts(self, texts: list[str]) -> np.ndarray:
        return np.stack([unit(PROMPTS[t]) for t in texts])


def make(image_vector, min_confidence: float = 0.35, categories=CATEGORIES, other_prompts=()):
    settings = ClassificationSettings(
        categories=categories, min_confidence=min_confidence, other_prompts=list(other_prompts)
    )
    encoder = FakeEncoder(image_vector)
    return ClassificationAnalyzer(settings, encoder=encoder), encoder


def run(analyzer):
    return analyzer.analyze(PreparedImage(sharp_image(64, 48)))


@pytest.mark.parametrize(
    ("vector", "flag"),
    [([1, 0.1, 0], "ANIMALS"), ([0, 1, 0.05], "FOOD"), ([0.1, 0, 1], "NATURE")],
)
def test_top_category_becomes_flag(vector, flag):
    result = run(make(vector)[0])
    assert result.flag == flag
    assert result.score > 0.9


def test_metrics_are_per_category_probabilities():
    result = run(make([1, 0, 0])[0])
    probs = {k: v for k, v in result.metrics.items() if k != MATCH_SIMILARITY}
    assert set(probs) == set(CATEGORIES)
    assert sum(probs.values()) == pytest.approx(1.0, abs=1e-3)
    assert all(isinstance(v, float) and 0.0 <= v <= 1.0 for v in probs.values())
    assert result.score == max(probs.values())


def test_match_similarity_is_raw_cosine_of_winner():
    result = run(make([0, 0, 1])[0])  # identical to "a beach"
    assert result.flag == "NATURE"
    assert result.metrics[MATCH_SIMILARITY] == pytest.approx(1.0)


def test_catch_all_wins_for_photos_that_fit_no_category():
    """Without a catch-all, softmax would force this into the nearest real category."""
    vector = [-1, 0.05, 0]
    assert run(make(vector)[0]).flag != UNCATEGORIZED
    result = run(make(vector, other_prompts=["an object"])[0])
    assert result.flag == UNCATEGORIZED
    assert result.metrics[OTHER] > 0.9


def test_catch_all_does_not_steal_clear_matches():
    result = run(make([0, 1, 0], other_prompts=["an object"])[0])
    assert result.flag == "FOOD"
    assert OTHER in result.metrics


def test_other_is_reserved_when_catch_all_is_on():
    with pytest.raises(ValueError, match="reserved"):
        make([1, 0, 0], categories={**CATEGORIES, OTHER: ["a dog"]}, other_prompts=["an object"])


def test_ambiguous_image_is_uncategorized():
    """Similarities too close together to pick a winner: no label clears min_confidence."""
    analyzer, encoder = make([1, 1, 1], min_confidence=0.6)
    encoder.logit_scale = 1.0  # flatten the softmax so the categories stay near-uniform
    result = run(analyzer)
    assert result.flag == UNCATEGORIZED
    assert result.score < 0.6


def test_encoder_receives_rgb():
    analyzer, encoder = make([1, 0, 0])
    img = np.zeros((10, 10, 3), dtype=np.uint8)
    img[..., 0] = 255  # blue in BGR
    analyzer.analyze(PreparedImage(img))
    assert encoder.seen_image is not None
    assert encoder.seen_image[0, 0].tolist() == [0, 0, 255]


def test_prompts_are_averaged_per_category():
    matrix = category_embeddings(FakeEncoder([1, 0, 0]), CATEGORIES)
    assert matrix.shape == (3, 3)
    np.testing.assert_allclose(np.linalg.norm(matrix, axis=1), 1.0)
    # "animals" sits between "a dog" and "a cat".
    np.testing.assert_allclose(matrix[0], unit(unit(PROMPTS["a dog"]) + unit(PROMPTS["a cat"])))


def test_invalid_categories_rejected():
    with pytest.raises(ValueError):
        make([1, 0, 0], categories={})
    with pytest.raises(ValueError):
        make([1, 0, 0], categories={"empty": []})


def test_softmax_is_stable_for_large_logits():
    probs = softmax(np.array([1000.0, 999.0, 0.0]))
    assert np.isfinite(probs).all()
    assert probs.sum() == pytest.approx(1.0)
