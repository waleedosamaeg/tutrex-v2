import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export type PlatformId = NodeJS.Platform;

export function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.HOME || env.USERPROFILE || os.homedir();
}

/** Per-user TUTREX data root. Override with TUTREX_HOME (used by tests). */
export function userDataRoot(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  if (env.TUTREX_HOME) return path.resolve(env.TUTREX_HOME);
  const home = homeDir(env);
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return path.join(base, "TUTREX");
  }
  if (platform === "darwin") {
    return path.join(home, "Library", "Application Support", "TUTREX");
  }
  const xdg = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  return path.join(xdg, "tutrex");
}

export function globalLibraryRoot(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  if (env.TUTREX_LIBRARY_HOME) return path.resolve(env.TUTREX_LIBRARY_HOME);
  return path.join(userDataRoot(env, platform), "skills-library");
}

/** Per-user product installation root (versions/, bin/, installation.json). */
export function installRoot(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  if (env.TUTREX_INSTALL_ROOT) return path.resolve(env.TUTREX_INSTALL_ROOT);
  return path.join(userDataRoot(env, platform), "install");
}

export function tutrexDir(projectDir: string): string {
  return path.join(projectDir, ".tutrex");
}

export function isTutrexProjectDir(dir: string): boolean {
  return fs.existsSync(path.join(dir, ".tutrex", "manifest.json"));
}

/** Walk up from startDir looking for a TUTREX workspace root. */
export function findTutrexProject(startDir: string = process.cwd()): string | null {
  let dir = path.resolve(startDir);
  for (;;) {
    if (isTutrexProjectDir(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Package root: parent of dist/ (works in repo and in release archives). */
export function packageRoot(moduleUrl: string = import.meta.url): string {
  let dir = path.dirname(fileURLToPath(moduleUrl));
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dir;
}

export function templatesDir(moduleUrl?: string): string {
  return path.join(packageRoot(moduleUrl), "templates", "workspace");
}
