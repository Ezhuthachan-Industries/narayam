const crypto = require("node:crypto");

function getWebviewHtml(webview) {
  const nonce = crypto.randomBytes(16).toString("base64");
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
  ].join("; ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Narayam Repo Agents</title>
  <style nonce="${nonce}">
    :root {
      --radius: 6px;
      --border: var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      --muted: var(--vscode-descriptionForeground, #888);
      --card-bg: var(--vscode-editorWidget-background, rgba(128, 128, 128, 0.08));
      --user-bg: var(--vscode-textBlockQuote-background, rgba(0, 122, 204, 0.14));
      --agent-bg: var(--vscode-editor-background);
    }
    * { box-sizing: border-box; }
    .hidden { display: none !important; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      width: 100%;
      overflow: hidden;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background);
    }
    .app {
      display: flex;
      flex-direction: column;
      height: 100vh;
    }
    .header {
      padding: 10px 10px 8px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .project-title {
      font-weight: 600;
      font-size: 13px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
      background: #888;
    }
    .status-dot.connected { background: var(--vscode-testing-iconPassed, #3fb950); }
    .status-dot.connecting { background: var(--vscode-editorWarning-foreground, #d29922); }
    .status-dot.error { background: var(--vscode-errorForeground, #f85149); }
    .meta-row {
      font-size: 11px;
      color: var(--muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pill-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
      max-height: 92px;
      overflow-y: auto;
    }
    .agent-select {
      width: 100%;
      padding: 5px 8px;
      border-radius: 4px;
      border: 1px solid var(--vscode-dropdown-border, var(--border));
      background: var(--vscode-dropdown-background, var(--vscode-input-background));
      color: var(--vscode-dropdown-foreground, var(--vscode-foreground));
      font-family: var(--vscode-font-family);
      font-size: 12px;
      outline: none;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--vscode-foreground);
      padding: 3px 8px;
      border-radius: 999px;
      font-size: 11.5px;
      cursor: pointer;
      transition: background 0.12s ease;
    }
    .pill:hover {
      background: var(--vscode-list-hoverBackground);
    }
    .pill.active {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border-color: transparent;
    }
    .pill .agent-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--vscode-testing-iconPassed, #3fb950);
    }
    .pill .agent-dot.working {
      background: var(--vscode-editorWarning-foreground, #d29922);
    }
    .pill .agent-dot.idle {
      background: var(--muted);
    }
    .tasks-bar {
      border-bottom: 1px solid var(--border);
      font-size: 11.5px;
    }
    .tasks-toggle {
      width: 100%;
      text-align: left;
      background: transparent;
      border: none;
      color: var(--muted);
      padding: 6px 10px;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11.5px;
    }
    .tasks-toggle:hover { color: var(--vscode-foreground); }
    .tasks-list {
      padding: 0 10px 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      max-height: 110px;
      overflow-y: auto;
    }
    .task-item {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      padding: 3px 6px;
      border-radius: 4px;
      background: var(--card-bg);
    }
    .task-id {
      color: var(--vscode-textLink-foreground);
      font-family: var(--vscode-editor-font-family);
      flex-shrink: 0;
    }
    .task-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .messages {
      flex: 1;
      overflow-y: auto;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .empty-state {
      margin: auto;
      text-align: center;
      color: var(--muted);
      padding: 20px 12px;
      font-size: 12px;
      line-height: 1.5;
    }
    .error-banner {
      margin: 8px 10px 0;
      padding: 8px 10px;
      border-radius: var(--radius);
      background: var(--vscode-inputValidation-errorBackground, rgba(248, 81, 73, 0.14));
      border: 1px solid var(--vscode-inputValidation-errorBorder, rgba(248, 81, 73, 0.45));
      font-size: 11.5px;
      line-height: 1.4;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .msg {
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 8px 10px;
      background: var(--agent-bg);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .msg.user {
      background: var(--user-bg);
      border-color: transparent;
    }
    .msg-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      color: var(--muted);
    }
    .msg-author {
      font-weight: 600;
      color: var(--vscode-foreground);
    }
    .msg-body {
      font-size: 12.5px;
      line-height: 1.48;
      word-break: break-word;
    }
    .msg-body p { margin: 0 0 6px; }
    .msg-body p:last-child { margin-bottom: 0; }
    .msg-body pre {
      margin: 6px 0;
      padding: 8px;
      border-radius: 4px;
      overflow-x: auto;
      background: var(--vscode-textCodeBlock-background, rgba(0, 0, 0, 0.2));
      font-family: var(--vscode-editor-font-family);
      font-size: 11.5px;
    }
    .msg-body code {
      font-family: var(--vscode-editor-font-family);
      background: var(--vscode-textCodeBlock-background, rgba(128, 128, 128, 0.16));
      padding: 1px 4px;
      border-radius: 3px;
      font-size: 11.5px;
    }
    .msg-body pre code { background: transparent; padding: 0; }
    .msg-body a.file-ref {
      color: var(--vscode-textLink-foreground);
      text-decoration: underline;
      cursor: pointer;
    }
    .working-bar {
      padding: 4px 10px;
      font-size: 11px;
      color: var(--vscode-editorWarning-foreground, #d29922);
      display: none;
    }
    .working-bar.visible { display: block; }
    .composer {
      border-top: 1px solid var(--border);
      padding: 8px 10px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      background: var(--vscode-sideBar-background);
    }
    .attachments {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 4px;
      background: var(--card-bg);
      border: 1px solid var(--border);
    }
    .chip button {
      background: transparent;
      border: none;
      color: var(--muted);
      cursor: pointer;
      padding: 0 2px;
      font-size: 12px;
    }
    .composer textarea {
      width: 100%;
      min-height: 54px;
      max-height: 160px;
      resize: vertical;
      border: 1px solid var(--vscode-input-border, var(--border));
      border-radius: var(--radius);
      padding: 7px 8px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font-family: var(--vscode-font-family);
      font-size: 12.5px;
      outline: none;
    }
    .composer textarea:focus {
      border-color: var(--vscode-focusBorder);
    }
    .composer-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .action-group {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    button.btn {
      border: none;
      border-radius: 4px;
      padding: 5px 10px;
      font-size: 11.5px;
      cursor: pointer;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    button.btn:hover { background: var(--vscode-button-hoverBackground); }
    button.btn:disabled { opacity: 0.5; cursor: default; }
    button.btn-secondary {
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 4px 8px;
      font-size: 11px;
      cursor: pointer;
      background: transparent;
      color: var(--vscode-foreground);
    }
    button.btn-secondary:hover { background: var(--vscode-list-hoverBackground); }
  </style>
</head>
<body>
  <div class="app">
    <div class="header">
      <div class="header-top">
        <div class="project-title">
          <span id="connDot" class="status-dot connecting" title="Connecting"></span>
          <span id="projectName">Connecting to Narayam…</span>
        </div>
        <div class="action-group">
          <button id="switchProjectBtn" class="btn-secondary" title="Select Narayam Project">Project</button>
          <button id="refreshBtn" class="btn-secondary" title="Refresh">↻</button>
        </div>
      </div>
      <div class="meta-row">
        <span id="repoMeta">Detecting repository…</span>
        <span id="branchMeta"></span>
      </div>
    </div>

    <div id="errorBanner" class="error-banner hidden">
      <div id="errorText"></div>
      <div>
        <button id="configBtn" class="btn-secondary">Configure Connection</button>
        <button id="retryBtn" class="btn-secondary">Retry</button>
      </div>
    </div>

    <div id="pillBar" class="pill-bar"></div>

    <div id="tasksBar" class="tasks-bar hidden">
      <button id="tasksToggle" class="tasks-toggle">
        <span id="tasksLabel">Active Repo Tasks (0)</span>
        <span id="tasksCaret">▸</span>
      </button>
      <div id="tasksList" class="tasks-list hidden"></div>
    </div>

    <div id="messages" class="messages">
      <div class="empty-state">Looking up which Narayam agents handle this repository…</div>
    </div>

    <div id="workingBar" class="working-bar">Agent is working…</div>

    <div class="composer">
      <div id="attachments" class="attachments"></div>
      <textarea id="input" placeholder="Discuss this repo with the assigned agent… (Enter to send, Shift+Enter for newline)"></textarea>
      <div class="composer-actions">
        <div class="action-group">
          <button id="attachFileBtn" class="btn-secondary" title="Attach current file">+ File</button>
          <button id="attachSelBtn" class="btn-secondary" title="Attach selected lines">+ Selection</button>
        </div>
        <button id="sendBtn" class="btn">Send</button>
      </div>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const state = {
      connectionStatus: "connecting",
      error: null,
      context: null,
      activeTarget: null,
      messages: [],
      sending: false,
      workingText: "",
      tasksExpanded: false,
      attachments: [],
    };

    const $ = (id) => document.getElementById(id);

    function escapeHtml(text) {
      return String(text || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function renderMarkdown(raw) {
      const text = String(raw || "");
      const fenceRe = /(\\x60\\x60\\x60[\\s\\S]*?\\x60\\x60\\x60)/g;
      const inlineCodeRe = /\\x60([^\\x60]+)\\x60/g;
      const fence = "\\x60\\x60\\x60";
      const blocks = text.split(fenceRe);
      return blocks.map((block) => {
        if (block.startsWith(fence) && block.endsWith(fence)) {
          const inner = block.slice(3, -3).replace(/^[^\\n]*\\n/, "");
          return "<pre><code>" + escapeHtml(inner) + "</code></pre>";
        }
        let html = escapeHtml(block);
        html = html.replace(inlineCodeRe, "<code>$1</code>");
        html = html.replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
        html = html.replace(/(?:^|\\s)((?:[\\w.-]+\\/)+[\\w.-]+\\.[a-zA-Z0-9]+(?::\\d+)?)/g, (m, ref) => {
          const prefix = m.startsWith(" ") ? " " : "";
          return prefix + '<a class="file-ref" data-file-ref="' + escapeHtml(ref) + '">' + escapeHtml(ref) + "</a>";
        });
        const paragraphs = html.split(/\\n\\n+/).map((p) => "<p>" + p.replace(/\\n/g, "<br/>") + "</p>");
        return paragraphs.join("");
      }).join("");
    }

    function formatTime(iso) {
      if (!iso) return "";
      try {
        const d = new Date(iso);
        return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      } catch {
        return "";
      }
    }

    function render() {
      const dot = $("connDot");
      dot.className = "status-dot " + state.connectionStatus;
      dot.title = state.connectionStatus;

      const ctx = state.context;
      if (ctx) {
        $("projectName").textContent = ctx.project
          ? ctx.project.name
          : (ctx.company ? ctx.company.name + " (No matched project)" : "No Narayam Project");
        $("repoMeta").textContent = ctx.matchReason || (ctx.localRepo ? ctx.localRepo.repoName : "No workspace");
        $("branchMeta").textContent = ctx.localRepo?.branch ? "⎇ " + ctx.localRepo.branch : "";
      }

      const errBanner = $("errorBanner");
      if (state.error) {
        errBanner.classList.remove("hidden");
        $("errorText").textContent = state.error;
      } else {
        errBanner.classList.add("hidden");
      }

      const pillBar = $("pillBar");
      pillBar.innerHTML = "";
      let activeAgentName = null;
      if (ctx) {
        const agents = ctx.agents || [];
        const activeAgent = state.activeTarget?.startsWith("agent:")
          ? agents.find((a) => "agent:" + a.id === state.activeTarget)
          : null;
        activeAgentName = activeAgent ? activeAgent.name : null;

        if (agents.length > 5) {
          const select = document.createElement("select");
          select.className = "agent-select";
          for (const agent of agents) {
            const targetId = "agent:" + agent.id;
            const opt = document.createElement("option");
            opt.value = targetId;
            const badge = agent.working ? "● " : "";
            opt.textContent = badge + agent.name + " (" + (agent.title || agent.role || "agent") + ")";
            if (state.activeTarget === targetId) opt.selected = true;
            select.appendChild(opt);
          }
          if (ctx.project) {
            const opt = document.createElement("option");
            opt.value = "project";
            opt.textContent = "Project Notes (People only — no agent reply)";
            if (state.activeTarget === "project") opt.selected = true;
            select.appendChild(opt);
          }
          select.onchange = () => vscode.postMessage({ type: "selectTarget", target: select.value });
          pillBar.appendChild(select);
        } else {
          for (const agent of agents) {
            const targetId = "agent:" + agent.id;
            const btn = document.createElement("button");
            btn.className = "pill" + (state.activeTarget === targetId ? " active" : "");
            btn.title = [agent.title || agent.role, ...(agent.reasons || [])].filter(Boolean).join(" • ");
            const dotClass = agent.working ? "working" : (agent.status === "running" || agent.status === "idle" ? "" : "idle");
            btn.innerHTML = '<span class="agent-dot ' + dotClass + '"></span>' + escapeHtml(agent.name);
            btn.onclick = () => vscode.postMessage({ type: "selectTarget", target: targetId });
            pillBar.appendChild(btn);
          }
          if (ctx.project) {
            const projBtn = document.createElement("button");
            projBtn.className = "pill" + (state.activeTarget === "project" ? " active" : "");
            projBtn.textContent = "Project Notes";
            projBtn.title = "Shared project notes (people only — does not wake agents)";
            projBtn.onclick = () => vscode.postMessage({ type: "selectTarget", target: "project" });
            pillBar.appendChild(projBtn);
          }
        }
      }

      const inputEl = $("input");
      if (state.activeTarget === "project") {
        inputEl.placeholder = "People-only project notes (does NOT wake agents). Pick an agent above to get a reply.";
        $("sendBtn").textContent = "Post Note";
      } else if (activeAgentName) {
        const projSuffix = ctx?.project ? " in " + ctx.project.name : "";
        inputEl.placeholder = "Message " + activeAgentName + projSuffix + "… (Enter to send, Shift+Enter for newline)";
        $("sendBtn").textContent = "Send to " + activeAgentName;
      } else {
        inputEl.placeholder = "Select an agent above to discuss this repo…";
        $("sendBtn").textContent = "Send";
      }

      const tasks = ctx?.tasks || [];
      const tasksBar = $("tasksBar");
      if (tasks.length > 0) {
        tasksBar.classList.remove("hidden");
        $("tasksLabel").textContent = "Active Repo Tasks (" + tasks.length + ")";
        $("tasksCaret").textContent = state.tasksExpanded ? "▾" : "▸";
        const tasksList = $("tasksList");
        tasksList.classList.toggle("hidden", !state.tasksExpanded);
        tasksList.innerHTML = tasks.map((t) =>
          '<div class="task-item"><span class="task-id">' + escapeHtml(t.identifier || t.status) +
          '</span><span class="task-title">' + escapeHtml(t.title) + "</span></div>"
        ).join("");
      } else {
        tasksBar.classList.add("hidden");
      }

      const msgEl = $("messages");
      if (!state.messages || state.messages.length === 0) {
        const emptyText = ctx?.agents?.length
          ? "Start a discussion with the agent handling this repo."
          : (state.connectionStatus === "connecting"
              ? "Looking up which Narayam agents handle this repository…"
              : "No messages yet. Pick a project or agent to begin.");
        msgEl.innerHTML = '<div class="empty-state">' + escapeHtml(emptyText) + "</div>";
      } else {
        const wasAtBottom = msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight < 60;
        msgEl.innerHTML = state.messages.map((m) => {
          const cls = m.from === "user" ? "msg user" : "msg agent";
          const recipient = m.recipientName ? " → " + escapeHtml(m.recipientName) : "";
          return '<div class="' + cls + '">' +
            '<div class="msg-head"><span class="msg-author">' + escapeHtml(m.authorName) + recipient +
            '</span><span>' + escapeHtml(formatTime(m.createdAt)) + '</span></div>' +
            '<div class="msg-body">' + renderMarkdown(m.body) + '</div>' +
          '</div>';
        }).join("");
        if (wasAtBottom) {
          msgEl.scrollTop = msgEl.scrollHeight;
        }
      }

      const wb = $("workingBar");
      if (state.workingText) {
        wb.textContent = state.workingText;
        wb.classList.add("visible");
      } else {
        wb.classList.remove("visible");
      }

      const attEl = $("attachments");
      attEl.innerHTML = "";
      state.attachments.forEach((att, idx) => {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.innerHTML = "<span>" + escapeHtml(att.label) + "</span>";
        const x = document.createElement("button");
        x.textContent = "×";
        x.onclick = () => {
          state.attachments.splice(idx, 1);
          render();
        };
        chip.appendChild(x);
        attEl.appendChild(chip);
      });

      $("sendBtn").disabled = state.sending || !state.activeTarget;
    }

    function send() {
      const input = $("input");
      const text = input.value.trim();
      if (!text && state.attachments.length === 0) return;
      if (!state.activeTarget || state.sending) return;

      const parts = [];
      if (text) parts.push(text);
      for (const att of state.attachments) {
        parts.push(att.markdown);
      }
      const fullBody = parts.join("\\n\\n");
      input.value = "";
      state.attachments = [];
      state.sending = true;
      render();
      vscode.postMessage({ type: "sendMessage", target: state.activeTarget, body: fullBody });
    }

    $("sendBtn").onclick = send;
    $("refreshBtn").onclick = () => vscode.postMessage({ type: "refresh" });
    $("retryBtn").onclick = () => vscode.postMessage({ type: "refresh" });
    $("switchProjectBtn").onclick = () => vscode.postMessage({ type: "pickProject" });
    $("configBtn").onclick = () => vscode.postMessage({ type: "openSettings" });
    $("attachFileBtn").onclick = () => vscode.postMessage({ type: "attachActiveFile" });
    $("attachSelBtn").onclick = () => vscode.postMessage({ type: "attachSelection" });
    $("tasksToggle").onclick = () => {
      state.tasksExpanded = !state.tasksExpanded;
      render();
    };
    $("input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });
    $("messages").addEventListener("click", (e) => {
      const link = e.target.closest("a.file-ref");
      if (link) {
        e.preventDefault();
        vscode.postMessage({ type: "openFile", ref: link.getAttribute("data-file-ref") });
      }
    });

    window.addEventListener("message", (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "state") {
        Object.assign(state, msg.payload);
        render();
      } else if (msg.type === "addAttachment") {
        state.attachments.push(msg.attachment);
        if (msg.focusPrompt) $("input").focus();
        render();
      } else if (msg.type === "working") {
        state.workingText = msg.text || "";
        render();
      }
    });

    render();
    vscode.postMessage({ type: "ready" });
  </script>
</body>
</html>`;
}

module.exports = { getWebviewHtml };
