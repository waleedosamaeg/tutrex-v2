import type { StudyLang, StudyLevel, StudyModel, StudyNarrative, StudyQuizItem } from "./study.js";
import { PHASE_ORDER } from "./study.js";
import { redactSecrets } from "./redact.js";

/**
 * Self-contained HTML renderer for Study Journeys.
 *
 * Security rules are baked in: every recorded string is secret-redacted and
 * HTML-escaped (target/journal content is untrusted data, never markup), no
 * external resources are referenced (works offline, leaks nothing to a CDN),
 * and all counts/charts come from the deterministic model — never from the
 * Agent narrative.
 */

export interface StudyRenderOptions {
  lang: StudyLang;
  level: StudyLevel;
  narrative?: StudyNarrative;
  /** Final merged quiz items (Agent items first, deterministic fillers after). */
  quiz: StudyQuizItem[];
  sanitizeForSharing?: boolean;
}

type Dict = Record<string, string>;

const EN: Dict = {
  title: "Study Journey",
  subtitle: "Your full engagement, explained — recorded facts, concepts, examples, and self-tests.",
  sensitive: "Sensitive file: it describes a real target. Store and share it like a pentest report.",
  sanitized: "Sharing-sanitized: target identifiers were replaced for publication.",
  generated: "Generated",
  sourceSeq: "recorded state up to event",
  phase: "Phase",
  scopeStatus: "Authorization",
  level: "Level",
  summary: "Journey at a glance",
  tasks: "tasks",
  completed: "completed",
  events: "journal events",
  decisions: "decisions",
  findings: "findings",
  confirmed: "confirmed",
  unverified: "unverified",
  hypothesesCt: "hypotheses",
  rejectedCt: "rejected",
  coverageCt: "coverage domains",
  reviewedCt: "reviewed",
  narrative: "Explained by the Agent",
  concepts: "Concepts & techniques in this journey",
  lessons: "Lessons & turning points",
  labPlan: "Your lab practice plan",
  lbl_recorded: "Recorded in this engagement",
  lbl_background: "General background",
  lbl_example: "Illustrative example (not an event)",
  lbl_recommendation: "Recommendation",
  exampleTitle: "Example (illustrative)",
  timeline: "The journey, step by step",
  taskList: "Tasks in order",
  eventLog: "Journal event log",
  decisionLog: "Key decisions & rationale",
  noTasks: "No tasks recorded for this engagement yet.",
  noEvents: "No journal events recorded.",
  noDecisions: "No decisions recorded — future studies will be stronger if rationale is captured with `tutrex decisions append` during the work.",
  visuals: "Visual summary",
  coverageChart: "Coverage by status",
  hypothesesChart: "Hypotheses by status",
  severityChart: "Findings by severity (all recorded findings)",
  phaseChart: "Phases touched (task counts)",
  chains: "Attack chains derived from the finding graph",
  chainConfirmed: "confirmed chain",
  chainCandidate: "candidate chain (not confirmed)",
  keystones: "Keystone fix(es) — breaking these breaks the most chains",
  findingsLessons: "Finding lessons",
  cleanTitle: "No confirmed vulnerabilities — and that is a result, not a failure",
  cleanBody: "A clean hunt still teaches: what was covered, which hypotheses were tested and rejected, and what remains untested. Unverified observations below are NOT vulnerabilities.",
  gatePassed: "Evidence gate passed",
  gateFailed: "Evidence gate NOT passed",
  quality: "Report quality",
  asset: "Affected asset",
  evidence: "Evidence refs",
  reproduction: "Reproduction",
  impact: "Impact",
  rootCause: "Root cause",
  remediation: "Remediation",
  noneRecorded: "(none recorded)",
  notRecorded: "(not recorded)",
  hypothesesSec: "Hypotheses — including the rejected ones",
  confidence: "confidence",
  finalAssessment: "Final assessment",
  coverageGaps: "Coverage gaps & remaining work",
  noGaps: "No open coverage gaps recorded.",
  remaining: "Remaining work",
  learningSec: "Your learning progress & record quality",
  recordQuality: "Record quality",
  recordQualityNote: "This study is only as strong as the journal behind it. Recording criteria, artifacts, and decisions during the work makes the next study sharper.",
  quizTitle: "Test yourself",
  quizIntro: "Answer from memory first, then reveal. Mark honestly — wrong answers become your next lab topics. Progress is kept only in this browser (localStorage).",
  showAnswer: "Reveal answer",
  answer: "Answer",
  know: "I knew it",
  miss: "I missed it",
  scoreLine: "Known",
  scoreMiss: "Missed",
  provenance: "Provenance",
  provenanceBody: "Rendered deterministically by TUTREX from recorded state. Agent narrative sections are labelled; illustrative examples are never recorded events. Suspected findings stay suspected until they pass the evidence gate.",
  appmapSec: "Application Map — what the app actually is",
  unknowns: "Unresolved questions & assumptions (teach the unknowns)",
  referencesSec: "References & glossary",
  knowledgeRefs: "Knowledge sources (recorded provenance)",
  glossaryTerms: "Glossary terms met on this journey",
  queueSec: "Priority learning queue — your next wins",
  queueNote: "Computed from real gaps: evidence-gate misses, open coverage, open hypotheses, explained-only topics, and record gaps.",
  misconceptions: "Misconceptions this journey exposes",
  compareSec: "Growth since the previous study",
  exportMissed: "Copy my missed questions for the Agent",
  copied: "Copied — paste it to your Agent next session",
  verifiedOn: "verified",
  eventsTruncated: "earlier events omitted for readability",
};

const AR: Dict = {
  title: "رحلة الدراسة",
  subtitle: "كل الـ engagement بتاعك مشروح: حقائق مسجلة + مفاهيم + أمثلة + اختبارات لنفسك.",
  sensitive: "ملف حساس: بيوصف تارجت حقيقي. احفظه وشاركه بنفس حذر تقارير الـ pentest.",
  sanitized: "نسخة مُنقّحة للمشاركة: تم استبدال معرّفات التارجت عشان النشر الآمن.",
  generated: "اتولد في",
  sourceSeq: "الحالة المسجلة لحد الحدث رقم",
  phase: "المرحلة",
  scopeStatus: "حالة التفويض",
  level: "المستوى",
  summary: "الرحلة في سطرين",
  tasks: "مهمة",
  completed: "اكتملت",
  events: "حدث في الـ journal",
  decisions: "قرار مسجل",
  findings: "finding",
  confirmed: "مؤكد",
  unverified: "لسه unverified",
  hypothesesCt: "فرضية",
  rejectedCt: "اترفضت",
  coverageCt: "coverage domain",
  reviewedCt: "اتراجعت",
  narrative: "شرح الـ Agent",
  concepts: "المفاهيم والتقنيات في الرحلة دي",
  lessons: "الدروس ونقاط التحول",
  labPlan: "خطة تدريبك العملية في الـ lab",
  lbl_recorded: "حصل فعلاً في الـ engagement ده",
  lbl_background: "معلومة عامة",
  lbl_example: "مثال توضيحي (مش حدث مسجل)",
  lbl_recommendation: "توصية",
  exampleTitle: "مثال توضيحي",
  timeline: "الرحلة خطوة بخطوة",
  taskList: "المهمات بالترتيب",
  eventLog: "سجل أحداث الـ journal",
  decisionLog: "قرارات مهمة وسببها",
  noTasks: "مفيش مهمات مسجلة في الـ engagement ده لسه.",
  noEvents: "مفيش أحداث journal مسجلة.",
  noDecisions: "مفيش قرارات مسجلة — الدراسات الجاية هتبقى أقوى لو سجلنا السبب بـ `tutrex decisions append` أثناء الشغل.",
  visuals: "ملخص بصري",
  coverageChart: "الـ coverage حسب الحالة",
  hypothesesChart: "الـ hypotheses حسب الحالة",
  severityChart: "الـ findings حسب الخطورة (كل المسجل)",
  phaseChart: "المراحل اللي اتلمست (عدد المهمات)",
  chains: "سلاسل الهجوم المستنتجة من finding graph",
  chainConfirmed: "chain مؤكدة",
  chainCandidate: "chain مرشحة (مش مؤكدة)",
  keystones: "أهم إصلاح (keystone) — إصلاحه يقطع أكبر عدد من السلاسل",
  findingsLessons: "دروس الـ findings",
  cleanTitle: "مفيش ثغرات مؤكدة — ودي نتيجة مش فشل",
  cleanBody: "الـ clean hunt بيعلم برضه: إيه اللي اتغطى، فرضيات اتجربت واترفضت، وإيه اللي لسه ما اتجربش. الملاحظات الـ unverified تحت مش ثغرات.",
  gatePassed: "عدّى evidence gate",
  gateFailed: "لم يعدِّ evidence gate",
  quality: "جودة التقرير",
  asset: "الأصل المتأثر",
  evidence: "مراجع الأدلة",
  reproduction: "خطوات إعادة الإنتاج",
  impact: "التأثير",
  rootCause: "السبب الجذري",
  remediation: "الإصلاح",
  noneRecorded: "(لا يوجد مسجل)",
  notRecorded: "(غير مسجل)",
  hypothesesSec: "الـ hypotheses — بما فيها المرفوضة",
  confidence: "الثقة",
  finalAssessment: "التقييم النهائي",
  coverageGaps: "فجوات الـ coverage والشغل الباقي",
  noGaps: "مفيش فجوات coverage مفتوحة مسجلة.",
  remaining: "الشغل الباقي",
  learningSec: "تقدمك التعليمي وجودة التسجيل",
  recordQuality: "جودة التسجيل",
  recordQualityNote: "الملف ده قوي بقدر قوة الـ journal اللي وراه. تسجيل المعايير والـ artifacts والقرارات أثناء الشغل بيخلي الدراسة الجاية أعمق.",
  quizTitle: "اختبر نفسك",
  quizIntro: "جاوب من ذاكرتك الأول، بعدين اكشف الإجابة. علّم بصدق — الإجابات الغلط هي مواضيع الـ lab الجاية ليك. تقدمك بيتحفظ في المتصفح ده بس (localStorage).",
  showAnswer: "اكشف الإجابة",
  answer: "الإجابة",
  know: "كنت عارفها",
  miss: "غلطتها",
  scoreLine: "عارفها",
  scoreMiss: "غلطتها",
  provenance: "المصدر والموثوقية",
  provenanceBody: "اتولد deterministically بواسطة TUTREX من الحالة المسجلة. أقسام شرح الـ Agent موسومة بوضوح؛ والأمثلة التوضيحية عمرها ما كانت أحداث مسجلة. الـ findings الـ suspected تفضل suspected لحد ما تعدي evidence gate.",
  appmapSec: "خريطة التطبيق — التطبيق ده إيه فعلاً",
  unknowns: "أسئلة لسه مفتوحة وافتراضات (اتعلم المجهول)",
  referencesSec: "المراجع والمصطلحات",
  knowledgeRefs: "مصادر معرفة مسجلة بالمصدر",
  glossaryTerms: "مصطلحات الـ glossary اللي قابلتها في الرحلة",
  queueSec: "قائمة أولويات التعلم — مكاسبك الجاية",
  queueNote: "محسوبة من فجوات حقيقية: نقص evidence gate، coverage مفتوح، فرضيات مفتوحة، مواضيع عند explained بس، وفجوات تسجيل.",
  misconceptions: "مفاهيم غلط الرحلة دي بتكشفها",
  compareSec: "نموك من الدراسة اللي فاتت",
  exportMissed: "انسخ الأسئلة اللي غلطتها للـ Agent",
  copied: "اتنسخ — الصقه للـ Agent في الجلسة الجاية",
  verifiedOn: "اتحقق منه",
  eventsTruncated: "أحداث أقدم اتشالت للقراءة (السجل الكامل محفوظ في المشروع)",
};

const STATUS_COLORS: Record<string, string> = {
  reviewed: "#2e7d32",
  "partially-reviewed": "#7cb342",
  "in-progress": "#f9a825",
  planned: "#fb8c00",
  "not-reviewed": "#c62828",
  "unable-to-assess": "#6a1b9a",
  "not-applicable": "#90a4ae",
};

export function renderStudyHtml(model: StudyModel, opts: StudyRenderOptions): string {
  const ar = opts.lang !== "en";
  const t = ar ? AR : EN;
  const dir = ar ? "rtl" : "ltr";
  const htmlLang = ar ? "ar" : "en";
  const c = model.counts;
  const sanitize = opts.sanitizeForSharing === true;
  const terms = sanitize ? [...model.sensitiveTerms].sort((a, b) => b.length - a.length) : [];

  const clean = (v: unknown): string => {
    let out = redactSecrets(String(v ?? ""));
    for (const term of terms) {
      if (term.length >= 4) out = out.split(term).join("example.test");
    }
    return out;
  };
  const esc = (v: unknown): string => clean(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

  const sevRank = (s: string) => ["info", "low", "medium", "high", "critical"].indexOf(s);
  const chip = (cls: string, text: unknown) => `<span class="chip ${cls}">${esc(text)}</span>`;

  // --- SVG helpers (deterministic layout, no external assets) ---
  const barSvg = (items: Array<{ label: string; value: number; color: string }>): string => {
    const visible = items.filter((i) => i.value > 0);
    if (!visible.length) return `<p class="muted">${esc(t.noneRecorded)}</p>`;
    const max = Math.max(...visible.map((i) => i.value), 1);
    const rowH = 26;
    const h = visible.length * rowH + 8;
    const rows = visible.map((it, idx) => {
      const y = idx * rowH + 4;
      const w = Math.round((it.value / max) * 300);
      return `<text x="0" y="${y + 15}" class="svg-label">${esc(it.label)}</text>`
        + `<rect x="170" y="${y}" width="${w}" height="16" rx="4" fill="${it.color}"></rect>`
        + `<text x="${178 + w}" y="${y + 13}" class="svg-val">${it.value}</text>`;
    }).join("");
    return `<svg viewBox="0 0 560 ${h}" class="chart" role="img" aria-label="${esc(t.visuals)}">${rows}</svg>`;
  };

  const coverageStack = (): string => {
    const byStatus = new Map<string, number>();
    for (const d of model.coverage) byStatus.set(d.status, (byStatus.get(d.status) ?? 0) + 1);
    const total = model.coverage.length;
    if (!total) return `<p class="muted">${esc(t.noneRecorded)}</p>`;
    const W = 560;
    let x = 0;
    const segs: string[] = [];
    const legend: string[] = [];
    for (const [status, n] of byStatus) {
      const w = Math.max(2, Math.round((n / total) * W));
      segs.push(`<rect x="${x}" y="0" width="${w}" height="26" fill="${STATUS_COLORS[status] ?? "#78909c"}"><title>${esc(status)}: ${n}</title></rect>`);
      legend.push(`${chip("", `${status}: ${n}`)}`);
      x += w;
    }
    return `<svg viewBox="0 0 ${W} 26" class="chart" role="img" aria-label="${esc(t.coverageChart)}">${segs.join("")}</svg><div class="legend">${legend.join(" ")}</div>`;
  };

  const phaseSvg = (): string => {
    const byPhase = new Map<string, number>();
    for (const task of model.tasks) {
      const p = task.phase ?? "unspecified";
      byPhase.set(p, (byPhase.get(p) ?? 0) + 1);
    }
    const known = PHASE_ORDER.filter((p) => byPhase.has(p));
    const extra = [...byPhase.keys()].filter((p) => !(PHASE_ORDER as readonly string[]).includes(p));
    const phases = [...known, ...extra];
    if (!phases.length) return `<p class="muted">${esc(t.noneRecorded)}</p>`;
    const W = 720;
    const nodes = phases.map((p, i) => {
      const x = phases.length > 1 ? 30 + i * ((W - 60) / (phases.length - 1)) : W / 2;
      const y = 34;
      return `<circle cx="${x}" cy="${y}" r="17" fill="#455a64"></circle>`
        + `<text x="${x}" y="${y + 5}" text-anchor="middle" class="svg-count">${byPhase.get(p)}</text>`
        + `<text x="${x}" y="${y + 40}" text-anchor="middle" class="svg-label">${esc(p)}</text>`;
    }).join("");
    const line = phases.length > 1
      ? `<line x1="30" y1="34" x2="${W - 30}" y2="34" stroke="#b0bec5" stroke-width="3"></line>`
      : "";
    return `<svg viewBox="0 0 ${W} 84" class="chart" role="img" aria-label="${esc(t.phaseChart)}">${line}${nodes}</svg>`;
  };

  // --- Sections ---
  const narrative = opts.narrative;
  const narrativeSection = narrative && (narrative.intro || narrative.concepts.length || narrative.lessons.length || narrative.misconceptions.length)
    ? `<section><h2>${esc(t.narrative)}</h2>`
      + (narrative.intro ? `<p class="intro">${esc(narrative.intro)}</p>` : "")
      + narrative.concepts.map((cc) => `<article class="card concept">${chip("lbl", t[`lbl_${cc.label}`] ?? cc.label)}<h3>${esc(cc.title)}</h3><p>${esc(cc.body)}</p>`
        + (cc.example ? `<blockquote><strong>${esc(t.exampleTitle)}:</strong> ${esc(cc.example)}</blockquote>` : "")
        + `</article>`).join("")
      + (narrative.lessons.length ? `<h3>${esc(t.lessons)}</h3><ul>${narrative.lessons.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "")
      + (narrative.misconceptions.length ? `<h3>${esc(t.misconceptions)}</h3><ul>${narrative.misconceptions.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "")
      + `</section>`
    : "";

  const sevItems = ["critical", "high", "medium", "low", "info"].map((s) => ({
    label: s,
    value: model.findings.filter((f) => f.finding.severity === s).length,
    color: s === "critical" ? "#b71c1c" : s === "high" ? "#e65100" : s === "medium" ? "#f9a825" : s === "low" ? "#558b2f" : "#78909c",
  }));
  const hypItems = ["confirmed", "rejected", "investigating", "needs-evidence", "inconclusive", "proposed"].map((s) => ({
    label: s,
    value: model.hypotheses.filter((h) => h.status === s).length,
    color: s === "confirmed" ? "#2e7d32" : s === "rejected" ? "#c62828" : "#455a64",
  }));

  const chainFlow = model.graph.chains.length
    ? `<section><h2>${esc(t.chains)}</h2>${model.graph.chains.slice(0, 8).map((ch) => {
        const titles = new Map(model.findings.map((f) => [f.finding.id, f.finding.title]));
        return `<div class="chain" dir="ltr">${ch.path.map((id) => `<span class="pill">${esc(id)} — ${esc(titles.get(id) ?? "")}</span>`).join(`<span class="arrow">${ch.status === "confirmed" ? "➜" : "⇢"}</span>`)}</div>`
          + `<p class="muted">${esc(ch.status === "confirmed" ? t.chainConfirmed : t.chainCandidate)} · ${esc(ch.combinedSeverityCandidate)} · confidence ${esc(ch.confidence)}${ch.sensitive ? " · ★" : ""}</p>`;
      }).join("")}`
      + (model.graph.keystones.length ? `<p><strong>${esc(t.keystones)}:</strong> ${model.graph.keystones.slice(0, 3).map((k) => `${esc(k.findingId)} (${esc(k.chains)})`).join("، ")}</p>` : "")
      + `</section>`
    : "";

  const findingCard = (fl: StudyModel["findings"][number]): string => {
    const f = fl.finding;
    const rows: string[] = [
      `<div>${chip("sev", f.severity)} ${chip(fl.gatePassed ? "ok" : "warn", fl.gatePassed ? `${t.gatePassed} (${fl.gateScore}/100)` : `${t.gateFailed} (${fl.gateScore}/100)`)} ${chip("", `${t.quality}: ${fl.qualityMet}/${fl.qualityTotal}`)} ${chip("", f.status)}</div>`,
      `<p><strong>${esc(t.asset)}:</strong> <span dir="ltr">${esc(f.affectedAsset)}</span>${f.component ? ` (${esc(f.component)})` : ""}${f.endpoint ? ` · <span dir="ltr">${esc(f.endpoint)}</span>` : ""}</p>`,
    ];
    if (f.cwe || f.owasp) rows.push(`<p class="muted">${f.cwe ? `CWE: ${esc(f.cwe)}` : ""} ${f.owasp ? `OWASP: ${esc(f.owasp)}` : ""}</p>`);
    if (f.description) rows.push(`<p>${esc(f.description)}</p>`);
    if (f.impact) rows.push(`<p><strong>${esc(t.impact)}:</strong> ${esc(f.impact)}</p>`);
    if (f.rootCause) rows.push(`<p><strong>${esc(t.rootCause)}:</strong> ${esc(f.rootCause)}</p>`);
    rows.push(`<p><strong>${esc(t.evidence)}:</strong> ${f.evidenceRefs.length ? f.evidenceRefs.map((e) => `<code dir="ltr">${esc(e)}</code>`).join(" ") : esc(t.noneRecorded)}</p>`);
    if (f.reproductionSteps.length) rows.push(`<p><strong>${esc(t.reproduction)}:</strong> ${esc(f.reproductionSteps.join(" → "))}</p>`);
    if (f.remediation) rows.push(`<p><strong>${esc(t.remediation)}:</strong> ${esc(f.remediation)}</p>`);
    if (fl.gateMissing.length) rows.push(`<p class="muted"><strong>gate:</strong> ${esc(fl.gateMissing.join(", "))}</p>`);
    return `<article class="card"><h3><span dir="ltr">${esc(f.id)}</span> — ${esc(f.title)}</h3>${rows.join("")}</article>`;
  };

  const sortedFindings = [...model.findings].sort((a, b) =>
    Number(["confirmed", "validated"].includes(b.finding.status)) - Number(["confirmed", "validated"].includes(a.finding.status))
    || sevRank(b.finding.severity) - sevRank(a.finding.severity)
    || a.finding.id.localeCompare(b.finding.id));

  const cleanSection = model.cleanHunt
    ? `<section class="clean"><h2>${esc(t.cleanTitle)}</h2><p>${esc(t.cleanBody)}</p>`
      + `<p>${esc(c.findingsUnverified)} ${esc(t.unverified)} · ${esc(c.hypothesesRejected)} ${esc(t.rejectedCt)} · ${esc(c.coverageReviewed)}/${esc(c.coverageTotal)} ${esc(t.reviewedCt)}</p></section>`
    : "";

  const findingsSection = sortedFindings.length
    ? `<section><h2>${esc(t.findingsLessons)}</h2>${sortedFindings.map(findingCard).join("")}</section>`
    : "";

  const hypothesisSection = model.hypotheses.length
    ? `<section><h2>${esc(t.hypothesesSec)}</h2>${model.hypotheses.map((h) => `<article class="card"><h3><span dir="ltr">${esc(h.id)}</span> ${chip("", h.status)} ${chip("", `${t.confidence}: ${esc(h.confidence)}`)}</h3><p>${esc(h.description)}</p>${h.finalAssessment ? `<p><strong>${esc(t.finalAssessment)}:</strong> ${esc(h.finalAssessment)}</p>` : ""}</article>`).join("")}</section>`
    : "";

  const openCoverage = [...model.coverage]
    .filter((d) => ["not-reviewed", "planned", "in-progress", "unable-to-assess"].includes(d.status))
    .sort((a, b) => b.priority - a.priority || a.domain.localeCompare(b.domain));
  const coverageSection = `<section><h2>${esc(t.coverageGaps)}</h2>`
    + (openCoverage.length
      ? openCoverage.map((d) => `<article class="card"><h3>${esc(d.domain)} ${chip("warn", d.status)} ${chip("", `P${d.priority}`)}</h3><p class="muted"><span dir="ltr">${esc(d.id)}</span></p>${d.remainingWork ? `<p><strong>${esc(t.remaining)}:</strong> ${esc(d.remainingWork)}</p>` : ""}</article>`).join("")
      : `<p>${esc(t.noGaps)}</p>`)
    + (narrative?.labPlan.length ? `<h3>${esc(t.labPlan)}</h3><ol>${narrative.labPlan.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : "")
    + `</section>`;

  const appMapSection = (model.appMapSections.length || model.unresolvedQuestions.length || model.assumptions.length)
    ? `<section><h2>${esc(t.appmapSec)}</h2>`
      + model.appMapSections.map((s) => `<article class="card"><h3><span dir="ltr">${esc(s.section)}</span> ${chip("", s.entries.length)}</h3><p>${s.entries.map((e) => `${chip(e.sensitive ? "warn" : "", `${e.sensitive ? "★ " : ""}${e.label}`)}`).join(" ")}</p></article>`).join("")
      + ((model.unresolvedQuestions.length || model.assumptions.length)
        ? `<h3>${esc(t.unknowns)}</h3>`
          + (model.unresolvedQuestions.length ? `<p><strong>?</strong></p><ul>${model.unresolvedQuestions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>` : "")
          + (model.assumptions.length ? `<ul>${model.assumptions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>` : "")
        : "")
      + `</section>`
    : "";

  const referencesSection = (model.knowledge.length || model.glossary.length)
    ? `<section><h2>${esc(t.referencesSec)}</h2>`
      + (model.knowledge.length ? `<h3>${esc(t.knowledgeRefs)}</h3><ul>${model.knowledge.slice(0, 20).map((k) => `<li><strong>${esc(k.title)}</strong> — ${esc(k.publisher)}${k.trust ? ` ${chip("", k.trust)}` : ""}${k.lastVerifiedAt ? ` <span class="muted">${esc(t.verifiedOn)}: <span dir="ltr">${esc(k.lastVerifiedAt)}</span></span>` : ""}</li>`).join("")}</ul>` : "")
      + (model.glossary.length ? `<h3>${esc(t.glossaryTerms)}</h3><p>${model.glossary.slice(0, 30).map((g) => chip("", `${g.term}${g.arabic ? ` = ${g.arabic}` : ""}`)).join(" ")}</p>` : "")
      + `</section>`
    : "";

  const queueSection = model.learningQueue.length
    ? `<section><h2>${esc(t.queueSec)}</h2><p>${esc(t.queueNote)}</p><ol>`
      + model.learningQueue.map((q) => `<li><article class="card">${chip(q.priority >= 8 ? "warn" : "ok", q.kind)} ${chip("", `P${q.priority}`)} <strong><span dir="ltr">${esc(q.ref)}</span></strong><p>${esc(q.reason)}</p><p class="muted">${esc(q.labSuggestion)}</p></article></li>`).join("")
      + `</ol></section>`
    : "";

  const compareSection = model.compare
    ? (() => {
        const prev = model.compare;
        const row = (label: string, now: number | undefined, before: number | undefined) => {
          if (now === undefined || before === undefined) return "";
          const d = now - before;
          const cls = d > 0 ? "delta-up" : d < 0 ? "delta-down" : "";
          const sign = d > 0 ? `+${d}` : `${d}`;
          return `<tr><td>${esc(label)}</td><td dir="ltr">${before}</td><td dir="ltr">${now}</td><td dir="ltr" class="${cls}">${sign}</td></tr>`;
        };
        const rows = [
          row(t.tasks, model.counts.tasksCompleted, prev.counts.tasksCompleted),
          row(t.findings, model.counts.findingsConfirmed, prev.counts.findingsConfirmed),
          row(t.coverageCt, model.counts.coverageReviewed, prev.counts.coverageReviewed),
          row(t.recordQuality, model.recordQuality.score, prev.recordQualityScore),
          row(t.events, model.counts.events, prev.counts.events),
        ].join("");
        return rows
          ? `<section><h2>${esc(t.compareSec)}</h2><p class="muted"><span dir="ltr">${esc(prev.generatedAt.slice(0, 10))}</span> · #${prev.sourceSeq}</p><table><tbody>${rows}</tbody></table></section>`
          : "";
      })()
    : "";

  const taskItems = model.tasks.length
    ? model.tasks.map((task) => `<article class="card task">${chip("", task.phase ?? "—")} ${chip(task.status === "completed" ? "ok" : "warn", task.status)}<h3><span dir="ltr">${esc(task.id)}</span> — ${esc(task.objective)}</h3>`
      + (task.completionCriteria ? `<p class="muted">${esc(task.completionCriteria)}</p>` : "")
      + (task.artifacts.length ? `<p>${task.artifacts.map((a) => `<code dir="ltr">${esc(a)}</code>`).join(" ")}</p>` : "")
      + `<p class="muted"><span dir="ltr">${esc(task.createdAt.slice(0, 10))}</span></p></article>`).join("")
    : `<p>${esc(t.noTasks)}</p>`;

  const shownEvents = model.events.slice(-200);
  const eventItems = shownEvents.length
    ? `<details><summary>${esc(t.eventLog)} (${model.events.length}${model.events.length > shownEvents.length ? ` — ${esc(t.eventsTruncated)}` : ""})</summary><ol>`
      + shownEvents.map((e) => `<li><span dir="ltr">#${e.seq}</span> <code dir="ltr">${esc(e.type)}</code> <span class="muted" dir="ltr">${esc(e.at.slice(0, 19).replace("T", " "))}</span>${e.taskId ? ` · <span dir="ltr">${esc(e.taskId)}</span>` : ""}${e.bits ? ` — ${esc(e.bits)}` : ""}</li>`).join("")
      + `</ol></details>`
    : `<p>${esc(t.noEvents)}</p>`;

  const decisionItems = model.decisions.length
    ? model.decisions.map((d) => `<article class="card"><h3>${esc(d.title)}</h3><p>${esc(d.rationale)}</p><p class="muted" dir="ltr">${esc(d.at.slice(0, 19).replace("T", " "))}</p></article>`).join("")
    : `<p>${esc(t.noDecisions)}</p>`;

  const quizSection = opts.quiz.length
    ? `<section id="quiz"><h2>${esc(t.quizTitle)}</h2><p>${esc(t.quizIntro)}</p>`
      + `<p><strong id="quiz-score"></strong></p><p><button type="button" id="export-missed">${esc(t.exportMissed)}</button></p>`
      + opts.quiz.map((q, i) => {
          const answerText = typeof q.answer === "number" && q.choices ? (q.choices[q.answer] ?? String(q.answer)) : String(q.answer);
          return `<article class="card quiz" data-i="${i}"><h3>Q${i + 1}${q.difficulty ? ` <small class="muted">(${esc(q.difficulty)})</small>` : ""}</h3><p>${esc(q.question)}</p>`
            + (q.choices?.length ? `<ol type="A">${q.choices.map((ch) => `<li>${esc(ch)}</li>`).join("")}</ol>` : "")
            + `<details><summary>${esc(t.showAnswer)}</summary><p><strong>${esc(t.answer)}:</strong> ${esc(answerText)}</p>${q.explanation ? `<p>${esc(q.explanation)}</p>` : ""}</details>`
            + `<div class="grade"><button type="button" data-grade="know">${esc(t.know)}</button> <button type="button" data-grade="miss">${esc(t.miss)}</button></div></article>`;
        }).join("")
      + `</section>`
    : "";

  const quizStrings = JSON.stringify({ known: t.scoreLine, missed: t.scoreMiss, exported: t.exportMissed, copied: t.copied }).replace(/<\/script/g, "<\\/script");
  const quizJs = `<script>(function(){var KEY='tutrex-study-${model.sourceSeq}';var S=${quizStrings};var state={};try{state=JSON.parse(localStorage.getItem(KEY)||'{}');}catch(e){state={};}
function render(){var k=0,m=0;document.querySelectorAll('.quiz').forEach(function(q){var g=state[q.getAttribute('data-i')];q.classList.toggle('is-know',g==='know');q.classList.toggle('is-miss',g==='miss');if(g==='know')k++;else if(g==='miss')m++;});var el=document.getElementById('quiz-score');if(el&& (k+m)>0){el.textContent=S.known+': '+k+' · '+S.missed+': '+m;}}
document.querySelectorAll('.quiz button[data-grade]').forEach(function(b){b.addEventListener('click',function(){var q=b.closest('.quiz');state[q.getAttribute('data-i')]=b.getAttribute('data-grade');try{localStorage.setItem(KEY,JSON.stringify(state));}catch(e){}render();});});
var expBtn=document.getElementById('export-missed');
if(expBtn){expBtn.addEventListener('click',function(){var missed=[];document.querySelectorAll('.quiz').forEach(function(q){if(state[q.getAttribute('data-i')]==='miss'){var p=q.querySelector('p');missed.push(p?p.textContent.trim():'');}});var payload=JSON.stringify({tool:'tutrex-study-quiz-results',sourceSeq:${model.sourceSeq},missed:missed},null,2);function done(){expBtn.textContent=S.copied;}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(payload).then(done,function(){window.prompt(S.exported,payload);});}else{window.prompt(S.exported,payload);}});}
render();})();</script>`;

  const titleText = narrative?.title ? clean(narrative.title) : `${t.title} — ${model.projectName}`;
  const introDefault = `${c.tasksCompleted}/${c.tasksTotal} ${t.tasks} ${t.completed} · ${c.findingsConfirmed} ${t.confirmed} ${t.findings} · ${c.coverageReviewed}/${c.coverageTotal} ${t.reviewedCt} ${t.coverageCt}`;
  const introText = narrative?.intro ?? introDefault;

  return `<!DOCTYPE html>
<html lang="${htmlLang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titleText)}</title>
<style>
:root{--accent:#37474f;--ok:#2e7d32;--warn:#c62828;--card:#ffffff;--bg:#f4f6f8;--ink:#14202a;--muted:#607080;--line:#d7dee5}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,"Segoe UI",Tahoma,Arial,sans-serif;line-height:1.75}
main{max-width:980px;margin:0 auto;padding:24px 18px 64px}
header.hero{background:linear-gradient(135deg,#263238,#455a64);color:#fff;border-radius:16px;padding:28px;margin-bottom:18px}
header.hero h1{margin:0 0 6px;font-size:1.7rem}header.hero p{margin:4px 0;opacity:.92}
.meta{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px 22px;margin:16px 0}
section.clean{border-color:#a5d6a7;background:#f1f8e9}
h2{margin-top:0;font-size:1.3rem;border-bottom:2px solid var(--line);padding-bottom:6px}
h3{font-size:1.05rem;margin-bottom:4px}
.card{border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:12px 0;background:#fbfcfd}
blockquote{background:#fff8e1;border-inline-start:4px solid #f9a825;margin:10px 0;padding:10px 14px;border-radius:8px}
.chip{display:inline-block;background:#eceff1;color:#37474f;border-radius:999px;padding:1px 10px;font-size:.8rem;margin-inline-end:4px}
.chip.ok{background:#e8f5e9;color:var(--ok)} .chip.warn{background:#ffebee;color:var(--warn)}
.muted{color:var(--muted);font-size:.9rem}
code{background:#eceff1;padding:1px 6px;border-radius:6px;font-size:.85em}
.chart{width:100%;height:auto;background:#fff}
.svg-label{font-size:13px;fill:#37474f}.svg-val{font-size:13px;fill:#263238;font-weight:600}.svg-count{font-size:14px;fill:#fff;font-weight:700}
.legend{margin-top:6px}
.chain{margin:10px 0}.pill{background:#e3f2fd;border:1px solid #90caf9;border-radius:999px;padding:3px 12px;display:inline-block;margin:2px}
.arrow{color:#455a64;margin:0 2px}
details{margin:10px 0}summary{cursor:pointer;font-weight:600}
.quiz.is-know{border-color:#a5d6a7;background:#f1f8e9}.quiz.is-miss{border-color:#ef9a9a;background:#fdf2f2}
.grade button{border:1px solid var(--line);background:#fff;border-radius:8px;padding:6px 14px;cursor:pointer;font:inherit}
.meter{height:14px;background:#eceff1;border-radius:999px;overflow:hidden}.meter>div{height:100%;background:var(--ok)}
.task{border-inline-start:4px solid #90caf9}
table{border-collapse:collapse;margin:10px 0}td,th{border:1px solid var(--line);padding:6px 12px;text-align:start}
.delta-up{color:var(--ok);font-weight:700}.delta-down{color:var(--warn);font-weight:700}
@media print{body{background:#fff}section,.card{break-inside:avoid}header.hero{background:#455a64;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head>
<body>
<main>
<header class="hero">
<h1>${esc(titleText)}</h1>
<p>${esc(introText)}</p>
<p><strong>${esc(t.subtitle)}</strong></p>
<div class="meta">
${chip("", `${t.phase}: ${model.phase}`)}${chip("", `${t.scopeStatus}: ${model.scopeStatus}`)}${chip("", `${t.level}: ${opts.level}`)}${chip("", `${t.sourceSeq}: ${model.sourceSeq}`)}${chip("", `${t.generated}: ${model.generatedAt.slice(0, 19).replace("T", " ")}`)}
</div>
<p class="muted" style="color:#ffd54f">⚠ ${esc(t.sensitive)}${sanitize ? ` ${esc(t.sanitized)}` : ""}</p>
</header>

<section><h2>${esc(t.summary)}</h2>
<p>${esc(c.tasksCompleted)}/${esc(c.tasksTotal)} ${esc(t.tasks)} ${esc(t.completed)} · ${esc(c.events)} ${esc(t.events)} · ${esc(c.decisions)} ${esc(t.decisions)} · ${esc(c.findingsConfirmed)} ${esc(t.confirmed)} / ${esc(c.findingsTotal)} ${esc(t.findings)} (${esc(c.findingsUnverified)} ${esc(t.unverified)}) · ${esc(c.hypothesesTotal)} ${esc(t.hypothesesCt)} (${esc(c.hypothesesRejected)} ${esc(t.rejectedCt)}) · ${esc(c.coverageReviewed)}/${esc(c.coverageTotal)} ${esc(t.reviewedCt)}</p>
</section>

${narrativeSection}

<section><h2>${esc(t.timeline)}</h2>
<h3>${esc(t.taskList)}</h3>${taskItems}
<h3>${esc(t.decisionLog)}</h3>${decisionItems}
${eventItems}
</section>

<section><h2>${esc(t.visuals)}</h2>
<h3>${esc(t.coverageChart)}</h3>${coverageStack()}
<h3>${esc(t.hypothesesChart)}</h3>${barSvg(hypItems)}
<h3>${esc(t.severityChart)}</h3>${barSvg(sevItems)}
<h3>${esc(t.phaseChart)}</h3>${phaseSvg()}
</section>

${chainFlow}
${cleanSection}
${findingsSection}
${hypothesisSection}
${coverageSection}
${appMapSection}
${referencesSection}

<section><h2>${esc(t.learningSec)}</h2>
<p><strong>${esc(t.recordQuality)}:</strong> ${esc(model.recordQuality.score)}/100</p>
<div class="meter"><div style="width:${Math.max(0, Math.min(100, model.recordQuality.score))}%"></div></div>
${model.recordQuality.gaps.length ? `<p class="muted">${model.recordQuality.gaps.map((g) => chip("warn", g)).join(" ")}</p>` : ""}
<p>${esc(t.recordQualityNote)}</p>
${model.learningProgress.length ? `<ul>${model.learningProgress.map((p) => `<li><span dir="ltr">${esc(p.topic)}</span> ${chip(p.level === "independent" ? "ok" : "", p.level)}</li>`).join("")}</ul>` : `<p class="muted">${esc(t.noneRecorded)}</p>`}
</section>

${queueSection}
${compareSection}
${quizSection}

<section><h2>${esc(t.provenance)}</h2><p>${esc(t.provenanceBody)}</p>
<p class="muted">${esc(t.sourceSeq)}: ${model.sourceSeq} · ${esc(t.generated)}: <span dir="ltr">${esc(model.generatedAt)}</span> · lang: <span dir="ltr">${esc(opts.lang)}</span> · level: <span dir="ltr">${esc(opts.level)}</span></p>
</section>

</main>
${opts.quiz.length ? quizJs : ""}
</body>
</html>
`;
}
