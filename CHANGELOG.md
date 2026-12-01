# Changelog

## 1.0.0 — 2026-11-30

- Product version is now 1.0.0. `--version`, the help banner, the SARIF/tool client version, the production tarball name (`mcplock-1.0.0.tgz`), and the accompanying documentation follow `package.json`.
- `--timeout` is a documented, fail-closed range: default 15000 ms, minimum 1 ms, maximum 300000 ms (5 minutes). `0` and values above the maximum are rejected and are not clamped. The ceiling is inside the Node.js v24 `setTimeout` delay range (1..2147483647; see https://nodejs.org/docs/latest-v24.x/api/timers.html#settimeoutcallback-delay-args) and is tighter so a hung stdio handshake cannot be stretched to the runtime maximum of about 24.8 days. The same range is enforced for programmatic `loadToolsFromStdio` callers.
- CI (`.github/workflows/ci.yml`) now runs `pnpm pack --dry-run` after the test jobs. This does not publish the package.

## 0.1.0 — 2026-11-29

Initial MIT release of the mcplock CLI and stdio MCP server.

- Runtime SHA-256 lock of MCP tool names, descriptions, `inputSchema`, and annotations, with fail-closed `verify` on silent rug pulls, description poisoning, stealth Unicode, dangerous parameter additions, and schema drift.
- Local lockfile (`mcplock.lock.json`) and a SQLite history store using Node.js 24 built-in `node:sqlite`. Tool lists are read from a local file or a local stdio command; there is no remote fetch of tool lists or secrets.
- Human, JSON, and SARIF 2.1.0 reports; `--ci` and `--demo`; `unlock` requires explicit `--approve`.
- Documentation and packaging follow-up on the same date: added `SECURITY.md`, `CHANGELOG.md`, and `.github/workflows/ci.yml` (Node 24.20.0, pnpm 12.5.1, `typecheck`, `build:prod`, `test`, and `test:e2e` on Windows and Ubuntu). The README global-install command now states that `npm install -g ./mcplock` must be run from the parent directory of the package folder. Delivery is source plus lockfile only; `dist` and `node_modules` are not part of the frozen tree.
