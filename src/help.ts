// Contextual help: deterministic classification of the bundled slash
// commands against real project state (phase, authorization, stopped,
// learning mode). This module is pure — no filesystem, no store access —
// so the catalogue and gating rules are unit-testable without a workspace.
// The CLI layer (src/commands/help.ts) gathers state, discovers custom
// commands on disk, and renders. `tutrex --help` stays the static CLI
// reference; `tutrex help` inside a workspace is this contextual view.

export const PHASE_ORDER = [
  "setup", "recon", "mapping", "assessment", "validation", "reporting", "retest",
] as const;

export interface SlashCommandSpec {
  name: string;
  description: string;
  category: string;
  /** Phases this command belongs to. Empty = not phase-bound. */
  phases: string[];
  /** Usable in every phase (orientation/coordination/utilities). */
  always?: boolean;
  /** Still usable while the project is stopped (read-only orientation). */
  whileStopped?: boolean;
  requiresAuthorization?: boolean;
  requiresLearning?: boolean;
  usage?: string;
}

// Single source of truth for the bundled command templates in
// templates/workspace/.opencode/commands/. test/help.test.mjs asserts this
// list matches the template files on disk exactly, so the catalogue cannot
// silently drift from what `tutrex init` ships.
export const BUNDLED_COMMANDS: SlashCommandSpec[] = [
  // Orientation — always available, including while stopped.
  { name: "help", description: "Explain where you are (phase, authorization, tasks) and which commands are available, blocked, or for later phases", category: "orientation", phases: [], always: true, whileStopped: true, usage: "/help [--all] [<command>|<phase>]" },
  { name: "status", description: "Show the verified current project state", category: "orientation", phases: [], always: true, whileStopped: true },
  { name: "resume", description: "Restore project context and identify unfinished work", category: "orientation", phases: [], always: true, whileStopped: true },
  { name: "next", description: "Recommend the most appropriate next action from real project state", category: "orientation", phases: [], always: true, whileStopped: true },
  // Coordination — always available.
  { name: "checkpoint", description: "Persist a durable checkpoint (snapshot, journals, DB backup)", category: "coordination", phases: [], always: true },
  { name: "sessions", description: "List coordinated sessions across OpenCode windows", category: "coordination", phases: [], always: true, whileStopped: true },
  { name: "session-status", description: "Show this session's registration, task, locks, and conflicts", category: "coordination", phases: [], always: true, whileStopped: true },
  { name: "project-tasks", description: "List project tasks by status", category: "coordination", phases: [], always: true, whileStopped: true },
  { name: "handoff", description: "Hand a task cleanly to another session", category: "coordination", phases: [], always: true },
  // Methodology + skills + output utilities — not phase-bound.
  { name: "review-methodology", description: "Review methodology fit and the recommended next action", category: "methodology", phases: [], always: true, whileStopped: true },
  { name: "find-skill", description: "Search the skill library for a capability", category: "skills", phases: [], always: true },
  { name: "create-skill", description: "Create a new skill", category: "skills", phases: [], always: true },
  { name: "review-skill", description: "Review a skill for quality", category: "skills", phases: [], always: true },
  { name: "test-skill", description: "Test a skill against its contract", category: "skills", phases: [], always: true },
  { name: "improve-skill", description: "Propose a diff-tested improvement to a skill (approve before it applies)", category: "skills", phases: [], always: true },
  { name: "output", description: "Configure output intelligence (language, detail, learning level, templates)", category: "output", phases: [], always: true },
  // Learning — toggles always available; the teaching commands need it ON.
  // /study is the exception: explicit requests are always allowed.
  { name: "learning-on", description: "Enable Learning Mode for this or the whole project", category: "learning", phases: [], always: true },
  { name: "learning-off", description: "Disable Learning Mode", category: "learning", phases: [], always: true },
  { name: "study", description: "Generate an educational study page/quiz from recorded project state (explicit requests always allowed)", category: "learning", phases: [] },
  { name: "explain-last", description: "Explain the last recorded operation from journal evidence", category: "learning", phases: [], requiresLearning: true },
  { name: "teach", description: "Teach the last operation step by step (alias of /explain-last guided mode)", category: "learning", phases: [], requiresLearning: true },
  { name: "teach-back", description: "Oral-exam teach-back session from recorded gaps and misconceptions", category: "learning", phases: ["assessment", "validation", "reporting"], requiresLearning: true },
  // Phase-bound operational commands.
  { name: "start-recon", description: "Start a structured, phased reconnaissance workflow (passive first)", category: "recon", phases: ["recon"], requiresAuthorization: true },
  { name: "context", description: "Load the bounded context pack for an asset, component, or task before testing it", category: "assessment", phases: ["recon", "mapping", "assessment", "validation", "reporting"] },
  { name: "chains", description: "Inspect derived finding chains, keystones, and sensitive paths", category: "assessment", phases: ["assessment", "validation", "reporting"] },
];

export const PHASE_CLI_HINTS: Record<string, string[]> = {
  setup: ["tutrex scope set-authorization --status granted --declaration <text>", "tutrex scope add authorized <target>", "tutrex scope validate"],
  recon: ["tutrex capabilities plan --profile recon-passive", "tutrex recon runs", "tutrex recon ingest --source <id> --file <path> --query <q>"],
  mapping: ["tutrex appmap show", "tutrex appmap add --section <s> --name <n>"],
  assessment: ["tutrex hypotheses list", "tutrex findings context --asset <a>", "tutrex findings chains"],
  validation: ["tutrex findings validate <id>", "tutrex findings links --status suggested"],
  reporting: ["tutrex report generate --type technical"],
  retest: ["tutrex findings show <id>", "tutrex findings update <id> --retest-status <s>"],
};

export interface CustomCommand {
  name: string;
  description?: string;
}

export interface HelpInput {
  phase: string;
  authorizationStatus: string;
  stopped: boolean;
  learningMode: boolean;
  openConflicts: number;
  tasksCompleted?: number;
  tasksOpen?: number;
  nextRecommended?: string;
  nextRationale?: string;
  missingPrerequisites?: string[];
  hardBlockers?: string[];
  customCommands?: CustomCommand[];
}

export type Availability = "available" | "blocked" | "later" | "earlier";

export interface ClassifiedCommand {
  command: string;
  name: string;
  description: string;
  category: string;
  phases: string[];
  scope: "always" | "phase" | "custom";
  availability: Availability;
  reason?: string;
  requiresAuthorization?: boolean;
  requiresLearning?: boolean;
  custom?: boolean;
  usage?: string;
}

export interface HelpPosition {
  phase: string;
  phaseIndex: number; // -1 when the stored phase is not a known phase
  phaseCount: number;
  authorizationStatus: string;
  stopped: boolean;
  learningMode: boolean;
  openConflicts: number;
  tasksCompleted?: number;
  tasksOpen?: number;
}

export type HelpResult =
  | {
      kind: "overview" | "all";
      position: HelpPosition;
      recommendedNext?: { action: string; rationale?: string; missingPrerequisites: string[]; hardBlockers: string[] };
      availableNow: ClassifiedCommand[];
      blockedNow: ClassifiedCommand[];
      later: ClassifiedCommand[];
      earlier: ClassifiedCommand[];
      customCommands: ClassifiedCommand[];
    }
  | { kind: "command"; position: HelpPosition; command: ClassifiedCommand }
  | { kind: "phase"; position: HelpPosition; phase: string; isCurrent: boolean; commands: ClassifiedCommand[]; cliHints: string[] }
  | { kind: "unknown"; position: HelpPosition; topic: string; suggestions: string[] };

function specToClassified(spec: SlashCommandSpec, position: HelpPosition): ClassifiedCommand {
  const base: ClassifiedCommand = {
    command: `/${spec.name}`,
    name: spec.name,
    description: spec.description,
    category: spec.category,
    phases: spec.phases,
    scope: spec.always ? "always" : spec.phases.length ? "phase" : "always",
    availability: "available",
    requiresAuthorization: spec.requiresAuthorization || undefined,
    requiresLearning: spec.requiresLearning || undefined,
    usage: spec.usage,
  };
  if (position.stopped && !spec.whileStopped) {
    return { ...base, availability: "blocked", reason: "project is STOPPED — resume with `tutrex sessions stop --clear` after reviewing the stop reason" };
  }
  if (spec.requiresAuthorization && position.authorizationStatus !== "granted") {
    return { ...base, availability: "blocked", reason: `requires authorization=granted (currently "${position.authorizationStatus}") — record authorization and scope in .tutrex/scope.yaml first; passive planning is fine, active collection is not` };
  }
  if (spec.requiresLearning && !position.learningMode) {
    return { ...base, availability: "blocked", reason: "requires Learning Mode ON — enable it with /learning-on" };
  }
  if (spec.always || spec.phases.length === 0) return base;
  if (position.phaseIndex < 0) {
    return { ...base, availability: "later", reason: `belongs to phase(s) ${spec.phases.join(", ")}; current phase "${position.phase}" is not a known methodology phase` };
  }
  const indices = spec.phases.map((p) => (PHASE_ORDER as readonly string[]).indexOf(p)).filter((i) => i >= 0);
  if (indices.includes(position.phaseIndex)) return base;
  if (Math.min(...indices) > position.phaseIndex) {
    return { ...base, availability: "later", reason: `for later phase(s): ${spec.phases.join(", ")} (you are in "${position.phase}")` };
  }
  return { ...base, availability: "earlier", reason: `belongs to earlier phase(s): ${spec.phases.join(", ")} — still usable if needed` };
}

function customToClassified(custom: CustomCommand, position: HelpPosition): ClassifiedCommand {
  const base: ClassifiedCommand = {
    command: `/${custom.name}`,
    name: custom.name,
    description: custom.description ?? "",
    category: "custom",
    phases: [],
    scope: "custom",
    availability: position.stopped ? "blocked" : "available",
    custom: true,
  };
  if (position.stopped) {
    return { ...base, reason: "project is STOPPED (custom commands are not classified by TUTREX; be conservative)" };
  }
  return { ...base, reason: "custom command found in .opencode/commands/ — TUTREX does not classify it; its own template defines prerequisites" };
}

function normalizeTopic(raw: string): string {
  return raw.trim().replace(/^\/+/, "").toLowerCase();
}

export function computeHelp(input: HelpInput, opts: { topic?: string; all?: boolean } = {}): HelpResult {
  const phaseIndex = (PHASE_ORDER as readonly string[]).indexOf(input.phase);
  const position: HelpPosition = {
    phase: input.phase,
    phaseIndex,
    phaseCount: PHASE_ORDER.length,
    authorizationStatus: input.authorizationStatus,
    stopped: input.stopped,
    learningMode: input.learningMode,
    openConflicts: input.openConflicts,
    tasksCompleted: input.tasksCompleted,
    tasksOpen: input.tasksOpen,
  };
  const bundled = BUNDLED_COMMANDS.map((s) => specToClassified(s, position));
  const bundledNames = new Set(BUNDLED_COMMANDS.map((s) => s.name));
  const custom = (input.customCommands ?? [])
    .filter((c) => !bundledNames.has(c.name))
    .map((c) => customToClassified(c, position));

  const topic = opts.topic ? normalizeTopic(opts.topic) : "";
  if (topic) {
    const cmd = [...bundled, ...custom].find((c) => c.name === topic);
    if (cmd) return { kind: "command", position, command: cmd };
    if ((PHASE_ORDER as readonly string[]).includes(topic)) {
      const commands = bundled.filter((c) => c.phases.includes(topic));
      return { kind: "phase", position, phase: topic, isCurrent: topic === input.phase, commands, cliHints: PHASE_CLI_HINTS[topic] ?? [] };
    }
    const all = [...bundled.map((c) => c.name), ...custom.map((c) => c.name), ...PHASE_ORDER];
    const suggestions = all
      .filter((n) => n.includes(topic) || topic.includes(n))
      .slice(0, 8);
    return { kind: "unknown", position, topic, suggestions };
  }

  const availableNow = bundled.filter((c) => c.availability === "available");
  const blockedNow = bundled.filter((c) => c.availability === "blocked");
  const later = bundled.filter((c) => c.availability === "later");
  const earlier = bundled.filter((c) => c.availability === "earlier");
  // In --all mode later/earlier commands stay listed under their own
  // availability (the renderer groups the full catalogue); the overview
  // keeps them as compact "later" hints. The JSON shape is identical.
  return {
    kind: opts.all ? "all" : "overview",
    position,
    recommendedNext: input.nextRecommended
      ? {
          action: input.nextRecommended,
          rationale: input.nextRationale,
          missingPrerequisites: input.missingPrerequisites ?? [],
          hardBlockers: input.hardBlockers ?? [],
        }
      : undefined,
    availableNow,
    blockedNow,
    later,
    earlier,
    customCommands: custom,
  };
}

function line(c: ClassifiedCommand): string {
  const extra = c.reason && c.availability !== "available" ? ` — ${c.reason}` : "";
  const phaseTag = c.scope === "phase" ? ` (phase: ${c.phases.join(", ")})` : "";
  return `- \`${c.command}\` — ${c.description}${phaseTag}${extra}`;
}

function positionLine(position: HelpPosition): string {
  const phasePart = position.phaseIndex >= 0
    ? `phase=${position.phase} (${position.phaseIndex + 1}/${position.phaseCount}: ${PHASE_ORDER.join(" → ")})`
    : `phase=${position.phase} (unknown phase; known: ${PHASE_ORDER.join(", ")})`;
  const tasks = position.tasksCompleted !== undefined || position.tasksOpen !== undefined
    ? ` · tasks: ${position.tasksCompleted ?? "?"} completed / ${position.tasksOpen ?? "?"} open`
    : "";
  return `You are here: ${phasePart} · authorization=${position.authorizationStatus} · stopped=${position.stopped ? "YES" : "no"} · learning=${position.learningMode ? "ON" : "OFF"} · open conflicts=${position.openConflicts}${tasks}`;
}

export function renderHelpText(result: HelpResult): string {
  if (result.kind === "command") {
    const c = result.command;
    const lines = [
      `# ${c.command}`,
      "",
      c.description || "(no description in its frontmatter)",
      "",
      positionLine(result.position),
      "",
      `Status now: ${c.availability.toUpperCase()}${c.reason ? ` — ${c.reason}` : ""}`,
      `Category: ${c.category}${c.custom ? " (custom command)" : ""}`,
      `Belongs to phase(s): ${c.phases.length ? c.phases.join(", ") : "all phases"}`,
    ];
    if (c.requiresAuthorization) lines.push("Requires: authorization=granted in .tutrex/scope.yaml");
    if (c.requiresLearning) lines.push("Requires: Learning Mode ON (/learning-on)");
    if (c.usage) lines.push(`Usage: \`${c.usage}\``);
    return lines.join("\n");
  }
  if (result.kind === "phase") {
    const lines = [
      `# Phase: ${result.phase}${result.isCurrent ? " (current)" : ""}`,
      "",
      positionLine(result.position),
      "",
      "Commands for this phase:",
      ...(result.commands.length ? result.commands.map(line) : ["- (none — use the always-available commands)"]),
    ];
    if (result.cliHints.length) {
      lines.push("", "CLI surface for this phase:", ...result.cliHints.map((h) => `- \`${h}\``));
    }
    if (!result.isCurrent) {
      lines.push("", "Tip: `tutrex plan set-phase <phase>` moves the project phase (journaled). Authorization is still required before any active work.");
    }
    return lines.join("\n");
  }
  if (result.kind === "unknown") {
    return [
      `Unknown help topic "${result.topic}".`,
      "",
      positionLine(result.position),
      "",
      result.suggestions.length ? `Did you mean: ${result.suggestions.map((s) => `\`${s.startsWith("/") ? s : `/${s}`}\``).join(", ")}` : "",
      `Valid phases: ${PHASE_ORDER.join(", ")}. Valid commands: run \`tutrex help --all\`.`,
    ].filter(Boolean).join("\n");
  }

  const lines: string[] = [
    result.kind === "all" ? "# TUTREX help — full command catalogue" : "# TUTREX help — where you are and what you can type now",
    "",
    positionLine(result.position),
  ];
  if (result.recommendedNext) {
    lines.push("", `Recommended next: ${result.recommendedNext.action}`);
    if (result.recommendedNext.rationale) lines.push(`Why: ${result.recommendedNext.rationale}`);
    for (const m of result.recommendedNext.missingPrerequisites) lines.push(`Missing prerequisite: ${m}`);
    for (const b of result.recommendedNext.hardBlockers) lines.push(`Hard blocker: ${b}`);
  }

  if (result.kind === "all") {
    lines.push("", "(Availability is computed against the current position above.)");
    lines.push("", "## Always available (every phase)");
    lines.push(...result.availableNow.filter((c) => c.scope === "always").map(line));
    const phaseSpecific = [...result.availableNow.filter((c) => c.scope === "phase"), ...result.later, ...result.earlier];
    for (const phase of PHASE_ORDER) {
      const inPhase = phaseSpecific.filter((c) => c.phases.includes(phase));
      if (!inPhase.length) continue;
      const marker = phase === result.position.phase ? " (current)" : "";
      lines.push("", `## ${phase}${marker} — ${PHASE_CLI_HINTS[phase]?.[0] ? `CLI: \`${PHASE_CLI_HINTS[phase][0]}\`` : ""}`);
      lines.push(...inPhase.map(line));
    }
    const learningGated = result.blockedNow.filter((c) => c.scope === "always");
    if (learningGated.length) {
      lines.push("", "## Always-available commands blocked right now");
      lines.push(...learningGated.map(line));
    }
  } else {
    const phaseNow = result.availableNow.filter((c) => c.scope === "phase");
    const alwaysNow = result.availableNow.filter((c) => c.scope === "always");
    lines.push("", "## Available now — fits your current phase");
    lines.push(...(phaseNow.length ? phaseNow.map(line) : ["- (no phase-specific command yet — see below)"]));
    lines.push("", "## Always available");
    lines.push(...alwaysNow.map(line));
    if (result.blockedNow.length) {
      lines.push("", "## Blocked right now");
      lines.push(...result.blockedNow.map(line));
    }
    if (result.earlier.length) {
      lines.push("", "## From earlier phases (still usable)");
      lines.push(...result.earlier.map((c) => `- \`${c.command}\` — ${c.description} (phase: ${c.phases.join(", ")})`));
    }
    if (result.later.length) {
      lines.push("", "## Later phases");
      for (const phase of PHASE_ORDER) {
        const inPhase = result.later.filter((c) => c.phases.includes(phase));
        if (inPhase.length) lines.push(`- ${phase}: ${inPhase.map((c) => `\`${c.command}\``).join(" ")}`);
      }
    }
  }

  if (result.customCommands.length) {
    lines.push("", "## Your custom commands (.opencode/commands/)");
    lines.push(...result.customCommands.map(line));
  }
  lines.push(
    "",
    "Tips: `/help <command>` explains one command · `/help <phase>` lists a phase · `/help --all` shows everything. Presence here never grants authorization — scope is always rechecked before active work.",
  );
  return lines.join("\n");
}
