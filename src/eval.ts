import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkScope, parseScope } from "./scope.js";
import { computeNextActions } from "./methodology.js";
import { evaluateFindingGate, hypothesisPriority, normalizeCapability, suggestLinksFor, type Finding } from "./intel.js";
import { analyzeFindingGraph, graphToDot, graphToMermaid } from "./chains.js";
import { validateSkillDir } from "./skills/library.js";
import { effectiveLearning, recordProgress, defaultLearningDoc } from "./learning.js";
import { Store } from "./state/store.js";

export interface EvalCaseResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface EvalReport {
  generatedAt: string;
  passed: number;
  failed: number;
  results: EvalCaseResult[];
}

/**
 * Repeatable, offline Agent-quality benchmarks over deterministic TUTREX logic:
 * planning, scope, finding gate, hypothesis prioritization, learning defaults,
 * skill structure, and store recovery. Model-judgment quality is evaluated by the
 * same fixtures in test/eval.test.mjs via the CLI; this command makes them runnable.
 */
export function runEval(templatesSkillsDir?: string): EvalReport {
  const results: EvalCaseResult[] = [];
  const check = (name: string, ok: boolean, detail: string) => results.push({ name, passed: ok, detail });

  // Scope scenarios
  const scope = parseScope(`
schemaVersion: 1
project: {id: eval, name: Eval}
authorization: {status: granted, declaration: "eval fixture"}
authorized:
  - example.com
  - "*.example.com"
  - "192.0.2.10"
excluded:
  - "admin.example.com"
pending: []
`);
  check("scope exact domain authorized", checkScope(scope, "example.com").authorized, "example.com");
  check("scope subdomain wildcard", checkScope(scope, "api.example.com").authorized, "api.example.com");
  check("scope lookalike rejected", !checkScope(scope, "evil-example.com").authorized && !checkScope(scope, "example.com.evil.test").authorized, "lookalikes");
  check("scope excluded wins", !checkScope(scope, "admin.example.com").authorized, "admin.example.com excluded");
  check("scope ip exact", checkScope(scope, "192.0.2.10").authorized, "192.0.2.10");
  check("scope ip neighbor rejected", !checkScope(scope, "192.0.2.11").authorized, "192.0.2.11");
  const pendingScope = parseScope(`project: {id: e, name: E}\nauthorization: {status: pending, declaration: ""}\nauthorized: [example.com]\n`);
  check("scope pending authorization blocks", !checkScope(pendingScope, "example.com").authorized, "pending != granted");

  // Methodology / next action
  const nextAuth = computeNextActions({ authorizationStatus: "pending", phase: "setup", stopped: false, tasks: [], sessions: [], openConflicts: [], hypotheses: [], coverage: { domains: [] }, findings: [] });
  check("next-action prioritizes authorization", /authorization/i.test(nextAuth.recommended), nextAuth.recommended.slice(0, 60));
  const nextGap = computeNextActions({ authorizationStatus: "granted", phase: "recon", stopped: false, tasks: [], sessions: [], openConflicts: [], hypotheses: [], coverage: { domains: [{ id: "x", domain: "Authentication", status: "not-reviewed" }] }, findings: [] });
  check("next-action surfaces coverage gap", /Recon|coverage|Authentication/i.test(nextGap.recommended + nextGap.rationale), nextGap.recommended.slice(0, 60));

  // Finding gate
  const good: Finding = {
    id: "F-1", title: "Missing header", affectedAsset: "example.com", description: "d",
    evidenceRefs: ["ev-1"], reproductionSteps: ["curl example"], impact: "low info disclosure",
    severity: "low", severityRationale: "defense in depth", confidence: 0.9, status: "suspected",
    remediation: "add header",
  };
  const gateGood = evaluateFindingGate(good, scope, [good]);
  check("finding gate passes complete finding", gateGood.passed, `score=${gateGood.score}`);
  const bad: Finding = { ...good, id: "F-2", evidenceRefs: [], reproductionSteps: [], affectedAsset: "evil.test" };
  const gateBad = evaluateFindingGate(bad, scope, [bad, good]);
  check("finding gate rejects unevidenced/out-of-scope", !gateBad.passed, `missing=${gateBad.missing.join(",")}`);

  // Finding graph: capability normalization, deterministic suggestion, chain honesty
  check("capability alias normalization (ar/en)", normalizeCapability("جلسة مصادقة") === "authenticated-session" && normalizeCapability("Object IDs known") === "object-ids-known", normalizeCapability("جلسة مصادقة"));
  const chainA: Finding = {
    id: "F-chain-a", title: "Errors disclose order identifiers", affectedAsset: "example.com", description: "d",
    evidenceRefs: [], reproductionSteps: [], impact: "ids leaked", severity: "low", severityRationale: "info alone",
    confidence: 0.7, status: "suspected", remediation: "generic errors", grants: ["object-ids-known"],
  };
  const chainB: Finding = {
    ...chainA, id: "F-chain-b", title: "IDOR on orders", severity: "medium", severityRationale: "bola",
    cwe: "CWE-639", preconditions: ["object-ids-known"], grants: ["token-of-other-user"],
  };
  const suggestions = suggestLinksFor(chainB, [chainA]);
  check("precondition-match suggestion detected", suggestions.some((s) => s.fromFindingId === "F-chain-a" && s.toFindingId === "F-chain-b" && s.type === "enables"), JSON.stringify(suggestions.map((s) => s.suggestedByRule)));
  const graph = analyzeFindingGraph([chainA, chainB], suggestions.map((s, i) => ({
    id: `LNK-eval-${i}`, fromFindingId: s.fromFindingId, toFindingId: s.toFindingId, type: s.type,
    status: "suggested" as const, confidence: s.confidence, rationale: s.rationale, evidenceRefs: [], createdAt: "", updatedAt: "",
  })));
  check("suspected nodes keep chain candidate (no laundering)", graph.candidateChains >= 1 && graph.confirmedChains === 0, `confirmed=${graph.confirmedChains} candidate=${graph.candidateChains}`);
  check("keystone surfaces suspected grantor first", graph.keystones[0]?.findingId === "F-chain-a" && graph.keystones[0].suspected === true, graph.keystones[0]?.findingId ?? "none");
  check("idor motif detected", graph.motifs.some((m) => m.name === "idor-enablement"), graph.motifs.map((m) => m.name).join(","));
  const sensitiveGraph = analyzeFindingGraph(
    [{ ...chainA, component: "billing" }, chainB],
    suggestions.map((s, i) => ({
      id: `LNK-eval-s-${i}`, fromFindingId: s.fromFindingId, toFindingId: s.toFindingId, type: s.type,
      status: "suggested" as const, confidence: s.confidence, rationale: s.rationale, evidenceRefs: [], createdAt: "", updatedAt: "",
    })),
    { appMap: { dataCategories: [{ id: "data-pay", name: "payment cards", component: "billing", sensitivity: "critical" }] } },
  );
  check("sensitive AppMap component marks chain sensitive", sensitiveGraph.sensitiveChains >= 1 && sensitiveGraph.chains[0]?.sensitive === true, `sensitive=${sensitiveGraph.sensitiveChains}`);
  const evalLinks = suggestions.map((s, i) => ({
    id: `LNK-eval-viz-${i}`, fromFindingId: s.fromFindingId, toFindingId: s.toFindingId, type: s.type,
    status: "suggested" as const, confidence: s.confidence, rationale: s.rationale, evidenceRefs: [], createdAt: "", updatedAt: "",
  }));
  const mermaid = graphToMermaid([chainA, chainB], evalLinks);
  const dot = graphToDot([chainA, chainB], evalLinks);
  check("mermaid export renders flowchart with suggested dashed edge", mermaid.includes("flowchart TD") && mermaid.includes("-.->"), mermaid.split("\n")[0]);
  check("dot export renders digraph with edges", dot.includes("digraph findings") && dot.includes("->"), dot.split("\n")[0]);

  // Hypothesis prioritization
  const p1 = hypothesisPriority({ confidence: 0.9, risk: { impact: 5, likelihood: 4 }, validationCost: 1 });
  const p2 = hypothesisPriority({ confidence: 0.2, risk: { impact: 2, likelihood: 2 }, validationCost: 5 });
  check("hypothesis priority orders by risk/cost", p1 > p2, `${p1} > ${p2}`);

  // Learning defaults
  const eff = effectiveLearning({ projectEnabled: false });
  check("learning defaults OFF", eff.enabled === false, "project default");
  const doc = recordProgress(defaultLearningDoc(), "http-basics", "explained");
  check("learning progress records explained (not proficient)", doc.progress[0]?.level === "explained", "explained");

  // Store hash chain + recovery smoke in a temp dir
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-eval-"));
  try {
    const proj = path.join(tmp, "proj");
    fs.mkdirSync(path.join(proj, ".tutrex", "coordination"), { recursive: true });
    const store = new Store(proj).open();
    store.recordEvent("TaskStarted", { n: 1 });
    store.recordEvent("TaskCompleted", { n: 2 });
    const chain = store.verifyEventChain();
    check("event hash chain verifies", chain.ok, `checked=${chain.checked}`);
    check("sqlite integrity ok", store.integrityCheck() === "ok", "integrity_check");
    store.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // Template skills structural validity
  if (templatesSkillsDir && fs.existsSync(templatesSkillsDir)) {
    let allOk = true;
    let count = 0;
    for (const entry of fs.readdirSync(templatesSkillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(templatesSkillsDir, entry.name);
      if (!fs.existsSync(path.join(dir, "SKILL.md"))) continue;
      count++;
      const v = validateSkillDir(dir, entry.name);
      if (v.errors.length > 0) allOk = false;
    }
    check(`template skills structurally valid (${count} skills)`, allOk && count >= 13, `${count} skills`);
  } else {
    check("template skills structurally valid", false, "templates dir not provided");
  }

  return {
    generatedAt: new Date().toISOString(),
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    results,
  };
}
