// Checking other sites' agents, and consent that fails closed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { askFailClosed, settle } from "../js/consent.js";
import { analyzeNetwork, inspectJson, inspectUrl, parseTarget } from "../js/external-agent.js";

const network = { tools: [{ name: "lead", function: { description: "Leads" }, instructions: "Help.", tools: [] }] };
const manifest = { brand: "Peer", networks: [{ name: "net", front_man: "lead", hocon: "./net.network.json" }] };
const serve = (files, seen = []) => async (url, options) => {
  seen.push({ url: String(url), options });
  return Object.hasOwn(files, url) ? new Response(JSON.stringify(files[url])) : new Response("", { status: 404 });
};

test("addresses are read as a network, a manifest or a folder", () => {
  assert.equal(parseTarget("https://peer.example/net").network, "net");
  assert.equal(parseTarget(" https://peer.example/a/agent-manifest.json ").manifestUrl, "https://peer.example/a/agent-manifest.json");
  assert.equal(parseTarget("https://peer.example/a/").base, "https://peer.example/a");
  assert.equal(parseTarget("http://localhost:8081/net").origin, "http://localhost:8081");
  for (const bad of ["", "peer", "http://peer.example/net", "javascript:alert(1)", "file:///etc/hosts", "https://a:b@peer.example/net", "https://peer.example/net?x=1", "https://peer.example/net#x", "https://peer.example/net.json", "https://peer.example/%"]) {
    assert.throws(() => parseTarget(bad), Error, bad);
  }
});

test("a site is read only after an exact allow, without cookies or redirects", async () => {
  const seen = [];
  const files = { "https://peer.example/agent-manifest.json": manifest, "https://peer.example/./net.network.json": network, "https://peer.example/net.network.json": network };
  const target = parseTarget("https://peer.example/net");
  for (const decision of ["decline", undefined, null, true, "always", ""]) {
    await assert.rejects(inspectUrl(target, decision, serve(files, seen)), /did not allow/);
  }
  assert.equal(seen.length, 0);
  const report = await inspectUrl(target, "allow", serve(files, seen));
  assert.equal(report.ok, true);
  assert.equal(report.url, "https://peer.example/net");
  for (const { options } of seen) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
  }
});

test("a missing network or a file on another origin is refused", async () => {
  await assert.rejects(inspectUrl(parseTarget("https://peer.example/other"), "allow", serve({ "https://peer.example/agent-manifest.json": manifest })), /no network called other/);
  const seen = [];
  const elsewhere = { networks: [{ name: "net", front_man: "lead", hocon: "https://evil.example/net.json" }] };
  await assert.rejects(inspectUrl(parseTarget("https://peer.example/net"), "allow", serve({ "https://peer.example/agent-manifest.json": elsewhere }, seen)), /another site/);
  assert.equal(seen.length, 1);
});

test("an incomplete manifest or an oversized file is refused before more is read", async () => {
  const seen = [];
  for (const entry of [{ hocon: "./net.json" }, { name: "net", hocon: "./net.json" }, { name: "net", front_man: "lead" }]) {
    await assert.rejects(inspectUrl(parseTarget("https://peer.example/"), "allow", serve({ "https://peer.example/agent-manifest.json": { networks: [entry] } }, seen)), /manifest entry has no/);
  }
  assert.equal(seen.length, 3);
  let sent = 0;
  const endless = async () => new Response(new ReadableStream({ pull(controller) { sent += 1; controller.enqueue(new Uint8Array(200_000)); } }));
  await assert.rejects(inspectUrl(parseTarget("https://peer.example/net"), "allow", endless), /too large/);
  assert.ok(sent < 10);
});

test("the report names wide privacy rules, own code, broken references and keys", () => {
  assert.equal(analyzeNetwork(network).ok, true);
  const [lead] = network.tools;
  for (const rule of [true, "*", ["*"], { "*": true }]) {
    const report = analyzeNetwork({ tools: [{ ...lead, allow: { to_downstream: { sly_data: rule } } }] });
    assert.match(report.warnings.join(), /name the private fields/);
  }
  assert.match(analyzeNetwork({ tools: [{ ...lead, tools: ["run"] }, { name: "run", class: "x.Run", function: { description: "Runs" } }] }).warnings.join(), /own code/);
  assert.equal(analyzeNetwork({ tools: [{ ...lead, tools: ["ghost"] }] }).ok, false);
  assert.equal(analyzeNetwork({ tools: [] }).ok, false);
  const key = ["sk", "proj", "abcdefabcdef"].join("-");
  assert.match(analyzeNetwork({ tools: [{ ...lead, instructions: key }] }).errors.join(), /API key/);
  assert.equal(inspectJson(JSON.stringify(network)).ok, true);
  assert.equal(inspectJson(JSON.stringify(manifest)).ok, true);
  assert.throws(() => inspectJson("{nope"), /mistake/);
});

test("anything but an exact allow counts as a decline", async () => {
  assert.equal(settle("allow"), "allow");
  for (const answer of ["always", "ALLOW", true, 1, "", null, undefined, {}]) assert.equal(settle(answer), "decline");
  assert.equal(await askFailClosed(async () => "allow"), "allow");
  assert.equal(await askFailClosed(async () => { throw new Error("card broke"); }), "decline");
  let closed = false;
  const unanswered = (signal) => new Promise(() => signal.addEventListener("abort", () => { closed = true; }));
  assert.equal(await askFailClosed(unanswered, { timeoutMs: 10 }), "decline");
  assert.equal(closed, true);
  const stopped = AbortSignal.abort();
  assert.equal(await askFailClosed(async () => "allow", { signal: stopped }), "decline");
});
