const assert = require('node:assert/strict');
const {calculate, GROUPS, PAGE_SIZE}=require(require('node:path').join(require('./root.cjs'), 'phase2-volume.js'));
const date=(d)=>d;
const set=(rir, weight=10, reps=8)=>({weight,reps,...(rir===undefined?{}:{rir})});
const exercises=[
 {id:'a',muscle:'Rygg',muscleRegion:'Lats',secondaryMuscles:['Biceps','Axlar','Axlar','Rygg']},
 {id:'c',muscle:'Bröst',muscleRegion:'Mellersta bröst',secondaryMuscles:['Triceps']},
 {id:'l',muscle:'Ben',muscleRegion:'Säte'},
];
const workouts=[
 {id:'x',date:'2026-12-16',exerciseId:'a',primaryMuscle:'Bröst',primaryMuscleRegion:'Övre bröst',secondaryMuscles:['Triceps','Axlar','Triceps','Bröst','invalid'],rir:7,sets:[set(0),set(undefined)]},
 {id:'y',date:'2026-12-23',exerciseId:'a',rir:9,sets:[set(undefined,20)]}, // legacy uses current categories, explicit per-set RIR only
 {id:'z',date:'2027-01-04',exerciseId:'l',primaryMuscle:'Ben',primaryMuscleRegion:'Säte',secondaryMuscles:[],sets:[set(2,0)]},
 {id:'u',date:'2027-01-11',exerciseId:'a',primaryMuscle:'Bröst',primaryMuscleRegion:'Mellersta bröst',sets:[set(2),set(4)]}, // snapshot missing secondary must not inherit current secondaries
 {id:'v',date:'2027-01-11',exerciseId:'c',primaryMuscle:'Bröst',primaryMuscleRegion:'Nedre bröst',secondaryMuscles:['Triceps'],sets:[set(1)]},
 {id:'vv',date:'2027-01-12',exerciseId:'l',primaryMuscle:'Ben',primaryMuscleRegion:'Incorrect',secondaryMuscles:['Rygg'],sets:[set(undefined,0)]},
 {id:'future',date:'2027-02-05',exerciseId:'a',primaryMuscle:'Rygg',sets:[set(5)]},
];
const templates=[{id:'p',exerciseIds:['a','c','l','a'],setCounts:{a:2}}];
const data={exercises,workouts,templates};
const opts={data,from:'2026-12-07',to:'2027-01-13',now:'2027-01-13',trainingDays:()=>[0,2,2,6],plannedSets:(template,id)=>template.setCounts?.[id],indirectWeight:50,windowWeeks:3};
const r=calculate(opts), by=(list,g)=>list.groups.find(v=>v.group===g), ch=by(r.period,'Bröst'), back=by(r.period,'Rygg'), tr=by(r.period,'Triceps');
assert.equal(r.period.direct,8);assert.equal(r.period.groups.reduce((n,g)=>n+g.direct,0),8);assert.equal(r.period.indirectCredits,8);
assert.equal(ch.direct,5);assert.equal(ch.indirect,0);assert.equal(ch.directDays,2);assert.equal(ch.avgDirectSetsPerDay,2.5);assert.equal(ch.rirCount,4);assert.equal(ch.rirTotal,5);assert.equal(ch.avgRir,1.75);assert.equal(ch.regions.find(x=>x.region==='Övre bröst').direct,2);assert.equal(ch.regions.find(x=>x.region==='Mellersta bröst').direct,2);assert.equal(ch.regions.find(x=>x.region==='Nedre bröst').direct,1);
assert.equal(back.direct,1);assert.equal(back.indirect,1);assert.equal(back.weighted,1.5);assert.equal(back.rirCount,0);assert.equal(back.avgRir,null);assert.equal(back.legacyDirect,1);assert.equal(by(r.period,'Biceps').legacyIndirect,1);assert.equal(tr.indirect,3);assert.equal(tr.weighted,1.5);assert.equal(r.period.legacyDirect,1);assert.equal(r.period.legacyIndirectCredits,2);
assert.equal(r.currentWeek.from,'2027-01-11');assert.equal(r.currentWeek.to,'2027-01-17');assert.equal(r.currentWeek.direct,4);assert.equal(r.currentWeek.scheduledPasses,3);assert.equal(r.currentWeek.autoExercises,2);assert.equal(r.currentWeek.plannedDirect,12);assert.equal(by(r.currentWeek,'Rygg').plannedDirect,6);assert.equal(by(r.currentWeek,'Biceps').plannedIndirect,6);assert.equal(by(r.currentWeek,'Axlar').plannedIndirect,6);assert.equal(by(r.currentWeek,'Bröst').plannedDirect,3);assert.equal(by(r.currentWeek,'Ben').plannedDirect,3);assert.equal(by(r.currentWeek,'Ben').regions.find(x=>x.region==='').direct,1);assert.equal(r.currentWeek.plannedIndirectCredits,15);
assert.equal(r.weeks.length,6);assert.equal(r.weeks[0].missing,true);assert.equal(r.weeks[1].partial,true);assert.equal(r.weeks[2].comparable,true);assert.equal(r.weeks[3].direct,0);assert.equal(r.weeks[3].comparable,true);assert.equal(r.weeks[4].comparable,true);assert.equal(r.weeks[5].partial,true);assert.equal(r.comparableWeeks,3);assert.equal(by(r.weeks[4],'Rygg').rollingDirect,1/3);assert.equal(by(r.weeks[5],'Rygg').rollingDirect,null);assert.equal(by(r.period,'Rygg').avgWeeklyDirect,1/3);assert.equal(by(r.period,'Bröst').avgWeeklyDirect,0);assert.equal(by(r.weeks[4],'Ben').plannedDirect,null);
const historical=calculate({...opts,to:'2026-12-24',windowWeeks:5,indirectWeight:null});assert.equal(historical.period.direct,3);assert.equal(historical.currentWeek.direct,4);assert.equal(historical.currentWeek.plannedDirect,12);assert.equal(by(historical.period,'Rygg').weighted,null);assert.equal(historical.weeks.at(-1).partial,true);assert.equal(historical.comparableWeeks,0);
const zero=calculate({...opts,indirectWeight:0});assert.equal(by(zero.period,'Rygg').weighted,1);const full=calculate({...opts,indirectWeight:100});assert.equal(by(full.period,'Rygg').weighted,2);
const missing=calculate({data:{exercises,workouts:[],templates:[]},from:'2026-12-01',to:'2027-01-13',now:'2027-01-13'});assert.equal(missing.period.direct,0);assert.equal(missing.currentWeek.plannedDirect,null);assert.ok(missing.weeks.every(w=>w.missing));assert.equal(missing.comparableWeeks,0);
const newPlan=calculate({data:{exercises,workouts:[],templates},now:'2027-01-13',trainingDays:()=>[0,1]});assert.equal(newPlan.currentWeek.plannedDirect,16);assert.equal(newPlan.currentWeek.autoExercises,2);
const partial=calculate({...opts,from:'2026-12-22',to:'2027-01-06'});assert.ok(partial.weeks[0].partial);assert.ok(partial.weeks.at(-1).partial);assert.equal(partial.comparableWeeks,1);
const copy=JSON.stringify(data);calculate(opts);assert.equal(JSON.stringify(data),copy);
// Ten years of actual data, 50k logs, distinct-date counts, no quadratic week search.
const day=(i)=>new Date(Date.UTC(2017,0,1+i,12)).toISOString().slice(0,10);
const big={exercises,templates,workouts:Array.from({length:50000},(_,i)=>({id:'i'+i,date:day(i%3650),exerciseId:'a',primaryMuscle:'Bröst',primaryMuscleRegion:'Övre bröst',secondaryMuscles:['Axlar'],sets:[set(undefined),set(0)]}))};
const t0=performance.now(), ten=calculate({data:big,from:day(0),to:day(3649),now:day(3650),windowWeeks:10});const elapsed=performance.now()-t0;
assert.equal(ten.period.direct,100000);assert.equal(ten.period.indirectCredits,100000);assert.equal(by(ten.period,'Bröst').directDays,3650);assert.equal(by(ten.period,'Bröst').rirCount,50000);assert.equal(by(ten.period,'Bröst').avgRir,0);assert.ok(ten.weeks.length>520);assert.ok(elapsed<10000,`10-year aggregation took ${elapsed.toFixed(0)}ms`);assert.equal(PAGE_SIZE,15);console.log(`PASS volume snapshots/legacy, direct uniqueness, indirect and weighted, explicit individual RIR, plan+auto, partial/missing/zero weeks, rolling, current vs historic, immutability, 10-year 50k logs (${elapsed.toFixed(0)}ms).`);
const {historyRange}=require(require('node:path').join(require('./root.cjs'), 'phase2-volume.js'));
const historyContext={now:'2027-01-01',range:{from:'2026-09-04',to:'2026-12-11'}};
assert.deepEqual(historyRange(historyContext,'week'),{from:'2026-12-28',to:'2027-01-01'});
assert.deepEqual(historyRange(historyContext,'4w'),{from:'2026-11-30',to:'2026-12-27'});
assert.deepEqual(historyRange(historyContext,'analysis'),historyContext.range);
assert.deepEqual(historyRange(historyContext,'all'),{to:'2027-01-01'});
assert.deepEqual(historyRange({now:'2024-03-31'},'1'),{from:'2024-02-29',to:'2024-03-31'});
const four=calculate({...opts,...historyRange({now:opts.now},'4w')});
assert.equal(four.weeks.length,4);assert.ok(four.weeks.every(w=>!w.current));
assert.equal(four.currentWeek.direct,r.currentWeek.direct);assert.equal(four.currentWeek.plannedDirect,r.currentWeek.plannedDirect);
console.log('PASS independent history calendar boundaries; current plan and actual sets remain invariant');
