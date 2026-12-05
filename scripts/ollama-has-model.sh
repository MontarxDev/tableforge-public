#!/usr/bin/env bash
# Return 0 if an Ollama /api/tags payload lists the model.
# A bare name (tableforge-dm) matches that name or name:latest — Ollama stores
# untagged pulls as "tableforge-dm:latest", so a quote-exact grep of the bare
# name is a false "not pulled". A tagged name (gemma4:12b) matches that tag only.
set -euo pipefail
tags="${1:-}"
model="${2:-}"
[ -n "$model" ] || exit 1
case "$model" in
  *:*) printf '%s' "$tags" | grep -Fq "\"$model\"" ;;
  *)   printf '%s' "$tags" | grep -Eq "\"$model(\"|:latest\")" ;;
esac
