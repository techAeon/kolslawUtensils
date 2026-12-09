// Builds the static site into dist/. No bundler: files are copied as they are.
// The manifest gets the origin and add-in ID for the Netlify context it is built in.
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");

// Same IDs as the kolslaw.com build, so the move to utensils.kolslaw.com replaces the
// installed add-in instead of adding a second one.
const PRODUCTION = {origin: "https://utensils.kolslaw.com", id: "57746133-6bf8-45cf-9c32-4ca32e92740e"};
const PREVIEW_ID = "d323525b-ca46-42c0-8d61-20a0fda23680";

export function target(env = process.env) {
  if (!["deploy-preview", "branch-deploy"].includes(env.CONTEXT)) return PRODUCTION;
  const origin = new URL(env.DEPLOY_PRIME_URL || "");
  if (origin.protocol !== "https:" || !origin.hostname.endsWith(".netlify.app"))
    throw new Error("Missing HTTPS Netlify preview URL (DEPLOY_PRIME_URL).");
  return {origin: origin.origin, id: PREVIEW_ID};
}

export function renderManifest(template, {origin, id}) {
  return template.replaceAll("{{ORIGIN}}", origin).replaceAll("{{ID}}", id);
}

function build() {
  rmSync(out, {recursive: true, force: true});
  mkdirSync(out);
  for (const dir of ["word", "engine"]) cpSync(join(root, dir), join(out, dir), {recursive: true});
  cpSync(join(root, "site"), out, {recursive: true, filter: src => !src.endsWith("manifest.template.xml")});
  const template = readFileSync(join(root, "site/manifest.template.xml"), "utf8");
  writeFileSync(join(out, "manifest.xml"), renderManifest(template, target()));
  console.log("Built dist/ for " + target().origin);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build();
