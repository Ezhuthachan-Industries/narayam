# Narayam

**Ezhuthachan Industries' lean, lazy-loaded fork of [Paperclip AI](https://github.com/paperclipai/paperclip).**

> Named after the **Narayam** (*ezhuthani*) — the traditional Kerala iron stylus used in Thunchaththu Ezhuthachan's *thaliyola* palm-leaf manuscript tradition to both inscribe and bind sheets together.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![Upstream: paperclipai/paperclip](https://img.shields.io/badge/upstream-paperclipai%2Fpaperclip-black)](https://github.com/paperclipai/paperclip)

Narayam orchestrates teams of AI agents (OpenCode, Claude Code, Codex, Gemini CLI, Google Antigravity, Qwen Code, local/cloud Ollama models, custom processes, and HTTP workers) with org charts, tasks, budgets, governance, and review gates — tuned to run with lower memory overhead on personal Linux workstations.

## What's Different from Upstream Paperclip

Narayam keeps upstream files intact (so rebasing onto `upstream/master` stays clean) while deferring heavy modules until actually used:

- **Lazy REST connector registry** (`server/src/services/connectors/rest-registry.ts`, `tool-policy.ts`) — defers loading ~150+ SaaS REST connectors at boot until a `rest_api` connection or policy lookup actually needs them.
- **Lazy agent adapters** (`server/src/adapters/registry.ts`) — defers loading unused adapter server modules (`cursor-local`, `cursor-cloud`, `grok-local`, `kimi-local`, `openclaw-gateway`, `pi-local`) until requested, with an optional `PAPERCLIP_ENABLED_ADAPTERS` allowlist.
- **Static UI serving** — runs against prebuilt `ui/dist` (`PAPERCLIP_UI_DEV_MIDDLEWARE=false`) instead of spawning an in-process Vite dev server.
- **Native Rust runner daemon** — builds `paperclip-runnerd` in release mode via Cargo (`packages/paperclip-runner/runner/Cargo.toml`).

## Branches

| Branch | Purpose |
| --- | --- |
| `custom-slim` *(default)* | Active daily build — lazy-loaded Node.js 24 / TypeScript server + React UI + Rust `paperclip-runnerd` |
| `master` | Clean mirror of `paperclipai/paperclip` `master` for rebasing |
| `rust-rewrite` | Experimental full-Rust server rewrite to minimize idle memory |
| `blood-rewrite` | Experimental [Blood](https://github.com/anomalyco/blood) rewrite |

## Quickstart

### Prerequisites

- **Node.js `>=24.11.0`** and **pnpm 9**
- **Rust / Cargo** (for compiling `paperclip-runnerd`)

### Build from Source

```bash
git clone -b custom-slim https://github.com/Ezhuthachan-Industries/narayam.git ~/Github/narayam
cd ~/Github/narayam
pnpm install
pnpm build
```

### Run Locally (Low-RAM Static UI Mode)

```bash
PAPERCLIP_UI_DEV_MIDDLEWARE=false \
  node server/node_modules/tsx/dist/cli.mjs cli/src/index.ts run
```

Optional environment variables:

```bash
# Only expose specific adapters in menus (unused adapters stay lazy-loaded)
export PAPERCLIP_ENABLED_ADAPTERS="opencode_local,gemini_local,paperclip_runner,process,http"

# Serve prebuilt ui/dist instead of Vite dev middleware (saves ~300-500 MB RAM)
export PAPERCLIP_UI_DEV_MIDDLEWARE=false
```

### Using with `nix-config` & `paperclip_config`

If you use [`joreb/nix-config`](https://github.com/joreb/nix-config) + [`joreb/paperclip_config`](https://github.com/joreb/paperclip_config), Narayam is wired automatically:

```bash
narayam-up        # Bootstraps and starts Narayam (alias: paperclip-up)
narayam doctor    # Run diagnostics (alias: paperclip doctor)
```

## Syncing with Upstream Paperclip

Keep `master` aligned with upstream and rebase `custom-slim`:

```bash
git remote add upstream https://github.com/paperclipai/paperclip.git  # once
git fetch upstream
git checkout master && git merge --ff-only upstream/master && git push origin master
git checkout custom-slim && git rebase upstream/master
pnpm install && pnpm build
git push --force-with-lease origin custom-slim
```

## Upstream & License

Narayam is a fork of [Paperclip AI](https://github.com/paperclipai/paperclip) ([upstream docs](https://docs.paperclip.ing)), licensed under the [MIT License](./LICENSE).
