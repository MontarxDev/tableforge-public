# Debug / playtest capture

Folders: `~/tableforge-playtests/<date>-<campaign>/` on the PC hosting the game:
`events.jsonl` (redacted JSONL: model prompts+responses with tools/latency/tokens/s, STT + diarization,
nudges + dismiss/snooze/used, game events/rolls, combat/HP and sheet syncs via realtime messages,
client console/errors from every device, server errors, perf incl. nvidia-smi), `audio/` (raw mic chunks,
`<ms-from-start>-<phone|room>-<speaker>.<ext>`), `transcript.md/.txt`, `notes.md`/`notes.jsonl`, `summary.md`.

Getting them to Omarchy (LAN, free):
- **Current setup (the host machine):** Omarchy pulls every 10 min with `pull-from-host.sh`
  (systemd --user `tableforge-playtest-pull.timer`). Omarchy's firewall blocks all inbound, so pull, not push.
- **Push alternative:** set `TF_PLAYTEST_SYNC=user@host:tableforge-playtests/` (+ `TF_PLAYTEST_SSH_PORT`)
  in `~/.config/tableforge/playtest.env`; the host runs `sync-to-omarchy.sh` when capture stops / notes arrive.

After a session: `python3 packaging/playtest/to-training.py <folder>` → `training-candidates.jsonl` + `bugs.md`.
