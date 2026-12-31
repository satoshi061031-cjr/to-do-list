const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash,randomUUID,generateKeyPairSync,sign}=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createBridge}=require('../server/ghostly-bridge');
const {createStore,configuredStore}=require('../server/bridge-store');
const {migrate}=require('../scripts/migrate-bridge');
const hash=s=>createHash('sha256').update(s).digest('hex');
const phoneOwner='demo@example.test';
const key=generateKeyPairSync('ed25519');
const device=key.publicKey.export({format:'der',type:'spki'}).toString('base64url');
const project=hash('test project'),identity=hash('test native user'),threadId=randomUUID();
const planner={name:'Test',threadIds:[threadId]};
const card={board:'demo',card:'one'};
const scope={device,identity,project,parents:[],owner:phoneOwner,threadIds:[threadId]};
const trustMs=30*24*3600*1000;

// Deterministic conflict, clock and lost-response injection. SQL and grants
// are exercised separately by the real PostgreSQL integration test.
function fixture(){
  const data=new Map(),calls=[];
  let time=Date.now();
  const f={data,calls,now:()=>time,advance:ms=>{time+=ms;}};
  function handle(name,args){
    const {p_owner:owner,p_kind:kind,p_key:locator}=args;
    calls.push({name,args});
    if(f.down)throw Error('private error');
    if(name==='bridge_idle_v1')return 'load';
    if(name==='bridge_due_v1')return [...data].filter(([,r])=>r.cleanup&&r.cleanup<=time).map(([id])=>id);
    if(name==='bridge_read_v1'){
      if(kind==='clock')return {time};
      const id=kind==='owner'?locator:[...data].find(([,row])=>row.rows?.bridge_links[0]?.[kind]===locator)?.[0]??null;
      const old=data.get(id);
      return {owner:id,rows:old?.rows??null,time,revision:old?.revision||0,cleared:old?.rows===null};
    }
    assert.equal(name,'bridge_commit_v1');
    if (args.p_import && data.has(owner)) return 'protected';
    if (args.p_import && f.advanceDuringCommit) {time+=f.advanceDuringCommit;f.advanceDuringCommit=0;}
    if (args.p_cleanup!==null && args.p_cleanup<=time) return 'conflict';
    if((data.get(owner)?.revision||0)!==args.p_revision)return 'conflict';
    if(args.p_snapshot!=null && args.p_snapshot!==1)return 'snapshot';
    const rows=Object.values(args.p_rows).some(a=>a.length)?args.p_rows:null;
    data.set(owner,{revision:args.p_revision+1,rows,cleanup:args.p_cleanup});
    if(f.drop) {f.drop=false;throw Error('Lost commit response');}
    return 'ok';
  }
  f.store=createStore({rpc:(name,args)=>({async abortSignal(){
    return {data:structuredClone(handle(name,args))};
  }})});
  f.boot=()=>createBridge(null,{store:f.store});
  return f;
}
const ph=(app,op,b={},rev)=>app.run('phone',phoneOwner,op,b,rev);
const mac=(app,token,op,b={})=>app.run('mac','Bearer '+token,op,{identity,...b});
async function pair(app){
  const {link,code}=await ph(app,'pair');
  const {key:token,digits}=await app.run('mac','','redeem',{...scope,code,planner,name:'Lab'});
  const info=await ph(app,'confirm',{link,trust:true,digits});
  await mac(app,token,'claim');
  const body={...card,link,project,threadId,requestId:randomUUID(),instruction:'Read the title',title:'Demo',executor:'codex',makeDefault:true,expectedRunId:null};
  return {body,token,link,info,code,digits};
}
async function resume(app){
  const {nonce}=await app.run('mac','','challenge',scope);
  const proof=sign(null,Buffer.from('ghostly/bridge/resume/v1/'+nonce),key.privateKey).toString('base64url');
  const {key:token}=await app.run('mac','','resume',{...scope,proof});
  await assert.rejects(app.run('mac','','resume',{...scope,proof}),{code:'INVALID_PROOF'});
  return token;
}

test('new servers share only committed grants, deduplicate concurrent claims and recover receipts on a wiped disk',async()=>{
  const f=fixture(),a=f.boot(),b=f.boot();
  const {body,token,info,code,digits}=await pair(a);
  assert.equal(info.expires,f.now()+trustMs);
  const persisted=JSON.stringify([...f.data]);
  for(const secret of [token,code,hash(digits)])assert(!persisted.includes(secret));
  assert.equal((await b.run('phone','other','planner',card)).run,null);
  await assert.rejects(ph(a,'planstart',body,2),{code:'CHANGED'});
  const runs=await Promise.all([a,b].map(s=>ph(s,'planstart',body,1)));
  assert.equal(runs[0].run.runId,runs[1].run.runId);
  const jobs=(await Promise.all([a,b].map(s=>mac(s,token,'planclaim')))).filter(result=>result.job);
  assert.equal(jobs.length,1);
  const progress={runId:jobs[0].job.runId,threadId,turnId:randomUUID()};
  await mac(a,token,'planturn',progress);
  await mac(b,token,'planfinish',{...progress,state:'review',reply:'Ready',files:['demo.js'],tests:['pass']});
  await mac(b,token,'pause');
  const c=f.boot();
  await assert.rejects(c.run('mac','','challenge',{...scope,threadIds:[randomUUID()]}),{code:'REVOKED'});
  const fresh=await resume(c);
  await assert.rejects(mac(a,token,'claim'),{code:'REVOKED'});
  const receipt=await ph(c,'planstart',body,1);
  assert.equal(receipt.defaultExecutor,'codex');
  assert.equal(receipt.run.turnId,progress.turnId);
  assert.equal(receipt.grants[0].threadId,threadId);
  assert.equal((await mac(c,fresh,'planclaim')).job,null);
  await a.clear(phoneOwner);
  await b.clear(phoneOwner);
  await assert.rejects(mac(c,fresh,'claim'),{code:'REVOKED'});
  assert.equal((await ph(c,'planner',card)).run.reply,'Ready');
  assert.deepEqual((await ph(c,'planner',card)).grants,[]);
  await b.purge(phoneOwner);
  assert.equal((await ph(a,'planner',card)).run,null);
  assert.equal(f.data.get(phoneOwner).rows,null);
});

test('lost commit response never redispatches a claimed job, and outage never uses SQLite fallback',async()=>{
  const f=fixture(),a=f.boot();
  const {token,body}=await pair(a);
  await ph(a,'planstart',body,1);
  f.drop=true;
  await assert.rejects(mac(a,token,'planclaim'),{code:'UNAVAILABLE',statusCode:503});
  const b=f.boot();
  assert.equal((await mac(b,token,'planclaim')).job,null);
  f.advance(31000);
  await b.expire();
  assert.equal((await ph(a,'planner',card)).run.state,'unknown');
  assert.equal((await ph(b,'planstart',body,1)).run.state,'unknown');
  f.down=true;
  await assert.rejects(ph(a,'pair'),{code:'UNAVAILABLE'});
  await assert.rejects(a.clear(phoneOwner),{code:'UNAVAILABLE'});
  assert.throws(()=>configuredStore({SUPABASE_URL:'http://localhost'}),{code:'UNAVAILABLE'});
  assert.equal(configuredStore({}),null);
});

test('forgotten and expired Home requests remain spent, trust has a fixed deadline',async()=>{
  const f=fixture(),a=f.boot();
  const {link,token}=await pair(a);
  const body={link,nonce:randomUUID(),prompt:'Hello'};
  const {active}=await ph(a,'send',body);
  await ph(a,'forget',{link,chat:active});
  await assert.rejects(ph(f.boot(),'send',body),{code:'CHANGED'});
  const next={...body,nonce:randomUUID(),prompt:'No retained prompt'};
  await ph(a,'send',next);
  const {job}=await mac(a,token,'claim');
  await mac(a,token,'finish',{id:job.id,reply:'No retained body'});
  f.advance(8*3600000+1);
  await a.expire();
  assert(!JSON.stringify([...f.data]).includes('No retained'));
  await resume(f.boot());
  await assert.rejects(ph(a,'send',next),{code:'CHANGED'});
  f.advance(trustMs-8*3600000);
  await f.boot().expire();
  await assert.rejects(a.run('mac','','challenge',scope),{code:'REVOKED'});
  assert.equal(f.data.get(phoneOwner).rows,null);
});
test('a long outage retires even unfinished Home text in the first cleanup transaction',async()=>{
  const f=fixture(),a=f.boot();
  const {link,token}=await pair(a);
  const body={link,nonce:randomUUID(),prompt:'Remove this on first cleanup'};
  await ph(a,'send',body);
  await mac(a,token,'claim');
  f.advance(9*3600000);
  await f.boot().expire();
  const saved=f.data.get(phoneOwner);
  assert.equal(saved.rows.bridge_jobs.length,0);
  assert.equal(saved.rows.bridge_spent[0].nonce,body.nonce);
  assert.ok(saved.cleanup>f.now());
  assert(!JSON.stringify(saved).includes(body.prompt));
  await resume(f.boot());
  await assert.rejects(ph(a,'send',body),{code:'CHANGED'});
});

test('failed verification consumes a one-use code even on different servers',async()=>{
  const f=fixture(),a=f.boot();
  const {link,code}=await ph(a,'pair');
  const {digits}=await a.run('mac','','redeem',{...scope,code,planner,name:'Lab'});
  await assert.rejects(ph(a,'confirm',{link,digits:'bad',trust:true}),{code:'PAIR_FAILED'});
  await assert.rejects(ph(f.boot(),'confirm',{link,digits,trust:true}),{code:'CHANGED'});
  assert.equal((await ph(a,'state')).status,'unpaired');
});

test('explicit frozen SQLite import retires active work and cannot restore a revoked device even after purge',async t=>{
  const f=fixture();
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-migration-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'source.db');
  const db=new DatabaseSync(file);
  const source=createBridge(db,{now:f.now});
  const {token,body,info}=await pair(source);
  await ph(source,'planstart',body);
  await mac(source,token,'planclaim');
  db.exec('DROP TRIGGER bridge_spend_nonce; DROP TABLE bridge_spent');
  db.close();
  assert.equal((await migrate(file,null,f.now())).inserted,0);
  assert.equal((await migrate(file,f.store,f.now())).inserted,1);
  const app=f.boot();
  assert.equal((await ph(app,'planner',card)).run.state,'unknown');
  await assert.rejects(mac(app,token,'claim'),{code:'REVOKED'});
  const fresh=await resume(app);
  assert.equal((await ph(app,'state')).expires,info.expires);
  assert.equal((await mac(app,fresh,'planclaim')).job,null);
  await app.purge(phoneOwner);
  assert.equal((await migrate(file,f.store,f.now())).protected,1);
  assert.equal((await ph(app,'state')).status,'unpaired');
});

test('import follows database time even when an 8-hour Home entry expires mid-commit',async t=>{
  const f=fixture();
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-boundary-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'source.db');
  const db=new DatabaseSync(file);
  const source=createBridge(db,{now:f.now});
  const {token,link,body}=await pair(source);
  await ph(source,'send',{link,nonce:randomUUID(),prompt:'Old mail'});
  const {job}=await mac(source,token,'claim');
  await mac(source,token,'finish',{id:job.id,reply:'Old answer'});
  await ph(source,'planstart',body);
  db.close();
  f.advance(8*3600000-10);
  f.advanceDuringCommit=20;
  const result=await migrate(file,f.store,f.now()-120000);
  assert.deepEqual([result.inserted,result.protected,result.trusted,result.grants,result.runs,result.jobs],[1,0,1,1,1,0]);
  assert.equal(f.calls.filter(r=>r.name==='bridge_commit_v1').length,2);
  assert.equal(f.data.get(phoneOwner).rows.bridge_spent.length,1);
  assert.equal((await ph(f.boot(),'state')).trusted,true);
  assert.equal((await migrate(file,f.store)).protected,1);
  await assert.rejects(migrate(file,{clock:f.store.clock,save:async()=> 'conflict'}),/Import rejected/);
});

test('a failed owner does not stop the rest of a due cleanup batch',async()=>{
  const f=fixture(),app=f.boot();
  await ph(app,'pair');
  await app.run('phone','other','pair',{});
  f.advance(6*60000);
  f.data.get(phoneOwner).rows.bridge_links[0].owner='different';
  await assert.rejects(app.expire(),{code:'UNAVAILABLE'});
  assert.equal(f.data.get('other').rows,null);
});
