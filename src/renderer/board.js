'use strict';

const Board = (() => {
  const cols = 24, rows = 12;
  const ids = ['todo','clip','notes','timer','recorder','commands'];
  const presets = {
    均衡: [['notes',0,0,8,6],['timer',8,0,8,6],['todo',16,0,8,6],['commands',0,6,8,6],['clip',8,6,8,6],['recorder',16,6,8,6]],
    写作: [['notes',0,0,12,12],['clip',12,0,7,7],['timer',19,0,5,7],['commands',12,7,4,5],['todo',16,7,4,5],['recorder',20,7,4,5]],
    项目管理: [['todo',0,0,10,12],['timer',10,0,8,7],['notes',18,0,6,7],['commands',10,7,5,5],['clip',15,7,5,5],['recorder',20,7,4,5]],
    资料整理: [['clip',0,0,9,12],['notes',9,0,10,8],['commands',9,8,10,4],['todo',19,0,5,5],['timer',19,5,5,4],['recorder',19,9,5,3]],
    会议: [['recorder',0,0,8,8],['notes',8,0,9,8],['todo',17,0,7,8],['timer',0,8,8,4],['commands',8,8,9,4],['clip',17,8,7,4]],
  };
  const tile = (id,x,y,w,h) => ({id,x,y,w,h});
  const preset = name => presets[name].map(args => tile(...args));
  const overlap = (a,w,b,v) => a < b+v && b < a+w;
  function valid(ts) {
    return Array.isArray(ts) && ts.length <= ids.length && ts.every((t,i) =>
      t && ids.includes(t.id) && [t.x,t.y,t.w,t.h].every(Number.isInteger) &&
      t.x >= 0 && t.y >= 0 && t.w >= 4 && t.h >= 3 && t.x+t.w <= cols && t.y+t.h <= rows &&
      ts.slice(0,i).every(b => b.id !== t.id && !(overlap(t.x,t.w,b.x,b.w) && overlap(t.y,t.h,b.y,b.h)))
    ) && ts.reduce((n,t) => n+t.w*t.h,0) === cols*rows;
  }

  function balanced(order) {
    const top = order.length <= 3 ? order.length : Math.ceil(order.length/2);
    const h = order.length === top ? rows : rows/2;
    return order.map((id,i) => {
      const w = cols/(i < top ? top : order.length-top);
      return tile(id,(i < top ? i : i-top)*w,i < top ? 0 : h,w,h);
    });
  }

  // Reproduce the previous dense auto-placement when manual spans were saved.
  function migrate(order, placements, flow) {
    if (!order.length) return balanced(ids);
    const custom = order.some(id => flow?.[id]);
    const ts = [];
    for (const id of order) {
      const p = placements[id];
      if (!custom) {
        ts.push(tile(id,p.column*2,p.row*3,p.width*2,p.height*3));
        continue;
      }
      const w = 2*Math.max(2,Math.min(12,Number(flow[id]?.cols)||p.width));
      const h = 3*Math.max(1,Math.min(4,Number(flow[id]?.rows)||p.height));
      outer: for (let y=0;y+h<=rows;y+=3) {
        for (let x=0;x+w<=cols;x+=2) {
          if (ts.every(b => !overlap(b.x,b.w,x,w) || !overlap(b.y,b.h,y,h))) {
            ts.push(tile(id,x,y,w,h));
            break outer;
          }
        }
      }
    }
    if (ts.length !== order.length || !valid(ts)) return balanced(order);
    return ts;
  }

  // Move a connected seam only. Two boundaries that merely meet at a corner are independent.
  const axes = { x:['x','w','y','h',4,cols], y:['y','h','x','w',3,rows] };
  function shift(ts,id,axis,delta,leading) {
    const [a,d,b,s,min,max] = axes[axis];
    const t = ts.find(v => v.id === id);
    const line = t[a]+(leading ? 0 : t[d]);
    if (!delta || line === 0 || line === max) return ts;
    const group = new Set([t]);
    for (const u of group) {
      for (const v of ts) {
        if ((v[a] === line || v[a]+v[d] === line) && overlap(u[b],u[s],v[b],v[s])) group.add(v);
      }
    }
    for (const v of group) {
      delta = v[a] === line ? Math.min(delta,v[d]-min) : Math.max(delta,min-v[d]);
    }
    return ts.map(v => !group.has(v) ? v : v[a] === line
      ? {...v,[a]:v[a]+delta,[d]:v[d]-delta} : {...v,[d]:v[d]+delta});
  }
  function resize(ts,id,dw,dh) {
    for (const [axis,delta] of [['x',dw],['y',dh]]) {
      const [a,d,,,,max] = axes[axis];
      const v = ts.find(t => t.id === id);
      const leading = v[a]+v[d] === max;
      ts = shift(ts,id,axis,leading ? -delta : delta,leading);
    }
    return ts;
  }

  function remove(ts,id) {
    const t = ts.find(v => v.id === id);
    const rest = ts.filter(v => v !== t);
    if (!t || !rest.length) return ts;
    for (const [a,d,b,s] of Object.values(axes)) {
      for (const before of [true,false]) {
        const next = rest.map(v => {
          const adjacent = before ? v[a]+v[d] === t[a] : v[a] === t[a]+t[d];
          if (!adjacent || v[b] < t[b] || v[b]+v[s] > t[b]+t[s]) return v;
          return {...v,[a]:before ? v[a] : t[a],[d]:v[d]+t[d]};
        });
        if (valid(next)) return next;
      }
    }
    return balanced(rest.map(v => v.id));
  }

  function insert(ts,id,target,side) {
    const axis = ['left','right'].includes(side) ? 'x' : 'y';
    const [a,d,,,min] = axes[axis];
    const before = ['left','top'].includes(side);
    const find = () => ts.find(v => v.id === target);
    if (find()[d] < min*2) ts = shift(ts,target,axis,min*2-find()[d],false);
    if (find()[d] < min*2) ts = shift(ts,target,axis,find()[d]-min*2,true);
    if (find()[d] < min*2) ts = balanced(ts.map(v => v.id));
    const v = find();
    const size = Math.floor(v[d]/2);
    const first = {...v,id:before ? id : target,[d]:size};
    const last = {...v,id:before ? target : id,[a]:v[a]+size,[d]:v[d]-size};
    return ts.flatMap(t => t === v ? [first,last] : [t]);
  }
  function drop(ts,id,target,side) {
    if (id === target || !target) return ts;
    if (side === 'center') return ts.map(v => ({...v,id:v.id === id ? target : v.id === target ? id : v.id}));
    return insert(remove(ts,id),id,target,side);
  }
  function toggle(ts,id) {
    if (ts.some(v => v.id === id)) return remove(ts,id);
    const big = ts.reduce((a,b) => a.w*a.h > b.w*b.h ? a : b);
    return insert(ts,id,big.id,big.w>=8 && big.w>=big.h ? 'right' : 'bottom');
  }
  function cycle(ts,id) {
    const v = ts.find(t => t.id === id);
    const sizes = [[4,4],[8,6],[12,9]];
    const start = v.w*v.h < 40 ? 1 : v.w*v.h < 80 ? 2 : 0;
    for (let i=0;i<3;i++) {
      const [w,h] = sizes[(start+i)%3];
      const next = resize(ts,id,w-v.w,h-v.h);
      const u = next.find(t => t.id === id);
      if (u.w !== v.w || u.h !== v.h) return next;
    }
    return ts;
  }
  return {cols,rows,ids,names:Object.keys(presets),preset,valid,balanced,migrate,resize,drop,toggle,cycle};
})();
if (typeof module !== 'undefined') module.exports = Board;
