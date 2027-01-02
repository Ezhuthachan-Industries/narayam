const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const vscode = require("vscode");
const { getWebviewHtml } = require("./webview.cjs");

let corePromise = null;

function loadCore() {
  if (!corePromise) {
    const packagedCore = path.resolve(__dirname, "..", "core", "index.mjs");
    const devCore = path.resolve(__dirname, "..", "..", "narayam-ide-core", "src", "index.mjs");
    const target = fs.existsSync(packagedCore) ? packagedCore : devCore;
    corePromise = import(pathToFileURL(target).href);
  }
  return corePromise;
}

function getActiveWorkspaceRoot() {
  const activeEditor = vscode.window.activeTextEditor;
  if (activeEditor) {
    const folder = vscode.workspace.getWorkspaceFolder(activeEditor.document.uri);
    if (folder) return folder.uri.fsPath;
  }
  const first = vscode.workspace.workspaceFolders?.[0];
  return first ? first.uri.fsPath : process.cwd();
}

function buildEditorAttachment(kind) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return null;
  const doc = editor.document;
  const relPath = vscode.workspace.asRelativePath(doc.uri, false);
  const lang = doc.languageId || "";

  if (kind === "selection" && !editor.selection.isEmpty) {
    const startLine = editor.selection.start.line + 1;
    const endLine = editor.selection.end.line + 1;
    const content = doc.getText(editor.selection);
    return {
      label: `${relPath}:${startLine}-${endLine}`,
      markdown: `File \`${relPath}\` (lines ${startLine}-${endLine}):\n\`\`\`${lang}\n${content}\n\`\`\``,
    };
  }

  const rawText = doc.getText();
  const maxChars = 16_000;
  const clipped = rawText.length > maxChars
    ? `${rawText.slice(0, maxChars)}\n// ... (truncated ${rawText.length - maxChars} chars)`
    : rawText;
  return {
    label: relPath,
    markdown: `File \`${relPath}\`:\n\`\`\`${lang}\n${clipped}\n\`\`\``,
  };
}

class NarayamChatViewProvider {
  constructor(extensionUri) {
    this.extensionUri = extensionUri;
    this.view = null;
    this.client = null;
    this.context = null;
    this.session = null;
    this.activeTarget = null;
    this.activeIssueId = null;
    this.manualProjectId = null;
    this.wsSubscription = null;
    this.messages = [];
    this.workingText = "";
    this.connectionStatus = "connecting";
    this.error = null;
    this.refreshTimer = null;
    this.replyPollTimer = null;
    this.lastMessageCount = 0;
  }

  resolveWebviewView(webviewView) {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };
    webviewView.webview.html = getWebviewHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      if (!msg || typeof msg !== "object") return;
      switch (msg.type) {
        case "ready":
          await this.refreshContext();
          break;
        case "refresh":
          await this.refreshContext();
          break;
        case "selectTarget":
          this.activeTarget = msg.target;
          await this.loadHistory();
          break;
        case "sendMessage":
          await this.handleSendMessage(msg.target, msg.body);
          break;
        case "attachActiveFile":
          this.attachFromEditor("file", true);
          break;
        case "attachSelection":
          this.attachFromEditor("selection", true);
          break;
        case "openFile":
          await this.openFileReference(msg.ref);
          break;
        case "pickProject":
          await this.pickProjectManually();
          break;
        case "openSettings":
          await vscode.commands.executeCommand("workbench.action.openSettings", "narayam.");
          break;
      }
    });

    webviewView.onDidDispose(() => {
      this.view = null;
      this.closeLiveEvents();
    });
  }

  postState(extra = {}) {
    if (!this.view) return;
    this.view.webview.postMessage({
      type: "state",
      payload: {
        connectionStatus: this.connectionStatus,
        error: this.error,
        context: this.context
          ? {
              localRepo: this.context.localRepo,
              company: this.context.company
                ? { id: this.context.company.id, name: this.context.company.name }
                : null,
              project: this.context.project
                ? { id: this.context.project.id, name: this.context.project.name }
                : null,
              matchReason: this.context.matchReason,
              agents: this.context.agents,
              tasks: this.context.tasks,
            }
          : null,
        activeTarget: this.activeTarget,
        messages: this.messages,
        workingText: this.workingText,
        ...extra,
      },
    });
  }

  closeLiveEvents() {
    if (this.wsSubscription) {
      this.wsSubscription.close();
      this.wsSubscription = null;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.stopReplyPolling();
  }

  stopReplyPolling() {
    if (this.replyPollTimer) {
      clearInterval(this.replyPollTimer);
      this.replyPollTimer = null;
    }
  }

  startReplyPolling() {
    this.stopReplyPolling();
    let ticks = 0;
    this.replyPollTimer = setInterval(async () => {
      ticks += 1;
      if (ticks > 90 || !this.view) {
        this.stopReplyPolling();
        return;
      }
      await this.loadHistory();
      const last = this.messages[this.messages.length - 1];
      if (last && last.from === "agent" && this.messages.length > this.lastMessageCount) {
        this.workingText = "";
        this.stopReplyPolling();
        this.postState({ sending: false });
      }
    }, 2000);
  }

  getConfigOptions() {
    const cfg = vscode.workspace.getConfiguration("narayam");
    return {
      apiUrl: cfg.get("apiUrl") || undefined,
      apiKey: cfg.get("apiKey") || undefined,
      companyId: cfg.get("companyId") || undefined,
      paperclipHome: cfg.get("paperclipHome") || undefined,
      autoConnectWebSocket: cfg.get("autoConnectWebSocket", true),
    };
  }

  async refreshContext() {
    this.connectionStatus = "connecting";
    this.error = null;
    this.postState();

    try {
      const core = await loadCore();
      const cfg = this.getConfigOptions();
      this.client = new core.NarayamClient(cfg);

      const workspaceRoot = getActiveWorkspaceRoot();
      this.context = await core.resolveRepoContext(this.client, workspaceRoot, {
        companyId: cfg.companyId,
        projectId: this.manualProjectId || undefined,
      });
      this.session = new core.RepoDiscussionSession(this.client, this.context);
      this.connectionStatus = "connected";

      // Keep previous target if still valid, otherwise select the lead/first handling agent
      const validTargets = new Set((this.context.agents || []).map((a) => `agent:${a.id}`));
      if (this.context.project) validTargets.add("project");
      if (!this.activeTarget || !validTargets.has(this.activeTarget)) {
        if (this.context.agents?.length > 0) {
          this.activeTarget = `agent:${this.context.agents[0].id}`;
        } else if (this.context.project) {
          this.activeTarget = "project";
        } else {
          this.activeTarget = null;
        }
      }

      this.connectLiveEvents(cfg.autoConnectWebSocket);
      await this.loadHistory();
    } catch (err) {
      this.connectionStatus = "error";
      this.error = err?.message || String(err);
      this.postState({ sending: false });
    }
  }

  connectLiveEvents(enabled) {
    this.closeLiveEvents();
    if (!enabled || !this.client || !this.context?.company?.id) return;

    this.wsSubscription = this.client.subscribeCompanyEvents(this.context.company.id, {
      onEvent: (evt) => {
        const type = evt?.type;
        const payload = evt?.payload || {};

        if (type === "activity.logged") {
          const action = payload.action;
          if (action === "issue.comment_added" || action === "project.chat_message_added") {
            this.scheduleHistoryRefresh();
          }
        } else if (type === "heartbeat.run.status" || type === "heartbeat.run.progress") {
          const currentAgentId = this.activeTarget?.startsWith("agent:")
            ? this.activeTarget.slice("agent:".length)
            : null;
          if (currentAgentId && payload.agentId === currentAgentId) {
            if (payload.status === "running" || payload.status === "queued") {
              this.workingText = `Agent is ${payload.status}…`;
            } else {
              this.workingText = "";
              this.scheduleHistoryRefresh();
            }
            this.view?.webview.postMessage({ type: "working", text: this.workingText });
          }
        }
      },
    });
  }

  scheduleHistoryRefresh() {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(async () => {
      this.refreshTimer = null;
      await this.loadHistory();
    }, 350);
  }

  async loadHistory() {
    if (!this.session || !this.activeTarget) {
      this.messages = [];
      this.postState({ sending: false });
      return;
    }
    try {
      const history = await this.session.loadHistory(this.activeTarget);
      this.messages = history.messages || [];
      this.activeIssueId = history.issueId || null;
      this.error = null;
      this.postState({ sending: false });
    } catch (err) {
      this.error = err?.message || String(err);
      this.postState({ sending: false });
    }
  }

  async handleSendMessage(target, body) {
    if (!this.session || !target || !String(body || "").trim()) {
      this.postState({ sending: false });
      return;
    }
    try {
      await this.session.sendMessage(target, body);
      await this.loadHistory();
      this.lastMessageCount = this.messages.length;
      if (target.startsWith("agent:")) {
        this.workingText = "Sent — waiting for agent reply…";
        this.postState({ sending: false });
        this.startReplyPolling();
      } else {
        this.workingText = "";
        this.postState({ sending: false });
      }
    } catch (err) {
      this.error = err?.message || String(err);
      this.postState({ sending: false });
    }
  }

  attachFromEditor(kind, focusPrompt = true) {
    const attachment = buildEditorAttachment(kind);
    if (!attachment) {
      vscode.window.showInformationMessage("Open a file in the editor first to attach it to Narayam chat.");
      return;
    }
    this.view?.webview.postMessage({
      type: "addAttachment",
      attachment,
      focusPrompt,
    });
  }

  async openFileReference(ref) {
    if (!ref || typeof ref !== "string") return;
    const match = ref.match(/^(.+?)(?::(\d+))?$/);
    if (!match) return;
    const filePart = match[1];
    const lineNum = match[2] ? Math.max(1, Number(match[2])) : null;
    const root = this.context?.localRepo?.repoRoot || getActiveWorkspaceRoot();
    const resolved = path.isAbsolute(filePart) ? filePart : path.resolve(root, filePart);
    if (!fs.existsSync(resolved)) {
      vscode.window.showWarningMessage(`File not found in workspace: ${filePart}`);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(resolved));
    const editor = await vscode.window.showTextDocument(doc, { preview: false });
    if (lineNum) {
      const pos = new vscode.Position(lineNum - 1, 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
    }
  }

  async pickProjectManually() {
    if (!this.context?.allProjects?.length) {
      await this.refreshContext();
    }
    const items = (this.context?.allProjects || []).map(({ company, project }) => ({
      label: project.name,
      description: company.name,
      detail: project.codebase?.localFolder || project.codebase?.repoUrl || project.urlKey,
      projectId: project.id,
    }));
    items.unshift({
      label: "$(sparkle) Auto-detect from open repository",
      description: "Default",
      projectId: null,
    });
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: "Select the Narayam project for this workspace",
    });
    if (!picked) return;
    this.manualProjectId = picked.projectId;
    await this.refreshContext();
  }

  dispose() {
    this.closeLiveEvents();
  }
}

function activate(context) {
  const provider = new NarayamChatViewProvider(context.extensionUri);

  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.text = "$(comment-discussion) Narayam";
  statusBarItem.tooltip = "Open Narayam Repo Agents Chat Panel";
  statusBarItem.command = "narayam.openChat";
  statusBarItem.show();

  context.subscriptions.push(
    statusBarItem,
    vscode.window.registerWebviewViewProvider("narayam.chatView", provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("narayam.openChat", async () => {
      await vscode.commands.executeCommand("narayam.chatView.focus");
    }),
    vscode.commands.registerCommand("narayam.askAboutSelection", async () => {
      await vscode.commands.executeCommand("narayam.chatView.focus");
      provider.attachFromEditor("selection", true);
    }),
    vscode.commands.registerCommand("narayam.attachActiveFile", async () => {
      await vscode.commands.executeCommand("narayam.chatView.focus");
      provider.attachFromEditor("file", true);
    }),
    vscode.commands.registerCommand("narayam.refreshRepoContext", async () => {
      await provider.refreshContext();
    }),
    vscode.commands.registerCommand("narayam.switchProject", async () => {
      await provider.pickProjectManually();
    }),
    vscode.commands.registerCommand("narayam.configureConnection", async () => {
      await vscode.commands.executeCommand("workbench.action.openSettings", "narayam.");
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void provider.refreshContext();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("narayam")) {
        void provider.refreshContext();
      }
    }),
    provider,
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
