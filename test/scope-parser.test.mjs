import { test } from "node:test";
import assert from "node:assert/strict";
import { distUrl } from "./helpers.mjs";

const scope = await import(distUrl("scope.js"));

const granted = (authorized, excluded = []) => scope.parseScope(`
project: {id: t, name: T}
authorization: {status: granted, declaration: "fixture"}
authorized: [${authorized.map((x) => JSON.stringify(x)).join(", ")}]
excluded: [${excluded.map((x) => JSON.stringify(x)).join(", ")}]
`);

const invalid = (targets) => {
  for (const t of targets) {
    assert.throws(() => scope.classifyTarget(t), undefined, `expected invalid: ${t}`);
  }
};

test("strict IPv4: canonical dotted-decimal only", () => {
  assert.equal(scope.isIpv4("192.0.2.1"), true);
  assert.equal(scope.isIpv4("0.0.0.0"), true);
  assert.equal(scope.isIpv4("255.255.255.255"), true);
  invalid([
    "010.0.0.1",        // octal-looking leading zero (URL parsers read 8.0.0.1)
    "0177.0.0.1",       // octal loopback
    "192.168.001.001",  // leading zeros
    "00.0.0.0",
    "256.0.0.1",
    "192.168.1.999",
    "192.168.1",        // short form (parsers read 192.168.0.1)
    "127.1",            // short form (127.0.0.1)
    "127.0.1",
    "2130706433",       // integer form (127.0.0.1)
    "0x7f000001",       // hex form (127.0.0.1)
    "0x7f.0.0.1",
    "192.0.2.-1",
    "192.0.2.+1",
    "192.0.2.1.5",
  ]);
});

test("noncanonical IPv4 in URL form is rejected, not silently normalized-and-trusted", () => {
  invalid([
    "http://0177.0.0.1/",
    "http://127.1/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://192.168.001.001/",
    "http://256.0.0.1/",
  ]);
  // Canonical forms of the same hosts are accepted and agree with URL parsers.
  assert.equal(scope.classifyTarget("http://127.0.0.1/").normalized, "127.0.0.1");
  assert.equal(scope.classifyTarget("http://192.0.2.1./").normalized, "192.0.2.1");
  assert.equal(scope.classifyTarget("192.0.2.1.").normalized, "192.0.2.1");
});

test("bare and URL forms classify identically", () => {
  for (const [bare, url] of [
    ["example.com", "https://example.com/path?x=1"],
    ["192.0.2.1", "http://192.0.2.1:8080/"],
    ["192.0.2.1", "192.0.2.1:8080"],
    ["::1", "http://[::1]/"],
    ["::1", "[::1]"],
    ["::1", "[::1]:8443"],
  ]) {
    assert.equal(scope.classifyTarget(url).normalized, scope.classifyTarget(bare).normalized, `${bare} vs ${url}`);
    assert.equal(scope.classifyTarget(url).kind, scope.classifyTarget(bare).kind, `${bare} vs ${url}`);
  }
});

test("IPv6: compressed, expanded, bracketed and equivalent forms normalize to one value", () => {
  assert.equal(scope.classifyTarget("0:0:0:0:0:0:0:1").normalized, "::1");
  assert.equal(scope.classifyTarget("2001:0db8:0000:0000:0000:ff00:0042:8329").normalized, "2001:db8::ff00:42:8329");
  assert.equal(scope.classifyTarget("::").normalized, "::");
  assert.equal(scope.expandIpv6("::1"), 1n);
  assert.equal(scope.expandIpv6("1:2:3:4:5:6:7:8") !== null, true);
  invalid([
    "fe80::1%eth0",            // zone identifiers are interface-dependent: reject
    "http://[fe80::1%25eth0]/",
    "1::2::3",
    ":::",
    "1:2:3:4:5:6:7:8:9",
    "12345::",
    "gggg::1",
    "::ffff:999.0.2.1",
    "::ffff:010.0.0.1",          // noncanonical embedded IPv4 tail
    "http://[::ffff:0177.0.0.1]/",
    "[::1",
    "[192.0.2.1]",
  ]);
});

test("IPv4-mapped IPv6 is the same address as the IPv4 form everywhere", () => {
  assert.equal(scope.classifyTarget("::ffff:192.0.2.1").normalized, "192.0.2.1");
  assert.equal(scope.classifyTarget("::ffff:c000:201").normalized, "192.0.2.1");
  assert.equal(scope.classifyTarget("http://[::ffff:192.0.2.1]/").normalized, "192.0.2.1");
  const s = granted(["192.0.2.0/24"], ["203.0.113.9"]);
  assert.equal(scope.checkScope(s, "::ffff:192.0.2.77").authorized, true);
  assert.equal(scope.checkScope(s, "::ffff:203.0.113.9").authorized, false, "mapped form must not bypass a v4 exclusion");
  const s2 = granted(["::ffff:192.0.2.0/120"]);
  assert.equal(scope.checkScope(s2, "192.0.2.77").authorized, true, "mapped CIDR matches plain v4");
  assert.equal(scope.checkScope(s2, "192.0.3.77").authorized, false);
  const s3 = granted(["::ffff:192.0.2.1"]);
  assert.equal(scope.checkScope(s3, "192.0.2.1").authorized, true);
});

test("CIDR: strict prefix grammar and boundary containment", () => {
  assert.equal(scope.classifyTarget("192.0.2.0/24").normalized, "192.0.2.0/24");
  assert.equal(scope.classifyTarget("0.0.0.0/0").kind, "cidr");
  assert.equal(scope.classifyTarget("255.255.255.255/32").kind, "cidr");
  assert.equal(scope.classifyTarget("2001:db8::/32").normalized, "2001:db8::/32");
  invalid([
    "192.0.2.0/24.0",
    "192.0.2.0/+24",
    "192.0.2.0/-1",
    "192.0.2.0/0x18",
    "192.0.2.0/024",
    "192.0.2.0/33",
    "192.0.2.0/",
    "/24",
    "2001:db8::/129",
    "010.0.0.0/8",
  ]);
  const s = granted(["198.51.100.0/24", "2001:db8::/32"]);
  for (const [target, expected] of [
    ["198.51.100.0", true], ["198.51.100.255", true], ["198.51.100.1", true],
    ["198.51.99.255", false], ["198.51.101.0", false],
    ["2001:db8::", true], ["2001:db8:ffff:ffff:ffff:ffff:ffff:ffff", true],
    ["2001:db9::", false], ["2001:db7:ffff::1", false],
  ]) assert.equal(scope.checkScope(s, target).authorized, expected, target);
});

test("hostname normalization: case, trailing dot, port, IDNA; underscore labels rejected", () => {
  assert.equal(scope.classifyTarget("ExAmPle.COM.").normalized, "example.com");
  assert.equal(scope.classifyTarget("example.com:8080").normalized, "example.com");
  assert.equal(scope.classifyTarget("münchen.de").normalized, "xn--mnchen-3ya.de");
  assert.equal(scope.classifyTarget("http://münchen.de/").normalized, "xn--mnchen-3ya.de");
  assert.equal(scope.classifyTarget("*.münchen.de").normalized, "xn--mnchen-3ya.de");
  const s = granted(["*.xn--mnchen-3ya.de"]);
  assert.equal(scope.checkScope(s, "www.münchen.de").authorized, true);
  invalid(["_dmarc.example.com", "exam ple.com", "-bad-.com", "bad..dots.com", "a".repeat(64) + ".com"]);
});

test("parseRule type must agree with the classified kind", () => {
  assert.throws(
    () => scope.parseScope(`project: {id: t, name: T}\nauthorized: [{target: example.com, type: subdomains}]`),
    /does not match classified/,
  );
  assert.throws(
    () => scope.parseScope(`project: {id: t, name: T}\nauthorized: [{target: "192.0.2.1", type: exact}]`),
    /does not match classified/,
  );
  const ok = scope.parseScope(`project: {id: t, name: T}\nauthorization: {status: granted, declaration: x}\nauthorized: [{target: "*.example.com", type: subdomains}]`);
  assert.equal(scope.checkScope(ok, "a.example.com").authorized, true);
});

test("scope.yaml with a noncanonical rule target is invalid, never guessed", () => {
  assert.throws(() => scope.parseScope(`project: {id: t, name: T}\nauthorized: ["010.0.0.1"]`), /invalid target/);
  assert.throws(() => scope.parseScope(`project: {id: t, name: T}\nauthorized: ["2130706433"]`), /invalid target/);
});

test("boundary addresses and authorization gate still hold", () => {
  const s = granted(["127.0.0.1", "::1"]);
  assert.equal(scope.checkScope(s, "127.0.0.1").authorized, true);
  assert.equal(scope.checkScope(s, "127.0.0.2").authorized, false);
  assert.equal(scope.checkScope(s, "::1").authorized, true);
  assert.equal(scope.checkScope(s, "0:0:0:0:0:0:0:1").authorized, true);
  assert.equal(scope.checkScope(s, "0177.0.0.1").authorized, false, "octal loopback must never match a loopback rule");
  assert.equal(scope.checkScope(s, "2130706433").authorized, false);
});
