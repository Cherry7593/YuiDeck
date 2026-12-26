// The published files: network, manifest, links and privacy rules.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { DEMOS } from "../js/demos.js";
import { wideRules } from "../js/external-agent.js";
import { MODEL_PRESETS, OPENROUTER_ROUTER, PEER_SITES } from "../js/presets.js";
import { PARTNER_RULE, SAMPLE_CONTEXT, holdsKey } from "../js/privacy.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { siteActions } from "../site-actions.js";
import { DeckStore } from "../js/deck-store.js";

const root = new URL("../", import.meta.url);
const text = (path) => readFile(new URL(path, root), "utf8");
const json = async (path) => JSON.parse(await text(path));
const config = await json("yui_deck.network.json");
const manifest = await json("agent-manifest.json");
const agent = (name) => config.tools.find((tool) => tool.name === name);

test("the network is valid and the moderator leads the three roles", () => {
  const network = new AgentNetwork(config, "yui_deck");
  assert.deepEqual(validateNetwork(network).errors, []);
  assert.equal(network.findFrontMan(), "decision_moderator");
  assert.equal(manifest.networks[0].front_man, "decision_moderator");
  assert.deepEqual(agent("decision_moderator").tools.slice(0, 3), ["advocate", "critic", "judge"]);
  assert.deepEqual(config.tools.filter((tool) => tool.instructions).map((tool) => tool.name), ["decision_moderator", "advocate", "critic", "judge"]);
});

test("every website tool is in the manifest and registered by the page", () => {
  const registered = siteActions(new DeckStore()).map((action) => action.name).sort();
  assert.deepEqual([...manifest.actions.agentTools].sort(), registered);
  const listed = new Set(config.tools.flatMap((tool) => tool.tools || []).filter((name) => String(name).startsWith("website_")));
  assert.deepEqual([...listed].map((name) => name.replace("website_", "")).sort(), registered);
});

test("OpenRouter is the default route, and no key is published", async () => {
  assert.equal(manifest.llm_router.base_url, OPENROUTER_ROUTER);
  assert.equal(manifest.llm_router.byok_router, OPENROUTER_ROUTER);
  assert.equal(manifest.llm_router.mock, false);
  assert.equal(config.llm_config.model_name, MODEL_PRESETS[0].id);
  const own = ["agent-manifest.json", "links.json", "yui_deck.hocon", "yui_deck.network.json", "site-actions.js", "index.html", "styles.css", "README.md", "docs/submission-notes.md", "bridge/bridge-actions.js", "bridge/agent-manifest.json"];
  for (const file of [...own, ...(await readdir(new URL("js/", root))).map((name) => `js/${name}`)]) {
    assert.equal(holdsKey(await text(file)), false, `${file} holds something shaped like a key`);
  }
});

test("sly_data rules name every field, and the page shows the published rule", () => {
  assert.deepEqual(wideRules(config), []);
  const { allow } = agent("decision_moderator");
  assert.deepEqual(allow.to_downstream.sly_data, { ...PARTNER_RULE });
  for (const direction of ["from_downstream", "to_upstream"]) assert.deepEqual(allow[direction].sly_data, ["review_reference"]);
  assert.deepEqual(SAMPLE_CONTEXT.map(({ name }) => name).sort(), Object.keys(PARTNER_RULE).sort());
});

test("outside sites match in the network, the policy, the links and the page", async () => {
  const urls = PEER_SITES.map((site) => site.url).sort();
  assert.deepEqual(agent("decision_moderator").tools.filter((tool) => tool.startsWith("https://")).sort(), urls);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.deepEqual([...manifest.allowed_peers].sort(), PEER_SITES.map((site) => site.origin).sort());
  assert.deepEqual(Object.values((await json("links.json")).networks.yui_deck).sort(), urls);
  for (const site of PEER_SITES) assert.equal(config.link_labels[site.url], site.name);
});

test("the page keeps its assistant open to the official check and to Trusted Types", async () => {
  const html = await text("index.html");
  for (const slot of ["header", "settings", "chat", "agents"]) assert.match(html, new RegExp(`data-ns-slot="${slot}"`));
  assert.match(html, /require-trusted-types-for 'script'/);
  for (const name of await readdir(new URL("js/", root))) {
    const code = await text(`js/${name}`);
    assert.doesNotMatch(code, /innerHTML|insertAdjacentHTML|attachShadow|\beval\(|document\.write/, name);
  }
});

test("the settings and chat controls the official check uses are never hidden", async () => {
  const css = (await text("styles.css")).replace(/\/\*[\s\S]*?\*\//g, "");
  const hiding = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /display:\s*none|visibility:\s*hidden|opacity:\s*0(?![.\d])/.test(body));
  assert.ok(hiding.length > 0);
  for (const [, selector] of hiding) {
    assert.doesNotMatch(selector, /#ns-(key|apply|input|send|connect-)|ns-action|ns-start-actions|ns-inputbar|ns-settings(-body)?\s*(,|$)/, selector.trim());
  }
  const html = await text("index.html");
  const app = html.slice(html.indexOf('id="agent-app"'), html.indexOf("</aside>"));
  for (const slot of ["header", "settings", "chat", "agents"]) assert.match(app, new RegExp(`<div data-ns-slot="${slot}"></div>`));
});

test("the tools are tabs with one open panel, and the top bar reaches the right ones", async () => {
  const html = await text("index.html");
  const tabs = [...html.matchAll(/role="tab" id="([^"]+)" aria-controls="([^"]+)" aria-selected="([^"]+)"/g)];
  const panels = [...html.matchAll(/role="tabpanel" id="([^"]+)" aria-labelledby="([^"]+)"( hidden)?/g)];
  assert.deepEqual(tabs.map(([, id, panel]) => [panel, id]), panels.map(([, id, tab]) => [id, tab]));
  assert.deepEqual(panels.filter(([, , , hidden]) => !hidden).map(([, id]) => id), ["peers"]);
  assert.deepEqual(tabs.filter(([, , , selected]) => selected === "true").map(([, , panel]) => panel), ["peers"]);
  assert.deepEqual([...html.matchAll(/data-open-tab="([^"]+)"/g)].map(([, id]) => id), ["privacy", "peers"]);
});

test("each demo passes the same rules as a live debate", () => {
  for (const demo of DEMOS) {
    const store = new DeckStore();
    store.newDecision(demo.question, "replay");
    for (const role of ["advocate", "critic", "judge"]) {
      const { thoughts, ...position } = demo[role];
      assert.equal(store.recordPosition({ role, ...position }).ok, true, `${demo.id} ${role}`);
    }
    assert.equal(store.checkLock({ verdict: demo.judge.verdict, rationale: demo.rationale }).ok, true);
  }
});
