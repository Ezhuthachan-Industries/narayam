import pc from "picocolors";

const PAPERCLIP_ART = [
  "███╗   ██╗ █████╗ ██████╗  █████╗ ██╗   ██╗ █████╗ ███╗   ███╗",
  "████╗  ██║██╔══██╗██╔══██╗██╔══██╗╚██╗ ██╔╝██╔══██╗████╗ ████║",
  "██╔██╗ ██║███████║██████╔╝███████║ ╚████╔╝ ███████║██╔████╔██║",
  "██║╚██╗██║██╔══██║██╔══██╗██╔══██║  ╚██╔╝  ██╔══██║██║╚██╔╝██║",
  "██║ ╚████║██║  ██║██║  ██║██║  ██║   ██║   ██║  ██║██║ ╚═╝ ██║",
  "╚═╝  ╚═══╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚═╝     ╚═╝",
] as const;

const TAGLINE = "Narayam — Ezhuthachan Industries AI agent orchestrator";

export function printPaperclipCliBanner(): void {
  const lines = [
    "",
    ...PAPERCLIP_ART.map((line) => pc.cyan(line)),
    pc.blue("  ───────────────────────────────────────────────────────"),
    pc.bold(pc.white(`  ${TAGLINE}`)),
    "",
  ];

  console.log(lines.join("\n"));
}
