#!/usr/bin/env node
import { enableUtf8 } from '../src/utf8.js';
import { runMcpServer } from '../src/mcp.js';

enableUtf8();
await runMcpServer();
