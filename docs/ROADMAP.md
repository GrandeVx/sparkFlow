# Roadmap

Updated at the end of every task. Requirements live in `docs/PRD.md`.

## M0 — spike (done 2026-11-10)

| Item | State |
|---|---|
| PRD, roadmap, project CLAUDE.md | done |
| Monorepo scaffold (`apps/web`, `apps/server`, `packages/core`) | done |
| Server: allowlisted proxy to Studio, SSE pass-through, `Range` on `/files` | done, reviewed |
| Proxy check against the real Spark: state, SSE, `Range` on a video | done |
| Upload through the proxy against the real Spark | done |
| One image job end to end through the proxy | done: `scout` with `qwen`, 20 s, output served with `Range` |
| Pin Studio's version (automatic updates off) | done: `{"automatic": false}` in `data/.studio-updates/7572eee5f03fe5ac/settings.json`, read back with Studio's own `Manager.automatic()` |

### Findings (2026-11-10)

- Studio API reachable from the Mac at `http://gx10-spark:7870` with no key (tailnet trusted).
- LLM endpoint is OpenAI-compatible per its README (`/v1/chat/completions`, `/v1/models`); not called, the service is stopped.
- Admin routes return 403 from every caller today: they require a `127.0.0.1` client and Studio listens only on the tailnet IP. Affects model install (M3) and the updater API.
- Automatic updates are controlled by `{"automatic": false}` in the updater's `settings.json`; the API route for it is an admin route, so it has to be written on the box.
- Node.js is not installed on the Spark for the service user.
- When deployed, the hostname used to reach Spark Flow (for example `gx10-spark`) must be in `ALLOWED_HOSTS`; the server rejects any other `Host`.

## M1 — canvas (done 2026-11-10)

| Item | State |
|---|---|
| Flow schema, node and port model, connection validation, input resolution | done, reviewed |
| Adapters for Image (`scout` / `edit`) and Video, options from Studio's capabilities | done, reviewed |
| Flow storage and `/app-api/flows` routes; runner with re-attach and orphan recovery | done, reviewed |
| Design tokens, canvas, Image / Video / Text / Upload nodes, typed handles and edges, add-node menu, upload by picker and drag-and-drop, autosave, graph undo | done, reviewed |
| Run from the UI: progress with live preview, cancel, generation history, input thumbnails | done, reviewed |
| Params bar with the model picker listing installed and not-installed models | done, reviewed |
| Spark status chip | done, reviewed |

Checked against the real Spark: Text → Image → Video (first frame, 5 s) ran from the Mac; reloading during the video run re-attached; a queued run was cancelled through our API; a missing input gives a readable error.

Not checked: cancelling a job that is already rendering; behaviour across a Studio restart (covered by runner tests only); the "N ahead" queue label and the warning state of the status chip against real data.

Known limits:
- A submit that times out while Studio is still validating can leave an untracked job; a job past the 24 h cap is recorded as an error but not cancelled in Studio.
- Studio serves no size for picture and video models and no licence for models that are not installed, so the picker shows neither.
- Picture sizes and edit result sizes are copied from Studio's page because no API lists them; which models belong to which node is derived from the engine name in `/api/discover`.
- Video models in the picker are the engines Studio lists; whether their files are present is not checked.
- The delete confirmation dialog does not trap Tab focus.
- Visual gaps against the references: node width (440 px vs about 500), no mute toggle or "more" menu in the params bar, no model icons, input thumbnails top-left instead of bottom-left.

Finding: Studio on the Spark carries local changes to `app/server.py` and `app/static/index.html` (backups `*.before-h3` beside them), which add the `h3` quality that upstream 4.4.1 does not offer on a Spark.

## M2 — audio, LLM, chains (done 2026-11-11)

| Item | State |
|---|---|
| Text to Speech and Music nodes (Studio's voice and music routes), takes with waveform | done, reviewed |
| LLM node with configurable OpenAI-compatible providers | done, reviewed; not run against a real model |
| @mentions in prompts, following Studio's reference numbering | done, reviewed |
| Run from here: server-side chain, resumed after a restart | done, reviewed |
| Stale markers, delete generation, node context menu | done, reviewed |

Checked against the real Spark: one speech take, one 10 s music take, a Text → Image → Video chain with the tab reloaded mid-chain, the stale marker after an upstream change, every context-menu action, and the "not running" state of the LLM provider.

Not checked: a real LLM answer (the Qwen3.8 service is stopped and we do not start it); the voice-clone path against Studio with a real reference clip (the consent control was checked in the UI only); IME input in the prompt editor; Firefox and Safari (the editor relies on `execCommand`); the lost-submit recovery for voice and music takes against a real queue.

Known limits:
- Starting and stopping the LLM service from the UI is not built; it needs the user's approval. While the service is down the LLM node reports it and runs nothing.
- A literal `{{edge:x}}` typed into a prompt becomes a mention chip after a reload; fixing it needs an escape in core's mention resolver.
- The inputs hash changed during review, so generations made before that show as out of date until re-run.
- LLM image limits (8 images, 20 MB per request) are our own constants.
- A waveform is drawn only for files up to 8 MB until the take is first played.
- The delete confirmation dialog does not trap Tab focus.

## M3 — pages and new models (in progress)

| Item | State |
|---|---|
| App shell with routing; Home, Flows list (rename, duplicate, delete) | done, reviewed |
| Spark status page: telemetry with ten minutes of history, loaded modules, confirmed release of idle memory | done, reviewed; the release action was never pressed |
| Models page: read-only catalogue with state, licence, install commands, free disk | done, reviewed |
| MiniMax H3 Image: large sizes tied to the model | done, reviewed |
| Upscale node: ReCaVSR and the H3 upscaler | done, reviewed |
| Model install from the UI | blocked: needs the user's decision on how Studio is reached |
| Sound Effects / Foley nodes | blocked: needs a Hugging Face token with the Stable Audio licence accepted, and disk space |
| Serving the web build from `apps/server` (with `index.html` fallback) | not started; needed for deployment on the Spark |

Checked against the real Spark: one MiniMax H3 Image picture at 2048 x 2048 (35 s); a Video -> Upscale chain with ReCaVSR 2x (864 x 480 to 1728 x 960 in 29 s, sound kept); the H3 upscaler at 1 megapixel (1408 x 768 in 200 s).

Not checked: pictures at 4096 pixels and a 4x upscale through our UI; Studio's refusal of a 4x above 3840 x 2160 reaching the node; the "not ready" display of an upscale method; an upload finishing after leaving the canvas (unit test only); the release of idle memory.

Known limits:
- Picture sizes, upscale method names, scales and colour fixes are hard-coded because Studio serves none of them.
- Studio gives a size for one model only (MiniMax-Music3) and no model-specific install command for picture models; the page shows every distinct command of the engine's missing parts and the source repository.
- A duplicated flow keeps its node and generation ids.
- Renaming a flow from the list makes a canvas of that flow open in another tab lose its unsaved edits on the next save (server copy wins).

## M4 — composition and clean-up (in progress)

| Item | State |
|---|---|
| Composition node: clip timeline (reorder, trim), export through Studio, one song as soundtrack | done, reviewed |
| Several audio tracks (speech, effects, uploads) mixed by our own server | not started; needs our server on the Spark |
| Model delete with confirmation | not started; needs our server on the Spark |
| Output clean-up | not started |

Checked against the real Spark: an export of two clips (order swapped, one trimmed) with a 10 s song laid under at -10 dB; length 8.25 s against 8.217 s on the timeline (one frame); the same export re-run from a clip with Run from here.

Not checked: the refusal of a clip without sound (no such clip exists on the Spark; tests only); focus and drag-release wiring of the timeline have no automated test (no DOM test setup in the repo), only a browser check.

Known limits:
- One soundtrack only, and only a Music node's take: Studio's export looks the song up among its own music takes.
- Every clip needs a sound stream, or Studio's ffmpeg fails; we refuse such a clip before submitting.
- Export sizes, the -30..0 dB level range and the 0.5 s minimum clip are hard-coded because Studio serves none of them.
- Exports made before the stale hash changed show as out of date until re-run.
- The stale check cannot tell an `out` equal to the clip's length from no trim; the timeline never stores that value.

## Deployment and model upgrades (done 2026-11-11)

| Item | State |
|---|---|
| Spark Flow served from the Spark (`spark-flow.service`, http://gx10-spark:7880), flows migrated | done |
| LLM start/stop from the UI (`docker start|stop qwen38-flash-next-tf-fp4-ab`), real answer from the LLM node | done |
| Studio's custom video limits raised to 2048 px / 1920x1088 (backup `app/server.py.before-limits-20261111`) | done; 1664x928 at 10 steps measured at 446 s, 54 GB free at the lowest |
| Video node: aspect, megapixels, steps, looks (up to 4 LoRAs) | done, reviewed |
| Connections removable from thumbnails and by right-click; selected edges visible | done, reviewed |
| Image node says why Qwen is used when a picture is connected | done, reviewed |

Findings:
- Studio cannot move to 127.0.0.1: its ts.net URL (through `tailscale serve`) then asks for its access key. Model install from our UI stays blocked until the user picks either the key on that URL or binding Studio to all interfaces.
- The systemd unit `qwen38-flash-supervisor.service` points at INT4 weights that are gone; the FP4 container is what the user runs.
- Identity A/B (one portrait vs portrait + turnaround sheet vs portrait + five views vs the sheet alone): the portrait alone kept identity as well as the combinations; the sheet alone drifted most. Profiles were not really tested.

## Character library and H3 edits (done 2026-11-11)

| Item | State |
|---|---|
| Character and place library (face, outfit front, outfit back, voice; place plate), Character and Place nodes, references declared through Studio's compose | done, reviewed |
| Studio patched: MiniMax H3 Image accepts reference pictures in edits (`<Picture n>`), backups `*.before-h3edit-20261111` | done; 2048x2048 edit from a 1024 portrait in 48 s, face and clothes held |
| LLM node checked against the real Qwen3.8 (answer in 6 s) | done |

Checked against the real Spark: a character (face with H3 Image, front with a Qwen edit, back with the Multiple Angles LoRA) and a place, then a 5 s clip with both as references: outfit and place held in every frame; the face is consistent but small at 0.4 MP.

Not checked: a face prompt that now asks for a close-up first; H3 edits for the outfit pictures; the voice path end to end; uploads into a slot.

Research notes:
- Sana Open-H3-Regenerate-2K is a re-render of an H3 draft at 2K (latent upscaler, then 3 steps from about 0.91 noise), not a faithful upscaler. The official build needs about 150 GB on one GPU; only unverified community ComfyUI conversions exist. Not planned.

## Audio mix and LTX-2.5 (done 2026-11-11)

| Item | State |
|---|---|
| Several audio tracks on the Composition timeline, mixed by our server with ffmpeg (songs at Studio's level, ducked under other sounds) | done, reviewed |
| Media files of our own (`@media/…`), served with Range, uploaded to Studio when needed, swept when nothing names them | done, reviewed |
| LTX-2.5 (community fp8 weights) as a Video engine on its own ComfyUI (`spark-flow-ltx.service`, 127.0.0.1:8188), started and stopped from the UI | done; not yet independently reviewed |

Checked against the real Spark: LTX-2.5 started from the UI in 6 s, a 5 s clip at 1280x704 with sound in 132 s, stopped in 8 s; memory back to 118 GB available. The audio mix ran on the Mac's ffmpeg (voice audible where placed, song ducked about 7 dB under it) and its graph ran on the Spark's ffmpeg 6.1.1 with test tones.

Known limits:
- LTX: text to video only; no step-by-step progress; ComfyUI keeps its own copy of each clip in /srv/ai/spark-flow/ltx/output, not cleaned.
- Audio mix: dense full-scale noise can still exceed 0 dBFS after AAC; real speech and music peak around -4 dBFS.
- Existing Composition exports show as out of date because default levels are now recorded differently.

## Next

1. Independent review of the LTX engine; LTX image to video.
2. Model install and delete (blocked on the Studio access decision).

## Decisions needing the user

- Approve installing Node.js on the Spark and our service on port 7880 (after M1).
- Model install path: bind Studio to `127.0.0.1` with Spark Flow as the only door, or `tailscale serve` (M3).
