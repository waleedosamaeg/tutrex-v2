import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sha256File(filePath: string): string {
  return sha256(fs.readFileSync(filePath));
}

export function sleepSync(ms: number): void {
  // Synchronous sleep without burning a core: Atomics.wait is available on
  // Node's main thread (unlike browsers); fall back to a short busy-wait.
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* spin */ }
  }
}

const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES", "EEXIST"]);

/**
 * Rename with bounded retries. On Windows, renaming over a file that another
 * simultaneous TUTREX process is replacing/reading transiently fails with
 * EPERM even though each writer uses a unique temp name — multi-session
 * exports are a supported workflow, so wait briefly and retry instead of
 * failing the whole CLI command. Each retry is a fresh attempt to publish
 * our fully-written temp file; the last successful rename wins atomically.
 */
export function renameWithRetry(tmp: string, target: string): void {
  let delayMs = 25;
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, target);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code;
      if (attempt >= 20 || !code || !RETRYABLE_RENAME_CODES.has(code)) throw e;
      sleepSync(delayMs);
      delayMs = Math.min(delayMs * 2, 250);
    }
  }
}

/** Crash-safe write: temp file in same directory, fsync, atomic rename. */
export function atomicWriteFile(filePath: string, content: string | Buffer): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`);
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    renameWithRetry(tmp, filePath);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort cleanup */ }
    throw e;
  }
  // Best-effort directory fsync (not supported everywhere, e.g. Windows dirs).
  try {
    const dfd = fs.openSync(dir, "r");
    try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
  } catch { /* best effort */ }
}

export function backupFile(filePath: string, backupDir: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(backupDir, `${path.basename(filePath)}.${stamp}.bak`);
  fs.copyFileSync(filePath, dest);
  return dest;
}

export function readJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function writeJsonFile(filePath: string, value: unknown): void {
  atomicWriteFile(filePath, JSON.stringify(value, null, 2) + "\n");
}
