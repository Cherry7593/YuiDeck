// What may leave this page, and what may not.
//
// PARTNER_RULE is the same rule decision_moderator publishes in yui_deck.hocon under
// allow.to_downstream.sly_data (a test keeps them equal). The runtime enforces the
// published rule on every partner call. The panel's leak test runs the runtime's own
// filter, so it shows what really happens rather than an imitation.
import { filterSlyData } from "../runtime/kernel.js";

export const PARTNER_RULE = Object.freeze({
  decision_category: true,
  risk_tolerance: true,
  private_budget: false,
  personal_note: false,
  api_key_hint: false,
  internal_email: false,
});

// Sample private context. None of it is real, and it stays in memory.
export const SAMPLE_CONTEXT = Object.freeze([
  { name: "private_budget", label: "Private budget", value: "$41,300 in savings" },
  { name: "personal_note", label: "Personal note", value: "Haven't told my partner yet" },
  { name: "api_key_hint", label: "API key hint", value: "ends in 7Q2x" },
  { name: "internal_email", label: "Work email", value: "sam@northwind.example" },
  { name: "decision_category", label: "Decision category", value: "personal" },
  { name: "risk_tolerance", label: "Risk tolerance", value: "moderate" },
]);

export function sampleValues() {
  return Object.fromEntries(SAMPLE_CONTEXT.map(({ name, value }) => [name, value]));
}

// Split a set of private fields into the names that may go to another site and the names
// that may not. A field the rule does not mention is blocked.
export function splitFields(values, rule = PARTNER_RULE) {
  const passed = filterSlyData(values, rule);
  const sent = Object.keys(passed);
  const blocked = Object.keys(values).filter((name) => !Object.hasOwn(passed, name));
  return { sent, blocked };
}

// Names of blocked fields whose value appears word for word in text bound for another
// site. Short values are skipped, since they would match ordinary words.
export function privateValuesIn(text, values, rule = PARTNER_RULE) {
  const haystack = String(text || "").toLowerCase();
  const { blocked } = splitFields(values, rule);
  return blocked.filter((name) => {
    const value = String(values[name] ?? "").trim().toLowerCase();
    return value.length >= 6 && haystack.includes(value);
  });
}

// Replace blocked values in text, so one typed into the chat or a note goes no further.
// This catches the exact value only, not a reworded one.
export function redactPrivate(text, values, rule = PARTNER_RULE) {
  let result = String(text ?? "");
  for (const name of splitFields(values, rule).blocked) {
    const value = String(values[name] ?? "").trim();
    if (value.length < 6) continue;
    result = result.replace(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[private field removed]");
  }
  return result;
}

const KEY_SHAPES = /(?<![A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{8,}|otk_[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9]{8,}|hf_[A-Za-z0-9]{8,}|xai-[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|AIza[A-Za-z0-9_-]{10,}|AQ\.[A-Za-z0-9_-]{10,})|\bBearer\s+\S+/g;

// Remove anything shaped like an API key. Every audit entry and stored text goes through
// here, so a key pasted into the wrong box is not kept.
export function redactKeys(text) {
  return String(text ?? "").replace(KEY_SHAPES, "[key removed]");
}

export function holdsKey(text) {
  return redactKeys(text) !== String(text ?? "");
}
