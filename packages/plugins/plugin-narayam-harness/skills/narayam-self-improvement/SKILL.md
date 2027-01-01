---
name: narayam-self-improvement
description: Use Narayam's Self-Improving Harness (SIM memory graph, post-mortem reflection, feedback telemetry, and Skill Factory) before and after tasks so knowledge compounds across sessions and model swaps.
---

# Narayam Self-Improving Harness Loop (Google ADK Pattern)

Follow this compact 4-step loop on non-trivial tasks:

1. **Recall before acting (`memory_recall`)**
   - Query the 3-tier memory graph (`insight` / `query` / `interaction`) for prior failures, attempted patches, architectural constraints, and settled insights related to the task.
   - Keep the returned `trace_id` for step 3.

2. **Execute & verify**
   - Run your changes and validate with real tests/checks.

3. **Record structured Self-Improvement Memory (`harness_record_outcome` + `memory_feedback`)**
   - Record the **problem**, **attempted patch**, **rationale**, **model used**, and whether evaluation passed (`eval_passed`).
   - Pass the `trace_id` and `useful_node_ids` / `unhelpful_node_ids` so Narayam's pure-Rust GATv2 reranker learns which recalled memories actually helped.
   - If a new decision invalidates an older fact, link it with `supersedes` so future models never repeat obsolete advice.

4. **Promote reusable procedures (`harness_propose_skill`)**
   - When you solve a recurring workflow or failure class cleanly, propose a concise progressive-disclosure skill (`name`, `description`, `procedure_markdown`) linked to the supporting SIM memory IDs.
