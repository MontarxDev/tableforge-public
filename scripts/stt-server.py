#!/usr/bin/env python3
"""
Tiny local speech-to-text server for Tableforge push-to-talk, backed by faster-whisper.

Speaks the same API as whisper.cpp's `whisper-server`, so the host can use either:
    GET  /            -> 200 "ok" (health)
    POST /inference   -> multipart form with `file` (webm/ogg/mp4/wav/mp3) -> {"text": "..."}

    python3 -m venv ~/.local/share/tableforge/stt-venv
    ~/.local/share/tableforge/stt-venv/bin/pip install faster-whisper
    ~/.local/share/tableforge/stt-venv/bin/python scripts/stt-server.py --model base.en --port 8178

Runs on CPU (int8) by default so it never fights the LLM for the GPU. Binds 127.0.0.1 only.
"""
import argparse
import json
import os
import sys
import tempfile
import time
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ap = argparse.ArgumentParser()
ap.add_argument("--model", default=os.environ.get("TF_WHISPER_MODEL", "base.en"))
ap.add_argument("--host", default="127.0.0.1")
ap.add_argument("--port", type=int, default=8178)
ap.add_argument("--device", default="cpu")
ap.add_argument("--compute-type", default="int8")
ap.add_argument("--language", default="en")
ap.add_argument("--cpu-threads", type=int, default=None)
args = ap.parse_args()

from faster_whisper import WhisperModel  # noqa: E402  (import after argparse so --help is instant)

print(f"loading faster-whisper model {args.model} on {args.device}/{args.compute_type}…", flush=True)
_kw = {"device": args.device, "compute_type": args.compute_type}
if args.cpu_threads:
    _kw["cpu_threads"] = args.cpu_threads
MODEL = WhisperModel(args.model, **_kw)
print(f"stt-server ready on http://{args.host}:{args.port}", flush=True)
MAX = 25 * 1024 * 1024


def extract_audio(ctype: str, body: bytes):
    if ctype.startswith("multipart/form-data"):
        msg = BytesParser(policy=email_policy).parsebytes(b"Content-Type: " + ctype.encode() + b"\r\n\r\n" + body)
        for part in msg.iter_parts():
            if part.get_param("name", header="content-disposition") == "file":
                return part.get_payload(decode=True), part.get_filename() or "audio"
        return None, None
    return body, "audio"


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        body = b"ok"
        self.send_response(200)
        self.send_header("content-type", "text/plain")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path.split("?")[0] not in ("/inference", "/transcribe"):
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("content-length") or 0)
        if n <= 0 or n > MAX:
            return self._json(413 if n > MAX else 400, {"error": "audio body required (max 25 MB)"})
        audio, name = extract_audio(self.headers.get("content-type", ""), self.rfile.read(n))
        if not audio:
            return self._json(400, {"error": "multipart field `file` required"})
        suffix = os.path.splitext(name or "")[1] or ".webm"
        t0 = time.time()
        with tempfile.NamedTemporaryFile(suffix=suffix) as f:
            f.write(audio)
            f.flush()
            try:
                segments, info = MODEL.transcribe(f.name, language=args.language or None, vad_filter=True, beam_size=1)
                text = " ".join(s.text.strip() for s in segments).strip()
            except Exception as e:  # undecodable audio etc.
                return self._json(400, {"error": f"transcription failed: {e}"})
        self._json(200, {"text": text, "duration": round(getattr(info, "duration", 0.0), 2), "seconds": round(time.time() - t0, 2)})

    def log_message(self, fmt, *a):
        sys.stderr.write("stt-server: " + fmt % a + "\n")


ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()
