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

test('summary correlates horizon returns across the selected sample and ranks equal-sized windows', () => {
  const left = [100,120,105,140,130,153,140,160].map((value,i)=>({date:'2026-01-0'+(i+1),value}));
  const right = [90,99,103,95,115,110,140,125].map((value,i)=>({date:left[i].date,value}));
  const from='2026-01-06', to='2026-01-08';
  for (const days of [1,3]) {
    const result=correlationSummary(left,right,from,to,[days])[0];
    const expected=[5,6,7].map(end=>{
      const x=[], y=[];
      for(let i=end-2;i<=end;i++) {
        x.push(left[i].value/left[i-days].value-1);
        y.push(right[i].value/right[i-days].value-1);
      }
      const center=values=>values.map(v=>v-values.reduce((a,b)=>a+b,0)/values.length);
      const a=center(x), b=center(y);
      return a.reduce((sum,v,i)=>sum+v*b[i],0)/Math.hypot(...a)/Math.hypot(...b);
    });
    assert.ok(Math.abs(result.latest-expected[2])<1e-12);
    assert.equal(result.observations,3);
    assert.equal(result.date,to);
    assert.equal(result.count,3);
    assert.equal(result.sampleFrom,from);
    assert.equal(result.percentile,50*expected.filter(v=>v<expected[2]).length);
  }
  assert.equal(correlationSummary(left,right,to,to,[1])[0].latest,null,'one paired return cannot establish a correlation');
  assert.equal(correlationSummary(left,right.slice(0,2),from,to,[1])[0].count,0);
});

test('identical perfect correlations tie despite floating-point rounding', () => {
  const left=prices(Array.from({length:300},(_,i)=>(i%101-50)*.0003));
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
  const a=prices(Array.from({length:1800},(_,i)=>(i%101-50)*.0003));
  const b=a.map(row=>({...row,value:row.value*2}));
  const results=correlationSummary(a,b,a[1600].date,a.at(-1).date,[1,756,1512]);
  assert.ok(Math.abs(results[0].latest-1)<1e-10,'daily returns across the sample give a valid correlation');
  assert.ok(Math.abs(results[1].latest-1)<1e-10 && Math.abs(results[2].latest-1)<1e-10,'three and six year windows can be calculated');
});

test('correlation pairs use one selected main asset',()=>{
  assert.deepEqual(correlationPairs(['A','B','C']),[{left:'A',right:'B'},{left:'A',right:'C'}]);
  assert.deepEqual(correlationPairs(['A','B','C'],'B'),[{left:'B',right:'A'},{left:'B',right:'C'}]);
  assert.deepEqual(correlationPairs(['A','C'],'B'),[{left:'A',right:'C'}],'removed main falls back to the first asset');
  assert.deepEqual(correlationPairs(['A'],'A'),[]);
  assert.deepEqual(correlationPairs([],null),[]);
});
