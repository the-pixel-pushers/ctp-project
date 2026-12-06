<div align="center">

# PhotoCull

**Find your keepers.** Drop a whole shoot in your browser, and PhotoCull flags the blurry, blown-out and too-dark frames,
tags what's in each one, stacks the near-duplicates and leaves the final call to you.

<a href="https://photocull-chi.vercel.app"><img alt="Try PhotoCull live" src="https://img.shields.io/badge/%E2%96%B6%20Try%20it%20live-photocull--chi.vercel.app-c84f1e?style=for-the-badge"></a>

![React 19](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![TypeScript 6](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)
![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06b6d4?logo=tailwindcss&logoColor=white)
![Python 3.12+](https://img.shields.io/badge/Python-3.12+-3776ab?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![OpenCV](https://img.shields.io/badge/OpenCV-5c3ee8?logo=opencv&logoColor=white)
![CLIP](https://img.shields.io/badge/OpenCLIP-zero--shot-8a63d2)

<img src="docs/media/demo.gif" alt="Demo: dropping 19 photos into PhotoCull, analyzing them, then picking, rejecting and filtering the results in the gallery" width="900">

<sub>19 photos in, 6 flagged, a preset suggested, keepers picked from the keyboard.</sub>

[Features](#features) ·
[How it works](#how-it-works) ·
[Scene presets](#scene-presets) ·
[Run it locally](#run-it-locally) ·
[API](#api) ·
[Deployment](#deployment) ·
[Team](#team)

</div>

---

## Why PhotoCull?

You come home from a game, a gig or a trip with 1,200 frames. Maybe 300 are worth keeping. Culling them by eye takes
hours, and most of that time goes on the obvious rejects: missed focus, camera shake, frames lost to shadow.

PhotoCull handles that first pass. It reads every frame for **sharpness**, **exposure** and **subject**, so you only
spend your attention on the photos that are actually in the running.

- **Nothing to install.** It runs in the browser. Photos are sent to the server only to be analyzed, and they're
  **never stored** (they stay in memory and are never written to disk or a database).
- **It understands intent.** A portrait with a creamy background isn't "blurry". A low-key concert shot isn't
  "underexposed". Scene presets and a face-aware blur check keep those photos out of the reject pile.
- **You stay in charge.** Every flag is a suggestion. Pick, reject and rate from the keyboard, then download only your
  keepers in their original quality.

## Features

<table>
<tr>
<td width="50%" valign="top">

### Drop a shoot, pick a scene

Drag in JPGs or PNGs (originals up to 100 MB each). Choose a scene preset, or let PhotoCull suggest one after the
first pass.

<img src="docs/media/presets.jpg" alt="Upload screen showing 19 photos ready, the scene preset chips and the Analyze button">

</td>
<td width="50%" valign="top">

### See what needs attention

Filter by **Sharp**, **Blurry**, **Over-exposed**, **Under-exposed** or **Has issues**, then narrow it down by
subject (people, animals, vehicles…) or face count.

<img src="docs/media/issues.jpg" alt="Gallery filtered to Has issues, showing six flagged photos and the keyboard shortcut bar">

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Judge in the loupe

Press <kbd>Space</kbd> to open the full-resolution loupe, which shows the verdict, its confidence and the photo's
details. Move with the arrow keys and decide with one keystroke.

<img src="docs/media/loupe.jpg" alt="Loupe view of an owl photo with Pick, Reject and rating controls and a suggestion to reject as under-exposed">

</td>
<td width="50%" valign="top">

### Tune it to your taste

Plain-language sliders like *Sharpness strictness*, *Shadow tolerance* and *Face focus*. Change one and
re-analyze the gallery in place.

<img src="docs/media/tuning.jpg" alt="Detection tuning panel with scene presets and sliders for sharpness, subject size, highlights, shadows and face focus">

</td>
</tr>
</table>

<img src="docs/media/gallery.jpg" alt="Gallery overview with counts of sharp, flagged, picked and total photos and a banner suggesting the Portrait / bokeh preset">

### And also

| Feature | What it does |
|---|---|
| 🧠 **Preset suggestions** | After a batch, PhotoCull guesses the scene ("Looks like a Portrait / bokeh session (63%)") and re-analyzes with one click. |
| 🗂️ **Stack similar** | Bursts and near-identical frames collapse into one tile. Press <kbd>K</kbd> to keep the best frame of a stack. |
| 🏷️ **Subject tagging** | CLIP zero-shot classification tags each frame as people, animals, vehicles, food, nature, city, flowers, documents, so you can filter or search by subject. |
| 📦 **Big shoots** | Uploads are shrunk in the browser and sent in parallel batches. The loupe keeps only a few 60 MP originals in memory at a time. |
| ⬇️ **Originals out** | *Download picked* exports the files you kept, untouched. The server never sends image bytes back. |

### Keyboard shortcuts

| Key | Action | | Key | Action |
|---|---|---|---|---|
| <kbd>P</kbd> | Pick | | <kbd>Space</kbd> / <kbd>Enter</kbd> | Open or close the loupe |
| <kbd>X</kbd> | Reject | | <kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | Move between photos |
| <kbd>U</kbd> | Unflag | | <kbd>A</kbd> | Accept PhotoCull's suggestion |
| <kbd>1</kbd>–<kbd>5</kbd> | Rate (<kbd>0</kbd> clears) | | <kbd>S</kbd> / <kbd>K</kbd> | Open a stack / keep its best frame |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> | Undo | | <kbd>Ctrl</kbd> + <kbd>A</kbd> | Select all visible photos |

## How it works

```mermaid
flowchart LR
    A["Browser: drop photos"] -->|"shrunk copies, in batches"| B["POST /api/v1/cull-batch"]
    B --> C["Decode once into a 1000 px proxy"]
    C --> D["Blur"]
    C --> E["Over / under exposure"]
    C --> F["Scene + faces (YuNet)"]
    C --> G["Subject (CLIP)"]
    D & E & F & G --> H["Flags, scores, metrics"]
    H --> I["Gallery: you pick, reject, rate"]
```

Each upload is decoded **once** into a small working proxy, and every analyzer runs on it in a shared thread pool.
The analyzers are plug-ins: each returns a flag (`SHARP`, `BLURRY`, `UNDEREXPOSED`…), a score from 0 to 1 and the
metrics behind it. One broken photo or one failing analyzer never fails the whole batch.

<details>
<summary><b>🔍 Blur: why a portrait with a soft background isn't flagged</b></summary>

<br>

A single "how sharp is this photo" number punishes exactly the photos you want to keep: a bird on a creamy background
is mostly blur. So PhotoCull builds a **local sharpness map** instead:

1. The frame is split into a grid of tiles, and each tile gets a Laplacian-variance sharpness score.
2. Flat tiles (sky, walls) are ignored, and the biggest connected cluster of sharp tiles is treated as the subject.
3. The photo is `SHARP` if enough of it is in focus, `SHALLOW_FOCUS` if a clear subject stands out from a much softer
   background, and `BLURRY` otherwise.
4. **Re-blur rescue.** Clean, low-texture photos (dunes, calm water) have little detail but crisp edges. Before a
   photo is called `BLURRY`, PhotoCull blurs it again and measures how much edge contrast is lost
   (Crété et al., 2007). Crisp edges lose a lot; already-blurred ones don't.
   On 133 hand-picked good landscapes this cut false `BLURRY` flags from 100% to 3%.
5. **Face focus** (Portrait preset). When there's a face, the face decides. It's measured on a crop from the
   full-resolution original, because a few pixels of camera shake on a 61 MP frame vanish in a 1000 px proxy.

</details>

<details>
<summary><b>☀️ Exposure: histograms, and faces in dark venues</b></summary>

<br>

The over- and underexposure analyzers read the luma histogram. A photo is flagged only when it is **both** too bright
(or too dark) on average **and** has a large share of clipped pixels, so a black background alone doesn't trigger it.

In dark venues the frame is mostly the room, not the model. With *Judge exposure on the face* turned on, the
detected face decides instead. On 196 hand-labeled runway photos, the face measures separated good from bad exposure
far better than whole-frame ones.

</details>

<details>
<summary><b>🏷️ Subject: zero-shot tagging with CLIP</b></summary>

<br>

Each category (people, animals, vehicles, food, nature, city, flowers, documents) is described by a few text prompts and embedded once at
startup. Each photo is embedded with OpenCLIP and matched against those categories. A catch-all `other` category
competes too, so a random object isn't forced into the closest real category, and low-confidence matches become
`UNCATEGORIZED`.

</details>

<details>
<summary><b>🎯 Preset suggestions</b></summary>

<br>

After a batch is analyzed with default settings, PhotoCull turns each photo's metrics (dark share, vivid stage light,
soft texture, face size) and any EXIF camera settings into simple indicators. Rules are checked in priority order
(people → concert → wildlife → sports → …). The first one matching at least 3 photos and 40% of the batch becomes the
suggestion, and the next most likely presets are listed as alternatives.

</details>

## Scene presets

| Preset | Use it for |
|---|---|
| **Default** | Balanced settings for general photos |
| **Strict cull** / **Lenient cull** | Keep fewer or more photos, whatever the scene |
| **Portrait / bokeh** | Sharp subject, soft background. Judges focus and exposure on the face |
| **Wildlife / telephoto** | Small subjects far away |
| **Sports / action** | Motion, panning, busy backgrounds |
| **Landscape** | Big skies, calm water, snow and sand that would otherwise read as blurry |
| **Macro** | Razor-thin depth of field |
| **Night / low-key** | Darkness is intentional |
| **High-key** | Bright, airy scenes are intentional |
| **Concert / events** | Stage light, dark venues, coloured spots |

## Run it locally

**Prerequisites:** Python 3.12+ and Node.js 20.19+. The first backend start downloads the CLIP model weights.

<table>
<tr><th>1. Backend · <code>http://localhost:8000</code></th><th>2. Frontend · <code>http://localhost:5173</code></th></tr>
<tr>
<td valign="top">

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\...  macOS/Linux: .venv/bin/...
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --reload-dir app
```

</td>
<td valign="top">

```bash
cd frontend
npm install
npm run dev
```

</td>
</tr>
</table>

Open http://localhost:5173. The Vite dev server forwards `/api/*` to port 8000, so no extra configuration is needed.
To point the frontend at another backend, set `VITE_API_URL` (for example `VITE_API_URL=http://localhost:8000 npm run dev`).

> [!TIP]
> Set `PHOTOSORT_CLASSIFY_ENABLED=false` to skip loading CLIP. The backend then starts in seconds, and only subject
> tagging is turned off.

<details>
<summary><b>Tests and linting</b></summary>

<br>

```bash
# backend (install requirements-dev.txt first)
cd backend
.venv/bin/pytest
.venv/bin/ruff check . && .venv/bin/ruff format .

# frontend
cd frontend
npm run lint
npm run build
```

The backend tests use synthetic images (sharp, blurry, bokeh, landscape) generated in `tests/conftest.py`, and never
load the CLIP model.

</details>

## API

Interactive docs live at `http://localhost:8000/docs`.

| Method | Endpoint | What it does |
|---|---|---|
| `POST` | `/api/v1/cull-batch` | Analyze a batch of photos (multipart `files`, optional `tuning` JSON) |
| `GET` | `/api/v1/settings` | The tuning catalog: sliders, presets and live defaults |
| `POST` | `/api/v1/suggest-preset` | Suggest a scene preset from a batch's flags and metrics |

```bash
curl -F "files=@img_01.jpg" -F "files=@img_02.jpg" http://localhost:8000/api/v1/cull-batch
```

<details>
<summary><b>Example response</b></summary>

<br>

```json
{
  "batch_id": "6f1c…",
  "total_processed": 1,
  "results": [
    {
      "index": 0,
      "filename": "img_01.jpg",
      "status": "ok",
      "analyses": {
        "blur":           { "status": "ok", "flag": "SHALLOW_FOCUS", "score": 0.81, "metrics": { "sharp_area": 0.18 } },
        "overexposure":   { "status": "ok", "flag": "OK",            "score": 0.92, "metrics": { "highlight_ratio": 0.01 } },
        "underexposure":  { "status": "ok", "flag": "OK",            "score": 0.88, "metrics": { "shadow_ratio": 0.02 } },
        "scene":          { "status": "ok", "flag": "OK",            "score": 1.0,  "metrics": { "face_width": 0.0 } },
        "classification": { "status": "ok", "flag": "ANIMALS",       "score": 0.74, "metrics": { "animals": 0.74 } }
      }
    }
  ]
}
```

The full schema is in [`backend/app/schemas.py`](backend/app/schemas.py).

</details>

## Project structure

```text
ctp-project/
├── backend/                 FastAPI service (stateless, nothing written to disk)
│   ├── app/
│   │   ├── api.py           HTTP routes
│   │   ├── processing.py    upload handling and thread-pool fan-out
│   │   ├── imaging.py       decode once → proxy, gray, luma, faces, EXIF
│   │   ├── tuning.py        user-editable params, sliders, presets
│   │   ├── suggest.py       preset suggestion rules
│   │   └── analyzers/       blur · overexposure · underexposure · scene · classification
│   ├── tests/
│   └── scripts/             deploy_cloudrun.sh, suggest_report.py
├── frontend/                React + TypeScript + Vite + Tailwind
│   └── src/
│       ├── components/      UploadView, GalleryView, Loupe, TuningPanel, …
│       └── lib/             API client, batching, stacks, culling state, downloads
└── docs/media/              screenshots and the demo GIF used in this README
```

**Adding an analyzer:** create `backend/app/analyzers/<name>/`, subclass `Analyzer`, and add one line to
`analyzers/registry.py`. Its results appear in the response under its name, with no schema or endpoint changes.

## Deployment

The live app runs on two free-tier-friendly services:

- **Frontend:** a static site on **Vercel**, redeployed on every push to `main`.
- **Backend:** a Docker container on **Google Cloud Run** (FastAPI + CLIP, about 2 GB), which scales to zero when idle.

> [!NOTE]
> The first analysis after an idle spell starts a container and loads CLIP, so it can take up to a minute. After that,
> it's fast.

<details>
<summary><b>Deploy your own</b></summary>

<br>

**Backend.** From the repo root, after committing. This needs the gcloud CLI, `gcloud auth login`, and a project with
billing enabled.

```bash
CORS_ORIGINS='["https://photocull-chi.vercel.app"]' \
CORS_ORIGIN_REGEX='https://photocull(-[a-z0-9-]+)?\.vercel\.app' \
backend/scripts/deploy_cloudrun.sh <gcp-project-id>
```

The script enables the needed APIs, builds `backend/Dockerfile` with Cloud Build (about 10 minutes the first time) and
prints the service URL. The CORS variables are optional. `CORS_ORIGIN_REGEX` also admits Vercel's per-branch preview
URLs. Instances are capped at 2.

**Frontend.** Import the repo in Vercel with *Root Directory* `frontend` and set the environment variable
`VITE_API_URL=<the Cloud Run URL>`.

`backend/scripts/deploy_space.sh` deploys to a Hugging Face Space instead, which now needs a PRO account.

</details>

## Team

Built by **the Pixel Pushers**:

- Bismar
- PawelC4
- Aditta Kirttania

## Acknowledgments

- [OpenCLIP](https://github.com/mlfoundations/open_clip) for zero-shot subject tagging
- [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) face detector from the OpenCV model zoo (MIT)
- [lucide](https://lucide.dev) for the icons
- Demo photos from [Pexels](https://www.pexels.com) and [Pixabay](https://pixabay.com). A few were blurred or darkened on purpose for the demo.
