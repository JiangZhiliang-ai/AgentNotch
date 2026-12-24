'use strict';
const assert = require('node:assert/strict');
const B = require('../src/renderer/board');
const start = B.preset('均衡');
assert.equal(B.names.length,5);
assert(!B.valid([]));
assert(!B.valid(start.map(t=>({...t,id:'notes'}))));
assert(!B.valid(start.map(t=>({...t,y:0}))));
assert.deepEqual(B.migrate(['notes','clip'],{notes:{column:0,row:0,width:6,height:4},clip:{column:6,row:0,width:6,height:4}},{}),
  B.balanced(['notes','clip']));
const fine = B.resize(start,'notes',1,1);
assert.deepEqual(fine.map(v=>[v.w,v.h]),[[9,7],[7,7],[8,6],[8,5],[8,5],[8,6]]);
assert.deepEqual(B.resize(start,'notes',1,0).slice(2),start.slice(2));
assert.equal(B.resize(start,'notes',-100,0)[0].w,4);
assert.equal(B.resize(start,'recorder',1,1)[5].w,9);
const swapped = B.drop(fine,'notes','recorder','center');
assert.deepEqual(swapped[5],{...fine[5],id:'notes'});
for (const name of B.names) {
  const tiles = B.preset(name);
  assert(B.valid(tiles));
  for (const a of B.ids) {
    assert(B.valid(B.cycle(tiles,a)));
    assert(B.valid(B.toggle(B.toggle(tiles,a),a)));
    for (const b of B.ids.filter(id=>id!==a)) {
      for (const side of ['top','bottom','left','right']) {
        const v = B.drop(tiles,a,b,side);
        assert(B.valid(v) && v.length === 6);
        const x = v.find(t=>t.id===a), y = v.find(t=>t.id===b);
        assert({top:x.y+x.h===y.y,bottom:y.y+y.h===x.y,left:x.x+x.w===y.x,right:y.x+y.w===x.x}[side]);
      }
    }
  }
}
let seed = 127;
const rnd = max => (seed=seed*16807%2147483647)%max;
let ts = start;
for (let i=0;i<10000;i++) {
  const a=ts[rnd(ts.length)].id, b=ts[rnd(ts.length)].id;
  switch (rnd(4)) {
    case 0: ts = B.resize(ts,a,rnd(50)-25,rnd(26)-13);break;
    case 1: ts = B.toggle(ts,B.ids[rnd(6)]);break;
    case 2: ts = B.cycle(ts,a);break;
    case 3: ts = B.drop(ts,a,b,['top','bottom','left','right','center'][rnd(5)]);break;
  }
  assert(B.valid(ts),'invalid at step '+i);
}
console.log('Board presets, linked resizing, edge insertion and 10000 layout operations passed');
