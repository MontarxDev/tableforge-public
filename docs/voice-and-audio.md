# Voices, ambience and sound

The DM's narration and NPC dialogue can be read aloud with a different voice per NPC. Each scene
gets a looping ambience bed plus music that crossfades when the mood changes. Dice, crits, spells
and level-ups have short sound effects. Phones can also use push-to-talk speech-to-text.

All audio plays on the **table screen** (`/c/:id/table?view=table`) by default. Each other device has
its own toggles (read aloud / ambience & music / effects) in the Sound panel, or in the ⋯ menu on the
player phone. They are off unless switched on and are saved per device in `localStorage`
(`tf_audio_device`). Browsers block audio until a click, so the table screen shows an
**Enable sound** button once.

## Modes at a glance

| | Local (Omarchy) | Cloud (Grok Bot box) | Nothing configured |
|---|---|---|---|
| Narrator + NPC voices | **Piper** on the host (`/api/tts`, streamed WAV) | **xAI TTS** (`POST https://api.x.ai/v1/tts`, streamed MP3) | Browser `speechSynthesis`, labeled "browser speech fallback" |
| Push-to-talk | **Whisper** HTTP server on loopback (whisper.cpp `whisper-server` or `scripts/stt-server.py`) | **xAI STT** (`POST /v1/stt`) | Button disabled and says why; type instead |
| Ambience / music / SFX | Static Ogg/Opus files served by the client — same in every mode | same | same |

With `TF_TTS_PROVIDER=auto` the order is Piper → xAI → browser. A provider is marked **ready**
only after the host has actually proven it works:
- **Piper:** the binary's `--help` must look like Piper TTS. This rules out the unrelated Arch `piper` mouse-config tool. A test synthesis must also succeed.
- **xAI:** `GET /v1/tts/voices` must succeed with the key.
- **Whisper:** `GET /` on the server must return 2xx.

`GET /api/voice/status` reports exactly this. VoiceControls and the Sound panel show it
word for word ("Voices: local Piper (13/13 voices installed)", "Voices: xAI cloud TTS (28 voices)",
"Voices: browser speech fallback — no Piper or xAI TTS on the host…"). If a line ever falls back
mid-session, the status changes to say so.

## Speaker segments (how NPC voices work)

The DM prompt (`voiceGuidance()` in `packages/host/src/ai/prompts.ts`) asks the model to wrap
spoken NPC lines like this:

```
The barkeep looks up. <npc name="Maeve" traits="middle-aged woman, brisk barkeep">"Rooms are two silver."</npc>
```

`parseSegments()` in `packages/shared/src/voice.ts` turns a reply into
`[{kind:"narration",text}, {kind:"npc",npcId:"maeve",name,traits,text}, …]` and strips the
markup, so the chat only ever shows clean text. It also accepts a whole-reply JSON
`{"segments":[…]}` form. As a fallback it handles plain attribution (`"Stay back," growls Borin`).
The host stores `{text, segments}` in the `assistant_message` event, with a `voiceId` on every segment.

**Voice casting:**
- The first time an NPC speaks, `autoVoiceFor()` picks one of 13 profiles from their traits: gruff man, noble man, young man, warm / stern / young woman, elder, old woman, creature growl / hiss, fey, plus two narrators.
- If the tag's traits don't mention gender, `castingTraits()` takes it from the narration around the NPC's name ("…Maeve, a sturdy woman… She nods").
- Assignments are saved per campaign in `campaign_audio.npc_voices_json`.
- The DM can override any NPC or the narrator in the **Voices** panel. Overrides are marked `source:"dm"` and are never re-cast automatically. **auto** resets an NPC to automatic casting.

## Scene mood

Moods: `tavern, forest, dungeon, cave, city, storm, combat, boss, victory, rest` (plus "silence").
- The AI DM sets them with the `set_scene_mood` tool. The DM can also use the mood chips in the Sound panel.
- Either way, `POST /api/campaigns/:id/mood` logs a `scene_mood` event. SSE delivers it to every screen, and the table screen crossfades (2.5 s) to `MOOD_TRACKS[mood]`.
- The current mood is added to the DM's system prompt, so the model only changes it when the scene changes.

**SFX:**
- Rolls: nat 20 → crit, nat 1 → fumble, any other roll → dice.
- `spell_cast` events play the spell sound.
- A party member's level going up plays the level-up sound.
- The DM has Level up / Victory / Spell / Crit buttons that call `POST /api/campaigns/:id/sfx`, which plays the sound on every table screen.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/voice/status` | Proven TTS/STT status per provider, active provider, installed Piper voices |
| GET | `/api/tts/voices` | The 13 voice profiles |
| POST | `/api/tts` | `{text, voiceId}` → streamed `audio/wav` (Piper) or `audio/mpeg` (xAI). Headers: `x-tts-provider`, `x-tts-voice`, `x-tts-cached`, `x-tts-note` (for example, a missing Piper model fell back to the narrator model). With no server TTS: `503 {fallback:"browser"}` |
| POST | `/api/stt` | Raw audio body (webm/ogg/wav/mp3) → `{text, provider}`; `501` when no STT |
| GET | `/api/campaigns/:id/audio` | Mood, narrator voice, NPC voice book |
| POST | `/api/campaigns/:id/mood` | DM only. `{mood}` → SSE `scene_mood` |
| PUT/DELETE | `/api/campaigns/:id/npc-voices/:npcId` | DM override / reset to auto (SSE `npc_voice`) |
| PUT | `/api/campaigns/:id/narrator-voice` | DM only |
| POST | `/api/campaigns/:id/sfx` | DM only. `{sfx}` → SSE `sfx` |

## Configuration (host env)

| Var | Default | Meaning |
|---|---|---|
| `TF_TTS_PROVIDER` | `auto` | `auto` \| `piper` \| `xai` \| `browser` \| `off` |
| `TF_PIPER_BIN` | `piper-tts`, then `piper` on PATH | Piper TTS CLI |
| `TF_PIPER_VOICES_DIR` | `~/.local/share/tableforge/piper-voices` | `*.onnx` + `*.onnx.json` |
| `TF_FFMPEG_BIN` | `ffmpeg` | Optional. Used for creature/fey effects; without it those play un-effected |
| `TF_XAI_API_KEY` | the LLM key when `TF_LLM_BASE_URL` is xAI | xAI TTS/STT |
| `TF_XAI_BASE_URL` | `https://api.x.ai/v1` | |
| `TF_STT_PROVIDER` | `auto` | `auto` \| `whisper` \| `xai` \| `off` |
| `TF_WHISPER_URL` | `http://127.0.0.1:8178` | whisper.cpp-compatible server (`GET /`, `POST /inference`) |

Local mode never sends audio or text to the cloud unless an xAI key is configured. On Omarchy, leave
`TF_XAI_API_KEY` unset and point the LLM at Ollama.

## Phones and the microphone

Browsers allow `getUserMedia` only in a secure context: HTTPS, or `localhost` itself. A phone opening
`http://192.168.x.x:8787` over the LAN cannot record. The push-to-talk button stays visible, and tapping
it explains why. Use the HTTPS tunnel from `docs/remote-access.md`, or just type.

## Audio assets

The files are in `packages/client/public/audio/{ambience,music,sfx}/`, about 5.6 MB of Ogg/Opus.
`scripts/audio/generate_audio.py` regenerates them (numpy + ffmpeg/libopus). Loops are built
circularly so they repeat without a seam. Every file's source and license is in
[`AUDIO_CREDITS.md`](AUDIO_CREDITS.md).

## Known limits

- The procedural beds and music are serviceable but synthetic. Swap in better CC0 recordings when you find them, and credit them.
- Creature and fey voices are human voices run through ffmpeg effects, not true creature voices.
- Piper takes about 1–2 s to the first audio on a modest CPU. The client fetches the next segment while the current one plays.
- xAI's WebSocket streaming TTS is not used. Each segment is one HTTP request, streamed back.
- Level-up detection runs on the table screen (it watches party levels). There is also the DM button.
