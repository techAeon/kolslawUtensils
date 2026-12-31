// Builds the static site into dist/. No bundler: files are copied as they are.
// The manifest gets the origin and add-in ID for the Netlify context it is built in.
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {filesIn, zip} from "./zip.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");

const PRODUCTION_ORIGIN = "https://utensils.kolslaw.com";
const DEFAULT_DESCRIPTION = "Convert tracked changes and prepare, compare, and review claim sets.";

// Production keeps each module's own ID. The Suite keeps the ID of the kolslaw.com build,
// so moving to utensils.kolslaw.com replaces the installed add-in instead of adding a second one.
// Netlify previews use separate IDs so a preview can sit beside the released add-in.
export function target(env = process.env) {
  if (!["deploy-preview", "branch-deploy"].includes(env.CONTEXT)) return {origin: PRODUCTION_ORIGIN, preview: false};
  const origin = new URL(env.DEPLOY_PRIME_URL || "");
  if (origin.protocol !== "https:" || !origin.hostname.endsWith(".netlify.app"))
    throw new Error("Missing HTTPS Netlify preview URL (DEPLOY_PRIME_URL).");
  return {origin: origin.origin, preview: true};
}

export function buildableModules(list) {
  return list.modules.filter(m => m.controls === "all" || m.controls.length > 0);
}

// Keeps only the ribbon controls the module lists. Controls are not nested in the template.
export function renderManifest(template, module, {origin, preview}) {
  let xml = template;
  if (module.controls !== "all") {
    const keep = new Set(module.controls);
    const found = new Set();
    xml = xml.replace(/[ \t]*<Control [^>]*id="([^"]+)"[\s\S]*?<\/Control>\n?/g, (block, id) => {
      found.add(id);
      return keep.has(id) ? block : "";
    });
    const missing = module.controls.filter(id => !found.has(id));
    if (missing.length) throw new Error(module.key + " lists unknown controls: " + missing.join(", "));
  }
  // A module with its own app icon swaps the Kolslaw mark (icon-16/32/80.png) for word/icon-<icon>-*.png.
  if (module.icon) xml = xml.replace(/\/word\/icon-(16|32|80)\.png/g, `/word/icon-${module.icon}-$1.png`);
  return xml.replaceAll("{{ORIGIN}}", origin).replaceAll("{{ID}}", preview ? module.previewId : module.id)
    .replaceAll("{{NAME}}", module.name).replaceAll("{{GROUP}}", module.group)
    .replaceAll("{{DESCRIPTION}}", module.description || DEFAULT_DESCRIPTION);
}

function build() {
  rmSync(out, {recursive: true, force: true});
  mkdirSync(out);
  for (const dir of ["word", "engine"]) cpSync(join(root, dir), join(out, dir), {recursive: true});
  cpSync(join(root, "site"), out, {recursive: true, filter: src => !/manifest\.template\.xml$|modules\.json$/.test(src)});
  // The Chrome extensions are offered as downloads: one folder each to unzip and load.
  for (const name of ["filing-logger", "filing-checklist"])
    writeFileSync(join(out, `${name}/kolslaw-${name}.zip`), zip(filesIn(join(root, name, "extension"), `kolslaw-${name}/`)));
  const template = readFileSync(join(root, "site/manifest.template.xml"), "utf8");
  const list = JSON.parse(readFileSync(join(root, "site/modules.json"), "utf8"));
  const where = target();
  for (const module of buildableModules(list)) {
    const file = join(out, module.file);
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, renderManifest(template, module, where));
  }
  console.log("Built dist/ for " + where.origin + ": " + buildableModules(list).map(m => m.key).join(", "));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build();
