import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const binPath = join(packageRoot, 'bin', 'mcplock.js');
export const mcpBinPath = join(packageRoot, 'bin', 'mcplock-mcp.js');
export const examplesDir = join(packageRoot, 'examples');

export function makeTemp() {
  return mkdtempSync(join(tmpdir(), 'mclt-'));
}

/** @param {string | undefined | null} dir */
export function cleanupTemp(dir) {
  if (!dir) return;
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      lastError = err;
      const until = Date.now() + 40 * (attempt + 1);
      while (Date.now() < until) {
        // short retry wait for Windows file locks
      }
    }
  }
  if (lastError && (lastError.code === 'EPERM' || lastError.code === 'EBUSY' || lastError.code === 'ENOTEMPTY')) {
    return;
  }
  if (lastError) throw lastError;
}

/**
 * @param {string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [options]
 */
export function runCli(args, options = {}) {
  const cwd = options.cwd ?? packageRoot;
  const env = { ...process.env, ...(options.env ?? {}) };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [binPath, ...args], {
      cwd,
      env,
      windowsHide: true,
    });
    /** @type {Buffer[]} */
    const stdout = [];
    /** @type {Buffer[]} */
    const stderr = [];
    child.stdout.on('data', (/** @type {Buffer} */ c) => stdout.push(c));
    child.stderr.on('data', (/** @type {Buffer} */ c) => stderr.push(c));
    child.on('close', (code, signal) => {
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
  });
}

/**
 * @param {string} filePath
 * @param {unknown} value
 */
export function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * @param {import('node:child_process').ChildProcess} proc
 * @param {number} [timeoutMs]
 */
export async function waitForExit(proc, timeoutMs = 3000) {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  await Promise.race([
    new Promise((resolve) => proc.once('close', resolve)),
    delay(timeoutMs),
  ]);
}
