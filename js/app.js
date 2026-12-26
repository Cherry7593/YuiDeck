// Starts the page: draws the deck, wires the buttons, then boots the unmodified runtime.
import { deck } from "./deck.js";
import { ROLES } from "./deck-store.js";
import { askFailClosed } from "./consent.js";
import { askConsent, askLock } from "./dialogs.js";
import { h } from "./dom.js";
import { cardFromDeck, cardFromRecord, fileName, toMarkdown, toPng } from "./export-card.js";
import { inspectJson, inspectUrl, parseTarget } from "./external-agent.js";
import { FetchGuard } from "./fetch-guard.js";
import { keepKeysOutOfCookies } from "./key-cookie.js";
import { LiveDeck } from "./live.js";
import { OPENROUTER_ROUTER, PEER_SITES } from "./presets.js";
import { privateValuesIn, splitFields } from "./privacy.js";
import { playDemo } from "./replay.js";
import { startTabs } from "./tabs.js";
import { View } from "./view.js";

const $ = (selector) => document.querySelector(selector);
const siteBase = new URL("../", import.meta.url).href;
let replay = null; // the running replay's AbortController
let engine = null;

const AI_HOSTS = ["openrouter.ai", "api.otari.ai", "eu.api.otari.ai"]; // sign-in and the default routes
const hostOf = (url) => {
  try {
    return new URL(url, location.href).host;
  } catch {
    return "";
  }
};
const guard = new FetchGuard({
  fetchImpl: window.fetch.bind(window),
  // This site, the sign-in providers, the provider in use and the one typed in the settings.
  fixedHosts: () => new Set([location.host, ...AI_HOSTS, hostOf(engine?.top?.llm?.baseUrl), hostOf($("#ns-router")?.value)].filter(Boolean)),
  onBlock: (host) => deck.log({ type: "firewall", decision: "Blocked", detail: `A request to ${host}, which you had not approved` }),
});
window.fetch = guard.fetch;
keepKeysOutOfCookies();

// The buttons at the top swap with each step, so the pressed one may be gone after a
// redraw. Hand its keyboard focus to the one that took its place.
function refocus(key) {
  view.render();
  if (document.activeElement === document.body) $(`#decision [data-key="${key}"]`)?.focus({ preventScroll: true });
}

// --- Replay ------------------------------------------------------------------

function stopReplay() {
  replay?.abort(new DOMException("Replay stopped", "AbortError"));
  replay = null;
  view.replaying = null;
}

async function startReplay(demo) {
  if (deck.running) return;
  stopReplay();
  const mine = new AbortController();
  replay = mine;
  waiting = null;
  view.replaying = demo.id;
  try {
    const playing = playDemo(deck, demo, {
      signal: mine.signal,
      askConsent: (details, signal) => askFailClosed((inner) => askConsent(details, inner), { signal }),
      askLock: (preview, signal) => askLock(preview, signal, { simulated: true }),
    });
    refocus("stop");
    await playing;
  } catch (error) {
    // Whoever stopped the replay also tidies the deck. A live run may own it by now.
    if (error?.name !== "AbortError") throw error;
  } finally {
    if (replay === mine) {
      replay = null;
      view.replaying = null;
      refocus("new");
    }
  }
}

// --- Live input ----------------------------------------------------------------

let waiting = null; // a question asked for before the live agents loaded

function useLive(text) {
  const input = $("#ns-input");
  $("#live").scrollIntoView({ block: "nearest" });
  waiting = input ? null : text;
  if (!input) return;
  if (text) input.value = text;
  input.focus();
}

function newDecision() {
  stopReplay();
  $("#ns-newchat")?.click();
  deck.newDecision();
  refocus("demo");
}

async function lockFromPage() {
  const { scorecard } = deck;
  if (!scorecard || deck.running) return;
  view.lockProblem = "";
  const args = { verdict: scorecard.verdict, rationale: scorecard.summary };
  const check = deck.checkLock(args);
  if (!check.ok) return;
  if ((await askLock(check.preview, undefined, { simulated: deck.mode === "replay" })) !== true) {
    deck.log({ type: "lock", decision: "Cancelled", detail: "Nothing was locked", simulated: deck.mode === "replay" });
    return;
  }
  deck.approveLock(check.preview);
  const result = await deck.lockDecision(args);
  if (!result.ok) view.lockProblem = result.reason;
  view.render();
}

function save(name, blob) {
  const url = URL.createObjectURL(blob);
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const download = (record) => save(`yuideck-decision-${String(record.sha256).slice(0, 12)}.json`, new Blob([`${JSON.stringify(record, null, 2)}\n`], { type: "application/json" }));

// Copies or saves the decision card: a locked record's, or the one on the page. Returns
// what to tell the visitor.
async function exportCard(kind, record) {
  try {
    const card = record ? cardFromRecord(record) : cardFromDeck(deck);
    if (!card) return "There is no result to export yet.";
    if (kind === "copy") {
      await navigator.clipboard.writeText(toMarkdown(card));
      return "Copied. Paste it anywhere.";
    }
    const name = fileName(card, kind);
    save(name, kind === "png" ? await toPng(card) : new Blob([toMarkdown(card)], { type: "text/markdown;charset=utf-8" }));
    return `Saved as ${name}`;
  } catch {
    return kind === "copy" ? "Your browser blocked copying. Download the .md file instead." : "Your browser could not make the file. Try the other format.";
  }
}

// The runtime checks the model before it starts, and takes a second Enter meanwhile as a
// second message. Drop a repeat until the first one starts.
function ignoreDoubleSend() {
  const input = $("#ns-input");
  let last = { text: "", at: 0 };
  const drop = (event) => {
    const text = input.value.trim();
    if (!text || deck.running) return;
    if (text === last.text && Date.now() - last.at < 3000) {
      event.stopImmediatePropagation();
      event.preventDefault();
    } else {
      last = { text, at: Date.now() };
    }
  };
  $("#agent-app").addEventListener("keydown", (event) => event.target === input && event.key === "Enter" && !event.isComposing && drop(event), true);
  $("#agent-app").addEventListener("click", (event) => event.target === $("#ns-send") && drop(event), true);
}

// --- Outside agents ----------------------------------------------------------------

const reportText = (report) => `${report.agents.length} ${report.agents.length === 1 ? "agent" : "agents"}, led by ${report.front || "no one"}`;

// Ask, then read the site's public files. Returns the report, or throws with the reason.
async function checkSite(target, site) {
  const { blocked } = splitFields(deck.privateContext);
  const decision = await askFailClosed((signal) => askConsent({ site, blocked, inspect: true }, signal));
  deck.log({ type: "consent", decision: decision === "allow" ? "Allowed" : "Declined", origin: site.origin, detail: decision === "allow" ? "Read its public files" : "Nothing was sent" });
  if (decision === "allow") guard.grant(target.host);
  try {
    return await inspectUrl(target, decision);
  } finally {
    // A live message has its own approvals, so leave those alone.
    if (!deck.running) guard.revokeAll();
  }
}

async function connectSite(site) {
  const save = (state, message) => deck.savePeer({ id: site.url, name: site.name, origin: site.origin, state, message });
  save("checking", "Waiting for your answer");
  try {
    const report = await checkSite(parseTarget(site.url), site);
    save(report.ok ? "checked" : "failed", report.ok ? `Checked: ${reportText(report)}` : `Problem: ${report.errors[0]}`);
    if (report.ok) deck.ensurePeerLane(site.url, site.name, site.origin);
  } catch (error) {
    save("failed", error.message);
  }
}

function showReport(report, callable) {
  const list = (title, items) => (items.length ? [h("h3", {}, title), h("ul", {}, items.map((item) => h("li", {}, item)))] : []);
  $("#add-agent-report").replaceChildren(h("div", { class: `report ${report.ok ? "ok" : "no"}` },
    h("p", {}, h("strong", {}, report.ok ? "It can be read and its structure is valid." : "It has problems.")),
    h("p", {}, `${report.brand || report.name}. ${report.agents.length ? reportText(report) : "Agents not checked"}.`),
    ...list("Problems", report.errors),
    ...list("Worth knowing", report.warnings),
    h("p", { class: "hint" }, callable ? "YuiDeck can ask this site, with your approval each time." : "For review only. YuiDeck's published policy names the sites it may ask, and this one isn't on the list.")));
}

async function checkPasted(event) {
  event.preventDefault();
  const error = $("#add-agent-error");
  const button = $("#add-agent-check");
  error.textContent = "";
  $("#add-agent-report").replaceChildren();
  button.disabled = true;
  try {
    const target = parseTarget($("#add-agent-target").value);
    if (target.kind === "json") {
      showReport(inspectJson(target.text), false);
      return;
    }
    const site = { name: target.host, origin: target.origin };
    const report = await checkSite(target, site);
    const known = PEER_SITES.find((item) => item.url === report.url);
    showReport(report, Boolean(known));
    deck.savePeer({
      id: report.url,
      name: known?.name || String(report.brand).slice(0, 60),
      origin: target.origin,
      summary: known ? "" : "Review only",
      state: report.ok ? "checked" : "failed",
      message: report.ok ? `Checked: ${reportText(report)}` : `Problem: ${report.errors[0]}`,
    });
    if (known && report.ok) deck.ensurePeerLane(known.url, known.name, known.origin);
  } catch (problem) {
    error.textContent = problem.message;
    $("#add-agent-target").focus();
  } finally {
    button.disabled = false;
  }
}

// --- Privacy firewall ------------------------------------------------------------------

function leakTest() {
  const values = deck.privateContext;
  const { sent, blocked } = splitFields(values);
  const caught = privateValuesIn(`Please review this. Budget: ${values.private_budget}. Contact: ${values.internal_email}.`, values);
  view.leaks = { sent, blocked };
  deck.log({ type: "firewall", decision: "Blocked", detail: "Leak test, attached fields", fields: blocked, simulated: true });
  deck.log({ type: "firewall", decision: "Blocked", detail: "Leak test, values hidden in the message", fields: caught, simulated: true });
  $("#leak-result").replaceChildren(
    h("p", { class: "leak-stop" }, h("strong", {}, "Leak blocked"), h("span", {}, "Nothing left this page")),
    h("p", {}, `We tried to send all ${blocked.length + sent.length} fields, and ${blocked.length} were stopped. Then we hid ${caught.length} of them in the message text, and the whole message was stopped.`));
}

// --- AI model ------------------------------------------------------------------------------

function openSettings() {
  $("#model-picker").hidePopover?.();
  const settings = $("#agent-app .ns-settings");
  if (settings) settings.open = true;
  ($("#ns-connect-openrouter") || $("#ns-key"))?.focus();
}

// Fill in the runtime's own settings panel and let it save, so the setup keeps its format.
function chooseModel(preset) {
  const key = $("#ns-key");
  const hint = $("#model-hint");
  if (!key) {
    hint.textContent = "The live agents are still loading.";
    return;
  }
  if (!key.value.trim().startsWith("sk-or-")) {
    hint.textContent = "Connect OpenRouter first, then pick again. Your first connection starts on the free model.";
    openSettings();
    $("#assistant-status").textContent = hint.textContent;
    return;
  }
  for (const [selector, value] of [["#ns-router", OPENROUTER_ROUTER], ["#ns-model", preset.id]]) {
    $(selector).value = value;
    $(selector).dispatchEvent(new Event("input"));
  }
  hint.textContent = `Switching to ${preset.maker}. The page will reload.`;
  $("#ns-apply").click();
}

// --- Start ------------------------------------------------------------------------------------

const view = new View(deck, {
  replay: startReplay,
  stopReplay: () => {
    stopReplay();
    deck.endRun();
    refocus("new");
  },
  newDecision,
  useLive,
  lock: lockFromPage,
  download,
  exportCard,
  addNote: (event) => {
    event.preventDefault();
    const input = event.target.elements.note;
    const text = input.value;
    input.value = "";
    const result = deck.saveNote({ text });
    if (!result.ok) {
      input.value = text;
      input.setCustomValidity(result.reason);
      input.reportValidity();
      input.addEventListener("input", () => input.setCustomValidity(""), { once: true });
    }
  },
  removeNote: (id) => deck.removeNote(id),
  connect: connectSite,
  askSite: (site) => useLive(site.ask),
  removePeer: (id) => deck.removePeer(id),
  model: chooseModel,
});

let queued = false;
deck.subscribe(() => {
  if (queued) return;
  queued = true;
  // A timer, not an animation frame, so a background tab stays up to date too.
  setTimeout(() => {
    queued = false;
    view.render();
  });
});
view.render();

const themeToggle = $("#theme-toggle");
const showTheme = () => {
  themeToggle.setAttribute("aria-label", `Theme: switch to ${document.documentElement.dataset.theme === "dark" ? "light" : "dark"}`);
};
showTheme();
themeToggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("yuideck-theme", next);
  } catch {
    // The choice lasts until the page closes.
  }
  showTheme();
});
$("#leak-test").addEventListener("click", leakTest);
$("#open-settings").addEventListener("click", openSettings);
$("#add-agent-open").addEventListener("click", () => $("#add-agent").showModal());
$("#add-agent-close").addEventListener("click", () => $("#add-agent").close());
$("#add-agent-form").addEventListener("submit", checkPasted);

startTabs();

// Put the runtime's settings in the order a visitor needs them: sign in, or paste a key and
// save. The elements themselves move, so the runtime still finds and updates them, and Tab
// follows what the eye sees in every browser.
function orderSettings() {
  const all = (selector) => [...document.querySelectorAll(`#agent-app ${selector}`)];
  $("#agent-app .ns-settings-body")?.prepend(...all(".ns-in-use"), ...all("#ns-connect-openrouter"), ...all("label:has(#ns-key)"), ...all(".ns-start-actions"));
}

// Fold the help a first visit does not need into one closed "No key yet?" line.
function foldKeyHelp() {
  const help = $("#agent-app .ns-key-help");
  if (!help) return;
  const fold = h("details", { class: "key-fold" }, h("summary", {}, "No key yet? How to get one"));
  const hints = [...document.querySelectorAll("#agent-app .ns-settings-body > .ns-hint:not([id])")].reverse(); // the free route first
  help.before(fold);
  fold.append(...hints, help);
  // The runtime's opening hint repeats what the buttons beside it say, except for where the
  // key is kept. Its later hints replace this one.
  const hint = $("#ns-profile-hint");
  if (!hint.textContent.trim().startsWith("To start, ")) return;
  hint.className = "ns-hint";
  hint.textContent = "Your key is saved in this browser.";
}

async function bootLive() {
  const status = $("#assistant-status");
  try {
    const { boot } = await import("../runtime/index.js");
    ({ engine } = await boot("#agent-app", {
      originUrl: siteBase,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
    }));
    const live = new LiveDeck({ engine, deck, askConsent, askLock, guard, onRunStart: stopReplay });
    live.attach();
    ignoreDoubleSend();
    // The runtime clears private context on New chat. Its own handler runs first.
    $("#ns-newchat").addEventListener("click", () => {
      live.seedPrivateContext();
      if (!deck.running && deck.mode === "live") deck.newDecision();
    });
    const input = $("#ns-input");
    const idle = input.placeholder;
    // The runtime puts its own idle placeholder back after each turn.
    const prompt = () => {
      if (input.placeholder === idle) input.placeholder = "What are you deciding?";
    };
    prompt();
    new MutationObserver(prompt).observe(input, { attributeFilter: ["placeholder"] });
    input.setAttribute("aria-label", "What are you deciding?");
    const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
    view.live = { ready: true, needsKey, model: engine.modelOverride || engine.callerModel() };
    $("#agent-app").dataset.needsKey = String(needsKey);
    orderSettings();
    if (needsKey) {
      foldKeyHelp();
      status.replaceChildren("Use your own AI key, or try a demo ", h("span", { class: "when-wide" }, "on the left."), h("span", { class: "when-narrow" }, "above."));
    } else {
      status.textContent = "Your messages go to the AI provider you picked.";
    }
    if (waiting !== null) useLive(waiting);
    const greeting = $("#ns-msgs .ns-msg.bot");
    if (greeting) {
      greeting.textContent = needsKey
        ? "Your answers will show up here."
        : `Tell me what you are deciding, with any facts and limits that matter. The ${Object.values(ROLES).map((role) => role.name.toLowerCase()).join(", ").replace(/, ([^,]*)$/, " and $1")} will argue it out in their lanes.`;
    }
  } catch (error) {
    status.textContent = "The live agents could not load. The demo still works.";
    console.error("Runtime startup failed", error);
  }
  view.render();
}

await bootLive();
