import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS } from './args.js';

export function packageInfo() {
  const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  return JSON.parse(readFileSync(pkgPath, 'utf8'));
}

export function helpText() {
  const { version } = packageInfo();
  return `mcplock ${version}

Runtime lock and verification for Model Context Protocol tool lists.
Records SHA-256 digests of tool names, descriptions, inputSchema, and annotations,
then fail-closes on silent changes, description poisoning, dangerous parameter
additions, and schema drift.

Usage:
  mcplock <command> [options]

Commands:
  init       Create the local SQLite store
  lock       Snapshot and lock the current tool list
  verify     Compare the current tool list to the lockfile (fail-closed; exits 1 on error-level findings)
  status     Show lockfile, store, and recent history
  audit      Show the audit log
  unlock     Explicitly approve a new baseline after review
  demo       Run the built-in detection walkthrough

Input:
  --input <path>     Static tools JSON (tools/list shape or { "tools": [...] })
  --stdio <command>  Launch a local stdio MCP server and call tools/list
  --cwd <path>       Working directory for --stdio

Output and paths:
  --format <type>    human | json | sarif   (default: human)
  --out <path>       Write the report to a file
  --ci               Non-interactive CI mode; exit 1 on error-level findings
  --lockfile <path>  Lockfile path (default: mcplock.lock.json)
  --store <path>     SQLite store path (default: .mcplock/store.sqlite)
  --approve          Required for unlock
  --timeout <ms>     Stdio handshake timeout in milliseconds (default: ${DEFAULT_TIMEOUT_MS}, min: ${MIN_TIMEOUT_MS}, max: ${MAX_TIMEOUT_MS})

Other:
  --help, -h         Show this help
  --version, -v      Show the version
  --demo             Alias for the demo command

Examples:
  mcplock lock --input examples/clean-tools.json
  mcplock verify --input examples/poisoned-tools.json
  mcplock verify --input examples/rugpull-tools.json --format sarif --out verify.sarif
  mcplock verify --input examples/schema-drift-tools.json --ci --format json
  mcplock lock --stdio "node examples/demo-server.js"
  mcplock unlock --input examples/schema-drift-tools.json --approve
  mcplock --demo
`;
}

export function versionText() {
  return packageInfo().version;
}
