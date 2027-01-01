'use strict';
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const A=require(require('node:path').join(require('./root.cjs'), 'analysis-phase2-engine.js'));
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const S=(weight,reps,rir,restSeconds)=>({weight,reps,...(rir===undefined?{}:{rir}),...(restSeconds===undefined?{}:{restSeconds})});
const W=(id,exerciseId,date,sets,extra={})=>({id,exerciseId,date,sets,loadType:exerciseId==='lat'?'assisted':exerciseId==='bw'?'bodyweight':exerciseId==='u'?'unknown':'external',...extra});
const data={
 exercises:[{id:'bench',name:'Bänkpress',muscle:'Bröst',loadType:'external'},{id:'lat',name:'Latsdrag',muscle:'Rygg',muscleRegion:'Lats',loadType:'assisted'},{id:'curl',name:'Bicepscurl',muscle:'Biceps',loadType:'external'},{id:'unused',name:'Oanvänd',muscle:'Bröst'}],
 templates:[{id:'upper',name:'Upper idag',exerciseIds:['bench','unused']},{id:'lower',name:'Lower',exerciseIds:['curl']}],
 workouts:[
   W('b1','bench','2026-01-01',[S(80,8,2),S(80,6,1,100),S(75,8)],{templateId:'upper',templateName:'Old name'}),
   W('b2','bench','2026-01-08',[S(80,9,0),S(80,7,0,90)],{templateId:'upper',templateName:'New name'}),
   W('b3','bench','2026-01-15',[S(85,7),S(80,8,1,120)],{templateId:'upper',templateName:'Old name',rir:0}),
   W('b4','bench','2026-01-22',[S(80,10,undefined),S(80,8,2,0),S(80,7,0,86401)],{templateId:'lower',templateName:'Lower'}),
   W('b5','bench','2026-01-29',[S(80,11,0),S(75,10,0,77),S(80,8,1)],{}),
   W('l1','lat','2026-01-01',[S(30,8,0),S(30,6,0,80)],{templateId:'upper',templateName:'Old name'}),
   W('l2','lat','2026-01-08',[S(25,7,1),S(25,6,0,90)],{templateId:'upper',templateName:'New name'}),
   W('l3','lat','2026-01-15',[S(30,10,0),S(30,8,0)],{templateId:'upper',templateName:'Old name'}),
   W('c1','curl','2026-01-22',[S(10,12,undefined)],{templateId:'lower',templateName:'Lower'}),
 ],bodyWeights:[{date:'2026-01-01',weight:60},{date:'2026-01-03',weight:60.5},{date:'2026-01-08',weight:61},{date:'2026-01-31',weight:62},{date:'2026-01-31',weight:62.1}],
};
const before=JSON.stringify(data);
let o=A.overview({data,from:'2026-01-01',to:'2026-01-14'});
assert.equal(o.workouts,2);assert.equal(o.sets,9);assert.equal(o.days,14);assert.equal(o.weeks,2);close(o.workoutsPerWeek,1);close(o.setsPerWeek,4.5);assert.equal(o.rirCount,8);close(o.avgRir,4/8);close(o.rirCoverage,8/9);assert.equal(o.bodyweightCount,3);close(o.avgBodyweight,60.5);
o=A.overview({data,from:'2026-01-01',to:'2026-01-01'});assert.equal(o.days,1);close(o.workoutsPerWeek,7);assert.equal(o.sets,5);
o=A.overview({data,from:'2026-01-01',to:'2026-01-31',templateId:'none'});assert.equal(o.workouts,1);assert.equal(o.sets,3);assert.equal(o.bodyweightCount,4);close(o.avgBodyweight,(60+60.5+61+62.1)/4);
o=A.overview({data,from:'2026-02-01',to:'2026-02-07'});assert.equal(o.workouts,0);assert.equal(o.workoutsPerWeek,0);assert.equal(o.rirCoverage,null);assert.equal(o.avgRir,null);assert.equal(o.avgBodyweight,null);
o=A.overview({data,from:'2026-02-07',to:'2026-02-01'});assert.equal(o.days,null);assert.equal(o.workoutsPerWeek,null);
assert.equal(A.inclusiveDays('2024-02-28','2024-03-01'),3);assert.equal(A.inclusiveDays('2026-03-01','2026-03-01'),1);assert.equal(A.inclusiveDays('2026-02-30','2026-03-01'),null);
let rows=A.progressionRows({data,from:'2026-01-01',to:'2026-01-31',sort:'progress'});
assert.equal(rows.length,4);const by=id=>rows.find(r=>r.exerciseId===id);
assert.equal(by('bench').first.date,'2026-01-29');assert.equal(by('bench').latest.date,'2026-01-29');assert.equal(by('bench').latest.reps,11);assert.equal(by('bench').observationCount,1);assert.equal(by('bench').changePct,null);assert.equal(by('bench').previousRaw.workoutId,'b4');assert.equal(by('bench').previousRawReason,'different-template');
assert.equal(by('lat').first.weight,30);assert.equal(by('lat').latest.weight,30);assert.equal(by('lat').observationCount,2);close(by('lat').changePct,25);assert.equal(by('curl').changePct,null);assert.equal(by('unused').latest,null);
rows=A.progressionRows({data,templateId:'upper',from:'2026-02-01',to:'2026-02-07',sort:'name'});assert.deepEqual(rows.map(r=>r.exerciseId).sort(),['bench','lat','unused']);assert.ok(rows.every(x=>x.latest===null));
rows=A.progressionRows({data,templateId:'none'});assert.deepEqual(rows.map(r=>r.exerciseId),['bench']);
rows=A.progressionRows({data,group:'Brost',query:'bankpress'});assert.deepEqual(rows.map(r=>r.exerciseId),['bench']);
rows=A.progressionRows({data,query:'lats rygg'});assert.deepEqual(rows.map(r=>r.exerciseId),['lat']);
rows=A.progressionRows({data,sort:'latest'});assert.deepEqual(rows.map(r=>r.exerciseId),['bench','curl','lat','unused']);
const mixed={...data,workouts:[...data.workouts,W('b6','bench','2026-02-05',[S(20,12,0)],{loadType:'assisted'})]};
rows=A.progressionRows({data:mixed});assert.equal(rows.find(r=>r.exerciseId==='bench').changePct,null);
let s=A.setAnalysis({data,exerciseId:'bench',setIndex:2});assert.equal(s.workout.id,'b5');assert.equal(s.sets[0].changePct,null);assert.equal(s.sets[1].changePct,null);assert.equal(s.sets[1].restSeconds,77);assert.equal(s.history.weight,80);assert.equal(s.history.totalWorkouts,1);assert.equal(s.history.comparisonCount,0);assert.equal(s.history.coverage,0);assert.equal(s.history.avgChangePct,null);assert.equal(s.history.restCount,0);
s=A.setAnalysis({data,exerciseId:'bench',templateId:'upper',weight:80,setIndex:2});assert.equal(s.history.totalWorkouts,2);assert.equal(s.history.comparisonCount,2);close(s.history.avgChangePct,(-25+(7-9)/9*100)/2);assert.equal(s.history.restCount,2);
s=A.setAnalysis({data,exerciseId:'bench',templateId:'lower',weight:80,setIndex:2});assert.equal(s.history.points[0].restSeconds,0);
s=A.setAnalysis({data,exerciseId:'bench',weight:85,setIndex:2});assert.equal(s.workout.id,'b3');assert.equal(s.history.comparisonCount,0);assert.equal(s.history.avgChangePct,null);assert.equal(s.history.totalWorkouts,1);assert.equal(s.history.coverage,0);assert.equal(s.sets[0].rir,null);assert.equal(s.sets[1].changePct,null);
s=A.setAnalysis({data,exerciseId:'bench',from:'2026-01-22',to:'2026-01-22',setIndex:3});assert.equal(s.sets[2].restSeconds,null);assert.equal(s.history.points[0].restSeconds,null);assert.equal(s.history.restCount,0);close(s.history.avgChangePct,-30);
s=A.setAnalysis({data,exerciseId:'lat',setIndex:2});assert.equal(s.history.weight,30);assert.equal(s.history.totalWorkouts,2);assert.equal(s.history.comparisonCount,2);assert.equal(s.history.restCount,1);close(s.history.avgChangePct,-22.5);
s=A.setAnalysis({data,exerciseId:'unused'});assert.equal(s.workout,null);assert.equal(s.history.coverage,null);assert.deepEqual(s.sets,[]);
let c=A.periodCompare({data,a:{from:'2026-01-01',to:'2026-01-07'},b:{from:'2026-01-08',to:'2026-01-21'},exerciseId:'bench'});
assert.equal(c.a.days,7);assert.equal(c.b.days,14);assert.equal(c.a.workoutsPerWeek,1);assert.equal(c.b.workoutsPerWeek,1);assert.equal(c.a.representative.date,'2026-01-01');assert.equal(c.b.representative.date,'2026-01-15');assert.ok(c.comparison.changePct>0);assert.equal(c.comparison.comparable,true);
c=A.periodCompare({data,a:{from:'2026-01-01',to:'2026-01-07'},b:{from:'2026-01-08',to:'2026-01-08'},exerciseId:'lat'});assert.equal(c.comparison.comparable,false);assert.equal(c.comparison.changePct,null);assert.ok(c.comparison.reason);
c=A.periodCompare({data,a:{from:'2026-01-01',to:'2026-01-07'},b:{from:'2026-01-15',to:'2026-01-21'},exerciseId:'lat',set:2});assert.equal(c.comparison.comparable,true);close(c.comparison.changePct,(8-6)/6*100);
c=A.periodCompare({data,a:{from:'2026-01-01',to:'2026-01-07'},b:{from:'2026-01-08',to:'2026-01-21'},exerciseId:'bench',templateId:'none'});assert.equal(c.a.representative,null);assert.equal(c.a.workouts,0);assert.equal(c.a.bodyweightCount,2);
let r=A.records({data,from:'2026-01-01',to:'2026-01-01'});assert.equal(r.totalCount,0); // first observed set is baseline
r=A.records({data,from:'2026-01-08',to:'2026-01-08'});assert.ok(r.totalCount>0);assert.ok(r.events.every(x=>x.date==='2026-01-08'));assert.ok(r.events.some(x=>x.exerciseId==='lat'&&x.groupKey==='weight'));assert.ok(r.events.some(x=>x.exerciseId==='bench'&&x.estimated));assert.equal(r.actualCount+r.estimatedCount,r.totalCount);assert.equal(r.categories.reduce((n,x)=>n+x.count,0),r.totalCount);
assert.equal(JSON.stringify(data),before);
const big={exercises:Array.from({length:60},(_,i)=>({id:'ex'+i,name:'Exercise '+i,muscle:'Bröst',loadType:'external'})),workouts:[],templates:[],bodyWeights:[]};
for(let i=0;i<3650;i++){
 const date=new Date(Date.UTC(2016,0,i+1)).toISOString().slice(0,10);
 for(let j=0;j<5;j++)big.workouts.push(W('w'+i+'-'+j,'ex'+((i*5+j)%60),date,[S(30+i%60,6+i%10,1),S(30+i%60,5+i%10,0,120),S(30+i%60,4+i%10,null,120)]));
}
const start=performance.now();rows=A.progressionRows({data:big});const progressMs=performance.now()-start;
assert.equal(rows.length,60);assert.ok(rows.every(row=>row.trend.length<=30&&row.observationCount>30));assert.ok(rows.every(row=>row.trend[0].date===row.first.date&&row.trend.at(-1).date===row.latest.date));
const rStart=performance.now();r=A.records({data:big});const recordsMs=performance.now()-rStart;assert.ok(r.totalCount>0);assert.ok(recordsMs<10000,`Records slow: ${recordsMs}ms`);assert.ok(progressMs<10000,`Progress slow: ${progressMs}ms`);
console.log(`PASS phase 2: inclusive rates, 6 search/sort cases, historical snapshot+load type, same-weight rep comparisons, explicit rest/RIR, period compare, PR baseline; 10y ${big.workouts.length} exercise entries (${big.workouts.length*3} sets): progression ${progressMs.toFixed(1)}ms, records ${recordsMs.toFixed(1)}ms`);

// Scoped progression: latest selected set, same stable template ID, same
// recorded assistance/bodyweight, and a previous comparable entry outside range.
rows=A.progressionRows({data,sameTemplate:true,from:'2026-01-15',to:'2026-01-15',set:2,templateId:'upper'});
assert.equal(by('bench').latest.setIndex,2);assert.equal(by('bench').latest.rir,1);
assert.equal(by('bench').previous.workoutId,'b2');assert.equal(by('bench').previous.rir,0);
assert.equal(by('bench').previousInRange,false);assert.equal(by('bench').observationCount,1);assert.equal(by('bench').changePct,null);
assert.equal(by('lat').previous.workoutId,'l1');assert.equal(by('lat').previous.weight,30);assert.equal(by('lat').previousInRange,false);
rows=A.progressionRows({data,sameTemplate:true,from:'2026-01-01',to:'2026-01-31'});
assert.equal(by('bench').latest.workoutId,'b5');assert.equal(by('bench').previous,null);assert.equal(by('bench').observationCount,1);
assert.equal(by('lat').observationCount,2);close(by('lat').changePct,25);assert.equal(by('unused').loggedCount,0);
rows=A.progressionRows({data,sameTemplate:true,templateId:'upper',set:3});
assert.equal(by('bench').latest.workoutId,'b1');assert.equal(by('lat').latest,null);assert.equal(by('lat').loggedCount,3);
const added={...data,exercises:[...data.exercises,{id:'bw',name:'Chins',loadType:'bodyweight'},{id:'u',name:'Unknown',loadType:'unknown'}],workouts:[...data.workouts,
 W('bw1','bw','2026-01-01',[S(0,6,0)],{templateId:'upper'}),W('bw2','bw','2026-01-08',[S(5,6,1)],{templateId:'upper'}),W('bw3','bw','2026-01-15',[S(0,9,0)],{templateId:'upper'}),
 W('u1','u','2026-01-01',[S(25,8)]),W('u2','u','2026-01-08',[S(30,8)])]};
rows=A.progressionRows({data:added,sameTemplate:true});assert.equal(by('bw').previous.workoutId,'bw1');close(by('bw').changePct,50);
assert.equal(by('u').latest.weight,30);assert.equal(by('u').latest.value,null);assert.equal(by('u').previousReason,'unknown-load-type');assert.equal(by('u').previousRaw.weight,25);assert.equal(by('u').previous,null);assert.equal(by('u').changePct,null);
assert.equal(JSON.stringify(data),before);
rows=A.progressionRows({data:big,sameTemplate:true,set:2});
assert.ok(rows.every(row=>row.trend.length<=30&&row.latest.setIndex===2&&row.observationCount>30));
console.log('PASS scoped progression: exact set, same template/load, outside-range prior, RIR zero, bodyweight/assistance, unknown load, empty set, large history');

const oldMissing=W('missing','bench','2026-01-27',[S(190,19,0)],{templateId:'upper'});delete oldMissing.loadType;
const mixedLegacy={...data,workouts:[...data.workouts,oldMissing,W('newknown','bench','2026-01-30',[S(86,8,0),S(86,7,0,0)],{templateId:'upper'})]};
let row=A.progressionRows({data:mixedLegacy,templateId:'upper',set:1}).find(r=>r.exerciseId==='bench');
assert.equal(row.latest.workoutId,'newknown');assert.equal(row.previousRaw.workoutId,'missing');assert.equal(row.previousRawReason,'unknown-load-type');assert.equal(row.previous.workoutId,'b3');
assert.equal(row.observationCount,4);assert.ok(row.trend.every(p=>p.date!=='2026-01-27'));
assert.equal(A.records({data:mixedLegacy}).events.some(e=>e.workoutId==='missing'),false);
const onlyUnknown={exercises:[{id:'bench',loadType:'external'}],workouts:[oldMissing,{...oldMissing,id:'missing2',date:'2026-01-28',sets:[S(200,8,0),S(200,6,0,0)]}]};
const us=A.setAnalysis({data:onlyUnknown,exerciseId:'bench'});
assert.equal(us.sets[1].weight,200);assert.equal(us.sets[1].restSeconds,0);assert.equal(us.sets[1].changePct,null);assert.equal(us.history.comparisonCount,0);assert.equal(us.history.reason,'unknown-load-type');
console.log('PASS raw unknown prior retained with reason and older safe comparison, no unknown PR or set trend');
