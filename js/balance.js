// How the two sides compare: the strength of the case against the seriousness of its
// problems. It has no DOM code, so the page, the exported card and the tests share it.

const valid = (score) => (typeof score === "number" && Number.isFinite(score) ? Math.min(100, Math.max(0, Math.round(score))) : null);

// Two digits, so the readout keeps its width.
export const digits = (score) => String(score ?? 0).padStart(2, "0");

// needle runs from 0 (the advocate's end) to 100 (the critic's end). The stronger side
// pulls it closer. It stays in the middle until both sides have scored.
export function balanceOf(advocateScore, criticScore) {
  const advocate = valid(advocateScore);
  const critic = valid(criticScore);
  const both = advocate !== null && critic !== null;
  const lead = both ? advocate - critic : null;
  let text = "Awaiting input";
  if (both) text = lead === 0 ? "Dead level" : `${lead > 0 ? "Advocate" : "Critic"} leads by ${Math.abs(lead)}`;
  else if (advocate !== null) text = "Waiting for the critic";
  else if (critic !== null) text = "Waiting for the advocate";
  return { advocate, critic, lead, needle: both ? 50 - lead / 2 : 50, empty: advocate === null && critic === null, text };
}
