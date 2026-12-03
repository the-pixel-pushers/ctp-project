# ctp-projects

Run the backend and frontend in two terminals.

## Backend (http://localhost:8000)

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt      # Windows: .venv\Scripts\pip ...
.venv/bin/uvicorn app.main:app --reload --reload-dir app         # Windows: .venv\Scripts\uvicorn ...
```

## Frontend (http://localhost:5173)

```bash
cd frontend
npm install
npm run dev
```

The Vite dev server forwards `/api/*` to the backend on port 8000, so no extra config is needed.
To use a backend somewhere else, set `VITE_API_URL` (e.g. `VITE_API_URL=http://localhost:8000 npm run dev`).

## Deployment

The frontend is a static site on **Vercel**; the backend (FastAPI + CLIP, ~2 GB with the model) runs as a
Docker container on **Google Cloud Run**, which scales to zero when idle (light use stays in the free tier).

**Backend** (from the repo root, after committing; needs the gcloud CLI, `gcloud auth login`, and a
project with billing enabled):

```bash
CORS_ORIGINS='["https://photocull.vercel.app"]' \
CORS_ORIGIN_REGEX='https://photocull(-[a-z0-9-]+)?\.vercel\.app' \
backend/scripts/deploy_cloudrun.sh <gcp-project-id>
```

The script enables the needed APIs, builds `backend/Dockerfile` with Cloud Build (about 10 minutes the
first time) and prints the service URL. The CORS variables are optional; `CORS_ORIGIN_REGEX` admits
Vercel's per-branch preview URLs. Instances are capped at 2.

**Frontend**: import the repo in Vercel with *Root Directory* `frontend` and the environment variable
`VITE_API_URL=<the Cloud Run URL>`. Vercel redeploys on every push to `main`.

The first request after an idle spell starts a container and loads CLIP, so it takes 10–20 seconds.
`backend/scripts/deploy_space.sh` deploys to a Hugging Face Space instead, which now needs a PRO account.
