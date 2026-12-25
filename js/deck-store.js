// The decision room's state and rules. It has no DOM code: the page, the site actions,
// the demo replay and the tests all use this one class.
//
// Operations that can be refused return {ok: false, reason} and change nothing.
import { PARTNER_RULE, redactKeys, sampleValues, splitFields } from "./privacy.js";
import { PEER_SITES } from "./presets.js";

export const ROLES = Object.freeze({
  advocate: { name: "Advocate", job: "Makes the strongest case for it" },
  critic: { name: "Critic", job: "Finds what could go wrong" },
  judge: { name: "Judge", job: "Weighs both, then scores it" },
});

export const STATUSES = Object.freeze({
  idle: "Idle",
  thinking: "Thinking",
  tool: "Calling tool",
  waiting: "Waiting for consent",
  done: "Done",
  error: "Error",
});

export const VERDICTS = Object.freeze({ go: "Go", revise: "Revise", hold: "Hold" });

export const SCORING_GUIDE = Object.freeze({
  go: "The upside holds even if the critic is half right.",
  revise: "A changed plan removes the worst risk.",
  hold: "A key fact is missing, or the downside cannot be undone.",
});

export const ARCHIVE_KEY = "yuideck-archive-v1";
const MAX_AUDIT = 60;
const MAX_TIMELINE = 12;
const MAX_NOTES = 20;
const MAX_ARCHIVE = 30;

const clean = (text, limit) => redactKeys(text).replace(/\s+/g, " ").trim().slice(0, limit);
const cleanList = (list, limit) => (Array.isArray(list) ? list : []).map((item) => clean(item, limit)).filter(Boolean);
const copy = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

// JSON with sorted keys, so the same record always gives the same hash.
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export async function sha256(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// True when a locked record still matches its fingerprint.
export async function verifyRecord(record) {
  const { sha256: fingerprint, ...body } = record || {};
  return typeof fingerprint === "string" && (await sha256(canonicalJson(body))) === fingerprint;
}

function newLane(id, kind, name, job, extra = {}) {
  return { id, kind, name, job, status: "idle", detail: "", timeline: [], position: null, answer: "", ...extra };
}

export class DeckStore {
  constructor({ storage = null, now = () => new Date() } = {}) {
    this.storage = storage;
    this.now = now;
    this.listeners = new Set();
    this.version = 0;
    this.audit = [];
    this.auditSequence = 0;
    this.peers = [];
    this.privateContext = sampleValues();
    this.archive = this.#loadArchive();
    this.approval = null;
    this.#clearDecision("live");
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  #changed() {
    this.version += 1;
    for (const listener of this.listeners) listener(this);
  }

  #clearDecision(mode) {
    this.mode = mode;
    this.question = "";
    this.notes = [];
    this.scorecard = null;
    this.locked = null;
    this.running = false;
    this.approval = null;
    this.lanes = Object.entries(ROLES).map(([id, role]) => newLane(id, "role", role.name, role.job));
  }

  // --- The decision ----------------------------------------------------------

  newDecision(question = "", mode = "live") {
    this.#clearDecision(mode);
    this.question = clean(question, 400);
    this.#changed();
  }

  // A visitor's message started the live agents. The first message names the decision, and
  // later ones are follow-ups. A replay or a locked decision makes way for a new one.
  beginRun(message) {
    if (this.mode === "replay" || this.locked) this.#clearDecision("live");
    if (!this.question) this.question = clean(message, 400);
    this.running = true;
    for (const lane of this.lanes) {
      // A follow-up may not call every role. Those keep the position they already gave.
      lane.status = lane.position || lane.answer ? "done" : "idle";
      lane.detail = "";
    }
    this.#changed();
  }

  endRun(error = "") {
    this.running = false;
    for (const lane of this.lanes) {
      if (["thinking", "tool", "waiting"].includes(lane.status)) {
        lane.status = error ? "error" : "done";
        lane.detail = clean(error, 240);
      }
    }
    this.#changed();
  }

  // --- Lanes -----------------------------------------------------------------

  lane(id) {
    return this.lanes.find((lane) => lane.id === id) || null;
  }

  ensurePeerLane(id, name, origin) {
    let lane = this.lane(id);
    if (!lane) {
      lane = newLane(id, "peer", clean(name, 80), "Outside opinion", { origin });
      this.lanes.push(lane);
      this.#changed();
    }
    return lane;
  }

  setStatus(id, status, detail = "") {
    const lane = this.lane(id);
    if (!lane || !Object.hasOwn(STATUSES, status)) return;
    lane.status = status;
    lane.detail = clean(detail, 240);
    this.#changed();
  }

  addEvent(id, text) {
    const lane = this.lane(id);
    if (!lane) return;
    lane.timeline.push({ at: this.now().toISOString(), text: clean(text, 280) });
    lane.timeline = lane.timeline.slice(-MAX_TIMELINE);
    this.#changed();
  }

  setAnswer(id, text) {
    const lane = this.lane(id);
    if (!lane) return;
    lane.answer = clean(text, 1500);
    this.#changed();
  }

  recordPosition(args) {
    if (this.locked) return { ok: false, reason: "This decision is locked. Start a new decision to change it." };
    const lane = Object.hasOwn(ROLES, args.role) ? this.lane(args.role) : null;
    if (!lane) return { ok: false, reason: "Unknown role.", field: "role" };
    const headline = clean(args.headline, 180);
    const points = cleanList(args.points, 280);
    if (!headline) return { ok: false, reason: "Give a headline.", field: "headline" };
    if (!points.length) return { ok: false, reason: "Give at least one point.", field: "points" };
    if (args.role === "judge") {
      if (!Object.hasOwn(VERDICTS, args.verdict || "")) {
        return { ok: false, reason: "The judge must give a verdict: go, revise or hold.", field: "verdict" };
      }
      if (!Number.isInteger(args.confidence)) {
        return { ok: false, reason: "The judge must give a confidence from 0 to 100.", field: "confidence" };
      }
      this.scorecard = {
        verdict: args.verdict,
        confidence: args.confidence,
        evidence: Number.isInteger(args.evidence) ? args.evidence : null,
        summary: headline,
        risks: cleanList(args.risks, 280),
        next_steps: cleanList(args.next_steps, 280),
      };
    }
    lane.position = { headline, points, score: args.score };
    this.#changed();
    return { ok: true, role: args.role, recorded: copy(lane.position), scorecard: args.role === "judge" ? copy(this.scorecard) : null };
  }

  saveNote(args) {
    if (this.locked) return { ok: false, reason: "This decision is locked. Start a new decision to add notes." };
    const text = clean(args.text, 400);
    if (!text) return { ok: false, reason: "The note is empty.", field: "text" };
    if (this.notes.length >= MAX_NOTES) return { ok: false, reason: `A decision holds at most ${MAX_NOTES} notes.` };
    const note = { id: `note-${this.notes.length + 1}`, kind: args.kind === "constraint" ? "constraint" : "note", text };
    this.notes.push(note);
    this.#changed();
    return { ok: true, note: copy(note), notes: copy(this.notes) };
  }

  removeNote(id) {
    if (this.locked) return;
    this.notes = this.notes.filter((note) => note.id !== id);
    this.#changed();
  }

  // --- Locking ---------------------------------------------------------------

  #lockBody(args) {
    return {
      question: this.question,
      verdict: args.verdict,
      rationale: clean(args.rationale, 600),
      scorecard: copy(this.scorecard),
      positions: Object.fromEntries(this.lanes.filter((lane) => lane.position).map((lane) => [lane.id, copy(lane.position)])),
      notes: copy(this.notes),
    };
  }

  // The read-only check behind the confirmation dialog. It changes nothing.
  checkLock(args) {
    if (this.locked) return { ok: false, reason: "This decision is already locked." };
    if (!this.question) return { ok: false, reason: "There is no decision on the table yet." };
    if (!Object.hasOwn(VERDICTS, args?.verdict || "")) return { ok: false, reason: "Choose go, revise or hold.", field: "verdict" };
    if (!clean(args.rationale, 600)) return { ok: false, reason: "Give a short reason for the decision.", field: "rationale" };
    return { ok: true, preview: this.#lockBody(args) };
  }

  // Called only after the visitor presses the dialog's confirm button. The approval fits
  // exactly what the dialog showed, and works once.
  approveLock(preview) {
    this.approval = canonicalJson(preview);
  }

  async lockDecision(args) {
    const approval = this.approval;
    this.approval = null;
    const check = this.checkLock(args);
    if (!check.ok) return check;
    if (approval === null) return { ok: false, reason: "The visitor has not confirmed this. Nothing was locked." };
    if (approval !== canonicalJson(check.preview)) {
      return { ok: false, reason: "The debate changed while the visitor was confirming. Nothing was locked." };
    }
    const lockedAt = this.now().toISOString();
    const body = {
      schema: "yuideck-decision/1",
      ...check.preview,
      source: this.mode === "replay" ? "demo" : "live",
      locked_at: lockedAt,
      previous_sha256: this.archive[0]?.sha256 ?? null,
    };
    // Mark it locked before the hash is ready, so nothing can change meanwhile.
    this.locked = body;
    try {
      const record = { ...body, sha256: await sha256(canonicalJson(body)) };
      this.locked = record;
      this.archive = [record, ...this.archive].slice(0, MAX_ARCHIVE);
      this.#saveArchive();
      this.log({ type: "lock", decision: "Confirmed", detail: `Locked as ${VERDICTS[record.verdict]}. Fingerprint ${record.sha256.slice(0, 12)}`, simulated: record.source === "demo" });
      return { ok: true, record: copy(record) };
    } catch (error) {
      this.locked = null;
      this.#changed();
      throw error;
    }
  }

  #loadArchive() {
    try {
      const saved = JSON.parse(this.storage?.getItem(ARCHIVE_KEY) || "[]");
      return Array.isArray(saved) ? saved.filter((record) => record?.schema === "yuideck-decision/1") : [];
    } catch {
      return [];
    }
  }

  // Demo records stay in this tab.
  #saveArchive() {
    try {
      this.storage?.setItem(ARCHIVE_KEY, JSON.stringify(this.archive.filter((record) => record.source === "live")));
    } catch {
      // Storage is full or blocked. The record stays on the page and can be downloaded.
    }
  }

  // --- Outside agents ----------------------------------------------------------

  savePeer(peer) {
    this.peers = [...this.peers.filter((item) => item.id !== peer.id), peer];
    this.#changed();
  }

  removePeer(id) {
    this.peers = this.peers.filter((peer) => peer.id !== id);
    this.lanes = this.lanes.filter((lane) => lane.id !== id);
    this.#changed();
  }

  // --- Audit -------------------------------------------------------------------

  log({ type, decision, origin = "", detail = "", simulated = false, fields = [] }) {
    this.auditSequence += 1;
    this.audit.unshift({
      id: this.auditSequence,
      at: this.now().toISOString(),
      type,
      decision,
      origin: clean(origin, 200),
      detail: clean(detail, 280),
      fields: [...fields],
      simulated,
    });
    this.audit = this.audit.slice(0, MAX_AUDIT);
    this.#changed();
  }

  // --- What agents can read ------------------------------------------------------

  getState() {
    return {
      mode: this.mode === "replay" ? "demo_replay" : "live",
      question: this.question,
      locked: Boolean(this.locked),
      lanes: this.lanes.map(({ id, name, status, position, answer }) => ({ id, name, status: STATUSES[status], position: copy(position), answer: position ? "" : answer })),
      notes: copy(this.notes),
      scoring_guide: SCORING_GUIDE,
      outside_sites: PEER_SITES.map((site) => ({ name: site.name, link: site.page, what_it_does: site.purpose, checked_by_visitor: this.peers.some((peer) => peer.id === site.url) })),
      other_checked_sites: this.peers.filter((peer) => !PEER_SITES.some((site) => site.url === peer.id)).map((peer) => ({ name: peer.name, can_be_called: false })),
    };
  }

  getScorecard() {
    if (!this.scorecard) {
      return { ready: false, question: this.question, message: "The judge has not scored this decision yet." };
    }
    return {
      ready: true,
      question: this.question,
      ...copy(this.scorecard),
      strengths: copy(this.lane("advocate").position?.points ?? []),
      blind_spots: copy(this.lane("critic").position?.points ?? []),
      locked: Boolean(this.locked),
      fingerprint: this.locked?.sha256 ?? null,
    };
  }

  // Field names and outcomes only. No values, and no text the visitor typed.
  getPrivacyAudit() {
    const { sent, blocked } = splitFields(this.privateContext, PARTNER_RULE);
    return {
      policy: { default: "blocked", may_be_shared_after_consent: sent, never_shared: blocked, seen_by_ai_model: [] },
      recent: this.audit.slice(0, 12).map(({ at, type, decision, origin, fields, simulated }) => ({ at, type, decision, origin, fields: [...fields], simulated })),
    };
  }
}
