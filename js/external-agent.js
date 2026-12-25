// Checks another site's agent before it joins the deck.
//
// It reads two public files, the manifest and one network file, as data. It never loads
// or runs the other site's JavaScript. The caller must ask the visitor first: nothing
// here is fetched until inspectUrl() gets a decision of exactly "allow".
import { parseHocon } from "../runtime/hocon.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { isAllowed } from "./consent.js";
import { holdsKey } from "./privacy.js";

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 12_000;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Read what the visitor pasted: a network URL, a manifest URL, a site folder or JSON.
export function parseTarget(raw) {
  const text = String(raw ?? "").trim();
  if (!text) throw new Error("Paste a web address or an agent's JSON.");
  if (text.startsWith("{")) return { kind: "json", text };
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("That is not a full web address. Start with https://");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.includes(url.hostname))) {
    throw new Error("Only https:// addresses are allowed.");
  }
  if (url.username || url.password) throw new Error("Remove the user name or password from the address.");
  if (url.search || url.hash) throw new Error("Remove everything after ? or # from the address.");
  const segments = url.pathname.split("/");
  const last = segments.pop();
  let network = null;
  if (last === "agent-manifest.json" || last === "") network = null;
  else if (/\.(json|hocon|html?)$/i.test(last)) throw new Error("Use the agent's own address or its agent-manifest.json.");
  else {
    try {
      network = decodeURIComponent(last);
    } catch {
      throw new Error("The address has a % in it that isn't followed by a valid code.");
    }
  }
  const base = `${url.origin}${segments.join("/")}`;
  return { kind: "url", origin: url.origin, host: url.host, base, network, manifestUrl: `${base}/agent-manifest.json` };
}

// sly_data rules that use true or "*" instead of naming fields, as "agent: direction".
export function wideRules(config) {
  const found = [];
  for (const agent of Array.isArray(config?.tools) ? config.tools : []) {
    const allow = isObject(agent?.allow) ? agent.allow : {};
    const rules = { sly_data: allow.sly_data };
    for (const direction of ["to_downstream", "to_upstream", "from_downstream"]) rules[direction] = allow[direction]?.sly_data;
    for (const [direction, rule] of Object.entries(rules)) {
      const wide = rule === true || rule === "*" || (Array.isArray(rule) && rule.includes("*")) || (isObject(rule) && Object.hasOwn(rule, "*"));
      if (wide) found.push(`${agent.name}: ${direction}`);
    }
  }
  return found;
}

// Describe one network from its data alone.
export function analyzeNetwork(config, { name = "pasted_network", frontMan = null, manifest = null } = {}) {
  const errors = [];
  const warnings = [];
  if (!isObject(config) || !Array.isArray(config.tools) || !config.tools.length) {
    return { ok: false, name, errors: ["It lists no agents."], warnings, agents: [], partners: [], services: [] };
  }
  let front = null;
  let partners = [];
  let services = [];
  let effective = config;
  try {
    const network = new AgentNetwork(config, name);
    // Placeholders are filled in here, so the rules below are the ones that would apply.
    effective = network.config;
    const result = validateNetwork(network);
    errors.push(...result.errors);
    partners = result.externals;
    services = result.mcps;
    front = network.findFrontMan();
  } catch (error) {
    errors.push(String(error.message || error));
  }
  if (frontMan && front && frontMan !== front) errors.push(`Its manifest names ${frontMan} as the lead agent, but the file starts with ${front}.`);
  const agents = config.tools.filter((tool) => isObject(tool) && typeof tool.instructions === "string").map((tool) => String(tool.name));
  if (!agents.length) errors.push("No agent in it has instructions.");
  for (const rule of wideRules(effective)) warnings.push(`Doesn't name the private fields it passes on (${rule}).`);
  if (config.tools.some((tool) => isObject(tool) && tool.class) || manifest?.coded_tools?.bundle) warnings.push("Brings its own code. YuiDeck does not run it during this check.");
  if (partners.length) warnings.push(`Can ask ${partners.length} more ${partners.length === 1 ? "site" : "sites"}, which YuiDeck would refuse to contact.`);
  if (services.length) warnings.push(`Can call ${services.length} outside ${services.length === 1 ? "service" : "services"}, which YuiDeck would refuse to contact.`);
  if (holdsKey(JSON.stringify(config)) || holdsKey(JSON.stringify(manifest ?? {}))) errors.push("It contains something that looks like an API key.");
  return { ok: errors.length === 0, name, front, agents, partners, services, errors, warnings };
}

function chooseEntry(manifest, wanted) {
  const entries = Array.isArray(manifest?.networks) ? manifest.networks.filter(isObject) : [];
  if (!entries.length) throw new Error("Its manifest lists no agent networks.");
  if (wanted) {
    const entry = entries.find((item) => item.name === wanted);
    if (!entry) throw new Error(`It publishes no network called ${wanted}. It lists: ${entries.map((item) => item.name).join(", ")}.`);
    return entry;
  }
  if (entries.length > 1) throw new Error(`It publishes several networks. Add one of these names to the address: ${entries.map((item) => item.name).join(", ")}.`);
  return entries[0];
}

const entryErrors = (entry) => ["name", "front_man", "hocon"].filter((key) => typeof entry[key] !== "string" || !entry[key].trim()).map((key) => `Its manifest entry has no ${key}.`);

// Check pasted JSON: a network file, or a manifest on its own.
export function inspectJson(text) {
  if (text.length > MAX_BYTES) throw new Error("That JSON is too large.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That JSON has a mistake in it, so it can't be read.");
  }
  if (Array.isArray(data?.networks)) {
    const entry = chooseEntry(data, null);
    const errors = entryErrors(entry);
    if (holdsKey(text)) errors.push("It contains something that looks like an API key.");
    return { ok: !errors.length, name: String(entry.name ?? "unnamed"), brand: data.brand, front: entry.front_man, agents: [], partners: [], services: [], errors, warnings: ["Only the manifest was pasted, so its agents were not checked."] };
  }
  return analyzeNetwork(data);
}

// Safari has no async iteration over streams, so read by hand.
async function* readChunks(body) {
  const reader = body.getReader();
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) yield part.value;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function readPublicFile(url, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      // The visitor approved one origin. A redirect could lead to another.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error(`Could not read ${url}. The site may be down, may redirect, or may not let other sites read it.`);
  }
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  // Stop at the limit instead of taking in a huge file first.
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for await (const chunk of readChunks(response.body)) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES) throw new Error(`${url} is too large to check.`);
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

// Fetch and check a site's agent. decision is the consent card's answer.
export async function inspectUrl(target, decision, fetchImpl = fetch) {
  if (!isAllowed(decision)) throw new Error("Not contacted, because you did not allow it.");
  let manifest;
  try {
    manifest = JSON.parse(await readPublicFile(target.manifestUrl, fetchImpl));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Its manifest is not valid JSON.");
    throw error;
  }
  const entry = chooseEntry(manifest, target.network);
  const [problem] = entryErrors(entry);
  if (problem) throw new Error(problem);
  // The runtime appends a relative path to the site folder. Do the same.
  const fileUrl = new URL(/^https?:/i.test(entry.hocon) ? entry.hocon : `${target.base}/${entry.hocon.replace(/^\//, "")}`);
  if (fileUrl.origin !== target.origin) throw new Error(`Its agent file is on another site (${fileUrl.host}), which you did not approve.`);
  const text = await readPublicFile(fileUrl.href, fetchImpl);
  let config;
  try {
    config = parseHocon(text);
  } catch {
    throw new Error("Its agent file can't be read.");
  }
  const report = analyzeNetwork(config, { name: entry.name, frontMan: entry.front_man, manifest });
  return { ...report, brand: typeof manifest.brand === "string" ? manifest.brand.slice(0, 80) : entry.name, url: `${target.base}/${encodeURIComponent(entry.name)}` };
}
