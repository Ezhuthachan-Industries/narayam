import assert from "node:assert/strict";
import http from "node:http";
import { PassThrough } from "node:stream";
import test from "node:test";

import { NarayamClient } from "../../narayam-ide-core/src/index.mjs";
import { NarayamAcpServer } from "../src/acp-server.mjs";

function createTestRpcHarness(server) {
  const input = new PassThrough();
  const output = new PassThrough();
  const messages = [];
  const waiters = new Map();

  let buffer = "";
  output.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      messages.push(msg);
      if (msg.id !== undefined && waiters.has(msg.id)) {
        const resolve = waiters.get(msg.id);
        waiters.delete(msg.id);
        resolve(msg);
      }
    }
  });

  const acp = new NarayamAcpServer({
    input,
    output,
    replyTimeoutMs: 3000,
    pollIntervalMs: 25,
    clientFactory: () =>
      new NarayamClient({
        apiUrl: server.baseUrl,
        apiKey: "test-key",
        WebSocket: null,
      }),
  });
  acp.start();

  let nextId = 1;
  const request = (method, params = {}) =>
    new Promise((resolve) => {
      const id = nextId++;
      waiters.set(id, resolve);
      input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  return { acp, request, messages, close: () => acp.stop() };
}

test("NarayamAcpServer handles initialize, session/new, mode switch, slash commands, and streaming prompt", async () => {
  const comments = [];
  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
    const json = (status, data) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };

    if (req.method === "GET" && url.pathname === "/api/health") return json(200, { status: "ok" });
    if (req.method === "GET" && url.pathname === "/api/companies") {
      return json(200, [{ id: "c-1", name: "Ezhuthachan", issuePrefix: "NAR" }]);
    }
    if (req.method === "GET" && url.pathname === "/api/companies/c-1/projects") {
      return json(200, [
        {
          id: "p-1",
          companyId: "c-1",
          name: "Narayam",
          urlKey: "narayam",
          leadAgentId: "a-1",
          workspaces: [{ id: "w-1", cwd: process.cwd(), repoUrl: null }],
          codebase: { localFolder: process.cwd(), repoName: "narayam" },
        },
      ]);
    }
    if (req.method === "GET" && url.pathname === "/api/companies/c-1/agents") {
      return json(200, [
        { id: "a-1", name: "Surya", urlKey: "surya", role: "engineer", title: "Repo Lead", status: "idle" },
      ]);
    }
    if (req.method === "GET" && url.pathname === "/api/projects/p-1/chat-timeline") {
      return json(200, { lanes: [], entries: [], nextCursor: null });
    }
    if (req.method === "GET" && url.pathname === "/api/companies/c-1/issues") {
      return json(200, [{ id: "t-1", identifier: "NAR-7", title: "Wire Zed ACP", status: "in_progress", assigneeAgentId: "a-1" }]);
    }
    if (req.method === "GET" && url.pathname === "/api/projects/p-1/access-members") {
      return json(200, []);
    }
    if (req.method === "POST" && url.pathname === "/api/projects/p-1/chats/a-1") {
      return json(200, { id: "chat-1", title: "Chat with Surya" });
    }
    if (req.method === "GET" && url.pathname === "/api/issues/chat-1/comments") {
      return json(200, comments);
    }
    if (req.method === "POST" && url.pathname === "/api/issues/chat-1/comments") {
      const userMsg = {
        id: `u-${comments.length}`,
        issueId: "chat-1",
        authorType: "user",
        authorUserId: "user-1",
        body: body.body,
        createdAt: new Date().toISOString(),
      };
      comments.push(userMsg);
      setTimeout(() => {
        comments.push({
          id: `a-${comments.length}`,
          issueId: "chat-1",
          authorType: "agent",
          authorAgentId: "a-1",
          body: `Surya analyzed your repo question: "${body.body}"`,
          createdAt: new Date().toISOString(),
        });
      }, 30);
      return json(201, userMsg);
    }
    return json(404, { error: "not found" });
  });

  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address();
  const harness = createTestRpcHarness({ baseUrl: `http://127.0.0.1:${port}` });

  try {
    const initRes = await harness.request("initialize", { protocolVersion: 1 });
    assert.equal(initRes.result.protocolVersion, 1);
    assert.equal(initRes.result.agentInfo.name, "narayam-acp");

    const sessionRes = await harness.request("session/new", { cwd: process.cwd() });
    const sessionId = sessionRes.result.sessionId;
    assert.ok(sessionId.startsWith("narayam_"));
    assert.equal(sessionRes.result.modes.currentModeId, "agent:a-1");
    assert.equal(sessionRes.result.modes.availableModes.length, 2);

    const agentsCmd = await harness.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "/agents" }],
    });
    assert.equal(agentsCmd.result.stopReason, "end_turn");

    const promptRes = await harness.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "What changed in this branch?" }],
    });
    assert.equal(promptRes.result.stopReason, "end_turn");

    const chunks = harness.messages
      .filter((m) => m.method === "session/update" && m.params?.update?.sessionUpdate === "agent_message_chunk")
      .map((m) => m.params.update.content.text);
    assert.ok(chunks.some((t) => t.includes("Surya analyzed your repo question")));
  } finally {
    harness.close();
    await new Promise((resolve) => httpServer.close(resolve));
  }
});
