import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildableModules, renderManifest, target} from "../scripts/build.mjs";

const template = readFileSync(new URL("../site/manifest.template.xml", import.meta.url), "utf8");
const list = JSON.parse(readFileSync(new URL("../site/modules.json", import.meta.url), "utf8"));
const byKey = k => list.modules.find(m => m.key === k);
const controls = xml => [...xml.matchAll(/<Control [^>]*id="([^"]+)"/g)].map(m => m[1]);
const prod = {origin: "https://utensils.kolslaw.com", preview: false};

test("The Suite keeps every control and the original add-in ID", () => {
  const xml = renderManifest(template, byKey("suite"), prod);
  assert.deepEqual(controls(xml), ["ConvertChangesV2", "ConvertMenu23", "CopyMarkdownV2", "CheckStatusesV3", "ClaimStatusV3", "ConverterPaneV3", "SnippetsPaneV3", "InspectClaimsV3", "ClaimToolsV2"]);
  assert.match(xml, /<Id>57746133-6bf8-45cf-9c32-4ca32e92740e<\/Id>/);
  assert.doesNotMatch(xml, /\{\{/);
});

test("A module keeps only its own controls, name and ID", () => {
  const xml = renderManifest(template, byKey("tc-converter"), prod);
  assert.deepEqual(controls(xml), ["ConvertChangesV2", "ConvertMenu23", "CopyMarkdownV2", "CheckStatusesV3", "ClaimStatusV3", "ConverterPaneV3"]);
  assert.match(xml, /https:\/\/utensils\.kolslaw\.com\/word\/converter\.html/);
  assert.match(xml, /<DisplayName DefaultValue="Kolslaw TC Converter" \/>/);
  assert.match(xml, /<Id>ac02ec34-b4cc-4834-b88a-bb13b5fdcb2c<\/Id>/);
  assert.match(xml, /https:\/\/utensils\.kolslaw\.com\/word\/commands\.html/);
});

test("The Snippet Inserter module has its own pane, name and description", () => {
  const xml = renderManifest(template, byKey("snippets"), prod);
  assert.deepEqual(controls(xml), ["SnippetsPaneV3"]);
  assert.match(xml, /https:\/\/utensils\.kolslaw\.com\/word\/snippets\.html/);
  assert.match(xml, /<DisplayName DefaultValue="Kolslaw Snippet Inserter" \/>/);
  assert.match(xml, /<Description DefaultValue="Insert snippets from/);
  assert.match(renderManifest(template, byKey("suite"), prod), /<Description DefaultValue="Convert tracked changes/);
  assert.doesNotMatch(xml, /\{\{/);
});

test("The Claim Inspector module has only its issues pane", () => {
  const xml = renderManifest(template, byKey("claim-inspector"), prod);
  assert.deepEqual(controls(xml), ["InspectClaimsV3"]);
  assert.match(xml, /https:\/\/utensils\.kolslaw\.com\/word\/inspector\.html/);
  assert.match(xml, /<DisplayName DefaultValue="Kolslaw Claim Inspector" \/>/);
  assert.match(xml, /<Description DefaultValue="Find antecedent basis/);
  assert.doesNotMatch(xml, /\{\{/);
});

test("Every buildable module has unique production and preview IDs", () => {
  const ids = buildableModules(list).flatMap(m => [m.id, m.previewId]);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => /^[0-9a-f-]{36}$/.test(id)));
});

test("Planned modules with no controls are not built", () => {
  assert.deepEqual(buildableModules(list).map(m => m.key), ["suite", "tc-converter", "claim-inspector", "snippets"]);
});

test("Unknown control ids are rejected", () => {
  assert.throws(() => renderManifest(template, {...byKey("tc-converter"), controls: ["Nope"]}, prod), /unknown controls: Nope/);
});

test("Previews use preview IDs and must be HTTPS Netlify URLs", () => {
  const where = target({CONTEXT: "deploy-preview", DEPLOY_PRIME_URL: "https://deploy-preview-3--kolslaw-utensils.netlify.app"});
  assert.deepEqual(where, {origin: "https://deploy-preview-3--kolslaw-utensils.netlify.app", preview: true});
  assert.match(renderManifest(template, byKey("claim-inspector"), where), /<Id>0c852b94-2f8a-4438-a8a4-18a699459094<\/Id>/);
  assert.throws(() => target({CONTEXT: "deploy-preview", DEPLOY_PRIME_URL: "http://example.com"}), /HTTPS/);
  assert.equal(target({CONTEXT: "production"}).origin, "https://utensils.kolslaw.com");
});

test("Add-in pages resolve their files under /word/, not the old kolslaw.com path", () => {
  for (const page of ["tools", "settings", "dialog", "commands", "snippets", "inspector"]) {
    const html = readFileSync(new URL(`../word/${page}.html`, import.meta.url), "utf8");
    assert.match(html, /<base href="\/word\/">/, page);
    assert.doesNotMatch(html, /assets\/word-addin/, page);
  }
});

test("TC Converter uses its own app icon; other modules keep the Kolslaw mark", () => {
  const tc = renderManifest(template, byKey("tc-converter"), prod);
  assert.match(tc, /<IconUrl DefaultValue="https:\/\/utensils\.kolslaw\.com\/word\/icon-tcapp-32\.png" \/>/);
  assert.match(tc, /<HighResolutionIconUrl DefaultValue="https:\/\/utensils\.kolslaw\.com\/word\/icon-tcapp-80\.png" \/>/);
  assert.doesNotMatch(tc, /\/word\/icon-(16|32|80)\.png/);
  assert.match(renderManifest(template, byKey("suite"), prod), /\/word\/icon-32\.png/);
});
