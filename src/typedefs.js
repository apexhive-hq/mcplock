/**
 * Shared JSDoc types for checkJs / tsc. This module has no runtime exports.
 * @module typedefs
 */

/**
 * Raw or normalized MCP tool record used for digesting and comparison.
 * @typedef {object} Tool
 * @property {string} name
 * @property {string} [description]
 * @property {Record<string, unknown> | object} [inputSchema]
 * @property {Record<string, unknown> | object} [annotations]
 * @property {string} [digest]
 */

/**
 * Tool after normalizeTool().
 * @typedef {object} NormalizedTool
 * @property {string} name
 * @property {string} description
 * @property {Record<string, unknown> | object} inputSchema
 * @property {Record<string, unknown> | object} annotations
 * @property {string} [digest]
 */

/**
 * Tool entry stored in a lockfile, including its digest.
 * @typedef {NormalizedTool & { digest: string }} LockTool
 */

/**
 * Origin of a scanned tool list.
 * @typedef {object} ToolSource
 * @property {string} [type]
 * @property {string} [path]
 * @property {string} [command]
 */

/**
 * Parsed mcplock.lock.json document.
 * @typedef {object} LockfileDocument
 * @property {number} version
 * @property {string} algorithm
 * @property {string} canonical
 * @property {string} generatedAt
 * @property {ToolSource} source
 * @property {LockTool[]} tools
 * @property {string} lockDigest
 */

/**
 * @typedef {'error' | 'warning' | 'note'} FindingLevel
 */

/**
 * A single verification or poison-scan finding.
 * @typedef {object} Finding
 * @property {string} ruleId
 * @property {FindingLevel} level
 * @property {string} [toolName]
 * @property {string} message
 * @property {string} [path]
 * @property {string[]} [evidence]
 * @property {NormalizedTool | LockTool | null} [locked]
 * @property {NormalizedTool | LockTool | null} [current]
 * @property {string[]} [changed]
 * @property {string} [lockedDigest]
 * @property {string} [currentDigest]
 */

/**
 * Result of compareTools(), optionally annotated for reporting.
 * @typedef {object} CompareResult
 * @property {boolean} ok
 * @property {string} lockedDigest
 * @property {string} currentDigest
 * @property {Finding[]} findings
 * @property {string} [lockfile]
 * @property {string} [sourceLabel]
 */

/**
 * Parsed CLI options from parseArgs().
 * @typedef {object} CliOptions
 * @property {string | null} command
 * @property {string | null} input
 * @property {string | null} stdio
 * @property {string | null} cwd
 * @property {'human' | 'json' | 'sarif'} format
 * @property {string | null} out
 * @property {boolean} ci
 * @property {string} lockfile
 * @property {string} store
 * @property {boolean} approve
 * @property {number} timeoutMs
 * @property {boolean} help
 * @property {boolean} version
 * @property {boolean} demo
 */

/**
 * Tool list loaded from a file or a local stdio server.
 * @typedef {object} LoadedTools
 * @property {NormalizedTool[]} tools
 * @property {ToolSource} source
 * @property {string} [label]
 */

/**
 * Options for loadToolsFromStdio().
 * @typedef {object} StdioOptions
 * @property {string} [cwd]
 * @property {number} [timeoutMs]
 * @property {string} [version]
 * @property {NodeJS.ProcessEnv} [env]
 */

/**
 * Open SQLite store handle.
 * @typedef {object} StoreHandle
 * @property {import('node:sqlite').DatabaseSync} db
 * @property {string} path
 */

/**
 * Snapshot row mapped from the store.
 * @typedef {object} SnapshotRecord
 * @property {number} id
 * @property {number} capturedAt
 * @property {boolean} approved
 * @property {string} lockDigest
 * @property {ToolSource} source
 * @property {Array<LockTool | NormalizedTool>} tools
 * @property {string | null} lockfilePath
 */

/**
 * Input to recordSnapshot(). Optional fields stay optional (they are not
 * inferred as required from destructuring defaults).
 * @typedef {object} SnapshotInput
 * @property {Array<LockTool | NormalizedTool | Tool>} tools
 * @property {ToolSource} [source]
 * @property {string} lockDigest
 * @property {boolean} [approved]
 * @property {string | null} [lockfilePath]
 * @property {number} [capturedAt]
 */

/**
 * Input to appendAudit().
 * @typedef {object} AuditInput
 * @property {string} action
 * @property {string} result
 * @property {unknown} [detail]
 * @property {number} [at]
 */

/**
 * Arguments accepted by MCP callTool().
 * @typedef {object} ToolCallArgs
 * @property {string} [input]
 * @property {string} [stdio]
 * @property {string} [cwd]
 * @property {string} [lockfile]
 * @property {string} [store]
 * @property {boolean} [approve]
 * @property {string} [format]
 */

/**
 * JSON-RPC message used on the stdio MCP transport.
 * @typedef {object} JsonRpcMessage
 * @property {string} [jsonrpc]
 * @property {string | number | null} [id]
 * @property {string} [method]
 * @property {Record<string, unknown> | object} [params]
 * @property {unknown} [result]
 * @property {{ code?: number | string, message?: string }} [error]
 */

/**
 * A collected string in a tool document.
 * @typedef {object} StringHit
 * @property {string} path
 * @property {string} text
 */

/**
 * A named property discovered in an inputSchema tree.
 * @typedef {object} SchemaProperty
 * @property {string} name
 * @property {string} path
 * @property {unknown} schema
 */

export {};
