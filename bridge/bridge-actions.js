// The actions YuiDeck shares with other agent sites, through its action bridge. The build
// names this file in bridge/agent-manifest.json. When another site's assistant calls
// YuiDeck, the bridge loads it in a hidden frame on this origin.
//
// Three reads and nothing else. They have the names of the page's own actions, so the
// network's instructions fit both, but they return only published examples and rules:
// never what a visitor typed, decided or allowed. Every site may call them for that reason.
import { publicDeckState, publicPrivacyPolicy, publicScorecards } from "../js/public-view.js";

const READS = [
  {
    name: "get_deck_state",
    description: "Read how YuiDeck works: its three roles, its scoring guide, three example debates and the outside sites it can ask, with links. Changes nothing. It holds no visitor's decision.",
    execute: publicDeckState,
  },
  {
    name: "get_decision_scorecard",
    description: "Read the scorecards of YuiDeck's three example decisions: verdict, confidence, evidence, strengths, blind spots, risks and next steps. Changes nothing. It holds no visitor's decision.",
    execute: publicScorecards,
  },
  {
    name: "get_privacy_audit",
    description: "Read YuiDeck's published privacy rule: which fields may be shared after consent and which never are. Changes nothing. It holds no visitor's log.",
    execute: publicPrivacyPolicy,
  },
];

export function registerActions(actions) {
  for (const read of READS) {
    actions.register({
      ...read,
      effect: "read",
      availability: "bridge",
      callerOrigins: ["*"],
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    });
  }
}
