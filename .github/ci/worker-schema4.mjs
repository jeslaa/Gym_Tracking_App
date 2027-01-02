import {makeWorker,randomPassword} from './worker-harness.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const harness=makeWorker();
try{const {send,messages}=harness;
const post=(path,body,token)=>send(path,{method:'POST',body,token});
const email=randomUUID()+'@example.invalid',password=randomPassword();
assert.equal((await post('/auth/register',{email,password})).status,202);
assert.equal((await post('/auth/verify/confirm',{token:messages[0].textContent.match(/token=([\w-]+)/)[1]})).status,200);
const reg=await post('/auth/login',{email,password});const token=reg.data.token;
assert.equal((await send('/me',{token})).headers['x-gymlogg-data-schema'],'10');
const value={exercises:[{id:'a',name:'Bench',muscle:'Bröst',muscleRegion:'Övre bröst',loadType:'external',secondaryMuscles:['Axlar','Triceps']},{id:'b',name:'Row',muscle:'Rygg',secondaryMuscles:['Biceps']}],
workouts:[{id:'w',exerciseId:'a',date:'2026-12-30',sets:[{reps:8,weight:75,rir:0,restSeconds:0},{reps:6,weight:75,rir:1.5,restSeconds:240},{reps:5,weight:75,restSeconds:86400}],templateId:'upper-a',templateName:'Upper A',exerciseIndex:0,loadType:'external',primaryMuscle:'Bröst',primaryMuscleRegion:'Övre bröst',secondaryMuscles:['Axlar','Triceps']},{id:'old',exerciseId:'b',date:'2026-12-30',sets:[{reps:8,weight:60}],primaryMuscle:'Rygg',secondaryMuscles:[]}],templates:[],activeTemplateSession:null,selectedExerciseId:'a',bodyWeights:[]};
const sync=(data,baseRevision,version=4)=>send('/sync',{method:'PUT',body:{data,baseRevision,...(version===null?{}:{dataSchemaVersion:version})},token});
const get=async()=>(await send('/sync',{token})).data.data;
const copy=structuredClone;
assert.equal((await sync(value,0)).status,200);
let cloud=await get();
assert.deepEqual(cloud.workouts[0].secondaryMuscles,['Axlar','Triceps']);assert.equal(cloud.workouts[0].primaryMuscleRegion,'Övre bröst');
assert.deepEqual(cloud.workouts[1].secondaryMuscles,[]);
assert.deepEqual(cloud.workouts[0].sets.map(s=>s.restSeconds),[0,240,86400]);
for(const [field,bad] of [['primaryMuscle','Chest'],['primaryMuscle',null],['primaryMuscleRegion','Lats'],['secondaryMuscles',['Bröst']],['secondaryMuscles',['Axlar','Axlar']],['secondaryMuscles',['Shoulder']],['secondaryMuscles',null],['secondaryMuscles',undefined]]) {
 let invalid=copy(cloud);invalid.workouts[0][field]=bad;assert.equal((await sync(invalid,1)).status,400,field);
}
for(const bad of [-1,86401,1.5,'1',null,{}]) {let invalid=copy(cloud);invalid.workouts[0].sets[0].restSeconds=bad;assert.equal((await sync(invalid,1)).status,400);}
let invalid=copy(cloud);invalid.exercises[0].secondaryMuscles=['Bröst'];assert.equal((await sync(invalid,1)).status,400);
const strip=(data,version)=>{const d=copy(data);for(const e of d.exercises){delete e.secondaryMuscles;if(version<3)delete e.loadType;if(version<2)delete e.muscleRegion;}for(const w of d.workouts){delete w.primaryMuscle;delete w.primaryMuscleRegion;delete w.secondaryMuscles;if(version<3){delete w.exerciseIndex;delete w.loadType;}if(version<2){delete w.templateId;delete w.templateName;}for(const set of w.sets){delete set.restSeconds;if(version<2)delete set.rir;}}return d};
let v3=strip(cloud,3);v3.exercises[0].muscle='Axlar';delete v3.exercises[0].muscleRegion;v3.workouts[0].date='2026-12-29';v3.workouts[0].sets[2].reps=4;
assert.equal((await sync(v3,1,3)).status,200);cloud=await get();
assert.deepEqual(cloud.exercises[0].secondaryMuscles,['Triceps'],'new primary is excluded');
assert.equal(cloud.workouts[0].primaryMuscle,'Bröst');assert.deepEqual(cloud.workouts[0].secondaryMuscles,['Axlar','Triceps']);assert.equal(cloud.workouts[0].sets[0].restSeconds,0);assert.equal(cloud.workouts[0].sets[1].restSeconds,240);assert.equal(cloud.workouts[0].sets[2].restSeconds,undefined);
let v2=strip(cloud,2);v2.workouts[0].sets.pop();assert.equal((await sync(v2,2,2)).status,200);cloud=await get();assert.equal(cloud.workouts[0].exerciseIndex,0);assert.equal(cloud.workouts[0].sets[1].restSeconds,240);
let v1=strip(cloud,1);v1.workouts=v1.workouts.filter(w=>w.id!=='old');v1.exercises=v1.exercises.filter(e=>e.id!=='b');assert.equal((await sync(v1,3,null)).status,200);cloud=await get();assert.equal(cloud.workouts.length,1);assert.equal(cloud.exercises.length,1);assert.equal(cloud.workouts[0].sets[0].rir,0);assert.equal(cloud.workouts[0].sets[1].restSeconds,240);assert.equal(cloud.workouts[0].loadType,'external');
let v4=copy(cloud);delete v4.workouts[0].sets[0].restSeconds;v4.exercises[0].secondaryMuscles=[];delete v4.workouts[0].primaryMuscle;delete v4.workouts[0].primaryMuscleRegion;delete v4.workouts[0].secondaryMuscles;assert.equal((await sync(v4,4,4)).status,200);cloud=await get();assert.equal(cloud.workouts[0].sets[0].restSeconds,undefined);assert.equal(cloud.workouts[0].primaryMuscle,undefined);assert.deepEqual(cloud.exercises[0].secondaryMuscles,[]);
assert.equal((await sync(value,4,4)).status,409);
console.log('PASS schema4 whitelist, zero and max rest, canonical distinct secondaries, historic snapshots, v1/v2/v3 preserve, v4 clears, stable identity, no deletion resurrection, revision conflict');

}finally{harness.close();}
