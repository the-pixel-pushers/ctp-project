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
Docker container on a **Hugging Face Space** (free CPU tier).

**Backend** (from the repo root, after committing):

```bash
backend/.venv/bin/hf auth login                          # once, with a write token
backend/scripts/deploy_space.sh <hf-username>/photocull-api
```

The script uploads the committed `backend/` folder and the Space rebuilds the image (about 10 minutes).
In the Space's *Settings → Variables*, set:

| Variable | Example |
|---|---|
| `PHOTOSORT_CORS_ORIGINS` | `["https://photocull.vercel.app"]` |
| `PHOTOSORT_CORS_ORIGIN_REGEX` | `https://photocull(-[a-z0-9-]+)?\.vercel\.app` (preview deploys) |

**Frontend**: import the repo in Vercel with *Root Directory* `frontend` and the environment variable
`VITE_API_URL=https://<hf-username>-photocull-api.hf.space`. Vercel redeploys on every push to `main`.

Free Spaces sleep after 48 hours without traffic; the first request afterwards takes about a minute.
