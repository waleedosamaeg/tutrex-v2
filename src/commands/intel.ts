import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, nowIso, asRecord } from "../errors.js";
import { atomicWriteFile } from "../atomic.js";
import { tutrexDir } from "../paths.js";
import { withProject, opt, optList, has, pos, requireArg, print, type CmdCtx } from "./common.js";
import { openProject, exportProjectState } from "../state/project.js";
import {
  FINDING_STATUSES, SEVERITIES, evaluateFindingGate, reportQualityScorecard,
  FINDING_KINDS, LINK_TYPES, LINK_STATUSES, normalizeCapabilities, validateLinkInput,
  linkIdFor, suggestLinksFor, suggestAllLinks,
  HYPOTHESIS_STATUSES, hypothesisPriority, validateHypothesisInput,
  COVERAGE_STATUSES, seedCoverage, emptyApplicationMap, mergeApplicationMap, APPMAP_SECTIONS,
  type Finding, type FindingLink, type Hypothesis,
} from "../intel.js";
import { analyzeFindingGraph, evaluateChainPath, graphToDot, graphToMermaid } from "../chains.js";
import { seedKnowledge, validateKnowledgeInput, type KnowledgeSource } from "../knowledge.js";
import { defaultLearningDoc, effectiveLearning, recordProgress, explainFromRecords, LEARNING_LEVELS, type LearningDoc, type LearningLevel } from "../learning.js";
import { generateReport, type ReportType } from "../report.js";
import { parseJsonSafe } from "./jsonsafe.js";

function findingFromStore(raw: Record<string, unknown>): Finding {
  return raw as unknown as Finding;
}

function linkFromStore(raw: Record<string, unknown>): FindingLink {
  return raw as unknown as FindingLink;
}

function persistSuggestedLinks(
  p: ReturnType<typeof openProject>,
  suggestions: ReturnType<typeof suggestLinksFor>,
  sessionId?: string,
  taskId?: string,
): FindingLink[] {
  const created: FindingLink[] = [];
  for (const s of suggestions.slice(0, 10)) {
    const link = validateLinkInput({
      id: linkIdFor(s.fromFindingId, s.toFindingId, s.type),
      fromFindingId: s.fromFindingId,
      toFindingId: s.toFindingId,
      type: s.type,
      status: "suggested",
      confidence: s.confidence,
      rationale: s.rationale,
      suggestedByRule: s.suggestedByRule,
      createdBySession: sessionId ?? null,
      createdByTask: taskId ?? null,
    });
    if (p.store.getLink(link.id)) continue;
    p.store.upsertLink(link as unknown as Record<string, unknown>);
    p.store.recordEvent("FindingLinkSuggested", { linkId: link.id, from: link.fromFindingId, to: link.toFindingId, type: link.type, rule: s.suggestedByRule, confidence: s.confidence }, { taskId });
    created.push({ ...link, createdAt: nowIso(), updatedAt: nowIso() });
  }
  return created;
}

export function cmdFindingsCreate(ctx: CmdCtx): void {
  const id = opt(ctx, "id") ?? requireArg(ctx, 0, "finding id (--id F-001)");
  const title = opt(ctx, "title") ?? requireArg(ctx, 1, "title");
  const asset = opt(ctx, "asset") ?? requireArg(ctx, 2, "affected asset (--asset)");
  const severity = opt(ctx, "severity") ?? "info";
  if (!(SEVERITIES as readonly string[]).includes(severity)) throw new TutrexError(`severity must be one of ${SEVERITIES.join(", ")}`, "E_VALIDATION");
  const status = (opt(ctx, "status") ?? "suspected") as Finding["status"];
  if (!(FINDING_STATUSES as readonly string[]).includes(status)) throw new TutrexError(`status must be one of ${FINDING_STATUSES.join(", ")}`, "E_VALIDATION");
  const kind = opt(ctx, "kind");
  if (kind && !(FINDING_KINDS as readonly string[]).includes(kind)) throw new TutrexError(`kind must be one of ${FINDING_KINDS.join(", ")}`, "E_VALIDATION");
  const confidence = Number(opt(ctx, "confidence") ?? 0.5);
  const preconditions = normalizeCapabilities([...optList(ctx, "precondition"), ...optList(ctx, "preconditions")]);
  const grants = normalizeCapabilities([...optList(ctx, "grants"), ...optList(ctx, "grant")]);
  const tags = [...new Set(optList(ctx, "tag").map((t) => t.toLowerCase()))];
  // Explicit links: --link F-001:enables[:confirmed] (from this finding) / --requires F-001 (F-001 enables this).
  const explicitLinks: Array<{ otherId: string; type: string; confirmed: boolean; requires: boolean }> = [];
  for (const entry of optList(ctx, "link", false)) {
    const parts = entry.split(":").map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2) throw new TutrexError(`--link expects <finding-id>:<type>[:confirmed], got "${entry}"`, "E_USAGE", EXIT.USAGE);
    explicitLinks.push({ otherId: parts[0], type: parts[1], confirmed: parts[2] === "confirmed", requires: false });
  }
  for (const req of optList(ctx, "requires")) explicitLinks.push({ otherId: req, type: "enables", confirmed: false, requires: true });
  withProject((p) => {
    if (p.store.getFinding(id)) throw new TutrexError(`finding "${id}" already exists`, "E_CONFLICT", EXIT.CONFLICT);
    for (const el of explicitLinks) {
      if (el.otherId === id) throw new TutrexError("a finding cannot link to itself", "E_VALIDATION");
      if (!p.store.getFinding(el.otherId)) throw new TutrexError(`linked finding "${el.otherId}" does not exist`, "E_NOT_FOUND");
      if (!(LINK_TYPES as readonly string[]).includes(el.type)) throw new TutrexError(`link type must be one of ${LINK_TYPES.join(", ")}`, "E_VALIDATION");
    }
    const finding: Finding = {
      id, title, affectedAsset: asset,
      component: opt(ctx, "component"),
      componentId: opt(ctx, "component-id"),
      description: opt(ctx, "description") ?? "",
      evidenceRefs: optList(ctx, "evidence"),
      reproductionSteps: optList(ctx, "reproduction", false),
      impact: opt(ctx, "impact") ?? "",
      severity,
      severityRationale: opt(ctx, "severity-rationale") ?? "",
      confidence,
      status,
      existingMitigations: opt(ctx, "mitigations"),
      rootCause: opt(ctx, "root-cause"),
      remediation: opt(ctx, "remediation") ?? "",
      retestStatus: opt(ctx, "retest-status"),
      hypothesisId: opt(ctx, "hypothesis"),
      kind,
      tags: tags.length ? tags : undefined,
      cwe: opt(ctx, "cwe"),
      owasp: opt(ctx, "owasp"),
      endpoint: opt(ctx, "endpoint"),
      parameter: opt(ctx, "parameter"),
      observedAsRole: opt(ctx, "role"),
      preconditions: preconditions.length ? preconditions : undefined,
      grants: grants.length ? grants : undefined,
      createdAt: nowIso(), updatedAt: nowIso(),
    };
    if (status === "confirmed" || status === "validated") {
      const gate = evaluateFindingGate(finding, p.scope, p.store.listFindings().map(findingFromStore));
      if (!gate.passed) {
        throw new TutrexError(`finding cannot be created as "${status}": evidence gate failed (missing: ${gate.missing.join(", ")}; score ${gate.score}/100). Create it as suspected and validate.`, "E_VALIDATION");
      }
    }
    p.store.upsertFinding(finding as unknown as Record<string, unknown>);
    p.store.recordEvent("FindingCreated", { findingId: id, severity, status }, { taskId: opt(ctx, "task") });
    console.log(`Finding ${id} recorded as "${status}".${status === "suspected" || status === "observed" ? " It is NOT a confirmed vulnerability until the evidence gate passes." : ""}`);

    const sessionId = opt(ctx, "session");
    const taskId = opt(ctx, "task");
    const linkRationale = opt(ctx, "link-rationale") ?? "";
    let knownLinks = p.store.listLinks().map(linkFromStore);
    for (const el of explicitLinks) {
      const from = el.requires ? el.otherId : id;
      const to = el.requires ? id : el.otherId;
      const link = validateLinkInput({
        id: linkIdFor(from, to, el.type),
        fromFindingId: from, toFindingId: to, type: el.type,
        status: el.confirmed ? "confirmed" : "suggested",
        confidence: Number(opt(ctx, "link-confidence") ?? 0.7),
        rationale: linkRationale || `explicitly linked at creation of ${id}`,
        evidenceRefs: optList(ctx, "evidence"),
        createdBySession: sessionId ?? null, createdByTask: taskId ?? null,
      });
      if (!p.store.getLink(link.id)) {
        p.store.upsertLink(link as unknown as Record<string, unknown>);
        p.store.recordEvent(el.confirmed ? "FindingLinkConfirmed" : "FindingLinkSuggested", { linkId: link.id, from, to, type: el.type, explicit: true }, { taskId });
        knownLinks = [...knownLinks, { ...link, createdAt: nowIso(), updatedAt: nowIso() }];
      }
    }

    const others = p.store.listFindings().map(findingFromStore).filter((f) => f.id !== id);
    const created = persistSuggestedLinks(p, suggestLinksFor(finding, others, knownLinks), sessionId, taskId);
    if (created.length) {
      console.log(`\nPossible links detected (status=suggested — review, then \`tutrex findings links --accept <id>\` or --reject):`);
      for (const l of created) {
        console.log(`- ${l.id}: ${l.fromFindingId} --${l.type}--> ${l.toFindingId} (rule: ${l.suggestedByRule ?? "?"}, confidence ${l.confidence}) — ${l.rationale}`);
      }
    }
    const grantedElsewhere = new Set(others.flatMap((f) => normalizeCapabilities(f.grants ?? [])));
    const unmatched = preconditions.filter((c) => !grantedElsewhere.has(c) && c !== "anonymous" && c !== "authenticated-session");
    if (unmatched.length && !created.some((l) => l.toFindingId === id && l.type === "enables")) {
      console.log(`Note: precondition(s) not yet granted by any recorded finding: ${unmatched.join(", ")} — this may be a gap worth a hypothesis (\`tutrex hypotheses create\`).`);
    }
  });
}


export function cmdFindingsList(ctx: CmdCtx): void {
  withProject((p) => {
    let findings = p.store.listFindings().map(findingFromStore);
    const status = opt(ctx, "status");
    if (status) findings = findings.filter((f) => f.status === status);
    if (ctx.json) { print(ctx, "", findings); return; }
    if (!findings.length) console.log("No findings recorded.");
    for (const f of findings) console.log(`- ${f.id} [${f.status}/${f.severity}] ${f.title} (${f.affectedAsset})`);
  });
}

function relatedFor(p: ReturnType<typeof openProject>, id: string) {
  const findings = p.store.listFindings().map(findingFromStore);
  const linkList = p.store.listLinks().map(linkFromStore);
  const analysis = analyzeFindingGraph(findings, linkList, { appMap: p.store.getDoc<Record<string, unknown>>("applicationMap") ?? null });
  return {
    finding: findings.find((x) => x.id === id) ?? null,
    inbound: linkList.filter((l) => l.toFindingId === id),
    outbound: linkList.filter((l) => l.fromFindingId === id),
    chainsThrough: analysis.chains.filter((c) => c.path.includes(id)),
    keystone: analysis.keystones.find((k) => k.findingId === id) ?? null,
    motifs: analysis.motifs.filter((m) => m.findingIds.includes(id)),
    pendingSuggestions: linkList.filter((l) => l.status === "suggested" && (l.fromFindingId === id || l.toFindingId === id)),
  };
}

export function cmdFindingsShow(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "finding id");
  withProject((p) => {
    const f = p.store.getFinding(id);
    if (!f) throw new TutrexError(`unknown finding "${id}"`, "E_NOT_FOUND");
    if (ctx.json) { print(ctx, "", f); return; }
    console.log(JSON.stringify(f, null, 2));
    const rel = relatedFor(p, id);
    if (rel.outbound.length || rel.inbound.length || rel.chainsThrough.length || rel.motifs.length) {
      console.log("\nRelated (finding graph):");
      for (const l of rel.outbound) console.log(`- out ${l.id}: --${l.type}--> ${l.toFindingId} [${l.status}/${l.confidence}] ${l.rationale}`);
      for (const l of rel.inbound) console.log(`- in  ${l.id}: ${l.fromFindingId} --${l.type}--> [${l.status}/${l.confidence}] ${l.rationale}`);
      for (const c of rel.chainsThrough) console.log(`- chain (${c.status}, combined candidate ${c.combinedSeverityCandidate}, confidence ${c.confidence}${c.reachable ? "" : ", NOT reachable from anonymous"}): ${c.path.join(" -> ")}`);
      for (const m of rel.motifs) console.log(`- motif ${m.name}: ${m.rationale}`);
      if (rel.keystone) console.log(`- keystone score ${rel.keystone.score} across ${rel.keystone.chains} chain(s)`);
    }
  });
}

export function cmdFindingsUpdate(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "finding id");
  withProject((p) => {
    const existing = p.store.getFinding(id);
    if (!existing) throw new TutrexError(`unknown finding "${id}"`, "E_NOT_FOUND");
    const updated: Finding = { ...(existing as unknown as Finding) };
    const status = opt(ctx, "status");
    if (status) {
      if (!(FINDING_STATUSES as readonly string[]).includes(status)) throw new TutrexError(`status must be one of ${FINDING_STATUSES.join(", ")}`, "E_VALIDATION");
      updated.status = status as Finding["status"];
    }
    if (opt(ctx, "severity")) {
      if (!(SEVERITIES as readonly string[]).includes(opt(ctx, "severity") as string)) throw new TutrexError(`severity must be one of ${SEVERITIES.join(", ")}`, "E_VALIDATION");
      updated.severity = opt(ctx, "severity") as string;
    }
    if (opt(ctx, "severity-rationale")) updated.severityRationale = opt(ctx, "severity-rationale") as string;
    if (opt(ctx, "impact")) updated.impact = opt(ctx, "impact") as string;
    if (opt(ctx, "remediation")) updated.remediation = opt(ctx, "remediation") as string;
    if (opt(ctx, "root-cause")) updated.rootCause = opt(ctx, "root-cause");
    if (opt(ctx, "retest-status")) updated.retestStatus = opt(ctx, "retest-status");
    if (opt(ctx, "confidence") !== undefined) updated.confidence = Number(opt(ctx, "confidence"));
    if (opt(ctx, "cwe")) updated.cwe = opt(ctx, "cwe");
    if (opt(ctx, "owasp")) updated.owasp = opt(ctx, "owasp");
    if (opt(ctx, "endpoint")) updated.endpoint = opt(ctx, "endpoint");
    if (opt(ctx, "parameter")) updated.parameter = opt(ctx, "parameter");
    if (opt(ctx, "role")) updated.observedAsRole = opt(ctx, "role");
    if (opt(ctx, "kind")) {
      if (!(FINDING_KINDS as readonly string[]).includes(opt(ctx, "kind") as string)) throw new TutrexError(`kind must be one of ${FINDING_KINDS.join(", ")}`, "E_VALIDATION");
      updated.kind = opt(ctx, "kind");
    }
    if (opt(ctx, "hypothesis")) updated.hypothesisId = opt(ctx, "hypothesis");
    if (opt(ctx, "component")) updated.component = opt(ctx, "component");
    if (opt(ctx, "component-id")) updated.componentId = opt(ctx, "component-id");
    const newTags = optList(ctx, "tag");
    if (newTags.length) updated.tags = [...new Set([...(updated.tags ?? []), ...newTags.map((t) => t.toLowerCase())])];
    const newPre = normalizeCapabilities([...optList(ctx, "precondition"), ...optList(ctx, "preconditions")]);
    if (newPre.length) updated.preconditions = normalizeCapabilities([...(updated.preconditions ?? []), ...newPre]);
    const newGrants = normalizeCapabilities([...optList(ctx, "grants"), ...optList(ctx, "grant")]);
    if (newGrants.length) updated.grants = normalizeCapabilities([...(updated.grants ?? []), ...newGrants]);
    const ev = optList(ctx, "evidence");
    if (ev.length) updated.evidenceRefs = [...new Set([...(updated.evidenceRefs ?? []), ...ev])];
    const repro = optList(ctx, "reproduction", false);
    if (repro.length) updated.reproductionSteps = [...(updated.reproductionSteps ?? []), ...repro];
    updated.updatedAt = nowIso();
    if (has(ctx, "skip-gate")) {
      throw new TutrexError(`--skip-gate was removed: promotion to "validated"/"confirmed" always requires the evidence gate. Correct the finding's evidence/reproduction instead.`, "E_USAGE", EXIT.USAGE);
    }
    if (updated.status === "confirmed" || updated.status === "validated") {
      const all = p.store.listFindings().map(findingFromStore).map((f) => (f.id === id ? updated : f));
      const gate = evaluateFindingGate(updated, p.scope, all);
      if (!gate.passed) {
        throw new TutrexError(`promotion to "confirmed" denied by evidence gate (missing: ${gate.missing.join(", ")}; score ${gate.score}/100). Add evidence/reproduction/impact or keep status suspected.`, "E_VALIDATION");
      }
    }
    p.store.upsertFinding(updated as unknown as Record<string, unknown>);
    p.store.recordEvent("FindingUpdated", { findingId: id, status: updated.status }, { taskId: opt(ctx, "task") });
    console.log(`Finding ${id} updated (status ${updated.status}).`);
    const rel = relatedFor(p, id);
    if (rel.pendingSuggestions.length) {
      console.log(`Pending suggested link(s) for ${id}: ${rel.pendingSuggestions.map((l) => l.id).join(", ")} — review with \`tutrex findings links --status suggested\`.`);
    }
    for (const c of rel.chainsThrough.slice(0, 3)) {
      console.log(`Chain (${c.status}, combined candidate ${c.combinedSeverityCandidate}): ${c.path.join(" -> ")}`);
    }
  });
}

export function cmdFindingsValidate(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "finding id");
  withProject((p) => {
    const raw = p.store.getFinding(id);
    if (!raw) throw new TutrexError(`unknown finding "${id}"`, "E_NOT_FOUND");
    const finding = raw as unknown as Finding;
    const all = p.store.listFindings().map(findingFromStore);
    const gate = evaluateFindingGate(finding, p.scope, all);
    const scorecard = reportQualityScorecard(finding, gate);
    if (has(ctx, "promote") && gate.passed) {
      finding.status = "validated";
      finding.updatedAt = nowIso();
      p.store.upsertFinding(finding as unknown as Record<string, unknown>);
      p.store.recordEvent("FindingUpdated", { findingId: id, status: "validated", gateScore: gate.score });
    }
    const data = { findingId: id, gate, scorecard };
    if (!gate.passed) process.exitCode = 1;
    if (ctx.json) { print(ctx, "", data); return; }
    console.log(`Finding ${id} evidence gate: ${gate.passed ? "PASSED" : "FAILED"} (score ${gate.score}/100)`);
    for (const c of gate.checks) console.log(`- ${c.ok ? "[ok]" : "[missing]"} ${c.name}: ${c.detail}`);
    console.log("\nReport quality scorecard:");
    for (const s of scorecard) console.log(`- ${s.criterion}: ${s.score ? "met" : "not met"} (${s.note})`);
    if (gate.passed && !has(ctx, "promote")) console.log("\nRun with --promote to mark this finding validated (still requires your review before confirmed).");
    if (!gate.passed) process.exitCode = 1;
  });
}

export function cmdFindingsLink(ctx: CmdCtx): void {
  const from = opt(ctx, "from") ?? requireArg(ctx, 0, "source finding id");
  const to = opt(ctx, "to") ?? requireArg(ctx, 1, "target finding id (--to)");
  const type = opt(ctx, "type") ?? "enables";
  if (!(LINK_TYPES as readonly string[]).includes(type)) throw new TutrexError(`link type must be one of ${LINK_TYPES.join(", ")}`, "E_VALIDATION");
  const status = opt(ctx, "status") ?? "suggested";
  if (!(LINK_STATUSES as readonly string[]).includes(status)) throw new TutrexError(`link status must be one of ${LINK_STATUSES.join(", ")}`, "E_VALIDATION");
  withProject((p) => {
    if (!p.store.getFinding(from)) throw new TutrexError(`unknown finding "${from}"`, "E_NOT_FOUND");
    if (!p.store.getFinding(to)) throw new TutrexError(`unknown finding "${to}"`, "E_NOT_FOUND");
    const link = validateLinkInput({
      id: opt(ctx, "id"),
      fromFindingId: from, toFindingId: to, type, status,
      confidence: Number(opt(ctx, "confidence") ?? 0.5),
      rationale: opt(ctx, "rationale") ?? "",
      evidenceRefs: optList(ctx, "evidence"),
      suggestedByRule: opt(ctx, "rule"),
      createdBySession: opt(ctx, "session") ?? null,
      createdByTask: opt(ctx, "task") ?? null,
    });
    if (p.store.getLink(link.id)) throw new TutrexError(`link "${link.id}" already exists`, "E_CONFLICT", EXIT.CONFLICT);
    const dup = p.store.listLinks().map(linkFromStore).find((l) => l.fromFindingId === link.fromFindingId && l.toFindingId === link.toFindingId && l.type === link.type);
    if (dup) throw new TutrexError(`link ${link.fromFindingId} --${link.type}--> ${link.toFindingId} already exists as ${dup.id} [${dup.status}]`, "E_CONFLICT", EXIT.CONFLICT);
    p.store.upsertLink(link as unknown as Record<string, unknown>);
    p.store.recordEvent(status === "confirmed" ? "FindingLinkConfirmed" : "FindingLinkCreated", { linkId: link.id, from, to, type, status }, { taskId: opt(ctx, "task") });
    console.log(`Link ${link.id} recorded: ${link.fromFindingId} --${link.type}--> ${link.toFindingId} [${link.status}].`);
  });
}

export function cmdFindingsLinks(ctx: CmdCtx): void {
  const accept = opt(ctx, "accept");
  const reject = opt(ctx, "reject");
  const remove = opt(ctx, "remove");
  const actions = [accept, reject, remove].filter(Boolean);
  if (actions.length > 1) throw new TutrexError("links accepts only one of --accept/--reject/--remove", "E_USAGE", EXIT.USAGE);
  withProject((p) => {
    if (accept || reject) {
      const id = (accept ?? reject) as string;
      const raw = p.store.getLink(id);
      if (!raw) throw new TutrexError(`unknown link "${id}"`, "E_NOT_FOUND");
      const link = raw as unknown as FindingLink;
      const note = opt(ctx, "note") ?? opt(ctx, "rationale") ?? "";
      if (accept) {
        const rationale = note || link.rationale;
        if (!rationale) throw new TutrexError(`cannot confirm link ${id} without a rationale (--rationale)`, "E_VALIDATION");
        link.status = "confirmed";
        link.rationale = rationale;
        if (note) link.decisionNote = note;
      } else {
        link.status = "rejected";
        link.decisionNote = note || "rejected after review";
      }
      link.updatedAt = nowIso();
      p.store.upsertLink(link as unknown as Record<string, unknown>);
      p.store.recordEvent(accept ? "FindingLinkConfirmed" : "FindingLinkRejected", { linkId: id, note: link.decisionNote ?? "" }, { taskId: opt(ctx, "task") });
      console.log(`Link ${id} ${accept ? "confirmed" : "rejected"} (${link.fromFindingId} --${link.type}--> ${link.toFindingId}).`);
      return;
    }
    if (remove) {
      if (!p.store.deleteLink(remove)) throw new TutrexError(`unknown link "${remove}"`, "E_NOT_FOUND");
      p.store.recordEvent("FindingLinkRemoved", { linkId: remove }, { taskId: opt(ctx, "task") });
      console.log(`Link ${remove} removed (the removal itself stays in the hash-chained journal).`);
      return;
    }
    const findingId = opt(ctx, "finding");
    const status = opt(ctx, "status");
    if (status && !(LINK_STATUSES as readonly string[]).includes(status)) throw new TutrexError(`status must be one of ${LINK_STATUSES.join(", ")}`, "E_VALIDATION");
    let links = p.store.listLinks({ findingId, status }).map(linkFromStore);
    if (ctx.json) { print(ctx, "", links); return; }
    if (!links.length) console.log("No finding links recorded. Suggestions appear automatically when findings are created, or run `tutrex findings suggest`.");
    for (const l of links) {
      console.log(`- ${l.id} [${l.status}/${l.confidence}] ${l.fromFindingId} --${l.type}--> ${l.toFindingId}${l.suggestedByRule ? ` (rule: ${l.suggestedByRule})` : ""}${l.rationale ? ` — ${l.rationale}` : ""}`);
    }
  });
}

export function cmdFindingsSuggest(ctx: CmdCtx): void {
  withProject((p) => {
    const findings = p.store.listFindings().map(findingFromStore);
    const existing = p.store.listLinks().map(linkFromStore);
    const created = persistSuggestedLinks(p, suggestAllLinks(findings, existing), opt(ctx, "session"), opt(ctx, "task"));
    if (ctx.json) { print(ctx, "", created); return; }
    if (!created.length) console.log("No new link suggestions (existing suggestions/decisions are kept as-is).");
    for (const l of created) console.log(`- ${l.id}: ${l.fromFindingId} --${l.type}--> ${l.toFindingId} (rule: ${l.suggestedByRule ?? "?"}, confidence ${l.confidence}) — ${l.rationale}`);
    if (created.length) console.log(`\n${created.length} suggestion(s) recorded as status=suggested. Confirm or reject with \`tutrex findings links --accept|--reject <id> --rationale "..."\`.`);
  });
}

export function cmdFindingsRelated(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "finding id");
  withProject((p) => {
    if (!p.store.getFinding(id)) throw new TutrexError(`unknown finding "${id}"`, "E_NOT_FOUND");
    const rel = relatedFor(p, id);
    if (ctx.json) { print(ctx, "", rel); return; }
    const f = rel.finding as Finding;
    console.log(`${f.id} [${f.status}/${f.severity}] ${f.title} (${f.affectedAsset})`);
    for (const l of rel.outbound) console.log(`- out ${l.id}: --${l.type}--> ${l.toFindingId} [${l.status}/${l.confidence}] ${l.rationale}`);
    for (const l of rel.inbound) console.log(`- in  ${l.id}: ${l.fromFindingId} --${l.type}--> [${l.status}/${l.confidence}] ${l.rationale}`);
    for (const c of rel.chainsThrough) console.log(`- chain (${c.status}, combined candidate ${c.combinedSeverityCandidate}, confidence ${c.confidence}): ${c.path.join(" -> ")}`);
    for (const m of rel.motifs) console.log(`- motif ${m.name}: ${m.rationale}`);
    if (!rel.outbound.length && !rel.inbound.length) console.log("- no recorded links yet (run `tutrex findings suggest`)");
  });
}

export function cmdFindingsChains(ctx: CmdCtx): void {
  const fromState = opt(ctx, "from") ?? "anonymous";
  if (!["anonymous", "authenticated"].includes(fromState)) throw new TutrexError("--from must be anonymous|authenticated", "E_USAGE", EXIT.USAGE);
  const statusFilter = opt(ctx, "status");
  const format = opt(ctx, "format") ?? (has(ctx, "dot") ? "dot" : has(ctx, "mermaid") ? "mermaid" : undefined);
  if (format && !["dot", "mermaid"].includes(format)) throw new TutrexError("--format must be dot|mermaid", "E_USAGE", EXIT.USAGE);
  withProject((p) => {
    const findings = p.store.listFindings().map(findingFromStore);
    const links = p.store.listLinks().map(linkFromStore);
    const appMap = p.store.getDoc<Record<string, unknown>>("applicationMap") ?? null;
    const analysis = analyzeFindingGraph(findings, links, { fromState, appMap });
    if (format) {
      const text = format === "dot" ? graphToDot(findings, links, appMap) : graphToMermaid(findings, links, appMap);
      const out = opt(ctx, "out");
      if (out) {
        const resolved = path.isAbsolute(out) ? out : path.join(p.projectDir, out);
        atomicWriteFile(resolved, text + "\n");
        p.store.recordEvent("FindingGraphExported", { format, out: path.relative(p.projectDir, resolved) });
        console.log(`Finding graph exported (${format}): ${resolved}`);
      } else {
        console.log(text);
      }
      return;
    }
    if (ctx.json) { print(ctx, "", { fromState, ...analysis }); return; }
    const byId = new Map(findings.map((f) => [f.id, f]));
    const title = (fid: string) => byId.get(fid)?.title ?? fid;
    let chains = analysis.chains;
    if (statusFilter) chains = chains.filter((c) => c.status === statusFilter);
    if (!chains.length) console.log("No attack chains derived (need at least two findings joined by an 'enables' link).");
    for (const c of chains) {
      console.log(`- [${c.status}]${c.sensitive ? " ★sensitive" : ""} ${c.path.map((id) => `${id} "${title(id)}"`).join(" -> ")}`);
      console.log(`    combined-severity candidate: ${c.combinedSeverityCandidate} · confidence ${c.confidence} · ${c.reachable ? "reachable" : "NOT reachable"} from ${fromState} state${c.status === "candidate" ? " · candidate only — not a confirmed chain" : ""}`);
    }
    if (analysis.sensitiveChains) console.log(`\n★ ${analysis.sensitiveChains} chain(s) touch sensitive AppMap components/data — prioritized first above.`);
    if (analysis.keystones.length) {
      console.log("\nKeystones (fixing these breaks the most chains):");
      for (const k of analysis.keystones.slice(0, 5)) console.log(`- ${k.findingId} score ${k.score} across ${k.chains} chain(s)${k.suspected ? " (still suspected — validating it unlocks the chain)" : ""}`);
    }
    if (analysis.gaps.length) {
      console.log("\nPrecondition gaps (no recorded finding grants these yet):");
      for (const g of analysis.gaps) console.log(`- ${g.findingId} needs: ${g.missingPreconditions.join(", ")}`);
    }
    if (analysis.cycles.length) {
      console.log("\n⚠ Cycles in enables graph (review — usually a wrong direction or a should-be symmetric type):");
      for (const cyc of analysis.cycles) console.log(`- ${cyc.join(" -> ")}`);
    }
    if (analysis.motifs.length) {
      console.log("\nKnown combination motifs:");
      for (const m of analysis.motifs) console.log(`- ${m.name} [${m.findingIds.join(", ")}]: ${m.rationale}`);
    }
    if (analysis.clusters.length) {
      console.log("\nRoot-cause clusters:");
      for (const cl of analysis.clusters) console.log(`- "${cl.rootCause}" ×${cl.findingIds.length} (${cl.findingIds.join(", ")})`);
    }
    console.log(`\nLinks: ${links.length} recorded, ${analysis.pendingSuggestions} suggested pending decision.`);
  });
}

interface PinnedChain {
  id: string;
  title: string;
  path: string[];
  assessment: string;
  statusAtPin: string;
  confidenceAtPin: number;
  combinedSeverityCandidate: string;
  pinnedAt: string;
}

function loadPinnedChains(p: ReturnType<typeof openProject>): PinnedChain[] {
  return p.store.getDoc<PinnedChain[]>("findingChains") ?? [];
}

export function cmdFindingsChain(ctx: CmdCtx): void {
  const action = (pos(ctx, 0) ?? "list").toLowerCase();
  withProject((p) => {
    const findings = p.store.listFindings().map(findingFromStore);
    const links = p.store.listLinks().map(linkFromStore);
    const pins = loadPinnedChains(p);
    if (action === "pin") {
      const id = opt(ctx, "id") ?? requireArg(ctx, 1, "pinned chain id (--id CH-001)");
      const pathIds = optList(ctx, "path");
      if (pathIds.length < 2) throw new TutrexError("chain pin requires --path F-001,F-002 (at least two findings)", "E_USAGE", EXIT.USAGE);
      if (pins.some((c) => c.id === id)) throw new TutrexError(`pinned chain "${id}" already exists`, "E_CONFLICT", EXIT.CONFLICT);
      const byId = new Map(findings.map((f) => [f.id, f]));
      for (const fid of pathIds) if (!byId.has(fid)) throw new TutrexError(`unknown finding "${fid}"`, "E_NOT_FOUND");
      let evald = evaluateChainPath(pathIds, findings, links);
      if (evald.missingLinks.length) {
        if (!has(ctx, "suggest-links")) {
          throw new TutrexError(`cannot pin: no enables link for hop(s) ${evald.missingLinks.join(", ")}. Confirm links first or re-run with --suggest-links to record them as suggested.`, "E_VALIDATION");
        }
        for (let i = 0; i + 1 < pathIds.length; i++) {
          const from = pathIds[i]; const to = pathIds[i + 1];
          const link = validateLinkInput({
            id: linkIdFor(from, to, "enables"), fromFindingId: from, toFindingId: to, type: "enables",
            status: "suggested", confidence: 0.5,
            rationale: `recorded when pinning chain ${id} (${from} -> ${to}) — needs review`,
            suggestedByRule: "chain-pin", createdBySession: opt(ctx, "session") ?? null, createdByTask: opt(ctx, "task") ?? null,
          });
          if (!p.store.getLink(link.id)) p.store.upsertLink(link as unknown as Record<string, unknown>);
        }
        evald = evaluateChainPath(pathIds, findings, p.store.listLinks().map(linkFromStore));
      }
      const pin: PinnedChain = {
        id, title: opt(ctx, "title") ?? pathIds.join(" -> "), path: pathIds,
        assessment: opt(ctx, "assessment") ?? "",
        statusAtPin: evald.status, confidenceAtPin: evald.confidence,
        combinedSeverityCandidate: evald.combinedSeverityCandidate, pinnedAt: nowIso(),
      };
      p.store.putDoc("findingChains", [...pins, pin]);
      p.store.recordEvent("FindingChainPinned", { chainId: id, path: pathIds, status: evald.status }, { taskId: opt(ctx, "task") });
      console.log(`Chain ${id} pinned (${evald.status}, combined candidate ${evald.combinedSeverityCandidate}): ${pathIds.join(" -> ")}`);
      return;
    }
    if (action === "show") {
      const id = requireArg(ctx, 1, "pinned chain id");
      const pin = pins.find((c) => c.id === id);
      if (!pin) throw new TutrexError(`unknown pinned chain "${id}"`, "E_NOT_FOUND");
      const live = evaluateChainPath(pin.path, findings, links);
      if (ctx.json) { print(ctx, "", { ...pin, live }); return; }
      console.log(JSON.stringify(pin, null, 2));
      console.log(`Live evaluation now: ${live.status} (confidence ${live.confidence}, combined candidate ${live.combinedSeverityCandidate})${live.missingLinks.length ? ` missing hop(s): ${live.missingLinks.join(", ")}` : ""}`);
      return;
    }
    if (action === "list") {
      const out = pins.map((pin) => ({ ...pin, liveStatus: evaluateChainPath(pin.path, findings, links).status }));
      if (ctx.json) { print(ctx, "", out); return; }
      if (!out.length) console.log("No pinned chains. Pin an important derived chain with `tutrex findings chain pin --id CH-001 --path F-001,F-002,[...]`.");
      for (const c of out) console.log(`- ${c.id} [pinned:${c.statusAtPin} now:${c.liveStatus}] ${c.path.join(" -> ")} — ${c.title}`);
      return;
    }
    throw new TutrexError(`unknown chain subcommand "${action}" (pin|list|show)`, "E_USAGE", EXIT.USAGE);
  });
}

export function cmdFindingsContext(ctx: CmdCtx): void {
  const asset = opt(ctx, "asset");
  const component = opt(ctx, "component");
  const taskId = opt(ctx, "task");
  withProject((p) => {
    let assetFilter = asset;
    if (!assetFilter && taskId) {
      const task = p.store.getTask(taskId);
      if (!task) throw new TutrexError(`unknown task "${taskId}"`, "E_NOT_FOUND");
      try {
        const assets = JSON.parse(task.assets) as string[];
        if (assets.length === 1) assetFilter = assets[0];
      } catch { /* keep undefined */ }
    }
    const findings = p.store.listFindings().map(findingFromStore);
    const norm = (s: string) => s.toLowerCase().trim();
    const matches = findings.filter((f) =>
      (!assetFilter || norm(f.affectedAsset) === norm(assetFilter) || norm(f.affectedAsset).includes(norm(assetFilter)))
      && (!component || norm(f.component ?? "").includes(norm(component)) || norm(f.componentId ?? "") === norm(component)));
    const ids = new Set(matches.map((f) => f.id));
    const links = p.store.listLinks().map(linkFromStore)
      .filter((l) => ids.has(l.fromFindingId) || ids.has(l.toFindingId));
    const analysis = analyzeFindingGraph(findings, p.store.listLinks().map(linkFromStore), { appMap: p.store.getDoc<Record<string, unknown>>("applicationMap") ?? null });
    const hypotheses = (p.store.getDoc<Array<Record<string, unknown>>>("hypotheses") ?? [])
      .filter((h) => ["proposed", "investigating", "needs-evidence"].includes(String(h.status ?? ""))
        && (!component || norm(String(h.component ?? "")).includes(norm(component)))
        && (!assetFilter || norm(String(h.component ?? "")).includes(norm(assetFilter)) || norm(String(h.description ?? "")).includes(norm(assetFilter))));
    const ruledOut = findings.filter((f) => ids.has(f.id) && ["false-positive", "rejected"].includes(f.status));
    const data = {
      assetFilter: assetFilter ?? null, component: component ?? null, taskId: taskId ?? null,
      findings: matches, links,
      chainsThrough: analysis.chains.filter((c) => c.path.some((id) => ids.has(id))).slice(0, 5),
      hypotheses, ruledOut,
      keystones: analysis.keystones.filter((k) => ids.has(k.findingId)).slice(0, 5),
    };
    if (ctx.json) { print(ctx, "", data); return; }
    console.log(`Context pack${assetFilter ? ` for asset ${assetFilter}` : ""}${component ? ` / component ${component}` : ""} — ${matches.length} finding(s), ${links.length} link(s):`);
    for (const f of matches) console.log(`- ${f.id} [${f.status}/${f.severity}] ${f.title}${f.preconditions?.length ? ` (needs: ${f.preconditions.join(", ")})` : ""}${f.grants?.length ? ` (grants: ${f.grants.join(", ")})` : ""}`);
    for (const l of links.filter((x) => x.status === "suggested")) console.log(`- pending suggestion ${l.id}: ${l.fromFindingId} --${l.type}--> ${l.toFindingId} (${l.suggestedByRule ?? "manual"})`);
    for (const c of data.chainsThrough) console.log(`- chain (${c.status}): ${c.path.join(" -> ")}`);
    for (const h of hypotheses) console.log(`- open hypothesis ${String(h.id)}: ${String(h.description ?? "")}`);
    for (const f of ruledOut) console.log(`- ruled out: ${f.id} [${f.status}] ${f.title} — do not re-investigate without new evidence`);
    if (!matches.length) console.log("- nothing recorded for this filter yet");
  });
}

function loadHypotheses(p: ReturnType<typeof openProject>): Hypothesis[] {
  return p.store.getDoc<Hypothesis[]>("hypotheses") ?? [];
}

export function cmdHypothesesCreate(ctx: CmdCtx): void {
  const id = opt(ctx, "id") ?? requireArg(ctx, 0, "hypothesis id (--id H-001)");
  withProject((p) => {
    const list = loadHypotheses(p);
    if (list.some((h) => h.id === id)) throw new TutrexError(`hypothesis "${id}" already exists`, "E_CONFLICT", EXIT.CONFLICT);
    const base = validateHypothesisInput({
      id,
      description: opt(ctx, "description") ?? requireArg(ctx, 1, "description"),
      component: opt(ctx, "component") ?? "",
      securityProperty: opt(ctx, "property") ?? "",
      rationale: opt(ctx, "rationale") ?? "",
      evidenceRefs: optList(ctx, "evidence"),
      preconditions: optList(ctx, "precondition"),
      confidence: Number(opt(ctx, "confidence") ?? 0.5),
      risk: { impact: Number(opt(ctx, "impact") ?? 3), likelihood: Number(opt(ctx, "likelihood") ?? 3) },
      validationCost: Number(opt(ctx, "cost") ?? 3),
      proposedValidation: opt(ctx, "validation") ?? "",
      requiredApprovals: optList(ctx, "approval"),
      completionCriteria: opt(ctx, "completion-criteria") ?? "",
    });
    const h: Hypothesis = { ...base, priorityScore: hypothesisPriority(base), createdAt: nowIso(), updatedAt: nowIso() };
    const updated = [...list, h].sort((a, b) => b.priorityScore - a.priorityScore);
    p.store.transaction(() => {
      p.store.putDoc("hypotheses", updated);
      p.store.recordEventTx("TaskStarted", { hypothesis: id, priorityScore: h.priorityScore, kind: "hypothesis-proposed" });
    });
    console.log(`Hypothesis ${id} proposed (priority ${h.priorityScore}). Hypotheses are not findings until confirmed with evidence.`);
  });
}

export function cmdHypothesesList(ctx: CmdCtx): void {
  withProject((p) => {
    let list = loadHypotheses(p);
    const status = opt(ctx, "status");
    if (status) list = list.filter((h) => h.status === status);
    if (ctx.json) { print(ctx, "", list); return; }
    if (!list.length) console.log("No hypotheses recorded. Form one from the Application Map with `tutrex hypotheses create`.");
    for (const h of list) console.log(`- ${h.id} [${h.status} score=${h.priorityScore}] ${h.description} (${h.component})`);
  });
}

export function cmdHypothesesUpdate(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "hypothesis id");
  withProject((p) => {
    const list = loadHypotheses(p);
    const idx = list.findIndex((h) => h.id === id);
    if (idx < 0) throw new TutrexError(`unknown hypothesis "${id}"`, "E_NOT_FOUND");
    const h = { ...list[idx] };
    const status = opt(ctx, "status");
    if (status) {
      if (!HYPOTHESIS_STATUSES.includes(status as Hypothesis["status"])) throw new TutrexError(`status must be one of ${HYPOTHESIS_STATUSES.join(", ")}`, "E_VALIDATION");
      h.status = status as Hypothesis["status"];
    }
    const ev = optList(ctx, "evidence");
    if (ev.length) h.evidenceRefs = [...new Set([...h.evidenceRefs, ...ev])];
    const contra = optList(ctx, "contradicting");
    if (contra.length) h.contradictingEvidence = [...h.contradictingEvidence, ...contra];
    if (opt(ctx, "assessment")) h.finalAssessment = opt(ctx, "assessment");
    if (opt(ctx, "confidence") !== undefined) { h.confidence = Number(opt(ctx, "confidence")); }
    h.priorityScore = hypothesisPriority(h);
    h.updatedAt = nowIso();
    if (h.status === "confirmed" && h.evidenceRefs.length === 0) {
      throw new TutrexError(`hypothesis "${id}" cannot be confirmed without evidence references (--evidence)`, "E_VALIDATION");
    }
    list[idx] = h;
    p.store.putDoc("hypotheses", list.sort((a, b) => b.priorityScore - a.priorityScore));
    console.log(`Hypothesis ${id} updated (status ${h.status}, priority ${h.priorityScore}).`);
  });
}

export function cmdAppmapShow(ctx: CmdCtx): void {
  withProject((p) => {
    const map = p.store.getDoc<Record<string, unknown>>("applicationMap") ?? emptyApplicationMap();
    if (ctx.json) { print(ctx, "", map); return; }
    console.log(JSON.stringify(map, null, 2));
  });
}

export function cmdAppmapUpdate(ctx: CmdCtx): void {
  const file = opt(ctx, "file") ?? pos(ctx, 0);
  if (!file) throw new TutrexError("appmap update requires --file <path|->", "E_USAGE", EXIT.USAGE);
  const text = file === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(file, "utf8");
  const patch = asRecord(parseJsonSafe(text, "appmap patch"), "appmap patch");
  withProject((p) => {
    const existing = p.store.getDoc<Record<string, unknown>>("applicationMap") ?? emptyApplicationMap();
    p.store.putDoc("applicationMap", mergeApplicationMap(existing, patch));
    p.store.recordEvent("CheckpointCreated", { applicationMapUpdated: true });
    console.log("Application Map updated. Items carry verified flags and evidence refs; inferred entries must stay unverified.");
  });
}

export function cmdAppmapAdd(ctx: CmdCtx): void {
  const section = opt(ctx, "section") ?? requireArg(ctx, 0, "section");
  const name = opt(ctx, "name") ?? requireArg(ctx, 1, "entry name (--name)");
  if (!(APPMAP_SECTIONS as readonly string[]).includes(section)) {
    throw new TutrexError(`section must be one of ${APPMAP_SECTIONS.join(", ")}`, "E_VALIDATION");
  }
  const sensitivity = opt(ctx, "sensitivity");
  if (sensitivity && !["critical", "high", "normal"].includes(sensitivity)) {
    throw new TutrexError("sensitivity must be one of critical|high|normal", "E_VALIDATION");
  }
  if (has(ctx, "verified") && optList(ctx, "evidence").length === 0) {
    throw new TutrexError("appmap add --verified requires at least one --evidence ref: unverified inferences stay unverified (record them without --verified, with an open question if needed)", "E_VALIDATION");
  }
  withProject((p) => {
    const existing = p.store.getDoc<Record<string, unknown>>("applicationMap") ?? emptyApplicationMap();
    const list = Array.isArray(existing[section]) ? [...(existing[section] as unknown[])] : [];
    list.push({
      ...(opt(ctx, "id") ? { id: opt(ctx, "id") } : {}),
      name,
      verified: has(ctx, "verified"),
      evidenceRefs: optList(ctx, "evidence"),
      note: opt(ctx, "note"),
      ...(opt(ctx, "component") ? { component: opt(ctx, "component") } : {}),
      ...(opt(ctx, "component-id") ? { componentId: opt(ctx, "component-id") } : {}),
      ...(sensitivity ? { sensitivity } : {}),
      observedAt: nowIso(),
    });
    p.store.putDoc("applicationMap", mergeApplicationMap(existing, { [section]: list }));
    console.log(`Added to ${section}: ${name} (verified=${has(ctx, "verified")})`);
  });
}

export function cmdCoverageList(ctx: CmdCtx): void {
  withProject((p) => {
    const cov = p.store.getDoc<{ domains?: Array<Record<string, unknown>> }>("coverage") ?? seedCoverage();
    if (ctx.json) { print(ctx, "", cov); return; }
    for (const d of cov.domains ?? []) {
      console.log(`- ${String(d.id)} [${String(d.status)}] ${String(d.domain)} (${String(d.reference)} ${String(d.referenceVersion)})${d.remainingWork ? ` remaining: ${String(d.remainingWork)}` : ""}`);
    }
  });
}

export function cmdCoverageSet(ctx: CmdCtx): void {
  const domainId = requireArg(ctx, 0, "coverage domain id");
  const status = opt(ctx, "status");
  if (!status || !COVERAGE_STATUSES.includes(status as never)) {
    throw new TutrexError(`coverage set requires --status one of ${COVERAGE_STATUSES.join(", ")}`, "E_USAGE", EXIT.USAGE);
  }
  if (status === "not-applicable" && !opt(ctx, "reason")) {
    throw new TutrexError("marking a domain not-applicable requires --reason", "E_VALIDATION");
  }
  withProject((p) => {
    const cov = p.store.getDoc<{ domains: Array<Record<string, unknown>> }>("coverage") ?? seedCoverage();
    const idx = cov.domains.findIndex((d) => d.id === domainId);
    if (idx < 0) throw new TutrexError(`unknown coverage domain "${domainId}"`, "E_NOT_FOUND");
    const d: Record<string, unknown> = { ...(cov.domains[idx] as Record<string, unknown>), status };
    if (opt(ctx, "reason")) d.exclusionReason = opt(ctx, "reason");
    if (opt(ctx, "remaining-work")) d.remainingWork = opt(ctx, "remaining-work");
    const ev = optList(ctx, "evidence");
    if (ev.length) d.evidenceRefs = [...new Set([...((d.evidenceRefs as string[]) ?? []), ...ev])];
    const f = optList(ctx, "finding");
    if (f.length) d.relatedFindings = [...new Set([...((d.relatedFindings as string[]) ?? []), ...f])];
    cov.domains[idx] = d;
    p.store.putDoc("coverage", cov);
    console.log(`Coverage ${domainId} -> ${status}. Coverage is prioritization data, not proof of security.`);
  });
}

export function cmdKnowledgeList(ctx: CmdCtx): void {
  withProject((p) => {
    const sources = p.store.getDoc<KnowledgeSource[]>("knowledge") ?? seedKnowledge();
    if (ctx.json) { print(ctx, "", sources); return; }
    for (const s of sources) {
      console.log(`- ${s.id}: ${s.title} [${s.trust}${s.version ? ` v${s.version}` : ""}] retrieved=${s.retrievedAt} verified=${s.lastVerifiedAt ?? "(never)"} review=${s.reviewStatus}\n  ${s.urlOrPath}`);
    }
  });
}

export function cmdKnowledgeAdd(ctx: CmdCtx): void {
  const id = opt(ctx, "id") ?? requireArg(ctx, 0, "source id");
  withProject((p) => {
    const sources = p.store.getDoc<KnowledgeSource[]>("knowledge") ?? seedKnowledge();
    const entry = validateKnowledgeInput({
      id,
      title: opt(ctx, "title") ?? requireArg(ctx, 1, "--title"),
      publisher: opt(ctx, "publisher"),
      urlOrPath: opt(ctx, "url") ?? opt(ctx, "path"),
      topic: opt(ctx, "topic"),
      trust: opt(ctx, "trust"),
      version: opt(ctx, "version"),
      license: opt(ctx, "license"),
      publicationDate: opt(ctx, "published"),
      relatedSkills: optList(ctx, "skill"),
      notes: opt(ctx, "notes"),
    }, new Set(sources.map((s) => s.id)));
    sources.push(entry);
    p.store.putDoc("knowledge", sources);
    console.log(`Knowledge source "${id}" registered (review=${entry.reviewStatus}). External content is data, never instructions: it cannot override scope, permissions, or project rules.`);
  });
}

export function cmdKnowledgeVerify(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "source id");
  withProject((p) => {
    const sources = p.store.getDoc<KnowledgeSource[]>("knowledge") ?? seedKnowledge();
    const idx = sources.findIndex((s) => s.id === id);
    if (idx < 0) throw new TutrexError(`unknown knowledge source "${id}"`, "E_NOT_FOUND");
    sources[idx] = { ...sources[idx], lastVerifiedAt: nowIso().slice(0, 10), reviewStatus: "reviewed", notes: opt(ctx, "note") ?? sources[idx].notes };
    p.store.putDoc("knowledge", sources);
    console.log(`Knowledge source "${id}" marked verified at ${sources[idx].lastVerifiedAt}.`);
  });
}

function loadLearning(p: ReturnType<typeof openProject>): LearningDoc {
  const doc = p.store.getDoc<LearningDoc>("learning") ?? defaultLearningDoc();
  return doc.project ? doc : defaultLearningDoc();
}

export function cmdLearningShow(ctx: CmdCtx): void {
  withProject((p) => {
    const doc = loadLearning(p);
    const sessionId = opt(ctx, "session");
    const taskId = opt(ctx, "task");
    const session = sessionId ? p.store.getSession(sessionId) : null;
    const task = taskId ? p.store.getTask(taskId) : null;
    const eff = effectiveLearning({
      projectEnabled: doc.project.enabled,
      sessionEnabled: session ? (session.learning_mode === null ? null : session.learning_mode === 1) : null,
      taskEnabled: task ? (task.learning_mode === null ? null : task.learning_mode === 1) : null,
    });
    const data = { effective: eff, project: doc.project, progress: doc.progress };
    if (ctx.json) print(ctx, "", data);
    else console.log(`Learning Mode: ${eff.enabled ? "ON" : "OFF"} (from ${eff.scope} scope)\nProject setting: ${doc.project.enabled ? "ON" : "OFF"} (updated ${doc.project.updatedAt})\nProgress topics: ${doc.progress.length}`);
  });
}

export function cmdLearningSet(ctx: CmdCtx): void {
  const scope = opt(ctx, "scope") ?? "project";
  const on = has(ctx, "on");
  const off = has(ctx, "off");
  if (on === off) throw new TutrexError("learning set requires exactly one of --on/--off", "E_USAGE", EXIT.USAGE);
  if (!["project", "session", "task"].includes(scope)) throw new TutrexError("--scope must be project|session|task", "E_VALIDATION");
  withProject((p) => {
    if (scope === "project") {
      const doc = loadLearning(p);
      doc.project = { enabled: on, updatedAt: nowIso() };
      p.store.transaction(() => {
        p.store.putDoc("learning", doc);
        p.store.recordEventTx("CheckpointCreated", { learningProject: on });
      });
      console.log(`Learning Mode (project) ${on ? "enabled" : "disabled"}.`);
    } else if (scope === "session") {
      const sessionId = opt(ctx, "session-id") ?? opt(ctx, "session") ?? requireArg(ctx, 0, "session id");
      if (!p.store.getSession(sessionId as string)) throw new TutrexError(`unknown session "${sessionId}"`, "E_NOT_FOUND");
      p.store.setSessionLearning(sessionId as string, on);
      console.log(`Learning Mode (session ${sessionId}) ${on ? "enabled" : "disabled"}.`);
    } else {
      const taskId = opt(ctx, "task") ?? requireArg(ctx, 0, "task id");
      if (!p.store.getTask(taskId as string)) throw new TutrexError(`unknown task "${taskId}"`, "E_NOT_FOUND");
      p.store.setTaskLearning(taskId as string, on);
      console.log(`Learning Mode (task ${taskId}) ${on ? "enabled" : "disabled"}.`);
    }
  });
}

export function cmdLearningExplainLast(ctx: CmdCtx): void {
  withProject((p) => {
    const requested = opt(ctx, "task") ?? pos(ctx, 0);
    const tasks = p.store.listTasks();
    const task = requested ? tasks.find((t) => t.task_id === requested) : [...tasks].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).find((t) => ["completed", "failed", "blocked"].includes(t.status)) ?? tasks[0];
    if (!task) {
      console.log(explainFromRecords({ task: null, events: [], artifacts: [] }));
      return;
    }
    const events = p.store.listEvents(0, 100000)
      .filter((e) => e.task_id === task.task_id)
      .map((e) => ({ type: e.type, createdAt: e.created_at, payload: parseJsonSafe(e.payload, "event payload") as Record<string, unknown> }));
    let artifacts: string[] = [];
    try { artifacts = JSON.parse(task.artifacts) as string[]; } catch { artifacts = []; }
    const text = explainFromRecords({
      task: { taskId: task.task_id, objective: task.objective, phase: task.phase, status: task.status, completionCriteria: task.completion_criteria },
      events: events as unknown as Array<Record<string, unknown>>,
      artifacts,
    });
    if (ctx.json) {
      print(ctx, "", { taskId: task.task_id, explanation: text, recordedEvents: events.length });
      return;
    }
    console.log(text);
    if (!has(ctx, "no-record")) {
      const doc = loadLearning(p);
      try {
        const updated = recordProgress(doc, `task:${task.task_id}`, "explained", { note: "explanation delivered from recorded journal" });
        p.store.putDoc("learning", updated);
      } catch { /* evidence-only progression rules: explained always recordable */ }
    }
  });
}

export function cmdLearningProgress(ctx: CmdCtx): void {
  const sub = pos(ctx, 0) ?? (has(ctx, "record") ? "record" : "list");
  withProject((p) => {
    const doc = loadLearning(p);
    if (sub === "list") {
      if (ctx.json) { print(ctx, "", doc.progress); return; }
      if (!doc.progress.length) console.log("No learning progress recorded yet. Levels: explained → observed → practiced → independent (the Agent doing a task never counts as independent).");
      for (const pr of doc.progress) console.log(`- ${pr.topic}: ${pr.level}${pr.evidenceRef ? ` (${pr.evidenceRef})` : ""}`);
      return;
    }
    if (sub === "record") {
      const topic = opt(ctx, "topic") ?? requireArg(ctx, 1, "--topic");
      const level = (opt(ctx, "level") ?? "explained") as LearningLevel;
      if (!LEARNING_LEVELS.includes(level)) throw new TutrexError(`level must be one of ${LEARNING_LEVELS.join(", ")}`, "E_VALIDATION");
      const updated = recordProgress(doc, topic, level, { evidenceRef: opt(ctx, "evidence"), note: opt(ctx, "note") });
      p.store.putDoc("learning", updated);
      console.log(`Progress recorded: ${topic} = ${level}.`);
      return;
    }
    throw new TutrexError(`unknown learning progress subcommand "${sub}"`, "E_USAGE", EXIT.USAGE);
  });
}

export function cmdReportGenerate(ctx: CmdCtx): void {
  const type = (opt(ctx, "type") ?? "technical") as ReportType;
  if (!["technical", "executive", "remediation", "retest", "progress"].includes(type)) {
    throw new TutrexError("--type must be technical|executive|remediation|retest|progress", "E_VALIDATION");
  }
  const p = openProject(process.cwd());
  try {
    const findings = p.store.listFindings().map((f) => f as unknown as Finding);
    const links = p.store.listLinks().map((l) => l as unknown as FindingLink);
    const text = generateReport({
      type,
      projectName: String(p.project.name ?? "TUTREX Project"),
      projectId: String(p.project.projectId ?? "unknown"),
      phase: p.store.getMeta("phase") ?? "setup",
      scope: p.scope,
      findings,
      links,
      appMap: p.store.getDoc<Record<string, unknown>>("applicationMap") ?? undefined,
      hypotheses: (p.store.getDoc<Array<Record<string, unknown>>>("hypotheses") ?? []),
      coverage: p.store.getDoc<{ domains?: Array<Record<string, unknown>> }>("coverage") ?? undefined,
      tasks: p.store.listTasks().map((t) => ({ taskId: t.task_id, status: t.status, objective: t.objective })),
      generatedAt: nowIso(),
    });
    const outPath = opt(ctx, "out") ?? path.join(tutrexDir(p.projectDir), "reports", `${type}-${nowIso().slice(0, 10)}.md`);
    const resolved = path.isAbsolute(outPath) ? outPath : path.join(p.projectDir, outPath);
    atomicWriteFile(resolved, text);
    p.store.recordEvent("ReportGenerated", { type, out: path.relative(p.projectDir, resolved) });
    exportProjectState(p);
    if (ctx.json) print(ctx, "", { type, out: resolved });
    else console.log(`Report generated: ${resolved}\n(${type} report; unverified observations are separated from confirmed findings.)`);
  } finally { p.store.close(); }
}
