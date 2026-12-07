#!/usr/bin/env node
// Thesis MCP server over stdio. Stdout carries protocol messages only, so anything else goes to stderr.
import { serve } from "../src/mcp.mjs";

console.log = console.error;
serve(process.stdin, process.stdout);
