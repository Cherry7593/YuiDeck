// Draws the deck. Each section redraws only when its own data changes.
import { h, redraw } from "./dom.js";
import { ROLES, STATUSES, VERDICTS, verifyRecord } from "./deck-store.js";
import { DEMOS } from "./demos.js";
import { MODEL_PRESETS, PEER_SITES } from "./presets.js";
import { PARTNER_RULE, SAMPLE_CONTEXT } from "./privacy.js";

const $ = (selector) => document.querySelector(selector);
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const status = (id, detail = "") => h("span", { class: `status s-${id}`, title: detail }, STATUSES[id]);

export class View {
  constructor(deck, on) {
    this.deck = deck;
    this.on = on;
    this.replaying = null;
    this.live = { ready: false, needsKey: true, model: "" };
    this.leaks = null;
    this.lockProblem = "";
  }

  render() {
    const { deck } = this;
    this.#topbar();
    redraw($("#squad-roles"), deck.lanes.filter((lane) => lane.kind === "role").map(({ id, name, job, status: state }) => ({ id, name, job, state })), (roles) =>
      roles.map((role) => h("li", { class: `r-${role.id}` }, h("div", {}, h("strong", {}, role.name), h("span", {}, role.job)), status(role.state))));
    redraw($("#peer-list"), { peers: deck.peers, live: this.live.ready && !this.live.needsKey }, (data) => this.#peers(data));
    redraw($("#decision"), { question: deck.question, mode: deck.mode, running: deck.running, replaying: this.replaying, locked: Boolean(deck.locked) }, (data) => this.#decision(data));
    redraw($("#lanes"), deck.lanes, (lanes) => lanes.map((lane) => this.#lane(lane)));
    redraw($("#verdict"), { scorecard: deck.scorecard, locked: deck.locked, notes: deck.notes, archive: deck.archive, question: deck.question, replaying: this.replaying, running: deck.running, problem: this.lockProblem }, (data) => this.#verdict(data));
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
          h("h1", {}, "Put a decision on the table."),
          h("p", { class: "lead" }, "An advocate, a critic and a judge argue it out side by side. No other site is contacted without your OK."),
        ];
    const controls = h("div", { class: "row" },
      replaying ? h("button", { type: "button", "data-key": "stop", onclick: this.on.stopReplay }, "Stop replay") : null,
      question && !replaying && !running ? h("button", { type: "button", "data-key": "new", onclick: this.on.newDecision }, "New decision") : null,
      question && mode === "replay" && !replaying && demo ? h("button", { type: "button", "data-key": "live", onclick: () => this.on.useLive(demo.question) }, "Run this one live") : null,
      !question ? h("button", { type: "button", "data-key": "own", onclick: () => this.on.useLive("") }, "Type my own") : null);
    const demos = h("div", { class: "demos" },
      h("p", { id: "demo-label" }, "Watch a replay, no key needed"),
      h("div", { class: "row", role: "group", "aria-labelledby": "demo-label" }, DEMOS.map((item) =>
        h("button", { type: "button", class: question ? "" : "primary", "data-key": `demo-${item.id}`, "aria-pressed": String(replaying === item.id), disabled: running, onclick: () => this.on.replay(item) }, item.label))));
    return [h("div", { class: "decision-head" }, h("div", {}, heading), controls), demos];
  }

  #lane(lane) {
    const { position } = lane;
    const busy = ["thinking", "tool", "waiting"].includes(lane.status);
    const last = lane.timeline.at(-1)?.text;
    const measure = { advocate: "Strength of the case", critic: "Seriousness of the problems", judge: "Overall quality" }[lane.id];
    return h("article", { class: `lane r-${lane.kind === "peer" ? "peer" : lane.id}${busy ? " is-busy" : ""}`, "aria-label": lane.name },
      h("header", {}, h("h2", {}, lane.name), status(lane.status, lane.detail), h("p", {}, lane.kind === "peer" ? lane.origin : lane.job)),
      lane.detail && lane.status !== "done" ? h("p", { class: lane.status === "error" ? "lane-error" : "lane-now" }, lane.detail) : null,
      busy && !lane.detail && last ? h("p", { class: "lane-now" }, last) : null,
      position
        ? [
            h("p", { class: "headline" }, position.headline),
            h("ul", { class: "points" }, position.points.map((point) => h("li", {}, point))),
            h("div", { class: "score" }, h("span", {}, measure), h("strong", {}, `${position.score}/100`), h("i", { class: "bar", "aria-hidden": "true", style: { "--value": `${position.score}%` } })),
          ]
        : lane.answer
          ? h("p", { class: "answer" }, lane.answer)
          : !busy && !lane.detail ? h("p", { class: "lane-empty" }, "Waiting for a decision") : null,
      lane.timeline.length
        ? h("details", { class: "timeline", "data-key": `steps-${lane.id}` }, h("summary", { "data-key": `timeline-${lane.id}` }, `${lane.timeline.length} ${lane.timeline.length === 1 ? "step" : "steps"}`),
            h("ol", {}, lane.timeline.map((event) => h("li", {}, h("time", {}, time(event.at)), event.text))))
        : null);
  }

  #verdict({ scorecard, locked, notes, archive, question, replaying, running, problem }) {
    const parts = [];
    if (scorecard) {
      parts.push(h("div", { class: `panel scorecard v-${scorecard.verdict}` },
        h("div", { class: "stamp" },
          h("strong", {}, VERDICTS[scorecard.verdict]),
          h("p", {}, `${scorecard.confidence}% confident`),
          scorecard.evidence === null ? null : h("p", {}, `${scorecard.evidence}% of the facts known`)),
        h("div", {}, h("h2", {}, "Top risks"), h("ol", {}, scorecard.risks.map((risk) => h("li", {}, risk)))),
        h("div", {}, h("h2", {}, "Next steps"), h("ol", {}, scorecard.next_steps.map((step) => h("li", {}, step)))),
        locked || replaying ? null : h("button", { type: "button", class: "primary", "data-key": "lock", disabled: running, onclick: this.on.lock }, "Lock this decision"),
        problem ? h("p", { class: "lane-error", role: "alert" }, problem) : null));
    }
    if (question && (notes.length || !(replaying || locked))) {
      parts.push(h("div", { class: "panel notes" },
        h("h2", {}, "Notes and limits"),
        notes.length ? h("ul", {}, notes.map((note) => h("li", {}, note.kind === "constraint" ? h("strong", {}, "Limit: ") : null, note.text,
          locked ? null : h("button", { type: "button", class: "quiet", "aria-label": `Remove note: ${note.text}`, onclick: () => this.on.removeNote(note.id) }, "Remove")))) : null,
        locked ? null : h("form", { class: "row", onsubmit: this.on.addNote },
          h("input", { type: "text", name: "note", maxlength: "400", "aria-label": "Add a note or limit", placeholder: "Such as: must stay under $20,000", autocomplete: "off", "data-key": "note" }),
          h("button", { type: "submit" }, "Add"))));
    }
    if (archive.length) {
      parts.push(h("div", { class: "panel archive" }, h("h2", {}, "Locked decisions"), h("ul", {}, archive.map((record) => this.#record(record)))));
    }
    return parts;
  }

  #record(record) {
    const result = h("span", { class: "hint", role: "status" });
    const verify = async () => {
      result.textContent = (await verifyRecord(record)) ? "The record matches its fingerprint" : "The record does not match its fingerprint";
    };
    return h("li", {},
      h("div", {}, h("strong", {}, VERDICTS[record.verdict]), record.source === "demo" ? h("span", { class: "chip" }, "Demo") : null, h("span", {}, record.question)),
      h("p", { class: "hint" }, `Locked ${new Date(record.locked_at).toLocaleString()}`),
      h("code", { class: "hash" }, record.sha256 || "Creating fingerprint"),
      h("div", { class: "row" },
        h("button", { type: "button", onclick: () => this.on.download(record) }, "Download JSON"),
        h("button", { type: "button", onclick: verify }, "Verify"), result));
  }

  #firewall() {
    return h("ul", { class: "fields" }, SAMPLE_CONTEXT.map(({ name, label, value }) => {
      const allowed = PARTNER_RULE[name] === true;
      const tested = this.leaks !== null;
      return h("li", { class: `${allowed ? "ok" : "no"}${tested ? " tested" : ""}` },
        h("div", {}, h("strong", {}, label), h("code", {}, name)),
        h("span", { class: "field-value" }, value),
        h("span", { class: `chip ${allowed ? "ok" : "no"}` }, allowed ? "Shareable" : "Blocked"));
    }));
  }

  #audit(entries) {
    if (!entries.length) return h("p", { class: "empty" }, "Every approval, refusal and tool call shows up here. API keys are never logged.");
    return h("ol", { class: "log" }, entries.map((entry) => h("li", {},
      h("time", {}, time(entry.at)),
      h("strong", { class: ["Allowed", "Done", "Confirmed"].includes(entry.decision) ? "ok" : "no" }, entry.decision),
      h("span", {}, [entry.origin && new URL(entry.origin, location.href).host, entry.detail, entry.fields.length ? entry.fields.join(", ") : ""].filter(Boolean).join(": ")),
      entry.simulated ? h("span", { class: "chip" }, "Simulated") : null)));
  }
}
