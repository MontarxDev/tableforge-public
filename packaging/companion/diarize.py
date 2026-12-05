#!/usr/bin/env python3
"""Tableforge DM Companion: offline speaker diarization (sherpa-onnx, Apache-2.0).

Usage: diarize.py audio.wav [--speakers N] [--threshold 0.5]
Prints JSON: {"segments":[{"start":s,"end":s,"speaker":"S0"}...]} on stdout.
Models (free, downloaded once by fetch-models.sh) live in $TF_DIARIZE_MODELS
(default ~/.local/share/tableforge/diarize):
  sherpa-onnx-pyannote-segmentation-3-0/model.onnx  (MIT, pyannote 3.0 export)
  nemo_en_titanet_small.onnx                         (CC-BY-4.0 NVIDIA TitaNet)
Runs on CPU only; nothing leaves the machine.
"""
import json, os, sys, argparse
import numpy as np
import soundfile as sf
import sherpa_onnx

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wav")
    ap.add_argument("--speakers", type=int, default=-1)
    ap.add_argument("--threshold", type=float, default=None)
    ap.add_argument("--enroll", action="append", default=[], help="name=voice-sample.wav (named speakers: segments are matched to the closest enrolled voice)")
    ap.add_argument("--models", default=os.environ.get("TF_DIARIZE_MODELS", os.path.expanduser("~/.local/share/tableforge/diarize")))
    a = ap.parse_args()
    seg = os.path.join(a.models, "sherpa-onnx-pyannote-segmentation-3-0", "model.onnx")
    # Measured on the 4-voice fixture: TitaNet is best at matching enrolled voices (85%),
    # ERes2Net clusters unknown voices best (73% at 0.7). Override with TF_DIARIZE_EMBEDDING.
    default_emb = "nemo_en_titanet_small.onnx" if a.enroll else "3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"
    emb = os.path.join(a.models, os.environ.get("TF_DIARIZE_EMBEDDING", default_emb))
    if a.threshold is None:
        a.threshold = 0.3 if a.enroll else 0.7
    for p in (seg, emb):
        if not os.path.exists(p):
            print(json.dumps({"error": f"missing model {p}; run fetch-models.sh"})); sys.exit(2)
    cfg = sherpa_onnx.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(model=seg), num_threads=2, provider="cpu"),
        embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=emb, num_threads=2, provider="cpu"),
        clustering=sherpa_onnx.FastClusteringConfig(num_clusters=a.speakers, threshold=a.threshold),
        min_duration_on=0.3, min_duration_off=0.5)
    sd = sherpa_onnx.OfflineSpeakerDiarization(cfg)
    audio = load(a.wav, sd.sample_rate)
    res = sd.process(audio).sort_by_start_time()
    segs = [{"start": round(r.start, 2), "end": round(r.end, 2), "speaker": f"S{r.speaker}"} for r in res]
    if a.enroll:
        ext = sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=emb, num_threads=2, provider="cpu"))
        def embed(x):
            st = ext.create_stream(); st.accept_waveform(sd.sample_rate, x); st.input_finished()
            v = np.array(ext.compute(st)); return v / (np.linalg.norm(v) + 1e-9)
        names, refs = [], []
        for e in a.enroll:
            name, path = e.split("=", 1); names.append(name); refs.append(embed(load(path, sd.sample_rate)))
        refs = np.stack(refs)
        for s in segs:
            x = audio[int(s["start"] * sd.sample_rate):int(s["end"] * sd.sample_rate)]
            if len(x) < sd.sample_rate * 0.4: s["score"] = 0.0; continue
            sims = refs @ embed(x); i = int(np.argmax(sims))
            s["speaker"] = names[i]; s["score"] = round(float(sims[i]), 3)
    print(json.dumps({"segments": segs, "mode": "enrolled" if a.enroll else "clustered"}))

def load(path, rate):
    audio, sr = sf.read(path, dtype="float32", always_2d=True)
    audio = audio[:, 0]
    if sr != rate:
        n = int(len(audio) * rate / sr)
        audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    return audio

if __name__ == "__main__":
    main()
