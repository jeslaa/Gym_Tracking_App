'use strict';
const assert=require('node:assert/strict');
const A=require(require('node:path').join(require('./root.cjs'),'analysis-engine.js'));
const NOW='2027-01-02';
const S=(weight,reps,rir)=>({weight,reps,...(rir===undefined?{}:{rir})});
const W=(id,date,sets,extra={})=>({id,exerciseId:'x',date,sets,...extra});
const ex={id:'x',loadType:'external'};
const plot=(workouts,filters={},exercise=ex)=>A.rawObservationChart({exercise,workouts,filters,now:NOW});
const points=r=>r.series.flatMap(s=>s.points);
const byId=r=>Object.fromEntries(points(r).map(p=>[p.workoutId,p]));
const expectNoClaims=r=>{
  assert.deepEqual(Object.keys(r).sort(),['metric','series','totalPoints','unknownCount','workoutCount']);
  assert.ok(r.series.every(line=>line.trend.length===0));
  for(const p of points(r)){assert.equal(p.value,r.metric==='reps'?p.reps:p.weight);assert.ok(!('score' in p));assert.ok(!('estimatedOneRm' in p));}
};
const ensureSeparated=r=>{
  assert.equal(new Set(r.series.map(s=>s.key)).size,r.series.length,'unique series keys');
  for(const line of r.series){
    assert.ok(line.points.every(p=>p.loadType===line.loadType&&p.templateId===line.templateId&&p.executionSegment===line.executionSegment));
    assert.deepEqual(line.points.map(p=>p.date),line.points.map(p=>p.date).sort());
  }
};
const unknown=[
  W('u1','2026-12-01',[S(80,8),S(95,9)]),
  W('u2','2026-12-28',[S(-1,8),S(80,9),S(100,10)],{loadType:'unknown'}),
];
const before=JSON.stringify(unknown);
let raw=plot(unknown);
assert.equal(raw.metric,'weight');assert.equal(raw.series.length,1);assert.equal(raw.workoutCount,2);assert.equal(raw.unknownCount,2);assert.equal(raw.totalPoints,2);
assert.match(raw.series[0].label,/Första loggade setet/);
assert.deepEqual(points(raw).map(p=>[p.value,p.reps,p.setIndex,p.loadType]),[[80,8,1,'unknown'],[80,9,2,'unknown']]);
expectNoClaims(raw);ensureSeparated(raw);assert.equal(JSON.stringify(unknown),before);
raw=plot(unknown,{metric:'reps'});assert.equal(raw.metric,'reps');assert.deepEqual(points(raw).map(p=>p.value),[8,9]);
const single=plot([W('single','2026-12-25',[S(0,6)])]);assert.equal(single.series.length,1);assert.equal(single.totalPoints,1);assert.equal(single.series[0].points[0].value,0);
assert.deepEqual(plot([W('invalid','2026-02-31',[S(80,8)]),W('none','2026-12-03',[S(80,0)])]),{series:[],metric:'weight',workoutCount:0,totalPoints:0,unknownCount:0});
assert.equal(A.buildAnalysis({exercise:ex,workouts:unknown,now:NOW}).series.length,0,'raw plot must not add comparative points to unknown history');

const marked={...ex,executionMarkers:[{id:'m1',date:'2026-12-20',type:'technique'}]};
const mixed=[
  W('uOld','2026-12-10',[S(50,9),S(55,7)],{templateId:'a',templateName:'Upper A'}),
  W('kOld','2026-12-11',[S(80,1),S(70,10,0)],{templateId:'a',templateName:'Upper A',loadType:'external'}),
  W('uNew','2026-12-20',[S(60,8),S(70,9)],{templateId:'a',templateName:'Upper A',loadType:'unknown'}),
  W('kNew','2026-12-21',[S(80,8),S(65,7,0)],{templateId:'a',templateName:'Upper A',loadType:'external'}),
  W('uOther','2026-12-22',[S(60,8)],{templateId:'b',templateName:'Upper A',loadType:'not-a-type'}),
  W('uNone','2026-12-23',[S(61.95,9)],{}),
  W('assist','2026-12-24',[S(20,8),S(20,10),S(25,11)],{templateId:'a',templateName:'Upper A',loadType:'assisted'}),
  W('bw','2026-12-25',[S(0,8),S(10,9)],{templateId:'a',templateName:'Upper A',loadType:'bodyweight'}),
  W('otherExercise','2026-12-26',[S(400,5)],{exerciseId:'other',loadType:'external'}),
];
const mixedBefore=JSON.stringify({mixed,marked});
const options={from:'2026-12-01',to:'2026-12-31',loadType:'all',metric:'performance'};
const strictBefore=A.buildAnalysis({exercise:marked,workouts:mixed,filters:options,now:NOW});
raw=plot(mixed,options,marked);
expectNoClaims(raw);ensureSeparated(raw);
assert.equal(raw.workoutCount,8);assert.equal(raw.unknownCount,4);assert.equal(raw.totalPoints,10);
assert.equal(byId(raw).kOld.setIndex,2,'known best uses existing logged-performance ranking, not heaviest weight');
assert.equal(byId(raw).kOld.value,70);
assert.equal(byId(raw).uNew.value,60);
assert.equal(byId(raw).uNone.value,61.95);
assert.equal(byId(raw).uOther.loadType,'unknown','invalid recorded type not inferred from current exercise');
const uLines=raw.series.filter(line=>line.loadType==='unknown');
assert.equal(uLines.length,4,'same names do not join stable template IDs, marker boundaries separate');
const oldA=uLines.find(line=>line.templateId==='a'&&!line.executionSegment),newA=uLines.find(line=>line.templateId==='a'&&line.executionSegment==='2026-12-20');
assert.equal(oldA.contextKey,newA.contextKey);assert.notEqual(oldA.key,newA.key);
raw=plot(mixed,{...options,loadType:'external'},marked);
assert.equal(raw.workoutCount,6);assert.equal(raw.unknownCount,4);assert.equal(raw.totalPoints,6);
assert.ok(raw.series.every(line=>['external','unknown'].includes(line.loadType)));
raw=plot(mixed,{...options,loadType:'unknown'},marked);
assert.equal(raw.workoutCount,4);assert.equal(raw.unknownCount,4);assert.ok(raw.series.every(line=>line.loadType==='unknown'));
raw=plot(mixed,{...options,templateId:'none'},marked);assert.deepEqual(points(raw).map(p=>p.workoutId),['uNone']);
raw=plot(mixed,{...options,templateId:'a',executionSince:'2026-12-20',to:'2026-12-21'},marked);
assert.deepEqual(points(raw).map(p=>p.workoutId).sort(),['kNew','uNew']);
raw=plot(mixed,{...options,templateId:'a',set:2,weight:70},marked);assert.deepEqual(points(raw).map(p=>p.workoutId).sort(),['kOld','uNew']);assert.ok(points(raw).every(p=>p.setIndex===2&&p.weight===70));
raw=plot(mixed,{...options,templateId:'a',set:'all',loadType:'unknown'},marked);
assert.equal(raw.totalPoints,4);assert.equal(raw.workoutCount,2);assert.equal(raw.series.length,4);
for(const line of raw.series)assert.equal(new Set(line.points.map(p=>p.setIndex)).size,1,'all sets never join different ordinals');
raw=plot(mixed,{...options,templateId:'a',loadType:'assisted',metric:'reps'},marked);
const assists=raw.series.filter(s=>s.loadType==='assisted');assert.equal(assists.length,2);
assert.deepEqual(assists.flatMap(s=>s.points).map(p=>[p.weight,p.reps,p.setIndex]).sort((a,b)=>a[0]-b[0]),[[20,10,2],[25,11,3]]);
for(const line of assists)assert.equal(new Set(line.points.map(p=>p.weight)).size,1,'assistance changes do not share raw reps trace');
raw=plot(mixed,{...options,templateId:'a',metric:'reps'},marked);
const bws=raw.series.filter(s=>s.loadType==='bodyweight');assert.equal(bws.length,2);assert.deepEqual(bws.flatMap(s=>s.points).map(p=>p.weight).sort((a,b)=>a-b),[0,10]);
for(const metric of ['performance','e1rm','volume','rir']){
  raw=plot(unknown,{metric,rirAdjusted:true,trend:3});assert.equal(raw.metric,'weight');assert.deepEqual(points(raw).map(p=>p.value),[80,80]);expectNoClaims(raw);
}
assert.equal(JSON.stringify({mixed,marked}),mixedBefore,'raw helper must not rewrite workout metadata, markers or sets');
assert.deepEqual(A.buildAnalysis({exercise:marked,workouts:mixed,filters:options,now:NOW}),strictBefore,'raw chart calls leave strict calculations unchanged');
assert.ok(A.summaryPoints({exercise:ex,workouts:unknown}).length===0,'unknown raw chart cannot become comparative summary');
console.log('PASS raw observations: equal/single/zero/unknown/mixed, first valid ordinal, stable type/template/marker/rep-load grouping, exact filter scopes, honest raw metric, no inferred context, no mutation or comparable-analysis contamination');
