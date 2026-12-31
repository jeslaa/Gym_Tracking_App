import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const root=createRequire(import.meta.url)('./root.cjs'),sourceFile=resolve(root,'sync-worker.js');
const source=readFileSync(sourceFile,'utf8');
const occurrences=[...source.matchAll(/^const ENCRYPT_PRIMARY = true;[^\r\n]*$/gm)];
assert.equal(occurrences.length,1,'Final production Worker must enable primary encryption exactly once');
assert.ok(!source.includes('/health/encryption'),'Temporary encryption health route must be removed');
// Derive the one-off rollout mode from the final source, never keep or test
// a checked-in copy of a stale Worker. Only this one literal may differ.
const stageASource=source.replace(/^const ENCRYPT_PRIMARY = true;/m,'const ENCRYPT_PRIMARY = false;');
assert.equal(stageASource.replace(/^const ENCRYPT_PRIMARY = false;/m,'const ENCRYPT_PRIMARY = true;'),source);
const {default:stageB}=await import(pathToFileURL(sourceFile));
const temporary=mkdtempSync(join(tmpdir(),'gymlogg-ci-stage-a-'));
let stageA;
try{
 const file=join(temporary,'sync-worker-stage-a.mjs');writeFileSync(file,stageASource);
 ({default:stageA}=await import(pathToFileURL(file)));
}finally{rmSync(temporary,{recursive:true,force:true});}

export const randomPassword=()=>randomBytes(24).toString('base64url');
export function makeWorker(){
 let worker=stageA,blobArrays=false,batchHook=null,failAfter=-1,queue=Promise.resolve();
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(resolve(root,'sync-schema.sql'),'utf8'));
 const rowValue=row=>blobArrays&&row?Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v instanceof Uint8Array?Array.from(v):v])):row;
 class Statement {
  constructor(sql,values=[]){this.sql=sql;this.values=values.map(v=>v instanceof ArrayBuffer?new Uint8Array(v):v);}
  bind(...v){return new Statement(this.sql,v)}
  async first(){return rowValue(sqlite.prepare(this.sql).get(...this.values)||null);}
  async all(){return {results:sqlite.prepare(this.sql).all(...this.values).map(rowValue)}}
  async run(){let r=sqlite.prepare(this.sql).run(...this.values);return {meta:{changes:Number(r.changes)}};}
 }
 const DB={prepare(sql){return new Statement(sql)},async batch(stmts){
   const work=queue.then(async()=>{if(batchHook){const hook=batchHook;batchHook=null;hook(sqlite);}
     sqlite.exec('BEGIN');try{let out=[];for(const [i,stmt] of stmts.entries()){out.push(await stmt.run());if(i===failAfter){failAfter=-1;throw new Error('test batch failure');}}sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}});
   queue=work.catch(()=>{});return work;
 }};
 const env={DB,SYNC_ENCRYPTION_KEY:randomBytes(32).toString('base64'),BREVO_API_KEY:randomPassword(),RESET_FROM_EMAIL:'test@example.invalid'};
 const messages=[];const previous=globalThis.fetch;let unexpected=0;
 globalThis.fetch=async (url,options)=>{if(String(url)==='https://api.brevo.com/v3/smtp/email'&&options?.method==='POST'){messages.push(JSON.parse(options.body));return new Response('{}',{status:201})}unexpected++;throw new Error('test blocked unexpected network access');};
 const send=async(path,{method='GET',body,token}={})=>{const h={Origin:'https://jeslaa.github.io','CF-Connecting-IP':'192.0.2.1'};if(body)h['Content-Type']='application/json';if(token)h.Authorization='Bearer '+token;const pending=[];const result=await worker.fetch(new Request('https://example.invalid'+path,{method,headers:h,body:body?JSON.stringify(body):undefined}),env,{waitUntil(p){pending.push(p)}});await Promise.all(pending);return {status:result.status,data:await result.json(),headers:Object.fromEntries(result.headers)}};
 const setStageB=()=>{worker=stageB};
 function close(){globalThis.fetch=previous;sqlite.close();assert.equal(unexpected,0,'unexpected network attempts');}
 return {send,sqlite,messages,env,close,get worker(){return worker},setStageB,setBlobArrays(value){blobArrays=value},beforeBatch(fn){batchHook=fn},failBatchAfter(index){failAfter=index}};
}
