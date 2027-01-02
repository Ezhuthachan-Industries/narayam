import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildAuthHeaders,
  LOCAL_OPERATOR_HEADER,
  NarayamClient,
  normalizeGitRemoteUrl,
  rankRepoAgents,
  RepoDiscussionSession,
  resolveNarayamAuth,
  resolveRepoContext,
} from "../src/index.mjs";

test("normalizeGitRemoteUrl normalizes SSH, HTTPS, and trailing .git consistently", () => {
  assert.equal(
    normalizeGitRemoteUrl("git@github.com:Ezhuthachan-Industries/narayam.git"),
    "github.com/ezhuthachan-industries/narayam",
  );
  assert.equal(
    normalizeGitRemoteUrl("https://github.com/Ezhuthachan-Industries/narayam/"),
    "github.com/ezhuthachan-industries/narayam",
  );
  assert.equal(
    normalizeGitRemoteUrl("ssh://git@github.com/Ezhuthachan-Industries/narayam.git"),
    "github.com/ezhuthachan-industries/narayam",
  );
});

test("resolveNarayamAuth discovers local-operator.key and cli-auth.json", () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "narayam-auth-test-"));
  try {
    const keyDir = path.join(tmpHome, "instances", "default", "secrets");
    fs.mkdirSync(keyDir, { recursive: true });
    fs.writeFileSync(path.join(keyDir, "local-operator.key"), `${randomBytes(32).toString("base64url")}\n`);
    fs.writeFileSync(
      path.join(tmpHome, "cli-auth.json"),
      JSON.stringify({
        version: 1,
        credentials: {
          "http://127.0.0.1:3100": {
            apiBase: "http://127.0.0.1:3100",
            token: "board-secret-token",
            createdAt: "2027-01-01T00:00:00Z",
            updatedAt: "2027-01-01T00:00:00Z",
          },
        },
      }),
    );

    const auth = resolveNarayamAuth({
      apiUrl: "http://localhost:3100/",
      paperclipHome: tmpHome,
    });
    assert.equal(auth.apiUrl, "http://localhost:3100");
    assert.equal(auth.bearerToken, "board-secret-token");
    assert.ok(auth.localOperatorToken?.startsWith("v1."));

    const headers = buildAuthHeaders(auth);
    assert.equal(headers.authorization, "Bearer board-secret-token");
    assert.equal(headers[LOCAL_OPERATOR_HEADER], auth.localOperatorToken);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("rankRepoAgents prioritizes lead agent, active chat lane, and task assignees", () => {
  const ranked = rankRepoAgents({
    project: { id: "p1", leadAgentId: "a-lead" },
    companyAgents: [
      { id: "a-other", name: "Other", role: "engineer", status: "idle" },
      { id: "a-task", name: "Tasker", role: "engineer", status: "idle" },
      { id: "a-lane", name: "Chatter", role: "reviewer", status: "running" },
      { id: "a-lead", name: "Architect", role: "lead", status: "idle" },
    ],
    timelineLanes: [{ agentId: "a-lane", issueId: "i-lane", working: true }],
    projectIssues: [
      { id: "i-1", assigneeAgentId: "a-task", status: "in_progress" },
    ],
    accessMembers: [],
  });

  assert.equal(ranked.hasExplicitProjectAgents, true);
  assert.deepEqual(
    ranked.agents.map((a) => a.id),
    ["a-lead", "a-lane", "a-task"],
  );
  assert.equal(ranked.agents[0].reasons[0], "Project lead");
  assert.equal(ranked.agents[1].working, true);
});

test("resolveRepoContext and RepoDiscussionSession end-to-end against mock Narayam HTTP server", async () => {
  const comments = [
    {
      id: "c-0",
      issueId: "issue-chat-1",
      authorType: "agent",
      authorAgentId: "agent-1",
      body: "Ready to help with Narayam.",
      createdAt: "2027-01-01T10:00:00.000Z",
    },
  ];
  const projectMessages = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;

    const json = (status, data) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };

    if (req.method === "GET" && url.pathname === "/api/companies") {
      return json(200, [{ id: "comp-1", name: "Ezhuthachan Industries", issuePrefix: "NAR" }]);
    }
    if (req.method === "GET" && url.pathname === "/api/companies/comp-1/projects") {
      return json(200, [
        {
          id: "proj-1",
          companyId: "comp-1",
          name: "Narayam Core",
          urlKey: "narayam",
          leadAgentId: "agent-1",
          workspaces: [
            {
              id: "ws-1",
              cwd: "/tmp/nonexistent-repo",
              repoUrl: "https://github.com/Ezhuthachan-Industries/narayam.git",
            },
          ],
          codebase: { repoUrl: "https://github.com/Ezhuthachan-Industries/narayam.git", repoName: "narayam" },
        },
      ]);
    }
    if (req.method === "GET" && url.pathname === "/api/companies/comp-1/agents") {
      return json(200, [
        { id: "agent-1", name: "Veda", urlKey: "veda", role: "engineer", title: "Lead Engineer", status: "idle" },
        { id: "agent-2", name: "Kavi", urlKey: "kavi", role: "reviewer", title: "Code Reviewer", status: "idle" },
      ]);
    }
    if (req.method === "GET" && url.pathname === "/api/projects/proj-1/chat-timeline") {
      return json(200, {
        lanes: [{ agentId: "agent-2", issueId: "issue-chat-2", working: false }],
        entries: projectMessages,
        nextCursor: null,
      });
    }
    if (req.method === "GET" && url.pathname === "/api/companies/comp-1/issues") {
      return json(200, [
        { id: "task-1", identifier: "NAR-42", title: "Add IDE side panel", status: "in_progress", assigneeAgentId: "agent-1" },
      ]);
    }
    if (req.method === "GET" && url.pathname === "/api/projects/proj-1/access-members") {
      return json(200, []);
    }
    if (req.method === "POST" && url.pathname === "/api/projects/proj-1/chats/agent-1") {
      return json(200, { id: "issue-chat-1", identifier: "NAR-100", title: "Chat with Veda" });
    }
    if (req.method === "GET" && url.pathname === "/api/issues/issue-chat-1/comments") {
      return json(200, comments);
    }
    if (req.method === "POST" && url.pathname === "/api/issues/issue-chat-1/comments") {
      const userComment = {
        id: `c-user-${comments.length}`,
        issueId: "issue-chat-1",
        authorType: "user",
        authorUserId: "u-1",
        body: body.body,
        createdAt: new Date().toISOString(),
      };
      comments.push(userComment);
      setTimeout(() => {
        comments.push({
          id: `c-agent-${comments.length}`,
          issueId: "issue-chat-1",
          authorType: "agent",
          authorAgentId: "agent-1",
          body: `Echo from Veda: ${body.body}`,
          createdAt: new Date().toISOString(),
        });
      }, 40);
      return json(201, userComment);
    }
    if (req.method === "POST" && url.pathname === "/api/projects/proj-1/chat-messages") {
      const msg = {
        id: "pm-1",
        kind: "message",
        author: { type: "user", id: "u-1", name: "You" },
        recipient: { type: "people", id: null, name: null },
        body: body.body,
        createdAt: new Date().toISOString(),
      };
      projectMessages.push(msg);
      return json(201, msg);
    }

    return json(404, { error: `Unhandled route ${req.method} ${url.pathname}` });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();

  try {
    const client = new NarayamClient({
      apiUrl: `http://127.0.0.1:${addr.port}`,
      apiKey: "test-token",
      WebSocket: null,
    });

    const ctx = await resolveRepoContext(client, "/workspace/narayam", {
      localRepo: {
        workspacePath: "/workspace/narayam",
        repoRoot: "/workspace/narayam",
        repoName: "narayam",
        remoteUrl: "git@github.com:Ezhuthachan-Industries/narayam.git",
        normalizedRemote: "github.com/ezhuthachan-industries/narayam",
        branch: "custom-slim",
      },
    });

    assert.equal(ctx.project?.id, "proj-1");
    assert.match(ctx.matchReason, /Git remote match/);
    assert.deepEqual(ctx.agents.map((a) => a.name), ["Veda", "Kavi"]);
    assert.equal(ctx.tasks.length, 1);

    const session = new RepoDiscussionSession(client, ctx);
    const history = await session.loadHistory("agent:agent-1");
    assert.equal(history.messages.length, 1);
    assert.equal(history.messages[0].authorName, "Veda");

    const { reply } = await session.sendAndWaitForAgentReply("agent-1", "How is the build?", {
      pollIntervalMs: 25,
      timeoutMs: 2000,
    });
    assert.equal(reply.authorName, "Veda");
    assert.equal(reply.body, "Echo from Veda: How is the build?");

    const projSent = await session.sendMessage("project", "Hello team!");
    assert.equal(projSent.mode, "project");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
