# Roadmap

Updated at the end of every task. Requirements live in `docs/PRD.md`.

## M0 — spike (in progress)

| Item | State |
|---|---|
| PRD, roadmap, project CLAUDE.md | done |
| Monorepo scaffold (`apps/web`, `apps/server`, `packages/core`) | done |
| Server: allowlisted proxy to Studio, SSE pass-through, `Range` on `/files` | done, reviewed |
| Proxy check against the real Spark: state, SSE, `Range` on a video | done |
| Upload through the proxy against the real Spark | pending: writes held back while the user renders |
| One image job end to end through the proxy | blocked: GPU busy with the user's own render |
| Pin Studio's version (automatic updates off) | waiting for user approval of the exact change |

### Findings (2026-11-10)

- Studio API reachable from the Mac at `http://gx10-spark:7870` with no key (tailnet trusted).
- LLM endpoint is OpenAI-compatible per its README (`/v1/chat/completions`, `/v1/models`); not called, the service is stopped.
- Admin routes return 403 from every caller today: they require a `127.0.0.1` client and Studio listens only on the tailnet IP. Affects model install (M3) and the updater API.
- Automatic updates are controlled by `{"automatic": false}` in the updater's `settings.json`; the API route for it is an admin route, so it has to be written on the box.
- Node.js is not installed on the Spark for the service user.
- When deployed, the hostname used to reach Spark Flow (for example `gx10-spark`) must be in `ALLOWED_HOSTS`; the server rejects any other `Host`.

## M1 — canvas

Design tokens, canvas, Image / Video / Text / Upload nodes, typed ports, per-node Run with progress and cancel, generation history, params bar with full model picker, toolbar, drag-and-drop, autosave, status chip.

Done when: Text → Image → Video runs from the Mac; reloading mid-job re-attaches; restarting Studio keeps past generations.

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

- Approve writing the updater setting on the Spark (M0).
- Approve installing Node.js on the Spark and our service on port 7880 (after M1).
- Model install path: bind Studio to `127.0.0.1` with Spark Flow as the only door, or `tailscale serve` (M3).
