import {makeWorker,randomPassword,mailToken} from './worker-harness.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const h=makeWorker();
try{
 const {send,messages,sqlite}=h;
 const post=(path,body,token)=>send(path,{method:'POST',body,token});
 const email=randomUUID()+'@example.invalid',password=randomPassword();
 assert.equal((await post('/auth/register',{email,password})).status,202);
 assert.equal((await post('/auth/verify/confirm',{token:mailToken(messages[0])})).status,200);
 const login=await post('/auth/login',{email,password});
 assert.equal(login.status,200);
 const {token}=login.data;
 assert.equal((await send('/me',{token})).headers['x-gymlogg-data-schema'],'10');
 const timestamp='2026-12-30T00:00:00.000Z';
 const ex=(id,markers)=>({id,name:'Exercise '+id,muscle:'Ben',muscleRegion:'Framsida lår',loadType:'external',secondaryMuscles:[],weightStepKg:1.25,createdAt:timestamp,...(markers!==undefined?{executionMarkers:markers}:{})});
 const note='PRIVATE_TEST_'+randomUUID();
 const m1={id:'a',date:'2026-12-19',type:'technique',note};
 const m2={id:'b',date:'2026-12-19',type:'rom'};
 const m3={id:'c',date:'2026-12-30',type:'machine'};
 const m4={id:'D',date:'2026-12-30',type:'break'};
 const original={exercises:[ex('a',[m1]),ex('b'),ex('never-marked')],workouts:[{id:'w',exerciseId:'a',date:'2026-12-19',loadType:'external',primaryMuscle:'Ben',secondaryMuscles:[],sets:[{weight:220,reps:8,rir:0,restSeconds:180}]}],templates:[],bodyWeights:[{id:'bw',date:'2026-12-30',weight:61.95}],trainingPhases:[{id:'p',name:'Building',startDate:'2026-12-15',createdAt:timestamp,updatedAt:timestamp}],cardioEntries:[{id:'c',date:'2026-12-30',activity:'bike',durationMinutes:10,planId:'cp',templateId:'t',templateName:'Lower',createdAt:timestamp,updatedAt:timestamp}],cardioPlans:[{id:'cp',activity:'bike',weekdays:[],templateIds:['t'],templateDays:[{templateId:'t',weekdays:[1]}],createdAt:timestamp,updatedAt:timestamp}]};
 const put=(data,revision,version=9)=>send('/sync',{method:'PUT',body:{data,baseRevision:revision,...(version===null?{}:{dataSchemaVersion:version})},token});
 const get=async()=>{const r=await send('/sync',{token});assert.equal(r.status,200);return r.data.data};
 const find=(data,id)=>data.exercises.find(e=>e.id===id);
 const restore=(sourceRevision,baseRevision,version=9)=>post('/sync/restore',{sourceRevision,baseRevision,currentPassword:password,confirm:true,...(version===null?{}:{dataSchemaVersion:version})},token);
 let rev=0, cloud;
 // Legacy new accounts can't insert pass-through v9 fields; v8 remains
 // authoritative over its own preference. No marker in old revision 1.
 assert.equal((await put(original,rev++,8)).status,200);cloud=await get();
 assert.equal(find(cloud,'a').executionMarkers,undefined);
 assert.equal(find(cloud,'a').weightStepKg,1.25);
 const before=structuredClone(cloud);
 let update=structuredClone(cloud);
 find(update,'a').executionMarkers=[m3,m2,{...m1,note:'  '+note+'\n'},{...m4,note:'   '}];
 find(update,'b').executionMarkers=[{id:'other',type:'custom',date:'2024-02-29',note:'Earlier setup'}];
 find(update,'a').weightStepKg=0.25;
 assert.equal((await put(update,rev++)).status,200);cloud=await get();
 const canonical=[m1,m2,m4,m3];
 assert.deepEqual(find(cloud,'a').executionMarkers,canonical);
 assert.equal(find(cloud,'a').weightStepKg,.25);
 assert.equal(find(cloud,'never-marked').executionMarkers,undefined);
 assert.deepEqual(cloud.workouts,before.workouts);
 assert.deepEqual(cloud.bodyWeights,before.bodyWeights);
 assert.deepEqual(cloud.trainingPhases,before.trainingPhases);
 assert.deepEqual(cloud.cardioEntries,before.cardioEntries);
 assert.deepEqual(cloud.cardioPlans,before.cardioPlans);
 // Strict marker whitelist, bounds, impossible dates, duplicates, malformed notes.
 for(const bad of [
   null,{},'string',true,[null],[[]],[{}],[{...m1,id:''}],[{...m1,id:'x'.repeat(129)}],
   [{...m1,id:12}],[{...m1,date:'2026-02-29'}],[{...m1,date:'2026-13-01'}],[{...m1,date:'2026-12-19T00:00:00Z'}],
   [{...m1,date:'2026-1-01'}],[{...m1,type:'unknown'}],[{...m1,type:1}],[{...m1,type:['technique']}],
   [{...m1,note:null}],[{...m1,note:3}],[{...m1,note:'x'.repeat(501)}],
   [{...m1,garminToken:'blocked'}],[{...m1,id:'dup'},{...m2,id:'dup'}],
   [{...m1,exerciseId:'b'}],Array.from({length:201},(_,i)=>({...m1,id:String(i)}))
 ]){
   update=structuredClone(cloud);find(update,'a').executionMarkers=bad;
   assert.equal((await put(update,rev)).status,400);
 }
 update=structuredClone(cloud);update.workouts[0].executionMarkers=[m1];assert.equal((await put(update,rev)).status,400);
 assert.deepEqual(await get(),cloud);
 for(const version of [8,7,6,5,4,3,2,1,null,11]){
   update=structuredClone(cloud);
   delete find(update,'a').executionMarkers;
   find(update,'b').executionMarkers=[]; // pass-through clear attempt must not erase
   find(update,'never-marked').executionMarkers=[m1]; // pass-through add attempt
   // Genuine v8 preference change; no authority for older versions.
   find(update,'a').weightStepKg=version===8?0.5:2.5;
   find(update,'a').name='Renamed '+String(version);
   assert.equal((await put(update,rev++,version)).status,200);
   cloud=await get();
   assert.deepEqual(find(cloud,'a').executionMarkers,canonical);
   assert.equal(find(cloud,'a').weightStepKg,.5);
   assert.equal(find(cloud,'b').executionMarkers[0].id,'other');
   assert.equal(find(cloud,'never-marked').executionMarkers,undefined);
 }
 // New clients may be upgraded from disk missing this key. Preserve on
 // omission, allow metadata edits and explicit change by schema9.
 update=structuredClone(cloud);delete find(update,'a').executionMarkers;
 find(update,'a').weightStepKg=null;
 delete find(update,'a').muscleRegion;
 update.trainingPhases=[];
 update.cardioPlans[0].templateDays=[];
 assert.equal((await put(update,rev++)).status,200);cloud=await get();
 assert.deepEqual(find(cloud,'a').executionMarkers,canonical);
 assert.equal(find(cloud,'a').weightStepKg,null);
 assert.equal(find(cloud,'a').muscleRegion,undefined);
 assert.equal(cloud.trainingPhases.length,0);
 assert.equal(cloud.cardioPlans[0].templateDays,undefined);
 // Explicit clear and all type enumerations are valid; marker identity
 // is per exercise; several distinct markers on the same day are valid.
 update=structuredClone(cloud);
 find(update,'a').executionMarkers=[];
 find(update,'b').executionMarkers=['machine','technique','rom','grip','seat','foot','break','custom'].map(type=>({id:type,date:'2026-12-19',type,note:'x'.repeat(500)}));
 assert.equal((await put(update,rev++)).status,200);cloud=await get();
 assert.deepEqual(find(cloud,'a').executionMarkers,[]);
 assert.equal(find(cloud,'b').executionMarkers.length,8);
 // Conflict response exposes exact current, encrypted-marker data only
 // to the authenticated user; stale snapshot cannot mutate it.
 const conflict=await put(before,rev-1,8);
 assert.equal(conflict.status,409);
 assert.equal(conflict.data.revision,rev);
 assert.deepEqual(find(conflict.data.data,'a').executionMarkers,[]);
 assert.deepEqual(await get(),cloud);
 const beforeRestore=structuredClone(cloud);
 // Legacy restore explicitly restores old strength data, but cannot undo
 // a newer marker deletion/change (still-present stable exercise).
 let rr=await restore(2,rev,8);assert.equal(rr.status,200);rev=rr.data.revision;cloud=await get();
 assert.deepEqual(find(cloud,'a').executionMarkers,[]);
 assert.deepEqual(find(cloud,'b').executionMarkers,find(beforeRestore,'b').executionMarkers);
 // Schema9 exact restore knows and intentionally restores marker history.
 rr=await restore(2,rev);assert.equal(rr.status,200);rev=rr.data.revision;cloud=await get();
 assert.deepEqual(find(cloud,'a').executionMarkers,canonical);
 assert.equal(find(cloud,'b').executionMarkers[0].id,'other');
 // Legacy restore of revision predating markers must retain them.
 rr=await restore(1,rev,null);assert.equal(rr.status,200);rev=rr.data.revision;cloud=await get();
 assert.deepEqual(find(cloud,'a').executionMarkers,canonical);
 assert.equal(find(cloud,'b').executionMarkers[0].id,'other');
 // Schema9 explicit restore to old snapshot legitimately removes history.
 rr=await restore(1,rev);assert.equal(rr.status,200);rev=rr.data.revision;cloud=await get();
 assert.equal(find(cloud,'a').executionMarkers,undefined);
 assert.equal(find(cloud,'b').executionMarkers,undefined);
 // Exact 200 bound accepted. Exercise deletion via normal legacy write
 // must not resurrect exercise or marker; no sibling/name-ID guesses.
 update=structuredClone(cloud);find(update,'a').executionMarkers=Array.from({length:200},(_,i)=>({id:String(i),date:'2026-12-19',type:'grip'}));
 assert.equal((await put(update,rev++)).status,200);cloud=await get();
 assert.equal(find(cloud,'a').executionMarkers.length,200);
 update=structuredClone(cloud);update.exercises=update.exercises.filter(x=>x.id!=='a');
 update.exercises.push(ex('new-id'));update.exercises.at(-1).name=original.exercises[0].name;
 assert.equal((await put(update,rev++,8)).status,200);cloud=await get();
 assert.equal(find(cloud,'a'),undefined);assert.equal(find(cloud,'new-id').executionMarkers,undefined);
 assert.deepEqual(cloud.workouts,before.workouts);
 // Primary and every retained revision encrypted, and listing exposes
 // metadata only. No plaintext marker note in any stored frame.
 const primary=sqlite.prepare('SELECT data,revision,typeof(data) AS t FROM sync_data').get();
 assert.equal(primary.revision,rev);assert.equal(primary.t,'blob');
 assert.equal(Buffer.from(primary.data).subarray(0,4).toString(),'GLG1');
 for(const row of sqlite.prepare('SELECT data,typeof(data) AS t FROM sync_versions').all()){
   assert.equal(row.t,'blob');const bytes=Buffer.from(row.data);
   assert.equal(bytes.subarray(0,4).toString(),'GLG1');assert.equal(bytes.includes(note),false);
 }
 const listing=await send('/sync/backups',{token});assert.equal(listing.status,200);
 assert.equal(JSON.stringify(listing.data).includes(note),false);
 console.log('PASS schema9 canonical markers, strict validation, omission vs explicit clear, legacy writes/restores, v8 preference authority, same-day markers, conflicts, deletion and encrypted backup/restore');
}finally{h.close();}
