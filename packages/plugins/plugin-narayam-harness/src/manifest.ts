import { readFileSync } from "node:fs";
import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

export const PLUGIN_ID = "narayam.plugin-self-improving-harness";
export const SKILL_KEY = "narayam-self-improvement";
export const REFLECT_JOB_KEY = "sim-reflect-and-train";

const SKILL_MARKDOWN = readFileSync(
  new URL("../skills/narayam-self-improvement/SKILL.md", import.meta.url),
  "utf8",
);

const manifest: PaperclipPluginManifestV1 = {
  id: PLUGIN_ID,
  apiVersion: 1,
  version: "0.1.0",
  displayName: "Narayam Self-Improving Harness",
  description:
    "Google ADK-style Self-Improving Harness system plugin: Self-Improvement Memory (SIM), post-mortem reflection, Skill Factory, and pure-Rust GATv2 reranker.",
  author: "Ezhuthachan Industries",
  categories: ["automation"],
  capabilities: [
    "events.subscribe",
    "jobs.schedule",
    "skills.managed",
    "agent.tools.register",
    "plugin.state.read",
    "plugin.state.write",
  ],
  entrypoints: {
    worker: "./dist/worker.js",
  },
  instanceConfigSchema: {
    type: "object",
    properties: {
      mcpUrl: {
        type: "string",
        title: "Narayam Memory HTTP MCP URL",
        default: "http://127.0.0.1:8787/mcp",
      },
      binaryPath: {
        type: "string",
        title: "Path to narayam-memory Rust binary",
      },
      dbPath: {
        type: "string",
        title: "Path to SQLite memory graph database",
      },
      gnnWeightsPath: {
        type: "string",
        title: "Path to pure-Rust GATv2 weights JSON",
      },
      ollamaModel: {
        type: "string",
        title: "Optional Ollama embedding model (e.g. nomic-embed-text)",
      },
      autoCaptureEvents: {
        type: "boolean",
        title: "Automatically retain issue/comment completion events in SIM",
        default: true,
      },
    },
  },
  jobs: [
    {
      jobKey: REFLECT_JOB_KEY,
      displayName: "SIM Reflect & GATv2 Reranker Training",
      description:
        "Consolidates Tier 2/3 interaction clusters into Tier 1 Insights and retrains the pure-Rust GATv2 reranker when new feedback traces exist.",
      schedule: "0 */6 * * *",
    },
  ],
  skills: [
    {
      skillKey: SKILL_KEY,
      displayName: "Narayam Self-Improvement Loop",
      slug: SKILL_KEY,
      description:
        "Recall Self-Improvement Memory before tasks, log structured post-mortems + feedback after tasks, and propose reusable skills via the Skill Factory.",
      markdown: SKILL_MARKDOWN,
    },
  ],
  tools: [
    {
      name: "memory_recall",
      displayName: "Recall Memory Subgraph",
      description:
        "Recall a grounded subgraph from Narayam's 3-tier Hindsight + G-Memory graph (semantic + BM25 + temporal + Personalized PageRank + PCST + optional GATv2 reranker). Returns a trace_id for feedback.",
      parametersSchema: {
        type: "object",
        required: ["query"],
        properties: {
          namespace: { type: "string", default: "default" },
          query: { type: "string" },
          limit: { type: "number", default: 8 },
          tiers: { type: "array", items: { type: "string", enum: ["insight", "query", "interaction"] } },
          include_superseded: { type: "boolean", default: false },
        },
      },
    },
    {
      name: "memory_retain",
      displayName: "Retain Memory",
      description:
        "Store a structured memory node (world_fact, experience, observation, mental_model, entity) in the 3-tier memory graph with automatic entity and task linking.",
      parametersSchema: {
        type: "object",
        required: ["title", "content"],
        properties: {
          namespace: { type: "string", default: "default" },
          tier: { type: "string", enum: ["insight", "query", "interaction"], default: "interaction" },
          kind: {
            type: "string",
            enum: ["world_fact", "experience", "observation", "mental_model", "entity"],
            default: "experience",
          },
          title: { type: "string" },
          content: { type: "string" },
          entities: { type: "array", items: { type: "string" } },
          tags: { type: "array", items: { type: "string" } },
          supersedes: { type: "string" },
        },
      },
    },
    {
      name: "memory_link",
      displayName: "Link Memories",
      description: "Create a typed edge (causal, temporal, supports, supersedes, contradicts, derived_from) between two memory IDs.",
      parametersSchema: {
        type: "object",
        required: ["from_id", "to_id", "kind"],
        properties: {
          from_id: { type: "string" },
          to_id: { type: "string" },
          kind: {
            type: "string",
            enum: ["causal", "temporal", "mentions", "supports", "supersedes", "contradicts", "part_of", "derived_from"],
          },
          weight: { type: "number", default: 1.0 },
          note: { type: "string" },
        },
      },
    },
    {
      name: "memory_reflect",
      displayName: "Reflect & Consolidate Insights",
      description: "Consolidate clusters of related interaction/query memories into settled Tier 1 Insight mental models.",
      parametersSchema: {
        type: "object",
        properties: {
          namespace: { type: "string", default: "default" },
          min_cluster_size: { type: "number", default: 3 },
          dry_run: { type: "boolean", default: false },
        },
      },
    },
    {
      name: "memory_feedback",
      displayName: "Log Recall Feedback",
      description: "Record which recalled memory IDs helped solve a task so the pure-Rust GATv2 reranker improves over time.",
      parametersSchema: {
        type: "object",
        required: ["trace_id"],
        properties: {
          trace_id: { type: "string" },
          useful_node_ids: { type: "array", items: { type: "string" } },
          unhelpful_node_ids: { type: "array", items: { type: "string" } },
          task_succeeded: { type: "boolean" },
          note: { type: "string" },
        },
      },
    },
    {
      name: "memory_stats",
      displayName: "Memory Graph Stats",
      description: "Inspect node/edge/trace counts and active embedder/reranker status for Narayam's Rust memory graph.",
      parametersSchema: {
        type: "object",
        properties: {
          namespace: { type: "string" },
        },
      },
    },
    {
      name: "harness_record_outcome",
      displayName: "Record Self-Improvement Outcome (SIM)",
      description:
        "Google ADK Self-Improvement Memory (SIM): record a structured post-mortem (problem, attempted_patch, rationale, model_used, eval_passed) that survives model swaps, and optionally log feedback on a prior memory_recall trace_id.",
      parametersSchema: {
        type: "object",
        required: ["problem", "attempted_patch", "rationale", "eval_passed"],
        properties: {
          namespace: { type: "string", default: "default" },
          problem: { type: "string" },
          attempted_patch: { type: "string" },
          rationale: { type: "string" },
          eval_passed: { type: "boolean" },
          model_used: { type: "string" },
          entities: { type: "array", items: { type: "string" } },
          supersedes_memory_id: { type: "string" },
          trace_id: { type: "string" },
          useful_node_ids: { type: "array", items: { type: "string" } },
          unhelpful_node_ids: { type: "array", items: { type: "string" } },
        },
      },
    },
    {
      name: "harness_propose_skill",
      displayName: "Propose Skill (Skill Factory)",
      description:
        "Google ADK Skill Factory: write a reusable progressive-disclosure SKILL.md candidate backed by SIM evidence IDs so future agents load it on demand.",
      parametersSchema: {
        type: "object",
        required: ["slug", "name", "description", "procedure_markdown"],
        properties: {
          namespace: { type: "string", default: "default" },
          slug: { type: "string" },
          name: { type: "string" },
          description: { type: "string" },
          procedure_markdown: { type: "string" },
          evidence_memory_ids: { type: "array", items: { type: "string" } },
        },
      },
    },
    {
      name: "harness_train_reranker",
      displayName: "Train Pure-Rust GATv2 Reranker",
      description:
        "Train Narayam's 2-layer GATv2 subgraph reranker directly in pure Rust (zero Python/PyTorch) from logged memory_feedback traces.",
      parametersSchema: {
        type: "object",
        properties: {
          namespace: { type: "string", default: "default" },
          epochs: { type: "number", default: 120 },
          hidden_dim: { type: "number", default: 16 },
        },
      },
    },
  ],
};

export default manifest;
