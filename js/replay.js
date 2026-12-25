// Plays a scripted debate through the same store and the same dialogs as a live one. It
// contacts no site and no model. It stops at each question, because the visitor's answer
// is the point of the demo.
import { PEER_SITES } from "./presets.js";
import { settle } from "./consent.js";
import { privateValuesIn, splitFields } from "./privacy.js";

export function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

// askConsent(details, signal) and askLock(preview, signal) show the page's dialogs.
export async function playDemo(deck, demo, { askConsent, askLock, signal, wait = pause }) {
  const { judge } = demo;
  const site = PEER_SITES[0];
  const think = (role, index) => {
    deck.setStatus(role, "thinking");
    deck.addEvent(role, demo[role].thoughts[index]);
  };
  const record = (role) => {
    const { thoughts, ...position } = demo[role];
    deck.setStatus(role, "tool", "Writing its position");
    deck.recordPosition({ role, ...position });
    deck.setStatus(role, "done");
  };

  deck.newDecision(demo.question, "replay");
  await wait(350, signal);
  think("advocate", 0);
  await wait(450, signal);
  think("critic", 0);
  await wait(800, signal);
  think("advocate", 1);
  await wait(500, signal);
  think("critic", 1);
  await wait(700, signal);
  record("advocate");
  await wait(600, signal);
  record("critic");
  await wait(400, signal);
  think("judge", 0);
  await wait(900, signal);
  think("judge", 1);
  await wait(600, signal);

  // An outside opinion, which needs the visitor's approval.
  const { sent, blocked } = splitFields(deck.privateContext);
  const requestText = `Is this verdict fair or flattering? "${judge.headline}"`;
  deck.setStatus("judge", "waiting", `Wants a second opinion from ${site.name}`);
  const answer = privateValuesIn(requestText, deck.privateContext).length
    ? "decline"
    : settle(await askConsent({ site, requestText, sent, blocked, simulated: true }, signal));
  signal?.throwIfAborted();
  const allowed = answer === "allow";
  deck.log({
    type: "consent",
    decision: allowed ? "Allowed" : "Declined",
    origin: site.origin,
    detail: allowed ? "Replay only: the site was not contacted" : "Nothing was sent",
    fields: allowed ? sent : [],
    simulated: true,
  });
  if (allowed) {
    deck.ensurePeerLane(site.url, site.name, site.origin);
    deck.setStatus(site.url, "thinking");
    deck.log({ type: "firewall", decision: "Blocked", origin: site.origin, detail: "Private fields held back", fields: blocked, simulated: true });
    await wait(1000, signal);
    deck.setAnswer(site.url, "Scripted reply: the verdict disagrees with part of what the visitor hoped to hear and gives a reason, so it does not read as flattery.");
    deck.setStatus(site.url, "done");
  } else {
    deck.addEvent("judge", `You declined, so ${site.name} was not asked`);
  }

  deck.setStatus("judge", "thinking");
  await wait(700, signal);
  record("judge");
  await wait(1500, signal);

  const args = { verdict: judge.verdict, rationale: demo.rationale };
  const check = deck.checkLock(args);
  if (!check.ok) return;
  if ((await askLock(check.preview, signal)) === true && !signal?.aborted) {
    deck.approveLock(check.preview);
    await deck.lockDecision(args);
  } else if (!signal?.aborted) {
    deck.log({ type: "lock", decision: "Cancelled", detail: "Nothing was locked", simulated: true });
  }
}
