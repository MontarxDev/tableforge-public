#!/usr/bin/env python3
"""
Tableforge scene audio generator.

Synthesises every ambience bed, music loop and the spell/victory SFX procedurally (numpy only),
mixes in a few Kenney CC0 one-shots (scripts/audio/sources), and encodes Ogg/Opus into
packages/client/public/audio/. All output is original work released CC0 (see docs/AUDIO_CREDITS.md).

Loops are built *circularly* (noise shaped in the frequency domain, LFOs with whole cycles,
events and reverb tails wrapped modulo the loop length) so every file loops seamlessly.

    python3 scripts/audio/generate_audio.py            # all
    python3 scripts/audio/generate_audio.py tavern combat
Requires: python3 + numpy, ffmpeg with libopus.
"""
import os
import subprocess
import sys

import numpy as np

SR = 32000
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "scripts", "audio", "sources")
OUT = os.path.join(ROOT, "packages", "client", "public", "audio")
TAU = 2 * np.pi


# ───────────────────────── helpers ─────────────────────────

def load(name, sr=SR):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", os.path.join(SRC, name), "-f", "f32le", "-ac", "1", "-ar", str(sr), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def write(rel, x, kbps=48):
    """x: (n,) mono or (n,2) stereo float in [-1,1] → Ogg/Opus."""
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if x.ndim == 1:
        x = np.stack([x, x], axis=1)
    x = np.clip(x, -1, 1).astype(np.float32)
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-c:a", "libopus", "-b:a", f"{kbps}k", "-vbr", "on", "-application", "audio", path],
        input=x.tobytes(), check=True,
    )
    print(f"  {rel:28s} {len(x) / SR:5.1f}s {os.path.getsize(path) // 1024:4d} KB")


def shaped_noise(n, rng, lo=20.0, hi=8000.0, tilt=0.0, order=2):
    """Circular (seamless) band-limited noise, unit RMS."""
    X = np.fft.rfft(rng.standard_normal(n))
    f = np.maximum(np.fft.rfftfreq(n, 1 / SR), 1e-3)
    mag = 1 / np.sqrt(1 + (lo / f) ** (2 * order)) / np.sqrt(1 + (f / hi) ** (2 * order))
    mag *= (f / 1000.0) ** tilt
    y = np.fft.irfft(X * mag, n)
    return y / (np.sqrt(np.mean(y ** 2)) + 1e-12)


def filt(x, lo=20.0, hi=16000.0, order=2):
    """Circular zero-phase band filter."""
    n = len(x)
    f = np.maximum(np.fft.rfftfreq(n, 1 / SR), 1e-3)
    mag = 1 / np.sqrt(1 + (lo / f) ** (2 * order)) / np.sqrt(1 + (f / hi) ** (2 * order))
    return np.fft.irfft(np.fft.rfft(x) * mag, n)


def lfo(n, cycles, phase=0.0):
    return 0.5 + 0.5 * np.sin(TAU * cycles * np.arange(n) / n + phase)


def slow_env(n, rng, k=(1, 2, 3, 5), depth=0.6):
    """Seamless random-ish slow envelope in [1-depth, 1]."""
    e = np.zeros(n)
    t = np.arange(n) / n
    for c in k:
        e += rng.uniform(0.3, 1) * np.sin(TAU * c * t + rng.uniform(0, TAU))
    e = (e - e.min()) / (e.max() - e.min() + 1e-12)
    return 1 - depth + depth * e


def place(buf, s, pos, gain=1.0):
    """Circularly add sample s (mono or stereo) into buf at pos."""
    n = len(buf)
    pos = int(pos) % n
    m = min(len(s), n)
    end = pos + m
    if end <= n:
        buf[pos:end] += gain * s[:m]
    else:
        k = n - pos
        buf[pos:] += gain * s[:k]
        buf[: m - k] += gain * s[k:m]


def reverb_ir(seconds, rng, damp_hz=4000.0, pre=0.01):
    m = int(seconds * SR)
    t = np.arange(m) / SR
    ir = rng.standard_normal(m) * np.exp(-6.9 * t / seconds)
    # darker tail
    X = np.fft.rfft(ir)
    f = np.maximum(np.fft.rfftfreq(m, 1 / SR), 1e-3)
    ir = np.fft.irfft(X / np.sqrt(1 + (f / damp_hz) ** 2), m)
    ir = np.concatenate([np.zeros(int(pre * SR)), ir])
    return ir / np.sqrt(np.sum(ir ** 2))


def reverb(x, seconds, rng, wet=0.3, damp_hz=4000.0, circular=True):
    """Stereo reverb (decorrelated L/R IRs). Circular for loops, padded for one-shots."""
    mono = x if x.ndim == 1 else x.mean(axis=1)
    dry = np.stack([mono, mono], 1) if x.ndim == 1 else x
    n = len(mono)
    out = np.zeros((n if circular else n + int(seconds * SR) + int(0.02 * SR), 2))
    for ch in range(2):
        ir = reverb_ir(seconds, rng, damp_hz)
        if circular:
            L = n
            y = np.fft.irfft(np.fft.rfft(mono, L) * np.fft.rfft(ir[:L], L), L) if len(ir) <= L else None
        else:
            L = len(out)
            y = np.fft.irfft(np.fft.rfft(mono, L) * np.fft.rfft(ir, L), L)
        out[:, ch] = y[: len(out)]
    if circular:
        return (1 - wet) * dry + wet * out
    d = np.zeros_like(out)
    d[:n] = dry
    return (1 - wet) * d + wet * out


def stereo(x, pan=0.0):
    l = np.cos((pan + 1) * np.pi / 4)
    r = np.sin((pan + 1) * np.pi / 4)
    return np.stack([x * l * 1.414, x * r * 1.414], 1)


def finish(x, rms=0.1, peak=0.95):
    if x.ndim == 1:
        x = np.stack([x, x], 1)
    x = x - x.mean(axis=0)
    x = x * (rms / (np.sqrt(np.mean(x ** 2)) + 1e-12))
    return peak * np.tanh(x / peak)


def resample(s, ratio):
    """Pitch/speed change by linear interpolation (ratio>1 = higher)."""
    idx = np.arange(0, len(s) - 1, ratio)
    return np.interp(idx, np.arange(len(s)), s)


def adsr(n, a=0.01, d=0.1, s=0.7, r=0.2):
    e = np.ones(n) * s
    A, D, R = int(a * SR), int(d * SR), int(r * SR)
    A = min(A, n)
    e[:A] = np.linspace(0, 1, A, endpoint=False)
    D = min(D, max(0, n - A))
    e[A:A + D] = np.linspace(1, s, D, endpoint=False)
    R = min(R, n)
    if R:
        e[n - R:] *= np.linspace(1, 0, R)
    return e


def midi(m):
    return 440.0 * 2 ** ((m - 69) / 12)


# ───────────────────────── sound sources ─────────────────────────

def crackle(n, rng, rate=6.0, bright=2500.0):
    out = np.zeros(n)
    k = rng.poisson(rate * n / SR)
    for _ in range(k):
        m = int(rng.uniform(0.002, 0.012) * SR)
        burst = rng.standard_normal(m) * np.exp(-np.arange(m) / (m / 4))
        place(out, burst, rng.integers(n), rng.pareto(2.5) * 0.3 + 0.05)
    return filt(out, lo=bright * 0.3, hi=bright * 3)


def fire(n, rng):
    roar = shaped_noise(n, rng, 40, 400) * slow_env(n, rng, (2, 3, 7, 11), 0.5) * 0.25
    hiss = shaped_noise(n, rng, 2000, 7000) * 0.03
    return roar + hiss + crackle(n, rng, 9) * 1.4


def babble(n, rng, voices=8, level=1.0):
    out = np.zeros(n)
    t = np.arange(n)
    for v in range(voices):
        src = shaped_noise(n, rng, 200, 2600, tilt=-0.4)
        # formant-ish resonance per speaker
        f1 = rng.uniform(400, 900)
        src = 0.6 * src + 0.8 * filt(src, f1 * 0.8, f1 * 1.3, order=3)
        # syllables (3–6 Hz bumps) inside phrases (talk / pause)
        env = np.zeros(n)
        pos = rng.integers(n)
        covered = 0
        while covered < n:
            talk = rng.uniform(1.5, 4.5)
            syl = rng.uniform(3.0, 6.0)
            for k in range(int(talk * syl)):
                m = int(SR / syl * rng.uniform(0.7, 1.2))
                bump = np.sin(np.linspace(0, np.pi, m)) ** 2 * rng.uniform(0.4, 1)
                place(env, bump, pos)
                pos += int(m * 0.95)
            gap = int(rng.uniform(0.6, 3.0) * SR)
            pos += gap
            covered += int(talk * SR) + gap
        out += src * env * rng.uniform(0.5, 1) * (1 if v < voices // 2 else 0.5)
    out = filt(out, 150, 3000)
    return out / (np.sqrt(np.mean(out ** 2)) + 1e-12) * level


def chirp(rng, f0, f1, dur):
    m = int(dur * SR)
    tt = np.arange(m) / SR
    f = np.linspace(f0, f1, m) * (1 + 0.04 * np.sin(TAU * rng.uniform(25, 60) * tt))
    ph = TAU * np.cumsum(f) / SR
    env = np.sin(np.linspace(0, np.pi, m)) ** 1.5
    return (np.sin(ph) + 0.15 * np.sin(2 * ph)) * env


def birds(n, rng, songs=10, low=2200, high=6500):
    out = np.zeros(n)
    for _ in range(songs):
        pos = rng.integers(n)
        base = rng.uniform(low, high)
        kind = rng.integers(3)
        notes = rng.integers(2, 7)
        for k in range(notes):
            if kind == 0:
                s = chirp(rng, base, base * rng.uniform(1.2, 1.6), rng.uniform(0.05, 0.12))
            elif kind == 1:
                s = chirp(rng, base * 1.4, base * 0.8, rng.uniform(0.08, 0.18))
            else:
                s = chirp(rng, base, base * rng.choice([0.9, 1.1]), rng.uniform(0.03, 0.06))
            place(out, s, pos, rng.uniform(0.3, 0.8))
            pos += int(len(s) + rng.uniform(0.03, 0.15) * SR)
    return out


def drip(rng, f=None):
    f = f or rng.uniform(900, 2600)
    m = int(0.09 * SR)
    tt = np.arange(m) / SR
    sweep = f * (1 + 1.6 * tt / 0.09)
    return np.sin(TAU * np.cumsum(sweep) / SR) * np.exp(-tt / 0.018)


def drips(n, rng, count=12):
    out = np.zeros(n)
    for _ in range(count):
        place(out, drip(rng), rng.integers(n), rng.uniform(0.2, 0.8))
    return out


def wind(n, rng, strength=1.0):
    w = shaped_noise(n, rng, 60, 600, tilt=-0.5) * slow_env(n, rng, (1, 2, 3, 4), 0.7)
    gust = shaped_noise(n, rng, 300, 1400) * (slow_env(n, rng, (2, 3, 5), 0.95) ** 3) * 0.35
    return (w + gust) * strength


def rain(n, rng):
    bed = shaped_noise(n, rng, 500, 9000, tilt=-0.3)
    out = bed * 0.5
    k = int(n / SR * 90)
    for _ in range(k):
        m = int(0.006 * SR)
        s = rng.standard_normal(m) * np.exp(-np.arange(m) / (m / 5))
        place(out, filt(np.pad(s, (0, 64)), 1500, 9000)[:m], rng.integers(n), rng.uniform(0.05, 0.4))
    return out


def thunder(rng, dur=5.5):
    m = int(dur * SR)
    tt = np.arange(m) / SR
    env = (1 - np.exp(-tt / 0.08)) * np.exp(-tt / (dur / 4))
    rumble = shaped_noise(m, rng, 20, 180) * env * slow_env(m, rng, (3, 5, 8), 0.8)
    crack = shaped_noise(m, rng, 300, 5000) * np.exp(-tt / 0.15) * 0.4
    return rumble + crack


def crickets(n, rng, count=3):
    out = np.zeros(n)
    tt = np.arange(n) / SR
    for c in range(count):
        f = rng.uniform(4200, 5200)
        carrier = np.sin(TAU * f * tt)
        rate = rng.uniform(1.0, 1.6)
        gate = np.zeros(n)
        pulse = np.sin(np.linspace(0, np.pi, int(0.014 * SR))) ** 2
        p = rng.integers(SR)
        while p < n:
            for k in range(3):
                place(gate, pulse, p + k * int(0.028 * SR))
            p += int(SR / rate * rng.uniform(0.9, 1.1))
        out += carrier * gate * slow_env(n, rng, (1, 2, 3), 0.6) * rng.uniform(0.4, 1)
    return out


def drone(n, rng, notes=(38, 45, 50), detune=0.15):
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for m in notes:
        f = midi(m)
        for d in (-detune, detune):
            ff = round(f * (1 + d / 100) * n / SR) * SR / n  # whole cycles → seamless
            for h, a in ((1, 1), (2, 0.4), (3, 0.2), (4, 0.1)):
                out += a * np.sin(TAU * ff * h * tt + rng.uniform(0, TAU))
    return out / len(notes) * slow_env(n, rng, (1, 2, 3), 0.5)


def samples_scatter(n, rng, names, count, gain=(0.2, 0.6), pitch=(0.85, 1.15)):
    out = np.zeros(n)
    srcs = [load(x) for x in names]
    for _ in range(count):
        s = resample(srcs[rng.integers(len(srcs))], rng.uniform(*pitch))
        place(out, s, rng.integers(n), rng.uniform(*gain))
    return out


# ───────────────────────── instruments ─────────────────────────

def pluck(f, dur, rng, bright=0.5, decay=0.996):
    n = int(dur * SR)
    p = max(2, int(round(SR / f)))
    buf = rng.uniform(-1, 1, p)
    buf = filt(np.tile(buf, 4), 20, 2000 + 8000 * bright)[:p]
    out = np.empty(n)
    i = 0
    while i < n:
        k = min(p, n - i)
        out[i:i + k] = buf[:k]
        buf = decay * 0.5 * (buf + np.roll(buf, 1))
        i += p
    return out * adsr(n, 0.001, 0.05, 1.0, 0.05)


def saw_add(f, n, harmonics=24, bright=1.0, phase_rng=None):
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for h in range(1, harmonics + 1):
        if f * h > SR / 2.2:
            break
        out += np.sin(TAU * f * h * tt + (phase_rng.uniform(0, TAU) if phase_rng is not None else 0)) / h * np.exp(-(h - 1) / (3 + 10 * bright))
    return out


def pad(fs, dur, rng, attack=0.6, release=1.0, bright=0.3):
    n = int(dur * SR)
    out = np.zeros(n)
    for f in fs:
        for d in (-0.12, 0.0, 0.12):
            out += saw_add(f * 2 ** (d / 12), n, 16, bright, rng)
    return out / max(1, len(fs) * 3) * adsr(n, attack, 0.2, 0.9, release)


def brass(f, dur, rng, bright=0.8):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    env = adsr(n, 0.04, 0.15, 0.8, 0.12)
    vib = 1 + 0.004 * np.sin(TAU * 5.5 * tt) * np.minimum(1, tt / 0.3)
    out = np.zeros(n)
    for h in range(1, 14):
        if f * h > SR / 2.2:
            break
        bh = np.exp(-(h - 1) / (1.2 + 5 * bright * env))
        out += np.sin(TAU * f * h * np.cumsum(vib) / SR) * bh / h ** 0.6
    return out * env


def flute(f, dur, rng):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    vib = 1 + 0.006 * np.sin(TAU * 5 * tt) * np.minimum(1, tt / 0.4)
    ph = TAU * f * np.cumsum(vib) / SR
    tone = np.sin(ph) + 0.25 * np.sin(2 * ph) + 0.08 * np.sin(3 * ph)
    breath = filt(rng.standard_normal(n), f, f * 3) * 0.08
    return (tone + breath) * adsr(n, 0.08, 0.1, 0.85, 0.15)


def bass(f, dur):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    return (np.sin(TAU * f * tt) + 0.35 * np.sin(TAU * 2 * f * tt) + 0.1 * np.sin(TAU * 3 * f * tt)) * adsr(n, 0.005, 0.15, 0.6, 0.08)


def kick(rng, big=False):
    dur = 0.6 if big else 0.35
    n = int(dur * SR)
    tt = np.arange(n) / SR
    f = (40 if big else 48) + (90 if big else 110) * np.exp(-tt / (0.05 if big else 0.03))
    body = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-tt / (0.25 if big else 0.12))
    click = rng.standard_normal(n) * np.exp(-tt / 0.004) * 0.3
    return body + click


def taiko(rng, f0=95):
    n = int(0.9 * SR)
    tt = np.arange(n) / SR
    f = f0 * 0.55 + f0 * 0.6 * np.exp(-tt / 0.04)
    body = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-tt / 0.28)
    skin = filt(rng.standard_normal(n), 80, 900) * np.exp(-tt / 0.06) * 0.6
    return body + skin


def snare(rng):
    n = int(0.25 * SR)
    tt = np.arange(n) / SR
    noise = filt(rng.standard_normal(n), 1500, 9000) * np.exp(-tt / 0.06)
    tone = np.sin(TAU * 190 * tt) * np.exp(-tt / 0.04) * 0.5
    return noise * 0.7 + tone


def hat(rng, open_=False):
    n = int((0.18 if open_ else 0.05) * SR)
    tt = np.arange(n) / SR
    return filt(rng.standard_normal(n), 6000, 15000) * np.exp(-tt / (0.06 if open_ else 0.012)) * 0.5


def tambourine(rng):
    n = int(0.15 * SR)
    tt = np.arange(n) / SR
    jingle = sum(np.sin(TAU * f * tt) for f in rng.uniform(5500, 9000, 6)) / 6
    return (jingle * 0.6 + filt(rng.standard_normal(n), 5000, 12000) * 0.5) * np.exp(-tt / 0.05)


class Track:
    def __init__(self, bpm, bars, beats=4):
        self.spb = 60.0 / bpm
        self.n = int(round(bars * beats * self.spb * SR))
        self.buf = np.zeros((self.n, 2))

    def at(self, beat):
        return int(round(beat * self.spb * SR))

    def add(self, s, beat, gain=1.0, pan=0.0):
        place(self.buf, stereo(s, pan), self.at(beat), gain)


# chords as midi note lists
def triad(root, minor=False):
    return [root, root + (3 if minor else 4), root + 7]


# ───────────────────────── music ─────────────────────────

def music_tavern(rng):
    t = Track(112, 16)
    prog = [(50, True), (48, False), (50, True), (45, True), (50, True), (48, False), (43, False), (45, True)]
    for bar in range(16):
        root, minor = prog[bar % 8]
        ch = triad(root, minor)
        b0 = bar * 4
        t.add(bass(midi(root - 12), t.spb * 1.8), b0, 0.5)
        t.add(bass(midi(root - 5), t.spb * 1.8), b0 + 2, 0.4)
        pattern = [ch[0], ch[1], ch[2], ch[1] + 12, ch[2], ch[1], ch[0] + 12, ch[2]]
        for k, m in enumerate(pattern):
            t.add(pluck(midi(m), 1.2, rng, 0.55, 0.995), b0 + k * 0.5, 0.35 if k % 2 == 0 else 0.25, pan=-0.3)
        # frame drum + tambourine
        t.add(taiko(rng, 140), b0, 0.35)
        t.add(taiko(rng, 160), b0 + 2.5, 0.2)
        for k in (1, 3):
            t.add(tambourine(rng), b0 + k, 0.25, pan=0.4)
        for k in (1.5, 3.5):
            t.add(tambourine(rng), b0 + k, 0.12, pan=0.4)
    # fiddle-ish flute melody in second half (D dorian)
    scale = [62, 64, 65, 67, 69, 71, 72, 74, 76]
    idx = 4
    for bar in range(8, 16):
        for k in range(4):
            idx = int(np.clip(idx + rng.choice([-2, -1, 1, 1, 2]), 0, len(scale) - 1))
            if rng.random() < 0.85:
                dur = t.spb * (1 if k < 3 else 1.6)
                t.add(flute(midi(scale[idx]), dur, rng), bar * 4 + k, 0.22, pan=0.25)
    return finish(reverb(t.buf, 1.2, rng, 0.22), 0.11)


def music_explore(rng):
    t = Track(84, 16)
    prog = [(57, False), (54, True), (50, False), (52, False)]
    for bar in range(16):
        root, minor = prog[(bar // 2) % 4]
        ch = triad(root, minor)
        b0 = bar * 4
        if bar % 2 == 0:
            t.add(pad([midi(m) for m in ch], t.spb * 8.5, rng, 1.2, 1.5, 0.15), b0, 0.35)
            t.add(bass(midi(root - 12), t.spb * 7.5), b0, 0.3)
        for k, m in enumerate([ch[0], ch[2], ch[1] + 12, ch[2] + 12, ch[1] + 12, ch[2]]):
            t.add(pluck(midi(m + 12), 2.0, rng, 0.35, 0.997), b0 + k * 0.667, 0.18, pan=0.35)
    scale = [69, 71, 73, 76, 78, 81, 83]
    idx = 3
    for bar in range(4, 16, 2):
        for k in range(0, 8, 2):
            idx = int(np.clip(idx + rng.choice([-1, 1, 2, -2]), 0, len(scale) - 1))
            if rng.random() < 0.7:
                t.add(flute(midi(scale[idx]), t.spb * 1.8, rng), bar * 4 + k, 0.2, pan=-0.2)
    return finish(reverb(t.buf, 2.4, rng, 0.35), 0.09)


def music_dark(rng):
    t = Track(60, 12)
    prog = [(50, True), (46, False), (43, True), (45, False)]
    t.buf += stereo(drone(t.n, rng, (26, 38, 45), 0.2) * 0.18)
    for bar in range(12):
        root, minor = prog[bar % 4]
        ch = triad(root, minor)
        t.add(pad([midi(m - 12) for m in ch], t.spb * 4.8, rng, 1.8, 2.0, 0.05), bar * 4, 0.4)
        for k in range(2):
            if rng.random() < 0.75:
                m = rng.choice(ch) + 12
                t.add(pluck(midi(m), 3.0, rng, 0.15, 0.998), bar * 4 + rng.choice([0, 1, 1.5, 2, 3]), 0.22, pan=rng.uniform(-0.5, 0.5))
        if bar % 4 == 3:
            t.add(kick(rng, True), bar * 4 + 3, 0.4)
    return finish(reverb(t.buf, 4.0, rng, 0.45, 2500), 0.08)


def music_combat(rng):
    t = Track(140, 16)
    riff = [40, 40, 43, 40, 45, 40, 47, 46]
    prog = [(52, True), (48, False), (50, False), (47, False)]
    for bar in range(16):
        b0 = bar * 4
        shift = [0, -4, -2, -5][(bar // 2) % 4]
        for k, m in enumerate(riff):
            t.add(bass(midi(m + shift), t.spb * 0.45), b0 + k * 0.5, 0.45)
            t.add(pluck(midi(m + shift + 12), 0.4, rng, 0.8, 0.99), b0 + k * 0.5, 0.18, pan=-0.3)
        # taiko pattern
        for k, g in ((0, 0.6), (1.5, 0.4), (2, 0.55), (3, 0.35), (3.5, 0.4)):
            t.add(taiko(rng, 90), b0 + k, g)
        t.add(snare(rng), b0 + 1, 0.3, pan=0.1)
        t.add(snare(rng), b0 + 3, 0.3, pan=0.1)
        for k in range(8):
            t.add(hat(rng), b0 + k * 0.5, 0.12, pan=0.4)
        root, minor = prog[(bar // 2) % 4]
        if bar % 2 == 0:
            for k in (0, 1.5, 3):
                t.add(pad([midi(m) for m in triad(root, minor)], t.spb * 0.7, rng, 0.01, 0.15, 0.6), b0 + k, 0.35, pan=0.2)
    motif = [(64, 1), (67, 0.5), (71, 1.5), (69, 1), (67, 0.5), (66, 1.5)]
    for rep in (8, 12):
        pos = rep * 4
        for m, d in motif:
            t.add(brass(midi(m), t.spb * d * 0.95, rng), pos, 0.28, pan=-0.1)
            t.add(brass(midi(m - 12), t.spb * d * 0.95, rng), pos, 0.18, pan=0.1)
            pos += d
    return finish(reverb(t.buf, 1.6, rng, 0.2), 0.12)


def music_boss(rng):
    t = Track(96, 16)
    t.buf += stereo(drone(t.n, rng, (24, 31, 36), 0.25) * 0.15)
    prog = [(48, True), (49, False), (48, True), (47, False)]
    for bar in range(16):
        b0 = bar * 4
        root, minor = prog[(bar // 2) % 4]
        for k in range(16):
            m = root - 12 + (0 if k % 4 else 0) + (7 if k % 8 == 6 else 0)
            t.add(pluck(midi(m), 0.25, rng, 0.9, 0.985), b0 + k * 0.25, 0.16 if k % 4 else 0.24, pan=-0.35)
        t.add(taiko(rng, 70), b0, 0.75)
        t.add(taiko(rng, 70), b0 + 2, 0.6)
        t.add(taiko(rng, 110), b0 + 3.5, 0.35)
        t.add(kick(rng, True), b0, 0.4)
        if bar % 2 == 0:
            ch = [midi(m) for m in triad(root, minor)]
            t.add(pad(ch, t.spb * 8.2, rng, 0.8, 1.2, 0.4), b0, 0.4, pan=0.15)
            for m in triad(root - 12, minor):
                t.add(brass(midi(m), t.spb * 3.6, rng, 0.6), b0, 0.16)
        if bar % 4 == 2:
            for m in triad(root + 12, minor):
                t.add(brass(midi(m), t.spb * 1.8, rng, 1.0), b0 + 2, 0.12, pan=-0.1)
    return finish(reverb(t.buf, 2.8, rng, 0.33, 3000), 0.12)


def music_victory(rng):
    t = Track(120, 16)
    fanfare = [(60, 0.5), (64, 0.5), (67, 0.5), (72, 1.5), (69, 0.5), (72, 0.5), (76, 2.0), (74, 1), (72, 1), (71, 1), (72, 3)]
    for start in (0, 32):
        pos = start
        for m, d in fanfare:
            t.add(brass(midi(m), t.spb * d * 0.95, rng, 1.0), pos, 0.3)
            t.add(brass(midi(m - 12), t.spb * d * 0.95, rng, 0.8), pos, 0.15, pan=0.2)
            pos += d
    prog = [(48, False), (53, False), (55, False), (48, False)]
    for bar in range(16):
        root, _ = prog[(bar // 2) % 4]
        b0 = bar * 4
        if bar % 2 == 0:
            t.add(pad([midi(m) for m in triad(root + 12)], t.spb * 8.2, rng, 0.3, 1.0, 0.4), b0, 0.3)
        t.add(bass(midi(root - 12), t.spb * 1.8), b0, 0.4)
        t.add(bass(midi(root - 5), t.spb * 1.8), b0 + 2, 0.35)
        t.add(taiko(rng, 120), b0, 0.4)
        t.add(snare(rng), b0 + 2, 0.18)
        for k in range(8):
            t.add(pluck(midi(triad(root + 24)[k % 3]), 0.8, rng, 0.6, 0.994), b0 + k * 0.5, 0.12, pan=0.35)
    return finish(reverb(t.buf, 1.8, rng, 0.28), 0.11)


def music_rest(rng):
    t = Track(70, 12)
    prog = [(53, False), (57, True), (50, True), (48, False)]
    for bar in range(12):
        root, minor = prog[bar % 4]
        ch = triad(root, minor)
        b0 = bar * 4
        t.add(pad([midi(m - 12) for m in ch], t.spb * 4.6, rng, 1.5, 1.8, 0.08), b0, 0.35)
        for k, m in enumerate([ch[0], ch[1], ch[2], ch[1] + 12, ch[2] + 12, ch[1] + 12, ch[2], ch[1]]):
            t.add(pluck(midi(m), 2.5, rng, 0.3, 0.998), b0 + k * 0.5, 0.2, pan=0.25)
    scale = [65, 67, 69, 72, 74, 77]
    for bar in range(4, 12, 2):
        pos = bar * 4
        for _ in range(3):
            m = scale[rng.integers(len(scale))]
            d = rng.choice([1.5, 2, 2.5])
            t.add(flute(midi(m), t.spb * d, rng), pos, 0.16, pan=-0.25)
            pos += d
    return finish(reverb(t.buf, 2.6, rng, 0.35), 0.08)


# ───────────────────────── ambience ─────────────────────────

AMB_SECONDS = 48


def amb_tavern(rng):
    n = AMB_SECONDS * SR
    x = stereo(babble(n, rng, 10), -0.1) * 0.55 + stereo(babble(n, rng, 6), 0.3) * 0.35
    x += stereo(fire(n, rng), -0.6) * 0.35
    x += stereo(samples_scatter(n, rng, ["impactGlass_light_000.ogg", "impactGlass_light_001.ogg", "impactGlass_light_002.ogg"], 18, (0.08, 0.3)), 0.4)
    x += stereo(samples_scatter(n, rng, ["footstep_wood_000.ogg", "footstep_wood_001.ogg"], 14, (0.1, 0.25), (0.8, 1.0)), -0.2)
    return finish(reverb(x, 0.9, rng, 0.3, 3500), 0.07)


def amb_forest(rng):
    n = AMB_SECONDS * SR
    x = stereo(wind(n, rng, 0.6)) + stereo(shaped_noise(n, rng, 900, 6000) * slow_env(n, rng, (2, 3, 5, 7), 0.9) * 0.18, 0.2)
    x += stereo(birds(n, rng, 12), -0.4) * 0.35 + stereo(birds(n, rng, 8, 1500, 3500), 0.5) * 0.25
    return finish(reverb(x, 1.5, rng, 0.25), 0.06)


def amb_dungeon(rng):
    n = AMB_SECONDS * SR
    x = stereo(drone(n, rng, (26, 33), 0.3) * 0.35)
    x += stereo(wind(n, rng, 0.35))
    x += stereo(drips(n, rng, 9), 0.3) * 0.5
    x += stereo(samples_scatter(n, rng, ["impactMetal_light_000.ogg", "impactMetal_light_001.ogg"], 5, (0.15, 0.35), (0.55, 0.75)), -0.5)
    return finish(reverb(x, 3.2, rng, 0.5, 2500), 0.06)


def amb_cave(rng):
    n = AMB_SECONDS * SR
    x = stereo(shaped_noise(n, rng, 25, 160) * slow_env(n, rng, (1, 2, 3), 0.6) * 0.5)
    x += stereo(drips(n, rng, 22), -0.2) * 0.8 + stereo(drips(n, rng, 10), 0.6) * 0.5
    return finish(reverb(x, 4.5, rng, 0.6, 3000), 0.05)


def amb_city(rng):
    n = AMB_SECONDS * SR
    x = stereo(babble(n, rng, 14), 0.0) * 0.6
    x += stereo(samples_scatter(n, rng, ["footstep_concrete_000.ogg", "footstep_concrete_001.ogg", "footstep_concrete_002.ogg"], 70, (0.06, 0.2)), 0.2)
    x += stereo(shaped_noise(n, rng, 40, 300) * (slow_env(n, rng, (2, 3), 0.95) ** 4) * 0.4, -0.4)  # carts
    bell = resample(load("impactBell_heavy_000.ogg"), 0.7)
    for p in (0.2, 0.62):
        for k in range(3):
            place(x, stereo(bell, 0.6), int((p * AMB_SECONDS + k * 1.6) * SR), 0.25)
    x += stereo(birds(n, rng, 4, 2000, 3500), -0.6) * 0.15
    return finish(reverb(x, 1.6, rng, 0.25), 0.07)


def amb_storm(rng):
    n = AMB_SECONDS * SR
    x = stereo(rain(n, rng), 0.0) * 0.6 + stereo(wind(n, rng, 1.0)) * 0.6
    for p, d in ((0.15, 6.0), (0.58, 5.0), (0.85, 4.0)):
        place(x, stereo(thunder(rng, d), rng.uniform(-0.5, 0.5)), int(p * n), rng.uniform(0.9, 1.4))
    return finish(reverb(x, 2.0, rng, 0.2), 0.09)


def amb_combat(rng):
    n = AMB_SECONDS * SR
    x = stereo(shaped_noise(n, rng, 30, 200) * slow_env(n, rng, (3, 5, 8), 0.7) * 0.6)
    x += stereo(wind(n, rng, 0.4))
    x += stereo(samples_scatter(n, rng, ["impactMetal_light_000.ogg", "impactMetal_light_001.ogg"], 16, (0.08, 0.25), (0.7, 1.1)), 0.3)
    return finish(reverb(x, 1.8, rng, 0.35), 0.05)


def amb_boss(rng):
    n = AMB_SECONDS * SR
    x = stereo(drone(n, rng, (21, 28), 0.4) * 0.6)
    x += stereo(shaped_noise(n, rng, 20, 120) * (slow_env(n, rng, (2, 3, 4), 0.95) ** 2) * 0.6)
    return finish(reverb(x, 3.5, rng, 0.45, 2000), 0.06)


def amb_rest(rng):
    n = AMB_SECONDS * SR
    x = stereo(fire(n, rng), -0.2) * 0.6 + stereo(crickets(n, rng, 3), 0.4) * 0.12 + stereo(wind(n, rng, 0.25))
    return finish(reverb(x, 1.2, rng, 0.2), 0.06)


# ───────────────────────── sfx ─────────────────────────

def sfx_trap(rng):
    """A plate click and a short wooden snap."""
    dur = 0.7
    n = int(dur * SR)
    click = filt(rng.standard_normal(n), 800, 8000, 1) * np.exp(-np.arange(n) / (0.04 * SR))
    snap = filt(rng.standard_normal(n), 200, 2500) * np.exp(-np.arange(n) / (0.09 * SR))
    wood = np.sin(TAU * 90 * np.arange(n) / SR) * np.exp(-np.arange(n) / (0.08 * SR)) * 0.4
    x = click * 0.7 + snap * 0.5 + wood
    return finish(reverb(x, 0.4, rng, 0.15, circular=False), 0.14, 0.9)


def sfx_door(rng):
    """A slow wooden door creak."""
    dur = 1.4
    n = int(dur * SR)
    tt = np.arange(n) / SR
    f = 180 + 80 * np.sin(TAU * 1.6 * tt) + 40 * np.sin(TAU * 4.5 * tt)
    tone = np.sin(TAU * np.cumsum(f) / SR) * (0.35 + 0.2 * np.sin(TAU * 3 * tt))
    noise = filt(rng.standard_normal(n), 200, 1800) * 0.25
    x = (tone + noise) * (np.sin(np.pi * tt / dur) ** 1.2)
    return finish(reverb(x, 0.8, rng, 0.2, circular=False), 0.12, 0.9)


def sfx_hit(rng):
    """A sword or weapon impact."""
    dur = 0.55
    n = int(dur * SR)
    click = filt(rng.standard_normal(n), 1500, 9000) * np.exp(-np.arange(n) / (0.025 * SR))
    body = filt(rng.standard_normal(n), 80, 600) * np.exp(-np.arange(n) / (0.12 * SR))
    ring = np.sin(TAU * 920 * np.arange(n) / SR) * np.exp(-np.arange(n) / (0.18 * SR)) * 0.35
    x = click * 0.8 + body * 0.7 + ring
    return finish(reverb(x, 0.5, rng, 0.18, circular=False), 0.14, 0.95)


def sfx_roar(rng):
    """A short creature roar."""
    dur = 1.5
    n = int(dur * SR)
    tt = np.arange(n) / SR
    f = 140 + 90 * np.sin(TAU * 2.2 * tt) + 30 * rng.standard_normal(n).cumsum()
    f = np.clip(np.convolve(f, np.ones(64) / 64, mode="same"), 80, 400)
    growl = np.sin(TAU * np.cumsum(f) / SR)
    rasp = filt(rng.standard_normal(n), 200, 1400) * 0.45
    x = (growl * 0.7 + rasp) * (np.sin(np.pi * np.clip(tt / dur, 0, 1)) ** 0.7)
    return finish(reverb(x, 1.1, rng, 0.3, circular=False), 0.13, 0.9)


def sfx_spell(rng):
    dur = 1.6
    n = int(dur * SR)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(6):
        f0 = midi(72 + 4 * k)
        f = f0 * (1 + 1.2 * (tt / dur) ** 2)
        out += np.sin(TAU * np.cumsum(f) / SR) * np.sin(np.pi * np.clip(tt / dur * 1.05 - k * 0.04, 0, 1)) / 6
    whoosh = filt(rng.standard_normal(n), 600, 6000) * np.sin(np.pi * tt / dur) ** 2 * 0.35
    sparkle = np.zeros(n)
    for _ in range(40):
        f = rng.uniform(2500, 7000)
        m = int(0.08 * SR)
        s = np.sin(TAU * f * np.arange(m) / SR) * np.exp(-np.arange(m) / (0.015 * SR))
        p = int(rng.uniform(0.1, 0.85) * n)
        sparkle[p:p + m] += s[: n - p] * rng.uniform(0.1, 0.4)
    x = (out + whoosh + sparkle) * adsr(n, 0.05, 0.2, 0.9, 0.4)
    return finish(reverb(x, 1.6, rng, 0.35, circular=False), 0.12, 0.9)


def sfx_victory(rng):
    t = Track(132, 2)
    for m, d, b in ((60, 0.4, 0), (64, 0.4, 0.5), (67, 0.4, 1.0), (72, 3.0, 1.5)):
        for o, g in ((0, 0.35), (-12, 0.2), (7, 0.12)):
            t.add(brass(midi(m + o), t.spb * d * 0.95 if d < 1 else 1.8, rng), b, g)
    t.add(taiko(rng, 100), 1.5, 0.5)
    buf = np.concatenate([t.buf, np.zeros((int(0.8 * SR), 2))])
    return finish(reverb(buf, 1.6, rng, 0.25, circular=False), 0.12, 0.9)


def copy_sfx(src, rel, gain=1.0):
    x = load(src) * gain
    write(rel, finish(np.stack([x, x], 1), np.sqrt(np.mean(x ** 2)) * 1.0 + 1e-9, 0.98), 64)


# ───────────────────────── main ─────────────────────────

JOBS = {
    "tavern": lambda r: write("ambience/tavern.ogg", amb_tavern(r)),
    "forest": lambda r: write("ambience/forest.ogg", amb_forest(r)),
    "dungeon": lambda r: write("ambience/dungeon.ogg", amb_dungeon(r)),
    "cave": lambda r: write("ambience/cave.ogg", amb_cave(r)),
    "city": lambda r: write("ambience/city.ogg", amb_city(r)),
    "storm": lambda r: write("ambience/storm.ogg", amb_storm(r)),
    "combat": lambda r: write("ambience/combat.ogg", amb_combat(r)),
    "boss": lambda r: write("ambience/boss.ogg", amb_boss(r)),
    "rest": lambda r: write("ambience/rest.ogg", amb_rest(r)),
    "m-tavern": lambda r: write("music/tavern.ogg", music_tavern(r), 64),
    "m-explore": lambda r: write("music/explore.ogg", music_explore(r), 64),
    "m-dark": lambda r: write("music/dark.ogg", music_dark(r), 64),
    "m-combat": lambda r: write("music/combat.ogg", music_combat(r), 64),
    "m-boss": lambda r: write("music/boss.ogg", music_boss(r), 64),
    "m-victory": lambda r: write("music/victory.ogg", music_victory(r), 64),
    "m-rest": lambda r: write("music/rest.ogg", music_rest(r), 64),
    "sfx": lambda r: (
        write("sfx/spell.ogg", sfx_spell(r), 64),
        write("sfx/victory.ogg", sfx_victory(r), 64),
        copy_sfx("dice-throw-1.ogg", "sfx/dice.ogg"),
        copy_sfx("dice-throw-2.ogg", "sfx/dice-2.ogg"),
        copy_sfx("jingles_HIT15.ogg", "sfx/crit.ogg"),
        copy_sfx("jingles_SAX07.ogg", "sfx/fumble.ogg"),
        copy_sfx("jingles_STEEL02.ogg", "sfx/levelup.ogg"),
    ),
    "sfx-extra": lambda r: (
        write("sfx/trap.ogg", sfx_trap(r), 64),
        write("sfx/door.ogg", sfx_door(r), 64),
        write("sfx/hit.ogg", sfx_hit(r), 64),
        write("sfx/roar.ogg", sfx_roar(r), 64),
    ),
}

if __name__ == "__main__":
    want = sys.argv[1:] or list(JOBS)
    for i, name in enumerate(JOBS):
        if name in want or (name.startswith("m-") and name[2:] in want):
            print(name)
            JOBS[name](np.random.default_rng(1000 + i))
