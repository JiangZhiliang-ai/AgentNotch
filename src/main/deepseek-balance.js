'use strict';

const { createKeys } = require('./organizer');
const { balanceCard } = require('./quota-values');

const endpoint = 'https://api.deepseek.com/user/balance';

async function query(key, transport, signal) {
  try {
    const response = await transport(endpoint, {
      method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit', signal,
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
    });
    if ([401, 403].includes(response.status)) return {error:'密钥无效或无权查询余额'};
    if (response.status === 429) return {error:'查询过于频繁，请稍后重试'};
    if (!response.ok) return {error:'官方服务暂不可用'};
    const body = await response.json().catch(() => null);
    const rows = Array.isArray(body?.balance_infos) ? body.balance_infos : [];
    const row = rows.find(r => r?.currency === 'CNY') || rows.find(r => r?.currency === 'USD');
    const total = row?.total_balance;
    if (typeof body?.is_available !== 'boolean' || typeof total !== 'string' ||
        !/^-?\d+(?:\.\d+)?$/.test(total) || !Number.isFinite(Number(total))) {
      return {error:'未取得有效余额'};
    }
    return {value:Number(total), currency:row.currency, available:body.is_available};
  } catch {
    return {error:signal.aborted ? '查询超时，请重试' : '连接失败，请检查网络'};
  }
}

function createBalance(dir, safe, transport = fetch, now = Date.now) {
  const keys = createKeys(dir, safe, 'deepseek-balance.json');
  const organizer = createKeys(dir, safe);
  let direct = keys.exists();
  let snapshot, failure, pending, saving = false, lastAttempt = -Infinity;
  function card() {
    if (!direct) return null;
    if (!snapshot) return {
      direct:true, valueText:'--', percentLeft:null, subText:'官方 API', stale:true,
      resetText:failure ? '查询失败' : '等待查询', sourceStatus:'官方 API',
      sourceDesc:failure || '可在设置中手动刷新', error:failure,
    };
    const data = balanceCard(snapshot.value, snapshot.currency, snapshot.at, now(), '官方 API');
    if (!snapshot.available) data.sourceDesc += '，账户当前不可用于 API 调用';
    return {...data, direct:true};
  }
  function refresh(force = false) {
    if (pending) return pending;
    const elapsed = now() - lastAttempt;
    if (!direct || saving || (!force && elapsed >= 0 && elapsed < 3000)) return Promise.resolve();
    lastAttempt = now();
    const request = (async () => {
      let key;
      try { key = keys.resolve().key; }
      catch { return {error:'无法读取密钥，请重新设置'}; }
      return query(key, transport, AbortSignal.timeout(9000));
    })();
    // An old account's late response must never replace a newly verified balance.
    const current = request.then(result => {
      if (pending !== current) return;
      failure = result.error;
      snapshot = failure ? null : {...result, at:now()};
      pending = null;
    });
    pending = current;
    return current;
  }
  async function configure(input) {
    if (!input) return {direct, canReuse:organizer.exists()};
    if (saving) return {error:'正在验证，请稍候'};
    if (input.op === 'refresh') {
      if (!direct) return {error:'请先启用余额直连'};
      await refresh(true);
      return {direct, error:failure, amount:card()?.valueText};
    }
    saving = true;
    try {
      if (input.op === 'local') {
        keys.save({remove:true});
        direct = false;
        pending = snapshot = failure = null;
        return {direct};
      }
      if (input.op !== 'enable') return {error:'未知操作'};
      let key;
      try {
        if (input.reuse === true) key = organizer.resolve().key;
        else if (typeof input.key === 'string' && input.key.trim()) key = keys.resolve({key:input.key}).key;
      } catch { return {error:input.reuse ? '智能整理密钥不可用，请手动输入' : '请检查 API Key 格式'}; }
      if (!key) return {error:'请填写 DeepSeek API Key'};
      const result = await query(key, transport, AbortSignal.timeout(9000));
      if (result.error) return result;
      const saved = keys.save({key});
      if (saved.error) return saved;
      direct = true;
      pending = failure = null;
      lastAttempt = now();
      snapshot = {...result, at:lastAttempt};
      return {direct, amount:card().valueText};
    } catch { return {error:'无法保存设置，请检查钥匙串和磁盘空间'}; }
    finally { saving = false; }
  }
  return {card, refresh, configure};
}

module.exports = {createBalance};
