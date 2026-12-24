'use strict';

// Compare raw durations before rounding a label. Both views use the same absolute instant.
function dueInfo(dueAt, now = Date.now(), mode = 'auto', switchHours = 10) {
  const hour = 3600000;
  const delta = dueAt - now;
  if (delta <= 0) {
    const elapsed = Math.floor(-delta/60000);
    const past = elapsed >= 1440 ? Math.floor(elapsed/1440)+' 天'
      : elapsed >= 60 ? Math.floor(elapsed/60)+' 小时' : elapsed+' 分钟';
    return {text:elapsed ? '逾期 ' + past : '已到期', tone:'late', face:'late'};
  }
  const tone = delta > 24*hour ? 'normal' : 'soon';
  const threshold = switchHours === 5 ? 5 : 10;
  if (mode === 'clock' || (mode !== 'hours' && delta <= threshold*hour)) {
    const seconds = Math.ceil(delta/1000);
    const parts = [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60];
    return {text:parts.map(p => String(p).padStart(2,'0')).join(':'),tone,face:'clock'};
  }
  const text = delta >= hour ? '约 ' + Math.round(delta/hour) + ' 小时'
    : '剩 ' + Math.ceil(delta/60000) + ' 分钟';
  return {text,tone,face:'hours'};
}
if (typeof module !== 'undefined') module.exports = { dueInfo };
