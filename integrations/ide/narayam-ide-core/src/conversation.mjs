import { randomUUID } from "node:crypto";

function isAgentComment(comment) {
  return Boolean(comment && (comment.authorType === "agent" || comment.authorAgentId));
}

function commentTimestamp(comment) {
  const raw = comment?.createdAt || comment?.updatedAt;
  const parsed = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Formats normalized chat messages for IDE rendering (VS Code Webview or Zed ACP).
 */
export function normalizeIssueComment(comment, agentMap) {
  const agentId = comment.authorAgentId || comment.derivedAuthorAgentId || null;
  const agent = agentId ? agentMap.get(agentId) : null;
  const fromAgent = isAgentComment(comment);
  return {
    id: comment.id,
    issueId: comment.issueId,
    from: fromAgent ? "agent" : "user",
    authorId: fromAgent ? agentId : comment.authorUserId || null,
    authorName: fromAgent ? agent?.name || "Agent" : "You",
    body: comment.body || "",
    createdAt: comment.createdAt || new Date().toISOString(),
    origin: comment.origin || "comment",
  };
}

export function normalizeProjectTimelineEntry(entry) {
  return {
    id: entry.id,
    laneId: entry.laneId || null,
    from: entry.author?.type === "agent" ? "agent" : "user",
    authorId: entry.author?.id || null,
    authorName: entry.author?.name || (entry.author?.type === "agent" ? "Agent" : "You"),
    recipientName: entry.recipient?.name || null,
    body: entry.body || "",
    createdAt: entry.createdAt || new Date().toISOString(),
    kind: entry.kind || "message",
  };
}

/**
 * High-level conversation controller over a Narayam project + repo agents.
 * Supports:
 * - Target `"project"` (shared project chat timeline)
 * - Target `"agent:<agentId>"` (1:1 project-scoped conversation with a specific agent;
 *   falls back to company-scoped agent chat when no project is matched)
 */
export class RepoDiscussionSession {
  constructor(client, context) {
    this.client = client;
    this.context = context;
    this.agentIssueCache = new Map();
  }

  getAgentMap() {
    const map = new Map();
    for (const agent of this.context.allCompanyAgents || this.context.agents || []) {
      map.set(agent.id, agent);
    }
    return map;
  }

  async ensureAgentConversationIssue(agentId, signal) {
    if (this.agentIssueCache.has(agentId)) {
      return this.agentIssueCache.get(agentId);
    }
    let issue;
    if (this.context.project) {
      issue = await this.client.ensureProjectAgentChat(this.context.project.id, agentId, signal);
    } else if (this.context.company) {
      issue = await this.client.ensureCompanyAgentChat(this.context.company.id, agentId, signal);
    } else {
      throw new Error("No Narayam company or project connected.");
    }
    if (!issue?.id) {
      throw new Error("Narayam did not return a conversation thread ID for this agent.");
    }
    this.agentIssueCache.set(agentId, issue);
    return issue;
  }

  async loadHistory(target, { limit = 60, signal } = {}) {
    if (target === "project") {
      if (!this.context.project) return { messages: [], lanes: [], issueId: null };
      const timeline = await this.client.getProjectChatTimeline(this.context.project.id, { limit, signal });
      return {
        messages: (timeline.entries || []).map(normalizeProjectTimelineEntry),
        lanes: timeline.lanes || [],
        issueId: null,
      };
    }

    const agentId = target.startsWith("agent:") ? target.slice("agent:".length) : target;
    const issue = await this.ensureAgentConversationIssue(agentId, signal);
    const comments = await this.client.listIssueComments(issue.id, signal);
    const agentMap = this.getAgentMap();
    const visible = comments
      .filter((c) => !c.deletedAt && typeof c.body === "string" && c.body.trim().length > 0)
      .sort((a, b) => commentTimestamp(a) - commentTimestamp(b));

    return {
      messages: visible.map((c) => normalizeIssueComment(c, agentMap)),
      lanes: this.context.lanes || [],
      issueId: issue.id,
    };
  }

  async sendMessage(target, body, options = {}) {
    const trimmed = String(body || "").trim();
    if (!trimmed) throw new Error("Message body cannot be empty.");
    const clientRequestId = options.clientRequestId || randomUUID();

    if (target === "project") {
      if (!this.context.project) {
        throw new Error("Cannot post to project chat because no Narayam project matched this repository.");
      }
      const message = await this.client.postProjectChatMessage(this.context.project.id, trimmed, {
        clientRequestId,
        signal: options.signal,
      });
      return { mode: "project", issueId: null, message };
    }

    const agentId = target.startsWith("agent:") ? target.slice("agent:".length) : target;
    const issue = await this.ensureAgentConversationIssue(agentId, options.signal);
    const comment = await this.client.postIssueComment(issue.id, trimmed, {
      clientRequestId,
      reopen: true,
      interrupt: options.interrupt,
      signal: options.signal,
    });
    return { mode: "agent", agentId, issueId: issue.id, comment };
  }

  /**
   * Sends a message to an agent and waits for the agent's reply comment on the issue thread.
   * Uses live WebSocket events when available + lightweight polling fallback so ACP/Zed
   * can stream progress updates and complete cleanly.
   */
  async sendAndWaitForAgentReply(agentId, body, options = {}) {
    const {
      signal,
      timeoutMs = 5 * 60 * 1000,
      pollIntervalMs = 1500,
      onProgress,
    } = options;

    const issue = await this.ensureAgentConversationIssue(agentId, signal);
    const priorComments = await this.client.listIssueComments(issue.id, signal);
    const seenIds = new Set(priorComments.map((c) => c.id));

    const sent = await this.client.postIssueComment(issue.id, body, {
      reopen: true,
      signal,
    });
    if (sent?.id) seenIds.add(sent.id);
    const sentAt = commentTimestamp(sent) || Date.now();

    const agentMap = this.getAgentMap();
    const targetAgent = agentMap.get(agentId);
    onProgress?.(`Sent to ${targetAgent?.name || "agent"} in Narayam…`);

    return new Promise((resolve, reject) => {
      let settled = false;
      let pollTimer = null;
      let timeoutTimer = null;
      let wsSub = null;
      let checking = false;
      let sawFastReceipt = false;

      const cleanup = () => {
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (wsSub) wsSub.close();
        if (signal) signal.removeEventListener("abort", onAbort);
      };

      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      };

      const onAbort = () => {
        finish(reject, Object.assign(new Error("Cancelled"), { name: "AbortError" }));
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });

      const checkComments = async () => {
        if (settled || checking) return;
        checking = true;
        try {
          const comments = await this.client.listIssueComments(issue.id, signal);
          const freshAgentReplies = comments
            .filter((c) => !seenIds.has(c.id) && !c.deletedAt && isAgentComment(c) && commentTimestamp(c) >= sentAt - 5000)
            .sort((a, b) => commentTimestamp(a) - commentTimestamp(b));

          for (const reply of freshAgentReplies) {
            // Fast-response receipts are interim acknowledgements; surface as progress and keep waiting for full reply
            if (reply.origin === "fast_response") {
              seenIds.add(reply.id);
              if (!sawFastReceipt) {
                sawFastReceipt = true;
                onProgress?.(reply.body || "Agent acknowledged request…");
              }
              continue;
            }
            finish(resolve, {
              issueId: issue.id,
              reply: normalizeIssueComment(reply, agentMap),
            });
            return;
          }
        } catch (err) {
          if (err?.name === "AbortError") {
            finish(reject, err);
          }
        } finally {
          checking = false;
        }
      };

      if (this.context.company?.id) {
        wsSub = this.client.subscribeCompanyEvents(this.context.company.id, {
          onEvent(evt) {
            const type = evt?.type;
            const payload = evt?.payload || {};
            if (type === "activity.logged") {
              const entityId = payload.entityId || payload.details?.issueId;
              if (entityId === issue.id || payload.action === "issue.comment_added") {
                void checkComments();
              }
            } else if (type === "heartbeat.run.status" || type === "heartbeat.run.progress") {
              if (payload.agentId === agentId || payload.issueId === issue.id) {
                const statusText = payload.status || payload.summary || payload.stage;
                if (statusText) onProgress?.(`Agent status: ${statusText}`);
                if (payload.status === "succeeded" || payload.status === "failed") {
                  void checkComments();
                }
              }
            }
          },
        });
      }

      pollTimer = setInterval(() => {
        void checkComments();
      }, pollIntervalMs);
      pollTimer.unref?.();

      timeoutTimer = setTimeout(() => {
        finish(
          reject,
          new Error(
            `Timed out waiting for ${targetAgent?.name || "agent"} to reply in Narayam (issue ${issue.identifier || issue.id}). The message was still delivered and can be viewed in Narayam.`,
          ),
        );
      }, timeoutMs);
      timeoutTimer.unref?.();

      void checkComments();
    });
  }
}
