import {makeWorker,randomPassword} from './worker-backup-harness.mjs';import {randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
const w=makeWorker();
try{const {send,sqlite,messages,env}=w;
const post=(path,body,token)=>send(path,{method:'POST',body,token});
const email=randomUUID()+'@example.invalid',password=randomPassword();await post('/auth/register',{email,password});
await post('/auth/verify/confirm',{token:messages[0].textContent.match(/token=([\w-]+)/)[1]});const login=await post('/auth/login',{email,password});const user=login.data.user.id,token=login.data.token;
const now=new Date().toISOString();
const old={exercises:[{id:'a',name:'Legacy',muscle:'Ben'}],workouts:[{id:'w',exerciseId:'a',date:'2026-01-01',sets:[{reps:8,weight:25}]}]};
const raw=JSON.stringify(old);
sqlite.prepare('INSERT INTO sync_data (user_id,data,revision,updated_at) VALUES(?,?,?,?)').run(user,raw,17,now);
const get=()=>send('/sync',{token});const sync=(baseRevision,data=old)=>send('/sync',{method:'PUT',body:{data,baseRevision},token});
const cron=async()=>{let p;await w.worker.scheduled({scheduledTime:Date.now()},env,{waitUntil(v){p=v}});await p};
assert.equal((await get()).status,200);assert.equal((await get()).data.data.workouts.length,1);
await cron();assert.equal(sqlite.prepare('SELECT count(*) n FROM sync_versions').get().n,1);
w.setStageB();await cron();assert.equal(sqlite.prepare('SELECT typeof(data) AS t FROM sync_data').get().t,'blob');assert.equal((await get()).data.data.workouts.length,1);
sqlite.prepare('DELETE FROM sync_data WHERE user_id=?').run(user);
assert.equal((await get()).data.revision,0);assert.equal((await sync(0)).status,409,'ordinary sync cannot bypass surviving backup history');
let restored=await post('/sync/restore',{sourceRevision:17,baseRevision:0,currentPassword:password,confirm:true},token);assert.equal(restored.status,200);assert.equal(restored.data.revision,18);assert.equal((await get()).data.data.exercises[0].name,'Legacy');
const intact=sqlite.prepare('SELECT data FROM sync_data').get().data;
sqlite.prepare('UPDATE sync_data SET data=? WHERE user_id=?').run('{"invalid":true}',user);
assert.equal((await get()).status,500);assert.equal((await sync(18)).status,500);assert.equal(await (async()=>{try{await cron();return true}catch{return false}})(),false);assert.equal(sqlite.prepare('SELECT revision FROM sync_data').get().revision,18);
assert.equal(sqlite.prepare('SELECT count(*) n FROM sync_versions').get().n,2);
sqlite.prepare('UPDATE sync_data SET data=? WHERE user_id=?').run(intact,user);
assert.equal((await get()).status,200);
console.log('PASS valid oldest minimal legacy JSON, bounded migration, missing-primary explicit restore to new revision, malformed stored legacy fails closed without primary/history mutation');

}finally{w.close();}
