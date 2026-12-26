// The decision room's state and rules. It has no DOM code: the page, the site actions,
// the demo replay and the tests all use this one class.
//
// Operations that can be refused return {ok: false, reason} and change nothing.
import { PARTNER_RULE, redactKeys, redactPrivate, sampleValues, splitFields } from "./privacy.js";
import { PEER_SITES } from "./presets.js";

export const ROLES = Object.freeze({
  advocate: { name: "Advocate", job: "Makes the case for it" },
  critic: { name: "Critic", job: "Finds what could go wrong" },
  judge: { name: "Judge", job: "Scores both and decides" },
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

// Everything the deck stores passes through here, so keys and private values never reach
// an agent's read, a record or the log.
const SAMPLES = sampleValues();
const clean = (text, limit) => redactPrivate(redactKeys(text).replace(/\s+/g, " "), SAMPLES).trim().slice(0, limit);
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

const isText = (value) => typeof value === "string";
const isTextList = (value) => Array.isArray(value) && value.every(isText);

// Whether something read from storage has the shape the page draws.
function isRecord(record) {
  const card = record?.scorecard;
  return record?.schema === "yuideck-decision/1"
    && Object.hasOwn(VERDICTS, String(record.verdict))
    && [record.question, record.rationale, record.locked_at].every(isText)
    && Number.isFinite(Date.parse(record.locked_at))
    && /^[0-9a-f]{64}$/.test(isText(record.sha256) ? record.sha256 : "")
    && (card === null || (typeof card === "object" && isTextList(card.risks) && isTextList(card.next_steps)));
}

// True when a locked record still matches the fingerprint stored with it.
export async function verifyRecord(record) {
  const { sha256: fingerprint, ...body } = record || {};
  return typeof fingerprint === "string" && (await sha256(canonicalJson(body))) === fingerprint;
}

function newLane(id, kind, name, job, extra = {}) {
  return { id, kind, name, job, status: "idle", detail: "", timeline: [], position: null, answer: "", ...extra };
}

export class DeckStore {
  constructor({ storage = null, now = () => new Date(), exclusive = (task) => task() } = {}) {
    this.storage = storage;
    // Runs a task while no other tab saves a record.
    this.exclusive = exclusive;
    this.now = now;
    this.listeners = new Set();
    this.version = 0;
    this.audit = [];
    this.auditSequence = 0;
    this.peers = [];
    this.privateContext = sampleValues();
    this.archive = this.#loadArchive();
    this.unsaved = []; // fingerprints of records this browser could not store
    this.approval = null;
    this.epoch = 0; // rises with each new decision
    this.noteSequence = 0;
    this.misfiled = new Set();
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
    this.epoch += 1;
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

  // An agent was seen recording a position under another role's name. Refuse that call.
  refuseMisfiled(args) {
    this.misfiled.add(canonicalJson(args));
  }

  recordPosition(args) {
    if (this.misfiled.delete(canonicalJson(args))) return { ok: false, reason: "Use your own role. Each agent fills only its own lane.", field: "role" };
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
    const note = { id: `note-${++this.noteSequence}`, kind: args.kind === "constraint" ? "constraint" : "note", text };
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

  // Saves the record even when the visitor has moved on to another decision meanwhile, since
  // they confirmed it. Only the decision it belongs to becomes locked on the page.
  async lockDecision(args) {
    const approval = this.approval;
    this.approval = null;
    const check = this.checkLock(args);
    if (!check.ok) return check;
    if (approval === null) return { ok: false, reason: "The visitor has not confirmed this. Nothing was locked." };
    if (approval !== canonicalJson(check.preview)) {
      return { ok: false, reason: "The debate changed while the visitor was confirming. Nothing was locked." };
    }
    const demo = this.mode === "replay";
    const { epoch } = this;
    const draft = { schema: "yuideck-decision/1", ...check.preview, source: demo ? "demo" : "live", locked_at: this.now().toISOString() };
    // Mark it locked before the fingerprint is ready, so nothing can change meanwhile.
    this.locked = draft;
    this.#changed();
    try {
      const { record, saved } = demo ? { record: await this.#seal(draft, null), saved: false } : await this.exclusive(() => this.#saveRecord(draft));
      if (demo) this.archive = [record, ...this.archive];
      if (this.epoch === epoch) this.locked = record;
      const where = demo || saved ? "" : " This browser could not store it, so download it before you close the page.";
      this.log({ type: "lock", decision: "Confirmed", detail: `Locked as ${VERDICTS[record.verdict]}. Fingerprint ${record.sha256.slice(0, 12)}.${where}`, simulated: demo });
      return { ok: true, saved_in_browser: saved, record: copy(record) };
    } catch (error) {
      if (this.epoch === epoch) this.locked = null;
      this.#changed();
      throw error;
    }
  }

  async #seal(draft, previous) {
    const body = { ...draft, previous_sha256: previous };
    return { ...body, sha256: await sha256(canonicalJson(body)) };
  }

  // Read the stored records again first: another tab may have added some.
  async #saveRecord(draft) {
    const known = new Map([...this.#loadArchive(), ...this.archive.filter((record) => record.source === "live")].map((record) => [record.sha256, record]));
    const live = [...known.values()].sort((a, b) => b.locked_at.localeCompare(a.locked_at));
    const record = await this.#seal(draft, live[0]?.sha256 ?? null);
    const next = [record, ...live];
    this.archive = [...next, ...this.archive.filter((item) => item.source === "demo")];
    try {
      this.storage.setItem(ARCHIVE_KEY, JSON.stringify(next));
      this.unsaved = []; // next also holds the records that did not fit before
      return { record, saved: true };
    } catch {
      this.unsaved = [...this.unsaved, record.sha256];
      return { record, saved: false };
    }
  }

  // A record that is damaged or was edited out of shape is left out, so it cannot stop the page.
  #loadArchive() {
    try {
      const saved = JSON.parse(this.storage?.getItem(ARCHIVE_KEY) || "[]");
      return Array.isArray(saved) ? saved.filter((record) => isRecord(record) && record.source === "live") : [];
    } catch {
      return [];
    }
  }

  // --- Outside agents ----------------------------------------------------------

  savePeer(peer) {
    const safe = { ...peer, name: clean(peer.name, 80), message: clean(peer.message, 280) };
    this.peers = [...this.peers.filter((item) => item.id !== peer.id), safe];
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
      outside_sites: PEER_SITES.map((site) => ({ name: site.name, link: site.page, what_it_does: site.purpose, checked_by_visitor: this.peers.some((peer) => peer.id === site.url && peer.state === "checked") })),
      other_checked_sites: this.peers.filter((peer) => peer.state === "checked" && !PEER_SITES.some((site) => site.url === peer.id)).map((peer) => ({ name: peer.name, can_be_called: false })),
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
