# DM Companion

A human DM runs the game; Tableforge listens **locally** and whispers private reminders to the DM.

## Setup (once, free, offline afterwards)
1. Local Whisper (`whisper-server`, already used for push-to-talk) must be running. Cloud STT is refused by the companion even if a key exists.
2. `bash packaging/companion/fetch-models.sh` — sherpa-onnx (Apache-2.0) + pyannote-segmentation-3.0 ONNX (MIT) + TitaNet-small (CC-BY-4.0) + ERes2Net (Apache-2.0), ~90 MB, CPU only.

## Flow
- Each player taps **I agree to be transcribed** on their phone. The DM can only start listening when every player has agreed; anyone withdrawing stops it instantly. A pulsing **● REC** light shows on every screen while it listens.
- Speaker sources, best first:
  1. **Player phone mic** ("Use my mic"): every line is tagged as that player by the server — effectively 100% speaker accuracy.
  2. **Room mic + enrolled voices** (each speaker records a 5–15 s sample once): 85% of speech correctly labelled on our 4-voice test.
  3. **Room mic, blind**: 73% on the same test. Name each `room:S#` label once; old lines are renamed too.
- Typing what you said also works (no mic).

## What it tracks
- Canon ledger (source `companion`) from **the DM's** words only: NPCs, deaths, rewards promised, quests, places; secrets (“X knows…”) are DM-only.
- Initiative said aloud after “roll for initiative” (“I got a 17”, “mine is twelve”) → pending card → DM taps **Add to tracker**.
- Concentration (“I cast bless and I'm concentrating”).

- Spoken names are matched by sound against canon NPCs, the party and named speakers ("Gruck" → "Grukk"); the transcript keeps what was actually heard.
- Initiative confirmed before a fight is queued and applied automatically when the DM starts the fight.

## Nudges (DM only)
Secret/plot hook the scene touches · story contradiction with the canon lines quoted · 5e 2014 rule hints (surprise, opportunity attacks, hide/sneak attack, prone, unseen, reactions on a hit, grapple; tactical-mode high-ground and Help-revive marked **house rule**) · concentration DC, conditions, 0 HP death saves, bloodied foes.
Dismiss / snooze 10 min / mute a type. Max 3 per 2 minutes, same reminder once per 15 minutes; contradictions first.

## Privacy (server-enforced, tested in `packages/host/tests/companion.test.ts`)
Players get 403 on nudges, transcript, speakers, recap (until shared) and every DM control; `companion` realtime messages are dropped for players; phone lines can't impersonate other speakers. Audio is converted in a temp dir and deleted; only text is stored, in the campaign SQLite.

## Transcript
Per session, speaker-labelled, timestamped; export `.md` / `.txt`; recap written by the local Smart DM (Ollama, gemma4:12b) when it answers within 90 s — only table-visible canon, DM secrets filtered out — else the offline extractive recap. The DM reviews before sharing. Panels update live over the table's realtime channel (30 s safety poll).

## Measured (4 Piper TTS voices, 45 s scene, `tests/fixtures/companion`)
| Mode | Speaker accuracy (speech frames) |
|---|---|
| Phone mics | tagged by device (no guessing) |
| Room mic, voices enrolled (TitaNet) | 85.3% |
| Room mic, blind (ERes2Net, threshold 0.7) | 73.0% |
| Whisper base.en words on the diarized turns | 82% word match |
Real voices in a noisy room with cross-talk will be **worse** than synthetic voices: short interjections (<1 s) and people talking over each other are the main errors.

## Real Whisper end to end (whisper.cpp `whisper-server`, base.en, CPU)
`TF_TEST_WHISPER_URL=http://127.0.0.1:8178 pnpm --filter @tableforge/host test companion` — room-mic upload → sherpa-onnx turns → real Whisper per turn: 85.9% word precision vs the script; initiative call, NPCs and places captured. In that blind run several speakers merged into one label (diarization, not Whisper) — enroll voices or use phone mics.
