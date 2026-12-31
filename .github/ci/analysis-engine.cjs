'use strict';
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const A=require(require('node:path').join(require('./root.cjs'), 'analysis-engine.js'));
const exercise={id:'ex1',loadType:'external'};
const W=(id,date,sets,extra={})=>({id,date,exerciseId:'ex1',sets,...extra});
const S=(weight,reps,rir)=>rir===undefined?{weight,reps}:{weight,reps,rir};
const workouts=[
  W('w1','2026-01-01',[S(80,8,2),S(80,6)],{templateId:'old',templateName:'Upper A'}),
  W('w2','2026-01-08',[S(80,9),S(82,5,0)],{templateId:'old',templateName:'Upper A'}),
  W('w3','2026-01-15',[S(85,7,0),S(80,8,1)],{templateId:'old',templateName:'Upper renamed'}),
  W('w4','2026-01-22',[S(90,5),S(80,10)],{rir:0,templateId:'b',templateName:'Upper B'}), // legacy whole-workout RIR must not count
  W('w5','2026-01-29',[S(85,8,1),S(75,9),S(72,10)],{}),
  W('w6','2026-02-05',[S(30,8,0)],{loadType:'assisted'}),
  W('w7','2026-02-12',[S(20,8,0),S(30,9,1)],{loadType:'assisted'}),
  W('w8','2026-02-19',[S(0,12,0)],{loadType:'bodyweight'}),
  W('w9','2026-02-26',[S(50,10,1)],{loadType:'unknown'}),
  {...W('other','2026-01-01',[S(200,20,0)]),exerciseId:'ex2'},
];
const before=JSON.stringify(workouts);
const build=(filters={},ex=exercise)=>A.buildAnalysis({exercise:ex,workouts,filters,now:'2026-03-01'});
let r=build();
assert.equal(r.filters.loadType,'external');
assert.equal(r.stats.periodWorkouts,5);assert.equal(r.stats.periodSets,11);
assert.equal(r.stats.analysisSets,5);assert.equal(r.stats.analysisWorkouts,5);
assert.equal(r.series.length,1);
assert.equal(r.series[0].points[0].value,(80+1)*(1+8/30)-1);
assert.equal(r.series[0].points[0].rir,2);
assert.equal(r.records.heaviest.value,90);assert.equal(r.records.heaviest.date,'2026-01-22');
assert.equal(r.records.weight,85);assert.equal(r.records.repsAtWeight.value,8);
assert.equal(r.records.e1rm.value,85*(1+8/30)); // 80×10 106.67, 90×5 105
assert.equal(r.records.repRecords.find(x=>x.reps===5).record.value,90);
assert.equal(r.records.repRecords.find(x=>x.reps===6).record.value,80);
assert.equal(r.records.repRecords.find(x=>x.reps===8).record.value,85);
assert.equal(r.records.categories.find(c=>c.key==='weight').count,3); // 82,85,90
assert.equal(r.records.categories.find(c=>c.key==='weight').avgDays,7);
assert.equal(r.records.categories.find(c=>c.key==='weight').lastDate,'2026-01-22');
assert.equal(r.records.categories.find(c=>c.key==='weight').history[0].baseline,true);
assert.equal(r.records.categories.find(c=>c.key==='weight').daysSince,38);
assert.deepEqual(r.options.loadTypes,['external','bodyweight','assisted','unknown']);
assert.deepEqual(r.options.templates,[{id:'old',name:'Upper renamed'},{id:'b',name:'Upper B'}].sort((a,b)=>a.name.localeCompare(b.name,'sv')));
assert.equal(r.options.setCount,3);
assert.ok(Math.abs(r.stats.e1rmChangePct-6.25)<1e-8); // floating approx checked below

r=build({templateId:'old',set:'all',from:'2026-01-08',to:'2026-01-15',trend:3});
assert.equal(r.stats.periodWorkouts,2);assert.equal(r.stats.periodSets,4);assert.equal(r.stats.analysisSets,4);
assert.equal(r.series.length,2);assert.deepEqual(r.series.map(x=>x.points.map(p=>p.setIndex)),[[1,1],[2,2]]);
assert.equal(r.stats.first,null);assert.equal(r.stats.changesBySeries.length,2);assert.equal(r.series[0].trend.length,0);
assert.equal(r.records.heaviest.value,85);assert.equal(r.records.categories.find(c=>c.key==='weight').count,2); // 82 and 85, prior 80 baseline
assert.equal(r.records.categories.find(c=>c.key==='weight').history[0].baseline,false);
r=build({templateId:'none',set:3,metric:'reps'});
assert.equal(r.stats.periodWorkouts,1);assert.equal(r.stats.analysisSets,1);assert.equal(r.series[0].points[0].reps,10);
assert.equal(r.stats.e1rmChangePct,null);assert.equal(r.stats.weightChange,null);
r=build({set:2,weight:80,metric:'reps'});
assert.equal(r.stats.periodWorkouts,5);assert.equal(r.stats.periodSets,11);assert.equal(r.stats.analysisWorkouts,3);
assert.deepEqual(r.series[0].points.map(x=>x.reps),[6,8,10]);
assert.equal(r.records.repsAtWeight.value,10);assert.equal(r.stats.ricCount,undefined);

r=build({set:'all',metric:'performance',rirAdjusted:true,trend:3});
assert.equal(r.stats.analysisSets,5);assert.equal(r.coverage.excludedRir,6);assert.equal(r.stats.avgRir,(2+0+0+1+1)/5);
assert.equal(r.stats.rirCount,5);assert.equal(r.series[0].points[0].value,(80+1)*(1+10/30)-1);
assert.equal(r.series[0].trend.length,1);assert.equal(r.series[0].trend[0].date,'2026-01-29');
assert.equal(r.series[1].points[0].rir,0); // zero is valid
assert.ok(r.series.every(line=>line.points.every(p=>p.rir!==null)));
assert.equal(r.records.heaviest.value,90); // adjusting score cannot alter actual historical records
r=build({metric:'rir',rirAdjusted:true,set:'all'});assert.equal(r.filters.rirAdjusted,false);assert.equal(r.stats.analysisSets,5);assert.equal(r.coverage.excludedMetric,6);
assert.equal(r.series[0].points[1].value,0);
r=build({metric:'weight',set:'all',rirAdjusted:true});assert.equal(r.filters.rirAdjusted,false);assert.equal(r.stats.analysisSets,11);
r=build({metric:'volume'});assert.equal(r.metricLabel,'Total passvolym');assert.equal(r.stats.analysisSets,11);assert.equal(r.series[0].points[0].value,80*8+80*6);assert.equal(r.series[0].points[0].weight,null);assert.equal(r.stats.e1rmChangePct,null);assert.equal(r.stats.weightChange,null);
r=build({metric:'volume',set:2});assert.equal(r.series[0].points[0].value,80*6);
r=build({metric:'volume',set:'all'});assert.equal(r.series.length,3);assert.equal(r.series[1].points[0].value,80*6);
r=build({metric:'e1rm',rirAdjusted:true});assert.equal(r.series[0].points[0].value,80*(1+10/30));assert.equal(r.stats.analysisSets,4);

r=build({loadType:'assisted',metric:'performance'});assert.equal(r.series.length,2);assert.equal(r.axisLabel,'reps');assert.equal(r.records.heaviest.value,20);assert.equal(r.records.categories.find(x=>x.key==='weight').direction,'lower');assert.equal(r.records.e1rm,null);assert.equal(r.records.volume,null);assert.equal(r.stats.e1rmChangePct,null);
r=build({loadType:'assisted',metric:'e1rm'});assert.equal(r.series.length,0);assert.equal(r.coverage.excludedLoad,3);
r=build({loadType:'bodyweight',metric:'volume'});assert.equal(r.series.length,0);assert.equal(r.coverage.excludedLoad,1);
r=build({loadType:'bodyweight',metric:'performance'});assert.equal(r.series[0].points[0].value,12);assert.equal(r.records.e1rm,null);
r=build({loadType:'unknown',metric:'performance'});assert.equal(r.series[0].points[0].value,A.performanceIndex(50,10));assert.equal(r.records.e1rm,null);
r=build({loadType:'unknown',metric:'e1rm'});assert.equal(r.series.length,0);assert.equal(r.coverage.excludedLoad,1);
assert.equal(A.effectiveLoadType({loadType:'unknown'},exercise),'unknown');assert.equal(A.effectiveLoadType({},exercise),'external');assert.equal(A.effectiveLoadType({},{}),'unknown');
assert.equal(A.bestSetForWorkout(workouts[6],exercise).weight,20);assert.equal(A.bestSetForWorkout(workouts[6],exercise,{weight:30}).reps,9);
const evt=A.recordEventsByWorkout({exercise,workouts});assert.ok(evt instanceof Map);assert.equal(evt.has('w1'),false);assert.ok(evt.get('w3').some(x=>x.category==='weight'));assert.ok(evt.get('w7').some(x=>x.category==='weight'&&x.value===20));
assert.equal(JSON.stringify(workouts),before);

const empty=A.buildAnalysis({exercise,workouts:[],filters:{metric:'performance'},now:'2026-03-01'});assert.equal(empty.stats.analysisSets,0);assert.equal(empty.stats.avgRir,null);assert.equal(empty.records.heaviest,null);assert.equal(empty.series.length,0);
const invalid=A.buildAnalysis({exercise,workouts:[W('bad','2026-02-30',[S(80,8,0)])],filters:{},now:'2026-03-01'});assert.equal(invalid.stats.periodSets,0);
const long=[];
for(let i=0;i<3650;i++){
  const date=new Date(Date.UTC(2016,0,i+1)).toISOString().slice(0,10);
  long.push(W(`long-${i}`,date,Array.from({length:5},(_,j)=>S(40+i%100,5+j,i%3?1:undefined)),{templateId:i%3===0?'a':'b',templateName:i%3===0?'A':'B',loadType:'external'}));
}
const start=performance.now();const big=A.buildAnalysis({exercise,workouts:long,filters:{set:'all',metric:'performance',trend:10},now:'2026-03-01'});const elapsed=performance.now()-start;
assert.equal(big.stats.analysisSets,3650*5);assert.equal(big.series.length,5);assert.equal(big.series[0].trend.length,3641);assert.ok(elapsed<10000,`10-year test took ${elapsed}ms`);
console.log(`PASS all filters, RIR, load types, volume, trend, PR baselines, no mutation, 10 years (${long.length} workouts, ${long.length*5} sets) ${elapsed.toFixed(1)} ms`);
