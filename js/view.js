// Draws the deck. Each section redraws only when its own data changes.
import { balanceOf, digits } from "./balance.js";
import { h, redraw } from "./dom.js";
import { ROLES, STATUSES, VERDICTS, verifyRecord } from "./deck-store.js";
import { DEMOS } from "./demos.js";
import { MODEL_PRESETS, PEER_SITES } from "./presets.js";
import { PARTNER_RULE, SAMPLE_CONTEXT } from "./privacy.js";

const $ = (selector) => document.querySelector(selector);
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const status = (id, detail = "") => h("span", { class: `status s-${id}`, title: detail }, STATUSES[id]);
const code = (text) => h("p", { class: "code", "aria-hidden": "true" }, text);
const number = (index) => String(index + 1).padStart(2, "0");
const gauge = (value) => h("i", { class: "gauge", "aria-hidden": "true", style: { "--value": `${value}%` } });

// What each role looks at, shown while its lane is empty.
const GUIDE = {
  advocate: ["What you gain if it works", "What you already have going for you", "Why now could be a good time"],
  critic: ["What could go wrong, and how badly", "What you are taking for granted", "What you could not undo"],
  judge: ["Which side made the better case", "How much is still unknown", "Go, revise or hold, and what to do next"],
};
const MEASURES = { advocate: "Case strength", critic: "Risk severity", judge: "Overall quality" };

// The label in front of a log entry.
const TAGS = { allow: "ALLOW", deny: "DENY", tool: "TOOL", blocked: "BLOCKED", lock: "LOCK", contact: "CONTACT" };
export function logTag({ type, decision }) {
  if (type === "consent") return decision === "Allowed" ? "allow" : "deny";
  if (type === "firewall") return "blocked";
  return type;
}

export class View {
  constructor(deck, on) {
    this.deck = deck;
    this.on = on;
    this.replaying = null;
    this.live = { ready: false, needsKey: true, model: "" };
    this.leaks = null;
    this.lockProblem = "";
    this.shown = new Set(); // results already revealed, so a redraw does not replay them
    this.ticked = new Set(); // next steps the visitor ticked, on this page only
    this.exported = new Map(); // what the last export of each card said
  }

  #isNew(key) {
    if (this.shown.has(key)) return false;
    this.shown.add(key);
    return true;
  }

  render() {
    const { deck } = this;
    this.#topbar();
    redraw($("#squad-roles"), deck.lanes.filter((lane) => lane.kind === "role").map(({ id, name, job, status: state }) => ({ id, name, job, state })), (roles) =>
      roles.map((role) => h("li", { class: `r-${role.id}` }, h("div", {}, h("strong", {}, role.name), h("span", {}, role.job)), status(role.state))));
    redraw($("#peer-list"), { peers: deck.peers, live: this.live.ready && !this.live.needsKey }, (data) => this.#peers(data));
    redraw($("#decision"), { question: deck.question, mode: deck.mode, running: deck.running, replaying: this.replaying, locked: Boolean(deck.locked) }, (data) => this.#decision(data));
    this.#balance();
    this.#lanes();
    redraw($("#verdict"), { epoch: deck.epoch, scorecard: deck.scorecard, locked: deck.locked, replaying: this.replaying, running: deck.running, problem: this.lockProblem }, (data) => this.#verdict(data));
    redraw($("#records"), { locked: deck.locked, notes: deck.notes, archive: deck.archive, question: deck.question, replaying: this.replaying }, (data) => this.#records(data));
    const verdict = deck.locked?.verdict ?? deck.scorecard?.verdict;
    const news = verdict ? `${deck.locked?.sha256 ? "Locked" : "Verdict"}: ${VERDICTS[verdict]}` : "";
    if ($("#announce").textContent !== news) $("#announce").textContent = news;
    redraw($("#firewall"), { leaks: this.leaks }, () => this.#firewall());
    redraw($("#audit"), deck.audit, (entries) => this.#audit(entries));
  }

  #topbar() {
    const { deck, live } = this;
    const replay = deck.mode === "replay";
    const mode = $("#mode");
    mode.className = `mode ${replay ? "is-replay" : live.ready && !live.needsKey ? "is-live" : ""}`;
    const text = replay ? "Demo replay" : !live.ready ? "Loading" : live.needsKey ? "Live agents: connect an AI model" : "Live agents ready";
    if (mode.textContent !== text) mode.textContent = text;
    $("#shield-count").textContent = `${Object.values(PARTNER_RULE).filter((allowed) => !allowed).length} blocked`;
    const preset = MODEL_PRESETS.find((item) => item.id === live.model);
    $("#model-name").textContent = live.needsKey ? "Not connected" : preset ? preset.name : live.model.split("/").pop();
    redraw($("#model-presets"), { model: live.needsKey ? "" : live.model }, ({ model }) => MODEL_PRESETS.map((item) =>
      h("button", { type: "button", class: "preset", "data-key": item.id, "aria-pressed": String(item.id === model), onclick: () => this.on.model(item) },
        h("strong", {}, item.name), h("span", {}, item.maker), h("small", {}, item.note))));
  }

  #peers({ peers, live }) {
    const sites = [
      ...PEER_SITES.map((site) => ({ ...site, preset: true })),
      ...peers.filter((peer) => !PEER_SITES.some((site) => site.url === peer.id)).map((peer) => ({ url: peer.id, name: peer.name, purpose: peer.summary, origin: peer.origin })),
    ];
    return sites.map((site) => {
      const peer = peers.find((item) => item.id === site.url);
      const checked = peer?.state === "checked";
      return h("li", {},
        h("strong", {}, site.name),
        h("span", {}, site.purpose),
        peer ? h("span", { class: `peer-state ${checked ? "ok" : "no"}` }, peer.message) : null,
        h("div", { class: "row" },
          site.preset && !checked ? h("button", { type: "button", "data-key": `check-${site.url}`, disabled: peer?.state === "checking", onclick: () => this.on.connect(site) }, "Connect") : null,
          site.preset && checked ? h("button", { type: "button", "data-key": `ask-${site.url}`, onclick: () => this.on.askSite(site) }, live ? "Ask it" : "Ask it live") : null,
          peer && peer.state !== "checking" ? h("button", { type: "button", class: "quiet", "aria-label": `Remove ${site.name}`, onclick: () => this.on.removePeer(site.url) }, "Remove") : null));
    });
  }

  #decision({ question, mode, running, replaying, locked }) {
    const demo = DEMOS.find((item) => item.question === question);
    const heading = question
      ? [
          h("p", { class: "eyebrow" }, mode === "replay" ? "Demo replay: written in advance, no AI call" : running ? "Live: the agents are working" : locked ? "Locked" : "Live debate"),
          h("h1", { class: question.length > 90 ? "long" : "" }, question),
        ]
      : [
          code("SYS.READY // DECISION CONSOLE"),
          h("h1", {}, "Put a decision on the table."),
          h("p", { class: "lead" }, "An advocate, a critic and a judge argue it out side by side. No other site is contacted without your OK."),
        ];
    const controls = h("div", { class: "row" },
      replaying ? h("button", { type: "button", "data-key": "stop", onclick: this.on.stopReplay }, "Stop replay") : null,
      question && !replaying && !running ? h("button", { type: "button", "data-key": "new", onclick: this.on.newDecision }, "New decision") : null,
      question && mode === "replay" && !replaying && demo ? h("button", { type: "button", "data-key": "live", onclick: () => this.on.useLive(demo.question) }, "Run this one live") : null,
      !question ? h("button", { type: "button", class: "primary", "data-key": "own", onclick: () => this.on.useLive("") }, "Type my own") : null);
    const demos = h("div", { class: `demos${question ? " compact" : ""}` },
      h("p", { id: "demo-label" }, question ? "Demo replays" : "Or watch a demo replay. No key needed."),
      h("div", { class: "scenarios", role: "group", "aria-labelledby": "demo-label" }, DEMOS.map((item, index) =>
        h("button", { type: "button", class: "scenario", "data-key": `demo-${item.id}`, "aria-pressed": String(replaying === item.id), disabled: running, onclick: () => this.on.replay(item) },
          h("span", { class: "scenario-tag" }, `${number(index)} · ${item.category}`),
          h("strong", {}, item.label),
          question ? null : h("span", { class: "scenario-teaser" }, item.teaser)))));
    return [h("div", { class: "decision-head" }, h("div", {}, heading), controls), demos];
  }

  // These elements stay in place, so the bar moves instead of jumping.
  #balance() {
    const { deck } = this;
    const balance = balanceOf(deck.lane("advocate").position?.score, deck.lane("critic").position?.score);
    const box = $("#balance");
    box.classList.toggle("is-empty", balance.empty);
    box.style.setProperty("--advocate-score", String(balance.advocate ?? 0));
    box.style.setProperty("--critic-score", String(balance.critic ?? 0));
    box.style.setProperty("--needle", `${balance.needle}%`);
    for (const [id, text] of [["advocate", digits(balance.advocate)], ["critic", digits(balance.critic)], ["text", balance.text]]) {
      const element = $(`#balance-${id}`);
      if (element.textContent !== text) element.textContent = text;
    }
  }

  // Each lane redraws on its own, so work in one leaves the others alone.
  #lanes() {
    const { lanes } = this.deck;
    const box = $("#lanes");
    const cards = new Map([...box.children].map((card) => [card.dataset.lane, card]));
    for (const [id, card] of cards) if (!lanes.some((lane) => lane.id === id)) card.remove();
    lanes.forEach((lane, index) => {
      let card = cards.get(lane.id);
      if (!card) {
        card = h("article", { "data-lane": lane.id, "aria-label": lane.name });
        box.append(card);
      }
      const busy = ["thinking", "tool", "waiting"].includes(lane.status);
      card.className = `lane r-${lane.kind === "peer" ? "peer" : lane.id}${busy ? " is-busy" : ""}`;
      redraw(card, { lane, index }, () => this.#lane(lane, index, busy));
    });
  }

  #lane(lane, index, busy) {
    const { position } = lane;
    const last = lane.timeline.at(-1)?.text;
    const reveal = position && this.#isNew(`${this.deck.epoch}-${lane.id}-${position.headline}`) ? " is-new" : "";
    return [
      h("header", {}, h("h2", {}, h("span", { class: "lane-number", "aria-hidden": "true" }, number(index)), h("span", { class: "slashes", "aria-hidden": "true" }, "//"), h("span", {}, lane.name)), status(lane.status, lane.detail), h("p", {}, lane.kind === "peer" ? lane.origin : lane.job)),
      lane.detail && lane.status !== "done" ? h("p", { class: lane.status === "error" ? "lane-error" : "lane-now" }, lane.detail) : null,
      busy && !lane.detail && last ? h("p", { class: "lane-now" }, last) : null,
      position
        ? [
            h("p", { class: "headline" }, position.headline),
            h("ul", { class: "points" }, position.points.map((point) => h("li", {}, point))),
            h("div", { class: `score${reveal}` }, h("span", {}, MEASURES[lane.id]), h("strong", {}, `${position.score}/100`), gauge(position.score)),
          ]
        : lane.answer
          ? h("p", { class: "answer" }, lane.answer)
          : !busy && !lane.detail && GUIDE[lane.id]
            ? h("div", { class: "guide" }, h("p", {}, `The ${lane.name.toLowerCase()} will tell you`), h("ul", { class: "points" }, GUIDE[lane.id].map((item) => h("li", {}, item))))
            : !busy && !lane.detail ? h("p", { class: "lane-empty" }, "Not asked yet") : null,
      lane.timeline.length
        ? h("details", { class: "timeline", "data-key": `steps-${lane.id}` }, h("summary", { "data-key": `timeline-${lane.id}` }, `${lane.timeline.length} ${lane.timeline.length === 1 ? "step" : "steps"}`),
            h("ol", {}, lane.timeline.map((event) => h("li", {}, h("time", {}, time(event.at)), event.text))))
        : null,
    ];
  }

  #verdict({ epoch, scorecard, locked, replaying, running, problem }) {
    if (!scorecard) return [];
    const verdict = locked?.verdict ?? scorecard.verdict;
    const reveal = this.#isNew(`${epoch}-verdict-${scorecard.verdict}-${scorecard.summary}`) ? " is-new" : "";
    const reading = (label, value) => h("div", { class: "reading" }, h("span", {}, label), h("strong", {}, `${value}%`), gauge(value));
    return h("div", { class: `panel scorecard v-${verdict}${reveal}` },
      h("div", { class: "stamp" },
        code(!locked ? "VERDICT // DRAFT" : locked.sha256 ? "VERDICT // LOCKED" : "VERDICT // LOCKING"),
        h("p", { class: "stamp-mark" }, h("span", { "aria-hidden": "true" }, "[ "), VERDICTS[verdict], h("span", { "aria-hidden": "true" }, " ]")),
        reading("Confidence", scorecard.confidence),
        scorecard.evidence === null ? null : reading("Facts known", scorecard.evidence)),
      h("div", { class: "finding" },
        h("h2", {}, scorecard.summary),
        verdict === scorecard.verdict ? null : h("p", { class: "hint" }, `The judge said ${VERDICTS[scorecard.verdict]}. You locked ${VERDICTS[verdict]}.`),
        h("div", { class: "columns" },
          h("div", {}, h("h3", {}, "Top risks"), h("ol", { class: "risks" }, scorecard.risks.map((risk) => h("li", {}, risk)))),
          h("div", {}, h("h3", {}, "Next steps, starting this week"), h("ul", { class: "steps" }, scorecard.next_steps.map((step, index) => this.#step(step, `${epoch}-${index}-${step}`, index)))))),
      h("div", { class: "verdict-actions" },
        locked || replaying ? null : h("button", { type: "button", class: "primary", "data-key": "lock", disabled: running, onclick: this.on.lock }, "Lock this decision"),
        this.#exports(null, `page-${epoch}`, Boolean(locked && !locked.sha256))),
      problem ? h("p", { class: "lane-error", role: "alert" }, problem) : null);
  }

  #step(step, key, index) {
    const change = (event) => (event.target.checked ? this.ticked.add(key) : this.ticked.delete(key));
    return h("li", {}, h("label", {}, h("input", { type: "checkbox", "data-key": `step-${index}`, checked: this.ticked.has(key), onchange: change }), h("span", {}, step)));
  }

  // The export buttons for a locked record, or for the result on the page when record is null.
  // The section can redraw while a file is made, so the answer is kept and written to
  // whichever status line is on the page by then.
  #exports(record, key, disabled = false) {
    const result = h("span", { class: "hint", role: "status", "data-export": key }, this.exported.get(key) ?? "");
    const button = (kind, label) => h("button", { type: "button", "data-key": `${kind}-${key}`, disabled, onclick: async () => {
      this.exported.set(key, await this.on.exportCard(kind, record));
      const line = document.querySelector(`[data-export="${CSS.escape(key)}"]`);
      if (line) line.textContent = this.exported.get(key);
    } }, label);
    return h("div", { class: "row", role: "group", "aria-label": "Export the decision card" }, button("copy", "Copy Markdown"), button("md", "Download .md"), button("png", "Download card PNG"), result);
  }

  #records({ locked, notes, archive, question, replaying }) {
    const parts = [];
    if (question && (notes.length || !(replaying || locked))) {
      parts.push(h("div", { class: "panel notes" },
        h("h2", {}, "Notes and limits"),
        notes.length ? h("ul", {}, notes.map((note) => h("li", {}, h("span", {}, note.kind === "constraint" ? h("strong", {}, "Limit: ") : null, note.text),
          locked ? null : h("button", { type: "button", class: "quiet", "aria-label": `Remove note: ${note.text}`, onclick: () => this.on.removeNote(note.id) }, "Remove")))) : null,
        locked ? null : h("form", { class: "row", onsubmit: this.on.addNote },
          h("input", { type: "text", name: "note", maxlength: "400", "aria-label": "Add a note or limit", placeholder: "Such as: must stay under $20,000", autocomplete: "off", "data-key": "note" }),
          h("button", { type: "submit" }, "Add"))));
    }
    if (archive.length) {
      parts.push(h("div", { class: "panel archive" }, code("LOG.LOCKED"), h("h2", {}, "Locked decisions"), h("ul", {}, archive.map((record) => this.#record(record)))));
    }
    return parts;
  }

  #record(record) {
    const result = h("span", { class: "hint", role: "status" });
    const verify = async () => {
      result.textContent = (await verifyRecord(record)) ? "The record matches its fingerprint" : "The record does not match its fingerprint";
    };
    return h("li", {},
      h("div", {}, h("strong", { class: `mini-stamp v-${record.verdict}` }, VERDICTS[record.verdict]), record.source === "demo" ? h("span", { class: "chip" }, "Demo") : null, h("span", {}, record.question)),
      h("p", { class: "hint" }, `Locked ${new Date(record.locked_at).toLocaleString()}`),
      h("code", { class: "hash" }, record.sha256 || "Creating fingerprint"),
      h("div", { class: "row" },
        h("button", { type: "button", onclick: verify }, "Verify"),
        h("button", { type: "button", onclick: () => this.on.download(record) }, "Download JSON"), result),
      this.#exports(record, record.sha256));
  }

  #firewall() {
    const tested = this.leaks !== null;
    return h("table", { class: `matrix${tested ? " tested" : ""}` },
      h("thead", {}, h("tr", {}, ["Private field", "Sample value", "Other sites"].map((title) => h("th", { scope: "col" }, title)))),
      h("tbody", {}, SAMPLE_CONTEXT.map(({ name, label, value }) => {
        const allowed = PARTNER_RULE[name] === true;
        return h("tr", { class: allowed ? "ok" : "no" },
          h("th", { scope: "row" }, label, h("code", {}, name)),
          h("td", { class: "field-value" }, value),
          h("td", {}, h("span", { class: `badge ${allowed ? "ok" : "no"}` }, allowed ? "Shareable" : "Blocked")));
      })));
  }

  #audit(entries) {
    if (!entries.length) return h("p", { class: "empty" }, "Every approval, refusal and tool call shows up here. API keys are never logged.");
    return h("ol", { class: "log" }, entries.map((entry) => h("li", {},
      h("time", { datetime: entry.at }, time(entry.at)),
      h("span", { class: `tag t-${logTag(entry)}` }, TAGS[logTag(entry)]),
      h("strong", { class: ["Allowed", "Done", "Confirmed"].includes(entry.decision) ? "ok" : "no" }, entry.decision),
      h("span", { class: "log-detail" }, [entry.origin && new URL(entry.origin, location.href).host, entry.detail, entry.fields.length ? entry.fields.join(", ") : ""].filter(Boolean).join(": ")),
      entry.simulated ? h("span", { class: "chip" }, "Simulated") : null)));
  }
}
