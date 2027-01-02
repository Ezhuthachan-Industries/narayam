#!/usr/bin/env node
import { NarayamAcpServer } from "../src/acp-server.mjs";

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--api-url" && next) {
      opts.apiUrl = next;
      i += 1;
    } else if (arg === "--api-key" && next) {
      opts.apiKey = next;
      i += 1;
    } else if (arg === "--company-id" && next) {
      opts.companyId = next;
      i += 1;
    } else if (arg === "--paperclip-home" && next) {
      opts.paperclipHome = next;
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      process.stderr.write(
        [
          "Usage: narayam-acp [options]",
          "",
          "Agent Client Protocol (ACP v1) stdio server for Zed's Agent Panel.",
          "",
          "Options:",
          "  --api-url <url>          Narayam server URL (default: $NARAYAM_API_URL or http://127.0.0.1:3100)",
          "  --api-key <token>        Bearer token (auto-discovers CLI auth / local-operator.key if omitted)",
          "  --company-id <id>        Optional company ID or prefix filter",
          "  --paperclip-home <path>  Optional PAPERCLIP_HOME directory",
          "",
        ].join("\n"),
      );
      process.exit(0);
    }
  }
  return opts;
}

const server = new NarayamAcpServer({
  clientOptions: parseArgs(process.argv.slice(2)),
});

process.on("SIGINT", () => {
  server.stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  server.stop();
  process.exit(0);
});

server.start();
