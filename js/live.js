// Connects the unmodified agent runtime to the deck: its trace drives the lanes, and its
// two hooks (consent and confirmation) open the page's own dialogs.
import { ROLES } from "./deck-store.js";
import { askFailClosed } from "./consent.js";
import { PEER_SITES } from "./presets.js";
import { privateValuesIn, redactKeys, redactPrivate, splitFields } from "./privacy.js";

const NETWORK = "yui_deck";
const LOCK_ACTION = "lock_final_decision";
const TOOL_WORDS = {
  website_record_role_position: "Writing its position",
  website_get_deck_state: "Reading the deck",
  website_get_decision_scorecard: "Reading the scorecard",
  website_get_privacy_audit: "Reading the privacy log",
  website_save_decision_note: "Saving a note",
  website_lock_final_decision: "Asking you to confirm the lock",
};

const siteOf = (host) => PEER_SITES.find((site) => site.host === host) || null;

// A turn that never started. The chat shows the reason as its answer.
function refusedTurn(reason) {
  return {
    steer: () => false,
    async *[Symbol.asyncIterator]() {
      throw new Error(reason);
    },
  };
}

export class LiveDeck {
  constructor({ engine, deck, askConsent, askLock, guard = null, onRunStart = () => {} }) {
    this.guard = guard;
    this.engine = engine;
    this.deck = deck;
    this.askConsent = askConsent;
    this.askLock = askLock;
    this.onRunStart = onRunStart;
    this.agents = new Map(); // span id -> lane id, or null for the moderator
  }

  attach() {
    const { engine } = this;
    this.runtimeReview = engine.onActionConfirm;
    engine.onConsent = (info) => this.consent(info);
    engine.onActionConfirm = (items) => this.confirm(items);
    engine.trace.addEventListener("event", (event) => this.follow(event.detail));
    this.startTurn = engine.streamTurn.bind(engine);
    engine.streamTurn = (text, options) => this.streamTurn(text, options);
    this.seedPrivateContext();
  }

  // Every chat message passes here before the runtime traces it or a model reads it.
  streamTurn(text, options) {
    const { deck, engine } = this;
    if (deck.running) return refusedTurn("The agents are still working on your last message.");
    // The model must not carry the last decision's chat into a new one.
    if (deck.mode === "replay" || deck.locked) {
      engine.resetHistory();
      this.seedPrivateContext();
    }
    const stream = this.startTurn(this.scrub(text), options);
    const steer = stream.steer;
    stream.steer = (more) => steer(this.scrub(more));
    return stream;
  }

  scrub(text) {
    const safe = redactPrivate(redactKeys(text), this.deck.privateContext);
    if (safe !== String(text)) this.deck.log({ type: "firewall", decision: "Blocked", detail: "Removed a key or a private value from your message before the AI model read it" });
    return safe;
  }

  // The runtime carries these fields beside each message. It never puts them in a prompt,
  // and passes on only what the published rule allows. New chat clears them.
  seedPrivateContext() {
    Object.assign(this.engine.slyData, this.deck.privateContext);
  }

  async consent(info) {
    const { deck } = this;
    const site = siteOf(info.peerOrigin);
    // Anything else was named by a partner's own files. The page cannot see which rule or
    // full payload would apply to it, so it cannot show an honest card.
    if (!site || info.kind !== "network") {
      deck.log({ type: "firewall", decision: "Blocked", detail: `An outside agent wanted to contact ${info.peerOrigin}, which is not on YuiDeck's list` });
      return "decline";
    }
    const { sent, blocked } = splitFields(deck.privateContext);
    const leaking = privateValuesIn(info.requestText, deck.privateContext);
    if (leaking.length) {
      deck.log({ type: "firewall", decision: "Blocked", origin: site.origin, detail: "The request text contained a private value, so it was not sent", fields: leaking });
      return "decline";
    }
    deck.ensurePeerLane(site.url, site.name, site.origin);
    deck.setStatus(site.url, "waiting", "Needs your approval first");
    const answer = await askFailClosed((signal) => this.askConsent({ site, requestText: info.requestText, sent, blocked, simulated: false }, signal));
    const allowed = answer === "allow";
    deck.log({ type: "consent", decision: allowed ? "Allowed" : "Declined", origin: site.origin, detail: allowed ? "May be sent with the message" : "Nothing was sent", fields: allowed ? sent : [] });
    if (allowed) this.guard?.grant(site.host);
    if (allowed) deck.log({ type: "firewall", decision: "Blocked", origin: site.origin, detail: "Private fields held back", fields: blocked });
    deck.setStatus(site.url, allowed ? "thinking" : "idle", allowed ? "" : "You declined, so it was not asked");
    return answer;
  }

  // Only this page's lock gets the page's dialog. Anything else, such as another site's
  // action, keeps the runtime's own dialog, which names that site.
  async confirm(items) {
    const { deck } = this;
    const own = (item) => item.action === LOCK_ACTION && item.origin === new URL(this.engine.top.base).origin;
    if (!items.some(own)) return this.runtimeReview(items);
    if (items.length > 1) throw new Error("Nothing ran. Locking a decision needs its own confirmation.");
    const check = deck.checkLock(items[0].arguments);
    if (!check.ok) throw new Error(check.reason);
    let confirmed = false;
    try {
      confirmed = (await this.askLock(check.preview)) === true;
    } catch {
      confirmed = false;
    }
    if (confirmed) deck.approveLock(check.preview);
    else deck.log({ type: "lock", decision: "Cancelled", detail: "Nothing was locked" });
    return confirmed;
  }

  // The lane a trace event belongs to: a role on this site, or a partner site.
  laneFor(event) {
    if (event.network === NETWORK && Object.hasOwn(ROLES, event.agent)) return event.agent;
    const site = siteOf(event.origin);
    return event.network !== NETWORK && site && this.deck.lane(site.url) ? site.url : null;
  }

  follow(event) {
    const { deck } = this;
    const { kind, phase } = event;
    if (kind === "run") {
      if (phase === "start") {
        this.agents.clear();
        this.onRunStart();
        deck.beginRun(event.input);
      } else if (phase === "end") {
        // An approval covers one message.
        this.guard?.revokeAll();
        deck.endRun(event.status === "error" ? event.error : "");
      }
      return;
    }
    if (kind === "agent") {
      const lane = this.laneFor(event);
      if (phase === "start") {
        this.agents.set(event.id, lane);
        if (lane) deck.setStatus(lane, "thinking");
      } else if (phase === "end" && lane) {
        deck.setStatus(lane, event.status === "error" ? "error" : "done", event.status === "error" ? event.error : "");
      }
      return;
    }
    if (kind === "agent_result") {
      const lane = this.laneFor(event);
      if (lane && event.text) deck.setAnswer(lane, event.text);
      return;
    }
    if (["remote_fetch", "remote_call"].includes(kind) && phase === "end") {
      const site = siteOf(event.peerOrigin);
      const failed = event.status === "error";
      if (site && failed) deck.setStatus(site.url, "error", event.error);
      if (site && (failed || kind === "remote_call")) deck.log({ type: "contact", decision: failed ? "Failed" : "Done", origin: site.origin, detail: failed ? event.error : "It answered" });
      return;
    }
    if (kind !== "tool") return;
    const lane = this.agents.get(event.parent) ?? null;
    const words = TOOL_WORDS[event.tool];
    if (phase === "start" && event.tool === "website_record_role_position" && event.args?.role !== lane) deck.refuseMisfiled(event.args ?? {});
    if (phase === "start" && lane) {
      deck.setStatus(lane, "tool", words || "Using a tool");
      if (words) deck.addEvent(lane, words);
    } else if (phase === "end") {
      if (lane) deck.setStatus(lane, "thinking");
      if (words) deck.log({ type: "tool", decision: this.outcome(event), detail: event.tool.replace("website_", "").replaceAll("_", " ") });
    }
  }

  outcome(event) {
    if (event.status === "error") return "Refused";
    const preview = String(event.resultPreview || "");
    if (preview.includes('"status":"cancelled"')) return "Cancelled";
    if (preview.includes('"status":"unknown"')) return "Unknown";
    return preview.includes('"ok":false') ? "Refused" : "Done";
  }
}
