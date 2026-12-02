"""Content classification via CLIP zero-shot matching.

CLIP embeds images and text into a shared space. Each category is described by a few text
prompts ("a photo of a dog", ...); their embeddings are averaged into one vector per category,
computed once at startup. Per image we embed the photo, take its cosine similarity to every
category, and softmax those into probabilities.

A catch-all "other" category (from `other_prompts`) competes alongside the real ones, so photos
that fit none of them have somewhere to go instead of being forced into the vaguest category.

- flag: the top category, uppercased (PEOPLE, FOOD, ...), or UNCATEGORIZED if "other" wins
  or the top probability is below `min_confidence`.
- score: the top probability, i.e. how confident the label is.
- metrics: every category's probability (including "other"), so the frontend can also do
  multi-label sorting (e.g. "anything with people >= 0.3"), plus `match_similarity`.
"""

import numpy as np

from app.analyzers.base import AnalysisResult, Analyzer
from app.analyzers.classification.encoder import ImageTextEncoder, OpenClipEncoder
from app.analyzers.classification.settings import ClassificationSettings
from app.imaging import PreparedImage

UNCATEGORIZED = "UNCATEGORIZED"
OTHER = "other"  # internal label of the catch-all category built from `other_prompts`
MATCH_SIMILARITY = "match_similarity"


def softmax(x: np.ndarray) -> np.ndarray:
    exp = np.exp(x - x.max())
    return exp / exp.sum()


def category_embeddings(encoder: ImageTextEncoder, categories: dict[str, list[str]]) -> np.ndarray:
    """(C, D) matrix: the normalized mean of each category's prompt embeddings."""
    rows = []
    for name, prompts in categories.items():
        if not prompts:
            raise ValueError(f"Category {name!r} has no prompts")
        mean = encoder.encode_texts(prompts).mean(axis=0)
        rows.append(mean / np.linalg.norm(mean))
    return np.stack(rows)


class ClassificationAnalyzer(Analyzer):
    name = "classification"

    def __init__(
        self, settings: ClassificationSettings | None = None, encoder: ImageTextEncoder | None = None
    ) -> None:
        self.settings = settings or ClassificationSettings()
        if not self.settings.categories:
            raise ValueError("At least one category is required")
        # Loaded eagerly (at app startup) so the first request doesn't pay for it.
        self.encoder = encoder or OpenClipEncoder(
            self.settings.model_name, self.settings.pretrained, self.settings.torch_threads
        )
        categories = dict(self.settings.categories)
        if self.settings.other_prompts:
            if OTHER in categories:
                raise ValueError(f"{OTHER!r} is reserved for the catch-all category (other_prompts)")
            categories[OTHER] = self.settings.other_prompts
        self.labels = list(categories)
        self.text_embeddings = category_embeddings(self.encoder, categories)

    def analyze(self, image: PreparedImage) -> AnalysisResult:
        image_embedding = self.encoder.encode_image(image.rgb)
        similarities = self.text_embeddings @ image_embedding
        probs = softmax(self.encoder.logit_scale * similarities)

        best = int(np.argmax(probs))
        label, confidence = self.labels[best], float(probs[best])
        uncategorized = label == OTHER or confidence < self.settings.min_confidence
        flag = UNCATEGORIZED if uncategorized else label.upper()

        metrics = {label: round(float(p), 4) for label, p in zip(self.labels, probs, strict=True)}
        # Raw cosine similarity of the winning category: how well the photo matches it in absolute
        # terms (softmax only says how it compares to the others). Useful for tuning prompts.
        metrics[MATCH_SIMILARITY] = round(float(similarities[best]), 4)
        return AnalysisResult(flag=flag, score=round(confidence, 4), metrics=metrics)
