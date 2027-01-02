import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(here, "..");
const coreSrc = path.resolve(extRoot, "..", "narayam-ide-core", "src");
const targetDir = path.join(extRoot, "core");

fs.rmSync(targetDir, { recursive: true, force: true });
fs.cpSync(coreSrc, targetDir, { recursive: true });
console.log(`Bundled @narayam/ide-core -> ${targetDir}`);
