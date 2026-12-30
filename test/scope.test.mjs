import { test } from "node:test";
import assert from "node:assert/strict";
import { distUrl } from "./helpers.mjs";

const scope = await import(distUrl("scope.js"));

const granted = () => scope.parseScope(`
schemaVersion: 1
project: {id: t, name: T}
authorization: {status: granted, declaration: "fixture authorization"}
authorized:
  - example.com
  - "*.example.com"
  - "192.0.2.10"
  - "198.51.100.0/24"
  - "2001:db8::/32"
excluded:
  - "admin.example.com"
pending:
  - "later.example.net"
`);

test("exact domain authorized; apex not covered by wildcard confusion", () => {
  const s = granted();
  assert.equal(scope.checkScope(s, "example.com").authorized, true);
  assert.equal(scope.checkScope(s, "EXAMPLE.COM.").authorized, true);
});

test("proper subdomains authorized by *. rule", () => {
  const s = granted();
  assert.equal(scope.checkScope(s, "api.example.com").authorized, true);
  assert.equal(scope.checkScope(s, "deep.api.example.com").authorized, true);
});

test("lookalike hostnames are never authorized", () => {
  const s = granted();
  for (const bad of ["evil-example.com", "example.com.evil.test", "notexample.com", "examplecom", "https://example.com@evil.test/path"]) {
    assert.equal(scope.checkScope(s, bad).authorized, false, bad);
  }
});

test("excluded wins over wildcard authorization", () => {
  const s = granted();
  const r = scope.checkScope(s, "admin.example.com");
  assert.equal(r.authorized, false);
  assert.match(r.reason, /excluded/);
});

test("pending authorization never authorizes", () => {
  const s = scope.parseScope(`
project: {id: t, name: T}
authorization: {status: pending, declaration: ""}
authorized: [example.com]
`);
  assert.equal(scope.checkScope(s, "example.com").authorized, false);
});

test("empty scope authorizes nothing", () => {
  const s = scope.parseScope(`
project: {id: t, name: T}
authorization: {status: granted, declaration: "x"}
authorized: []
`);
  assert.equal(scope.checkScope(s, "example.com").authorized, false);
});

test("IPv4 exact and CIDR containment are numeric", () => {
  const s = granted();
  assert.equal(scope.checkScope(s, "192.0.2.10").authorized, true);
  assert.equal(scope.checkScope(s, "192.0.2.11").authorized, false);
  assert.equal(scope.checkScope(s, "198.51.100.77").authorized, true);
  assert.equal(scope.checkScope(s, "198.51.101.77").authorized, false);
});

test("IPv6 CIDR containment works and families never cross-match", () => {
  const s = granted();
  assert.equal(scope.checkScope(s, "2001:db8:abcd::1").authorized, true);
  assert.equal(scope.checkScope(s, "2001:db9::1").authorized, false);
  assert.equal(scope.checkScope(s, "192.0.2.10").authorized, true);
});

test("URLs reduce to origin host", () => {
  const s = granted();
  assert.equal(scope.checkScope(s, "https://api.example.com/v1/items?x=1").authorized, true);
  assert.equal(scope.checkScope(s, "https://example.com.evil.test/").authorized, false);
});

test("invalid targets are rejected, never guessed", () => {
  const s = granted();
  for (const bad of ["", "not a host!!", "-bad-.com", "exam ple.com"]) {
    assert.equal(scope.checkScope(s, bad).authorized, false, bad);
  }
  assert.throws(() => scope.parseScope(`project: {id: t, name: T}\nauthorized: ["bad host!!"]\n`), /invalid target/);
});

test("pending assets are not authorized targets", () => {
  const s = granted();
  assert.equal(scope.checkScope(s, "later.example.net").authorized, false);
});

test("validateScope flags granted-without-declaration and conflicts", () => {
  const s = scope.parseScope(`
project: {id: t, name: T}
authorization: {status: granted, declaration: ""}
authorized: [example.com]
excluded: [example.com]
`);
  const problems = scope.validateScope(s).join("\n");
  assert.match(problems, /declaration is empty/);
  assert.match(problems, /both authorized and excluded/);
});
