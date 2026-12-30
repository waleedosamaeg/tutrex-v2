export interface InstallMethod {
  id: string;
  type: "package-manager" | "guide" | "manual";
  manager?: string;
  /** argv array — executed without a shell. Never a shell string. */
  argv?: string[];
  instructions?: string;
  requiresPrivilege: boolean;
  platforms: string[]; // release targets or os names
  note?: string;
}

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  purpose: string;
  officialUrl: string;
  releaseSource?: string;
  supportedOs: string[]; // windows|linux|macos
  supportedArch: string[]; // x64|arm64
  detection: { executables: string[]; versionArgs: string[] };
  installMethods: InstallMethod[];
  verification?: { argv: string[]; expectContains?: string };
  requiresPrivilege: boolean;
  dependencies: string[];
  license?: string;
  checksum?: string;
  updatePolicy: string;
  uninstall?: { argv?: string[]; instructions?: string };
  securityNotes?: string;
}

const ALL_OS = ["windows", "linux", "macos"];
const BOTH_ARCH = ["x64", "arm64"];

export const TOOL_CATALOG: ToolDefinition[] = [
  {
    id: "git",
    name: "Git",
    description: "Distributed version control",
    purpose: "Repository operations and workspace versioning",
    officialUrl: "https://git-scm.com/",
    releaseSource: "https://git-scm.com/downloads",
    supportedOs: ALL_OS, supportedArch: BOTH_ARCH,
    detection: { executables: ["git"], versionArgs: ["--version"] },
    installMethods: [
      { id: "winget", type: "package-manager", manager: "winget", argv: ["winget", "install", "--id", "Git.Git", "-e", "--accept-source-agreements", "--accept-package-agreements"], requiresPrivilege: false, platforms: ["windows"] },
      { id: "apt", type: "package-manager", manager: "apt", argv: ["apt-get", "install", "-y", "git"], requiresPrivilege: true, platforms: ["linux"] },
      { id: "brew", type: "package-manager", manager: "brew", argv: ["brew", "install", "git"], requiresPrivilege: false, platforms: ["macos"] },
    ],
    verification: { argv: ["git", "--version"], expectContains: "git version" },
    requiresPrivilege: false, dependencies: [], license: "GPL-2.0",
    updatePolicy: "update via the same package manager used to install",
    uninstall: { instructions: "Remove via your package manager (winget uninstall Git.Git / apt remove git / brew uninstall git). TUTREX will only run an uninstall command when the tool was installed and registered by TUTREX and you approve it." },
    securityNotes: "Only install from the OS package manager or git-scm.com.",
  },
  {
    id: "curl",
    name: "curl",
    description: "Command-line HTTPS client",
    purpose: "Authorized HTTP checks within scope (rate-limited)",
    officialUrl: "https://curl.se/",
    releaseSource: "https://curl.se/download.html",
    supportedOs: ALL_OS, supportedArch: BOTH_ARCH,
    detection: { executables: ["curl"], versionArgs: ["--version"] },
    installMethods: [
      { id: "winget", type: "package-manager", manager: "winget", argv: ["winget", "install", "--id", "curl.curl", "-e", "--accept-source-agreements", "--accept-package-agreements"], requiresPrivilege: false, platforms: ["windows"] },
      { id: "apt", type: "package-manager", manager: "apt", argv: ["apt-get", "install", "-y", "curl"], requiresPrivilege: true, platforms: ["linux"] },
      { id: "brew", type: "package-manager", manager: "brew", argv: ["brew", "install", "curl"], requiresPrivilege: false, platforms: ["macos"] },
    ],
    verification: { argv: ["curl", "--version"], expectContains: "curl" },
    requiresPrivilege: false, dependencies: [], license: "curl license (MIT-like)",
    updatePolicy: "update via the same package manager used to install",
    uninstall: { instructions: "Remove via your package manager. TUTREX will only run an uninstall command when the tool was installed and registered by TUTREX and you approve it." },
  },
  {
    id: "jq",
    name: "jq",
    description: "JSON processor",
    purpose: "Inspect and transform JSON output from authorized tooling",
    officialUrl: "https://jqlang.github.io/jq/",
    releaseSource: "https://jqlang.github.io/jq/download/",
    supportedOs: ALL_OS, supportedArch: BOTH_ARCH,
    detection: { executables: ["jq"], versionArgs: ["--version"] },
    installMethods: [
      { id: "winget", type: "package-manager", manager: "winget", argv: ["winget", "install", "--id", "jqlang.jq", "-e", "--accept-source-agreements", "--accept-package-agreements"], requiresPrivilege: false, platforms: ["windows"] },
      { id: "apt", type: "package-manager", manager: "apt", argv: ["apt-get", "install", "-y", "jq"], requiresPrivilege: true, platforms: ["linux"] },
      { id: "brew", type: "package-manager", manager: "brew", argv: ["brew", "install", "jq"], requiresPrivilege: false, platforms: ["macos"] },
    ],
    verification: { argv: ["jq", "--version"], expectContains: "jq-" },
    requiresPrivilege: false, dependencies: [], license: "MIT",
    updatePolicy: "update via the same package manager used to install",
    uninstall: { instructions: "Remove via your package manager. TUTREX will only run an uninstall command when the tool was installed and registered by TUTREX and you approve it." },
  },
  {
    id: "nmap",
    name: "Nmap",
    description: "Network discovery and port scanner — use only against authorized scope",
    purpose: "Approved active assessment within explicit scope and rate limits",
    officialUrl: "https://nmap.org/",
    releaseSource: "https://nmap.org/download.html",
    supportedOs: ALL_OS, supportedArch: BOTH_ARCH,
    detection: { executables: ["nmap"], versionArgs: ["--version"] },
    installMethods: [
      { id: "winget", type: "package-manager", manager: "winget", argv: ["winget", "install", "--id", "Insecure.Nmap", "-e", "--accept-source-agreements", "--accept-package-agreements"], requiresPrivilege: false, platforms: ["windows"] },
      { id: "apt", type: "package-manager", manager: "apt", argv: ["apt-get", "install", "-y", "nmap"], requiresPrivilege: true, platforms: ["linux"] },
      { id: "brew", type: "package-manager", manager: "brew", argv: ["brew", "install", "nmap"], requiresPrivilege: false, platforms: ["macos"] },
    ],
    verification: { argv: ["nmap", "--version"], expectContains: "Nmap version" },
    requiresPrivilege: false, dependencies: [], license: "Nmap Public Source License",
    updatePolicy: "update via the same package manager used to install",
    uninstall: { instructions: "Remove via your package manager. TUTREX will only run an uninstall command when the tool was installed and registered by TUTREX and you approve it." },
    securityNotes: "Active scanning requires granted authorization, an authorized asset, an approval record, exclusivity locks, and the project request budget. TUTREX never runs nmap during init.",
  },
  {
    id: "opencode",
    name: "OpenCode",
    description: "Primary AI harness for TUTREX workspaces",
    purpose: "Runs the Agent inside a TUTREX workspace",
    officialUrl: "https://opencode.ai/docs/",
    releaseSource: "https://opencode.ai/docs/",
    supportedOs: ALL_OS, supportedArch: BOTH_ARCH,
    detection: { executables: ["opencode"], versionArgs: ["--version"] },
    installMethods: [
      { id: "official-guide", type: "guide", requiresPrivilege: false, platforms: ALL_OS, instructions: "Follow the official OpenCode installation documentation at https://opencode.ai/docs/ for your platform. TUTREX does not silently install OpenCode or modify your OpenCode configuration." },
    ],
    verification: { argv: ["opencode", "--version"] },
    requiresPrivilege: false, dependencies: [], license: "MIT",
    updatePolicy: "update OpenCode separately, only with explicit approval; never as a side effect of a TUTREX task",
    uninstall: { instructions: "Remove OpenCode via its official uninstall documentation. TUTREX never uninstalls OpenCode." },
    securityNotes: "TUTREX is installable and initializable without OpenCode; doctor reports its absence with the official install path.",
  },
  {
    id: "subfinder",
    name: "Subfinder",
    description: "Subdomain discovery tool (ProjectDiscovery)",
    purpose: "Approved passive subdomain enumeration for authorized domains",
    officialUrl: "https://github.com/projectdiscovery/subfinder",
    releaseSource: "https://github.com/projectdiscovery/subfinder/releases",
    supportedOs: ALL_OS, supportedArch: BOTH_ARCH,
    detection: { executables: ["subfinder"], versionArgs: ["-version"] },
    installMethods: [
      { id: "brew", type: "package-manager", manager: "brew", argv: ["brew", "install", "subfinder"], requiresPrivilege: false, platforms: ["macos"] },
      { id: "official-guide", type: "guide", requiresPrivilege: false, platforms: ALL_OS, instructions: "Install only from the official GitHub releases page above, verifying the published checksum for your platform/architecture, or via your OS package manager if it carries the official package. TUTREX will not execute a downloaded install script and will not run `go install ...@latest` for you." },
    ],
    verification: { argv: ["subfinder", "-version"], expectContains: "subfinder" },
    requiresPrivilege: false, dependencies: [], license: "MIT",
    updatePolicy: "manual: re-check the official release, verify checksum, approve, then replace",
    uninstall: { instructions: "Remove the binary only if TUTREX installed and registered it, with your approval; otherwise remove it via the method you used to install it." },
    securityNotes: "Discovered subdomains are observations, never automatically authorized targets.",
  },
];
