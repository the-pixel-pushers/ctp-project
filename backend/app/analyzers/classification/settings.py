from pydantic_settings import BaseSettings, SettingsConfigDict


class ClassificationSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PHOTOSORT_CLASSIFY_", env_file=".env", extra="ignore")

    # Off switch: loading CLIP pulls in torch (~700 MB) and the model weights (~600 MB, downloaded
    # and cached by Hugging Face on first run). Tests turn it off; see tests/conftest.py.
    enabled: bool = True

    # open_clip model + pretrained weights. ViT-B-32 is the speed/accuracy sweet spot on CPU.
    model_name: str = "ViT-B-32"
    pretrained: str = "laion2b_s34b_b79k"
    # Intra-op threads per inference. The pipeline already runs one image per worker thread,
    # so keep this low to avoid oversubscribing the CPU.
    torch_threads: int = 1

    # If the best category's probability is below this, the photo is flagged UNCATEGORIZED.
    min_confidence: float = 0.35

    # category -> text prompts describing it. Prompts are averaged ("prompt ensembling"), so
    # cover the different ways the subject shows up in photos; a category whose prompts are all
    # one narrow situation (e.g. only selfies) misses everything else. Override as JSON in
    # PHOTOSORT_CLASSIFY_CATEGORIES.
    categories: dict[str, list[str]] = {
        # Specific to *humans* (a generic "a portrait photo" also matched animal and object
        # close-ups), but covering the many ways people appear: faces are often cropped or out of
        # frame in event, fashion and stage photos. Check changes against a set of people photos
        # that is diverse in skin tone, gender, age and framing; CLIP's accuracy is known to vary
        # across demographic groups.
        "people": [
            "a photo of a person",
            "a photo of a woman",
            "a photo of a man",
            "a photo of a child",
            "a group photo of people",
            "a selfie of a person",
            "a photo of a person wearing clothes",
            "a photo of a fashion model",
            "a photo of a performer on stage",
            "a photo of people at an event",
        ],
        "animals": [
            "a photo of a pet",
            "a photo of a dog",
            "a photo of a cat",
            "a photo of a bird",
            "a photo of a wild animal",
        ],
        "food": ["a photo of food", "a photo of a meal on a plate", "a photo of a drink"],
        "nature": ["a landscape photo", "a photo of mountains", "a photo of a beach", "a photo of a forest"],
        "flowers": ["a photo of a flower", "a close-up photo of flowers", "a bouquet of flowers"],
        "city": ["a photo of a city street", "a photo of a building", "a photo of architecture"],
        "vehicles": ["a photo of a car", "a photo of a vehicle", "a photo of an airplane"],
        "documents": [
            "a screenshot",
            "a photo of a document",
            "a photo of a receipt",
            "a photo of a whiteboard",
        ],
    }

    # Catch-all "none of the above" category. Softmax always picks *some* category, so without
    # this, photos that fit nothing (objects, textures, abstract shots) get forced into the
    # vaguest one. It competes like a normal category; when it wins, the photo is UNCATEGORIZED.
    # Set to [] to disable.
    other_prompts: list[str] = [
        "a photo of an object",
        "a photo of a household item",
        "a close-up photo of a texture",
        "an abstract pattern",
        "a plain background",
        "a photo of a symbol or logo",
    ]
