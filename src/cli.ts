#!/usr/bin/env node
import { TutrexError, EXIT } from "./errors.js";
import { parseArgv, type CmdCtx } from "./commands/common.js";
import { tutrexVersion, runtimePin } from "./version.js";
import { runDoctor } from "./commands/doctor.js";
import { runInit } from "./commands/init.js";
import {
  cmdStatus, cmdCheckpoint, cmdResume, cmdPlanNext, cmdPlanSetPhase, cmdPlanShow,
  cmdJournalAppend, cmdJournalTail, cmdDecisionsAppend, cmdDecisionsList,
  cmdScopeValidate, cmdScopeShow, cmdScopeCheck, cmdScopeSetAuthorization, cmdScopeAddRemove,
  cmdStateShow, cmdTasksCreate, cmdTasksList, cmdTasksShow, cmdTasksClaim, cmdTasksStatus, cmdTasksHandoff,
  cmdSessionsRegister, cmdSessionsHeartbeat, cmdSessionsList, cmdSessionsInspect, cmdSessionsStatus,
  cmdSessionsTasks, cmdSessionsSync, cmdSessionsConflicts, cmdSessionsLocks, cmdSessionsBudget,
  cmdSessionsStop, cmdSessionsSweep,
} from "./commands/state.js";
import {
  cmdFindingsCreate, cmdFindingsList, cmdFindingsShow, cmdFindingsUpdate, cmdFindingsValidate,
  cmdFindingsLink, cmdFindingsLinks, cmdFindingsSuggest, cmdFindingsRelated, cmdFindingsChains, cmdFindingsChain, cmdFindingsContext,
  cmdHypothesesCreate, cmdHypothesesList, cmdHypothesesUpdate,
  cmdAppmapShow, cmdAppmapUpdate, cmdAppmapAdd,
  cmdCoverageList, cmdCoverageSet,
  cmdKnowledgeList, cmdKnowledgeAdd, cmdKnowledgeVerify,
  cmdLearningShow, cmdLearningSet, cmdLearningExplainLast, cmdLearningProgress,
  cmdReportGenerate,
} from "./commands/intel.js";
import { cmdToolsList, cmdToolsCheck, cmdToolsInstall, cmdToolsRemove, cmdToolsVerify, cmdToolsAdd } from "./commands/tools.js";
import { cmdReconIngest, cmdReconRuns, cmdReconObservations } from "./commands/recon.js";
import { cmdCapabilitiesPlan, cmdCapabilitiesOptin, cmdCapabilitiesOptout, cmdCapabilitiesStatus } from "./commands/capabilities.js";
import {
  cmdSkillsList, cmdSkillsSearch, cmdSkillsCreate, cmdSkillsImport, cmdSkillsAdd,
  cmdSkillsValidate, cmdSkillsTest, cmdSkillsDiff, cmdSkillsUpdate, cmdSkillsRollback,
} from "./commands/skills.js";
import { cmdVersion, cmdEvalRun, cmdOpenCodeCheck, cmdOpenCodeGuide, cmdUpdate, cmdSelfUpdate, maybeAnnounceUpdate, cmdInstallInfo, cmdSelfInstall, cmdUninstall } from "./commands/system.js";
import { cmdOutput } from "./commands/output.js";
import { cmdStudyGenerate, cmdStudyContext, cmdStudyFlashcards, cmdStudyTeachbackStart, cmdStudyTeachbackGrade } from "./commands/study.js";
import { cmdHelp } from "./commands/help.js";
import { findTutrexProject } from "./paths.js";

const ROOT_HELP = `TUTREX ${tutrexVersion()} — AI-Powered Pentesting & Learning Workspace

Usage:
  tutrex <command> [options]
  tutrex --version | --help | --update [--check] [--approve] [--repo owner/repo] [--json]

Quick start:
  tutrex init my-pentest-project [--learning]
  cd my-pentest-project && opencode
  tutrex doctor

Commands:
  init [name] [--dir <path>] [--objective <text>] [--learning|--no-learning] [--yes] [--force]
      Create or safely update a TUTREX workspace. Never starts scans or installs tools.
  doctor [--json]
      Check platform, shell, Node runtime, OpenCode, package managers, workspace, installation.
  status [--json]
      Show verified project state (exports snapshot + CURRENT_STATUS.md).
  checkpoint [--note <text>]
      Persist a durable checkpoint (snapshot, journals, DB backup).
  resume [--json]
      Print the context-recovery bundle (scope, tasks, sessions, conflicts, next action).
  help [--all] [<command>|<phase>] [--json]
      Contextual help inside a workspace: where you are (phase, authorization, tasks) and which slash commands are available now, blocked (with reason), or for later phases. Outside a workspace, falls back to this static help. (/help in OpenCode)
  version [--verbose] / --version
      Print the TUTREX version (dev builds use dist/cli.js directly).

Project intelligence:
  plan next [--json]                 Recommended next action from real project state.
  plan set-phase <phase>             Set the methodology phase.
  plan show [--json]                 Methodology + next action.
  journal append --type <T> --summary <text> [--task <id>] [--session <id>] [--tool <name>] [--target <ref>] [--artifact <ref>]
  journal tail [--limit <n>] [--json]
  decisions append --title <t> --rationale <r> | decisions list [--json]
  state show [--json]                Snapshot summary.

Scope & authorization:
  scope validate [--json]            Validate .tutrex/scope.yaml.
  scope show [--json]
  scope check <target>               Exit 0 = authorized, 3 = not authorized.
  scope set-authorization --status granted|pending|revoked [--declaration <text>] [--authorized-by <who>] [--reference <ref>]
  scope add <authorized|excluded|pending> <target> [--type exact|subdomains|ip|cidr] [--note <text>]
  scope remove <authorized|excluded|pending> <target>

Tasks & multi-session coordination:
  tasks create --id <id> --objective <text> [--phase <p>] [--asset <a,b>] [--depends-on <id,...>] [--completion-criteria <text>] [--conflict-class none|exclusive] [--session <id>]
  tasks list [--status <s>] [--json] | tasks show <id>
  tasks claim <id> --session <id>    (prevents duplicate assignment + exclusive asset conflicts)
  tasks complete|fail|block|cancel|mark-uncertain <id> [--session <id>] [--note <text>] [--artifact <ref>]
  tasks handoff <id> --from <session> --to <session>
  sessions register [--session-id <id>] [--title <t>] [--agent <a>] [--role <r>] [--asset <a,b>]
  sessions heartbeat <id> [--status <s>] [--task <id>]
  sessions list [--json] | sessions inspect <id> | sessions status [--json] | sessions tasks [--json]
  sessions sync [--session <id>]     Export snapshot + journals for all sessions.
  sessions conflicts [--status open] [--resolve <id> --resolution <text>]
  sessions locks list | acquire <resource> --session <id> [--mode shared|exclusive] [--task <id>] [--execution] [--lease-minutes <n>]
  sessions locks renew|release <resource> --session <id>
  sessions locks reconcile <resource> --session <id> --note <verification>
  sessions budget set <key> <limit> | consume <key> <amount> | list [--json]
  sessions stop [--reason <text>] [--clear]
  sessions sweep [--ttl-minutes <n>]  Mark silent sessions needs-reconciliation (never auto-frees work).

Tools & capabilities (approval-gated; separate from installing TUTREX itself):
  tools list [--kind executable|dataset|external-service|harness-capability] [--json]
  tools check [id] [--kind <kind>] [--location local|wsl|kali|docker] [--json]   Detect + verify capabilities (health recorded per location).
  tools install <id> [--method <id>] [--approve] [--sudo]
  tools update <id> [--approve]      Only TUTREX-registered tools are updated (--force for user tools).
  tools remove <id> [--approve]      Only TUTREX-registered tools are removed (--force with approval).
  tools verify <id> [--location <loc>] [--json]
  tools add <definition.yaml> [--force]

Recon ingest (deterministic parsing + run registry; executes nothing):
  recon ingest --source <id> --file <path> --query <q> [--asset <ref>] [--question <q>] [--ttl-days <n>] [--units <n>] [--via <how>] [--force] [--json]
  recon runs [--question <q>] [--source <id>] [--json] | recon observations [--class <c>] [--source <id>] [--json]

Capability planner (deterministic, explainable; dry-run by default):
  capabilities plan [--profile recon-passive|recon-full|recon-active] [--asset <ref>] [--exclude <id>] [--only <id>] [--dry-run] [--apply --approve] [--json]
  capabilities optin <service> [--approve] | capabilities optout <service>   Record per-service opt-in/out for this project (env keys by name only, never values).
  capabilities status [--json]               Per-service env presence (names only) + recorded opt-in + metering-budget remaining; datasets/harness states.

Skills (shared library + per-project installs; user skills are never silently overwritten):
  skills list [--global|--project] [--json]
  skills search <query> [--json]
  skills create <id> [--name <n>] [--description <d>] [--install]
  skills import <dir> [--id <id>] [--force]
  skills add <id> [--from <dir>] [--force]
  skills validate [id|dir] [--json]
  skills test [id|dir] [--json]
  skills diff <id> --from <dir> [--json]
  skills update <id> [--from <dir>] [--change <note>] [--stable] [--force]
  skills rollback <id> [--to <version>]

Application intelligence, findings, learning, reporting:
  appmap show [--json] | appmap update --file <patch.json|-> | appmap add --section <s> --name <n> [--verified (requires --evidence)] [--evidence <refs>] [--id <entry-id>] [--component <name>] [--component-id <id>] [--sensitivity critical|high|normal]
  hypotheses create --id <id> --description <d> [--component <c>] [--property <p>] [--rationale <r>] [--confidence 0..1] [--impact 1..5] [--likelihood 1..5] [--cost 1..5] [--validation <text>] [--completion-criteria <text>] [--evidence <refs>] [--precondition <p>] [--approval <a>]
  hypotheses list [--status <s>] [--json] | hypotheses update <id> --status <s> [--evidence <refs>] [--assessment <text>]
  findings create --id <id> --title <t> --asset <a> [--description <d>] [--impact <i>] [--severity info|low|medium|high|critical] [--severity-rationale <r>] [--confidence 0..1] [--status suspected] [--evidence <refs>] [--reproduction <step>] [--remediation <r>] [--root-cause <r>] [--hypothesis <id>] [--kind vulnerability|weakness|misconfiguration|information-disclosure|hardening|observation] [--component-id <appmap-id>] [--tag <t>] [--cwe <CWE-x>] [--owasp <ref>] [--endpoint <path>] [--parameter <p>] [--role <observed-as>] [--precondition <capability>] [--grants <capability>] [--link F-001:enables[:confirmed]] [--requires F-001] [--link-rationale <r>]
  findings list [--status <s>] [--json] | findings show <id>   (show includes related graph info)
  findings update <id> [--status <s>] [--evidence <refs>] [--reproduction <step>] [--retest-status <s>] [--tag <t>] [--precondition <c>] [--grants <c>] [--cwe <id>] [--endpoint <path>]
  findings validate <id> [--promote] [--json]   Evidence gate + report-quality scorecard.
  findings link <from> --to <to> [--type enables|same-root-cause|duplicate-of|amplifies-impact|mitigates|related-to] [--status suggested|confirmed] [--confidence 0..1] [--rationale <r>] [--evidence <refs>]
  findings links [--finding <id>] [--status suggested|confirmed|rejected] [--json] | findings links --accept <link-id> [--rationale <r>] | --reject <link-id> [--note <n>] | --remove <link-id>
  findings suggest [--json]   Regenerate deterministic link suggestions for all findings (recorded as suggested).
  findings related <id> [--json]   Inbound/outbound links, chains through this finding, motifs.
  findings chains [--from anonymous|authenticated] [--status confirmed|candidate] [--json] [--format dot|mermaid] [--out <path>]   Derived attack chains, keystones, gaps, cycles, motifs, clusters; --format exports the graph diagram (DOT/Mermaid).
  findings chain list [--json] | chain show <id> | chain pin --id <CH> --path F-001,F-002[...] [--title <t>] [--assessment <a>] [--suggest-links]
  findings context [--asset <a>] [--component <c>] [--task <id>] [--json]   Bounded context pack: findings/links/chains/hypotheses/ruled-out for an asset or task.
  coverage list [--json] | coverage set <domain-id> --status <s> [--reason <r>] [--evidence <refs>] [--finding <id>] [--remaining-work <w>]
  knowledge list [--json] | knowledge add --id <id> --title <t> --publisher <p> --url <u> [--topic <t>] [--trust <class>] [--version <v>] [--skill <ids>] | knowledge verify <id>
  learning show [--session <id>] [--task <id>] [--json]
  learning set --scope project|session|task --on|--off [<id>]
  learning explain-last [--task <id>] [--no-record] [--json]   (alias: teach)
  learning progress list [--json] | learning progress record --topic <t> --level explained|observed|practiced|independent [--evidence <ref>]
  report generate --type technical|executive|remediation|retest|progress [--out <path>]
  study generate [--lang ar-en-terms|ar|en|mixed] [--level beginner|intermediate|advanced|expert] [--task <id>] [--narrative <file.json>] [--compare <manifest.json>] [--out <path>] [--no-quiz] [--sanitize-for-sharing]   Educational HTML journey from recorded state (default lang: project output config, shipped default ar-en-terms; explicit /study requests always allowed, records explained-level delivery unless --no-record)
  study context [--lang ...] [--level ...] [--task <id>] [--json]   Bounded Agent pack: timeline, gate verdicts, chains, coverage gaps, AppMap, priority learning queue, quiz blueprint — start /study here
  study flashcards [--narrative <file.json>] [--task <id>] [--out <path>] [--json]   Anki TSV export (quiz + concept teach-back cards) for spaced repetition
  study teachback start [--lang ...] [--level ...] [--task <id>] [--count 1-12] [--narrative <file.json>] [--out <path>] [--json]   Generate an oral-exam session plan (prompts + mustCover rubric anchors + misconception traps) from recorded state
  study teachback grade --session <file.json> --results <results.json> [--no-record] [--json]   Validate Agent-entered 0..3 scores, total the session, record honest progress (practiced/independent only with demonstratedSummary)

Output Intelligence Engine (bundled output-intelligence skill + deterministic core):
  output config [--json] | output config set [--preset balanced|concise|deep-dive|learn|executive|raw] [--language ar-en-terms|ar|en|mixed] [--learning-level beginner|intermediate|advanced|expert] [--learning-mode explain|teach-me|quiz-me|challenge-me|compare|deep-dive|review] [--detail concise|adaptive|deep-dive|raw] [--audience developer|security-engineer|beginner|manager|auditor|general] [--persistence on|off] [--evidence on|off] [--rtl on|off] [--tables when-useful|always|never] [--diagrams when-useful|always|never] [--reset]
  output templates [--category general|recon|vulnerability|development|research|troubleshooting] [--json]
  output validate --file <report.md|-> [--json]   Deterministic quality/Bidi/secret gates; exit 1 on critical failure.
  output learn [--mode explain|teach-me|quiz-me|challenge-me|compare|deep-dive|review] [--task <id>] [--no-record] [--json]
  output knowledge list|review [--json] | output knowledge add --topic <t> [--category c] [--status read|explained|practiced|tested|demonstrated] [--evidence <ref>] [--note <n>] [--related <a,b>] [--source <ref>] [--level <level>] | output knowledge delete <topic>
  output glossary list [--json] | output glossary show <term> | output glossary add --term <term> --definition <d> [--arabic <equiv>] [--technical <d>] [--example <e>] [--related <a,b>] [--misunderstanding <m>] [--source <ref>] | output glossary delete <term>

Product installation & updates (per-user; never touches PATH without --approve):
  --update [--check] [--approve] [--repo <owner/repo>] [--json]   Self-update to the latest GitHub release for this platform (details shown; SHA-256 verified; previous version kept for rollback). Bare \`tutrex update\` does the same; --check only reports.
  update check [--repo <owner/repo>] [--json]   Report current vs latest release (repo defaults: --repo > TUTREX_REPO > package.json repository).
  update apply --from-file <archive> [--checksums <SHA256SUMS>] [--approve]
  update --rollback
      Startup notice: installed clients check silently at most once a day for a newer release (short timeout, silent offline) and print one line to stderr when an update exists. Disable with TUTREX_NO_UPDATE_CHECK=1 or --no-update-check.
  install info [--json]
  self-install --source <staged-dir> [--modify-path --approve]
  uninstall --approve                Removes only the TUTREX install root (projects/skills preserved).

Other:
  opencode check | opencode install-guide
  eval run [--json] [--out <file>]   Offline agent-quality benchmarks.
  --help, -h                         This help.
  --version, -v                      Version.

Exit codes: 0 ok · 1 error · 2 usage · 3 scope denied · 4 conflict · 5 approval required/declined.
Full documentation: docs/ in the repository (INSTALLATION.md, CLI_REFERENCE.md, PLATFORM_SUPPORT.md).
`;

const COMMANDS: Record<string, string> = {
  init: "init",
  doctor: "doctor",
  status: "status",
  checkpoint: "checkpoint",
  resume: "resume",
  help: "help",
  version: "version",
  plan: "plan",
  journal: "journal",
  decisions: "decisions",
  state: "state",
  scope: "scope",
  tasks: "tasks",
  sessions: "sessions",
  tools: "tools",
  recon: "recon",
  capabilities: "capabilities",
  skills: "skills",
  appmap: "appmap",
  hypotheses: "hypotheses",
  findings: "findings",
  coverage: "coverage",
  knowledge: "knowledge",
  learning: "learning",
  report: "report",
  study: "study",
  output: "output",
  update: "update",
  install: "install",
  uninstall: "uninstall",
  selfinstall: "self-install",
  "self-install": "self-install",
  opencode: "opencode",
  eval: "eval",
  teach: "teach",
};

async function main(argv: string[]): Promise<number> {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    console.log(ROOT_HELP);
    return EXIT.OK;
  }
  // `tutrex help` is contextual inside a workspace (see "help" case below);
  // outside one it keeps the old static behavior.
  if (argv[0] === "help" && !findTutrexProject(process.cwd())) {
    console.log(ROOT_HELP);
    return EXIT.OK;
  }
  if (argv[0] === "--update" || argv[0] === "-u") {
    await cmdSelfUpdate(parseArgv(argv.slice(1)));
    return EXIT.OK;
  }
  if (argv[0] === "--version" || argv[0] === "-v") {
    const rest = parseArgv(argv.slice(1));
    cmdVersion({ ...rest, json: argv.includes("--json") });
    return EXIT.OK;
  }
  const commandKey = COMMANDS[argv[0].toLowerCase()];
  if (!commandKey) {
    throw new TutrexError(`unknown command "${argv[0]}". Run \`tutrex --help\`.`, "E_USAGE", EXIT.USAGE);
  }
  const rest = parseArgv(argv.slice(1));
  const ctx: CmdCtx = rest;
  const sub = (ctx.args[0] ?? "").toLowerCase();
  const tail: CmdCtx = { ...ctx, args: ctx.args.slice(1) };
  // Startup update notice (stderr only; throttled/offline-silent; never
  // breaks or delays the requested command beyond one short daily check).
  await maybeAnnounceUpdate(ctx, commandKey);

  if (ctx.options.has("help") || argv.includes("-h") || argv.includes("--help")) {
    console.log(ROOT_HELP);
    return EXIT.OK;
  }

  switch (commandKey) {
    case "init": await runInit(ctx); break;
    case "doctor": runDoctor(ctx); break;
    case "status": cmdStatus(ctx); break;
    case "checkpoint": cmdCheckpoint(ctx); break;
    case "resume": cmdResume(ctx); break;
    case "help": cmdHelp(ctx); break;
    case "version": cmdVersion(ctx); break;
    case "eval": cmdEvalRun(ctx); break;
    case "uninstall": cmdUninstall(ctx); break;
    case "install": cmdInstallInfo(ctx); break;
    case "self-install": await cmdSelfInstall(ctx); break;
    case "update": await cmdUpdate(ctx); break;
    case "opencode":
      if (sub === "install-guide") cmdOpenCodeGuide(ctx);
      else if (sub === "check" || sub === "") cmdOpenCodeCheck(ctx);
      else throw new TutrexError(`unknown opencode subcommand "${sub}" (check|install-guide)`, "E_USAGE", EXIT.USAGE);
      break;
    case "plan":
      if (sub === "next") cmdPlanNext(tail);
      else if (sub === "set-phase") cmdPlanSetPhase(tail);
      else if (sub === "show" || sub === "") cmdPlanShow(tail);
      else throw new TutrexError(`unknown plan subcommand "${sub}" (next|set-phase|show)`, "E_USAGE", EXIT.USAGE);
      break;
    case "journal":
      if (sub === "append") cmdJournalAppend(tail);
      else if (sub === "tail" || sub === "") cmdJournalTail(tail);
      else throw new TutrexError(`unknown journal subcommand "${sub}" (append|tail)`, "E_USAGE", EXIT.USAGE);
      break;
    case "decisions":
      if (sub === "append") cmdDecisionsAppend(tail);
      else if (sub === "list" || sub === "") cmdDecisionsList(tail);
      else throw new TutrexError(`unknown decisions subcommand "${sub}" (append|list)`, "E_USAGE", EXIT.USAGE);
      break;
    case "state":
      if (sub === "show" || sub === "") cmdStateShow(tail);
      else throw new TutrexError(`unknown state subcommand "${sub}" (show)`, "E_USAGE", EXIT.USAGE);
      break;
    case "scope":
      if (sub === "validate") cmdScopeValidate(tail);
      else if (sub === "show") cmdScopeShow(tail);
      else if (sub === "check") cmdScopeCheck(tail);
      else if (sub === "set-authorization") cmdScopeSetAuthorization(tail);
      else if (sub === "add") cmdScopeAddRemove(tail, "add");
      else if (sub === "remove") cmdScopeAddRemove(tail, "remove");
      else throw new TutrexError(`unknown scope subcommand "${sub}" (validate|show|check|set-authorization|add|remove)`, "E_USAGE", EXIT.USAGE);
      break;
    case "tasks":
      if (sub === "create") cmdTasksCreate(tail);
      else if (sub === "list" || sub === "") cmdTasksList(tail);
      else if (sub === "show") cmdTasksShow(tail);
      else if (sub === "claim" || sub === "start") cmdTasksClaim(tail);
      else if (sub === "complete") cmdTasksStatus(tail, "completed");
      else if (sub === "fail") cmdTasksStatus(tail, "failed");
      else if (sub === "block") cmdTasksStatus(tail, "blocked");
      else if (sub === "cancel") cmdTasksStatus(tail, "cancelled");
      else if (sub === "mark-uncertain") cmdTasksStatus(tail, "uncertain");
      else if (sub === "handoff") cmdTasksHandoff(tail);
      else throw new TutrexError(`unknown tasks subcommand "${sub}"`, "E_USAGE", EXIT.USAGE);
      break;
    case "sessions":
      if (sub === "register") cmdSessionsRegister(tail);
      else if (sub === "heartbeat") cmdSessionsHeartbeat(tail);
      else if (sub === "list") cmdSessionsList(tail);
      else if (sub === "inspect") cmdSessionsInspect(tail);
      else if (sub === "status") cmdSessionsStatus(tail);
      else if (sub === "tasks") cmdSessionsTasks(tail);
      else if (sub === "sync") cmdSessionsSync(tail);
      else if (sub === "conflicts") cmdSessionsConflicts(tail);
      else if (sub === "locks") cmdSessionsLocks(tail);
      else if (sub === "budget" || sub === "budgets") cmdSessionsBudget(tail);
      else if (sub === "stop") cmdSessionsStop(tail);
      else if (sub === "sweep") cmdSessionsSweep(tail);
      else if (sub === "") cmdSessionsList(tail);
      else throw new TutrexError(`unknown sessions subcommand "${sub}"`, "E_USAGE", EXIT.USAGE);
      break;
    case "tools":
      if (sub === "list" || sub === "") cmdToolsList(tail);
      else if (sub === "check") cmdToolsCheck(tail);
      else if (sub === "install") await cmdToolsInstall(tail, "install");
      else if (sub === "update") await cmdToolsInstall(tail, "update");
      else if (sub === "remove") await cmdToolsRemove(tail);
      else if (sub === "verify") cmdToolsVerify(tail);
      else if (sub === "add") cmdToolsAdd(tail);
      else throw new TutrexError(`unknown tools subcommand "${sub}" (list|check|install|update|remove|verify|add)`, "E_USAGE", EXIT.USAGE);
      break;
    case "recon":
      if (sub === "ingest") cmdReconIngest(tail);
      else if (sub === "runs" || sub === "") cmdReconRuns(tail);
      else if (sub === "observations") cmdReconObservations(tail);
      else throw new TutrexError(`unknown recon subcommand "${sub}" (ingest|runs|observations)`, "E_USAGE", EXIT.USAGE);
      break;
    case "capabilities":
      if (sub === "plan" || sub === "") await cmdCapabilitiesPlan(tail);
      else if (sub === "optin") await cmdCapabilitiesOptin(tail);
      else if (sub === "optout" || sub === "opt-out") await cmdCapabilitiesOptout(tail);
      else if (sub === "status") cmdCapabilitiesStatus(tail);
      else throw new TutrexError(`unknown capabilities subcommand "${sub}" (plan|optin|optout|status)`, "E_USAGE", EXIT.USAGE);
      break;
    case "skills":
      if (sub === "list" || sub === "") cmdSkillsList(tail);
      else if (sub === "search") cmdSkillsSearch(tail);
      else if (sub === "create") cmdSkillsCreate(tail);
      else if (sub === "import") cmdSkillsImport(tail);
      else if (sub === "add") cmdSkillsAdd(tail);
      else if (sub === "validate") cmdSkillsValidate(tail);
      else if (sub === "test") cmdSkillsTest(tail);
      else if (sub === "diff") cmdSkillsDiff(tail);
      else if (sub === "update") cmdSkillsUpdate(tail);
      else if (sub === "rollback") cmdSkillsRollback(tail);
      else throw new TutrexError(`unknown skills subcommand "${sub}"`, "E_USAGE", EXIT.USAGE);
      break;
    case "appmap":
      if (sub === "show" || sub === "") cmdAppmapShow(tail);
      else if (sub === "update") cmdAppmapUpdate(tail);
      else if (sub === "add") cmdAppmapAdd(tail);
      else throw new TutrexError(`unknown appmap subcommand "${sub}" (show|update|add)`, "E_USAGE", EXIT.USAGE);
      break;
    case "hypotheses":
      if (sub === "create") cmdHypothesesCreate(tail);
      else if (sub === "list" || sub === "") cmdHypothesesList(tail);
      else if (sub === "update") cmdHypothesesUpdate(tail);
      else throw new TutrexError(`unknown hypotheses subcommand "${sub}" (create|list|update)`, "E_USAGE", EXIT.USAGE);
      break;
    case "findings":
      if (sub === "create") cmdFindingsCreate(tail);
      else if (sub === "list" || sub === "") cmdFindingsList(tail);
      else if (sub === "show") cmdFindingsShow(tail);
      else if (sub === "update") cmdFindingsUpdate(tail);
      else if (sub === "validate") cmdFindingsValidate(tail);
      else if (sub === "link") cmdFindingsLink(tail);
      else if (sub === "links" || sub === "suggestions") cmdFindingsLinks(tail);
      else if (sub === "suggest") cmdFindingsSuggest(tail);
      else if (sub === "related") cmdFindingsRelated(tail);
      else if (sub === "chains") cmdFindingsChains(tail);
      else if (sub === "chain") cmdFindingsChain(tail);
      else if (sub === "context") cmdFindingsContext(tail);
      else throw new TutrexError(`unknown findings subcommand "${sub}" (create|list|show|update|validate|link|links|suggest|related|chains|chain|context)`, "E_USAGE", EXIT.USAGE);
      break;
    case "coverage":
      if (sub === "list" || sub === "") cmdCoverageList(tail);
      else if (sub === "set") cmdCoverageSet(tail);
      else throw new TutrexError(`unknown coverage subcommand "${sub}" (list|set)`, "E_USAGE", EXIT.USAGE);
      break;
    case "knowledge":
      if (sub === "list" || sub === "") cmdKnowledgeList(tail);
      else if (sub === "add") cmdKnowledgeAdd(tail);
      else if (sub === "verify") cmdKnowledgeVerify(tail);
      else throw new TutrexError(`unknown knowledge subcommand "${sub}" (list|add|verify)`, "E_USAGE", EXIT.USAGE);
      break;
    case "learning":
    case "teach":
      if (commandKey === "teach" || sub === "explain-last" || sub === "teach") cmdLearningExplainLast(tail);
      else if (sub === "show") cmdLearningShow(tail);
      else if (sub === "set") cmdLearningSet(tail);
      else if (sub === "progress") cmdLearningProgress(tail);
      else if (sub === "") cmdLearningShow(tail);
      else throw new TutrexError(`unknown learning subcommand "${sub}" (show|set|explain-last|progress)`, "E_USAGE", EXIT.USAGE);
      break;
    case "report":
      if (sub === "generate" || sub === "") cmdReportGenerate(tail);
      else throw new TutrexError(`unknown report subcommand "${sub}" (generate)`, "E_USAGE", EXIT.USAGE);
      break;
    case "study":
      if (sub === "generate" || sub === "") cmdStudyGenerate(tail);
      else if (sub === "context") cmdStudyContext(tail);
      else if (sub === "flashcards") cmdStudyFlashcards(tail);
      else if (sub === "teachback") {
        const tbSub = (tail.args[0] ?? "").toLowerCase();
        const tbTail: CmdCtx = { ...tail, args: tail.args.slice(1) };
        if (tbSub === "start" || tbSub === "") cmdStudyTeachbackStart(tbTail);
        else if (tbSub === "grade") cmdStudyTeachbackGrade(tbTail);
        else throw new TutrexError(`unknown study teachback subcommand "${tbSub}" (start|grade)`, "E_USAGE", EXIT.USAGE);
      }
      else throw new TutrexError(`unknown study subcommand "${sub}" (generate|context|flashcards|teachback)`, "E_USAGE", EXIT.USAGE);
      break;
    case "output":
      // cmdOutput expects the subcommand as args[0] (config|templates|...),
      // unlike other groups where cli.ts already consumed it into `sub`.
      cmdOutput(ctx);
      break;
    default:
      throw new TutrexError(`unhandled command "${commandKey}"`, "E_USAGE", EXIT.USAGE);
  }
  return Number(process.exitCode ?? EXIT.OK);
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e: unknown) => {
    if (e instanceof TutrexError) {
      console.error(`tutrex: ${e.message}`);
      process.exitCode = e.exitCode;
    } else {
      console.error(`tutrex: ${(e as Error)?.message ?? String(e)}`);
      process.exitCode = EXIT.ERROR;
    }
  });
