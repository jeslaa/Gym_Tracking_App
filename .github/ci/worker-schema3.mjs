import {makeWorker,randomPassword} from './worker-harness.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const harness=makeWorker();
try{const {send,messages}=harness;
const post=(path,body,token)=>send(path,{method:'POST',body,token});
const email=randomUUID()+'@example.invalid',password=randomPassword();
assert.equal((await post('/auth/register',{email,password})).status,202);
assert.equal((await post('/auth/verify/confirm',{token:messages[0].textContent.match(/token=([\w-]+)/)[1]})).status,200);
const reg=await post('/auth/login',{email,password});assert.equal(reg.status,200);const token=reg.data.token;
assert.equal((await send('/me',{token})).headers['x-gymlogg-data-schema'],'10');
const stamp='2026-01-01T00:00:00.000Z';
const value={exercises:[
{id:'a',name:'Bänkpress',muscle:'Bröst',muscleRegion:'Övre bröst',loadType:'external',createdAt:stamp},
{id:'b',name:'Chins',muscle:'Rygg',muscleRegion:'Lats',loadType:'bodyweight',createdAt:stamp},
{id:'c',name:'Assisterad chins',muscle:'Rygg',loadType:'assisted',createdAt:stamp},
{id:'legacy',name:'Legacy',muscle:'Ben',createdAt:stamp}],
workouts:[
{id:'w',exerciseId:'a',date:'2026-12-30',sets:[{reps:8,weight:75,rir:0},{reps:6,weight:75,rir:1.5}],templateId:'upper-a',templateName:'Upper A',exerciseIndex:0,loadType:'external'},
{id:'w2',exerciseId:'b',date:'2026-12-30',sets:[{reps:8,weight:0}],templateId:'upper-a',templateName:'Upper A',exerciseIndex:1,loadType:'bodyweight'},
{id:'w3',exerciseId:'c',date:'2026-12-30',sets:[{reps:8,weight:20}],loadType:'assisted'},
{id:'w4',exerciseId:'legacy',date:'2026-12-30',sets:[{reps:8,weight:0}],loadType:'unknown'},
{id:'untyped',exerciseId:'a',date:'2026-12-29',sets:[{reps:7,weight:70}]}],templates:[],activeTemplateSession:null,selectedExerciseId:'a',bodyWeights:[]};
const sync=(data,baseRevision,version=3)=>send('/sync',{method:'PUT',body:{data,baseRevision,...(version===null?{}:{dataSchemaVersion:version})},token});
const get=async()=>(await send('/sync',{token})).data.data;
const copy=structuredClone;
assert.equal((await sync(value,0)).status,200);
let cloud=await get();
assert.equal(cloud.exercises[0].loadType,'external');assert.equal(cloud.exercises[1].loadType,'bodyweight');
assert.equal(cloud.exercises[2].loadType,'assisted');assert.equal(cloud.exercises[3].loadType,undefined);
assert.equal(cloud.workouts[0].exerciseIndex,0);assert.equal(cloud.workouts[1].exerciseIndex,1);
assert.equal(cloud.workouts[3].loadType,'unknown');assert.equal(cloud.workouts[4].loadType,undefined);
assert.equal(cloud.workouts[0].sets[0].rir,0);
for(const [field,bad] of [['loadType','External'],['loadType',null],['loadType',{nested:'external'}],['exerciseIndex',-1],['exerciseIndex',0.5],['exerciseIndex',500],['exerciseIndex',null],['exerciseIndex','0']]){
 let invalid=copy(cloud);invalid.workouts[0][field]=bad;assert.equal((await sync(invalid,1)).status,400,field);
}
let invalid=copy(cloud);invalid.exercises[0].loadType='random';assert.equal((await sync(invalid,1)).status,400);
invalid=copy(cloud);invalid.workouts[2].exerciseIndex=0;assert.equal((await sync(invalid,1)).status,400,'index without template');
const stripV3=d=>{d=copy(d);for(const exercise of d.exercises)delete exercise.loadType;for(const w of d.workouts){delete w.loadType;delete w.exerciseIndex}return d};
const stripV2=d=>{d=stripV3(d);for(const e of d.exercises)delete e.muscleRegion;for(const w of d.workouts){delete w.templateId;delete w.templateName;for(const set of w.sets)delete set.rir}return d};
let v2=stripV3(cloud);v2.workouts[0].note='Changed note';v2.workouts[0].date='2026-12-28';delete v2.exercises[0].muscleRegion;delete v2.workouts[0].sets[0].rir;
assert.equal((await sync(v2,1,2)).status,200);cloud=await get();
assert.equal(cloud.exercises[0].muscleRegion,undefined,'v2 explicit clearing');
assert.equal(cloud.workouts[0].sets[0].rir,undefined);
assert.equal(cloud.workouts[0].loadType,'external','v2 date edit retains load snapshot');
assert.equal(cloud.workouts[0].exerciseIndex,0,'v2 date edit retains historical order');
assert.equal(cloud.workouts[1].exerciseIndex,1);
let v1=stripV2(cloud);v1.workouts[0].sets[1].reps=5;
assert.equal((await sync(v1,2,null)).status,200);cloud=await get();
assert.equal(cloud.exercises[1].muscleRegion,'Lats');assert.equal(cloud.exercises[1].loadType,'bodyweight');
assert.equal(cloud.workouts[0].templateId,'upper-a');assert.equal(cloud.workouts[0].exerciseIndex,0);
assert.equal(cloud.workouts[0].sets[1].rir,undefined,'v1 changed set must not keep old RIR');
assert.equal(cloud.workouts[1].loadType,'bodyweight');
v2=stripV3(cloud);v2.workouts[0].templateId='another-mall';v2.workouts[0].templateName='Other';delete v2.workouts[1].templateId;delete v2.workouts[1].templateName;
v2.workouts=v2.workouts.filter(w=>w.id!=='w3');v2.exercises=v2.exercises.filter(e=>e.id!=='c');
assert.equal((await sync(v2,3,2)).status,200);cloud=await get();
assert.equal(cloud.workouts[0].exerciseIndex,undefined,'v2 template change cannot inherit old index');
assert.equal(cloud.workouts[0].loadType,'external');
assert.equal(cloud.workouts[1].templateId,undefined,'v2 explicit template clear');
assert.equal(cloud.workouts[1].exerciseIndex,undefined);
assert.equal(cloud.workouts.some(w=>w.id==='w3'),false);assert.equal(cloud.exercises.some(e=>e.id==='c'),false);
let v3=stripV3(cloud);v3.workouts[0].loadType='unknown';
assert.equal((await sync(v3,4,3)).status,200);cloud=await get();
assert.equal(cloud.exercises[0].loadType,undefined,'v3 explicit loadType clear');
assert.equal(cloud.workouts[0].loadType,'unknown');assert.equal(cloud.workouts[1].loadType,undefined);
assert.equal((await sync(value,4,3)).status,409);
console.log('PASS schema3, strict loadType/order whitelist, legacy v1/v2 retention, v2 clearing of v2 fields, date edit retention, no stale template order on template change or clear, deliberate v3 clearing, deletion and revision conflict');

}finally{harness.close();}
