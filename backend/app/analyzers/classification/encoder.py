"""CLIP wrapper. The only file that touches torch/open_clip, imported lazily so the rest of the app
(and the test suite) runs without them installed."""

from typing import Protocol

import numpy as np


class ImageTextEncoder(Protocol):
    """Embeds images and text into the same space. Embeddings are L2-normalized."""

    logit_scale: float

    def encode_image(self, rgb: np.ndarray) -> np.ndarray:
        """(H, W, 3) uint8 RGB -> (D,) embedding."""
        ...

    def encode_texts(self, texts: list[str]) -> np.ndarray:
        """N strings -> (N, D) embeddings."""
        ...


class OpenClipEncoder:
    def __init__(self, model_name: str, pretrained: str, torch_threads: int) -> None:
        import open_clip
        import torch

        torch.set_num_threads(torch_threads)
        model, _, preprocess = open_clip.create_model_and_transforms(model_name, pretrained=pretrained)
        model.eval()
        self._torch = torch
        self._model = model
        self._preprocess = preprocess
        self._tokenizer = open_clip.get_tokenizer(model_name)
        self.logit_scale = float(model.logit_scale.detach().exp())

    def encode_image(self, rgb: np.ndarray) -> np.ndarray:
        from PIL import Image

        # open_clip's preprocess resizes the short side to 224 and center-crops.
        tensor = self._preprocess(Image.fromarray(rgb)).unsqueeze(0)
        with self._torch.inference_mode():
            embedding = self._model.encode_image(tensor, normalize=True)
        return embedding[0].numpy()

    def encode_texts(self, texts: list[str]) -> np.ndarray:
        with self._torch.inference_mode():
            embeddings = self._model.encode_text(self._tokenizer(texts), normalize=True)
        return embeddings.numpy()
