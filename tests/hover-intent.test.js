'use strict';
const assert = require('node:assert/strict');
const gate = require('../src/main/hover-intent').createHoverIntent();
for (const y of [0,-800]) {
  const display = {bounds:{x:100,y,width:1400},workArea:{y:y+37}};
  const center = {x:800,y:y+30}, away = {x:930,y:y+30};
  gate.dismiss(center,display);
  for(let i=0;i<50;i++) assert.equal(gate.poll(center,display,i*110),false);
  assert.equal(gate.poll({...center,y:y+42},display,5600),false);
  assert.equal(gate.poll(center,display,5900),false);
  assert.equal(gate.poll(away,display,6100),false);
  assert.equal(gate.poll(center,display,6200),false);
  assert.equal(gate.poll(away,display,6300),false);
  assert.equal(gate.poll(center,display,6500),false);
  assert.equal(gate.poll(center,display,6720),true);
  gate.dismiss(away,display);
  assert.equal(gate.poll(center,display,6900),false);
  assert.equal(gate.poll(center,display,7120),true);
}
console.log('Hover dismissal and re-entry passed');
