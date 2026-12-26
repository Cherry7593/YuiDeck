// Failures found in review, each kept from coming back.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ARCHIVE_KEY, DeckStore, verifyRecord } from "../js/deck-store.js";
import { DEMOS } from "../js/demos.js";
import { FetchGuard } from "../js/fetch-guard.js";
import { LiveDeck } from "../js/live.js";
import { PEER_SITES } from "../js/presets.js";
import { sampleValues } from "../js/privacy.js";
import { playDemo } from "../js/replay.js";
import { Engine } from "../runtime/engine.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { siteActions } from "../site-actions.js";

const BASE = "http://localhost:8080";
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const config = await readJson("../yui_deck.network.json");
const manifest = await readJson("../agent-manifest.json");
const args = { verdict: "go", rationale: "Because" };
const position = (role) => ({ role, headline: "Do it", points: ["One reason"], score: 50 });
const memory = (saved = new Map()) => ({ getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) });
const lock = (deck) => {
  deck.approveLock(deck.checkLock(args).preview);
  return deck.lockDecision(args);
};

function live(chat, askConsent = async () => "allow", guard = null) {
  const deck = new DeckStore();
  const engine = new Engine({ originUrl: BASE, byokKey: "demo" });
  engine.top = { network: new AgentNetwork(config, "yui_deck"), base: BASE, manifest, llm: { baseUrl: "https://openrouter.ai/api/v1", chat } };
  engine.userRouter = { baseUrl: "https://openrouter.ai/api/v1", mock: false };
  for (const action of siteActions(deck)) engine.actions.register({ base: BASE, network: "yui_deck" }, action);
  const liveDeck = new LiveDeck({ engine, deck, askConsent, askLock: async () => false, guard });
  liveDeck.attach();
  return { deck, engine, liveDeck };
}
const finish = async (stream) => {
  let result;
  for await (const event of stream) if (event.type === "turn.completed") result = event.result;
  return result;
};

test("the network boundary allows approved hosts only, and never a redirect", async () => {
  const sent = [];
  const blocked = [];
  const guard = new FetchGuard({ fetchImpl: async (url, options) => sent.push([String(url), options]), fixedHosts: () => new Set(["deck.example", "openrouter.ai"]), onBlock: (host) => blocked.push(host) });
  await guard.fetch("https://openrouter.ai/api/v1/models");
  await assert.rejects(guard.fetch("https://peer.example/agent-manifest.json"), /not approved/);
  guard.grant("peer.example");
  await guard.fetch("https://peer.example/agent-manifest.json", { redirect: "follow" });
  assert.equal(sent.at(-1)[1].redirect, "error");
  // The approved partner's manifest points at a file on another host.
  await assert.rejects(guard.fetch(new URL("https://elsewhere.example/net.json")), /not approved/);
  guard.revokeAll();
  await assert.rejects(guard.fetch("https://peer.example/x"), /not approved/);
  assert.deepEqual(blocked, ["peer.example", "elsewhere.example", "peer.example"]);
  assert.equal(sent.length, 2);
});

test("an approval opens one host for one message, and further sites are refused unasked", async () => {
  let asked = 0;
  const guard = new FetchGuard({ fetchImpl: fetch, fixedHosts: () => new Set() });
  const { deck, engine, liveDeck } = live(async () => ({ content: "Done", toolCalls: [] }), async () => { asked += 1; return "allow"; }, guard);
  for (const info of [{ kind: "network", peerOrigin: "third.example", peerLabel: "Counterweight Guard" }, { kind: "mcp", peerOrigin: PEER_SITES[0].host }]) {
    assert.equal(await liveDeck.consent(info), "decline");
  }
  assert.equal(asked, 0);
  assert.equal(await liveDeck.consent({ kind: "network", peerOrigin: PEER_SITES[0].host, requestText: "Fair?" }), "allow");
  assert.deepEqual([...guard.granted], [PEER_SITES[0].host]);
  await engine.runTurn("Next");
  assert.equal(guard.granted.size, 0);
  assert.equal(deck.running, false);
});

test("keys and private values typed by the visitor stop before the trace and the model", async () => {
  const seen = [];
  const { deck, engine } = live(async ({ messages }) => { seen.push(JSON.stringify(messages)); return { content: "Done", toolCalls: [] }; });
  const { internal_email: email, private_budget: budget } = sampleValues();
  const key = ["sk", "or", "v1", "abcdefabcdef"].join("-");
  await finish(engine.streamTurn(`Use ${key}, write to ${email.toUpperCase()}`));
  deck.saveNote({ text: `Budget is ${budget}` });
  deck.recordPosition({ ...position("critic"), headline: `They have ${budget}` });
  deck.savePeer({ id: "x", name: key, state: "failed", message: key });
  const { record } = await lock(deck);
  const all = JSON.stringify([seen, engine.trace.export(), engine.history, deck.getState(), deck.audit, deck.peers, record]);
  for (const secret of [key, email, email.toUpperCase(), budget]) assert.equal(all.includes(secret), false, secret);
});

test("a second message cannot start a second run", async () => {
  let release;
  const { engine } = live(() => new Promise((resolve) => { release = () => resolve({ content: "First", toolCalls: [] }); }));
  const first = finish(engine.streamTurn("Move house?"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await assert.rejects(finish(engine.streamTurn("Move house?")), /still working/);
  release();
  assert.equal((await first).text, "First");
});

test("a live run after a replay or a lock starts with a clean chat", async () => {
  const seen = [];
  const { deck, engine } = live(async ({ messages }) => { seen.push(messages.length); return { content: "Done", toolCalls: [] }; });
  await finish(engine.streamTurn("Decision A"));
  deck.newDecision(DEMOS[1].question, "replay");
  await finish(engine.streamTurn("Decision B"));
  await lock(deck);
  await finish(engine.streamTurn("Decision C"));
  assert.deepEqual(seen, [2, 2, 2]);
  assert.equal(engine.slyData.risk_tolerance, "moderate");
});

test("an agent cannot fill another role's lane", async () => {
  const judge = { ...position("judge"), verdict: "go", confidence: 90 };
  const call = (name, input) => ({ content: "", toolCalls: [{ id: "c", type: "function", function: { name, arguments: JSON.stringify(input) } }] });
  const { deck, engine } = live(async ({ messages }) => {
    if (messages.at(-1).role === "tool") return { content: "Done", toolCalls: [] };
    return messages[0].content.startsWith("You are the moderator") ? call("advocate", { request: "Move?" }) : call("website_record_role_position", judge);
  });
  await finish(engine.streamTurn("Move?"));
  assert.equal(deck.scorecard, null);
  assert.equal(deck.recordPosition(judge).ok, true, "the refusal covers that one call");
});

test("two tabs and a demo keep every stored record", async () => {
  const saved = new Map();
  const [a, b] = [new DeckStore({ storage: memory(saved) }), new DeckStore({ storage: memory(saved) })];
  for (const deck of [a, b]) {
    deck.newDecision("Move house?");
    await lock(deck);
  }
  const stored = JSON.parse(saved.get(ARCHIVE_KEY));
  assert.equal(stored.length, 2);
  assert.equal(stored[0].previous_sha256, stored[1].sha256);
  const before = saved.get(ARCHIVE_KEY);
  await playDemo(new DeckStore({ storage: memory(saved) }), DEMOS[0], { wait: async () => {}, askConsent: async () => "decline", askLock: async () => true });
  assert.equal(saved.get(ARCHIVE_KEY), before);
});

test("a lock that finishes late keeps its record and leaves the next decision open", async () => {
  const deck = new DeckStore({ storage: memory() });
  deck.newDecision("First?");
  const locking = lock(deck);
  deck.newDecision("Second?");
  assert.equal((await locking).ok, true);
  assert.equal(deck.locked, null);
  assert.equal(deck.archive[0].question, "First?");
  assert.equal(deck.saveNote({ text: "Still open" }).ok, true);
});

test("damaged records are left out, and blocked storage is reported", async () => {
  const saved = new Map();
  const first = new DeckStore({ storage: memory(saved) });
  first.newDecision("Move house?");
  const { record } = await lock(first);
  const bad = [null, 3, {}, { ...record, locked_at: { toString: null } }, { ...record, verdict: "x" }, { ...record, question: {} }, { ...record, scorecard: { risks: 1 } }, { ...record, sha256: "x" }];
  saved.set(ARCHIVE_KEY, JSON.stringify([...bad, record]));
  const reopened = new DeckStore({ storage: memory(saved) });
  assert.equal(reopened.archive.length, 1);
  assert.equal(await verifyRecord(reopened.archive[0]), true);
  const blocked = new DeckStore({ storage: { getItem: () => null, setItem: () => { throw new Error("full"); } } });
  blocked.newDecision("Move house?");
  assert.equal((await lock(blocked)).saved_in_browser, false);
  assert.match(blocked.audit[0].detail, /could not store/);
});

test("the page can tell which records were not stored, until a later save holds them", async () => {
  const saved = new Map();
  let full = true;
  const deck = new DeckStore({ storage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => { if (full) throw new Error("full"); saved.set(key, value); } } });
  deck.newDecision("First?");
  const { record } = await lock(deck);
  assert.deepEqual(deck.unsaved, [record.sha256]);
  assert.equal(await verifyRecord(record), true, "the warning is not part of the record");
  full = false;
  deck.newDecision("Second?");
  await lock(deck);
  assert.deepEqual(deck.unsaved, []);
  assert.ok(JSON.parse(saved.get(ARCHIVE_KEY)).some((item) => item.sha256 === record.sha256));
});

test("removing one note leaves the others", () => {
  const deck = new DeckStore();
  deck.newDecision("Move house?");
  const first = deck.saveNote({ text: "one" }).note;
  deck.saveNote({ text: "two" });
  deck.removeNote(first.id);
  const third = deck.saveNote({ text: "three" }).note;
  deck.removeNote(third.id);
  assert.deepEqual(deck.notes.map((note) => note.text), ["two"]);
});

test("a declined or failed site does not count as checked", () => {
  const deck = new DeckStore();
  deck.savePeer({ id: PEER_SITES[0].url, name: "x", state: "failed", message: "Not contacted" });
  assert.equal(deck.getState().outside_sites[0].checked_by_visitor, false);
});
