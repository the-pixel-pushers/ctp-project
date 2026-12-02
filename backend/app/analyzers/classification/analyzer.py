"""Content classification via CLIP zero-shot matching.

CLIP embeds images and text into a shared space. Each category is described by a few text
prompts ("a photo of a dog", ...); their embeddings are averaged into one vector per category,
computed once at startup. Per image we embed the photo, take its cosine similarity to every
category, and softmax those into probabilities.

- flag: the top category, uppercased (PEOPLE, FOOD, ...), or UNCATEGORIZED if the top
  probability is below `min_confidence`.
- score: the top probability, i.e. how confident the label is.
- metrics: every category's probability, so the frontend can also do multi-label sorting
  (e.g. "anything with people >= 0.3").
"""

import numpy as np

from app.analyzers.base import AnalysisResult, Analyzer
from app.analyzers.classification.encoder import ImageTextEncoder, OpenClipEncoder
from app.analyzers.classification.settings import ClassificationSettings
from app.imaging import PreparedImage

UNCATEGORIZED = "UNCATEGORIZED"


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
        self.labels = list(self.settings.categories)
        self.text_embeddings = category_embeddings(self.encoder, self.settings.categories)

    def analyze(self, image: PreparedImage) -> AnalysisResult:
        image_embedding = self.encoder.encode_image(image.rgb)
        logits = self.encoder.logit_scale * (self.text_embeddings @ image_embedding)
        probs = softmax(logits)

        best = int(np.argmax(probs))
        confidence = float(probs[best])
        flag = self.labels[best].upper() if confidence >= self.settings.min_confidence else UNCATEGORIZED

        return AnalysisResult(
            flag=flag,
            score=round(confidence, 4),
            metrics={label: round(float(p), 4) for label, p in zip(self.labels, probs, strict=True)},
        )
