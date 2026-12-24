'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../src/main/store');
const { navigationLayout } = require('../src/renderer/topbar');

const all = ['todo','clip','notes','commands','recordings'];
const wide = value => navigationLayout(value,1032,185);
assert.deepEqual(wide().visible,all);
assert.deepEqual(wide(null).visible,all);
assert.deepEqual(wide([]).overflow,all);
assert.deepEqual(wide(['notes','home','notes','bogus','recordings']).selected,['notes','recordings']);
assert.deepEqual(navigationLayout(all,812,185).visible,['todo','clip']);
assert.deepEqual(navigationLayout(['commands','recordings'],812,185).visible,['commands','recordings']);
for (let mask=0;mask<32;mask++) {
  const prefs = all.filter((_,i)=>mask & (1<<i));
  for (const width of [752,812,902,1032]) for (const notch of [0,185,230]) {
    const {selected,visible,overflow,deferred} = navigationLayout(prefs,width,notch);
    assert.deepEqual(selected,prefs);
    assert.deepEqual([...visible,...deferred],prefs);
    assert.deepEqual([...visible,...overflow].sort(),[...all].sort());
    assert(46 + 50 * visible.length + (overflow.length ? 66 : 0) <= (width-notch)/2 - 6);
  }
  assert.deepEqual(wide(prefs).visible,prefs);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agentnotch-navbar-'));
try {
  const file = path.join(dir,'settings.json');
  for (const navigationTabs of [['notes','recordings'],[],all]) {
    const store = createStore(file);
    store.update({settings:{navigationTabs}});
    store.update({settings:{timerDefaultMinutes:25},bentoHidden:['notes']});
    assert.deepEqual(createStore(file).getState().settings.navigationTabs,navigationTabs);
  }
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
console.log('Topbar layout and persistence tests passed');
