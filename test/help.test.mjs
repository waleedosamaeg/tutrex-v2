import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn, runCli, REPO_ROOT, distUrl } from "./helpers.mjs";

test("help catalogue matches the shipped command templates exactly (no drift)", async () => {
  const { BUNDLED_COMMANDS, PHASE_ORDER } = await import(distUrl("help.js"));
  const names = BUNDLED_COMMANDS.map((c) => c.name).sort();
  const onDisk = fs.readdirSync(path.join(REPO_ROOT, "templates", "workspace", ".opencode", "commands"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.slice(0, -3))
    .sort();
  assert.deepEqual(names, onDisk);
  for (const cmd of BUNDLED_COMMANDS) {
    assert.ok(cmd.description.length > 10, `${cmd.name} has a description`);
    for (const phase of cmd.phases) assert.ok(PHASE_ORDER.includes(phase), `${cmd.name} phase ${phase} is known`);
  }
});

test("help (setup + authorization pending) blocks start-recon and learning-gated commands with reasons", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["help"]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /phase=setup/);
  assert.match(res.stdout, /authorization=pending/);
  assert.match(res.stdout, /Blocked right now/);
  assert.match(res.stdout, /`\/start-recon`.*requires authorization=granted/s);
  assert.match(res.stdout, /`\/teach`/);
  assert.match(res.stdout, /Always available/);
  assert.match(res.stdout, /`\/status`/);

  const json = runIn(project, ["help", "--json"]);
  assert.equal(json.status, 0, json.stderr);
  const data = JSON.parse(json.stdout);
  assert.equal(data.kind, "overview");
  assert.equal(data.position.phase, "setup");
  assert.equal(data.position.authorizationStatus, "pending");
  const blocked = data.blockedNow.map((c) => c.name);
  assert.ok(blocked.includes("start-recon"), "start-recon blocked while pending");
  assert.ok(blocked.includes("teach"), "teach blocked while learning off");
  assert.ok(data.availableNow.some((c) => c.name === "status"));
  assert.ok(data.availableNow.some((c) => c.name === "help"));
  assert.ok(data.later.some((c) => c.name === "chains"), "chains is a later-phase command from setup");
});

test("help makes start-recon available once authorization is granted and phase=recon", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["scope", "add", "authorized", "example.com"]).status, 0);
  assert.equal(runIn(project, ["scope", "set-authorization", "--status", "granted", "--declaration", "owner authorized fixture"]).status, 0);
  assert.equal(runIn(project, ["plan", "set-phase", "recon"]).status, 0);
  const json = runIn(project, ["help", "--json"]);
  assert.equal(json.status, 0, json.stderr);
  const data = JSON.parse(json.stdout);
  assert.equal(data.position.phase, "recon");
  assert.equal(data.position.authorizationStatus, "granted");
  assert.ok(data.availableNow.some((c) => c.name === "start-recon"), "start-recon available in granted recon");
  assert.ok(!data.blockedNow.some((c) => c.name === "start-recon"));
});

test("help topics: one command, one phase, --all, and unknown topic", (t) => {
  const project = makeProject(t);

  const one = runIn(project, ["help", "/start-recon", "--json"]);
  assert.equal(one.status, 0, one.stderr);
  const oneData = JSON.parse(one.stdout);
  assert.equal(oneData.kind, "command");
  assert.equal(oneData.command.name, "start-recon");
  assert.equal(oneData.command.availability, "blocked");

  const byPhase = runIn(project, ["help", "assessment", "--json"]);
  assert.equal(byPhase.status, 0, byPhase.stderr);
  const phaseData = JSON.parse(byPhase.stdout);
  assert.equal(phaseData.kind, "phase");
  assert.equal(phaseData.phase, "assessment");
  assert.ok(phaseData.commands.some((c) => c.name === "chains"));
  assert.ok(phaseData.cliHints.some((h) => h.includes("hypotheses")));

  const all = runIn(project, ["help", "--all"]);
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /full command catalogue/);
  assert.match(all.stdout, /## assessment/);
  assert.match(all.stdout, /`\/chains`/);

  const unknown = runIn(project, ["help", "nope-not-a-thing"]);
  assert.equal(unknown.status, 2, `expected usage exit, got ${unknown.status}: ${unknown.stdout} ${unknown.stderr}`);
  assert.match(unknown.stderr + unknown.stdout, /unknown help topic/);
});

test("help discovers custom commands from .opencode/commands automatically", (t) => {
  const project = makeProject(t);
  const customPath = path.join(project.projectDir, ".opencode", "commands", "my-check.md");
  fs.writeFileSync(customPath, "---\ndescription: My custom review ritual\nagent: tutrex\n---\n\nRun my custom check for $ARGUMENTS with extra care and detail.\n");
  const res = runIn(project, ["help", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  const mine = data.customCommands.find((c) => c.name === "my-check");
  assert.ok(mine, "custom command discovered");
  assert.equal(mine.description, "My custom review ritual");
  assert.equal(mine.availability, "available");

  const one = runIn(project, ["help", "my-check", "--json"]);
  assert.equal(JSON.parse(one.stdout).command.custom, true);
});

test("bare tutrex help never crashes (contextual in a workspace, static outside)", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["help"]).status, 0);
  const outside = runCli(["help"], { cwd: REPO_ROOT });
  assert.equal(outside.status, 0, outside.stderr);
  assert.ok(outside.stdout.length > 100);
});
