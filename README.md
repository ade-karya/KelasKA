<p align="center">
  <img src="public/logo-kemendikdasmen.png" alt="Logo Kemendikdasmen" height="96"/>
  &nbsp;&nbsp;
  <img src="public/logo-dprd.png" alt="Logo DPRD" height="96"/>
</p>

<h1 align="center">Kelas Kecerdasan Artifisial</h1>

<p align="center">
  Get an immersive, multi-agent learning experience in just one click
</p>

<p align="center">
  <a href="https://open.maic.chat/tagi?ref=github"><img src="https://img.shields.io/badge/%F0%9F%8E%93%20TAGI%20Learning%20Season-Dec%201%E2%80%9331-1a4ce0?style=for-the-badge&labelColor=0b1a4a" alt="TAGI Learning Season"/></a>
  <br/>
  <sub><i>Towards Artificial General Intelligence</i>: 12 free lessons by Prof. Zhiyuan Liu, Tsinghua University, in OpenMAIC classrooms. <a href="https://open.maic.chat/tagi?ref=github">Take the course →</a></sub>
</p>

<p align="center">
  <a href="https://lcn6dqn3m0yr.feishu.cn/wiki/CkQSwHFdzibQFvkGzwPcmUOfnXg"><img src="https://img.shields.io/badge/%F0%9F%93%98%20User%20Guide-v1.0.0%20%C2%B7%20English-4F8EF7?style=for-the-badge" alt="v1.0.0 User Guide (English)"/></a>
  &nbsp;&nbsp;
  <a href="https://my.feishu.cn/wiki/UIfKw9Knti0LcKkTxDNcqlUrnzh"><img src="https://img.shields.io/badge/%F0%9F%93%99%20%E4%BD%93%E9%AA%8C%E6%8C%87%E5%8D%97-v1.0.0%20%C2%B7%20%E4%B8%AD%E6%96%87-FF6B35?style=for-the-badge" alt="v1.0.0 体验指南（中文）"/></a>
</p>

<p align="center">
  <a href="https://jcst.ict.ac.cn/en/article/doi/10.1007/s11390-025-6000-0"><img src="https://img.shields.io/badge/Paper-JCST'26-blue?style=flat-square" alt="Paper"/></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg?style=flat-square" alt="License: MIT"/></a>
  <a href="https://kelaska.riau.ai/"><img src="https://img.shields.io/badge/Demo-Live-brightgreen?style=flat-square" alt="Live Demo"/></a>
  <a href="#-agent-workbench-integration"><img src="https://img.shields.io/badge/OpenClaw-Integration-F4511E?style=flat-square" alt="OpenClaw Integration"/></a>
  <a href="#lemonade-local-ai"><img src="https://img.shields.io/badge/Lemonade-Local_AI-FFD43B?style=flat-square" alt="Lemonade Local AI"/></a>
  <a href="https://github.com/ade-karya/KelasKA/stargazers"><img src="https://img.shields.io/github/stars/ade-karya/KelasKA?style=flat-square" alt="Stars"/></a>
  <br/>
  <a href="https://discord.gg/p8Pf2r3SaG"><img src="https://img.shields.io/badge/Discord-Join_Community-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord"/></a>
  &nbsp;
  <a href="community/feishu.md"><img src="https://img.shields.io/badge/Feishu-Community-00D6B9?style=for-the-badge&logo=bytedance&logoColor=white" alt="Feishu Community"/></a>
  <br/>
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js"/>
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=white" alt="React"/>
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"/>
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS"/>
</p>

<p align="center">
  <a href="./README.md">English</a> | <a href="./README-zh.md">简体中文</a>
  <br/>
  <a href="https://kelaska.riau.ai/">Live Demo</a> · <a href="#-quick-start">Quick Start</a> · <a href="#lemonade-local-ai">Lemonade</a> · <a href="#funasr-local-asr">FunASR</a> · <a href="#-features">Features</a> · <a href="#-use-cases">Use Cases</a> · <a href="#-agent-workbench-integration">OpenClaw</a>
</p>

## 🗞️ News

> _Kelas Kecerdasan Artifisial is built on the open-source [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) project. The release entries below are the upstream releases the fork tracks._

- **2026-12-22** — [v1.7.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.7.1): **Provider transport fix** — the shared provider transport now limits the decompressed size of provider responses. A patch release on top of 1.7.0 with no configuration, database or API changes; every deployment should upgrade.
- **2026-12-18** — [v1.7.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.7.0): **A redesigned four-stage PBL classroom & runnable programming projects you can generate yourself** — each project milestone now runs in four learner-paced stages (discuss and decide, review the plan, write and test the code, recap with a quiz) with a mentor, a planner and a coder, whiteboard explanations, code highlighting, an avatar-sized assistant and replies you can pause, resume or interrupt; in the Workbench the agent builds runnable programming projects, checks them in an offline sandbox and publishes them once they pass. Also adds local PPTX extraction, ElevenLabs voice cloning, MiniMax-M4 and Xiaomi MiMo Token Plan presets, and per-model image and video checks (read **Breaking Changes** before upgrading).
- **2026-12-04** — [v1.6.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.6.1): **Workbench attachments, context-limit recovery, per-model video validation & stability fixes** — adds a workbench attachment strip with thumbnails and any-file paste/drop, "Start a new chat" recovery when a conversation hits the context limit, and GLM-5.4 / MiniMax Flash effort controls; removes retired image models and validates Seedance and Kling video options per model (read **Behavior Changes** before upgrading), alongside classroom failure toasts, Pi director loop protection, graceful agent-runtime shutdown, multi-replica PBL sandbox maintenance, and malformed-table rendering fixes.
- **2026-12-02** — [v1.6.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.6.0): **PBL tutor companion & explanation boards, durable video export queue, and package-only slide rendering** — adds a guided PBL tutor companion with project explanation boards, opt-in PostgreSQL video export queuing (`RENDER_DURABLE_QUEUE`), Token Plan quota visibility, workbench voice dictation, and MiniMax voice management; removes the legacy in-app slide renderers and retires legacy provider environment variables and headers (read **Breaking Changes** before upgrading).
- **2026-11-24** — [v1.5.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.5.0): **A brand-new home, redesigned end to end** — the home page becomes the workbench, with the course beside the conversation and one full-screen classroom for learning and editing; now also on phones. Off by default (`NEXT_PUBLIC_WORKBENCH_ENABLED`); one-way upgrade where the agent runtime runs.
- **2026-11-09** — [v1.4.2](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.4.2): **course-level undo** for manual edits and agent runs; sandboxes open to every admitted owner.
- **2026-11-05** — [v1.4.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.4.1): edits and learner progress kept through background syncs; faster loading on slow connections.
- **2026-11-04** — [v1.4.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.4.0): **PBL v3** — build a working project with an AI tutor, milestone by milestone. One-way upgrade.
- **2026-11-02** — [v1.3.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.3.1): DeepSeek Token Plan (one key for chat, web search and web fetch) and reliability fixes.
- **2026-10-29** — [v1.3.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.3.0): **knowledge base** — uploads kept, foldered and `@`-mentionable; one-way upgrade.
- **2026-10-18** — [v1.2.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.2.1): web research — Kimi, DeepSeek and Firecrawl search, and a hosted `webFetch` reader.
- **2026-10-16** — [v1.2.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.2.0): **server-first is stable** — generation survives closed tabs, models live in `openmaic.yml`, classroom export to PPTX and HTML.

<details>
<summary>Earlier releases</summary>

- **2026-10-05** — [v1.1.3](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.1.3): security — course documents served by `/api/persistence` carry only sanitized slide HTML ([GHSA-6c52-8h4v-5xvg](https://github.com/THU-MAIC/OpenMAIC/security/advisories/GHSA-6c52-8h4v-5xvg)).
- **2026-09-28** — [v1.1.2](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.1.2): security — provider requests connect only to validated addresses and refuse redirects ([GHSA-g87c-cm4q-cw5x](https://github.com/THU-MAIC/OpenMAIC/security/advisories/GHSA-g87c-cm4q-cw5x)).
- **2026-09-27** — [v1.1.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.1.1): security — hardened MinerU Cloud parsing ([GHSA-cpjc-vgjh-c5jp](https://github.com/THU-MAIC/OpenMAIC/security/advisories/GHSA-cpjc-vgjh-c5jp)).
- **2026-09-24** — [v1.1.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.1.0): agentic classroom chat (ask about any slide element, interactive, or whiteboard drawing); settings rebuilt around the course workflow; Token Plan connections.
- **2026-09-15** — [v1.0.3](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.0.3): security — access-code tokens expire, render-service network policy, pinned audio connections, Next.js RCE patch.
- **2026-09-14** — [v1.0.2](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.0.2): security — SSRF and DNS-rebinding fixes, classroom overwrite fix.
- **2026-09-06** — [v1.0.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.0.1): security and stability; tightens two defaults.
- **2026-08-27** — [v1.0.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v1.0.0): agent workbench, durable sessions, reusable skills, session materials, provider-neutral capabilities.
- **2026-08-14** — [v0.3.2](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.3.2): video export hardening, server-backed persistence and asset registry, `@openmaic/generation`, four new locales, FunASR.
- **2026-07-21** — [v0.3.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.3.1): one-click MP4 export, direct slide editing, smarter "Edit with AI", expanded document parsing.
- **2026-06-28** — [v0.3.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.3.0): PBL v2, "Edit with AI" editor agent, `@openmaic/*` SDKs on npm, relicensed to MIT.
- **2026-06-02** — [v0.2.2](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.2.2): MAIC Editor Pro Mode, editable outlines, offline classroom export.
- **2026-04-26** — [v0.2.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.2.1): VoxCPM2 TTS with voice cloning, per-model thinking config, course completion page.
- **2026-04-20** — [v0.2.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.2.0): Deep Interactive Mode — 3D, simulations, games, mind maps, online programming.
- **2026-04-14** — [v0.1.1](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.1.1): language inference, ACCESS_CODE, classroom ZIP export/import, Ollama.
- **2026-03-26** — [v0.1.0](https://github.com/THU-MAIC/OpenMAIC/releases/tag/v0.1.0): discussion TTS, immersive mode, keyboard shortcuts.

</details>

Full history in the [changelog](CHANGELOG.md).

## 📖 Overview

**Kelas Kecerdasan Artifisial** (Kelas KA) is an open-source AI platform that turns any topic or document into a rich, interactive classroom experience. Powered by multi-agent orchestration, it generates slides, quizzes, interactive simulations, and project-based learning activities — all delivered by AI teachers and AI classmates who can speak, draw on a whiteboard, and engage in real-time discussions with you. The built-in Kelas KA Skill works with [OpenClaw](https://github.com/openclaw/openclaw) as well as agent workbenches such as Codex, DeepSeek, and WorkBuddy, so you can generate classrooms from messaging apps like Feishu, Slack, or Telegram, or right inside your IDE.

https://github.com/user-attachments/assets/8f3f1e5f-1468-4e93-8054-afeeea683a61

### Highlights

- **One-click lesson generation** — Describe a topic or attach your materials; the AI builds a full lesson in minutes
- **Multi-agent classroom** — AI teachers and peers lecture, discuss, and interact with you in real time
- **Rich scene types** — Slides, quizzes, interactive HTML simulations, and project-based learning (PBL)
- **Whiteboard & TTS** — Agents draw diagrams, write formulas, and explain out loud
- **[Export anywhere](packages/docs/content/docs/getting-started.en.mdx#export-a-classroom)** — A `.pptx` that keeps every scene, one offline `.html` file that plays the whole lesson, or a classroom ZIP to move it to another deployment
- **[Agent workbench integration](#-agent-workbench-integration)** — The Kelas KA Skill supports OpenClaw, Codex, DeepSeek, WorkBuddy, and more — generate classrooms from Feishu, Slack, Telegram, 20+ messaging apps, or your IDE

## 🚀 Quick Start

### Prerequisites

- **Bun** >= 1.3.14 (default package manager and runtime used by `install.sh`; pinned by `packageManager` in `package.json`)
- **Node.js** >= 24.21 only for the legacy Node/pnpm toolchain (the Bun installer does not install it)

There is no database to install: macOS and Linux (glibc) get one with `bun install`.
On Windows and Alpine Linux, use [a database of your own](#your-data) or
[Docker](#docker-deployment).

### 1. Clone & Install

```bash
git clone https://github.com/ade-karya/KelasKA.git
cd KelasKA
bun install
```

### 2. Configure

```bash
cp .env.example .env.local            # API keys and server options
cp openmaic.example.yml openmaic.yml  # which models the server uses
```

The copied example needs only `OPENAI_API_KEY` in `.env.local` (or change its provider to one you have a key for); everything else in it is commented out until you want it. `openmaic.yml` declares **providers** (accounts the server can call) and gives each **slot** (a use of AI: the outline, slide content, text to speech, web search, …) a model. Keys stay in `.env.local` and are referenced as `${VAR}`:

```yaml
providers:
  openai:
    preset: openai
    apiKey: ${OPENAI_API_KEY}      # OPENAI_API_KEY=sk-... in .env.local
  anthropic:
    preset: anthropic
    apiKey: ${ANTHROPIC_API_KEY}

slots:
  llm: openai:gpt-5.5              # the default chat model
  course.outline: anthropic:claude-sonnet-4-6
  video: null                      # turn a capability off
```

The slots you write are the server's defaults; users can change them, or connect services of their own, in the app's model settings unless you `lock` them or set `allowUserKeys: false`. The server validates the file at startup and names every mistake by its field (or, for broken YAML, its line).

| To learn about | Read |
| --- | --- |
| Slots, presets, fallbacks, `lock`, `allowUserKeys`, `OPENMAIC_SECRET_KEY` | [Configuration](packages/docs/content/docs/configuration.mdx) |
| Every provider preset and model ID | [Supported models](packages/docs/content/docs/supported-models.mdx) |
| Upgrading: migrate provider variables, `server-providers.yml`, `DEFAULT_MODEL`, `MODEL_FALLBACK` and `MODEL_ROUTES` to `openmaic.yml` or Model Settings | [Migrating from the legacy configuration](packages/docs/content/docs/configuration.en.mdx#migrating-from-the-legacy-configuration) |
| Which models users may pick: a provider whose key the server holds and that selects an upstream model offers only the models in its `models` list (`*_MODELS`), plus the slot, default and fallback models | [Model authorization](packages/docs/content/docs/configuration.mdx#model-authorization-for-server-managed-providers) |

**Providers:** OpenAI, Azure OpenAI, Anthropic, Amazon Bedrock, Google Gemini, DeepSeek, Qwen, Kimi, MiniMax, Grok (xAI), OpenRouter, TokenDance, Coarena (free), CrowLLM, Doubao, Tencent Hunyuan/TokenHub, Xiaomi MiMo, GLM (Zhipu), Ollama, [Lemonade](#lemonade-local-ai) and [FunASR](#funasr-local-asr) (local), and any OpenAI-compatible API.

> [!TIP]
> **Recommended setup:** Kelas Kecerdasan Artifisial is at its best with every modality turned on — generated illustrations, narration, video clips, web search, and web fetch. A token plan configures the capabilities it supports with one key (see the examples below). Choose a fast long-context model such as `deepseek-v4.1-flash` as the default.

<details>
<summary><b>More examples</b>: token plans, Xiaomi MiMo and GLM, Amazon Bedrock</summary>

MiniMax token plan quick example (one key for chat, image, video, TTS and web search; `tokendance` works the same way):

```yaml
providers:
  minimax:
    preset: minimax
    apiKey: ${MINIMAX_API_KEY}

slots:
  llm: minimax:MiniMax-M3
  image: minimax                   # a provider id alone: the plan's default model
  video: minimax
  tts: minimax
  webSearch: minimax
```

TokenDance quick example with a fast long-context default model:

```yaml
providers:
  tokendance:
    preset: tokendance
    apiKey: ${TOKENDANCE_API_KEY}

slots:
  llm: tokendance:deepseek-v4.1-flash
  image: tokendance
  video: tokendance
  tts: tokendance
  webSearch: tokendance
```

Coarena quick example (free zero-cost Model API; chat only, OpenAI-compatible):

```yaml
providers:
  coarena:
    preset: coarena
    apiKey: ${COARENA_API_KEY}

slots:
  llm: coarena:claude-fable-5-2
```

Coarena's Anthropic-compatible endpoint (`https://coarena.ai/api`) serves the same catalog; the `coarena` preset uses the OpenAI-compatible endpoint (`https://coarena.ai/api/v1`) so model discovery (`GET /v1/models`) works in **Model Services**.

CrowLLM quick example (OpenAI-compatible gateway: one key for a free group plus paid tiers):

```yaml
providers:
  crowllm:
    preset: crowllm
    apiKey: ${CROWLLM_API_KEY}

slots:
  llm: crowllm:gemini-3.8-flash:free
```

`GET https://crowllm.com/v1/models` lists the whole catalogue for every key (196 ids on 2026-11-14), paid ids included, so the app narrows it to what the key may run: **Model Services → Fetch models** intersects it with `GET /api/pricing`'s `enable_groups` for the groups CrowLLM advertises as usable (the free group on 2026-11-14) and replaces the list. The built-in snapshot ships free-group ids only (they end in `:free`); a paid id can still be added by hand. CrowLLM exposes reasoning as separate `*-thinking` ids (for example `deepseek-v4.1-flash-thinking`) rather than a `reasoning_effort` parameter, and does not publish context windows, output caps or vision flags — the built-in rows therefore mirror the limits of the underlying first-party models (context, output, vision) as estimates, and the settings panel shows them next to each model with a note.

Xiaomi MiMo Token Plan and GLM (Zhipu) quick example:

```yaml
providers:
  mimo:
    preset: xiaomi
    apiKey: ${MIMO_API_KEY}
    baseUrl: https://token-plan-cn.xiaomimimo.com/v1
  glm:
    preset: glm
    apiKey: ${GLM_API_KEY}
    baseUrl: https://open.bigmodel.cn/api/paas/v4   # or https://api.z.ai/api/paas/v4

slots:
  llm: mimo:mimo-v2.5-pro
  course.content: glm:glm-5.1
```

Use `https://token-plan-sgp.xiaomimimo.com/v1` or `https://token-plan-ams.xiaomimimo.com/v1` for the Singapore or Europe Token Plan clusters.

Amazon Bedrock quick example:

```yaml
providers:
  bedrock:
    preset: bedrock
    models: [us.anthropic.claude-sonnet-5, us.anthropic.claude-opus-4-8]

slots:
  llm: bedrock:us.anthropic.claude-sonnet-5
```

Bedrock uses AWS environment credentials or the AWS SDK credential provider chain, with the region from `BEDROCK_REGION` (for example `BEDROCK_REGION=us-east-1` in `.env.local`). For temporary credentials, set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN`, or use an AWS profile / role available to the runtime.

</details>

### 3. Run

```bash
bun run dev
```

Open the address it prints, **http://127.0.0.1:3000**, and start learning! The
first start creates a database for this checkout, and later starts open it again.

#### Your data

Every start prints where the database is, for example
`~/.openmaic/local/<id>/instance`. It belongs to this checkout, so keep the
checkout in the same place.

- **Back up.** Stop Kelas Kecerdasan Artifisial with Ctrl-C, then copy the
  database and the checkout's `data` directory:

  ```bash
  mkdir ~/openmaic-backup
  cp -Rp ~/.openmaic/local/<id> data ~/openmaic-backup/
  ```

- **Restore.** Stop Kelas Kecerdasan Artifisial and put both directories back
  where they were, on the same computer.
- **Use your own database.** Set `DATABASE_URL` in `.env.local` to a PostgreSQL 18
  database. Kelas Kecerdasan Artifisial then leaves the bundled one alone; remove
  the setting to return to it. Courses do not move by themselves: export each one
  as a classroom ZIP first and import it afterwards.

  ```env
  DATABASE_URL=postgres://user:password@127.0.0.1:5432/openmaic
  ```

`bun run db:up` starts such a database in Docker for development, on `127.0.0.1:5432` (set `OPENMAIC_DB_PORT` for another port). Uncomment the local `DATABASE_URL` line in `.env.local` to use it. It is its own Compose project, `openmaic-dev-db`, shared by every checkout on this machine, with its own container and volume, so it never touches the database of a `docker compose up` stack. `bun run db:down` stops it and keeps the data.

### 4. Build for Production

```bash
bun run build && bun run start
```

Without a `DATABASE_URL` this uses the same database as `bun run dev`, for you
alone on this computer. A server for other people needs a `DATABASE_URL`.

Keep the server running as a long-running process (a process manager or a
container): course generation runs inside it and continues after the browser
leaves the page. Without Docker, run the standalone build under PM2:
`pm2 startOrReload ecosystem.config.cjs && pm2 save` (see
[Server install](#server-install-installsh)).

By default this one process is everything: it serves the web app, runs the
background workers and serves the Runtime HTTP API that the web app itself uses
(see [`runtime/README.md`](runtime/README.md)). The API listens on `127.0.0.1`
and writes its address and a local token to `data/runtime/connection.json`, or
beside the bundled database, readable by its owner only.

To run the workers and the API in a separate Node process from a source
checkout, set `DATABASE_URL`, put this in `.env.local` and start
`bun run runtime` in a second terminal from the same directory:

```bash
OPENMAIC_RUNTIME_MODE=external
OPENMAIC_RUNTIME_PORT=4000
OPENMAIC_RUNTIME_URL=http://127.0.0.1:4000
OPENMAIC_RUNTIME_SERVICE_KEY=   # the output of: openssl rand -base64 48
```

Give both processes the same database, persistent `data/` directory, instance
secret, model configuration, storage settings and feature flags. Keep the
Runtime running: while it is away, creating and following courses answers 503,
and works again once it is back. Remove `OPENMAIC_RUNTIME_MODE` to return to one
process. More in the [deployment guide](packages/docs/content/docs/deployment.en.mdx#the-runtime).

The `openmaic` command line uses the same API to create courses without the web
app:

```bash
bun run openmaic serve                                     # runs the runtime, unless one (or the web server) is running
bun run openmaic generate "Teach photosynthesis" --follow  # in a second terminal
bun run openmaic runs confirm <id>                         # confirms the outline
```

A generation goes on in the runtime when the command is closed;
`bun run openmaic runs follow <id>` shows it again. `bun run openmaic courses` and
`bun run openmaic folders` list and organize the course library of the
installation, and `bun run openmaic sessions` talks to the agent of the workbench.
See [`cli/README.md`](cli/README.md).

Use a process manager or container to keep the server and any separate worker
running so generation can continue after the browser leaves the page. See the
[Deployment guide](packages/docs/content/docs/deployment.mdx) for the required
configuration and for upgrading from 1.1.x.

### Windows

The steps above also work on Windows (tested on Windows 11, x64), with these
differences. The commands are for PowerShell, including the Windows PowerShell
5.1 that comes with Windows.

- **Copying the examples:** `cp` works in PowerShell. In the Command Prompt use `copy`.
- **Database:** nothing is bundled for Windows yet, so set one up before the first
  start. Run `bun run db:up`, which needs
  [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/),
  and uncomment the local `DATABASE_URL` in `.env.local`. Without Docker, install
  PostgreSQL 18 yourself and set its `DATABASE_URL` there.
- **Production build:** run the two commands one after the other:

  ```powershell
  bun run build
  bun run start
  ```

- **A random key,** where a step says `openssl rand -base64 48`:

  ```powershell
  node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
  ```

- **`bun` cannot be loaded because running scripts is disabled:** run the
  script through `bun.bat`, or set the execution policy for the current process
  with `Set-ExecutionPolicy -Scope Process Bypass`.
- **Garbled Chinese when you save or pipe the output of a command:** run
  `[Console]::OutputEncoding = [Text.Encoding]::UTF8` in that window first.

### Docker Deployment

```bash
cp .env.example .env.local
# Edit .env.local with your API keys, then:
docker compose up --build
```

Open **http://localhost:3000**. The stack is two containers, the app and PostgreSQL. Courses, generated media and runtime sessions live in the named volumes `openmaic-postgres` and `openmaic-data`, which survive `docker compose down` and rebuilds; `docker compose down -v` deletes them. To configure models with `openmaic.yml`, create it from `openmaic.example.yml` and uncomment its mount in `docker-compose.yml`; otherwise connect a model service in the model settings once the app is running.

The Compose file is a **personal installation**: it runs in [single-user mode](#server-backed-persistence-postgresql) (every browser sees one shared library) and listens on `127.0.0.1:3000` only. To serve other machines, protect it first:

1. Set a long random `ACCESS_CODE` in `.env.local` ([details](#optional-access_code-shared-deployments)). Without it, anyone who can reach the port owns, edits and can delete the whole library.
2. Before the first start, set `PERSISTENCE_POSTGRES_PASSWORD` to a random value of letters and digits.
3. Publish on the network address:

   ```bash
   OPENMAIC_PUBLISH_ADDRESS=0.0.0.0 docker compose up -d --build
   ```

`OPENMAIC_PUBLISH_ADDRESS`, `OPENMAIC_PORT` and `PERSISTENCE_POSTGRES_PASSWORD` come from your shell or a `.env` file next to `docker-compose.yml`, not from `.env.local`. Overriding the Compose defaults, rotating the database password and the full upgrade notes are in [Hosting and identity](packages/docs/content/docs/hosting.mdx#docker-compose-as-a-personal-installation).

> [!IMPORTANT]
> **Upgrading a Compose deployment?** PostgreSQL now always starts, the app is published on `127.0.0.1` only, and every visitor is the same single owner. If `.env.local` sets `PERSISTENCE_SHARED_OWNER_ID`, also set `OWNER_SINGLE_USER=false`, or the app refuses to start. Read [Upgrading a Compose deployment](packages/docs/content/docs/hosting.mdx#upgrading-a-compose-deployment) first.

<details>
<summary><b>Slow-network / China build acceleration</b></summary>

Docker builds support two optional build arguments. Both are empty by default,
so the standard command above keeps using the upstream Alpine and npm
registries.

- `ALPINE_MIRROR` is an Alpine mirror hostname without `https://`.
- `NPM_REGISTRY` is a complete npm registry URL.

Use public mirror endpoints only. Do not embed usernames, passwords, or access
tokens in these build arguments because Docker may record them in image metadata
or build provenance.

With Docker Compose:

```bash
ALPINE_MIRROR=mirrors.tuna.tsinghua.edu.cn \
NPM_REGISTRY=https://registry.npmmirror.com \
docker compose up --build
```

For a direct image build:

```bash
docker build \
  --build-arg ALPINE_MIRROR=mirrors.tuna.tsinghua.edu.cn \
  --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
  -t openmaic:local .
```

These arguments do not accelerate Docker Hub pulls, including the Dockerfile
frontend and the `node:24-alpine` base image. Configure a Docker daemon registry
mirror separately if those pulls are slow. The Bun install cache is reused by the
same BuildKit builder across builds, subject to normal cache garbage collection;
the cache only improves performance and is not required for a correct build.

</details>

### Server Install (install.sh)

On Ubuntu/Debian, `install.sh` provisions a full server stack from scratch
with the Bun runtime: Bun (>= 1.3.14), PostgreSQL 18 when `DATABASE_URL` is
not already configured, `.env.local` (with a random `ACCESS_CODE` and
`OPENMAIC_SECRET_KEY`), plus optional PM2 and Playwright. The installer does
not install Node.js or pnpm; the legacy installer is kept as `install-node.sh`.

```bash
sudo ./install.sh --yes            # base stack
sudo ./install.sh --yes --with-pm2 # + production build, served via PM2
sudo ./install.sh --dev            # dev server in the background (no build/PM2)
sudo ./install.sh --colab          # production build + PM2 + all features (no Docker/Ollama/local models)
```

The installer is idempotent — re-running it is safe and preserves non-empty
values in `.env.local`, except the `--colab` feature-flag and local-provider
overrides described below. Other useful flags: `--build` (prove the production
build), `--fast` (skip the Next.js typecheck and the unused UMD/CJS
minification for throwaway/demo builds; `--no-fast` forces a full build),
`--with-playwright` (e2e browser), `--with-postgres` / `--no-postgres`,
`--pg-major=N`, `--pg-password=...`, `--bun-version=X`, and
`--no-antigravity` (skip the local Google Antigravity CLI). See
`./install.sh --help` for all options.

`--dev` is the development preset: non-interactive, no production build, no
PM2, and it starts `bun --bun run dev` detached on `PORT` from `.env.local`
(default 3000). Logs go to `data/dev-server.log`; stop it with
`kill -- -$(cat data/dev-server.pid)` (the file holds the process-group
leader, so Bun's child `next dev` is stopped too). Add `--no-start` to prepare
the stack without launching the server.

The installer keeps the two configuration files separate: **`.env.local`** holds
secrets and runtime settings (database URL, access code, API keys,
`OPENCODE_BIN`, feature flags), while **`openmaic.yml`** holds providers, model
allowlists and slots, referencing secrets as `${VAR}`. When `DEFAULT_MODEL` is
set and its provider is unambiguous (the keyless CLI transports, or a
`<PREFIX>_API_KEY` that already exists), the installer writes `openmaic.yml` and
comments out `DEFAULT_MODEL` so there is only one source of truth. With no
`DEFAULT_MODEL`, it creates the file from the discovered OpenCode catalogue.

Every run refreshes the model catalogue: `opencode models` fills
`OPENCODE_MODELS`/`OPENCODE_GO_MODELS`, `codex app-server` fills `CODEX_MODELS`,
and the `# >>> models:<provider>` blocks in an installer-owned `openmaic.yml` are
rewritten. The Google Antigravity CLI (`agy`) is installed, and the signed-in
account's live model list (discovered with `agy models`) is advertised through
`ANTIGRAVITY_MODELS` (an operator allowlist; the picker shows the live
`agy models` output) and authenticates with a signed-in `agy` CLI (run `agy`
to sign in with Google, or use the model picker in the Pro Workbench).
Discovery failures keep the previous lists. A
user-written `openmaic.yml` is never touched; pass `--no-model-refresh` to skip
discovery or `--no-openmaic-yml` to keep the legacy configuration.

Manage the production process with PM2 (the Bun ecosystem file runs the
Next.js standalone server with Bun):

```bash
pm2 startOrReload ecosystem.bun.config.cjs --update-env  # start/reload + env
pm2 save                                                  # persist process list
pm2 logs kelaska                                          # follow logs
pm2 reload kelaska                                        # zero-downtime reload
pm2 stop kelaska                                          # stop
```

A new `PORT` in `.env.local` only needs
`pm2 startOrReload ecosystem.bun.config.cjs --update-env` (no rebuild), but
`NEXT_PUBLIC_*` values are baked in at build time: rebuild
(`bun --bun run build`), re-sync the standalone assets (see
`ecosystem.bun.config.cjs`), then run the same command.

#### Google Colab

The `--colab` preset is tuned for Colab's root, systemd-less, non-interactive
runtimes and is a **production** preset: it runs non-interactively, enables
every application feature flag (MAIC editor and renderers, Pi
chat, courseware reference, vocational engine/UI, video export, PPTX import,
Pi native child runtime/spotlight, persistence and the agent runtime when a
database is available), builds the Next.js standalone server, and serves it
through PM2 on `PORT` (default 3000). The workbench home is the one exception:
upstream keeps the classic home as the default entry, so the preset leaves the
workbench off unless you pass `--with-workbench` (which writes
`NEXT_PUBLIC_WORKBENCH_ENABLED=true`), or `--no-workbench` to clear it again.
Because `NEXT_PUBLIC_*` values are baked
in at build time, the feature flags are written to `.env.local` before the
build. Playwright is not installed (add `--with-playwright` after `--colab` for
e2e), and `--no-start` performs the build and asset sync without launching the
PM2 process.

Docker, Ollama, and the local LLM are deliberately excluded: chat runs on
Gemini, so the installer installs no local LLM weights and leaves
`OLLAMA_BASE_URL`/`OLLAMA_MODELS` empty even on a GPU host (`--with-gpu` is the
explicit opt-in that adds Ollama). Locally hosted **media** models are the
exception when the runtime has an NVIDIA GPU: `install.sh --colab` then runs
`scripts/gpu-services.sh` for ComfyUI (images), FunASR (ASR) and VoxCPM2 (TTS)
and registers only the services that answered their health check. On a CPU-only
host those stay off too, as do the Docker `render-service`, Lemonade and
SearXNG. Video export still works through the downloadable project
ZIP, and media extraction uses the host `ffmpeg` when present. Cloud providers
and the CLI transports (OpenCode, Codex, Antigravity) remain available; fill in
their API keys or sign in from the Pro Workbench. If `DATABASE_URL` is not set,
the installer still installs a local PostgreSQL instance for the session. One
cell runs the whole install:

```bash
%%bash
cd /content/KelasKA
./install.sh --colab
```

`--colab` now combines `--build` and `--with-pm2`; do not add `--dev` (it is
rejected because both would bind the same port). Add `--no-start` to build and
sync without launching PM2. If an older detached `--dev` server is still
running, the installer stops it (process group in `data/dev-server.pid`) before
PM2 starts. The Turbopack production build dominates a cold run (~10-15 min on
Colab's 2 vCPU); the installer runs model discovery in parallel with it and
sizes the Node heap to the host.

Then expose the app to your browser from a Python cell:

```python
from google.colab import output
output.serve_kernel_port_as_window(3000)
```

To keep the Colab runtime from going idle (which would kill the machine), run a
keep-alive loop that simulates browser interaction. In the notebook, run the
**Keep Colab Alive (Anti-Idle)** cell (or paste this into a Python cell and leave
it running):

```python
from IPython.display import display, Javascript
import threading, time

display(Javascript("""
(function() {
  if (window.__openmaicKeepAlive) return;
  window.__openmaicKeepAlive = true;
  function tick() {
    try {
      const x = Math.floor(Math.random() * window.innerWidth);
      const y = Math.floor(Math.random() * window.innerHeight);
      ['mousemove','mousedown','mouseup','click'].forEach(function(t){
        document.dispatchEvent(new MouseEvent(t, {bubbles:true, clientX:x, clientY:y}));
        window.dispatchEvent(new MouseEvent(t, {bubbles:true, clientX:x, clientY:y}));
      });
      window.scrollBy(0, 1); window.scrollBy(0, -1);
      document.querySelectorAll('colab-connect-button, colab-toolbar-button, button[aria-label*="Connect" i], button[aria-label*="Reconnect" i]')
        .forEach(function(el){ if (el && !el.disabled) try { el.click(); } catch(e){} });
      fetch('http://localhost:3000/api/health', {mode:'no-cors'}).catch(function(){});
      console.log('[keep-alive] tick', new Date().toISOString());
    } catch (e) { console.warn('[keep-alive] err', e); }
  }
  tick();
  setInterval(tick, 30000);
})();
"""))

def _heartbeat():
    while True:
        print('[keep-alive] kernel heartbeat', time.strftime('%H:%M:%S'), flush=True)
        time.sleep(120)
threading.Thread(target=_heartbeat, daemon=True).start()
```

Notes: a Colab runtime is ephemeral — `data/`, the local database, and
`.env.local` disappear when it is recycled, so back up `.env.local` and
`data/` (or use an external `DATABASE_URL`) before closing. Keep the tab open
during the install (system packages plus the production build typically take
about 10–15 minutes on a 2-vCPU runtime; re-runs with unchanged sources finish
faster). The installer writes `openmaic.yml` when the
default provider is unambiguous; otherwise configure providers in Settings or
copy `openmaic.example.yml`.

### Split deployments (Vercel, Cloudflare, Kaggle, Colab)

The repository keeps one Next.js app and ships a [`deploy/`](deploy/README.md)
tree with a profile per platform. Vercel and Cloudflare Containers run the UI,
course library, auth and database APIs in **limited mode**; a separate
long-running [worker](deploy/worker/README.md) sharing the same `DATABASE_URL`
executes generation runs. Kaggle and Colab run the full app (and can be that
worker) through `install.sh --kaggle` / `--colab`. The platform is selected by
`OPENMAIC_DEPLOY_TARGET` or inferred from the host environment; see
[`deploy/README.md`](deploy/README.md) for the capability matrix, env templates
and step-by-step guides.

### Vercel Deployment (up to 1.1.x)

The old standalone serverless deployment was supported up to OpenMAIC 1.1.x.
From 1.2.0, course generation runs on the server in a process that outlives
requests, so a single Vercel function cannot run the app on its own; use the
split deployment above. To deploy the historical 1.1.x release on Vercel:

1. Fork this repository on GitHub, unchecking **Copy the `main` branch only**.
2. In the fork, set the default branch to `release/1.1.x` (**Settings → General → Default branch**).
3. In Vercel, **Add New → Project** and import the fork. Vercel builds its default branch; configure at least one LLM provider key as described in that branch's [`.env.example`](https://github.com/ade-karya/KelasKA/blob/main/.env.example).

Such a deployment can move to a long-running host later without losing data:
point the new host's `DATABASE_URL` at the database it used, if it used one,
and serve it at the same address, since browsers keep their data per site; the
courses visitors kept in their browsers are imported the first time each
browser opens the upgraded app. See
[Upgrading from 1.1.x](packages/docs/content/docs/deployment.mdx#upgrading-from-11x)
for every kind of deployment.

### Server-backed persistence (PostgreSQL)

Kelas Kecerdasan Artifisial keeps courses on the server. Course documents, folders, chat history, learner sessions and generated media live in PostgreSQL (media optionally in S3), served by the app itself at `/api/persistence`. The browser keeps only what belongs to the device, such as settings, playback position and caches; **Settings → Clear Local Cache** never touches the server.

- **`DATABASE_URL`** names the database. Compose sets it for you. Without it,
  `bun run dev`, `bun run start` and `bun run openmaic serve` use the
  [bundled database](#your-data); a deployment, such as the Docker image or a
  server with an `ACCESS_CODE`, prints the fix and exits with code `1`.
- **Courses an older build kept in the browser** are imported once per browser, automatically, the first time it opens the upgraded app. The browser copy is left untouched.
- **Invalid settings stop the server** at startup with a one-line `[boot]` reason instead of a server that answers every request with `500`.

**Who owns a course.** Every request resolves to an owner, and each owner has its own library. Pick one identity mode:

| Mode | Set | Library |
| --- | --- | --- |
| Single user (default with Compose and the bundled database) | `OWNER_SINGLE_USER=true` | One library for everyone who can reach the server; guard it with `ACCESS_CODE` or loopback |
| Shared team | `PERSISTENCE_SHARED_OWNER_ID=<id>` together with `ACCESS_CODE` | One library for the team behind the access code |
| Anonymous (default with your own `DATABASE_URL`) | nothing | One library per browser cookie; a second browser sees an empty one |
| Built-in accounts | `AUTH_ENABLED=true` (Google sign-in, approval at `/admin`) | One library per signed-in account |
| Your own accounts | owner auth methods registered in `lib/server/instrumentation-node.ts` | One library per signed-in account |

Set the mode before the first start of 1.2.0: classrooms that 1.1.x saved as files are imported for the owner configured then. See [Upgrading from 1.1.x](packages/docs/content/docs/deployment.mdx#upgrading-from-11x) for every kind of deployment.

Running Kelas Kecerdasan Artifisial for other people, or embedding it in your own product? [Hosting and identity](packages/docs/content/docs/hosting.mdx) covers:

- [who can read and write stored data](packages/docs/content/docs/hosting.mdx#who-can-read-and-write-stored-data), and the removed `PERSISTENCE_DEV_TOKEN`;
- [asset collection, quotas and S3 egress](packages/docs/content/docs/hosting.mdx#asset-storage) (`ASSET_*`);
- [every startup check](packages/docs/content/docs/hosting.mdx#startup-checks);
- [owner identity](packages/docs/content/docs/hosting.mdx#owner-identity): [single-user mode](packages/docs/content/docs/hosting.mdx#single-user-mode), [registering auth methods](packages/docs/content/docs/hosting.mdx#registering-owner-auth-methods), a [signed-JWT gateway recipe](packages/docs/content/docs/hosting.mdx#recipe-accounts-through-an-identity-gateway-signed-jwt) and [claiming anonymous work](packages/docs/content/docs/hosting.mdx#claiming-anonymous-work);
- [host extension hooks](packages/docs/content/docs/hosting.mdx#host-extension-hooks) for course creation, the library, uploads and asset byte stores.

### Optional: ACCESS_CODE (Shared Deployments)

Protect a deployment with a site-level password in `.env.local`:

```env
ACCESS_CODE=your-secret-code
```

Use a long random value, at least 16 characters from a random generator: it is the only secret guarding the deployment. Visitors then see a password prompt, and every API route is gated too. When it is unset (the default in `.env.example`), `proxy.ts` checks no credential and every route, the API included, is reachable: an unconfigured deployment is not gated, and there is no second enforcement point. The code is remembered for 7 days in a signed HTTP-only cookie; attempts are rate limited only behind a trusted proxy with `TRUST_PROXY_HEADERS=true`. See [Configuration → ACCESS_CODE](packages/docs/content/docs/configuration.mdx#access_code--site-wide-password).

### Optional: Accounts (students, teachers, admins)

Off by default. With `AUTH_ENABLED=true` each person signs in with Google at `/login` and owns their own courses, chats and uploads. Sign-in runs through **Supabase Auth** — the Google client secret lives in your Supabase project, never in this file:

```env
AUTH_ENABLED=true
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
# or the legacy anon key: NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...
AUTH_ADMIN_EMAILS=admin@sekolah.id
```

- Sign-in is Google-only, through Supabase Auth (PKCE, a verified address required, `prompt=select_account`). A first sign-in for a new address creates a **pending** account and no session — an admin approves it at `/admin` and picks the role.
- In the Supabase dashboard, enable **Authentication → Providers → Google** (with a Google OAuth client of type "Web application") and register this deployment's callback — `https://<domain>/api/auth/supabase/callback` — under **Authentication → URL Configuration** (Site URL + Redirect URLs). The Supabase database is the same one `DATABASE_URL` points at when the app uses the Supabase pooler. Behind a proxy, set `AUTH_PUBLIC_URL=https://<domain>` so the sign-in flow's server-side redirects point at the public origin (the browser-side consent redirect is always built from the browser origin).
- Roles decide the landing page: **students** land on the classic learning home (`/`), **teachers** on the workspace (`/workspace`) and may publish, **admins** on `/admin`, the user console.
- `AUTH_ADMIN_EMAILS` is the bootstrap: those addresses are created as active admins on their first sign-in, which is what makes the first approval possible.
- Requires `DATABASE_URL`. Sessions are signed cookies backed by revocable database rows; role changes and deactivation apply on the next request. The Supabase tokens are discarded after the callback — the app never uses them.
- The installer writes it for `--colab`/`--kaggle` **only when `DATABASE_URL` is set, the Supabase project is configured and the Google provider is reachable and enabled** (checked via `/auth/v1/settings`) — otherwise an enabled gate would lock everyone out of `/login`; `--with-auth`/`--no-auth` override. The first admin is created from `AUTH_ADMIN_EMAILS` on their first sign-in.

### Optional: Agent workbench and runtime

The workbench, a course-building surface entered from the home page, is off by default. Turn on its build-time entry point and the server runtime; it uses the same PostgreSQL as the rest of the app:

```env
NEXT_PUBLIC_WORKBENCH_ENABLED=true
OPENMAIC_AGENT_RUNTIME_ENABLED=true
```

The agent runs on the `agent` slot, which follows the default chat model unless assigned and needs a model with tool calling:

```yaml
slots:
  llm: openai:gpt-5.5
  agent:
    model: openai:gpt-5.5
    api: openai-completions        # or openai-responses
```

The `agent` slot must not set `thinking.effort`. Its routes, the `DEFAULT_MODEL` caveat and runner tuning are in [Hosting and identity](packages/docs/content/docs/hosting.mdx#agent-workbench-and-runtime).

<a id="lemonade-local-ai"></a>

### Optional: Lemonade (Local AI Provider)

Kelas Kecerdasan Artifisial supports Lemonade as a local, OpenAI-compatible provider for LLMs, image generation, TTS, and ASR. No API key is required.

Run Lemonade locally, then point Kelas Kecerdasan Artifisial to it:

```yaml
providers:
  lemonade:
    preset: lemonade
    baseUrl: http://localhost:13305/v1
  lemonade-tts:
    preset: lemonade-tts
    baseUrl: http://localhost:13305/v1
  lemonade-asr:
    preset: lemonade-asr
    baseUrl: http://localhost:13305/v1
  lemonade-image:
    preset: lemonade-image
    baseUrl: http://localhost:13305/v1

slots:
  llm: lemonade:Gemma-4-26B-A4B-it-GGUF
  tts: lemonade-tts
  asr: lemonade-asr
  image: lemonade-image
```

<a id="funasr-local-asr"></a>

### Optional: FunASR (Local Speech Recognition)

Kelas Kecerdasan Artifisial can transcribe locally through FunASR's OpenAI-compatible server. The built-in provider supports SenseVoiceSmall, Paraformer, and Fun-ASR-Nano and requires no API key.

```bash
python -m pip install torch torchaudio
python -m pip install "funasr==1.4.0" fastapi uvicorn python-multipart
# Add vLLM for Fun-ASR-Nano on NVIDIA GPUs
python -m pip install vllm
funasr-server --device cuda --model fun-asr-nano
```

Point Kelas Kecerdasan Artifisial at the server:

```yaml
providers:
  funasr:
    preset: funasr-asr
    baseUrl: http://localhost:8000/v1

slots:
  asr: funasr
```

Use `funasr-server --device cpu --model sensevoice` for a CPU-only setup. See the [FunASR deployment guide](https://github.com/modelscope/FunASR#deploy) for production options.

### Optional: Local Audio and Video Extraction

Kelas Kecerdasan Artifisial can extract timestamped transcripts and prepared video keyframes locally. Install the system `ffmpeg` package so both `ffmpeg` and `ffprobe` are executable on `PATH`, then assign the `asr` slot (for example FunASR, Lemonade, or OpenAI) as above. The application resolves the executables at extraction time; ffmpeg is not an npm dependency and is not required to start or use Kelas Kecerdasan Artifisial.

If the executables are unavailable, the local extractor is skipped. A configured AliDocMind provider remains available as the cloud extraction path. When neither local ffmpeg extraction nor AliDocMind is available, audio/video materials are marked failed with an actionable setup message instead of hanging or completing with an empty transcript.

### Optional: MP4 Video Export (Render Service)

The "Export Video" menu builds a self-contained [Hyperframes](https://www.npmjs.com/package/@hyperframes/producer) project entirely in the browser. Turning that into an MP4 needs Chromium + FFmpeg on Node 24, so it runs in an isolated `render-service` container rather than the app.

It's opt-in. Start it with the `video-export` compose profile:

```bash
docker compose --profile video-export up --build
```

The app auto-detects the service via `RENDER_SERVICE_URL` (preset in `docker-compose.yml`) and enables one-click MP4 rendering. Without the profile — or when `RENDER_SERVICE_URL` is unset — export degrades to downloading the project ZIP for local CLI rendering. See [`render-service/README.md`](render-service/README.md) for standalone setup and tuning (`RENDER_MAX_CONCURRENCY`, etc.). When upgrading, upgrade the render-service together with the app or before it: render jobs are bound to their owner, and a mix of old and new versions fails closed.

### Optional: MinerU (Advanced Document Parsing)

[MinerU](https://github.com/opendatalab/MinerU) provides enhanced parsing for complex tables, formulas, and OCR. You can use the [MinerU official API](https://mineru.net/) or [self-host your own instance](https://opendatalab.github.io/MinerU/quick_start/docker_deployment/).

Declare it in `openmaic.yml` and assign the `document` slot to it: `mineru-cloud` for the official API, or `mineru` with the `baseUrl` of your own instance.

```yaml
providers:
  mineru:
    preset: mineru-cloud
    apiKey: ${PDF_MINERU_CLOUD_API_KEY}

slots:
  document: mineru
```

### Optional: MiniCPM-OCR (Document Parsing)

[MiniCPM-OCR](https://github.com/OpenBMB/MiniCPM-OCR) is a compact open-source OCR model from OpenBMB for text, tables, formulas and layout. Use the hosted API with an API key, or point `baseUrl` at the MiniCPM-OCR web demo from the official SDK (its routes live under `/api`).

```yaml
providers:
  minicpm-ocr:
    preset: minicpm-ocr
    apiKey: ${PDF_MINICPM_OCR_API_KEY}

slots:
  document: minicpm-ocr
```

### Optional: VoxCPM2 (Self-Hosted TTS with Voice Cloning)

[VoxCPM2](https://github.com/OpenBMB/VoxCPM) is an open-source TTS model from OpenBMB with voice cloning. Kelas Kecerdasan Artifisial ships an adapter; run VoxCPM on your own hardware and Kelas Kecerdasan Artifisial will talk to it.

**1. Run a VoxCPM backend.** Three deployment styles, all behind the same Kelas Kecerdasan Artifisial adapter. You pick which one with `options.backend` in `openmaic.yml` (step 2).

| Backend | Endpoint | When to use |
| --- | --- | --- |
| **vLLM-Omni** | `/v1/audio/speech` | OpenAI-compatible speech endpoint, ideal for GPU servers |
| **Python API** | `/tts/upload` | Official VoxCPM Python runtime via FastAPI |
| **Nano-vLLM** | `/generate` | Lightweight Nano-vLLM FastAPI deployment |

See the [VoxCPM repo](https://github.com/OpenBMB/VoxCPM) for backend setup.

**2. Point Kelas Kecerdasan Artifisial at it.** VoxCPM2 runs on your own network, so the deployment configures it in `openmaic.yml` (no API key required); workspaces cannot add it in **Settings → Model Services**:

```yaml
providers:
  voxcpm:
    preset: voxcpm-tts
    baseUrl: http://localhost:8000/v1
    options:
      backend: vllm-omni          # vllm-omni (default) | python-api | nano-vllm

slots:
  tts: voxcpm
```

Voice registration works only on the `vllm-omni` backend; `python-api` and `nano-vllm` send the voice prompt with each request.

**3. Manage voices.** With VoxCPM2 assigned to the `tts` slot, open **Settings → Model Services → Text-to-Speech → VoxCPM2** (the voice manager appears only when `tts` resolves to a `voxcpm-tts` provider). Three voice modes:

<img src="assets/voxcpm/voxcpm-voice-manager.png" width="85%" alt="VoxCPM2 VoxCPM Voices section with Auto, Prompt and Clone modes" />

- **Auto Voice** (default): Kelas Kecerdasan Artifisial generates a voice prompt from each agent's persona at synthesis time. No setup required.
- **Prompt voice**: describe the voice in natural language, e.g. *"warm female teacher voice, calm and encouraging, mid-pitch"*.
- **Clone voice**: upload a short reference audio clip or record one in the browser. The clip is stored in this browser (IndexedDB) and sent to your VoxCPM backend on each synthesis.

---

## ✨ Features

### Agent Workbench (v1.0.0)

The workbench adds a conversational course-building agent to Kelas Kecerdasan Artifisial.
Its durable sessions can be resumed after a worker restart, accept follow-up
instructions while running, and stream a replayable event history to the chat
surface.

Where it is enabled, the workbench is the home page (`/`, also at
`/workspace`). Its rail carries search, My courses, the knowledge base, the
conversation and course lists, and an account menu with the language, theme,
model settings and project links; beside it sit a chat pane and a classroom
pane whose open courses stay in tabs. A classroom opens full screen with
Learn | Edit, and a standalone classroom page opens in the workspace from its
collapse button. Every entry remains gated by the public workbench flag plus
the configured server runtime; with it off, the classic home page is unchanged.

The agent works through explicit, validated tools rather than editing opaque
blobs:

| Area | Capabilities |
| --- | --- |
| **Plan and organize** | Plan multi-lesson curricula; create courses and folders; rename and move courses |
| **Build and edit** | Read/search the stage DSL; atomically patch one scene; generate, duplicate, insert, delete, and reorder pages; edit narration and deck structure |
| **Use materials** | Upload files; extract documents, audio, and video; search extracted text; fetch trusted web URLs; reuse material media |
| **Create media** | Generate images and videos through configured server providers; generate narration audio |
| **Import and inspect** | Import `.pptx` slides with their layout preserved; render scene previews for visual inspection when available |
| **Configure the classroom** | List available voices, set the agent roster, and clone/register a voice when a pluggable registration adapter is configured |

Built-in skills (see [skills/README.md](skills/README.md)) cover curriculum planning, deep research, interactive,
lecture, workshop, vocational, and other teaching styles, slide/stage craft,
PPTX import, editing, and style reuse. User-authored skills are stored per owner
and can be created, read, and patched through the same runtime.

The server-backed workbench also exposes owner-scoped folder routes and a
per-viewer stage metadata sidecar for ownership, publication, and
generation-complete state. A stage ID acts as the capability for reading a
non-deleted course, but stage mutations remain restricted to its owner. The
material upload contract stores supported source bytes before lease-fenced
document or media extraction records derived text and images; media extraction
can select AliDocMind or the optional local ffmpeg/ffprobe provider.

Under the hood, agent sessions are database-backed with leases, heartbeats,
crash resume, cancellation, and follow-up steering, and database-maintained
revision counters keep per-stage and per-scene freshness monotonic so the
workbench refetches only the scenes that changed. Server routes resolve LLM,
media, ASR/TTS, and search configuration provider-neutrally: credentials never
reach the browser, uniform `<CAP>_<PREFIX>_ENABLED=false` switches can force
off any served capability, startup validation warns about bad model
configuration, and unresolved model routes fail loudly instead of guessing a
vendor.

### Pluggable Storage

Kelas Kecerdasan Artifisial stores course documents, learner runtime records and assets on the
server, in PostgreSQL. The `@openmaic/storage` package defines swappable stores
for those primitives — PostgreSQL-backed documents, learner runtime, assets,
durable agent sessions, session materials, and user skills, plus browser
implementations for embedders — and HTTP clients connect the browser to the
embedded persistence endpoint, while the server asset layer can keep bytes in
PostgreSQL or S3. Device-scoped KV values (settings, playback position) stay in
the browser.

### Deep Interactive Mode (New!)

**Passive listening? ❌  Hands-on exploration! ✅**

As Einstein said: *"Play is the highest form of research."*

While **Standard Mode** focuses on quickly generating classroom content, **Deep Interactive Mode** goes further — creating interactive, explorable, hands-on learning experiences. Students don't just watch knowledge; they adjust experiments, observe simulations, and actively explore how things work.

#### Five Types of Interactive UI

<table>
<tr>
<td width="50%" valign="top">

**🌐 3D Visualization**

Three-dimensional visual representations that make abstract structures more intuitive.

<img src="assets/interactive_mode/3D_interactive.gif" width="100%"/>

</td>
<td width="50%" valign="top">

**⚙️ Simulation**

Process simulations and experimental environments for observing dynamic changes and outcomes.

<img src="assets/interactive_mode/simulation_interactive.gif" width="100%"/>

</td>
</tr>
<tr>
<td width="50%" valign="top">

**🎮 Game**

Knowledge-based mini-games that reinforce understanding and memory through interactive challenges.

<img src="assets/interactive_mode/game_interactive.gif" width="100%"/>

</td>
<td width="50%" valign="top">

**🧭 Mind Map**

Structured knowledge organization to help learners build an overall conceptual framework.

<img src="assets/interactive_mode/mindmap_interactive.gif" width="100%"/>

</td>
</tr>
<tr>
<td width="50%" valign="top">

**💻 Online Programming**

In-browser coding and instant execution for learning by writing, testing, and iterating.

<img src="assets/interactive_mode/code_interactive.gif" width="100%"/>

</td>
<td width="50%" valign="top">

</td>
</tr>
</table>

#### AI Teacher Guidance

The AI teacher can actively operate the UI to guide students — highlighting key areas, setting conditions, providing hints, and directing attention at the right moments.

<img src="assets/interactive_mode/teacher_action_interative.gif" width="100%"/>

#### Available on Any Device

All generated interactive UI is fully responsive — desktop, tablet, or mobile.

<table>
<tr>
<td width="50%" align="center">

**Desktop**

<img src="assets/interactive_mode/desktop_interactive.png" width="90%"/>

</td>
<td width="50%" align="center" rowspan="2">

**Mobile**

<img src="assets/interactive_mode/phone_interactive.png" width="45%"/>

</td>
</tr>
<tr>
<td width="50%" align="center">

**iPad**

<img src="assets/interactive_mode/ipad_interactive.png" width="90%"/>

</td>
</tr>
</table>

#### Need a More Complete and Professional UI Generation Experience?
If you are looking for a version with richer functionality, stronger interactivity, and deeper optimization for high-quality educational UI production, please visit [MAIC-UI](https://github.com/THU-MAIC/MAIC-UI).

### Lesson Generation

Describe what you want to learn or attach reference materials. PDF, Word,
PowerPoint, spreadsheet, text, image, audio, and video inputs can enter the
material pipeline; configured extractors turn supported sources into content
for generation. Kelas Kecerdasan Artifisial's classic two-stage pipeline handles the rest:

| Stage | What Happens |
|-------|-------------|
| **Outline** | AI analyzes your input and generates a structured lesson outline |
| **Scenes** | Each outline item becomes a rich scene — slides, quizzes, interactive modules, or PBL activities |

<!-- PLACEHOLDER: generation pipeline GIF -->
<!-- <img src="assets/generation-pipeline.gif" width="100%"/> -->



### Classroom Components

<table>
<tr>
<td width="50%" valign="top">

**🎓 Slides**

AI teachers deliver lectures with voice narration, spotlight effects, and laser pointer animations — just like a real classroom.

<img src="assets/slides.gif" width="100%"/>

</td>
<td width="50%" valign="top">

**🧪 Quiz**

Interactive quizzes (single / multiple choice, short answer) with real-time AI grading and feedback.

<img src="assets/quiz.gif" width="100%"/>

</td>
</tr>
<tr>
<td width="50%" valign="top">

**🔬 Interactive Simulation**

HTML-based interactive experiments for visual, hands-on learning — physics simulators, flowcharts, and more.

<img src="assets/interactive.gif" width="100%"/>

</td>
<td width="50%" valign="top">

**🏗️ Project-Based Learning (PBL)**

Choose a role and collaborate with AI agents on structured projects with milestones and deliverables.

<img src="assets/pbl.gif" width="100%"/>

</td>
</tr>
</table>

### Multi-Agent Interaction

<table>
<tr>
<td valign="top">

- **Classroom Discussion** — Agents proactively initiate discussions; you can jump in anytime or get called on
- **Roundtable Debate** — Multiple agents with different personas discuss a topic, with whiteboard illustrations
- **Q&A Mode** — Ask questions freely; the AI teacher responds with slides, diagrams, or whiteboard drawings
- **Whiteboard** — AI agents draw on a shared whiteboard in real time — solving equations step by step, sketching flowcharts, or illustrating concepts visually.

</td>
<td width="360" valign="top">

<img src="assets/discussion.gif" width="340"/>

</td>
</tr>
</table>

### <img src="https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/openclaw.png" height="22" align="top"/> Agent Workbench Integration

<table>
<tr>
<td valign="top">

The Kelas KA skill package (`skills/openmaic/`, published as `openmaic`) uses the standard SKILL.md format and can be loaded by various agent workbenches — besides OpenClaw, this includes **Codex**, **DeepSeek**, **WorkBuddy**, and others. It is a guided SOP covering the live demo, local setup, classroom generation, and secondary development on top of the `@openmaic/*` SDK.

[OpenClaw](https://github.com/openclaw/openclaw) is a personal AI assistant that connects to the messaging platforms you already use (Feishu, Slack, Discord, Telegram, WhatsApp, etc.). With this integration, you can **generate and view interactive classrooms directly from your chat app** without ever touching a terminal.

</td>
<td width="360" valign="top">

<img src="assets/openclaw-feishu-demo.gif" width="340"/>

</td>
</tr>
</table>

Just tell your agent assistant what you want to learn — it handles everything else:

- **Hosted mode (upstream)** — Grab an access code from the upstream [Live Demo](https://open.maic.chat/), save it in your config, and generate classrooms instantly — no local setup required
- **Self-hosted mode** — Clone, install dependencies, configure API keys, and start the server — the skill guides you through each step
- **Track progress** — Poll the async generation job and send you the link when ready
- **Secondary development** — Guide you through building on top of Kelas Kecerdasan Artifisial: create your own app with the `@openmaic/*` SDK (see the extend docs inside the skill)

Every step asks for your confirmation first. No black-box automation.

<table><tr><td>

**Available on ClawHub** — Install with one command:

```bash
clawhub install openmaic
```

Or, in other agent workbenches such as Codex, DeepSeek, or WorkBuddy, import the `skills/openmaic/` folder from the repo (or its zipped archive) into the workbench to use it:

</td></tr></table>

<details>
<summary>Configuration & details</summary>

| Phase | What the skill does |
|------|-------------|
| **Clone** | Detect an existing checkout or ask before cloning/installing |
| **Startup** | Choose between `bun run dev`, `bun run build && bun run start`, or Docker |
| **Provider Keys** | Recommend a provider path; you edit `.env.local` yourself |
| **Generation** | Submit an async generation job and poll until it completes |

Optional config in `~/.openclaw/openclaw.json`:

```jsonc
{
  "skills": {
    "entries": {
      "openmaic": {
        "config": {
          // Hosted mode (upstream): paste your access code from open.maic.chat
          "accessCode": "sk-xxx",
          // Self-hosted mode: local repo path and URL
          "repoDir": "/path/to/KelasKA",
          "url": "http://localhost:3000"
        }
      }
    }
  }
}
```

</details>

### Export

| Format | Description |
|--------|-------------|
| **PowerPoint (.pptx)** | Editable slides with images, charts, and LaTeX formulas. Interactive, quiz, and PBL scenes can stay in place as placeholder slides with an **Open online** button and a QR code |
| **Resource Pack** | The PPTX plus each interactive scene as a self-contained web page |
| **Offline HTML** | One file that plays the classroom without a network connection: narration with captions, spotlight and laser, slide video, quizzes and interactive scenes; with or without narration |
| **Classroom ZIP** | Full classroom export (course structure + media) for backup or sharing |

See [Exporting a classroom](packages/docs/content/docs/getting-started.mdx#export-a-classroom) for the options, the ZIP that classrooms over 400 MB are saved as, and opening an exported file on a phone.

Importing a classroom ZIP stores its embedded audio, images, video, and posters in the server asset pool before saving the course, so other browsers resolve those assets without the importing browser's cache. A ZIP is also a way to move a course between deployments: export it from one and import it on the other.

**Offline / intranet classrooms:** When you export a classroom (`.maic.zip`) or a Resource Pack, Kelas Kecerdasan Artifisial inlines the external assets referenced by interactive scenes (KaTeX, Three.js incl. `three/addons`, Tailwind CDN, Google Fonts, images) into the exported HTML as `data:` URIs. The exported course then plays fully offline after import into an air-gapped/intranet instance — no public CDN is contacted at playback time. Assets that can't be fetched at export time (e.g. CORS-restricted image hosts) are reported and left as URLs. Classrooms exported *before* this feature still reference CDNs and must be re-exported to gain offline support.

### And More

- **Text-to-Speech** — Multiple voice providers with customizable voices
- **Speech Recognition** — Talk to your AI teacher using your microphone
- **Web Search** — Agents search the web for up-to-date information during class
- **Provider controls** — Server-side capability discovery, model resolution, force-off switches, and fail-loud routing keep deployments explicit
- **Course freshness** — Database-triggered per-scene revision counters, freshness events, and targeted scene fetches keep workbench views synchronized
- **i18n** — Interface supports 12 locales across 11 languages: Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Russian, Arabic, Portuguese (Brazil), Spanish (Mexico), French, Vietnamese, and German
- **Dark Mode** — Easy on the eyes for late-night study sessions

---

## 💡 Use Cases

<table>
<tr>
<td width="50%" valign="top">

> *"Teach me Python from scratch in 30 min"*

<img src="assets/python.gif" width="100%"/>

</td>
<td width="50%" valign="top">

> *"How to play the board game Avalon"*

<img src="assets/avalon.gif" width="100%"/>

</td>
</tr>
<tr>
<td width="50%" valign="top">

> *"Analyze the stock prices of Zhipu and MiniMax"*

<img src="assets/zhipu-minimax.gif" width="100%"/>

</td>
<td width="50%" valign="top">

> *"Break down the latest DeepSeek paper"*

<img src="assets/deepseek.gif" width="100%"/>

</td>
</tr>
</table>

---

## 🤝 Contributing

We welcome contributions from the community! Whether it's bug reports, feature ideas, or pull requests — every bit helps.

### Project Structure

```
KelasKA/
├── app/                        # Next.js App Router
│   ├── api/                    #   Generation, media, persistence, and agent APIs
│   │   ├── agent/              #     Durable session, event, material, and skill control plane
│   │   ├── stages/             #     Owner-scoped course reads, writes, manifests, and scene fetches
│   │   ├── generate/           #     Images, video, TTS and voice registration
│   │   ├── generate-classroom/ #     Async classroom job submission + polling
│   │   ├── chat/               #     Multi-agent discussion (SSE streaming)
│   │   ├── pbl/                #     Project-Based Learning endpoints
│   │   ├── persistence/        #     Embedded persistence service (Runtime/Document Store HTTP contracts)
│   │   ├── export-video/       #     MP4 video export (backs onto render-service)
│   │   └── ...                 #     generation-runs, materials, quiz-grade, parse-pdf, transcription, etc.
│   ├── classroom/[id]/         #   Classroom playback page
│   └── page.tsx                #   Home page (generation input)
│
├── lib/                        # Core business logic
│   ├── generation/             #   Two-stage lesson generation pipeline
│   ├── orchestration/          #   Agent registry, shared summarizers and types
│   ├── playback/               #   Playback state machine (idle → playing → live)
│   ├── action/                 #   Action execution engine (speech, whiteboard, effects)
│   ├── ai/                     #   LLM provider abstraction
│   ├── api/                    #   Stage API facade (slide/canvas/scene manipulation)
│   ├── store/                  #   Zustand state stores
│   ├── types/                  #   Centralized TypeScript type definitions
│   ├── audio/                  #   TTS & ASR providers
│   ├── media/                  #   Image & video generation providers
│   ├── persistence/            #   Browser/server persistence wiring and PostgreSQL provider
│   ├── server/agent-runtime/   #   Durable runner, skills, materials, and course-building tools
│   ├── export/                 #   PPTX & HTML export
│   ├── hooks/                  #   React custom hooks (55+)
│   ├── i18n/                   #   Internationalization (zh-CN, zh-TW, en-US, ja-JP, ko-KR, ru-RU, ar-SA, pt-BR, es-MX, fr-FR, vi-VN, de-DE)
│   └── ...                     #   prosemirror, storage, pdf, web-search, utils
│
├── components/                 # React UI components
│   ├── slide-renderer/         #   Canvas-based slide editor & renderer
│   │   ├── Editor/Canvas/      #     Interactive editing canvas
│   │   └── components/element/ #     Element renderers (text, image, shape, table, chart …)
│   ├── scene-renderers/        #   Quiz, Interactive, PBL scene renderers
│   ├── generation/             #   Lesson generation toolbar & progress
│   ├── workbench/              #   Workbench conversation and course-reference UI
│   ├── chat/                   #   Chat area & session management
│   ├── settings/               #   Settings panel (providers, TTS, ASR, media …)
│   ├── whiteboard/             #   SVG-based whiteboard drawing
│   ├── agent/                  #   Agent avatar, config, info bar
│   ├── ui/                     #   Base UI primitives (shadcn/ui + Radix)
│   └── ...                     #   audio, roundtable, stage, ai-elements
│
├── packages/                   # Workspace packages
│   ├── @openmaic/dsl/          #   Versioned course/slide data contract and validators
│   ├── @openmaic/renderer/     #   React renderer for the slide DSL
│   ├── @openmaic/editor/       #   Composable slide editing core and React surface
│   ├── @openmaic/importer/     #   PPTX → Kelas KA slide importer
│   ├── @openmaic/exporter/     #   Kelas KA slides and classrooms → PPTX, HTML and ZIP
│   ├── @openmaic/generation/   #   Generation contracts, pipeline, and prompt assets
│   ├── @openmaic/storage/      #   Browser, HTTP, PostgreSQL, and S3 persistence primitives
│   ├── pptxgenjs/              #   Customized PowerPoint generation
│   └── mathml2omml/            #   MathML → Office Math conversion
│
├── render-service/             # MP4 video export render service (Chromium + FFmpeg, standalone container)
│
├── skills/                     # Built-in runtime skills & external agent skill (see skills/README.md)
│   ├── agent-runtime/          #   Built-in Agent Workbench skills (planning, teaching styles, editing, DSL)
│   ├── classroom/              #   Classroom Q&A explanation skill
│   ├── pbl/                    #   PBL v3 teaching harness step skills
│   └── openmaic/               #   External OpenClaw / ClawHub / IDE guided SOP skill
│       ├── SKILL.md            #     Thin router with confirmation rules
│       └── references/         #     On-demand SOP sections (generation, deployment, extending, …)
│
├── configs/                    # Shared constants (shapes, fonts, hotkeys, themes …)
└── public/                     # Static assets (logos, avatars)
```

### Key Architecture

- **Generation Pipeline** (`@openmaic/generation`) — Two-stage: outline generation → scene content generation
- **Agent Runtime** (`lib/server/agent-runtime/`) — PostgreSQL-backed sessions with leased execution, resume/steer semantics, skills, materials, and validated course tools
- **Persistence Layer** (`@openmaic/storage`) — Swappable document, runtime, KV, asset, agent-session, material, and user-skill stores
- **Multi-Agent Orchestration** (`lib/chat/pi/`) — Server-side Pi director loop that hands each classroom turn to agents through `call_agent`
- **Playback Engine** (`lib/playback/`) — State machine driving classroom playback and live interaction
- **Action Engine** (`lib/action/`) — Executes 21 action types (speech, whiteboard draw/text/shape/chart, spotlight, laser …)
- **Storage Layer** (`@openmaic/storage`) — Runtime/Document/asset storage abstraction with a Postgres reference implementation; its HTTP contracts let you plug in any external storage service

### How to Contribute

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## 💼 Partnerships

This project is licensed under the MIT License, so commercial use is permitted free of charge. For partnership or collaboration inquiries, please contact: **thu_maic@mail.tsinghua.edu.cn**

---

## 📝 Citation

If you find Kelas Kecerdasan Artifisial useful in your research, please consider citing:

```bibtex
@Article{JCST-2509-16000,
  title = {From MOOC to MAIC: Reimagine Online Teaching and Learning through LLM-driven Agents},
  journal = {Journal of Computer Science and Technology},
  volume = {},
  number = {},
  pages = {},
  year = {2026},
  issn = {1000-9000(Print) /1860-4749(Online)},
  doi = {10.1007/s11390-025-6000-0},
  url = {https://jcst.ict.ac.cn/en/article/doi/10.1007/s11390-025-6000-0},
  author = {Ji-Fan Yu and Daniel Zhang-Li and Zhe-Yuan Zhang and Yu-Cheng Wang and Hao-Xuan Li and Joy Jia Yin Lim and Zhan-Xin Hao and Shang-Qing Tu and Lu Zhang and Xu-Sheng Dai and Jian-Xiao Jiang and Shen Yang and Fei Qin and Ze-Kun Li and Xin Cong and Bin Xu and Lei Hou and Man-Li Li and Juan-Zi Li and Hui-Qin Liu and Yu Zhang and Zhi-Yuan Liu and Mao-Song Sun}
}
```

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=ade-karya/KelasKA&type=Date)](https://star-history.com/#ade-karya/KelasKA&Date)

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).

### Third-Party Components

The repository bundles workspace packages that are **not** covered by the root MIT license and keep their own terms:

- `packages/mathml2omml` — [LGPL-3.0-or-later](packages/mathml2omml/LICENSE)
- `packages/pptxgenjs` — [MIT](packages/pptxgenjs/package.json) (third-party)

When redistributing the repository as a whole, the terms of each bundled package above apply to that package's files.
