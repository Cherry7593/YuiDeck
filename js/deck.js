// The page's one deck. site-actions.js and app.js import this same URL, so the agents and
// the page always see the same state.
import { DeckStore } from "./deck-store.js";

function browserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const locks = typeof document === "undefined" ? null : navigator.locks;

export const deck = new DeckStore({
  storage: typeof document === "undefined" ? null : browserStorage(),
  exclusive: locks ? (task) => locks.request("yuideck-archive", task) : undefined,
});
