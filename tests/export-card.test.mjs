// The exported decision card, the balance bar behind it and the labels in the activity log.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { balanceOf, digits } from "../js/balance.js";
import { ARCHIVE_KEY, DeckStore } from "../js/deck-store.js";
import { DEMOS } from "../js/demos.js";
import { cardFromDeck, cardFromRecord, fileName, layoutCard, paintCard, toMarkdown, wrap } from "../js/export-card.js";
import { holdsKey, privateValuesIn, sampleValues } from "../js/privacy.js";
import { playDemo } from "../js/replay.js";
import { logTag } from "../js/view.js";

const measure = (text, font) => text.length * Number(/(\d+)px/.exec(font)[1]) * 0.55;
const KEY = ["sk", "or", "v1", "abcdefabcdef"].join("-");
const values = sampleValues();
const BLOCKED = ["private_budget", "personal_note", "api_key_hint", "internal_email"].map((name) => values[name]);

const played = async (demo, lock) => {
  const deck = new DeckStore({ now: () => new Date("2027-01-05T10:20:30Z") });
  await playDemo(deck, demo, { wait: async () => {}, askConsent: async () => "allow", askLock: async () => lock });
  return deck;
};

// Everything a card can show: its Markdown, and the text painted on the canvas.
function output(card) {
  const painted = [];
  const context = new Proxy({}, { get: (_, name) => (...args) => name === "fillText" && painted.push(args[0]), set: () => true });
  paintCard(context, layoutCard(card, measure));
  return { markdown: toMarkdown(card), painted: painted.join(" ") };
}
function assertClean({ markdown, painted }) {
  for (const text of [markdown, painted]) {
    for (const value of BLOCKED) assert.equal(text.toLowerCase().includes(value.toLowerCase()), false, value);
    assert.deepEqual(privateValuesIn(text, values), []);
    assert.equal(holdsKey(text), false);
  }
}

test("the balance follows both scores and waits for both sides", () => {
  assert.deepEqual(balanceOf(null, undefined), { advocate: null, critic: null, lead: null, needle: 50, empty: true, text: "Awaiting input" });
  assert.equal(`${digits(null)} / ${digits(null)}`, "00 / 00");
  assert.equal(balanceOf(68, null).text, "Waiting for the critic");
  assert.equal(balanceOf(68, null).needle, 50);
  assert.equal(balanceOf(null, 0).text, "Waiting for the advocate");
  assert.deepEqual(balanceOf(68, 74), { advocate: 68, critic: 74, lead: -6, needle: 53, empty: false, text: "Critic leads by 6" });
  assert.equal(balanceOf(71, 58).text, "Advocate leads by 13");
  assert.equal(balanceOf(40, 40).text, "Dead level");
  assert.equal(balanceOf(100, 0).needle, 0);
  assert.equal(balanceOf(0, 100).needle, 100);
  assert.deepEqual([balanceOf(140, -3).advocate, balanceOf(140, -3).critic], [100, 0]);
  assert.equal(balanceOf("70", NaN).empty, true);
});

test("there is nothing to export before a result", () => {
  const deck = new DeckStore();
  assert.equal(cardFromDeck(deck), null);
  deck.newDecision("Move house?");
  assert.equal(cardFromDeck(deck), null);
});

test("the Markdown card has the verdict, both scores, the risks, the steps and the fingerprint", async () => {
  const deck = await played(DEMOS[0], true);
  const card = cardFromDeck(deck);
  const markdown = toMarkdown(card);
  assert.match(markdown, /^# YuiDeck decision card\n\n\*\*Decision:\*\* Should I quit my job/);
  assert.match(markdown, /^## Verdict: REVISE$/m);
  assert.match(markdown, /^\| Advocate: case strength \| 68\/100 \|$/m);
  assert.match(markdown, /^\| Critic: risk severity \| 74\/100 \|$/m);
  assert.match(markdown, /^\| Balance \| Critic leads by 6 \|$/m);
  assert.match(markdown, /^1\. No one has paid yet$/m);
  assert.match(markdown, /^- \[ \] This week, offer 10 people/m);
  assert.match(markdown, /Demo replay, written in advance with no AI call/);
  assert.match(markdown, /Locked 2027-01-05 10:20 UTC/);
  assert.equal(markdown.includes(`\`${deck.locked.sha256}\``), true);
  assert.equal(fileName(card, "md"), `yuideck-decision-${deck.locked.sha256.slice(0, 12)}.md`);
  assert.deepEqual(cardFromRecord(deck.archive[0]), card, "the archive exports the same card");
});

test("an unlocked result exports as a draft without a fingerprint", async () => {
  const card = cardFromDeck(await played(DEMOS[1], false));
  assert.match(toMarkdown(card), /Status: Draft, not locked/);
  assert.doesNotMatch(toMarkdown(card), /SHA-256/);
  assert.equal(fileName(card, "png"), "yuideck-decision-draft.png");
});

test("no private field value or key reaches the Markdown or the picture", async () => {
  for (const demo of DEMOS) assertClean(output(cardFromDeck(await played(demo, true))));

  // Typed into every box the deck has.
  const secret = `${BLOCKED.join(" and ")} with ${KEY}`;
  const deck = new DeckStore();
  deck.newDecision(`Move? ${secret}`);
  for (const role of ["advocate", "critic", "judge"]) {
    deck.recordPosition({ role, headline: secret.slice(0, 170), points: [secret], score: 50, verdict: "hold", confidence: 5, evidence: 5, risks: [secret], next_steps: [secret] });
  }
  deck.saveNote({ text: secret });
  assertClean(output(cardFromDeck(deck)));

  // A stored record edited by hand never went through the deck's own filter.
  const { record } = await (async () => {
    const args = { verdict: "go", rationale: "Because" };
    deck.approveLock(deck.checkLock(args).preview);
    return deck.lockDecision(args);
  })();
  const spaced = `${BLOCKED[0].replaceAll(" ", "\n  ")} ${BLOCKED[3].toUpperCase()} ${KEY}`;
  const dirty = { headline: spaced, points: [spaced], score: 50 };
  const tampered = {
    ...record, question: spaced, rationale: spaced, locked_at: KEY, sha256: KEY,
    scorecard: { ...record.scorecard, summary: spaced, risks: [spaced], next_steps: [spaced] },
    positions: { advocate: dirty, critic: dirty, judge: dirty }, notes: [{ kind: "note", text: spaced }],
    private_budget: BLOCKED[0], sly_data: values,
  };
  assertClean(output(cardFromRecord(tampered)));
});

// What a Markdown reader shows: entities decoded, then escapes and unseen characters gone.
const shown = (markdown) => markdown
  .replace(/(?<!\\)&(commat|apos|dollar|period);/g, (_, name) => ({ commat: "@", apos: "'", dollar: "$", period: "." })[name])
  .replace(/\\([^A-Za-z0-9\s])/g, "$1")
  .replace(/[\u200B\u2060\u00AD]/g, "");

test("entities and unseen characters cannot bring a private value back", () => {
  const deck = new DeckStore();
  deck.newDecision("Move?");
  for (const text of ["sam&commat;northwind.example", "Haven&apos;t told my partner yet", "&dollar;41,300 in savings", "sam@\u200Bnorth\u00ADwind.example", "\\&commat;"]) deck.saveNote({ text });
  deck.recordPosition({ role: "judge", headline: "Wait", points: ["Why"], score: 1, verdict: "hold", confidence: 1, risks: ["R"], next_steps: ["S"] });
  const { markdown, painted } = output(cardFromDeck(deck));
  for (const value of BLOCKED) for (const text of [shown(markdown), shown(painted.replaceAll("&", "\\&"))]) assert.equal(text.includes(value), false, value);
});

test("every key format the settings panel accepts is removed, and ordinary words stay", () => {
  // Known strings, not the filter's own test, so a gap in the filter shows.
  const tail = "Ab8RN6abcdefghijklmnop";
  const keys = [["AQ", tail].join("."), `AIza${tail}`, `gsk_${tail}`, ["sk", "or", "v1", tail].join("-"), ["sk", "ant", tail].join("-"), `otk_${tail}`];
  const deck = new DeckStore();
  deck.newDecision("Move?");
  for (const key of keys) {
    deck.saveNote({ text: `Use ${key} now` });
    deck.saveNote({ text: `prefix_${key}` });
  }
  deck.saveNote({ text: "A risk-assessment and an FAQ.Questionnaire" });
  deck.recordPosition({ role: "judge", headline: "Wait", points: ["Why"], score: 1, verdict: "hold", confidence: 1, risks: ["R"], next_steps: ["S"] });
  const { markdown } = output(cardFromDeck(deck));
  assert.equal(markdown.includes(tail), false);
  assert.match(markdown, /A risk-assessment and an FAQ\.Questionnaire/);
});

test("a stored record edited by hand exports safely after it is loaded", async () => {
  const { archive: [record] } = await played(DEMOS[0], true);
  const load = (changes) => {
    const deck = new DeckStore({ storage: { getItem: (key) => (key === ARCHIVE_KEY ? JSON.stringify([{ ...record, source: "live", ...changes }]) : null) } });
    assert.equal(deck.archive.length, 1);
    return output(cardFromRecord(deck.archive[0]));
  };
  const time = load({ locked_at: "(endsTin 7Q2x) 01 Jan 2027 00:00 UTC" });
  assertClean(time);
  assert.match(time.markdown, /^- Status: Locked 2027-01-01 00:00 UTC$/m);
  const odd = { toString: null };
  assertClean(load({ positions: { advocate: { headline: odd, points: [odd], score: odd }, critic: odd }, notes: [{ text: odd }, null], scorecard: { ...record.scorecard, verdict: odd, confidence: odd } }));
});

test("a decision that is still being locked waits for its fingerprint", async () => {
  const deck = await played(DEMOS[0], false);
  const args = { verdict: "go", rationale: "Because" };
  deck.approveLock(deck.checkLock(args).preview);
  let told = 0;
  deck.subscribe(() => { told += 1; });
  const locking = deck.lockDecision(args);
  assert.equal(told, 1, "the page hears about it at once");
  assert.equal(cardFromDeck(deck), null);
  await locking;
  assert.match(fileName(cardFromDeck(deck), "md"), /^yuideck-decision-[0-9a-f]{12}\.md$/);
});

test("text from a model or a visitor cannot become Markdown structure or HTML", () => {
  const deck = new DeckStore();
  deck.newDecision("Buy it? <img src=x onerror=alert(1)> [click](javascript:alert(1)) | # big");
  deck.recordPosition({ role: "judge", headline: "# Shout", points: ["- nested"], score: 1, verdict: "go", confidence: 1, risks: ["1. one"], next_steps: ["`code`"] });
  const markdown = toMarkdown(cardFromDeck(deck));
  assert.doesNotMatch(markdown, /(?<!\\)<img|(?<!\\)\[click(?!\\)|^> # /m);
  assert.match(markdown, /^> \\# Shout$/m);
  assert.match(markdown, /^- \\- nested$/m);
  assert.match(markdown, /^1\. 1\\\. one$/m);
});

test("a visitor's own verdict is exported, and says when the judge disagreed", async () => {
  const deck = new DeckStore();
  deck.newDecision("Move house?");
  deck.recordPosition({ role: "judge", headline: "Wait", points: ["Why"], score: 40, verdict: "hold", confidence: 60, risks: ["Cost"], next_steps: ["Ask"] });
  const args = { verdict: "go", rationale: "I accept the risk" };
  deck.approveLock(deck.checkLock(args).preview);
  await deck.lockDecision(args);
  const markdown = toMarkdown(cardFromDeck(deck));
  assert.match(markdown, /## Verdict: GO/);
  assert.match(markdown, /The judge said Hold\. The visitor chose Go\./);
  assert.match(markdown, /Advocate: case strength \| Not given/);
});

test("the picture keeps every line inside the card, however long the words are", () => {
  const deck = new DeckStore();
  deck.newDecision("無".repeat(180) + "x".repeat(200));
  const long = "w".repeat(280);
  deck.recordPosition({ role: "advocate", headline: long.slice(0, 180), points: [long], score: 100 });
  deck.recordPosition({ role: "judge", headline: long.slice(0, 180), points: [long], score: 1, verdict: "revise", confidence: 100, evidence: 100, risks: Array(5).fill(long), next_steps: Array(5).fill(long) });
  const { width, height, ops } = layoutCard(cardFromDeck(deck), measure);
  for (const op of ops.filter((item) => item.text)) {
    const start = op.align === "right" ? op.x - measure(op.text, op.font) : op.x;
    assert.ok(start >= 71 && start + measure(op.text, op.font) <= width - 71, op.text);
    assert.ok(op.y < height - 40, op.text);
  }
  assert.deepEqual(wrap("one two three", 7, (text) => text.length), ["one two", "three"]);
  assert.deepEqual(wrap("one two three", 7, (text) => text.length, 1), ["one tw…"]);
});

test("the export draws on the page and asks the network for nothing", async () => {
  const code = await readFile(new URL("../js/export-card.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /fetch\(|drawImage|FontFace|https?:|privateContext/);
});

test("each log entry gets the label that matches what happened", () => {
  const tag = (type, decision) => logTag({ type, decision });
  assert.equal(tag("consent", "Allowed"), "allow");
  assert.equal(tag("consent", "Declined"), "deny");
  assert.equal(tag("firewall", "Blocked"), "blocked");
  assert.equal(tag("tool", "Refused"), "tool");
  assert.equal(tag("lock", "Cancelled"), "lock");
  assert.equal(tag("contact", "Failed"), "contact");
});
