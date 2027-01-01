'use strict';
const assert=require('node:assert/strict');
const {performance:timer}=require('node:perf_hooks');
const P=require(require('node:path').join(require('./root.cjs'), 'training-period-engine.js'));
const A=require(require('node:path').join(require('./root.cjs'), 'analysis-engine.js'));
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const S=(weight,reps,rir)=>({weight,reps,...(rir===undefined?{}:{rir})});
const W=(id,exerciseId,date,sets,extra={})=>({id,exerciseId,date,sets,loadType:exerciseId==='lat'?'assisted':exerciseId==='bw'?'bodyweight':'external',...extra});
const data={exercises:[{id:'bench',name:'Bänkpress',muscle:'Bröst',loadType:'external'},{id:'lat',name:'Assisterade chins',muscle:'Rygg',loadType:'assisted'},{id:'bw',name:'Armhävning',muscle:'Bröst',loadType:'bodyweight'}],
 trainingPhases:[{id:'a',name:'A',startDate:'2026-01-01',endDate:'2026-01-14'},{id:'b',name:'B',startDate:'2026-01-15',endDate:'2026-01-31'},{id:'ongoing',name:'Ongoing',startDate:'2026-01-15'},{id:'future',name:'Future',startDate:'2026-02-01'}],
 workouts:[
 W('a1','bench','2026-01-01',[S(80,8,2),S(80,6,0)],{templateId:'upper',templateName:'Old Upper',primaryMuscle:'Axlar',secondaryMuscles:['Bröst'],note:'Kändes bra'}),
 W('a2','bench','2026-01-08',[S(80,9),S(85,8,0)],{templateId:'upper',templateName:'Old Upper',primaryMuscle:'Bröst',secondaryMuscles:[]}),
 W('a3','lat','2026-01-01',[S(30,8,0),S(25,7,1)],{}), W('a4','lat','2026-01-10',[S(25,9,0)],{}),
 W('a5','bw','2026-01-05',[S(0,12,1)],{}),
 W('b1','bench','2026-01-15',[S(90,8,0),S(95,6,1)],{templateId:'upper',templateName:'New Upper',note:'  Första på nya gymmet  '}),
 W('b2','bench','2026-01-22',[S(90,9),S(95,8,2)],{templateId:'upper',templateName:'New Upper',primaryMuscle:'Bröst',secondaryMuscles:[]}),
 W('b3','lat','2026-01-18',[S(25,11,0),S(20,8,0)],{}), W('b4','lat','2026-01-24',[S(20,10,1)],{}),
 W('b5','bw','2026-01-24',[S(0,15,0)],{}),
 W('future1','bench','2026-01-30',[S(140,12,0)],{note:'future not counted'}),
 W('future2','bench','2026-02-01',[S(150,10,0)],{}),
 ],bodyWeights:[{date:'2026-01-01',weight:60},{date:'2026-01-14',weight:60.5},{date:'2026-01-15',weight:61},{date:'2026-01-24',weight:62},{date:'2026-01-24',weight:62.1},{date:'2026-01-30',weight:66}],
 cardioEntries:[
 {id:'ca1',date:'2026-01-02',activity:'treadmill_walk',durationMinutes:20,speedKmh:5,inclinePercent:0,distanceKm:1.6},
 {id:'ca2',date:'2026-01-10',activity:'treadmill_walk',durationMinutes:30,speedKmh:6},
 {id:'ca3',date:'2026-01-14',activity:'bike',durationMinutes:15,level:3},
 {id:'cb1',date:'2026-01-15',activity:'treadmill_walk',durationMinutes:40,speedKmh:5.5,inclinePercent:-5,distanceKm:0},
 {id:'cb2',date:'2026-01-24',activity:'other',customName:'Dans',durationMinutes:30},
 {id:'cb3',date:'2026-01-24',activity:'other',customName:'Padel',durationMinutes:30},
 {id:'cb4',date:'2026-01-30',activity:'treadmill_walk',durationMinutes:500,speedKmh:12},
 ]};
const recoveryHistory=[{date:'2026-01-01',sleepMinutes:420,steps:0,hrv:65},{date:'2026-01-01',sleepScore:86},{date:'2026-01-02',sleepMinutes:440,steps:9000},{date:'2026-01-15',bodyBattery:0,stress:0},{date:'2026-01-16',hrv:70},{date:'2026-01-30',sleepMinutes:666}];
const before=JSON.stringify({data,recoveryHistory});
const compare=(options={})=>P.compare({data,phaseAId:'a',phaseBId:'b',exerciseId:'bench',recoveryHistory,now:'2026-01-24',...options});
let r=compare();
assert.equal(r.a.days,14);assert.equal(r.a.weeks,2);assert.equal(r.b.days,10);assert.equal(r.b.plannedEndDate,'2026-01-31');assert.equal(r.b.to,'2026-01-24');
assert.equal(r.a.workouts,4);assert.equal(r.a.sets,8);close(r.a.workoutRate,2);close(r.a.setRate,4);
assert.equal(r.b.workouts,4);assert.equal(r.b.sets,8);close(r.b.workoutRate,2.8);close(r.b.setRate,5.6);
assert.equal(r.a.muscles.find(g=>g.group==='Axlar').sets,2);assert.equal(r.a.muscles.find(g=>g.group==='Bröst').sets,3);assert.equal(r.a.muscles.find(g=>g.group==='Bröst').legacySets,1);assert.equal(r.a.muscles.find(g=>g.group==='Rygg').sets,3);assert.equal(r.a.muscles.find(g=>g.group==='Rygg').legacySets,3);
assert.equal(r.a.bodyweight.count,2);close(r.a.bodyweight.avg,60.25);assert.equal(r.a.bodyweight.first.date,'2026-01-01');assert.equal(r.a.bodyweight.last.weight,60.5);close(r.a.bodyweight.change,.5);
assert.equal(r.b.bodyweight.count,2);close(r.b.bodyweight.avg,61.55);close(r.b.bodyweight.change,1.1);
assert.equal(r.a.cardio.count,3);assert.equal(r.a.cardio.minutes,65);close(r.a.cardio.minutesPerWeek,32.5);
const treadmill=r.a.cardio.activities.find(g=>g.activity==='treadmill_walk');assert.equal(treadmill.speedKmh.count,2);close(treadmill.speedKmh.avg,5.5);assert.equal(treadmill.inclinePercent.count,1);assert.equal(treadmill.inclinePercent.avg,0);assert.equal(treadmill.distanceKm.count,1);close(treadmill.distanceKm.total,1.6);assert.equal(treadmill.level.avg,null);assert.equal(treadmill.level.count,0);
const bTreadmill=r.b.cardio.activities.find(g=>g.activity==='treadmill_walk');assert.equal(bTreadmill.inclinePercent.avg,-5);assert.equal(bTreadmill.distanceKm.total,0);assert.equal(bTreadmill.distanceKm.count,1);assert.equal(r.b.cardio.activities.filter(g=>g.activity==='other').length,2);assert.equal(r.b.cardio.minutes,100);assert.ok(!JSON.stringify(r.a.cardio).includes('calorie'));
assert.equal(r.a.recovery.metrics.sleepMinutes.count,2);close(r.a.recovery.metrics.sleepMinutes.avg,430);close(r.a.recovery.metrics.sleepMinutes.coverage,2/14);assert.equal(r.a.recovery.metrics.steps.avg,4500);assert.equal(r.a.recovery.metrics.sleepScore.count,1);assert.equal(r.b.recovery.metrics.sleepScore.avg,null);assert.equal(r.b.recovery.metrics.sleepScore.count,0);assert.equal(r.b.recovery.metrics.bodyBattery.avg,0);assert.equal(r.b.recovery.metrics.stress.avg,0);
assert.equal(r.a.comments.length,1);assert.equal(r.a.comments[0].templateName,'Old Upper');assert.equal(r.b.comments.length,1);assert.equal(r.b.comments[0].note,'  Första på nya gymmet  ');assert.equal(r.b.comments[0].templateName,'New Upper');assert.equal(r.b.comments[0].exerciseName,'Bänkpress');
assert.equal(r.performance.loadType,'external');assert.equal(r.performance.metric,'performance');assert.equal(r.performance.a.count,2);assert.equal(r.performance.b.count,2);assert.equal(r.performance.a.last.weight,85);assert.equal(r.performance.a.last.reps,8);assert.equal(r.performance.b.last.weight,95);assert.equal(r.performance.b.last.reps,8);close(r.performance.comparison.changePct,(A.rawPerformance(S(95,8),'external')-A.rawPerformance(S(85,8),'external'))/A.rawPerformance(S(85,8),'external')*100);assert.equal(r.performance.b.last.relativeDay,8);assert.equal(r.performance.domain.xMax,14);assert.ok(r.performance.domain.min<=r.performance.a.first.value);assert.ok(r.performance.domain.max>=r.performance.b.last.value);
r=compare({set:1});assert.equal(r.performance.a.last.reps,9);assert.equal(r.performance.a.last.weight,80);assert.equal(r.performance.b.last.reps,9);assert.equal(r.performance.b.last.weight,90);
r=compare({reps:8});assert.equal(r.performance.metric,'weight');assert.equal(r.performance.reps,8);assert.equal(r.performance.a.last.value,85);assert.equal(r.performance.b.last.value,95);close(r.performance.comparison.changePct,(95-85)/85*100);
r=compare({metric:'weight'});assert.equal(r.performance.reps,9);assert.equal(r.performance.metric,'weight');assert.equal(r.performance.a.last.value,80);assert.equal(r.performance.b.last.value,90);
r=compare({exerciseId:'lat'});assert.equal(r.performance.loadType,'assisted');assert.equal(r.performance.metric,'reps');assert.equal(r.performance.weight,25);assert.equal(r.performance.a.last.reps,9);assert.equal(r.performance.b.last.reps,11);close(r.performance.comparison.changePct,(11-9)/9*100);assert.equal(r.performance.b.count,1);assert.equal(r.performance.b.eligibleCount,2);
r=compare({exerciseId:'lat',weight:20});assert.equal(r.performance.a.count,0);assert.equal(r.performance.b.count,2);assert.equal(r.performance.comparison.changePct,null);assert.equal(r.performance.comparison.comparable,false);assert.equal(r.performance.comparison.reasonCode,'missing');
r=compare({exerciseId:'bw'});assert.equal(r.performance.weight,0);assert.equal(r.performance.a.last.value,12);assert.equal(r.performance.b.last.value,15);close(r.performance.comparison.changePct,25);
r=compare({phaseBId:'ongoing'});assert.equal(r.b.to,'2026-01-24');assert.equal(r.b.ongoing,true);assert.equal(r.b.plannedEndDate,null);
r=compare({phaseBId:'future'});assert.equal(r.b.future,true);assert.equal(r.b.days,0);assert.equal(r.b.workouts,null);assert.equal(r.b.sets,null);assert.equal(r.b.setRate,null);assert.equal(r.b.cardio.minutes,null);assert.equal(r.b.recovery.metrics.hrv.avg,null);assert.equal(r.b.recovery.metrics.hrv.coverage,null);assert.equal(r.performance.b.count,0);assert.equal(r.performance.comparison.changePct,null);
r=compare({a:{name:'Custom A',from:'2026-01-01',to:'2026-01-01'},b:{name:'Custom B',startDate:'2026-01-15',endDate:'2026-01-15'}});assert.equal(r.a.name,'Custom A');assert.equal(r.a.days,1);assert.equal(r.b.days,1);assert.equal(r.a.bodyweight.change,null);assert.equal(r.a.cardio.minutes,0);assert.equal(r.a.cardio.minutesPerWeek,0);
assert.equal(P.inclusiveDays('2024-02-28','2024-03-01'),3);assert.equal(P.inclusiveDays('2026-01-05','2026-01-03'),0);
// The new UI asks for exact weight/reps and optional same-template filtering;
// the engine's old public auto/default mode remains backwards compatible.
const mixed=structuredClone(data);
mixed.workouts.push(W('different','bench','2026-01-24',[S(120,8,1)],{templateId:'other',templateName:'Other'}));
const opts={data:mixed,phaseAId:'a',phaseBId:'b',exerciseId:'bench',now:'2026-01-24',set:1,metric:'weight',reps:8};
let matched=P.compare({...opts,templateId:'auto'});
assert.equal(matched.performance.templateId,'upper');assert.equal(matched.performance.a.first.weight,80);assert.equal(matched.performance.b.last.weight,90);
assert.equal(matched.performance.a.count,1);assert.equal(matched.performance.a.eligibleCount,2);assert.equal(matched.performance.b.eligibleCount,2);
assert.equal(matched.performance.b.last.rir,0);assert.equal(matched.b.sets,9); // template filter is performance only
assert.equal(P.compare({...opts,templateId:'all'}).performance.b.last.weight,90); // all selects one safe common context
assert.equal(P.compare({...opts,templateId:'other'}).performance.a.count,0);
matched=P.compare({...opts,exerciseId:'lat',metric:'reps',weight:25,reps:null,templateId:'auto',set:'best'});
assert.equal(matched.performance.templateId,'none');assert.equal(matched.performance.a.last.reps,9);assert.equal(matched.performance.b.last.reps,11);
assert.equal(JSON.stringify({data,recoveryHistory}),before);
const many={exercises:[{id:'ex',name:'Bench',muscle:'Bröst',loadType:'external'}],trainingPhases:[{id:'x',name:'X',startDate:'2016-01-01',endDate:'2020-12-31'},{id:'y',name:'Y',startDate:'2021-01-01',endDate:'2025-12-31'}],workouts:[],bodyWeights:[],cardioEntries:[]};
const manyRec=[];for(let i=0;i<3650;i++){const date=new Date(Date.UTC(2016,0,i+1)).toISOString().slice(0,10);many.workouts.push(W('w'+i,'ex',date,[S(80+i%10,8,0),S(80+i%10,7,1),S(80+i%10,6,undefined)],{primaryMuscle:'Bröst'}));many.cardioEntries.push({id:'c'+i,date,activity:'bike',durationMinutes:20,level:i%4});many.bodyWeights.push({date,weight:60+i/1000});manyRec.push({date,sleepMinutes:420+i%30,steps:6000});}
const start=timer.now();r=P.compare({data:many,phaseAId:'x',phaseBId:'y',exerciseId:'ex',recoveryHistory:manyRec,now:'2026-01-01',trend:5});const ms=timer.now()-start;
assert.equal(r.performance.a.count+r.performance.b.count,3650);assert.equal(r.a.sets+r.b.sets,10950);assert.ok(r.performance.a.plotPoints.length<=160&&r.performance.b.plotPoints.length<=160);assert.ok(r.performance.a.plotTrend.length<=160&&r.performance.b.plotTrend.length<=160);assert.equal(r.performance.a.plotPoints[0].date,r.performance.a.first.date);assert.equal(r.performance.b.plotPoints.at(-1).date,r.performance.b.last.date);assert.equal(r.performance.a.trend.length,r.performance.a.count-4);assert.ok(ms<10000,`Took ${ms}ms`);
console.log(`PASS training periods: inclusive days, ongoing/future/custom intervals, normalized rates, actual comparable first/latest, same weight and reps, historical muscle snapshot, cardio actual metrics, local recovery coverage, authored comments, 10y 3650 exercise entries + cardio/bodyweight/recovery ${ms.toFixed(1)}ms, no mutation`);

const legacy=W('legacy','bench','2026-01-24',[S(200,8,0)],{templateId:'upper'});delete legacy.loadType;
const mixedUnknown=structuredClone(data);mixedUnknown.workouts.push(legacy,W('explicit-u','bench','2026-01-23',[S(190,8,0)],{templateId:'upper',loadType:'unknown'}));
const strict=P.compare({data:mixedUnknown,phaseAId:'a',phaseBId:'b',exerciseId:'bench',now:'2026-01-24',set:1,metric:'weight',reps:8,templateId:'all'});
assert.equal(strict.performance.b.last.weight,90);assert.equal(strict.performance.b.unknownCount,2);assert.equal(strict.performance.templateId,'upper');
const unknown=P.compare({data:{...mixedUnknown,workouts:[legacy]},a:{from:'2026-01-24',to:'2026-01-24'},b:{from:'2026-01-24',to:'2026-01-24'},exerciseId:'bench',now:'2026-01-24'});
assert.equal(unknown.performance.comparison.comparable,false);assert.equal(unknown.performance.comparison.reasonCode,'unknown-load-type');assert.equal(unknown.performance.a.count,0);assert.equal(unknown.performance.a.unknownCount,1);
console.log('PASS strict period comparison: only confirmed same template/type, unknown excluded and counted');
