// On localhost and 127.0.0.1 the runtime copies saved keys into a cookie, so that setups
// follow a developer between ports. Browsers send that cookie to every server on the
// host. YuiDeck removes it: the runtime reads the same setup from this browser's storage.
// Hosted sites never get the cookie.
export const dropKeyCookie = () => {
  document.cookie = "nsweb_byok_profiles_v1=; Path=/; Max-Age=0; SameSite=Lax";
};

export function keepKeysOutOfCookies() {
  dropKeyCookie();
  // Save and start writes the cookie and reloads at once. This runs before that request.
  addEventListener("beforeunload", dropKeyCookie);
  addEventListener("pagehide", dropKeyCookie);
  // The panel's other buttons write it and stay on the page.
  for (const type of ["click", "change"]) document.addEventListener(type, () => setTimeout(dropKeyCookie));
}
