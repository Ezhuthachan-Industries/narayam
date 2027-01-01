import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface NarayamMemoryClientConfig {
  mcpUrl: string;
  binaryPath: string;
  dbPath: string;
  gnnWeightsPath: string;
  useGnnWeights: boolean;
  ollamaModel?: string;
  skillsProposalDir: string;
}

export function resolveDefaultConfig(overrides?: Partial<NarayamMemoryClientConfig>): NarayamMemoryClientConfig {
  const home = os.homedir();
  const dataDir = path.join(home, "Github", "narayam-config", "data");
  return {
    mcpUrl: overrides?.mcpUrl?.trim() || "http://127.0.0.1:8787/mcp",
    binaryPath:
      overrides?.binaryPath?.trim() ||
      path.join(home, "Github", "narayam-memory", "target", "release", "narayam-memory"),
    dbPath: overrides?.dbPath?.trim() || path.join(dataDir, "narayam-memory.db"),
    gnnWeightsPath: overrides?.gnnWeightsPath?.trim() || path.join(dataDir, "gatv2_weights.json"),
    useGnnWeights: overrides?.useGnnWeights !== false,
    ollamaModel: overrides?.ollamaModel?.trim() || undefined,
    skillsProposalDir:
      overrides?.skillsProposalDir?.trim() || path.join(dataDir, "proposed-skills"),
  };
}

function baseCliArgs(cfg: NarayamMemoryClientConfig): string[] {
  const args = ["--db", cfg.dbPath];
  if (cfg.ollamaModel) {
    args.push("--ollama-model", cfg.ollamaModel);
  }
  if (cfg.useGnnWeights && fs.existsSync(cfg.gnnWeightsPath)) {
    args.push("--gnn-weights", cfg.gnnWeightsPath);
  }
  return args;
}

/**
 * Call an MCP tool on `narayam-memory serve` via Streamable HTTP if up;
 * otherwise fall back cleanly to spawning the 5.6 MB Rust CLI binary directly.
 */
export async function callMemoryTool(
  cfg: NarayamMemoryClientConfig,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  try {
    const resp = await fetch(cfg.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name: toolName, arguments: args },
      }),
      signal: AbortSignal.timeout(8_000),
    });

    if (resp.ok) {
      const payload = (await resp.json()) as {
        result?: { content?: Array<{ text?: string }>; isError?: boolean };
        error?: { message?: string };
      };
      if (payload.error) {
        throw new Error(payload.error.message || `MCP error calling ${toolName}`);
      }
      const text = payload.result?.content?.[0]?.text ?? "{}";
      if (payload.result?.isError) {
        throw new Error(text);
      }
      return JSON.parse(text);
    }
  } catch {
    // Fall through to direct Rust binary invocation (stdio one-shot)
  }

  return callMemoryToolViaStdio(cfg, toolName, args);
}

async function callMemoryToolViaStdio(
  cfg: NarayamMemoryClientConfig,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (!fs.existsSync(cfg.binaryPath)) {
    throw new Error(
      `narayam-memory binary not found at ${cfg.binaryPath} and HTTP endpoint ${cfg.mcpUrl} is unreachable.`,
    );
  }
  const { spawn } = await import("node:child_process");
  return await new Promise<unknown>((resolve, reject) => {
    const child = spawn(cfg.binaryPath, [...baseCliArgs(cfg), "mcp"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(`narayam-memory exited with code ${code}: ${stderr.trim()}`));
        return;
      }
      const lastLine = stdout
        .trim()
        .split("\n")
        .filter((l) => l.trim().length > 0)
        .pop();
      if (!lastLine) {
        reject(new Error(`narayam-memory returned empty output: ${stderr.trim()}`));
        return;
      }
      try {
        const parsed = JSON.parse(lastLine) as {
          result?: { content?: Array<{ text?: string }>; isError?: boolean };
          error?: { message?: string };
        };
        if (parsed.error) {
          reject(new Error(parsed.error.message || "MCP stdio error"));
          return;
        }
        const text = parsed.result?.content?.[0]?.text ?? "{}";
        if (parsed.result?.isError) {
          reject(new Error(text));
          return;
        }
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });

    const rpc = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    });
    child.stdin.write(`${rpc}\n`);
    child.stdin.end();
  });
}

/**
 * Run pure-Rust `narayam-memory train-gnn` (zero Python/PyTorch) directly against SQLite.
 */
export async function runPureRustGnnTraining(
  cfg: NarayamMemoryClientConfig,
  opts?: { namespace?: string; epochs?: number; hiddenDim?: number; lr?: number },
): Promise<unknown> {
  if (!fs.existsSync(cfg.binaryPath)) {
    throw new Error(`narayam-memory binary not found at ${cfg.binaryPath}`);
  }
  const args = [
    ...baseCliArgs(cfg),
    "train-gnn",
    "--namespace",
    opts?.namespace || "default",
    "--out",
    cfg.gnnWeightsPath,
    "--epochs",
    String(opts?.epochs ?? 120),
    "--hidden-dim",
    String(opts?.hiddenDim ?? 16),
    "--lr",
    String(opts?.lr ?? 0.005),
  ];
  const { stdout } = await execFileAsync(cfg.binaryPath, args, { timeout: 60_000 });
  return JSON.parse(stdout);
}

/**
 * Write a progressive-disclosure Skill Factory candidate `SKILL.md` to disk.
 */
export function writeProposedSkillFile(
  cfg: NarayamMemoryClientConfig,
  input: { slug: string; name: string; description: string; procedureMarkdown: string },
): string {
  const safeSlug = input.slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!safeSlug) {
    throw new Error("Skill slug must contain alphanumeric characters");
  }
  const dir = path.join(cfg.skillsProposalDir, safeSlug);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, "SKILL.md");
  const content = [
    "---",
    `name: ${input.name}`,
    `description: ${input.description}`,
    "---",
    "",
    input.procedureMarkdown.trim(),
    "",
  ].join("\n");
  fs.writeFileSync(filePath, content, "utf8");
  return filePath;
}
