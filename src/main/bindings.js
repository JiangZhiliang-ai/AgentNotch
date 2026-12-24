'use strict';

const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const target = '/Applications/AgentNotch.app/Contents/Resources/app/scripts/';
const scriptPath = /\/Applications\/[\p{L}\p{N} ._()-]{1,100}\.app\/Contents\/Resources\/(?:app\/)?(?:src\/)?scripts\/(island-notify|codex-notify-bridge)\.js(?=$|[\s"'\\,\]])/gu;

function inspectBindings(files) {
  const plan = {oldCount:0,newCount:0,paths:[],updates:[]};
  const paths = new Set();
  for (const file of files) {
    try {
      if (!fs.lstatSync(file).isFile()) continue;
      const original = fs.readFileSync(file,'utf8');
      const next = original.replace(scriptPath,(full,name) => {
        const to = target + name + '.js';
        if (full === to) { plan.newCount++; return full; }
        paths.add(full);
        plan.oldCount++;
        return to;
      });
      if (original !== next) plan.updates.push({file,original,next});
    } catch { /* Not installed or not readable. */ }
  }
  plan.paths = Array.from(paths);
  return plan;
}

function migrateBindings(plan) {
  let changed=0, failed=0;
  for (const {file,original,next} of plan.updates) {
    const tmp = file + '.' + randomUUID();
    try {
      if (!fs.lstatSync(file).isFile() || fs.readFileSync(file,'utf8') !== original) throw Error('Changed');
      fs.writeFileSync(tmp,next,{flag:'wx',mode:0o600});
      fs.writeFileSync(file+'.bak-agentnotch',original,{flag:'wx',mode:0o600});
      if (!fs.lstatSync(file).isFile() || fs.readFileSync(file,'utf8') !== original) throw Error('Changed');
      fs.renameSync(tmp,file);
      changed++;
    } catch {
      failed++;
      try { fs.unlinkSync(tmp); } catch {}
    }
  }
  return {changed,failed};
}
module.exports = {inspectBindings,migrateBindings};
