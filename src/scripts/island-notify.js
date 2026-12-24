#!/usr/bin/env node
'use strict';

// 通用灵动岛通知 CLI & AI Hook 适配器
// 用法 1（Hook 模式）：node island-notify.js --hook codex   （从 stdin 读取 JSON）
// 用法 2（CLI 模式）： node island-notify.js codex "构建完成" "耗时 12s" --status=success

const http = require('node:http');
const path = require('node:path');
const { resolveHost } = require('../main/notifications');
const { buildHook } = require('./hook-event');

const PORT = Number(process.env.AGENTNOTCH_PORT) || 43821;
const HOST = '127.0.0.1';

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    const chunks = [];
    const finish = () => resolve(Buffer.concat(chunks).toString('utf8'));
    const timer = setTimeout(finish, 400);
    timer.unref();
    process.stdin.on('data', (chunk) => chunks.push(chunk));
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function postJson(endpointPath, data) {
  return new Promise((resolve) => {
    const body = JSON.stringify(data);
    const req = http.request(
      {
        hostname: HOST,
        port: PORT,
        path: endpointPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 2500,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      }
    );
    req.on('error', () => resolve(0));
    req.on('timeout', () => {
      req.destroy();
      resolve(0);
    });
    req.end(body);
  });
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = 'true';
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));

  if (flags.hook) {
    const declaredSource = String(flags.hook).toLowerCase().replace(/[^a-z0-9-]/g, '') || 'custom';
    const raw = (await readStdin()).trim();
    let payload = {};
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch (error) {
      payload = {};
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

    const notification = buildHook(declaredSource, payload);
    if (notification) await postJson('/notify/' + notification.hostApp, notification);
    return;
  }

  const source = (positional[0] || flags.source || 'custom').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'custom';
  const title = positional[1] || flags.title || '';
  const detail = positional[2] || flags.detail || '';
  const cwd = flags.cwd || process.cwd();
  const project = flags.project || path.basename(path.normalize(cwd));

  const hostApp = resolveHost(source, {app: flags.app, hostApp: flags.host}, process.env);
  await postJson(`/notify/${source}`, {
    hostApp, engine: source,
    title,
    detail,
    status: flags.status || 'success',
    project,
    cwd,
    app: flags.app || '',
    durationMs: flags.duration ? Number(flags.duration) : undefined,
  });
}

module.exports = { postJson };
if (require.main === module) main().then(() => process.exit(0), () => process.exit(0));
