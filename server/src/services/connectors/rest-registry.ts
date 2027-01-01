import { createRequire } from "node:module";
import type { ToolRiskLevel } from "@paperclipai/shared";

type Connection = { transport: string; config?: Record<string, unknown> };
type CatalogEntry = { toolName: string; versionHash: string; schemaHash: string | null; riskLevel: string };
type Request = (url: string, init: RequestInit) => Promise<Response>;

export interface RestConnector {
  sourceTemplateKey: string;
  name: string;
  matches(connection: Connection): boolean;
  tools: Array<{
    name: string;
    title?: string | null;
    description?: string | null;
    inputSchema?: Record<string, unknown>;
    annotations?: Record<string, unknown>;
  }>;
  risk(name: string): ToolRiskLevel;
  isCurrent(entry: CatalogEntry): boolean;
  client(
    connection: Connection,
    headers: Record<string, string>,
    request: Request,
    signal?: AbortSignal,
    deadlineAt?: number,
  ): {
    probe(): Promise<unknown>;
    invoke(name: string, parameters: unknown): Promise<unknown>;
  };
}

interface EagerRestRegistryModule {
  REST_CONNECTORS: readonly RestConnector[];
  restConnectorFor(connection: Connection): RestConnector | undefined;
}

const requireFromHere = createRequire(import.meta.url);
let eagerModule: EagerRestRegistryModule | null = null;

function loadEagerRegistry(): EagerRestRegistryModule {
  if (!eagerModule) {
    eagerModule = requireFromHere("./rest-registry-eager.js") as EagerRestRegistryModule;
  }
  return eagerModule;
}

/**
 * Lazy proxy over the full REST connector catalog. Importing `REST_CONNECTORS`
 * at server boot parses zero connector modules until an element or method is
 * actually accessed (preserving full compatibility with upstream callers/tests).
 */
export const REST_CONNECTORS: readonly RestConnector[] = new Proxy([] as RestConnector[], {
  get(_target, prop, receiver) {
    const actual = loadEagerRegistry().REST_CONNECTORS;
    const value = Reflect.get(actual, prop, receiver);
    return typeof value === "function" ? value.bind(actual) : value;
  },
  has(_target, prop) {
    return Reflect.has(loadEagerRegistry().REST_CONNECTORS, prop);
  },
  ownKeys() {
    return Reflect.ownKeys(loadEagerRegistry().REST_CONNECTORS);
  },
  getOwnPropertyDescriptor(_target, prop) {
    return Reflect.getOwnPropertyDescriptor(loadEagerRegistry().REST_CONNECTORS, prop);
  },
});

export function restConnectorFor(connection: Connection): RestConnector | undefined {
  // Fast-path: all reviewed REST connectors require `transport === "rest_api"`.
  // Skip loading ~150+ SaaS connector modules for non-REST connections.
  if (connection.transport !== "rest_api") {
    return undefined;
  }
  return loadEagerRegistry().restConnectorFor(connection);
}
