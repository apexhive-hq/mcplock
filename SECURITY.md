# Security Policy

mcplock is MIT-licensed software that you run on your own machine. It records SHA-256 digests of local Model Context Protocol tool lists, compares a later list to that lock, and fail-closes when a previously trusted contract changes. This document describes the intended security boundary and how to report problems. It is not a guarantee that the software is free of defects, and the software is provided without warranty as stated in the LICENSE.

## Supported versions

The current release is 1.0.0. Security reports against this version are accepted.

## Threat model

mcplock is a local runtime lock and change detector. It is not a network proxy, a secret vault, or a remote scanner.

- **Local inputs only.** Tool lists are read from a file you pass with `--input`, or from a command you pass with `--stdio`. The `--stdio` command is launched locally; mcplock does not fetch tool lists, lockfiles, or secrets from the network.
- **Local storage only.** The lockfile (default `mcplock.lock.json`) and the SQLite history store (default `.mcplock/store.sqlite`, using Node.js 24 built-in `node:sqlite`) are written on paths you control. Nothing is uploaded.
- **Fail closed.** `verify` exits `1` when any error-level finding is present, including without `--ci`. A missing lockfile is an error. `unlock` requires an explicit `--approve` flag (and the stdio MCP `mcplock_unlock` tool requires `approve=true`); otherwise the request is refused and the previous baseline remains in force.
- **What is hashed.** Each tool digest covers `name`, `description`, `inputSchema`, and `annotations`. A top-level `lockDigest` covers the ordered tool digests so a lockfile cannot be silently rewritten without detection.
- **Stdio isolation.** Child process stderr from a scanned MCP server is not echoed, because it may contain host paths. Handshake timeouts default to 15 seconds (15000 ms) and are bounded: the accepted range is an integer from 1 to 300000 ms (5 minutes). Values of 0, below 1, or above 300000 are rejected and are not clamped. This bound has two bases. First, Node.js v24 honors `setTimeout` delays only in the range 1..2147483647 and clamps values outside that range to 1 ms, so a timeout cannot legally be unbounded and `0` must not silently become 1 ms (see the Node.js v24 timers documentation: https://nodejs.org/docs/latest-v24.x/api/timers.html#settimeoutcallback-delay-args). Second, mcplock documents a tighter handshake ceiling of 300000 ms so a hung stdio handshake cannot be stretched to the Node.js runtime maximum of 2147483647 ms (about 24.8 days). 300000 is inside the Node.js legal range.
- **No privileged install.** mcplock does not install certificates, drivers, or background services.

Treat a passing verification as evidence that the current tool list matches an approved snapshot and that known poisoning and dangerous-parameter patterns were not detected. It is not a proof that a server is safe in every other respect.

## Reporting a vulnerability

Please report security issues privately to ApexHive Labs at apexhive.hq@proton.me.

- Do not include live credentials, private tool lists you are not allowed to share, or full production lockfiles in the report if you can avoid it.
- Do not assume a public issue tracker exists for this package.
- Include the mcplock version (`mcplock --version`), the Node.js version, and enough context to reproduce the problem.

We will try to acknowledge reports and to fix confirmed issues in a subsequent release of this source tree.
