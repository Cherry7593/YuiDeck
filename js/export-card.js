// Turns a decision into something to take away: Markdown, or a picture drawn on a canvas.
//
// A card is built from named fields only and never reads the private context. Every text
// also goes through the same key and private-value filters as the rest of the deck, so a
// value that was typed into a note, or edited into storage, is removed here too.
import { balanceOf } from "./balance.js";
import { VERDICTS } from "./deck-store.js";
import { redactKeys, redactPrivate, sampleValues } from "./privacy.js";

const PRIVATE = sampleValues();
// Characters that show nothing, so they could split a private value without changing how
// it reads.
const UNSEEN = /[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
// A stored record may have been edited by hand, so anything that is not text is dropped.
const text = (value) => (typeof value === "string" ? redactPrivate(redactKeys(value.replace(UNSEEN, "").replace(/\s+/g, " ")), PRIVATE).trim() : "");
const verdictName = (value) => (typeof value === "string" && Object.hasOwn(VERDICTS, value) ? VERDICTS[value] : null);
// Written again from the parsed time, so nothing else in the stored text gets through.
const utc = (value) => {
  const time = new Date(typeof value === "string" ? value : NaN);
  return Number.isNaN(time.getTime()) ? "at an unknown time" : `${time.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};
const list = (value) => (Array.isArray(value) ? value : []).map(text).filter(Boolean);
const percent = (value) => (Number.isInteger(value) && value >= 0 && value <= 100 ? value : null);
const position = (value) => (value ? { headline: text(value.headline), points: list(value.points), score: percent(value.score) } : null);

function build({ question, verdict, scorecard, positions, notes, rationale = "", demo, locked = null }) {
  const [advocate, critic, judge] = ["advocate", "critic", "judge"].map((role) => position(positions?.[role]));
  return {
    question: text(question),
    verdict: verdictName(verdict),
    // Set only when the visitor locked something other than the judge's verdict.
    judgeVerdict: scorecard && scorecard.verdict !== verdict ? verdictName(scorecard.verdict) : null,
    confidence: percent(scorecard?.confidence),
    evidence: percent(scorecard?.evidence),
    summary: text(rationale) || text(scorecard?.summary),
    advocate,
    critic,
    judge,
    balance: balanceOf(advocate?.score, critic?.score),
    risks: list(scorecard?.risks),
    steps: list(scorecard?.next_steps),
    notes: (Array.isArray(notes) ? notes : []).map((note) => ({ limit: note?.kind === "constraint", text: text(note?.text) })).filter((note) => note.text),
    demo: Boolean(demo),
    locked: locked && { at: utc(locked.at), fingerprint: typeof locked.fingerprint === "string" && /^[0-9a-f]{64}$/.test(locked.fingerprint) ? locked.fingerprint : null },
  };
}

export function cardFromRecord(record) {
  return build({ ...record, demo: record.source === "demo", locked: { at: record.locked_at, fingerprint: record.sha256 } });
}

// The decision on the page, or null when there is no result to export yet. A decision that
// is still being locked has no fingerprint, so it waits too.
export function cardFromDeck(deck) {
  if (deck.locked) return deck.locked.sha256 ? cardFromRecord(deck.locked) : null;
  if (!deck.scorecard) return null;
  const positions = Object.fromEntries(deck.lanes.filter((lane) => lane.position).map((lane) => [lane.id, lane.position]));
  return build({ question: deck.question, verdict: deck.scorecard.verdict, scorecard: deck.scorecard, positions, notes: deck.notes, demo: deck.mode === "replay" });
}

export const fileName = (card, extension) => `yuideck-decision-${card.locked?.fingerprint?.slice(0, 12) ?? "draft"}.${extension}`;

const SOURCE = { demo: "Demo replay, written in advance with no AI call", live: "Live debate" };
const ADVICE = "YuiDeck is a thinking aid. It does not give medical, legal or financial advice.";
const lockedOn = (card) => (card.locked ? `Locked ${card.locked.at}` : "Draft, not locked");
const outOf = (score, unit) => (score === null || score === undefined ? "Not given" : `${score}${unit}`);

// --- Markdown ------------------------------------------------------------------

// Text from a visitor or a model stays text: it cannot start a heading, a named link or
// HTML, and an entity such as &commat; is not turned back into the sign it stands for.
const md = (value) => value
  .replace(/[\\`*_{}[\]<>#|~&]/g, "\\$&")
  .replace(/^(\d+)([.)])/, "$1\\$2")
  .replace(/^[-+=]/, "\\$&");

export function toMarkdown(card) {
  const side = (title, role) => (role ? [`## ${title}`, "", `**${md(role.headline)}**`, "", ...role.points.map((point) => `- ${md(point)}`), ""] : []);
  const section = (title, lines) => (lines.length ? [`## ${title}`, "", ...lines, ""] : []);
  return `${[
    "# YuiDeck decision card",
    "",
    `**Decision:** ${md(card.question)}`,
    "",
    `## Verdict: ${card.verdict.toUpperCase()}`,
    "",
    ...(card.summary ? [`> ${md(card.summary)}`, ""] : []),
    ...(card.judgeVerdict ? [`The judge said ${card.judgeVerdict}. The visitor chose ${card.verdict}.`, ""] : []),
    "| Measure | Score |",
    "| --- | --- |",
    `| Advocate: case strength | ${outOf(card.advocate?.score, "/100")} |`,
    `| Critic: risk severity | ${outOf(card.critic?.score, "/100")} |`,
    `| Balance | ${card.balance.text} |`,
    `| Judge's confidence | ${outOf(card.confidence, "%")} |`,
    `| Facts known | ${outOf(card.evidence, "%")} |`,
    "",
    ...section("Top risks", card.risks.map((risk, index) => `${index + 1}. ${md(risk)}`)),
    ...section("Next steps", card.steps.map((step) => `- [ ] ${md(step)}`)),
    ...side("Advocate", card.advocate),
    ...side("Critic", card.critic),
    ...side("Judge", card.judge),
    ...section("Notes and limits", card.notes.map((note) => `- ${note.limit ? "**Limit:** " : ""}${md(note.text)}`)),
    "## Record",
    "",
    `- Source: ${card.demo ? SOURCE.demo : SOURCE.live}`,
    `- Status: ${lockedOn(card)}`,
    ...(card.locked ? [`- SHA-256 fingerprint: ${card.locked.fingerprint ? `\`${card.locked.fingerprint}\`` : "still being created"}`] : []),
    "",
    `_${ADVICE}_`,
  ].join("\n")}\n`;
}

// --- Picture ---------------------------------------------------------------------

const SANS = '"Helvetica Neue", "Segoe UI", system-ui, sans-serif';
const DISPLAY = `"DIN Alternate", Bahnschrift, ${SANS}`;
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const INK = "#121417";
const MUTED = "#5C646E";
const LINE = "#CFD4D9";
const SIGNAL = "#FFD600";
const CRITIC = "#D94125";
const STAMP = { Go: ["#0B7485", "#FFFFFF"], Revise: [SIGNAL, INK], Hold: ["#C2371D", "#FFFFFF"] };
const WIDTH = 1200;
const EDGE = 72;
const INNER = WIDTH - EDGE * 2;

// Break text into lines that fit. A word that is too long on its own, or a language
// without spaces, breaks between characters.
export function wrap(value, width, measure, limit = Infinity) {
  const lines = [];
  let line = "";
  const push = () => {
    if (line.trim()) lines.push(line.trim());
    line = "";
  };
  for (const word of value.split(/(?<= )/)) {
    if (measure(`${line}${word}`.trimEnd()) <= width) {
      line += word;
      continue;
    }
    push();
    for (const character of word) {
      if (line && measure(`${line}${character}`.trimEnd()) > width) push();
      line += character;
    }
  }
  push();
  if (lines.length <= limit) return lines;
  let last = lines[limit - 1];
  while (last && measure(`${last}…`) > width) last = last.slice(0, -1);
  return [...lines.slice(0, limit - 1), `${last.trimEnd()}…`];
}

// Work out every shape and line of text first, so the picture is exactly as tall as its
// content. measure(text, font) returns a width in pixels.
export function layoutCard(card, measure) {
  const ops = [];
  let y = 0;
  const box = (x, top, w, height, fill) => ops.push({ points: [[x, top], [x + w, top], [x + w, top + height], [x, top + height]], fill });
  const cut = (x, top, w, height, size, fill) => ops.push({ points: [[x, top], [x + w - size, top], [x + w, top + size], [x + w, top + height], [x + size, top + height], [x, top + height - size]], fill });
  const put = (value, x, baseline, font, fill = INK, align = "left") => ops.push({ text: value, x, y: baseline, font, fill, align });
  const block = (value, x, top, width, font, lineHeight, { fill = INK, limit } = {}) => {
    const lines = wrap(value, width, (part) => measure(part, font), limit);
    lines.forEach((line, index) => put(line, x, top + lineHeight * (index + 0.78), font, fill));
    return top + lines.length * lineHeight;
  };
  const label = (value, x, top, fill = MUTED) => put(value, x, top + 16, `600 17px ${MONO}`, fill);
  const gauge = (x, top, width, score, fill) => {
    const cell = width / 20;
    for (let index = 0; index < 20; index += 1) {
      box(x + index * cell, top, cell - 4, 18, "#E3E6E9");
      const part = Math.min(1, Math.max(0, (score ?? 0) / 5 - index));
      if (part) box(x + index * cell, top, (cell - 4) * part, 18, fill);
    }
  };

  y = 84;
  box(EDGE, y, 16, 34, SIGNAL);
  put("YuiDeck", EDGE + 30, y + 29, `700 34px ${DISPLAY}`);
  put(card.demo ? "DEMO REPLAY // DECISION CARD" : "DECISION CARD", WIDTH - EDGE, y + 25, `600 17px ${MONO}`, MUTED, "right");
  y += 74;
  label("THE DECISION", EDGE, y);
  const long = card.question.length > 110;
  y = block(card.question, EDGE, y + 30, INNER, `700 ${long ? 30 : 42}px ${SANS}`, long ? 40 : 52, { limit: 8 }) + 36;

  // The stamp, with the reason beside it.
  const [stampFill, stampInk] = STAMP[card.verdict];
  const stampFont = `700 84px ${DISPLAY}`;
  const stamp = `[ ${card.verdict.toUpperCase()} ]`;
  const stampWidth = Math.ceil(measure(stamp, stampFont)) + 72;
  cut(EDGE, y, stampWidth, 136, 26, stampFill);
  put(stamp, EDGE + 36, y + 97, stampFont, stampInk);
  const beside = EDGE + stampWidth + 36;
  let side = block(card.summary, beside, y, WIDTH - EDGE - beside, `600 25px ${SANS}`, 33, { limit: 8 }) + 12;
  const facts = [
    card.confidence === null ? "" : `${card.confidence}% confident`,
    card.evidence === null ? "" : `${card.evidence}% of the facts known`,
    card.judgeVerdict ? `the judge said ${card.judgeVerdict}` : "",
  ].filter(Boolean).join("  /  ");
  if (facts) side = block(facts, beside, side, WIDTH - EDGE - beside, `500 20px ${MONO}`, 28, { fill: MUTED });
  y = Math.max(y + 136, side) + 40;

  // Both sides' scores, and which one leads.
  const half = (INNER - 48) / 2;
  const right = EDGE + half + 48;
  box(EDGE, y, INNER, 2, INK);
  y += 24;
  for (const [x, name, role, fill] of [[EDGE, "ADVOCATE // CASE STRENGTH", card.advocate, SIGNAL], [right, "CRITIC // RISK SEVERITY", card.critic, CRITIC]]) {
    label(name, x, y + 14);
    put(outOf(role?.score, "/100"), x + half, y + 32, `700 ${role ? 38 : 22}px ${DISPLAY}`, INK, "right");
    gauge(x, y + 48, half, role?.score, fill);
  }
  y += 88;
  const columns = [EDGE, right].map((x, index) => {
    const role = [card.advocate, card.critic][index];
    return role ? block(role.headline, x, y, half, `500 21px ${SANS}`, 29, { limit: 5 }) : y;
  });
  y = Math.max(...columns) + 14;
  put(card.balance.text, EDGE, y + 20, `600 20px ${MONO}`);
  y += 48;

  // Risks and next steps.
  box(EDGE, y, INNER, 2, INK);
  y += 26;
  const bottoms = [[EDGE, "TOP RISKS", card.risks, false], [right, "NEXT STEPS", card.steps, true]].map(([x, title, items, tick]) => {
    label(title, x, y);
    let top = y + 38;
    items.slice(0, 5).forEach((item, index) => {
      if (tick) {
        box(x, top + 5, 20, 20, INK);
        box(x + 2, top + 7, 16, 16, "#FFFFFF");
      } else put(String(index + 1).padStart(2, "0"), x, top + 23, `700 20px ${MONO}`, "#B93218");
      top = block(item, x + 40, top, half - 40, `500 21px ${SANS}`, 29, { limit: 4 }) + 14;
    });
    if (!items.length) top = block("None recorded", x, top, half, `500 21px ${SANS}`, 29, { fill: MUTED });
    return top;
  });
  y = Math.max(...bottoms) + 20;

  box(EDGE, y, INNER, 1, LINE);
  y += 20;
  label(lockedOn(card), EDGE, y, INK);
  y += 28;
  if (card.locked) y = block(card.locked.fingerprint ? `SHA-256 ${card.locked.fingerprint}` : "Fingerprint still being created", EDGE, y, INNER, `500 17px ${MONO}`, 26, { fill: MUTED });
  y = block(ADVICE, EDGE, y + 4, INNER, `400 17px ${SANS}`, 26, { fill: MUTED });
  return { width: WIDTH, height: Math.ceil(y + 64), ops };
}

export function paintCard(context, { width, height, ops }) {
  const box = (x, y, w, h, fill) => {
    context.fillStyle = fill;
    context.fillRect(x, y, w, h);
  };
  box(0, 0, width, height, "#FFFFFF");
  // The charcoal frame, the signal bar and a registration tick in each corner.
  for (const [x, y, w, h] of [[24, 24, width - 48, 3], [24, height - 27, width - 48, 3], [24, 24, 3, height - 48], [width - 27, 24, 3, height - 48]]) box(x, y, w, h, INK);
  box(24, 24, width - 48, 20, SIGNAL);
  for (const x of [48, width - 48]) {
    for (const y of [64, height - 48]) {
      box(x - 7, y - 1, 14, 2, INK);
      box(x - 1, y - 7, 2, 14, INK);
    }
  }
  context.textBaseline = "alphabetic";
  for (const op of ops) {
    context.fillStyle = op.fill;
    if (op.points) {
      context.beginPath();
      op.points.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
      context.closePath();
      context.fill();
    } else {
      context.font = op.font;
      context.textAlign = op.align;
      context.fillText(op.text, op.x, op.y);
    }
  }
}

// Browser only. Twice the layout size, so it stays sharp when shared.
export async function toPng(card, scale = 2) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const layout = layoutCard(card, (value, font) => {
    context.font = font;
    return context.measureText(value).width;
  });
  canvas.width = layout.width * scale;
  canvas.height = layout.height * scale;
  context.scale(scale, scale);
  paintCard(context, layout);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("This browser could not draw the picture.");
  return blob;
}
