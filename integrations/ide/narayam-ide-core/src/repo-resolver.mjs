import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Normalizes git remote URLs across SSH, HTTPS, scp-like syntax, trailing slashes, and `.git`.
 * Examples that all normalize to `github.com/ezhuthachan-industries/narayam`:
 * - git@github.com:Ezhuthachan-Industries/narayam.git
 * - https://github.com/Ezhuthachan-Industries/narayam
 * - ssh://git@github.com/Ezhuthachan-Industries/narayam.git/
 */
export function normalizeGitRemoteUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  let value = rawUrl.trim();
  if (!value) return null;

  // Convert scp-like `git@host:org/repo.git` into `ssh://git@host/org/repo.git`
  const scpMatch = value.match(/^[^@/\s]+@([^:/\s]+):(.+)$/);
  if (scpMatch) {
    value = `ssh://${scpMatch[1]}/${scpMatch[2]}`;
  }

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname
      .replace(/^\/+/, "")
      .replace(/\/+$/, "")
      .replace(/\.git$/i, "")
      .toLowerCase();
    return host && pathname ? `${host}/${pathname}` : null;
  } catch {
    return value
      .replace(/^\/+/, "")
      .replace(/\/+$/, "")
      .replace(/\.git$/i, "")
      .toLowerCase();
  }
}

export function safeRealpath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  try {
    return fs.realpathSync(rawPath.trim());
  } catch {
    return path.resolve(rawPath.trim());
  }
}

function runGit(cwd, args) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim();
  } catch {
    return null;
  }
}

export function inspectLocalRepo(workspacePath) {
  const resolved = safeRealpath(workspacePath || process.cwd());
  if (!resolved) {
    return {
      workspacePath: process.cwd(),
      repoRoot: process.cwd(),
      repoName: path.basename(process.cwd()),
      remoteUrl: null,
      normalizedRemote: null,
      branch: null,
    };
  }

  const gitRoot = runGit(resolved, ["rev-parse", "--show-toplevel"]);
  const repoRoot = gitRoot ? safeRealpath(gitRoot) : resolved;
  const remoteUrl =
    runGit(repoRoot, ["remote", "get-url", "origin"]) ||
    runGit(repoRoot, ["remote", "get-url", "upstream"]) ||
    null;
  const branch = runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]) || null;

  return {
    workspacePath: resolved,
    repoRoot,
    repoName: path.basename(repoRoot),
    remoteUrl,
    normalizedRemote: normalizeGitRemoteUrl(remoteUrl),
    branch,
  };
}

function isSameOrSubpath(childPath, parentPath) {
  if (!childPath || !parentPath) return false;
  const rel = path.relative(parentPath, childPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function scoreProjectMatch(project, workspaces, localRepo) {
  let bestScore = 0;
  let matchReason = null;
  let matchedWorkspace = null;

  const candidateWorkspaces = Array.isArray(workspaces) && workspaces.length > 0
    ? workspaces
    : [
        ...(Array.isArray(project.workspaces) ? project.workspaces : []),
        ...(project.primaryWorkspace ? [project.primaryWorkspace] : []),
      ];

  const candidatePaths = [];
  const candidateRemotes = [];

  for (const ws of candidateWorkspaces) {
    if (ws?.cwd) candidatePaths.push({ path: ws.cwd, workspace: ws });
    if (ws?.repoUrl) candidateRemotes.push({ url: ws.repoUrl, workspace: ws });
  }
  if (project.codebase?.localFolder) {
    candidatePaths.push({ path: project.codebase.localFolder, workspace: project.primaryWorkspace || null });
  }
  if (project.codebase?.effectiveLocalFolder) {
    candidatePaths.push({ path: project.codebase.effectiveLocalFolder, workspace: project.primaryWorkspace || null });
  }
  if (project.codebase?.repoUrl) {
    candidateRemotes.push({ url: project.codebase.repoUrl, workspace: project.primaryWorkspace || null });
  }

  for (const entry of candidatePaths) {
    const wsPath = safeRealpath(entry.path);
    if (!wsPath) continue;
    if (wsPath === localRepo.repoRoot || wsPath === localRepo.workspacePath) {
      if (100 > bestScore) {
        bestScore = 100;
        matchReason = `Exact workspace path match (${entry.path})`;
        matchedWorkspace = entry.workspace;
      }
    } else if (isSameOrSubpath(localRepo.workspacePath, wsPath) || isSameOrSubpath(wsPath, localRepo.repoRoot)) {
      if (80 > bestScore) {
        bestScore = 80;
        matchReason = `Workspace directory match (${entry.path})`;
        matchedWorkspace = entry.workspace;
      }
    }
  }

  if (localRepo.normalizedRemote) {
    for (const entry of candidateRemotes) {
      const normalized = normalizeGitRemoteUrl(entry.url);
      if (normalized && normalized === localRepo.normalizedRemote) {
        if (90 > bestScore) {
          bestScore = 90;
          matchReason = `Git remote match (${entry.url})`;
          matchedWorkspace = entry.workspace;
        }
      }
    }
  }

  const repoNameLower = localRepo.repoName?.toLowerCase();
  if (repoNameLower) {
    const projectNameLower = project.name?.toLowerCase();
    const projectUrlKeyLower = project.urlKey?.toLowerCase();
    const codebaseRepoNameLower = project.codebase?.repoName?.toLowerCase();
    if (codebaseRepoNameLower === repoNameLower || projectUrlKeyLower === repoNameLower || projectNameLower === repoNameLower) {
      if (40 > bestScore) {
        bestScore = 40;
        matchReason = `Project/repo name match (${project.name})`;
      }
    }
  }

  return { score: bestScore, matchReason, matchedWorkspace };
}

/**
 * Ranks agents handling the matched project:
 * 1. Lead agent of the project
 * 2. Agents with active project chat lanes
 * 3. Agents assigned to tasks/issues in the project
 * 4. Agents explicitly granted project access
 * 5. Fallback: other active agents in the company (flagged with `projectScoped: false`)
 */
export function rankRepoAgents({
  project,
  companyAgents = [],
  timelineLanes = [],
  projectIssues = [],
  accessMembers = [],
}) {
  const byId = new Map();
  for (const agent of companyAgents) {
    if (!agent?.id || agent.status === "terminated") continue;
    byId.set(agent.id, {
      id: agent.id,
      name: agent.name || agent.urlKey || agent.id,
      urlKey: agent.urlKey || agent.id,
      role: agent.role || "agent",
      title: agent.title || null,
      status: agent.status || "idle",
      adapterType: agent.adapterType || null,
      reasons: [],
      priority: 0,
      projectScoped: false,
      working: false,
      laneIssueId: null,
      assignedTaskCount: 0,
    });
  }

  const bump = (agentId, points, reason, extra = {}) => {
    const entry = byId.get(agentId);
    if (!entry) return;
    entry.priority += points;
    entry.projectScoped = true;
    if (reason && !entry.reasons.includes(reason)) entry.reasons.push(reason);
    if (extra.working) entry.working = true;
    if (extra.laneIssueId) entry.laneIssueId = extra.laneIssueId;
    if (extra.assignedTaskCount) entry.assignedTaskCount += extra.assignedTaskCount;
  };

  if (project?.leadAgentId) {
    bump(project.leadAgentId, 100, "Project lead");
  }

  for (const lane of timelineLanes) {
    if (lane?.agentId) {
      bump(lane.agentId, 60, "Active in project chat", {
        working: Boolean(lane.working),
        laneIssueId: lane.issueId || null,
      });
    }
  }

  const taskCounts = new Map();
  for (const issue of projectIssues) {
    const assigneeId = issue?.assigneeAgentId;
    if (!assigneeId) continue;
    const isClosed = issue.status === "done" || issue.status === "cancelled";
    taskCounts.set(assigneeId, (taskCounts.get(assigneeId) || 0) + (isClosed ? 0 : 1));
    if (!isClosed) {
      bump(assigneeId, 45, "Assigned to active repo tasks");
    } else {
      bump(assigneeId, 15, "Worked on repo tasks");
    }
  }
  for (const [agentId, count] of taskCounts) {
    const entry = byId.get(agentId);
    if (entry) entry.assignedTaskCount = count;
  }

  for (const member of accessMembers) {
    if (member?.subjectType === "agent" && member.subjectId) {
      bump(member.subjectId, 30, "Project member");
    }
  }

  const roleBonus = (agent) => {
    const nameLower = (agent.name || "").toLowerCase();
    if (nameLower.includes("chief of staff")) return 25;
    const roleLower = (agent.role || "").toLowerCase();
    if (roleLower === "cto" || roleLower === "lead") return 20;
    if (roleLower === "pm" || roleLower === "manager") return 15;
    if (roleLower === "engineer" || roleLower === "developer") return 10;
    if (agent.status === "paused") return -20;
    return 0;
  };

  const all = [...byId.values()].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.working !== b.working) return a.working ? -1 : 1;
    const bonusDiff = roleBonus(b) - roleBonus(a);
    if (bonusDiff !== 0) return bonusDiff;
    return a.name.localeCompare(b.name);
  });

  const projectAgents = all.filter((a) => a.projectScoped);
  return {
    agents: projectAgents.length > 0 ? projectAgents : all,
    allCompanyAgents: all,
    hasExplicitProjectAgents: projectAgents.length > 0,
  };
}

/**
 * Resolves the Narayam company, project, workspaces, active tasks, and handling agents
 * for a given local repository/workspace folder.
 */
export async function resolveRepoContext(client, workspacePath, options = {}) {
  const localRepo = options.localRepo || inspectLocalRepo(workspacePath);
  const companies = await client.listCompanies(options.signal);

  const preferredCompanyId = options.companyId || client.defaultCompanyId || null;
  const scopedCompanies = preferredCompanyId
    ? companies.filter((c) => c.id === preferredCompanyId || c.issuePrefix === preferredCompanyId)
    : companies;
  const companiesToSearch = scopedCompanies.length > 0 ? scopedCompanies : companies;

  let best = null;
  const allProjects = [];

  for (const company of companiesToSearch) {
    const projects = await client.listProjects(company.id, options.signal);
    for (const project of projects) {
      if (project.archivedAt) continue;
      allProjects.push({ company, project });

      // Fast check on embedded project workspaces/codebase first; fetch full workspaces if needed
      let workspaces = Array.isArray(project.workspaces) ? project.workspaces : [];
      if (workspaces.length === 0) {
        try {
          workspaces = await client.listProjectWorkspaces(project.id, options.signal);
        } catch {
          workspaces = [];
        }
      }

      if (options.projectId && project.id === options.projectId) {
        best = {
          company,
          project,
          workspaces,
          matchedWorkspace: workspaces[0] || project.primaryWorkspace || null,
          score: 1000,
          matchReason: "Explicitly selected project",
        };
        break;
      }

      const match = scoreProjectMatch(project, workspaces, localRepo);
      if (match.score > 0 && (!best || match.score > best.score)) {
        best = {
          company,
          project,
          workspaces,
          matchedWorkspace: match.matchedWorkspace,
          score: match.score,
          matchReason: match.matchReason,
        };
      }
    }
    if (best?.score === 1000) break;
  }

  // If no repo matched, still return the first company & its agents so the user can pick a project or chat.
  const activeCompany = best?.company || companiesToSearch[0] || null;
  if (!activeCompany) {
    return {
      localRepo,
      company: null,
      project: null,
      matchedWorkspace: null,
      matchReason: null,
      agents: [],
      allCompanyAgents: [],
      hasExplicitProjectAgents: false,
      tasks: [],
      allProjects,
    };
  }

  const [companyAgents, timeline, projectIssues, accessMembers] = await Promise.all([
    client.listAgents(activeCompany.id, options.signal),
    best?.project
      ? client.getProjectChatTimeline(best.project.id, { limit: 25, signal: options.signal }).catch(() => ({ lanes: [], entries: [] }))
      : Promise.resolve({ lanes: [], entries: [] }),
    best?.project
      ? client.listProjectIssues(activeCompany.id, best.project.id, options.signal)
      : Promise.resolve([]),
    best?.project
      ? client.listProjectAccessMembers(best.project.id, options.signal)
      : Promise.resolve([]),
  ]);

  const ranked = rankRepoAgents({
    project: best?.project || null,
    companyAgents,
    timelineLanes: timeline?.lanes || [],
    projectIssues,
    accessMembers,
  });

  const openTasks = projectIssues
    .filter((issue) => !issue.conversationAgentId && issue.status !== "done" && issue.status !== "cancelled")
    .slice(0, 20)
    .map((issue) => ({
      id: issue.id,
      identifier: issue.identifier || null,
      title: issue.title || "Untitled task",
      status: issue.status || "todo",
      assigneeAgentId: issue.assigneeAgentId || null,
    }));

  return {
    localRepo,
    company: activeCompany,
    project: best?.project || null,
    matchedWorkspace: best?.matchedWorkspace || null,
    matchReason: best?.matchReason || null,
    agents: ranked.agents,
    allCompanyAgents: ranked.allCompanyAgents,
    hasExplicitProjectAgents: ranked.hasExplicitProjectAgents,
    tasks: openTasks,
    lanes: timeline?.lanes || [],
    allProjects,
  };
}
