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

## M1 — canvas (in progress)

| Item | State |
|---|---|
| Flow schema, node and port model, connection validation, input resolution | done, reviewed |
| Adapters for Image (`scout` / `edit`) and Video, options from Studio's capabilities | done, reviewed |
| Flow storage and `/flows` routes; runner with re-attach and orphan recovery | done, reviewed |
| Design tokens, canvas, Image / Video / Text / Upload nodes, typed handles and edges, add-node menu, upload by picker and drag-and-drop, autosave, undo | done, review pending |
| Run wired to the runner: progress, cancel, generation history | in progress |
| Params bar with the full model picker (installed and not installed) | in progress |
| Spark status chip | in progress |
| End-to-end check: Text → Image → Video from the Mac; reload mid-job; Studio restart | pending |

Known limits: a submit that times out while Studio is still validating can leave an untracked job; a job past the 24 h cap is recorded as an error but not cancelled in Studio.

Finding: Studio on the Spark carries local changes to `app/server.py` and `app/static/index.html` (backups `*.before-h3` beside them), which add the `h3` quality that upstream 4.4.1 does not offer on a Spark.

## M2

Run from here, TTS / Music / LLM nodes, @mentions, context menu, stale markers.

Done when: a 3-node chain completes with the tab closed.

## M3

Home, Flows list, Spark status, Models (catalogue, install), SFX / Foley.

Done when: SFX is installed from the UI and a foley node runs.

## M4

Composition / export, model delete with confirmation, output clean-up.

Done when: an mp4 is exported; a model is deleted and the freed space is reported.

## Decisions needing the user

- Approve installing Node.js on the Spark and our service on port 7880 (after M1).
- Model install path: bind Studio to `127.0.0.1` with Spark Flow as the only door, or `tailscale serve` (M3).
