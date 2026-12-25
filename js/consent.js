// Consent that fails closed. Only the exact answer "allow" opens a contact. Closing the
// card, pressing Esc, no answer in time, an error or any other value all mean "decline".

export const CONSENT_TIMEOUT_MS = 120_000;

export const isAllowed = (answer) => answer === "allow";
export const settle = (answer) => (isAllowed(answer) ? "allow" : "decline");

// Run a prompt and turn whatever happens into "allow" or "decline".
export async function askFailClosed(prompt, { timeoutMs = CONSENT_TIMEOUT_MS, signal } = {}) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  let timer;
  const unanswered = new Promise((resolve) => {
    controller.signal.addEventListener("abort", () => resolve("decline"), { once: true });
    if (controller.signal.aborted) resolve("decline");
    timer = setTimeout(stop, timeoutMs);
  });
  try {
    // The prompt gets the signal, so it can close its card when time runs out.
    return settle(await Promise.race([Promise.resolve().then(() => prompt(controller.signal)), unanswered]));
  } catch {
    return "decline";
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
