// The two questions YuiDeck asks before something leaves the page or becomes permanent.
// Both start with focus on the heading, so a stray Enter agrees to nothing, and both treat
// every way of closing except the one confirm button as No.
import { h } from "./dom.js";
import { VERDICTS } from "./deck-store.js";
import { SAMPLE_CONTEXT } from "./privacy.js";

const LABELS = Object.fromEntries(SAMPLE_CONTEXT.map(({ name, label }) => [name, label]));
let sequence = 0;

// gate is the small label under the warning stripes. The stripes mark a decision only the
// visitor can make.
function ask({ gate, title, body, yes, no, signal }) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const id = `ask-${++sequence}`;
    const before = document.activeElement;
    const dialog = h("dialog", { class: "sheet gate", "aria-labelledby": id });
    const close = () => dialog.close("");
    dialog.append(
      h("div", { class: "hazard", "aria-hidden": "true" }),
      h("p", { class: "code", "aria-hidden": "true" }, gate),
      h("h2", { id, tabindex: "-1", autofocus: true }, title),
      ...body,
      h("div", { class: "sheet-actions" },
        h("button", { type: "button", class: "primary", onclick: () => dialog.close("yes") }, yes),
        h("button", { type: "button", onclick: close }, no)),
    );
    dialog.addEventListener("close", () => {
      signal?.removeEventListener("abort", close);
      dialog.remove();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
      resolve(dialog.returnValue === "yes");
    }, { once: true });
    signal?.addEventListener("abort", close, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}

const row = (term, value) => [h("dt", {}, term), h("dd", {}, value)];
const chips = (names, kind) => h("ul", { class: "chips" }, names.map((name) => h("li", { class: `chip ${kind}`, title: name }, LABELS[name] || name)));

// Resolves with "allow" or "decline".
export async function askConsent({ site, requestText = "", sent = [], blocked = [], simulated = false, inspect = false }, signal) {
  const body = [
    simulated ? h("p", { class: "banner" }, "Demo replay. Whatever you choose, no site is contacted.") : null,
    h("dl", { class: "facts" },
      row("Address", h("code", {}, site.origin)),
      row("Why", inspect ? "Read its public agent files so you can review them" : (site.purpose || "One of the agents asked for its help")),
      requestText ? row("Message", requestText) : null,
      row("May be sent", inspect ? "Nothing from this page. Only a request for its public files." : (sent.length ? chips(sent, "ok") : "Only the message")),
      row("Blocked", chips(blocked, "no"))),
    h("p", { class: "hint" }, "This allows one contact. Closing this card, or no answer within 2 minutes, means no."),
  ].filter(Boolean);
  const yes = await ask({ gate: "SAFETY GATE // YOUR CONSENT", title: inspect ? `Check ${site.name}?` : `Contact ${site.name}?`, body, yes: "Allow once", no: "Decline", signal });
  return yes ? "allow" : "decline";
}

// Resolves with true only when the visitor presses the lock button.
export function askLock(preview, signal, { simulated = false } = {}) {
  const body = [
    simulated ? h("p", { class: "banner" }, "Demo replay. A demo record stays in this tab only.") : null,
    h("p", {}, "This saves a read-only record with a fingerprint. You can't unlock it or edit it here."),
    h("dl", { class: "facts" },
      row("Decision", preview.question),
      row("Verdict", h("strong", {}, VERDICTS[preview.verdict])),
      row("Reason", preview.rationale),
      row("Also saved", [`${Object.keys(preview.positions).length} positions`, preview.scorecard ? "the scorecard" : null, `${preview.notes.length} notes`].filter(Boolean).join(", ")),
      row("Saved to", simulated ? "This tab only" : `This browser only, on ${location.host}`)),
    h("details", {}, h("summary", {}, "See everything it saves"), h("pre", {}, JSON.stringify(preview, null, 2))),
  ].filter(Boolean);
  return ask({ gate: "FINAL GATE // CANNOT BE UNDONE", title: "Lock this decision?", body, yes: "Lock decision", no: "Cancel", signal });
}
