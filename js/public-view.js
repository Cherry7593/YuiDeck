// What other sites may read through the bridge: how YuiDeck scores decisions, its three
// published example debates and its privacy rule. Nothing here comes from a visitor. The
// bridge runs in a frame on this site's origin, where a visitor's saved decisions are
// within reach, so this module takes no storage and no store.
import { DEMOS } from "./demos.js";
import { ROLES, SCORING_GUIDE } from "./deck-store.js";
import { PEER_SITES } from "./presets.js";
import { PARTNER_RULE } from "./privacy.js";

const SCOPE = "Published examples only. A visitor's own decision is never shared with other sites.";

const position = ({ headline, points, score }) => ({ headline, points: [...points], score });

export function publicDeckState() {
  return {
    scope: SCOPE,
    roles: Object.entries(ROLES).map(([id, role]) => ({ id, ...role })),
    scoring_guide: { ...SCORING_GUIDE },
    examples: DEMOS.map((demo) => ({ question: demo.question, advocate: position(demo.advocate), critic: position(demo.critic), judge: position(demo.judge) })),
    outside_sites: PEER_SITES.map((site) => ({ name: site.name, link: site.page, what_it_does: site.purpose })),
  };
}

export function publicScorecards() {
  return {
    scope: SCOPE,
    scorecards: DEMOS.map(({ question, advocate, critic, judge }) => ({
      question,
      verdict: judge.verdict,
      confidence: judge.confidence,
      evidence: judge.evidence,
      summary: judge.headline,
      strengths: [...advocate.points],
      blind_spots: [...critic.points],
      risks: [...judge.risks],
      next_steps: [...judge.next_steps],
    })),
  };
}

export function publicPrivacyPolicy() {
  const names = Object.keys(PARTNER_RULE);
  return {
    scope: "The published rule. A visitor's own log is never shared with other sites.",
    policy: {
      default: "blocked",
      may_be_shared_after_consent: names.filter((name) => PARTNER_RULE[name] === true),
      never_shared: names.filter((name) => PARTNER_RULE[name] !== true),
      seen_by_ai_model: [],
    },
  };
}
