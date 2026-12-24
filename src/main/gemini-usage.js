'use strict';

const { quotaPair } = require('./quota-values');
const { createGeminiRoute } = require('./gemini-route');
const GEMINI_SIGNATURE = '2/5lDNmBrHIZkSoin7wYb4bP/STTnKMgWgTsrorauoKeg=';
const GEMINI_VARIABLES = JSON.stringify({
  includeUsageLimits: true,
  g1Request: { entrypoints: [
    'GEMINI_USAGE_SETTINGS_UPGRADE_BANNER',
    'GEMINI_USAGE_SETTINGS_AI_CREDITS_UPSELL_CARD',
    'GEMINI_USAGE_SETTINGS_UPGRADE_AND_CREDITS_BANNER',
  ] },
  workspaceRequest: { recommendationsForSurfaceRequests: [] },
});
const GEMINI_GRAPHQL_URL =
  `https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery` +
  `?query_signature=${encodeURIComponent(GEMINI_SIGNATURE)}&variables=${encodeURIComponent(GEMINI_VARIABLES)}`;

function windowLeft(used, reset) {
  if (!Number.isFinite(used) || used < 0) return null;
  return {
    percentLeft: Math.max(0, 100 - Math.round(used)),
    resetsAt: Number.isFinite(Date.parse(reset)) ? reset : null,
  };
}

function usage(fiveHour, weekly, source) {
  const pair = quotaPair(fiveHour, weekly);
  if (!pair) throw new Error('NO_WINDOWS');
  return { ...pair, source };
}

function parseGeminiUsage(text) {
  if (text.trimStart().startsWith('<')) throw new Error('HTML');
  let items;
  try { items = JSON.parse(text.trim().replace(/^\)\]\}'\s*/, '')); }
  catch { throw new Error('FORMAT'); }
  const result = Array.isArray(items) && items.find(x => x?.data && Object.hasOwn(x.data, 'viewer'));
  if (!result) throw new Error('FORMAT');
  if (result.data.viewer === null) throw new Error('AUTH');
  const viewer = result.data.viewer;
  const pools = viewer?.if_can_see_usage_limits?.rpcs?.getUsageInfo?.pools ?? viewer?.rpcs?.getUsageInfo?.pools;
  if (!pools && viewer?.if_can_see_usage_limits === null) throw new Error('NO_WINDOWS');
  return parsePools(pools, 'session');
}

function parsePools(pools, source) {
  if (!Array.isArray(pools)) throw new Error('FORMAT');
  function read(type) {
    const pool = pools.find(p => p?.poolType === type);
    if (!Number.isFinite(pool?.percentageUsed)) return null;
    return windowLeft(pool.percentageUsed * 100, pool.gxu?.windowRefreshesAt);
  }
  return usage(read('GXU_FIVE_HOURLY'), read('GXU_WEEKLY'), source);
}

// The signed-in /usage page embeds the same typed pools. Never execute its
// scripts, scrape arbitrary percentages or save its HTML.
function parseUsagePage(html) {
  const text = html.replace(/\\+"/g, '"');
  const marker = /"getUsageInfo"\s*:\s*\{/g;
  let match;
  while ((match = marker.exec(text))) {
    const start = marker.lastIndex - 1;
    let depth = 1, quoted = false;
    for (let i = start + 1; i < Math.min(text.length, start + 65536); i++) {
      const c = text[i];
      if (quoted && c === '\\') { i++; continue; }
      if (c === '"') quoted = !quoted;
      if (quoted) continue;
      if (c === '{') depth++;
      if (c !== '}' || --depth !== 0) continue;
      let info;
      try { info = JSON.parse(text.slice(start, i + 1)); } catch { break; }
      if (Array.isArray(info?.pools)) return parsePools(info.pools, 'usage-page');
      break;
    }
  }
  throw new Error('PAGE_FORMAT');
}

function parseGeminiCli(entry) {
  if (entry?.provider !== 'gemini') throw new Error('AUTH');
  const read = w => windowLeft(w?.usedPercent, w?.resetsAt);
  const windows = [entry.primary, entry.secondary].filter(Boolean);
  const find = (minutes, fallback) => windows.find(w => w.windowMinutes === minutes) ||
    (fallback?.windowMinutes == null ? fallback : null);
  return usage(read(find(300, entry.primary)), read(find(10080, entry.secondary)), 'cli');
}

async function requestUsage(partition, timeout) {
  let res;
  try {
    res = await partition.fetch(GEMINI_GRAPHQL_URL, {
      credentials: 'include', cache: 'no-store', redirect: 'manual',
      headers: { Accept: 'application/json', Referer: 'https://gemini.google.com/usage' },
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    // Electron may reject a manual redirect before returning a 3xx response.
    // Let verifiedUsage check /usage in the same partition, never the redirect URL.
    if (/^Redirect was cancel(?:l)?ed\.?$/i.test(err.message)) throw new Error('REDIRECT');
    throw err;
  }
  if (res.status < 400 && !res.ok) throw new Error('REDIRECT');
  if (!res.ok) throw new Error('HTTP_' + res.status);
  return parseGeminiUsage(await res.text());
}

async function requestPage(partition) {
  const page = await partition.fetch('https://gemini.google.com/usage', {
    credentials: 'include', cache: 'no-store', redirect: 'follow',
    headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(11000),
  });
  if (page.status === 401) throw new Error('AUTH');
  if (!page.ok) throw new Error('HTTP_' + page.status);
  if (page.url) {
    const dest = new URL(page.url);
    if (dest.origin === 'https://www.google.com' && dest.pathname.startsWith('/sorry/')) throw new Error('VERIFY');
    if (dest.hostname === 'accounts.google.com') throw new Error('AUTH');
    if (dest.origin !== 'https://gemini.google.com') throw new Error('REDIRECT');
  }
  return parseUsagePage(await page.text());
}

async function verifiedUsage(partition, timeout) {
  try {
    return await requestUsage(partition, timeout);
  } catch (err) {
    // A rejected query alone does not prove the user's session expired.
    // Never change accounts or retry a rate limit.
    if (!/^(HTTP_40[0134]|AUTH|HTML|REDIRECT|FORMAT)$/.test(err.message)) throw err;
    try {
      return { ...await requestPage(partition), recoveredFrom: err.message };
    } catch (pageError) {
      if (['HTTP_429', 'NO_WINDOWS', 'HTTP_403', 'VERIFY'].includes(pageError.message)) throw pageError;
      if (pageError.name === 'TimeoutError' || /net::ERR_/.test(pageError.message)) throw pageError;
      // ServiceLogin can renew a still valid session. Recheck once, with a
      // bounded delay, before asking the user to log in.
      await new Promise(resolve => setTimeout(resolve, 1500));
      try {
        return { ...await requestUsage(partition, 7000), recoveredFrom: err.message, retried: true };
      } catch (again) {
        if (pageError.message === 'AUTH' && /^(AUTH|HTTP_401|HTML|REDIRECT)$/.test(again.message)) {
          throw new Error('AUTH');
        }
        if (again.message === 'REDIRECT' && pageError.message === 'PAGE_FORMAT') throw new Error('FORMAT');
        throw again;
      }
    }
  }
}

// A short interruption may show an explicitly marked previous reading only
// within the same live session and never beyond a quota reset.
function geminiFailure(previous, error, now, login = false) {
  const code = /^(AUTH|VERIFY|NO_WINDOWS|FORMAT|HTML|REDIRECT|HTTP_\d+)$/.test(error.message) ? error.message
    : error.name === 'TimeoutError' ? 'TIMEOUT'
    : /net::ERR_TOO_MANY_REDIRECTS/.test(error.message) ? 'REDIRECT' : 'NETWORK';
  const status = ({
    TIMEOUT: '查询超时', VERIFY: '需要验证', REDIRECT: '跳转异常', AUTH: '请登录 Gemini', NO_WINDOWS: '暂无额度数据', FORMAT: '响应格式变化',
    HTTP_429: '请求过于频繁', NETWORK: '连接失败', HTTP_401: '验证失败', HTTP_403: '请求被拒',
  })[code] || '请求失败';
  const failure = { code, status, percentLeft: null, attemptedAt: now };
  if (code === 'NETWORK') {
    // Do not log raw exceptions, request URLs or session data.
    failure.reason = error.message?.match(/net::(ERR_[A-Z_]+)/)?.[1] || 'OTHER';
  }
  if (login || code === 'AUTH' || code === 'VERIFY' || code === 'NO_WINDOWS' || !Number.isFinite(previous?.percentLeft) ||
      previous.source === 'cli' || !Number.isFinite(previous.updatedAt) || now < previous.updatedAt ||
      now - previous.updatedAt >= 135000) return failure;
  const valid = previous.fiveHour || previous.weekly
    ? quotaPair(previous.fiveHour, previous.weekly, now)
    : Date.parse(previous.resetsAt) <= now ? null : previous;
  if (!valid) return failure;
  return { ...previous, ...valid, status, code, reason: failure.reason, stale: true, attemptedAt: now };
}

function createGeminiMonitor(system, partition, cli) {
  const route = createGeminiRoute(system, partition);
  let pending;
  async function read(login) {
    await route.prepare();
    const cookies = await partition.cookies.get({ url: 'https://gemini.google.com/' });
    if (!cookies.some(c => ['SID', '__Secure-1PSID', '__Secure-3PSID'].includes(c.name))) {
      if (login) throw new Error('AUTH');
      return parseGeminiCli(await cli());
    }
    try {
      return await verifiedUsage(partition, route.active ? 12000 : 6000);
    } catch (err) {
      if (err.name !== 'TimeoutError' && !/net::ERR_(TIMED_OUT|CONNECTION_|NAME_NOT_RESOLVED|TUNNEL_)/.test(err.message)) throw err;
      if (!await route.recover()) throw err;
      return verifiedUsage(partition, 12000);
    }
  }
  return {
    route,
    fetch(login = false) {
      if (!pending) pending = read(login).finally(() => { pending = null; });
      return pending;
    },
  };
}

module.exports = { geminiFailure, createGeminiMonitor, parseGeminiUsage, parseUsagePage, parseGeminiCli };
