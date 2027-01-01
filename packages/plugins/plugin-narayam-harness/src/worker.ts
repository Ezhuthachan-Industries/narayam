import {
  definePlugin,
  runWorker,
  type PluginContext,
  type ToolResult,
  type ToolRunContext,
} from "@paperclipai/plugin-sdk";
import { REFLECT_JOB_KEY } from "./manifest.js";
import {
  callMemoryTool,
  resolveDefaultConfig,
  runPureRustGnnTraining,
  writeProposedSkillFile,
  type NarayamMemoryClientConfig,
} from "./memory-client.js";

type AnyRecord = Record<string, unknown>;

type HarnessRuntimeConfig = NarayamMemoryClientConfig & {
  enableMemoryGraph: boolean;
  enableSelfImprovementMemory: boolean;
  enableSkillFactory: boolean;
  enableGnnReranker: boolean;
  enableScheduledReflect: boolean;
  autoCaptureEvents: boolean;
};

async function loadClientConfig(ctx: PluginContext): Promise<HarnessRuntimeConfig> {
  const raw = ((await ctx.config.get().catch(() => ({}))) ?? {}) as AnyRecord;
  const enableGnnReranker = raw.enableGnnReranker !== false;
  const base = resolveDefaultConfig({
    mcpUrl: typeof raw.mcpUrl === "string" ? raw.mcpUrl : undefined,
    binaryPath: typeof raw.binaryPath === "string" ? raw.binaryPath : undefined,
    dbPath: typeof raw.dbPath === "string" ? raw.dbPath : undefined,
    gnnWeightsPath: typeof raw.gnnWeightsPath === "string" ? raw.gnnWeightsPath : undefined,
    useGnnWeights: enableGnnReranker,
    ollamaModel: typeof raw.ollamaModel === "string" ? raw.ollamaModel : undefined,
  });
  return {
    ...base,
    enableMemoryGraph: raw.enableMemoryGraph !== false,
    enableSelfImprovementMemory: raw.enableSelfImprovementMemory !== false,
    enableSkillFactory: raw.enableSkillFactory !== false,
    enableGnnReranker,
    enableScheduledReflect: raw.enableScheduledReflect !== false,
    autoCaptureEvents: raw.autoCaptureEvents !== false,
  };
}

function disabledResult(setting: string, feature: string): ToolResult {
  return formatResult({
    disabled: true,
    setting,
    message: `${feature} is disabled in Narayam Self-Improving Harness plugin settings (toggle '${setting}' on to enable).`,
  });
}

function resolveNamespace(params: AnyRecord, runCtx: ToolRunContext): string {
  const ns = typeof params.namespace === "string" && params.namespace.trim().length > 0
    ? params.namespace.trim()
    : runCtx.companyId || "default";
  return ns;
}

function formatResult(data: unknown): ToolResult {
  return {
    content: JSON.stringify(data, null, 2),
    data: (data && typeof data === "object" ? data : { value: data }) as Record<string, unknown>,
  };
}

function toolMeta(ctx: PluginContext, name: string) {
  const decl = ctx.manifest.tools?.find((t) => t.name === name);
  return {
    displayName: decl?.displayName ?? name,
    description: decl?.description ?? name,
    parametersSchema: decl?.parametersSchema ?? { type: "object" },
  };
}

const plugin = definePlugin({
  async setup(ctx) {
    // 1. Register direct Rust memory graph tools
    for (const toolName of [
      "memory_recall",
      "memory_retain",
      "memory_link",
      "memory_reflect",
      "memory_feedback",
      "memory_stats",
    ] as const) {
      ctx.tools.register(
        toolName,
        toolMeta(ctx, toolName),
        async (params: unknown, runCtx: ToolRunContext): Promise<ToolResult> => {
          const cfg = await loadClientConfig(ctx);
          if (!cfg.enableMemoryGraph) {
            return disabledResult("enableMemoryGraph", "Memory Graph");
          }
          const input = { ...((params ?? {}) as AnyRecord) };
          if (toolName !== "memory_link" && toolName !== "memory_feedback" && !input.namespace) {
            input.namespace = resolveNamespace(input, runCtx);
          }
          if ((toolName === "memory_retain" || toolName === "memory_recall") && !input.agent_id && runCtx.agentId) {
            input.agent_id = runCtx.agentId;
          }
          const data = await callMemoryTool(cfg, toolName, input);
          return formatResult(data);
        },
      );
    }

    // 2. Register Google ADK Self-Improvement Memory (SIM) post-mortem tool
    ctx.tools.register(
      "harness_record_outcome",
      toolMeta(ctx, "harness_record_outcome"),
      async (params: unknown, runCtx: ToolRunContext): Promise<ToolResult> => {
        const cfg = await loadClientConfig(ctx);
        if (!cfg.enableSelfImprovementMemory) {
          return disabledResult("enableSelfImprovementMemory", "Self-Improvement Memory (SIM)");
        }
        const input = (params ?? {}) as AnyRecord;
        const namespace = resolveNamespace(input, runCtx);
        const problem = String(input.problem ?? "").trim();
        const patch = String(input.attempted_patch ?? "").trim();
        const rationale = String(input.rationale ?? "").trim();
        const evalPassed = Boolean(input.eval_passed);
        const modelUsed = typeof input.model_used === "string" ? input.model_used.trim() : "unspecified";
        const entities = Array.isArray(input.entities)
          ? input.entities.map((e) => String(e))
          : [];

        const content = [
          `Problem: ${problem}`,
          `Attempted Patch: ${patch}`,
          `Rationale: ${rationale}`,
          `Evaluation: ${evalPassed ? "PASSED" : "FAILED"}`,
          `Model: ${modelUsed}`,
        ].join("\n");

        const retained = await callMemoryTool(cfg, "memory_retain", {
          namespace,
          tier: evalPassed ? "insight" : "interaction",
          kind: evalPassed ? "mental_model" : "experience",
          title: `[SIM ${evalPassed ? "PASS" : "FAIL"}] ${problem.slice(0, 100)}`,
          content,
          entities: [...new Set(["sim", ...entities])],
          tags: ["sim", evalPassed ? "eval-pass" : "eval-fail", `model:${modelUsed}`],
          agent_id: runCtx.agentId,
          source: "narayam-harness",
          confidence: evalPassed ? 0.92 : 0.75,
          supersedes:
            typeof input.supersedes_memory_id === "string" && input.supersedes_memory_id.trim()
              ? input.supersedes_memory_id.trim()
              : undefined,
        });

        let feedback: unknown = null;
        if (typeof input.trace_id === "string" && input.trace_id.trim()) {
          feedback = await callMemoryTool(cfg, "memory_feedback", {
            trace_id: input.trace_id.trim(),
            useful_node_ids: Array.isArray(input.useful_node_ids) ? input.useful_node_ids : [],
            unhelpful_node_ids: Array.isArray(input.unhelpful_node_ids) ? input.unhelpful_node_ids : [],
            task_succeeded: evalPassed,
            note: rationale.slice(0, 240),
          });
        }

        return formatResult({ retained, feedback });
      },
    );

    // 3. Register Google ADK Skill Factory tool
    ctx.tools.register(
      "harness_propose_skill",
      toolMeta(ctx, "harness_propose_skill"),
      async (params: unknown, runCtx: ToolRunContext): Promise<ToolResult> => {
        const cfg = await loadClientConfig(ctx);
        if (!cfg.enableSkillFactory) {
          return disabledResult("enableSkillFactory", "Skill Factory");
        }
        const input = (params ?? {}) as AnyRecord;
        const namespace = resolveNamespace(input, runCtx);
        const slug = String(input.slug ?? "").trim();
        const name = String(input.name ?? slug).trim();
        const description = String(input.description ?? "").trim();
        const procedureMarkdown = String(input.procedure_markdown ?? "").trim();
        const evidenceIds = Array.isArray(input.evidence_memory_ids)
          ? input.evidence_memory_ids.map((id) => String(id))
          : [];

        const skillPath = writeProposedSkillFile(cfg, {
          slug,
          name,
          description,
          procedureMarkdown,
        });

        const retained = await callMemoryTool(cfg, "memory_retain", {
          namespace,
          tier: "insight",
          kind: "mental_model",
          title: `[Skill Proposal] ${name}`,
          content: `${description}\n\nFile: ${skillPath}\n\n${procedureMarkdown}`,
          entities: ["skill-factory", slug],
          tags: ["skill-proposal", slug],
          agent_id: runCtx.agentId,
          source: skillPath,
          confidence: 0.9,
          links: evidenceIds.map((target_id) => ({
            target_id,
            kind: "derived_from",
            weight: 1.0,
          })),
        });

        return formatResult({ skillPath, retained });
      },
    );

    // 4. Register pure-Rust GATv2 reranker training tool
    ctx.tools.register(
      "harness_train_reranker",
      toolMeta(ctx, "harness_train_reranker"),
      async (params: unknown, runCtx: ToolRunContext): Promise<ToolResult> => {
        const cfg = await loadClientConfig(ctx);
        if (!cfg.enableGnnReranker) {
          return disabledResult("enableGnnReranker", "Pure-Rust GATv2 GNN Reranker");
        }
        const input = (params ?? {}) as AnyRecord;
        const report = await runPureRustGnnTraining(cfg, {
          namespace: resolveNamespace(input, runCtx),
          epochs: typeof input.epochs === "number" ? input.epochs : 120,
          hiddenDim: typeof input.hidden_dim === "number" ? input.hidden_dim : 16,
        });
        return formatResult(report);
      },
    );

    // 5. Auto-capture lifecycle events into Self-Improvement Memory (SIM)
    for (const eventName of ["issue.updated", "issue.comment.created"] as const) {
      ctx.events.on(eventName, async (event) => {
        try {
          const cfg = await loadClientConfig(ctx);
          if (!cfg.autoCaptureEvents) return;
          const payload = (event.payload ?? {}) as AnyRecord;
          const namespace = event.companyId || "default";

          if (eventName === "issue.updated") {
            const status = typeof payload.status === "string" ? payload.status : "";
            if (status !== "done" && status !== "blocked" && status !== "cancelled") return;
            const title = typeof payload.title === "string" ? payload.title : `Issue ${event.entityId ?? ""}`;
            await callMemoryTool(cfg, "memory_retain", {
              namespace,
              tier: "query",
              kind: "experience",
              title: `[Issue ${status}] ${title}`,
              content: `Issue transitioned to '${status}'. ${typeof payload.description === "string" ? payload.description.slice(0, 600) : ""}`,
              entities: ["issue", status],
              tags: ["auto-capture", `status:${status}`],
              task_id: event.entityId,
              source: `event:${eventName}`,
              confidence: 0.8,
            });
          }
        } catch (err) {
          ctx.logger.warn(`narayam-harness auto-capture skipped: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
    }

    // 6. Scheduled reflection + pure-Rust GATv2 retraining job
    ctx.jobs.register(REFLECT_JOB_KEY, async () => {
      const cfg = await loadClientConfig(ctx);
      if (!cfg.enableScheduledReflect) {
        ctx.logger.info("narayam-harness scheduled reflect skipped (disabled in settings)");
        return;
      }
      if (cfg.enableMemoryGraph) {
        try {
          const reflected = await callMemoryTool(cfg, "memory_reflect", {
            namespace: "default",
            min_cluster_size: 3,
            dry_run: false,
          });
          ctx.logger.info("narayam-harness reflect completed", { reflected });
        } catch (err) {
          ctx.logger.warn(`narayam-harness reflect skipped: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (cfg.enableGnnReranker) {
        try {
          const trained = await runPureRustGnnTraining(cfg, { namespace: "default" });
          ctx.logger.info("narayam-harness pure-Rust GATv2 retrained", { trained });
        } catch {
          // Expected until at least 1 labeled feedback trace exists
        }
      }
    });

    ctx.logger.info("Narayam Self-Improving Harness plugin ready");
  },

  async onHealth() {
    return { status: "ok", message: "Narayam Self-Improving Harness ready" };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
