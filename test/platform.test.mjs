import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { tmpRoot, distUrl } from "./helpers.mjs";

const platform = await import(distUrl("platform.js"));
const version = await import(distUrl("version.js"));

test("parseOsRelease detects Kali", () => {
  const parsed = platform.parseOsRelease('NAME="Kali GNU/Linux"\nID=kali\nPRETTY_NAME="Kali GNU/Linux Rolling"\n');
  assert.equal(parsed.id, "kali");
});

test("detectPlatform identifies Kali from injected os-release", () => {
  const info = platform.detectPlatform({
    platform: "linux",
    arch: "x64",
    env: { PATH: "" },
    osReleaseContent: 'ID=kali\nNAME="Kali GNU/Linux"\n',
    checkOpenCode: false,
  });
  assert.equal(info.isKali, true);
  assert.equal(info.releaseTarget, "linux-x64");
});

test("detectPlatform identifies WSL from env and proc version", () => {
  const byEnv = platform.detectPlatform({
    platform: "linux", arch: "arm64", env: { PATH: "", WSL_DISTRO_NAME: "Ubuntu" }, osReleaseContent: "ID=ubuntu\n", checkOpenCode: false,
  });
  assert.equal(byEnv.isWSL, true);
  assert.equal(byEnv.releaseTarget, "linux-arm64");
  const byProc = platform.detectPlatform({
    platform: "linux", arch: "x64", env: { PATH: "" }, osReleaseContent: "ID=debian\n",
    procVersionContent: "Linux version 5.15 (gcc) Microsoft Corporation", checkOpenCode: false,
  });
  assert.equal(byProc.isWSL, true);
});

test("releaseTarget maps macOS arm64", () => {
  const info = platform.detectPlatform({ platform: "darwin", arch: "arm64", env: { PATH: "" }, checkOpenCode: false });
  assert.equal(info.os, "macos");
  assert.equal(info.releaseTarget, "macos-arm64");
});

test("findExecutable locates a fake tool on a custom PATH (incl. Windows PATHEXT)", () => {
  const dir = tmpRoot("tutrex-bin-");
  const isWin = process.platform === "win32";
  const exeName = isWin ? "faketool.CMD" : "faketool";
  fs.writeFileSync(path.join(dir, exeName), isWin ? "@echo off\r\necho fake\r\n" : "#!/bin/sh\necho fake\n");
  if (!isWin) fs.chmodSync(path.join(dir, exeName), 0o755);
  const env = { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
  const found = platform.findExecutable("faketool", env, process.platform);
  assert.ok(found && found.toLowerCase().includes("faketool"), `found=${found}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("compareVersions orders releases and v-prefixes", () => {
  assert.equal(version.compareVersions("26.15.1", "22.14.0"), 1);
  assert.equal(version.compareVersions("v22.14.0", "22.14.0"), 0);
  assert.equal(version.compareVersions("1.0.0", "1.0.1"), -1);
  assert.equal(version.nodeMeetsMinimum("22.14.0", "22.14.0"), true);
  assert.equal(version.nodeMeetsMinimum("20.0.0", "22.14.0"), false);
});

test("runtime pin is a single authoritative 26.x LTS config", () => {
  const pin = version.runtimePin();
  assert.match(pin.bundledNodeVersion, /^26\.\d+\.\d+$/);
  assert.ok(pin.minimumDevelopmentNode);
});
