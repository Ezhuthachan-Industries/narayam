import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_NARAYAM_API_URL = "http://127.0.0.1:3100";
export const LOCAL_OPERATOR_HEADER = "x-paperclip-local-operator";
export const LOCAL_OPERATOR_SOCKET_PARAM = "operator";
const BROWSER_TOKEN_PURPOSE = "paperclip-local-operator-browser-v1";
const KEY_BYTES = 32;

export function normalizeApiUrl(rawUrl) {
  const value = typeof rawUrl === "string" && rawUrl.trim() ? rawUrl.trim() : DEFAULT_NARAYAM_API_URL;
  return value.replace(/\/+$/, "").replace(/\/api$/i, "");
}

function expandHome(rawPath) {
  if (!rawPath) return rawPath;
  if (rawPath === "~") return os.homedir();
  if (rawPath.startsWith("~/")) return path.join(os.homedir(), rawPath.slice(2));
  return rawPath;
}

function readLocalOperatorTokenFromFile(keyPath) {
  try {
    if (!fs.existsSync(keyPath)) return null;
    const raw = fs.readFileSync(keyPath, "utf8").trim();
    const key = Buffer.from(raw, "base64url");
    if (key.length !== KEY_BYTES) return null;
    const sig = createHmac("sha256", key).update(BROWSER_TOKEN_PURPOSE).digest("base64url");
    return `v1.${sig}`;
  } catch {
    return null;
  }
}

function candidatePaperclipHomes(explicitHome) {
  const candidates = [];
  if (explicitHome?.trim()) candidates.push(path.resolve(expandHome(explicitHome.trim())));
  if (process.env.PAPERCLIP_HOME?.trim()) {
    candidates.push(path.resolve(expandHome(process.env.PAPERCLIP_HOME.trim())));
  }
  if (process.env.NARAYAM_HOME?.trim()) {
    candidates.push(path.resolve(expandHome(process.env.NARAYAM_HOME.trim())));
  }
  candidates.push(path.join(os.homedir(), "Github", "narayam-config", "data"));
  candidates.push(path.join(os.homedir(), ".paperclip"));
  return [...new Set(candidates)];
}

export function discoverLocalOperatorToken(options = {}) {
  if (options.localOperatorToken?.trim()) return options.localOperatorToken.trim();
  const instanceId = options.instanceId?.trim() || process.env.PAPERCLIP_INSTANCE_ID?.trim() || "default";

  for (const homeDir of candidatePaperclipHomes(options.paperclipHome)) {
    const keyPaths = [
      path.join(homeDir, "instances", instanceId, "secrets", "local-operator.key"),
      path.join(homeDir, "secrets", "local-operator.key"),
    ];
    for (const keyPath of keyPaths) {
      const token = readLocalOperatorTokenFromFile(keyPath);
      if (token) return token;
    }
  }
  return null;
}

export function discoverStoredBoardToken(apiUrl, options = {}) {
  const normalizedBase = normalizeApiUrl(apiUrl);
  const storePaths = [];
  if (options.authStorePath?.trim()) {
    storePaths.push(path.resolve(expandHome(options.authStorePath.trim())));
  }
  if (process.env.PAPERCLIP_AUTH_STORE?.trim()) {
    storePaths.push(path.resolve(expandHome(process.env.PAPERCLIP_AUTH_STORE.trim())));
  }
  for (const homeDir of candidatePaperclipHomes(options.paperclipHome)) {
    storePaths.push(path.join(homeDir, "cli-auth.json"));
    storePaths.push(path.join(homeDir, "auth.json"));
  }

  for (const storePath of [...new Set(storePaths)]) {
    try {
      if (!fs.existsSync(storePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
      const creds = parsed?.credentials;
      if (!creds || typeof creds !== "object") continue;
      const direct = creds[normalizedBase];
      if (direct && typeof direct.token === "string" && direct.token.trim()) {
        return direct.token.trim();
      }
      // Match localhost <-> 127.0.0.1 equivalence for local setups
      const altBase = normalizedBase.includes("127.0.0.1")
        ? normalizedBase.replace("127.0.0.1", "localhost")
        : normalizedBase.replace("localhost", "127.0.0.1");
      const alt = creds[altBase];
      if (alt && typeof alt.token === "string" && alt.token.trim()) {
        return alt.token.trim();
      }
    } catch {
      // Ignore unreadable/malformed store files and continue searching
    }
  }
  return null;
}

/**
 * Resolves Narayam connection settings and authentication headers/tokens.
 * Priority:
 * 1. Explicit options (`apiUrl`, `apiKey`, `localOperatorToken`)
 * 2. Environment variables (`NARAYAM_API_URL`, `PAPERCLIP_API_URL`, `NARAYAM_API_KEY`, `PAPERCLIP_API_KEY`)
 * 3. Stored CLI board token (`cli-auth.json`)
 * 4. Local operator HMAC token (`secrets/local-operator.key`)
 */
export function resolveNarayamAuth(options = {}) {
  const apiUrl = normalizeApiUrl(
    options.apiUrl ||
      process.env.NARAYAM_API_URL ||
      process.env.PAPERCLIP_API_URL ||
      DEFAULT_NARAYAM_API_URL,
  );

  const explicitApiKey =
    options.apiKey?.trim() ||
    process.env.NARAYAM_API_KEY?.trim() ||
    process.env.PAPERCLIP_API_KEY?.trim() ||
    null;

  const storedBoardToken = explicitApiKey ? null : discoverStoredBoardToken(apiUrl, options);
  const bearerToken = explicitApiKey || storedBoardToken || null;
  const localOperatorToken = discoverLocalOperatorToken(options);

  const companyId =
    options.companyId?.trim() ||
    process.env.NARAYAM_COMPANY_ID?.trim() ||
    process.env.PAPERCLIP_COMPANY_ID?.trim() ||
    null;

  return {
    apiUrl,
    bearerToken,
    localOperatorToken,
    companyId,
  };
}

export function buildAuthHeaders(auth, extraHeaders = {}) {
  const headers = {
    accept: "application/json",
    ...extraHeaders,
  };
  if (auth.bearerToken) {
    headers.authorization = `Bearer ${auth.bearerToken}`;
  }
  if (auth.localOperatorToken) {
    headers[LOCAL_OPERATOR_HEADER] = auth.localOperatorToken;
  }
  return headers;
}
