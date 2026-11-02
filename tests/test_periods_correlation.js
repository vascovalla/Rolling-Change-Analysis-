const assert = require('node:assert/strict');
const { test } = require('node:test');
const { shifted, rolling, rollingCorrelation, validateCorrelationSeries } = require('../static/rolling-change.js');

test('custom calendar periods use the prior available close and month-end clamping', () => {
  assert.equal(shifted('2026-03-31', '5d'), '2026-03-26');
  assert.equal(shifted('2026-03-31', '2w'), '2026-03-17');
  assert.equal(shifted('2026-03-31', '5m'), '2025-10-31');
  assert.equal(shifted('2026-02-28', '2y'), '2024-02-28');
  assert.deepEqual(rolling([{date:'2026-03-25',value:100},{date:'2026-03-31',value:110}], '5d', 'abs'), [null,10]);
  for (const value of ['0d', '-1d', '1.5d', '5000d', 'custom']) assert.throws(() => shifted('2026-03-31', value));
});

function prices(returns, start = 100) {
  let value = start;
  return [0, ...returns].map((change, i) => {
    if (i) value *= 1 + change;
    return {date: new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10), value};
  });
}
test('correlation uses trailing paired returns, complete windows and no future prices', () => {
  const left = prices([.01,.03,.02,.04,.01]), right = prices([.02,.06,.04,.08,.02]);
  const result = rollingCorrelation(left,right,3);
  assert.deepEqual(result.slice(0,3).map(r=>r.value), [null,null,null]);
  assert.ok(Math.abs(result[3].value - 1) < 1e-10);
  assert.deepEqual(rollingCorrelation(left.slice(0,4),right.slice(0,4),3), result.slice(0,4));
  assert.ok(Math.abs(rollingCorrelation(left,prices([-.01,-.03,-.02,-.04,-.01]),3)[3].value + 1) < 1e-10);
  assert.ok(rollingCorrelation(left,prices([0,0,0,0,0]),3).every(r=>r.value === null));
  assert.ok(rollingCorrelation(left,prices([.01,.01,.01,.01,.01]),3).every(r=>r.value === null));
  assert.ok(rollingCorrelation(left,[...right.slice(0,2),{...right[2],value:0},...right.slice(3)],3).slice(3).every(r=>r.value === null));
  assert.throws(()=>rollingCorrelation(left,right,1));
});
test('correlation aligns shared closes and does not invent holiday prices', () => {
  const a = prices([.01,.03,.02,.04]);
  const b = a.filter((_,i)=>i!==2);
  const result = rollingCorrelation(a,b,2);
  assert.deepEqual(result.map(r=>r.date), b.map(r=>r.date));
  assert.ok(Math.abs(result[2].value - 1) < 1e-10);
  // Independent worked example: returns [1,2,3]% versus [1,3,2]% => r = 0.5.
  assert.ok(Math.abs(rollingCorrelation(prices([.01,.02,.03]),prices([.01,.03,.02]),3).at(-1).value - .5) < 1e-10);
});
test('long constant-return histories remain undefined despite floating-point rounding', () => {
  const constant = prices(Array(1000).fill(.01));
  const varying = prices(Array.from({length:1000},(_,i)=>(i%3)*.01));
  assert.ok(rollingCorrelation(constant,varying,60).every(row=>row.value===null));
});
test('only explicitly configured, distinct, selected correlation pairs are valid', () => {
  const selected=['A Index','B Index','C Index'];
  assert.deepEqual(validateCorrelationSeries([],selected),[]);
  const rows=validateCorrelationSeries([
    {left:'A Index',right:'B Index'},
    {left:'B Index',right:'A Index'},
    {left:'C Index',right:'C Index'},
    {left:'A Index',right:''},
    {left:'A Index',right:'MISSING Index'},
    {left:'C Index',right:'B Index'},
  ],selected);
  assert.equal(rows.filter(row=>!row.error).length,2);
  assert.match(rows[1].error,/already/);
  assert.match(rows[2].error,/different/);
  assert.match(rows[3].error,/two tickers/);
  assert.match(rows[4].error,/main ticker list/);
  assert.equal(rows[0].key,JSON.stringify(['A Index','B Index']));
});
