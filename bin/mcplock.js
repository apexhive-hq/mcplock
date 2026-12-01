#!/usr/bin/env node
import { runCli } from '../src/cli.js';

const code = await runCli(process.argv);
if (Number.isInteger(code)) process.exit(code);
