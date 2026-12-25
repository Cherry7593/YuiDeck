// The page's operations, registered with the agent runtime. agent-manifest.json loads this
// module, and each name in its actions.agentTools becomes a website_<name> tool.
//
// Every action wraps the same DeckStore method the page's own buttons use. They are
// local-only: other sites get only the three reads in bridge/bridge-actions.js.
import { deck } from "./js/deck.js";

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };
const percent = (description) => ({ type: "integer", minimum: 0, maximum: 100, description });
const lines = (description, maxItems = 5) => ({ type: "array", minItems: 1, maxItems, items: { type: "string", minLength: 1, maxLength: 280 }, description });

export function siteActions(store) {
  return [
    {
      name: "get_deck_state",
      description: "Read the decision on the page: the question, each role's status and position, the visitor's notes and constraints, the scoring guide, and the outside sites with their links. Changes nothing. Call it before a follow-up answer, and before naming an outside site.",
      effect: "read",
      inputSchema: NO_INPUT,
      execute: () => store.getState(),
    },
    {
      name: "get_decision_scorecard",
      description: "Read the judge's scorecard for the decision on the page: verdict, confidence, evidence, strengths, blind spots, risks and next steps. Changes nothing. ready is false until the judge has scored it.",
      effect: "read",
      inputSchema: NO_INPUT,
      execute: () => store.getScorecard(),
    },
    {
      name: "get_privacy_audit",
      description: "Read which private fields may leave this page, which never do, and the latest consent decisions. Names only, never values. Changes nothing. Call it when the visitor asks about privacy or what was shared.",
      effect: "read",
      inputSchema: NO_INPUT,
      execute: () => store.getPrivacyAudit(),
    },
    {
      name: "save_decision_note",
      description: "Add one note or constraint to the decision on the page, where the visitor can remove it. Call it only when the visitor asks to note something or states a firm limit.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["text"],
        properties: {
          text: { type: "string", minLength: 1, maxLength: 400, description: "The note, in the visitor's words." },
          kind: { type: "string", enum: ["note", "constraint"], description: "constraint for a firm limit, such as a budget or a date. Otherwise note." },
        },
      },
      execute: (args) => store.saveNote(args),
    },
    {
      name: "record_role_position",
      description: "Put one role's position in its lane on the page. Call it once per debate, with your own role. A judge must also give verdict, confidence, evidence, risks and next_steps. The visitor can replace it by running the debate again.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["role", "headline", "points", "score"],
        properties: {
          role: { type: "string", enum: ["advocate", "critic", "judge"], description: "Your own role." },
          headline: { type: "string", minLength: 1, maxLength: 180, description: "Your position in one plain sentence." },
          points: lines("Two to four reasons, one sentence each, specific to this decision."),
          score: percent("Advocate: strength of the case. Critic: seriousness of the problems. Judge: overall quality."),
          verdict: { type: "string", enum: ["go", "revise", "hold"], description: "Judge only." },
          confidence: percent("Judge only. How sure you are."),
          evidence: percent("Judge only. How complete the visitor's facts are."),
          risks: lines("Judge only. The top risks, worst first."),
          next_steps: lines("Judge only. What to do next, first step first."),
        },
      },
      execute: (args) => store.recordPosition(args),
    },
    {
      name: "lock_final_decision",
      description: "Lock the decision on the page into a read-only record with a SHA-256 fingerprint. It cannot be unlocked. Call it only when the visitor asks to lock, finalize or archive. The page asks them to confirm, so do not ask in chat.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["verdict", "rationale"],
        properties: {
          verdict: { type: "string", enum: ["go", "revise", "hold"], description: "What the visitor decided. Use the judge's verdict unless they chose another." },
          rationale: { type: "string", minLength: 1, maxLength: 600, description: "Why, in one or two plain sentences." },
        },
      },
      execute: (args) => store.lockDecision(args),
    },
  ];
}

export function registerActions(actions) {
  for (const action of siteActions(deck)) actions.register(action);
}
