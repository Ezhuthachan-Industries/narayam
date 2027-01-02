# Narayam IDE Integrations (VS Code & Zed)

Discuss the repository you have open directly with the **Narayam AI agent(s)** handling it — right from a side panel in **VS Code** (or VSCodium/Cursor) or **Zed's native Agent Panel**.

Zero third-party runtime dependencies: requires only **Node.js ≥ 20** and a running Narayam server.

## Architecture

| Package | Purpose |
| --- | --- |
| [`narayam-ide-core`](./narayam-ide-core) | Shared Narayam HTTP + live WebSocket client, automatic local auth (`cli-auth.json` + `local-operator.key`), repo-to-project/agent resolver (matches `cwd` & git `origin` remote), and discussion session controller. |
| [`narayam-vscode`](./narayam-vscode) | VS Code Activity Bar side panel (`WebviewViewProvider`) with agent switcher pills, Project Chat, active repo tasks drawer, clickable `file:line` links, and **Ask About Selection** / **Attach Active File** commands. |
| [`narayam-acp`](./narayam-acp) | **Agent Client Protocol (ACP v1)** stdio server for **Zed's native Agent Panel**. Auto-detects the open repo's Narayam project, exposes each handling agent as a native Zed Session Mode, streams agent progress & replies, and provides `/agents`, `/tasks`, `/history`, `/status`, and `/refresh` slash commands. |

---

## 1. Zed Setup (Native Agent Panel via ACP)

Add `narayam` under `agent_servers` in `~/.config/zed/settings.json`:

```json
{
  "agent_servers": {
    "Narayam": {
      "type": "custom",
      "command": "node",
      "args": [
        "/home/jsr/Github/narayam/integrations/ide/narayam-acp/bin/narayam-acp.mjs"
      ],
      "env": {
        "NARAYAM_API_URL": "http://127.0.0.1:3100",
        "PAPERCLIP_HOME": "/home/jsr/Github/narayam-config/data"
      }
    }
  }
}
```

Then open any repo in Zed → open the **Agent Panel** → select **Narayam** as the agent:
- Use Zed's **mode dropdown** to switch between the individual Narayam agents handling that repo or **Project Chat**.
- Or prefix any message with `@AgentName <question>` to address a specific agent inline.
- Use `/agents`, `/tasks`, `/history`, `/status`, or `/refresh` at any time.

---

## 2. VS Code Setup (Side Panel Extension)

### Run directly from source (no build required)

```bash
code --extensionDevelopmentPath=/home/jsr/Github/narayam/integrations/ide/narayam-vscode /path/to/your/repo
```

### Package as a `.vsix` to install permanently

```bash
cd integrations/ide/narayam-vscode
node ./scripts/bundle.mjs
npx @vscode/vsce package
code --install-extension narayam-vscode-0.1.0.vsix
```

Click the **Narayam** stylus icon in the Activity Bar:
- Auto-detects the open workspace's Narayam project & assigned agents.
- Right-click selected code in any editor → **Narayam: Ask Repo Agent About Selection**.
- Click any `path/to/file.ts:42` reference in an agent's reply to jump straight to that line.

---

## Authentication

Both VS Code and Zed resolve credentials automatically in this order:
1. Explicit setting / `NARAYAM_API_KEY` / `PAPERCLIP_API_KEY`
2. Stored Narayam CLI board credential (`$PAPERCLIP_AUTH_STORE` or `$PAPERCLIP_HOME/cli-auth.json`)
3. Local operator key (`$PAPERCLIP_HOME/instances/default/secrets/local-operator.key`, checked in `$PAPERCLIP_HOME`, `~/Github/narayam-config/data`, and `~/.paperclip`)

## Running Tests

```bash
node --test integrations/ide/narayam-ide-core/test/core.test.mjs
node --test integrations/ide/narayam-acp/test/acp.test.mjs
```
