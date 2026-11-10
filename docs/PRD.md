# Spark Flow — Product Requirements

Status: living document. Owner: orchestrator session. Last updated: 2026-11-10.

## 1. What this is

Spark Flow is a personal, single-user creative tool for one NVIDIA DGX Spark. It gives a node-canvas interface, modelled on ElevenLabs Flows, to the local generation engines that Imagination Studio ("Studio", open source, Apache-2.0) already runs on that machine.

Studio's engine is good and stays. Studio's interface is what we replace. We do not fork Studio and we do not rewrite its backend: Spark Flow is a separate app that talks to Studio's HTTP API.

## 2. User and context

- One user, on a Mac, reaching the Spark over Tailscale. Desktop browsers only. Dark theme only.
- The Spark: aarch64, 121 GB unified memory, ~120 GB free disk (87% full), frequently under full GPU load.
- Studio v4.4.1 runs as a systemd service on port 7870 and drives a private ComfyUI plus native engines.
- The user's LLM is Qwen3.8-Flash-Next served by TensorFold on port 8888 (OpenAI-compatible, vision). It is normally stopped while Studio generates because both do not fit in memory.

## 3. Goals

1. Build and run generation chains visually: connect nodes, press Run, see the result in the node.
2. Cover every modality the Spark can generate: image, video, speech, music, sound effects, text (LLM).
3. See and manage models: everything that could be installed, what is installed, what it costs in disk, install and delete.
4. See the machine: GPU, memory, temperature, power, disk, what is loaded.
5. Match the visual quality of the ElevenLabs references (in `.context/attachments/`), using open fonts and our own name.

## 4. Non-goals (for now)

- Multi-user, accounts, sharing, comments, cloud.
- Mobile or tablet layouts. Light theme.
- Exposing raw ComfyUI graphs. An "advanced mode" may come later; nodes stay simple.
- Studio's film-planning features (Slate, Director, Night shift, Agents, training). They remain available in Studio's own UI.

## 5. Surfaces

### 5.1 Canvas (the product's core)

- Infinite dotted canvas, pan and zoom, select and hand tools, zoom control.
- Bottom toolbar to add nodes; "Add new node" menu when dropping an edge on empty canvas; drag-and-drop of media files onto the canvas creates Upload nodes.
- Node anatomy: type label (top left) and model name (top right); media preview or player; prompt textarea; Run button with dropdown (Run, Run from here); thumbnails of connected inputs; a params bar under the node (model, aspect ratio, resolution, duration, mute, download, delete, more).
- Typed handles and edges, coloured by type: image blue, video violet, audio pink, text grey. Only matching types connect.
- `@mentions` in prompts refer to connected inputs.
- Per-node generation history: every run is kept; one is selected as the node's output.
- Context menu: Run, Extract generation, Download, Rename, Duplicate, Focus node, Delete generation, Delete node.
- Progress, queue position, and cancel on a running node. Studio runs one heavy job at a time, so other nodes queue.
- Autosave. Reloading mid-run re-attaches to the job.

### 5.2 Nodes

| Node | Inputs (role: type) | Output | Backend |
|---|---|---|---|
| Image | prompt: text, images: image (many) | image | Studio job `scout`; `edit` when images are connected |
| Video | prompt: text, first: image, last: image, refs: image (≤9), refVideos: video (≤3), refAudios: audio (≤3) | video | Studio job `video` |
| Text to Speech | text: text, voice: audio | audio | `POST /api/voice/takes` |
| Music | caption: text, lyrics: text | audio | `POST /api/music/takes` |
| Sound Effects | prompt: text, video: video | audio | Studio job `sfx`; `foley` when a video is connected |
| LLM | prompt: text, context: text (many), images: image (many) | text | configured LLM provider |
| Text | — | text | none |
| Upload media | — | image, video or audio | `POST /api/upload` |
| Composition | clips: video (many), soundtrack: audio | video | Studio job `export` |

### 5.3 Model picker

Shows every model possible for the node type, installed or not: search, tags, and for models not installed the size, licence and a "not installed" state. Options come from Studio (`/api/state`, `/api/discover`), never hard-coded.

### 5.4 Home, Flows

- Home: "What would you like to create?", quick-start cards per modality, recent flows.
- Flows: grid of flows with cover image and last-edited time; New Flow.

### 5.5 Models

Catalogue grouped by modality with state, size and licence; install with live log and cancel; delete with explicit confirmation; free disk space always visible.

### 5.6 Spark status

GPU utilisation, memory, temperature, power, disk, 10-minute history, loaded modules with a release action, current job and queue. A compact status chip is visible on the canvas.

## 6. Architecture

```
Mac browser ──Tailscale──> spark-flow server (Node, Hono) on the Spark
                             ├─ serves the web build
                             ├─ allowlisted proxy ──> Studio :7870 (unmodified, version pinned)
                             ├─ LLM providers (config) ──> default Qwen3.8 :8888
                             ├─ flows as JSON files
                             └─ runner: node -> Studio job -> generation stored in the flow
```

- pnpm monorepo: `apps/web` (Vite, React, TypeScript, @xyflow/react, Tailwind v4, TanStack Query, zustand), `apps/server` (Hono), `packages/core` (zod flow schema, node and port types, pure adapters).
- The server is the only writer of flow files. It records a pending job before polling Studio and re-attaches after a restart, so closing the tab never loses a run.
- Adapters are pure functions `(node, resolvedInputs, capabilities) -> { kind, params }`. Strict on what we send, tolerant on what we read.
- LLM providers are a config list (`id`, label, `baseUrl`, model, vision, optional systemd unit). One adapter, OpenAI-compatible protocol.

## 7. Constraints we design around

| Constraint | Consequence |
|---|---|
| Studio rejects writes whose `Origin` differs from `Host`; no CORS | The browser never calls Studio; our server does, without `Origin` |
| Studio's params are untyped and upstream changes daily | Version pinned; `/api/state` snapshot committed; `pnpm canary` before every upgrade |
| One heavy job at a time | Runs are sequential; the UI shows queue position |
| Job history is in memory only | Our flow file is the record of generations |
| Admin routes (model install, updater) need a 127.0.0.1 client, and Studio listens only on the tailnet IP | Model install from our UI needs a Studio bind change (M3 decision, user approval) |
| No model delete endpoint on Linux | Our server implements delete (M4) |
| The LLM and ComfyUI do not fit in memory together | LLM use is an explicit swap, visible in the UI |
| Node.js is not installed on the Spark | Deployment needs Node installed (user approval) |

## 8. Milestones

See `docs/ROADMAP.md` for live status.

- **M0 spike** — scaffold, proxy, unknowns resolved, Studio pinned.
- **M1 canvas** — design system, Image / Video / Text / Upload nodes, per-node Run, history, params bar with full model picker, autosave, status chip.
- **M2** — Run from here, TTS / Music / LLM nodes, @mentions, context menu, stale markers.
- **M3** — Home, Flows list, Spark status, Models (catalogue, install), SFX / Foley.
- **M4** — Composition / export, model delete, output clean-up.

## 9. Open questions

- Retention of generations (currently: keep everything).
- Whether the LLM swap should become automatic once real load times are measured.
- How Studio's own UI stays reachable if its bind address changes for model install.
