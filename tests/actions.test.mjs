// Site actions, run through the real runtime with a scripted model.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { DeckStore, verifyRecord } from "../js/deck-store.js";
import { DEMOS } from "../js/demos.js";
import { LiveDeck } from "../js/live.js";
import { playDemo } from "../js/replay.js";
import { PEER_SITES } from "../js/presets.js";
import { ActionRegistry } from "../runtime/actions.js";
import { Engine } from "../runtime/engine.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { registerActions as registerBridge } from "../bridge/bridge-actions.js";
import { siteActions } from "../site-actions.js";

const BASE = "http://localhost:8080";
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const config = await readJson("../yui_deck.network.json");
const manifest = await readJson("../agent-manifest.json");
const judgement = { role: "judge", headline: "Test demand first", points: ["Payment is unproven"], score: 60, verdict: "revise", confidence: 70, evidence: 50, risks: ["No sales"], next_steps: ["Sell one"] };

// The published network on the real engine. script(messages, tools) plays the model.
function liveDeck({ script, askConsent = async () => "decline", askLock = async () => false }) {
  const deck = new DeckStore();
  const engine = new Engine({ originUrl: BASE, byokKey: "demo" });
  const requests = [];
  const llm = {
    baseUrl: "https://openrouter.ai/api/v1",
    async chat({ messages, tools }) {
      requests.push(JSON.stringify({ messages, tools }));
      const next = script({ messages, names: tools.map((tool) => tool.function.name), system: messages[0].content });
      if (typeof next === "string") return { content: next, toolCalls: [] };
      return { content: "", toolCalls: [{ id: `c${requests.length}`, type: "function", function: { name: next.name, arguments: JSON.stringify(next.args) } }] };
    },
  };
  engine.top = { network: new AgentNetwork(config, "yui_deck"), base: BASE, manifest, llm };
  engine.userRouter = { baseUrl: llm.baseUrl, mock: false };
  for (const action of siteActions(deck)) engine.actions.register({ base: BASE, network: "yui_deck" }, action);
  const live = new LiveDeck({ engine, deck, askConsent, askLock });
  live.attach();
  return { deck, engine, live, requests };
}

const callOnce = (name, args) => ({ messages }) => (messages.at(-1).role === "tool" ? `Result: ${messages.at(-1).content}` : { name, args });

test("roles run as agents, fill their lanes and set the scorecard", async () => {
  const { deck, engine } = liveDeck({
    script: ({ messages, system }) => {
      if (messages.at(-1).role === "tool") return system.startsWith("You are the moderator") ? "Verdict: revise" : "Recorded.";
      return system.startsWith("You are the moderator") ? { name: "judge", args: { request: "Quit?" } } : { name: "website_record_role_position", args: judgement };
    },
  });
  assert.equal((await engine.runTurn("Should I quit?")).text, "Verdict: revise");
  assert.equal(deck.question, "Should I quit?");
  assert.equal(deck.scorecard.verdict, "revise");
  assert.equal(deck.lane("judge").status, "done");
  assert.equal(deck.lane("critic").status, "idle");
  assert.equal(deck.running, false);
});

test("reads change nothing, and a refusal changes nothing", () => {
  const deck = new DeckStore();
  deck.newDecision("Move house?");
  const actions = Object.fromEntries(siteActions(deck).map((action) => [action.name, action]));
  const before = deck.version;
  for (const name of ["get_deck_state", "get_decision_scorecard", "get_privacy_audit"]) {
    assert.equal(actions[name].effect, "read");
    actions[name].execute({});
  }
  const { verdict, ...noVerdict } = judgement;
  assert.equal(actions.record_role_position.execute(noVerdict).field, "verdict");
  assert.equal(actions.save_decision_note.execute({ text: "   " }).ok, false);
  assert.equal(deck.version, before);
  assert.equal(actions.save_decision_note.execute({ text: "Under $500", kind: "constraint" }).note.kind, "constraint");
});

test("cancelling the lock writes nothing", async () => {
  for (const askLock of [async () => false, async () => undefined, async () => { throw new Error("closed"); }]) {
    const { deck, engine } = liveDeck({ script: callOnce("website_lock_final_decision", { verdict: "go", rationale: "Because" }), askLock });
    const result = await engine.runTurn("Lock it");
    assert.match(result.text, /"status":"cancelled"/);
    assert.deepEqual(deck.archive, []);
    assert.equal(deck.locked, null);
  }
});

test("a confirmed lock makes one record whose fingerprint shows tampering", async () => {
  const { deck, engine } = liveDeck({ script: callOnce("website_lock_final_decision", { verdict: "go", rationale: "Because" }), askLock: async () => true });
  assert.match((await engine.runTurn("Lock it")).text, /"ok":true/);
  assert.equal(deck.archive.length, 1);
  assert.equal(await verifyRecord(deck.archive[0]), true);
  assert.equal(await verifyRecord({ ...deck.archive[0], verdict: "hold" }), false);
  assert.equal(deck.recordPosition(judgement).ok, false);
});

test("the lock action refuses without a fresh, matching confirmation", async () => {
  const deck = new DeckStore();
  deck.newDecision("Move house?");
  const args = { verdict: "go", rationale: "Because" };
  const lock = siteActions(deck).find((action) => action.name === "lock_final_decision");
  assert.equal(lock.effect, "irreversible");
  assert.equal((await lock.execute(args)).ok, false);
  deck.approveLock(deck.checkLock(args).preview);
  deck.saveNote({ text: "Changed after the dialog opened" });
  assert.match((await lock.execute(args)).reason, /changed/);
  assert.deepEqual(deck.archive, []);
});

test("private values never reach the model, state reads, records or the log", async () => {
  const { deck, engine, requests } = liveDeck({ script: callOnce("website_get_privacy_audit", {}), askLock: async () => true });
  await engine.runTurn("What is private?");
  const args = { verdict: "go", rationale: "Because" };
  deck.approveLock(deck.checkLock(args).preview);
  const { record } = await deck.lockDecision(args);
  const seen = requests.join() + JSON.stringify([deck.getState(), deck.getScorecard(), deck.getPrivacyAudit(), record, deck.audit]);
  for (const [name, value] of Object.entries(deck.privateContext)) {
    if (name === "decision_category" || name === "risk_tolerance") continue;
    assert.equal(seen.includes(value), false, name);
  }
  const fakeKey = ["sk", "or", "v1", "abcdefabcdef"].join("-");
  deck.log({ type: "tool", decision: "Done", detail: `key ${fakeKey}` });
  deck.newDecision(`Use ${fakeKey}?`);
  assert.equal(JSON.stringify([deck.audit, deck.question]).includes(fakeKey), false);
});

test("a partner call that is declined, unanswered or leaking contacts nobody", async () => {
  const realFetch = globalThis.fetch;
  const contacted = [];
  globalThis.fetch = async (url) => {
    contacted.push(String(url));
    throw new Error("offline test");
  };
  try {
    let asked = 0;
    const run = (askConsent, request = "Is this fair?") => liveDeck({ script: callOnce("counterweight_guard", { request }), askConsent }).engine.runTurn("Check it");
    for (const answer of ["decline", undefined, "", true, "always", "Allow"]) {
      assert.match((await run(async () => { asked += 1; return answer; })).text, /user declined/i);
    }
    assert.equal(asked, 6);
    const values = new DeckStore().privateContext;
    await run(async () => { asked += 1; return "allow"; }, `My budget is ${values.private_budget}`);
    assert.equal(asked, 6, "a leaking request is refused before the card opens");
    assert.deepEqual(contacted, []);
    await run(async () => "allow");
    assert.equal(contacted[0], `${PEER_SITES[0].origin}/agent-manifest.json`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the bridge shares three reads, and nothing of the visitor's", async () => {
  const registry = new ActionRegistry();
  const scope = { base: `${BASE}/bridge`, network: "yui_deck" };
  registerBridge({ register: (definition) => registry.register(scope, definition) });
  const entries = [...registry.entries.values()];
  assert.deepEqual(entries.map((entry) => entry.name), ["get_deck_state", "get_decision_scorecard", "get_privacy_audit"]);
  for (const entry of entries) {
    assert.equal(entry.effect, "read");
    assert.equal(entry.availability, "bridge");
    assert.deepEqual(entry.callerOrigins, ["*"]);
    const [receipt] = await registry.execute([{ entry, args: {} }], async () => true, "t");
    assert.equal(receipt.status, "succeeded");
  }
  // The bridge shares an origin with the page's storage, so its code must not touch it.
  for (const file of ["../bridge/bridge-actions.js", "../js/public-view.js"]) {
    assert.doesNotMatch(await readFile(new URL(file, import.meta.url), "utf8"), /localStorage|sessionStorage|deck\.js|new DeckStore/);
  }
});

test("a replay ends locked only after a yes, and never saves to storage", async () => {
  for (const [consent, lock] of [["allow", true], ["decline", false]]) {
    const saved = new Map();
    const deck = new DeckStore({ storage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) } });
    await playDemo(deck, DEMOS[0], { wait: async () => {}, askConsent: async () => consent, askLock: async () => lock });
    assert.equal(deck.scorecard.verdict, DEMOS[0].judge.verdict);
    assert.equal(deck.archive.length, lock ? 1 : 0);
    assert.equal(Boolean(deck.lane(PEER_SITES[0].url)), consent === "allow");
    assert.equal(deck.audit.every((entry) => entry.simulated), true);
    if (lock) assert.deepEqual(JSON.parse(saved.get("yuideck-archive-v1")), []);
  }
});

test("stopping a replay at a question changes nothing more", async () => {
  const deck = new DeckStore();
  const stop = new AbortController();
  const playing = playDemo(deck, DEMOS[1], { signal: stop.signal, wait: async () => {}, askLock: async () => true, askConsent: async () => { stop.abort(new Error("stopped")); return "decline"; } });
  await assert.rejects(playing, /stopped/);
  assert.deepEqual(deck.audit, []);
  assert.equal(deck.scorecard, null);
});
