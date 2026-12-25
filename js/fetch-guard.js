// The page's network boundary. The runtime asks before it calls a partner, but the
// partner's own files can then point it at further addresses. This guard sits under every
// fetch the page makes, the runtime's included, and refuses any host that is neither part
// of the page's own setup nor approved by the visitor for this message.
//
// A partner's bridge page runs in its own frame and makes its own requests there. The
// guard cannot see those, and the README says so.

export class FetchGuard {
  // fixedHosts() lists this site and the AI provider's hosts at the time of the request.
  constructor({ fetchImpl, fixedHosts, onBlock = () => {} }) {
    this.fetchImpl = fetchImpl;
    this.fixedHosts = fixedHosts;
    this.onBlock = onBlock;
    this.granted = new Set();
    this.fetch = this.fetch.bind(this);
  }

  grant(host) {
    this.granted.add(host);
  }

  revokeAll() {
    this.granted.clear();
  }

  async fetch(input, options = {}) {
    const url = new URL(input instanceof Request ? input.url : String(input), globalThis.location?.href);
    if (["blob:", "data:"].includes(url.protocol) || this.fixedHosts().has(url.host)) return this.fetchImpl(input, options);
    if (this.granted.has(url.host)) {
      // The visitor approved this host only, so a redirect to another one must fail.
      return this.fetchImpl(input, { ...options, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer" });
    }
    this.onBlock(url.host);
    throw new TypeError(`YuiDeck did not contact ${url.host}, because the visitor has not approved it.`);
  }
}
