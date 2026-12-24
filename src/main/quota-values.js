'use strict';

const fs = require('node:fs');
const path = require('node:path');
const TTL = 135000; // Three 45-second polling intervals.
const BALANCE_REFERENCE = 100;

function numeric(value) {
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  return Number.isFinite(value) ? value : null;
}

function remaining(used) {
  const n = numeric(used);
  return n === null || n < 0 || n > 100 ? null : 100 - n;
}

function millis(value) {
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  return Date.parse(value);
}

function fresh(updatedAt, resetsAt, now = Date.now()) {
  const time = millis(updatedAt);
  return time <= now + 5000 && now - time < TTL && (!resetsAt || millis(resetsAt) > now);
}

function normalizeEntry(provider, usage) {
  const extra = Array.isArray(usage.extraRateWindows) ? usage.extraRateWindows : [];
  return {
    provider, updatedAt: usage.updatedAt ?? Date.now(),
    primary: usage.primary, secondary: usage.secondary,
    usageRows: extra.filter(Boolean).map(row => ({
      id: String(row.id || ''), title: String(row.title || ''),
      percentLeft: row.usageKnown === false ? null : remaining(row.window?.usedPercent),
      window: row.window,
    })),
  };
}

function selectWindow(entry, row, now = Date.now()) {
  if (!row || !Number.isFinite(row.percentLeft) || row.percentLeft < 0 || row.percentLeft > 100) return null;
  const resetsAt = row.window?.resetsAt;
  if (!fresh(entry.updatedAt, resetsAt, now)) return null;
  return { percentLeft: Math.round(row.percentLeft), resetsAt, updatedAt: entry.updatedAt };
}

function grokQuota(entry, now) {
  if (entry?.provider !== 'cursor') return null;
  // Do not substitute Cursor's overall budget or other Grok models.
  const rows = entry.usageRows || [];
  const row = rows.find(r => r.id === 'cursor-grok-bot') ||
    rows.find(r => r.id !== 'primary' && /^(?:grok[-_ ]?bot)$/i.test(r.title.trim()));
  return selectWindow(entry, row, now);
}

// Keep both clocks. The compact island uses the short window when available.
function quotaPair(fiveHour, weekly, now = Date.now()) {
  const valid = w => w && Number.isFinite(w.percentLeft) && w.percentLeft >= 0 &&
    w.percentLeft <= 100 && (!w.resetsAt || millis(w.resetsAt) > now) ? w : null;
  fiveHour = valid(fiveHour);
  weekly = valid(weekly);
  if (!fiveHour && !weekly) return null;
  return {
    ...(fiveHour || weekly), fiveHour, weekly,
    weeklyLeft: weekly?.percentLeft ?? null, weeklyResetsAt: weekly?.resetsAt ?? null,
    subText: fiveHour ? '5小时剩余' : '7天剩余',
  };
}

function antigravityQuota(entry, now = Date.now()) {
  const rows = entry?.usageRows || [];
  // Pair by complete model-group prefix, never by array position.
  const anchor = rows.find(r => /gemini-5h$/i.test(r.id)) ||
    rows.find(r => /gemini-weekly$/i.test(r.id)) ||
    rows.find(r => /-5h$/i.test(r.id) || /5-hour/i.test(r.title)) ||
    rows.find(r => /-weekly$/i.test(r.id));
  if (!anchor) return null;
  const prefix = anchor.id.toLowerCase().replace(/-(5h|weekly)$/, '');
  const sibling = suffix => rows.find(r => r.id.toLowerCase() === prefix + suffix);
  const short = sibling('-5h') || (!/-weekly$/i.test(anchor.id) && anchor);
  const pair = quotaPair(selectWindow(entry, short, now), selectWindow(entry, sibling('-weekly'), now), now);
  if (!pair) return null;
  const group = /gemini/i.test(anchor.id + anchor.title) ? 'Gemini' :
    /3p-|claude/i.test(anchor.id + anchor.title) ? 'Claude/GPT' : '';
  return { ...pair, group };
}

function readBalance(home, now = Date.now()) {
  const file = path.join(home, '.dsh', '.dshw-usage.json');
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const modified = fs.fstatSync(fd).mtimeMs;
    const data = JSON.parse(fs.readFileSync(fd, 'utf8'));
    const value = numeric(data?.lastBalance);
    if (value === null) return null;
    const book = data.accounting?.books?.[data.accounting.active];
    const observed = millis(book?.lastAt);
    const useObservation = Number.isFinite(observed) && observed > 0 && observed <= now + 5000;
    return balanceCard(value, book?.currency === 'USD' ? 'USD' : 'CNY',
      useObservation ? observed : modified, now, useObservation ? 'Harness 余额观测' : 'Harness 文件修改');
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function balanceCard(value, currency, updatedAt, now, origin) {
  const amount = value.toFixed(2);
  const date = new Date(updatedAt);
  const pad = n => String(n).padStart(2, '0');
  const stamp = pad(date.getMonth()+1) + '/' + pad(date.getDate()) + ' ' +
    pad(date.getHours()) + ':' + pad(date.getMinutes());
  const stale = !fresh(updatedAt, null, now);
  const cny = currency === 'CNY';
  const percentLeft = cny ? Math.max(0, Math.min(100, Number(amount) * (100 / BALANCE_REFERENCE))) : null;
  return {
    valueText: (cny ? '¥' : '$') + amount, updatedAt, stale, percentLeft,
    subText: cny ? percentLeft + '% · ¥' + BALANCE_REFERENCE + ' 满格' : '美元余额',
    resetText: '截至 ' + stamp,
    sourceStatus: (origin === '官方 API' ? origin : '本地余额') + (stale ? '待更新' : ''),
    sourceDesc: origin + '时间 ' + date.toLocaleString('zh-CN') +
      (cny ? '，每 1 元对应 1%，满格参考值为 100 元' : '，美元不换算人民币比例'),
  };
}

module.exports = { quotaPair, remaining, fresh, normalizeEntry, grokQuota, antigravityQuota, readBalance, balanceCard };
