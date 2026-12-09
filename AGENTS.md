# Spark Flow

Node-canvas UI for a DGX Spark, on top of an unmodified Imagination Studio. Read `docs/PRD.md` first; live status is in `docs/ROADMAP.md`.

## Layout

- `apps/web` — Vite, React, TypeScript, @xyflow/react, Tailwind v4, TanStack Query, zustand.
- `apps/server` — Hono on Node: static files, allowlisted proxy to Studio, flow storage, runner.
- `packages/core` — zod schemas, node and port types, pure adapters. Shared by web and server.

## Rules

- pnpm only. TypeScript strict, no `any`; `unknown` plus narrowing.
- Never mutate; return new objects.
- Validate everything that crosses a boundary with zod: Studio responses, request bodies, flow files.
- The browser never calls Studio directly. All Studio access goes through `apps/server`.
- The proxy is an allowlist. Adding a Studio route means adding it explicitly.
- UI options (models, presets, limits) come from Studio's `/api/state` and `/api/discover`, never hard-coded.
- Small files, organised by feature. Shortest diff that works; no speculative abstractions.
- Non-trivial logic leaves one vitest check behind.

## Commands

- `pnpm typecheck`, `pnpm lint`, `pnpm test` — run these to verify.
- Do not start dev servers and do not run builds; the user does.

## The Spark

- Studio listens only on the Spark's 127.0.0.1:7870 (since 2026-11-12). From the Mac use the SSH tunnel kept open in tmux session `spark-studio-tunnel`: `http://127.0.0.1:17870` (the dev server runs with `STUDIO_URL=http://127.0.0.1:17870`). Its ts.net URL needs Studio's access key.
- The machine is shared with the user's own renders. Never submit generation jobs or start services there unless the task says so. Read-only `GET`s are fine.
