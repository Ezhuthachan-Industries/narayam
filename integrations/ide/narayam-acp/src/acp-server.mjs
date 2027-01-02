import { randomUUID } from "node:crypto";
import readline from "node:readline";
import {
  NarayamClient,
  RepoDiscussionSession,
  resolveRepoContext,
} from "../../narayam-ide-core/src/index.mjs";

const PROTOCOL_VERSION = 1;

function extractPromptText(promptBlocks) {
  if (!Array.isArray(promptBlocks)) return "";
  const parts = [];
  for (const block of promptBlocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else if (block.type === "resource" && block.resource) {
      const uri = block.resource.uri || "resource";
      const text = typeof block.resource.text === "string" ? block.resource.text : "";
      if (text) {
        parts.push(`Context (${uri}):\n\`\`\`\n${text}\n\`\`\``);
      } else {
        parts.push(`Referenced resource: ${uri}`);
      }
    } else if (block.type === "resource_link" && block.uri) {
      parts.push(`Referenced file: ${block.name || block.uri} (${block.uri})`);
    }
  }
  return parts.join("\n\n").trim();
}

function buildAvailableModes(context) {
  const modes = [];
  for (const agent of context.agents || []) {
    const meta = [agent.title || agent.role, ...(agent.reasons || [])].filter(Boolean).join(" • ");
    modes.push({
      id: `agent:${agent.id}`,
      name: agent.name,
      description: meta || "Narayam agent",
    });
  }
  if (context.project) {
    modes.push({
      id: "project",
      name: `Project Notes (${context.project.name} — people only)`,
      description: "Post a people-only note to the project timeline (does not wake agents)",
    });
  }
  if (modes.length === 0) {
    modes.push({
      id: "unassigned",
      name: "Narayam (No agents found)",
      description: "No Narayam agents matched this repository yet",
    });
  }
  return modes;
}

function buildAvailableCommands() {
  return [
    { name: "agents", description: "List Narayam agents handling this repository" },
    { name: "tasks", description: "Show open Narayam tasks for this repository" },
    { name: "history", description: "Show recent messages with the active agent or project chat" },
    { name: "status", description: "Show detected Narayam project, branch, and connection info" },
    { name: "refresh", description: "Re-scan Narayam projects and agents for this repository" },
  ];
}

function findInlineMentionedAgent(text, agents) {
  const match = text.match(/^@([a-zA-Z0-9._-]+)\s+([\s\S]+)$/);
  if (!match) return null;
  const query = match[1].toLowerCase();
  const rest = match[2].trim();
  const found = (agents || []).find(
    (a) =>
      a.name.toLowerCase() === query ||
      a.urlKey?.toLowerCase() === query ||
      a.name.toLowerCase().replace(/\s+/g, "-") === query,
  );
  return found ? { agent: found, body: rest } : null;
}

export class NarayamAcpServer {
  constructor(options = {}) {
    this.clientOptions = options.clientOptions || {};
    this.clientFactory = options.clientFactory || ((opts) => new NarayamClient(opts));
    this.client = this.clientFactory(this.clientOptions);
    this.input = options.input || process.stdin;
    this.output = options.output || process.stdout;
    this.replyTimeoutMs = options.replyTimeoutMs ?? 5 * 60 * 1000;
    this.pollIntervalMs = options.pollIntervalMs ?? 1500;
    this.sessions = new Map();
    this.rl = null;
  }

  writeMessage(msg) {
    this.output.write(`${JSON.stringify(msg)}\n`);
  }

  sendResult(id, result) {
    this.writeMessage({ jsonrpc: "2.0", id, result });
  }

  sendError(id, code, message, data) {
    this.writeMessage({
      jsonrpc: "2.0",
      id,
      error: { code, message, ...(data !== undefined ? { data } : {}) },
    });
  }

  sendNotification(method, params) {
    this.writeMessage({ jsonrpc: "2.0", method, params });
  }

  emitUpdate(sessionId, update) {
    this.sendNotification("session/update", { sessionId, update });
  }

  emitAgentText(sessionId, text) {
    this.emitUpdate(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    });
  }

  emitThought(sessionId, text) {
    this.emitUpdate(sessionId, {
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text },
    });
  }

  start() {
    this.rl = readline.createInterface({
      input: this.input,
      crlfDelay: Infinity,
    });
    this.rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        this.sendError(null, -32700, "Parse error");
        return;
      }
      void this.handleMessage(parsed);
    });
    return this.rl;
  }

  stop() {
    for (const session of this.sessions.values()) {
      session.activeAbort?.abort();
    }
    this.rl?.close();
  }

  async handleMessage(message) {
    if (!message || typeof message !== "object" || typeof message.method !== "string") {
      return;
    }
    const { id, method, params = {} } = message;
    const isRequest = id !== undefined && id !== null;

    try {
      let result;
      switch (method) {
        case "initialize":
          result = await this.handleInitialize(params);
          break;
        case "authenticate":
          result = await this.handleAuthenticate();
          break;
        case "session/new":
          result = await this.handleSessionNew(params);
          break;
        case "session/set_mode":
          result = await this.handleSessionSetMode(params);
          break;
        case "session/prompt":
          result = await this.handleSessionPrompt(params);
          break;
        case "session/cancel":
          this.handleSessionCancel(params);
          return;
        case "session/close":
        case "session/delete":
          if (params.sessionId) {
            const existing = this.sessions.get(params.sessionId);
            existing?.activeAbort?.abort();
            this.sessions.delete(params.sessionId);
          }
          result = {};
          break;
        default:
          if (isRequest) {
            this.sendError(id, -32601, `Method not found: ${method}`);
          }
          return;
      }
      if (isRequest) {
        this.sendResult(id, result ?? {});
      }
    } catch (err) {
      if (isRequest) {
        this.sendError(id, -32000, err?.message || String(err));
      }
    }
  }

  async handleInitialize(params) {
    const requestedVersion =
      typeof params.protocolVersion === "number" ? params.protocolVersion : PROTOCOL_VERSION;
    return {
      protocolVersion: Math.min(requestedVersion, PROTOCOL_VERSION),
      agentCapabilities: {
        loadSession: false,
        promptCapabilities: {
          image: false,
          audio: false,
          embeddedContext: true,
        },
      },
      agentInfo: {
        name: "narayam-acp",
        title: "Narayam Repo Agents",
        version: "0.1.0",
      },
      authMethods: [],
    };
  }

  async handleAuthenticate() {
    await this.client.health();
    return {};
  }

  async handleSessionNew(params) {
    const cwd = typeof params.cwd === "string" && params.cwd.trim() ? params.cwd.trim() : process.cwd();
    const sessionId = `narayam_${randomUUID()}`;

    let context;
    try {
      context = await resolveRepoContext(this.client, cwd);
    } catch (err) {
      context = {
        localRepo: { workspacePath: cwd, repoRoot: cwd, repoName: cwd.split("/").pop() || cwd, branch: null },
        company: null,
        project: null,
        matchReason: null,
        agents: [],
        allCompanyAgents: [],
        tasks: [],
        connectError: err?.message || String(err),
      };
    }

    const modes = buildAvailableModes(context);
    const currentModeId = modes[0].id;
    const discussion = new RepoDiscussionSession(this.client, context);

    this.sessions.set(sessionId, {
      id: sessionId,
      cwd,
      context,
      discussion,
      modes,
      currentModeId,
      activeAbort: null,
    });

    // Defer post-response notifications so Zed registers the sessionId first
    queueMicrotask(() => {
      this.emitUpdate(sessionId, {
        sessionUpdate: "available_commands_update",
        availableCommands: buildAvailableCommands(),
      });
    });

    return {
      sessionId,
      modes: {
        currentModeId,
        availableModes: modes,
      },
    };
  }

  async handleSessionSetMode(params) {
    const session = this.sessions.get(params.sessionId);
    if (!session) throw new Error(`Unknown session: ${params.sessionId}`);
    const modeId = params.modeId;
    const found = session.modes.find((m) => m.id === modeId);
    if (!found) {
      throw new Error(`Unknown mode "${modeId}". Available: ${session.modes.map((m) => m.id).join(", ")}`);
    }
    session.currentModeId = found.id;
    this.emitUpdate(session.id, {
      sessionUpdate: "current_mode_update",
      currentModeId: found.id,
    });
    return {};
  }

  handleSessionCancel(params) {
    const session = this.sessions.get(params.sessionId);
    session?.activeAbort?.abort();
  }

  async handleSlashCommand(session, text) {
    const [cmd] = text.slice(1).trim().split(/\s+/);
    const normalized = (cmd || "").toLowerCase();

    if (normalized === "refresh") {
      session.context = await resolveRepoContext(this.client, session.cwd);
      session.discussion = new RepoDiscussionSession(this.client, session.context);
      session.modes = buildAvailableModes(session.context);
      if (!session.modes.some((m) => m.id === session.currentModeId)) {
        session.currentModeId = session.modes[0].id;
        this.emitUpdate(session.id, {
          sessionUpdate: "current_mode_update",
          currentModeId: session.currentModeId,
        });
      }
      this.emitAgentText(session.id, this.formatStatus(session));
      return true;
    }

    if (normalized === "status") {
      this.emitAgentText(session.id, this.formatStatus(session));
      return true;
    }

    if (normalized === "agents") {
      const agents = session.context.agents || [];
      if (agents.length === 0) {
        this.emitAgentText(
          session.id,
          `No Narayam agents found for \`${session.context.localRepo?.repoName || session.cwd}\`.\nRun \`/refresh\` after verifying Narayam is running at \`${this.client.apiUrl}\`.`,
        );
        return true;
      }
      const lines = agents.map((a) => {
        const active = session.currentModeId === `agent:${a.id}` ? " **(active)**" : "";
        const reasons = a.reasons?.length ? ` — ${a.reasons.join(", ")}` : "";
        return `- **${a.name}** (\`${a.role}\`, status: \`${a.status}\`)${active}${reasons}`;
      });
      this.emitAgentText(
        session.id,
        `### Narayam Agents for ${session.context.project?.name || session.context.localRepo?.repoName}\n\n${lines.join("\n")}\n\nSwitch agents via Zed's mode picker or prefix a message with \`@AgentName\`.`,
      );
      return true;
    }

    if (normalized === "tasks") {
      const tasks = session.context.tasks || [];
      if (tasks.length === 0) {
        this.emitAgentText(session.id, "No open tasks found for this repository in Narayam.");
        return true;
      }
      const agentById = new Map((session.context.allCompanyAgents || []).map((a) => [a.id, a.name]));
      const lines = tasks.map((t) => {
        const assignee = t.assigneeAgentId ? ` → ${agentById.get(t.assigneeAgentId) || t.assigneeAgentId}` : "";
        return `- \`${t.identifier || t.id.slice(0, 8)}\` [${t.status}] **${t.title}**${assignee}`;
      });
      this.emitAgentText(session.id, `### Open Repo Tasks\n\n${lines.join("\n")}`);
      return true;
    }

    if (normalized === "history") {
      if (session.currentModeId === "unassigned") {
        this.emitAgentText(session.id, "No active agent or project selected.");
        return true;
      }
      const history = await session.discussion.loadHistory(session.currentModeId, { limit: 15 });
      const recent = (history.messages || []).slice(-10);
      if (recent.length === 0) {
        this.emitAgentText(session.id, "No previous messages in this Narayam thread yet.");
        return true;
      }
      const formatted = recent
        .map((m) => `**${m.authorName}**:\n${m.body}`)
        .join("\n\n---\n\n");
      this.emitAgentText(session.id, formatted);
      return true;
    }

    return false;
  }

  formatStatus(session) {
    const ctx = session.context;
    if (ctx.connectError) {
      return `Could not reach Narayam at \`${this.client.apiUrl}\`: ${ctx.connectError}\n\nSet \`NARAYAM_API_URL\` (and \`NARAYAM_API_KEY\` if needed) in your Zed \`agent_servers\` config, then run \`/refresh\`.`;
    }
    const mode = session.modes.find((m) => m.id === session.currentModeId);
    const lines = [
      `**Narayam Server:** \`${this.client.apiUrl}\``,
      `**Repository:** \`${ctx.localRepo?.repoName || session.cwd}\`${ctx.localRepo?.branch ? ` (\`${ctx.localRepo.branch}\`)` : ""}`,
      `**Matched Project:** ${ctx.project ? `**${ctx.project.name}** (${ctx.matchReason})` : "_None matched — using company agents_"}`,
      `**Active Target:** ${mode ? `**${mode.name}**` : "None"}`,
      `**Agents Available:** ${(ctx.agents || []).map((a) => a.name).join(", ") || "None"}`,
    ];
    return lines.join("\n");
  }

  async handleSessionPrompt(params) {
    const session = this.sessions.get(params.sessionId);
    if (!session) throw new Error(`Unknown session: ${params.sessionId}`);

    const text = extractPromptText(params.prompt);
    if (!text) {
      return { stopReason: "end_turn" };
    }

    if (text.startsWith("/")) {
      const handled = await this.handleSlashCommand(session, text);
      if (handled) return { stopReason: "end_turn" };
    }

    if (session.context.connectError) {
      this.emitAgentText(session.id, this.formatStatus(session));
      return { stopReason: "end_turn" };
    }

    let targetModeId = session.currentModeId;
    let bodyToSend = text;

    const inlineMention = findInlineMentionedAgent(text, session.context.allCompanyAgents || session.context.agents);
    if (inlineMention) {
      targetModeId = `agent:${inlineMention.agent.id}`;
      bodyToSend = inlineMention.body;
    }

    if (targetModeId === "unassigned") {
      this.emitAgentText(
        session.id,
        "No Narayam agent is available for this repository yet. Run `/refresh` or check your Narayam project configuration.",
      );
      return { stopReason: "end_turn" };
    }

    const abortController = new AbortController();
    session.activeAbort = abortController;

    try {
      if (targetModeId === "project") {
        const result = await session.discussion.sendMessage("project", bodyToSend, {
          signal: abortController.signal,
        });
        this.emitAgentText(
          session.id,
          `Posted to **${session.context.project?.name || "Project"}** shared chat (message \`${result.message?.id || "sent"}\`).\n\nTip: Switch mode to a specific agent (or prefix with \`@AgentName\`) to get a direct streaming reply in Zed.`,
        );
        return { stopReason: "end_turn" };
      }

      const agentId = targetModeId.startsWith("agent:") ? targetModeId.slice("agent:".length) : targetModeId;
      const { reply } = await session.discussion.sendAndWaitForAgentReply(agentId, bodyToSend, {
        signal: abortController.signal,
        timeoutMs: this.replyTimeoutMs,
        pollIntervalMs: this.pollIntervalMs,
        onProgress: (status) => {
          this.emitThought(session.id, `${status}\n`);
        },
      });

      this.emitAgentText(session.id, reply.body || "_(Empty response from agent)_");
      return { stopReason: "end_turn" };
    } catch (err) {
      if (err?.name === "AbortError" || abortController.signal.aborted) {
        return { stopReason: "cancelled" };
      }
      this.emitAgentText(session.id, `**Narayam error:** ${err?.message || String(err)}`);
      return { stopReason: "end_turn" };
    } finally {
      if (session.activeAbort === abortController) {
        session.activeAbort = null;
      }
    }
  }
}
