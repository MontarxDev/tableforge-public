#!/usr/bin/env bash
# One-time download of the free offline diarization models (~48 MB) + Python deps (CPU only).
set -euo pipefail
D="${TF_DIARIZE_MODELS:-$HOME/.local/share/tableforge/diarize}"
mkdir -p "$D"; cd "$D"
R=https://github.com/k2-fsa/sherpa-onnx/releases/download
[ -f sherpa-onnx-pyannote-segmentation-3-0/model.onnx ] || { curl -fsSLO $R/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2; tar xjf sherpa-onnx-pyannote-segmentation-3-0.tar.bz2; rm -f sherpa-onnx-pyannote-segmentation-3-0.tar.bz2; }
[ -f nemo_en_titanet_small.onnx ] || curl -fsSLO $R/speaker-recongition-models/nemo_en_titanet_small.onnx
[ -f 3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx ] || curl -fsSLO $R/speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx
[ -d venv ] || python3 -m venv venv
venv/bin/pip -q install sherpa-onnx soundfile numpy
echo "Diarization ready in $D (python: $D/venv/bin/python)"
