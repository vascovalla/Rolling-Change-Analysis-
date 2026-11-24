const assert = require('node:assert/strict');
const { test } = require('node:test');
const { shifted, rolling, rollingCorrelation, correlationSummary, correlationWindowSpecs, correlationPairs } = require('../static/rolling-change.js');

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

test('correlation summary ranks actual dated readings within the selected history', () => {
  const left = prices(Array.from({length:220},(_,i)=>(i%7-2)*.003));
  const right = prices(Array.from({length:220},(_,i)=>(i%11-4)*.002));
  const from=left[150].date, to=left[200].date;
  const result=correlationSummary(left,right,from,to);
  assert.deepEqual(result.map(p=>p.days),[21,63,126]);
  for (const period of result) {
    const expected=rollingCorrelation(left,right,period.days).filter(r=>r.date>=from && r.date<=to);
    const sample=expected.filter(r=>r.value!==null), latest=expected.at(-1);
    const ranked=v=>Number(v.toFixed(12));
    const less=sample.filter(r=>ranked(r.value)<ranked(latest.value)).length;
    const equal=sample.filter(r=>ranked(r.value)===ranked(latest.value)).length;
    assert.equal(period.latest,latest.value);
    assert.equal(period.date,to);
    assert.equal(period.count,sample.length);
    assert.equal(period.sampleFrom,sample[0].date);
    assert.equal(period.sampleTo,sample.at(-1).date);
    assert.equal(period.percentile,100*(less+(equal-1)/2)/(sample.length-1));
  }
  assert.deepEqual(correlationSummary(left.slice(0,201),right.slice(0,201),from,to),result,'future data does not affect summary');
  const single=correlationSummary(left,right,to,to)[0];
  assert.equal(single.percentile,null,'one reading cannot establish a percentile');
  assert.equal(single.count,1);
  assert.ok(correlationSummary(left,prices(Array(220).fill(0)),from,to).every(p=>p.latest===null && p.percentile===null && p.count===0),'constant-return windows remain undefined');
  assert.ok(correlationSummary([],right,from,to).every(p=>p.date===null && p.sampleFrom===null),'empty pairs have no invented as-of date');
});

test('identical perfect correlations tie despite floating-point rounding', () => {
  const left=prices(Array.from({length:300},(_,i)=>(i%7-2)*.003));
  const right=left.map(row=>({...row,value:row.value*.01}));
  assert.ok(correlationSummary(left,right,left[150].date,left.at(-1).date).every(period=>period.percentile===50));
});

test('summary windows support day, week, month and year inputs', () => {
  assert.deepEqual(correlationWindowSpecs('d',[1,3,6]),[{label:'1D',days:1},{label:'3D',days:3},{label:'6D',days:6}]);
  assert.deepEqual(correlationWindowSpecs('w',[1,3,6]).map(w=>w.days),[5,15,30]);
  assert.deepEqual(correlationWindowSpecs('m',[2,4,9]).map(w=>w.days),[42,84,189]);
  assert.deepEqual(correlationWindowSpecs('y',[1,3,6]).map(w=>w.days),[252,756,1512]);
  for(const counts of [[0,3,6],[1.5,3,6],[1,3,Infinity],[1,3]]) assert.throws(()=>correlationWindowSpecs('m',counts));
  assert.throws(()=>correlationWindowSpecs('y',[1,3,8]));
  const a=prices(Array.from({length:1800},(_,i)=>(i%7-2)*.003));
  const b=a.map(row=>({...row,value:row.value*2}));
  const results=correlationSummary(a,b,a[1600].date,a.at(-1).date,[1,756,1512]);
  assert.equal(results[0].latest,null,'one paired return cannot define Pearson correlation');
  assert.equal(results[0].count,0);
  assert.ok(Math.abs(results[1].latest-1)<1e-10 && Math.abs(results[2].latest-1)<1e-10,'three and six year windows can be calculated');
});

test('correlation pairs use one selected main asset',()=>{
  assert.deepEqual(correlationPairs(['A','B','C']),[{left:'A',right:'B'},{left:'A',right:'C'}]);
  assert.deepEqual(correlationPairs(['A','B','C'],'B'),[{left:'B',right:'A'},{left:'B',right:'C'}]);
  assert.deepEqual(correlationPairs(['A','C'],'B'),[{left:'A',right:'C'}],'removed main falls back to the first asset');
  assert.deepEqual(correlationPairs(['A'],'A'),[]);
  assert.deepEqual(correlationPairs([],null),[]);
});
