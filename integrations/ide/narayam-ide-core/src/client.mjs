import { randomUUID } from "node:crypto";
import { buildAuthHeaders, LOCAL_OPERATOR_SOCKET_PARAM, resolveNarayamAuth } from "./auth.mjs";

export class NarayamApiError extends Error {
  constructor({ status, method, path, body, message }) {
    super(message);
    this.name = "NarayamApiError";
    this.status = status;
    this.method = method;
    this.path = path;
    this.body = body;
  }
}

function extractErrorMessage(method, reqPath, status, body) {
  if (body && typeof body === "object") {
    if (typeof body.error === "string" && body.error.trim()) {
      return `${method} ${reqPath} (${status}): ${body.error}`;
    }
    if (typeof body.message === "string" && body.message.trim()) {
      return `${method} ${reqPath} (${status}): ${body.message}`;
    }
  }
  return `${method} ${reqPath} failed with HTTP ${status}`;
}

async function parseResponseBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export class NarayamClient {
  constructor(options = {}) {
    this.auth = resolveNarayamAuth(options);
    this.fetchImpl = options.fetch || globalThis.fetch;
    this.WebSocketImpl = options.WebSocket || globalThis.WebSocket;
    if (typeof this.fetchImpl !== "function") {
      throw new Error("NarayamClient requires Node.js >= 20 (global fetch) or an explicit fetch option.");
    }
  }

  get apiUrl() {
    return this.auth.apiUrl;
  }

  get defaultCompanyId() {
    return this.auth.companyId;
  }

  async request(method, apiPath, options = {}) {
    const normalizedPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
    const url = `${this.auth.apiUrl}/api${normalizedPath}`;
    const hasBody = options.body !== undefined;
    const headers = buildAuthHeaders(
      this.auth,
      hasBody ? { "content-type": "application/json", ...(options.headers || {}) } : options.headers,
    );

    const response = await this.fetchImpl(url, {
      method,
      headers,
      body: hasBody ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });

    const parsed = await parseResponseBody(response);
    if (!response.ok) {
      throw new NarayamApiError({
        status: response.status,
        method,
        path: normalizedPath,
        body: parsed,
        message: extractErrorMessage(method, normalizedPath, response.status, parsed),
      });
    }
    return parsed;
  }

  async health(signal) {
    return this.request("GET", "/health", { signal });
  }

  async listCompanies(signal) {
    const data = await this.request("GET", "/companies", { signal });
    return Array.isArray(data) ? data : Array.isArray(data?.companies) ? data.companies : [];
  }

  async listProjects(companyId, signal) {
    const data = await this.request("GET", `/companies/${encodeURIComponent(companyId)}/projects`, { signal });
    return Array.isArray(data) ? data : Array.isArray(data?.projects) ? data.projects : [];
  }

  async getProject(projectId, signal) {
    return this.request("GET", `/projects/${encodeURIComponent(projectId)}`, { signal });
  }

  async listProjectWorkspaces(projectId, signal) {
    const data = await this.request("GET", `/projects/${encodeURIComponent(projectId)}/workspaces`, { signal });
    return Array.isArray(data) ? data : [];
  }

  async listProjectAccessMembers(projectId, signal) {
    try {
      const data = await this.request("GET", `/projects/${encodeURIComponent(projectId)}/access-members`, { signal });
      return Array.isArray(data) ? data : [];
    } catch (err) {
      if (err instanceof NarayamApiError && (err.status === 403 || err.status === 404)) return [];
      throw err;
    }
  }

  async listAgents(companyId, signal) {
    const data = await this.request("GET", `/companies/${encodeURIComponent(companyId)}/agents`, { signal });
    return Array.isArray(data) ? data : Array.isArray(data?.agents) ? data.agents : [];
  }

  async listProjectIssues(companyId, projectId, signal) {
    const qs = new URLSearchParams({ projectId });
    try {
      const data = await this.request(
        "GET",
        `/companies/${encodeURIComponent(companyId)}/issues?${qs.toString()}`,
        { signal },
      );
      if (Array.isArray(data)) return data;
      if (Array.isArray(data?.issues)) return data.issues;
      if (Array.isArray(data?.items)) return data.items;
      return [];
    } catch {
      return [];
    }
  }

  async listProjectChatTasks(projectId, companyId, signal) {
    const qs = new URLSearchParams();
    if (companyId) qs.set("companyId", companyId);
    qs.set("limit", "50");
    try {
      const data = await this.request(
        "GET",
        `/projects/${encodeURIComponent(projectId)}/chat-tasks?${qs.toString()}`,
        { signal },
      );
      return Array.isArray(data?.items) ? data.items : [];
    } catch {
      return [];
    }
  }

  async getProjectChatTimeline(projectId, { cursor, limit = 60, signal } = {}) {
    const qs = new URLSearchParams();
    if (cursor) qs.set("cursor", cursor);
    if (limit) qs.set("limit", String(limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request("GET", `/projects/${encodeURIComponent(projectId)}/chat-timeline${suffix}`, { signal });
  }

  async postProjectChatMessage(projectId, body, { clientRequestId, signal } = {}) {
    return this.request("POST", `/projects/${encodeURIComponent(projectId)}/chat-messages`, {
      body: {
        body: String(body).trim(),
        clientRequestId: clientRequestId || randomUUID(),
      },
      signal,
    });
  }

  async getProjectAgentChat(projectId, agentRef, signal) {
    return this.request(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/chats/${encodeURIComponent(agentRef)}`,
      { signal },
    );
  }

  async ensureProjectAgentChat(projectId, agentRef, signal) {
    return this.request(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/chats/${encodeURIComponent(agentRef)}`,
      { body: {}, signal },
    );
  }

  async ensureCompanyAgentChat(companyId, agentRef, signal) {
    return this.request(
      "POST",
      `/companies/${encodeURIComponent(companyId)}/chats/${encodeURIComponent(agentRef)}`,
      { body: {}, signal },
    );
  }

  async listIssueComments(issueId, signal) {
    const data = await this.request("GET", `/issues/${encodeURIComponent(issueId)}/comments`, { signal });
    return Array.isArray(data) ? data : Array.isArray(data?.comments) ? data.comments : [];
  }

  async postIssueComment(issueId, body, options = {}) {
    const payload = {
      body: String(body).trim(),
      clientRequestId: options.clientRequestId || randomUUID(),
    };
    if (options.reopen !== undefined) payload.reopen = Boolean(options.reopen);
    if (options.interrupt !== undefined) payload.interrupt = Boolean(options.interrupt);
    if (options.replyToCommentId) payload.replyToCommentId = options.replyToCommentId;
    return this.request("POST", `/issues/${encodeURIComponent(issueId)}/comments`, {
      body: payload,
      signal: options.signal,
    });
  }

  buildLiveEventsWsUrl(companyId) {
    const httpUrl = new URL(`${this.auth.apiUrl}/api/companies/${encodeURIComponent(companyId)}/events/ws`);
    httpUrl.protocol = httpUrl.protocol === "https:" ? "wss:" : "ws:";
    if (this.auth.localOperatorToken) {
      httpUrl.searchParams.set(LOCAL_OPERATOR_SOCKET_PARAM, this.auth.localOperatorToken);
    }
    return httpUrl.toString();
  }

  /**
   * Connects to Narayam's company live-events WebSocket with automatic reconnect.
   * Returns a `{ close() }` handle.
   */
  subscribeCompanyEvents(companyId, handlers = {}) {
    const WebSocketCtor = this.WebSocketImpl;
    if (typeof WebSocketCtor !== "function") {
      handlers.onError?.(new Error("WebSocket is not available in this Node runtime."));
      return { close() {} };
    }

    let closed = false;
    let socket = null;
    let reconnectTimer = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      const wsUrl = this.buildLiveEventsWsUrl(companyId);
      const wsHeaders = buildAuthHeaders(this.auth);
      try {
        // Node's built-in undici WebSocket accepts `{ headers }` as second arg or ignores unsupported options.
        socket = new WebSocketCtor(wsUrl, { headers: wsHeaders });
      } catch {
        try {
          socket = new WebSocketCtor(wsUrl);
        } catch (err) {
          handlers.onError?.(err);
          scheduleReconnect();
          return;
        }
      }

      socket.addEventListener("open", () => {
        attempt = 0;
        handlers.onOpen?.();
      });

      socket.addEventListener("message", (event) => {
        try {
          const raw = typeof event.data === "string" ? event.data : String(event.data);
          const parsed = JSON.parse(raw);
          handlers.onEvent?.(parsed);
        } catch {
          // Ignore non-JSON frames
        }
      });

      socket.addEventListener("error", (err) => {
        handlers.onError?.(err);
      });

      socket.addEventListener("close", (event) => {
        handlers.onClose?.(event);
        if (!closed) scheduleReconnect();
      });
    };

    const scheduleReconnect = () => {
      if (closed) return;
      attempt += 1;
      const delayMs = Math.min(1000 * 2 ** Math.min(attempt - 1, 4), 15_000);
      reconnectTimer = setTimeout(connect, delayMs);
      reconnectTimer.unref?.();
    };

    connect();

    return {
      close() {
        closed = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (socket) {
          try {
            socket.close();
          } catch {
            // ignore
          }
          socket = null;
        }
      },
    };
  }
}
