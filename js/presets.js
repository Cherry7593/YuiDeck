// Outside sites and models YuiDeck suggests. Loading this file contacts none of them.

// Each url is also in decision_moderator's tools, and its origin in the manifest's
// allowed_peers. host is what the runtime's consent request names.
export const PEER_SITES = Object.freeze([
  {
    name: "Counterweight Guard",
    url: "https://counterweight.borednotbored.com/counterweight_guard",
    page: "https://counterweight.borednotbored.com/",
    purpose: "Checks whether a verdict is just telling you what you want to hear",
    ask: "Ask Counterweight Guard whether our verdict just flatters me.",
  },
  {
    name: "Agent Customs",
    url: "https://montbaga.github.io/agent-customs/agent_customs",
    page: "https://montbaga.github.io/agent-customs/",
    purpose: "Inspects another agent site before you trust it",
    ask: "Ask Agent Customs what it checks before an agent site can be trusted.",
  },
  {
    name: "Already Decided",
    url: "https://muratbhh222-hub.github.io/already-decided/already_decided",
    page: "https://muratbhh222-hub.github.io/already-decided/",
    purpose: "Looks up whether an open-source project already settled a question",
    ask: "Ask Already Decided how it finds out whether a project already settled an idea.",
  },
].map((site) => Object.freeze({ ...site, origin: new URL(site.url).origin, host: new URL(site.url).host })));

export const OPENROUTER_ROUTER = "https://openrouter.ai/api/v1";

// All three were on OpenRouter's public model list, with tool calls, in December 2026.
export const MODEL_PRESETS = Object.freeze([
  { id: "google/gemma-4-31b-it:free", name: "Fast", maker: "Google Gemma 4", note: "Free, with a daily limit. Good for a first try." },
  { id: "google/gemini-3.8-flash", name: "Balanced", maker: "Google Gemini 3.8 Flash", note: "Low cost. Sharper arguments, still quick." },
  { id: "anthropic/claude-sonnet-5.6", name: "Deep reasoning", maker: "Claude Sonnet 5.6", note: "Costs more. Best for decisions with many moving parts." },
]);
