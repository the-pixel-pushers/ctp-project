#!/usr/bin/env bash
# Deploy the backend to a Hugging Face Space (Docker), creating the Space on first run.
#
#   backend/scripts/deploy_space.sh <hf-username>/<space-name>
#
# One-time setup: `backend/.venv/bin/hf auth login` with a token that has write access.
# Uploads the *committed* backend (git archive, so .venv, .env and local files never go up) plus a
# README carrying the Space's settings. The Space rebuilds the Docker image after every upload.
set -euo pipefail

space="${1:?usage: $0 <hf-username>/<space-name>}"
root="$(git rev-parse --show-toplevel)"
hf="$root/backend/.venv/bin/hf"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

if ! git -C "$root" diff --quiet HEAD -- backend; then
  echo "warning: uncommitted backend changes are NOT deployed (only HEAD is)" >&2
fi

git -C "$root" archive HEAD:backend | tar -x -C "$out"
rm -rf "$out/tests" "$out/scripts"

# Spaces read their settings from the README's front matter; port 7860 matches the Dockerfile.
{
  printf -- '---\ntitle: PhotoCull API\nsdk: docker\napp_port: 7860\npinned: false\n---\n\n'
  cat "$out/README.md"
} > "$out/README.space"
mv "$out/README.space" "$out/README.md"

# Public, so the browser can call the API without a Hugging Face login.
"$hf" repos create "$space" --type space --sdk docker --public --exist-ok >/dev/null
"$hf" upload "$space" "$out" . --type space \
  --commit-message "Deploy $(git -C "$root" rev-parse --short HEAD)"

owner="${space%%/*}"
name="${space#*/}"
echo
echo "Uploaded. Build logs: https://huggingface.co/spaces/$space?logs=build"
echo "API (once built):     https://$(echo "$owner-$name" | tr '[:upper:]_.' '[:lower:]--').hf.space/health"
