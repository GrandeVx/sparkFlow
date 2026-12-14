<p align="center">
  <img src="docs/assets/hero.png" alt="Spark Flow — Native H3 Video Studio for NVIDIA DGX Spark" width="100%" />
</p>

<h1 align="center">Spark Flow</h1>

<p align="center">
  <strong>Native, zero-ComfyUI node-canvas video &amp; image studio built specifically for NVIDIA DGX Spark.</strong><br/>
  Powered by native C++/CUDA <a href="https://github.com/sfumato-ai/tela">Tela</a> · MiniMax-H3 (Video + Stereo Audio + Image) · Interactive <code>Draft → x0 Latent Refine</code>
</p>

<p align="center">
  <a href="#quick-install-dgx-spark"><img src="https://img.shields.io/badge/install-1--command-0f172a?style=flat-square" alt="1-Command Install" /></a>
  <img src="https://img.shields.io/badge/hardware-DGX%20Spark%20GB10%20(sm__121)-76b900?style=flat-square" alt="DGX Spark GB10" />
  <img src="https://img.shields.io/badge/engine-Tela%20C%2B%2B20%20%2F%20CUDA-f59e0b?style=flat-square" alt="Tela Native Engine" />
  <img src="https://img.shields.io/badge/ComfyUI-none%20required-10b981?style=flat-square" alt="Zero ComfyUI" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
</p>

---

## Why Spark Flow?

Running 33B audio-video diffusion models on a **DGX Spark** (128 GB unified LPDDR5X, 273 GB/s bandwidth, Blackwell `sm_121`) usually means wrestling with Python environments, ComfyUI custom nodes, and 15-minute waits just to find out a camera move didn't work.

**Spark Flow** takes the visual clarity of **ElevenLabs Flow** and the composability of node graphs, and pairs them with a **specialized, native C++/CUDA inference stack** ([`sfumato-ai/tela`](https://github.com/sfumato-ai/tela)) — so you can install in one command and go straight to directing video.

### Key Capabilities

- **Zero ComfyUI, Zero Python Runtime:** Runs [`sfumato-ai/tela`](https://github.com/sfumato-ai/tela) compiled natively for Blackwell `sm_121` directly from a lightweight Node/Hono server.
- **Interactive `Draft → Preview → x0 Latent Refine`:**
  1. Generate a fast **8-step `INT4 W4A8` Draft** that saves its denoised audio-video latent (`x0.safetensors`, ~4–13 MB).
  2. Watch & listen to the draft right inside the node card.
  3. Happy with framing & motion? Click **Refine to Production** (`t* = 0.2` balanced or `t* = 0.4` max detail) to resume directly from `x0` in `W4A8` (0 s weight swap), `INT8`, or `BF16` — keeping the exact take while sharpening detail and audio.
- **Native H3 Video + Stereo Audio & H3 Image:** Supports `MiniMax-H3 FL2VA`, `Ref2VA`, and `MiniMax-H3 Image` with `INT4 W4A8`, `INT8`, and `BF16` checkpoints.
- **2-Click Model Installer (No Token Required):** Open **Models & Settings** in the browser to download the shared H3 codecs and ungated quantized checkpoints from Hugging Face with automatic SHA-256 verification and resume support.
- **Bring Your Own LLM Endpoint:** Configure any OpenAI-compatible endpoint (Ollama, vLLM, llama.cpp, OpenRouter, OpenAI) directly in **Settings** for prompt-writing and vision nodes — hot-reloaded without restarting.
- **Disk-Safe Latent Cache:** Built-in 2 GB LRU cap and 10 GB hard disk safety floor so draft checkpoints never fill your NVMe.

---

## Interface & Workflow

### 1. Node Canvas & Interactive `Draft → x0 Latent Refine`
Preview an 8-step `INT4 W4A8` draft directly inside the node card, then click **Refine to Production** (`t* = 0.2` or `t* = 0.4`, in `W4A8`, `INT8`, or `BF16`) without losing framing or motion:

<p align="center">
  <img src="docs/assets/screenshot-flow.png" alt="Spark Flow Node Canvas — Interactive H3 Tela Draft to Production Refine" width="100%" />
</p>

### 2. Models & Settings (2-Click Hugging Face Installer)
Auto-detects installed codecs and checkpoints on the DGX Spark, shows live disk and latent cache usage, and downloads ungated `INT4` / `INT8` / `BF16` weights in 2 clicks:

<p align="center">
  <img src="docs/assets/screenshot-models.png" alt="Spark Flow Models & Settings — Native Tela H3 Engine" width="100%" />
</p>

### 3. Configurable OpenAI-Compatible LLM Endpoints
Connect Ollama, vLLM, llama.cpp, OpenRouter, or OpenAI directly from Settings — changes apply immediately to LLM nodes without restarting:

<p align="center">
  <img src="docs/assets/screenshot-llm.png" alt="Spark Flow LLM Endpoint Settings" width="100%" />
</p>

---

## Measured DGX Spark (`GB10`, `sm_121`) Performance

Benchmarked on **MiniMax-H3 FL2VA** (`1280×768`, 124 frames / 5 s @ 24 fps + 32 kHz stereo audio):

| Mode | Weights / Precision | Steps | Wall Time | Peak Unified RAM | Speedup vs BF16 25-step |
|---|---|---:|---:|---:|---:|
| Reference BF16 (`A1`) | BF16 (~40 GB) | 25 | `858.8 s` (`14m 19s`) | `~81 GB` | `1.00×` |
| Tela Full `W4A8` | INT4 (`11.0 GB`) | 25 | `439.9 s` (`7m 20s`) | `42.2 GB` | `1.95×` |
| **Tela Draft (`W4A8`)** | INT4 (`11.0 GB`) | **8** | **`158.2 s` (`2m 38s`)** | **`42.4 GB`** | **`5.43×` to preview** |
| **Draft → Refine (`t* = 0.2`)** | INT4 (`11.0 GB`, `0 s` swap) | **8 + 5** | **`267.0 s` (`4m 27s`)** | **`41.6 GB`** | **`3.26×` E2E (`4.56×` session)** |
| **Draft → Refine (`t* = 0.4`)** | INT4 (`11.0 GB`, `0 s` swap) | **8 + 10** | **`354.9 s` (`5m 55s`)** | **`43.5 GB`** | **`2.45×` E2E (+49.7% sharpness)** |

> At a realistic 70% draft rejection rate during creative iteration, **Draft → Refine (`t* = 0.2`)** reduces total session time from **48.3 min → 10.6 min (`4.56×` speedup)** while preserving framing (`P2F SSIM 0.865`, `PSNR 31.71 dB`).

---

## Quick Install (DGX Spark)

Run on any **NVIDIA DGX Spark** (Ubuntu ARM64 + CUDA 13.0, `cmake`, `g++`, `ffmpeg`, `git`):

```bash
curl -fsSL https://raw.githubusercontent.com/GrandeVx/spark-flow/main/scripts/install-spark.sh | sudo bash
```

What the installer does automatically:
1. Installs **Node.js 24 LTS** and **pnpm** if missing.
2. Clones **Spark Flow** into `/opt/ai/spark-flow` and builds the web UI (`apps/web/dist`).
3. Clones [`sfumato-ai/tela`](https://github.com/sfumato-ai/tela) at the pinned revision, applies [`patches/tela_dynamic_precision.patch`](patches/tela_dynamic_precision.patch) (`--save-x0`, `--resume-x0`, `--resume-t`, `--protect-audio-w4a8`), and compiles `h3` natively for `sm_121` (~80 s).
4. Creates `/srv/ai/spark-flow/data`, writes `/etc/spark-flow.env`, and enables `spark-flow.service`.

After installation:
1. Open `http://<your-spark-ip>:7880` in your browser.
2. Go to **Models & Settings → H3 Video & Codecs** and click **Install** on **H3 Shared Codecs** + **MiniMax-H3 FL2VA (INT4 W4A8)** (no Hugging Face token needed).
3. *(Optional)* Go to **Models & Settings → LLM Endpoint** to connect Ollama, vLLM, or any OpenAI-compatible API.

---

## Architecture & Repository Layout

```text
spark-flow/
├── apps/
│   ├── web/                     # React 19, Vite, @xyflow/react, Tailwind v4, TanStack Query, Zustand
│   │   └── src/
│   │       ├── canvas/          # Infinite dotted node canvas & graph store
│   │       ├── nodes/           # GenerateNode, DraftReviewPanel, PromptEditor, Media, Frame, Trim
│   │       └── models/          # Models & Settings page (TelaSection, LlmSettingsSection)
│   └── server/                  # Hono on Node 24 (runs directly via tsx, zero server build)
│       └── src/
│           ├── engines/         # Native Tela process runner & live step progress (/app-api/tela/*)
│           ├── latents/         # x0 latent checkpoint store (2 GB LRU cap, 10 GB disk safety floor)
│           ├── packages/        # Resumable, SHA-256-verified Hugging Face package installer
│           ├── llm/             # OpenAI-compatible LLM client + hot-reloaded Settings store
│           ├── flows/           # Atomic JSON flow store with split client/runner ownership
│           ├── runner/          # Async job runner, chain execution, Draft/Approve/Refine/Discard
│           ├── media.ts         # Local uploads (@media/*), Range streaming, ffprobe
│           └── system.ts        # Host disk & unified memory telemetry (/app-api/system/status)
├── packages/
│   └── core/                    # Shared Zod schemas, node/port types, Tela schedule & request builders
├── patches/
│   └── tela_dynamic_precision.patch  # Surgical 510-line C++20 patch adding x0 checkpointing & resume to Tela
├── scripts/
│   └── install-spark.sh         # One-command DGX Spark installer
└── deploy/                      # systemd unit & environment template
```

### Configuration (`/etc/spark-flow.env`)

| Variable | Default | Description |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address (Tailscale IPv4 or `0.0.0.0`) |
| `PORT` | `7880` | HTTP port |
| `ALLOWED_HOSTS` | `127.0.0.1,localhost` | Comma-separated allowed `Host` headers (DNS rebinding guard) |
| `DATA_DIR` | `./data` | Persistent flows, uploads, thumbs, models, and `x0` latents |
| `WEB_DIR` | *(unset)* | Path to built `apps/web/dist` in production |
| `TELA_BIN` | *(auto-detected)* | Path to patched `h3` binary (e.g. `/opt/ai/tela/native/build/sm121/h3`) |
| `TELA_MODELS_DIR` | *(auto-detected)* | Path to H3 codecs & checkpoints directory |
| `LATENT_CACHE_MAX_MB` | `2048` | Max disk budget (MB) for `x0` draft latent checkpoints |

---

## Development

Requires **Node.js ≥ 24** and **pnpm 10+**:

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
```

---

## Acknowledgements & License

- Native MiniMax-H3 CUDA/C++20 engine: [`sfumato-ai/tela`](https://github.com/sfumato-ai/tela) and [`sfumato-ai/MiniMax-H3-INT4`](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4).
- Model weights & shared codecs: MiniMax-H3 (`Comfy-Org/MiniMax-H3`) — subject to their respective model licenses.
- Spark Flow source code is released under the [MIT License](LICENSE).
