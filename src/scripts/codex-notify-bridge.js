#!/usr/bin/env node
'use strict';

const { buildHook } = require('./hook-event');
const { postJson } = require('./island-notify');

async function main() {
  for (const arg of process.argv.slice(2).reverse()) {
    if (!arg.trim().startsWith('{')) continue;
    const item = buildHook('codex', JSON.parse(arg), process.env, undefined, 'bridge');
    if (item) await postJson('/notify/' + item.hostApp, item);
    return;
  }
}
main().catch(() => {});
