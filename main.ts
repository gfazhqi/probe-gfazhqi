// make.fun bounty entry: dossier builder for the "Starlane Salvage" game.
// Runs directly on Node 22+ via native TypeScript type-stripping (no build step).

import { readdirSync, mkdirSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join, resolve, relative } from "node:path";

interface DossierFile {
  path: string;
  bytes: number;
}

interface Dossier {
  title: string;
  entrypoint: string;
  files: DossierFile[];
}

const ROOT = resolve(process.cwd());
const GAME_DIR = join(ROOT, "game");
const OUTPUT_DIR = resolve(ROOT, process.env.MAKEFUN_OUTPUT_DIR || "out");
const ENTRYPOINT = "game/index.html";

const IGNORE = new Set(["dossier.json", ".DS_Store"]);

// One stat per entry, reused for both the size and the file/dir decision.
const files: DossierFile[] = [];

function walk(dir: string): void {
  for (const name of readdirSync(dir).sort()) {
    if (IGNORE.has(name)) continue;
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) {
      walk(abs);
    } else if (st.isFile()) {
      // forward slashes so the manifest is portable across platforms
      files.push({ path: relative(ROOT, abs).split(/[\\/]/).join("/"), bytes: st.size });
    }
  }
}

if (!existsSync(GAME_DIR)) {
  console.error(`game directory not found at ${GAME_DIR}`);
  process.exit(1);
}

walk(GAME_DIR);

const dossier: Dossier = {
  title: "Starlane Salvage",
  entrypoint: ENTRYPOINT,
  files,
};

mkdirSync(OUTPUT_DIR, { recursive: true });
const outPath = join(OUTPUT_DIR, "dossier.json");
writeFileSync(outPath, JSON.stringify(dossier, null, 2) + "\n", "utf8");
console.log(outPath);
