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

## M3

Home, Flows list, Spark status, Models (catalogue, install), SFX / Foley.

Done when: SFX is installed from the UI and a foley node runs.

## M4

Composition / export, model delete with confirmation, output clean-up.

Done when: an mp4 is exported; a model is deleted and the freed space is reported.

## Decisions needing the user

- Approve installing Node.js on the Spark and our service on port 7880 (after M1).
- Model install path: bind Studio to `127.0.0.1` with Spark Flow as the only door, or `tailscale serve` (M3).
