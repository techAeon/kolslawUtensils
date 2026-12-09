#!/usr/bin/env node
// Builds or refreshes library.json for a folder of snippet .docx files.
//
//   node scripts/snippet-library.mjs <folder> [--name "Firm snippets"] [--check]
//
// Maintainers edit only the .docx files; the index is built from them (see
// engine/snippet-index.js and docs/snippet-libraries.md). Run this after a
// change, or let the GitHub Action or Netlify build run it on every upload.
// --check reports what would change and exits 1 if library.json is out of date.
// The script needs only Node 20 or later, no npm install.
import {existsSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {join, relative, sep} from "node:path";
import {pathToFileURL} from "node:url";
import {importable} from "../engine/snippet-core.js";
import {merge, readFiles} from "../engine/snippet-index.js";

export {idFromPath, merge} from "../engine/snippet-index.js";

function walk(dir, root = dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap(e => {
    if (e.name.startsWith(".") || e.name === "node_modules") return [];
    const full = join(dir, e.name);
    if (e.isDirectory()) return walk(full, root);
    return importable(e.name) ? [relative(root, full).split(sep).join("/")] : [];
  }).sort();
}

export async function build(folder, {name, today = new Date().toISOString().slice(0, 10)} = {}) {
  const indexFile = join(folder, "library.json");
  const previous = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : null;
  const {read, skipped} = await readFiles(walk(folder).map(path => ({path, bytes: new Uint8Array(readFileSync(join(folder, path)))})));
  return {indexFile, skipped, ...merge(previous, read, {name, today})};
}

async function main(argv) {
  const folder = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--name");
  if (!folder) { console.error("Usage: node scripts/snippet-library.mjs <folder> [--name \"Library name\"] [--check]"); return 2; }
  const nameAt = argv.indexOf("--name");
  const {indexFile, skipped, library, report, changed} = await build(folder, {name: nameAt >= 0 ? argv[nameAt + 1] : undefined});
  for (const s of skipped) console.warn("skipped  " + s);
  for (const [what, ids] of Object.entries(report)) for (const id of ids) console.log(what.padEnd(9) + id);
  if (argv.includes("--check")) { console.log(changed ? "library.json is out of date." : "library.json is up to date."); return changed ? 1 : 0; }
  writeFileSync(indexFile, JSON.stringify(library, null, 2) + "\n");
  console.log("Wrote " + indexFile + " with " + library.snippets.length + " snippets.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
