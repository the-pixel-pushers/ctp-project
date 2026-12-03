#!/usr/bin/env bash
# Deploy the backend to Google Cloud Run (built from backend/Dockerfile by Cloud Build).
#
#   backend/scripts/deploy_cloudrun.sh <gcp-project-id> [region]
#
# Optional, to let the deployed frontend call the API (see PHOTOSORT_CORS_* in app/config.py):
#   CORS_ORIGINS='["https://photocull.vercel.app"]' \
#   CORS_ORIGIN_REGEX='https://photocull(-[a-z0-9-]+)?\.vercel\.app' \
#   backend/scripts/deploy_cloudrun.sh <gcp-project-id>
#
# One-time setup: install the gcloud CLI, `gcloud auth login`, and enable billing on the project.
# Uploads the *committed* backend (git archive, so .venv, .env and local files never go up).
set -euo pipefail

project="${1:?usage: $0 <gcp-project-id> [region]}"
region="${2:-us-east1}"
service="photocull-api"
root="$(git rev-parse --show-toplevel)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

command -v gcloud >/dev/null || { echo "gcloud not found: install the Google Cloud CLI first" >&2; exit 1; }
if ! git -C "$root" diff --quiet HEAD -- backend; then
  echo "warning: uncommitted backend changes are NOT deployed (only HEAD is)" >&2
fi

echo "==> Enabling Cloud Run, Cloud Build and Artifact Registry (no-op if already on)"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  --project "$project"

# Source deploys build as the Compute Engine default service account. It needs Cloud Run Builder, and
# on new projects also Service Usage Consumer (the build otherwise fails with PERMISSION_DENIED on
# serviceusage.services.use, which Cloud Run Builder doesn't include).
echo "==> Granting the build service account the roles it needs"
number="$(gcloud projects describe "$project" --format='value(projectNumber)')"
for role in roles/run.builder roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$project" \
    --member="serviceAccount:${number}-compute@developer.gserviceaccount.com" \
    --role="$role" --condition=None --quiet >/dev/null
done

git -C "$root" archive HEAD:backend | tar -x -C "$out"

env_flags=()
vars=()
[[ -n "${CORS_ORIGINS:-}" ]] && vars+=("PHOTOSORT_CORS_ORIGINS=$CORS_ORIGINS")
[[ -n "${CORS_ORIGIN_REGEX:-}" ]] && vars+=("PHOTOSORT_CORS_ORIGIN_REGEX=$CORS_ORIGIN_REGEX")
if ((${#vars[@]})); then
  # The values contain commas, so use "@" as gcloud's list delimiter (the ^@^ prefix).
  joined="$(IFS=@; echo "${vars[*]}")"
  env_flags=(--update-env-vars "^@^$joined")
fi

# Scale to zero when idle; at most 2 instances so a traffic spike can't run up a bill. 2 vCPU matches
# PHOTOSORT_MAX_WORKERS=2 in the Dockerfile; 2 GiB holds CLIP (~1 GB) plus a few uploads in flight.
echo "==> Building and deploying (the first build takes ~10 minutes)"
gcloud run deploy "$service" \
  --project "$project" --region "$region" --source "$out" \
  --memory 2Gi --cpu 2 --concurrency 4 --min-instances 0 --max-instances 2 \
  --cpu-boost --timeout 300 --allow-unauthenticated \
  ${env_flags[@]+"${env_flags[@]}"} --quiet

url="$(gcloud run services describe "$service" --project "$project" --region "$region" --format='value(status.url)')"
echo
echo "Deployed: $url"
echo "Check:    $url/health"
echo "Vercel:   VITE_API_URL=$url"
