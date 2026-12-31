// Runs exclusively against a disposable Postgres installation. Never uses
// SUPABASE_* from the environment. See docs/planner-bridge-v1.md.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync,spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:wait}=require('node:timers/promises');
const http=require('node:http');
const {randomBytes,randomUUID,createHmac,createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {startTestServer}=require('../tests/test-server');
const {connect}=require('./ghostly-bridge');
const {createBridge}=require('../server/ghostly-bridge');
const {configuredStore}=require('../server/bridge-store');
const {DatabaseSync}=require('node:sqlite');
const {migrate}=require('./migrate-bridge');
const host='127.0.0.1';
const sha=s=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('hex');
const check=label=>console.log('PASS',label);
async function listen(server){
  server.listen(0,host);
  await once(server,'listening');
  return 'http://'+host+':'+server.address().port;
}
function jwtFor(secret){
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const body=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role:'service_role',exp:Math.floor(Date.now()/1000)+3600});
  return body+'.'+createHmac('sha256',secret).update(body).digest('base64url');
}
async function provision(dir,cleanup){
  const {Client}=require('pg'); // Optional, installed only outside the repo.
  const bin=process.env.BRIDGE_PG_BIN, rest=process.env.BRIDGE_POSTGREST;
  if(!bin||!rest||!path.isAbsolute(bin)||!path.isAbsolute(rest)) throw Error('Missing test binaries');
  const data=path.join(dir,'data');
  const run=(file,args)=>execFileSync(path.join(bin,file),args,{cwd:dir,stdio:'pipe'});
  run('initdb',['-D',data,'-U','postgres','--no-sync','--locale=C','-E','UTF8','--auth-local=trust','--auth-host=reject']);
  run('pg_ctl',['-D',data,'-l',path.join(dir,'log'),'-o',"-h '' -k "+dir+" -p 5432",'-w','start']);
  cleanup.push(()=>run('pg_ctl',['-D',data,'-m','fast','-w','stop']));
  const db=new Client({host:dir,port:5432,user:'postgres',database:'postgres',ssl:false});
  await db.connect();cleanup.push(()=>db.end());
  await initialize(db);
  const test=http.createServer();
  const base=await listen(test);
  await new Promise(done=>test.close(done));
  const secret=random();
  const child=spawn(rest,[],{cwd:dir,stdio:'ignore',env:{
    DYLD_LIBRARY_PATH:process.env.DYLD_LIBRARY_PATH||'',PATH:process.env.PATH,
    PGRST_DB_URI:'postgresql://authenticator@/postgres?host='+encodeURIComponent(dir)+'&port=5432',
    PGRST_DB_ANON_ROLE:'anon',PGRST_DB_SCHEMAS:'public',PGRST_JWT_SECRET:secret,
    PGRST_SERVER_HOST:host,PGRST_SERVER_PORT:new URL(base).port
  }});
  cleanup.push(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit');}});
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)throw Error('Local PostgREST failed to start');
    const res=await fetch(base+'/').catch(()=>null);
    if(res?.ok) break;
    if(i===99)throw Error('Local PostgREST unavailable');
    await wait(100);
  }
  return {db,base,secret};
}
async function initialize(db){
  const execute=sql=>db.exec?db.exec(sql):db.query(sql);
  console.log('Database', (await db.query('show server_version')).rows[0].server_version);
  await execute('create role anon;create role authenticated;create role service_role bypassrls;create role authenticator login noinherit;grant service_role,anon,authenticated to authenticator;');
  const migrations=path.resolve(__dirname,'../supabase/migrations');
  for(const name of fs.readdirSync(migrations).filter(s=>/^00[156789]_/.test(s)).sort())
    await execute(fs.readFileSync(path.join(migrations,name),'utf8'));
  await execute('grant all on public.reminder_backups,public.mail_account_backups to service_role;');
  const acl=await db.query("select pro.name,has_function_privilege('anon',pro.id,'execute') as a,has_function_privilege('authenticated',pro.id,'execute') as b,has_function_privilege('service_role',pro.id,'execute') as s from (select oid id,proname name from pg_proc where proname like 'bridge%v1') pro");
  assert(acl.rows.length>=4&&acl.rows.every(p=>!p.a&&!p.b&&p.s));
  for(const role of ['authenticated','anon','service_role']){
    await db.query('set role '+role);
    await assert.rejects(db.query('select * from ghostly_private.bridge_state'),{code:'42501'});
    if(role!=='service_role')await assert.rejects(db.query("select public.bridge_read_v1('owner','fake')"),{code:'42501'});
    await db.query('reset role');
  }
  check('009 installed; direct table access denied, RPC only for service_role');
}
async function verify({db,base,secret},dir,cleanup){
  const injected={};
  const proxy=http.createServer((req,res)=>{
    if(!req.url.startsWith('/rest/v1/')){res.writeHead(404).end();return;}
    if(injected.down){res.writeHead(503).end();return;}
    const up=http.request(base+req.url.slice(8),{method:req.method,headers:req.headers},response=>{
      if(injected.lost && req.url.endsWith('/bridge_commit_v1') && response.statusCode===200){
        injected.lost=false;response.resume();res.writeHead(503).end();return;
      }
      res.writeHead(response.statusCode,response.headers);response.pipe(res);
    });
    up.once('error',()=>res.writeHead(503).end());
    req.pipe(up);
  });
  const env={SUPABASE_URL:await listen(proxy),SUPABASE_SERVICE_ROLE_KEY:jwtFor(secret),APP_SESSION_SECRET:random()};
  cleanup.push(()=>proxy.close());
  const alice='alice@example.test',bob='bob@example.test';
  const store=configuredStore(env);
  const bridge=()=>createBridge(null,{store});
  let current;
  const spawnServer=async()=>startTestServer(null,{env,localMcp:true});
  async function deploy(){
    const previous=current;
    await previous?.close();
    if(previous)assert(!fs.existsSync(previous.directory));
    current=await spawnServer();
    if(previous)assert.notEqual(previous.directory,current.directory);
  }
  cleanup.push(()=>current?.close());
  await deploy();
  const origin=current.base;
  const request=async(owner,route,body,status=200,method='POST',server=current)=>{
    const json=JSON.stringify({userId:owner,email:owner,provider:'Google',label:'Demo'});
    const sig=createHmac('sha256',sha(env.APP_SESSION_SECRET)).update(json).digest('base64url');
    const cookie='daily_space_session='+Buffer.from(json).toString('base64url')+'.'+sig;
    const res=await fetch(server.base+route,{method,body:body&&JSON.stringify(body),headers:{
      cookie,origin:server.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':owner
    }});
    const data=await res.json();
    assert.equal(res.status,status,route+' '+res.status+' '+(data.code||''));
    return data;
  };
  const phone=(op,b={},status,owner=alice,server)=>request(owner,'/api/bridge/phone/'+op,b,status,'POST',server);
  const card={board:'demo',card:'one'},title='Synthetic card';
  const board={columns:[{id:'planned',title:'Ready',status:'planned',systemKey:'planned'}],
    entries:[{id:'one',title,columnId:'planned'},{id:'two',title:'Other',columnId:'planned'}]};
  const payload={'planner-app-v1':JSON.stringify({version:2,boards:{demo:board},selectedPlannerId:'demo',planners:[{id:'demo',name:'Lab'}]})};
  for(const owner of [alice,bob])await request(owner,'/api/user/snapshot',{payload,baseRevision:0},200,'PUT');
  const project=random(),identity=random(),threadId=randomUUID();
  const registryDir=path.join(dir,'registry');
  const calls=[],turns=[];
  let logins=0,token;
  const mac=code=>connect({url:origin,code,trust:{owner:alice,registryDir,resume:!code},
    project:{fingerprint:project,parents:[],root:path.join(dir,'project')},planner:{name:'Lab',threadIds:[threadId]},
    approveProject:async owner=>owner===alice,
    onVerify:value=>{digits=value;},
    transport(url,init){
      const route=new URL(url).pathname;
      if(route.endsWith('/redeem'))logins++;
      if(init.headers.authorization)token=init.headers.authorization;
      return fetch(current.base+route,init);
    },
    codex:{identity,async account(){},close(){},async authorizeThread(job){return job.threadId===threadId&&job.owner===alice;},
      async run(job){calls.push(job.requestId);return 'Synthetic response';},
      async runThread(job,signal,{onTurn,onEvidence}){
        calls.push(job.requestId);
        assert.equal(job.threadId,threadId);
        const turnId=randomUUID();
        turns.push(turnId);
        await onTurn({turnId,threadId});
        const result={turnId,threadId,files:['demo.js'],tests:['PASS fixture'],reply:'Synthetic receipt'};
        await onEvidence(result);
        return result;
      }}
  });
  let digits;
  const {link,code}=await phone('pair');
  let worker=await mac(code);
  const info=await phone('confirm',{link,digits,trust:true});
  assert.equal(await worker.tick(),'ready');
  const body={...card,title,link,threadId,project,instruction:'Read the card title',executor:'codex',makeDefault:true,requestId:randomUUID(),expectedRunId:null};
  const other=await spawnServer();
  cleanup.push(other.close);
  const first=await Promise.all([current,other].map(s=>phone('planstart',body,200,alice,s)));
  assert.equal(first[0].run.runId,first[1].run.runId);
  assert.equal(await worker.tick(),'review');
  const original=(await phone('planner',card)).run;
  assert.equal(original.turnId,turns[0]);
  assert.deepEqual(original.tests,['PASS fixture']);
  assert.equal(calls.length,1);
  assert.equal((await phone('planner',card,200,bob)).run,null);
  await phone('planstart',body,403,bob);
  await phone('planstart',{...body,threadId:randomUUID()},403);
  await phone('planstart',{...body,project:random()},403);
  const home={nonce:randomUUID(),link,prompt:'Draft a reply from this test excerpt.',home:true,projectTask:false};
  const queued=await phone('send',home);
  const dupe=await phone('send',home,200,alice,other);
  assert.equal(queued.active,dupe.active);
  assert.equal(queued.jobs[0].id,dupe.jobs[0].id);
  await worker.tick();
  const scopedRead={home:true,link,chat:queued.active,id:queued.jobs[0].id};
  const draft=await phone('state',scopedRead,200,alice,other);
  assert.equal(draft.jobs.length,1);
  assert.equal(draft.jobs[0].reply,'Synthetic response');
  assert.equal(draft.jobs[0].prompt,undefined);
  assert.equal((await phone('state',scopedRead,200,bob)).jobs,undefined);
  assert.equal(calls.length,2);
  check('two independent API servers, one Planner execution, grant and account isolation');
  const blocked=await phone('pair',{},200,bob);
  const bobRedeem=changes=>bridge().run('mac','','redeem',{code:blocked.code,name:'Other',identity:random(),parents:[],project:random(),...changes});
  await assert.rejects(bobRedeem({identity}),{code:'PAIR_FAILED'});
  await assert.rejects(bobRedeem({parents:[project]}),{code:'PAIR_FAILED'});
  await assert.rejects(bobRedeem({planner:{name:'Other',threadIds:[threadId]}}),{code:'THREAD_BOUND'});
  await bobRedeem({});
  await phone('unlink',{link:blocked.link},200,bob);
  check('foreign Codex identity, nested project and foreign native thread denied');
  await other.close();
  await deploy();
  assert.equal(await worker.tick(),'ready');
  assert.equal((await phone('state')).link,link);
  check('fresh process + empty disk while Mac is still connected; existing session works');
  const oldToken=token;
  await worker.close({pause:true});
  await deploy();
  worker=await mac();
  assert.equal(await worker.tick(),'ready');
  assert.equal(logins,1);
  assert.equal((await phone('state')).expires,info.expires);
  await assert.rejects(bridge().run('mac',oldToken,'claim',{identity}),{code:'REVOKED'});
  const restored=await phone('planner',card);
  assert.equal(restored.defaultExecutor,'codex');
  assert.equal(restored.grants[0].threadId,threadId);
  assert.deepEqual(restored.run,original);
  assert.equal((await phone('planstart',body)).run.runId,original.runId);
  assert.equal((await phone('send',home)).jobs.length,1);
  assert.equal(await worker.tick(),'ready');
  assert.equal(calls.length,2);
  const next={...body,requestId:randomUUID(),expectedRunId:original.runId};
  await phone('planstart',next);
  assert.equal(await worker.tick(),'review');
  const result=(await phone('planner',card)).run;
  assert.notEqual(result.runId,original.runId);
  assert.notEqual(result.turnId,original.turnId);
  assert.equal(result.threadId,original.threadId);
  assert.equal(calls.length,3);
  check('fresh worker resumes with signature only; one pairing, same expiry, same thread, two distinct turns, Home and Planner retries deduplicated');
  const api='/api/mcp/p/demo/card';
  const publish={action:'publish',cardId:'one',title};
  await request(alice,api,publish,409);
  const {rows:guard}=await db.query("select * from public.bridge_publish_v1($1,'{}',1,'demo','one')",[alice]);
  assert.equal(guard.length,0);
  await request(alice,api,{...publish,cardId:'two',title:'Other'});
  await phone('planstart',{...body,card:'two',title:'Other',requestId:randomUUID()},409);
  check('project MCP cannot publish a Bridge review and Bridge cannot queue a shared card');
  injected.down=true;
  await phone('state',{},503);
  assert.equal(await worker.tick(),'reconnecting');
  injected.down=false;
  assert.equal(await worker.tick(),'ready');
  const pending={...next,expectedRunId:result.runId,requestId:randomUUID()};
  await phone('planstart',pending);
  injected.lost=true;
  assert.equal(await worker.tick(),'reconnecting');
  assert.equal(injected.lost,false);
  await deploy();
  assert.equal(await worker.tick(),'ready');
  assert.equal((await phone('planner',card)).run.state,'running');
  assert.equal(calls.length,3);
  check('503 fails closed; lost post-commit claim response and process loss never cause a second dispatch');
  await phone('unlink',{link});
  await deploy();
  await assert.rejects(worker.tick(),/REVOKED/);
  const revoked=await phone('planner',card);
  assert.deepEqual(revoked.grants,[]);
  assert.equal(revoked.run.state,'unknown');
  assert(!JSON.stringify(await request(alice,'/api/user/snapshot',null,200,'GET')).includes(threadId));
  check('revocation survives replacement, in-flight receipt becomes unknown, private fields excluded from browser snapshot');
  const pairing=await phone('pair');
  const fresh=await mac(pairing.code);
  await phone('confirm',{link:pairing.link,digits,trust:true});
  assert.equal(await fresh.tick(),'ready');
  injected.down=true;
  await request(alice,'/api/auth/logout',{},503);
  injected.down=false;
  assert.equal((await phone('state')).link,pairing.link);
  check('a storage outage cannot produce a false successful sign-out; credentials can be revoked on retry');
  const missingCookie=await fetch(current.base+'/api/auth/logout',{method:'POST',headers:{'X-Dayfly-Workspace-Owner':alice}});
  assert.equal(missingCookie.status,401);
  const noSession=await fetch(current.base+'/api/auth/logout',{method:'POST'});
  assert.equal((await noSession.json()).bridgeRevoked,false);
  assert.equal((await phone('state')).link,pairing.link);
  assert.equal((await request(alice,'/api/auth/logout',{})).bridgeRevoked,true);
  await deploy();
  await assert.rejects(fresh.tick(),/REVOKED/);
  assert.equal((await phone('planner',card)).run.state,'unknown');
  await request(alice,'/api/user/account',null,200,'DELETE');
  await deploy();
  assert.equal((await phone('planner',card)).run,null);
  assert.equal((await phone('planner',card)).defaultExecutor,null);
  check('logout retires grants and deletion clears receipts/defaults after restart');
  const old=path.join(dir,'frozen.db'),dbSource=new DatabaseSync(old);
  const local=createBridge(dbSource);
  const owner='legacy@example.test';
  const pair=local.run('phone',owner,'pair',{});
  const device=require('node:crypto').generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url');
  const reply=local.run('mac','','redeem',{identity:random(),device,owner,code:pair.code,name:'Imported'});
  local.run('phone',owner,'confirm',{link:pair.link,digits:reply.digits,trust:true});
  dbSource.close();
  assert.equal((await migrate(old,store,Date.now()+31*86400000)).inserted,1);
  assert.equal((await bridge().run('phone',owner,'state',{})).trusted,true);
  await bridge().clear(owner);
  assert.equal((await migrate(old,store)).protected,1);
  assert.equal((await bridge().run('phone',owner,'state',{})).status,'unpaired');
  check('frozen SQLite trusted-device migration cannot overwrite revoked state');
}
async function main(provisionDatabase=provision){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'gbs-')));
  const cleanup=[];
  try{await verify(await provisionDatabase(dir,cleanup),dir,cleanup);}
  finally{
    for(const fn of cleanup.reverse())await fn();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
if(require.main===module)main().catch(error=>{
  console.error(error.name,error.code||'',error.message?.slice(0,220),error.stack?.split('\n').filter(line=>line.includes('verify-bridge-storage.js')).join('\n'));
  process.exitCode=1;
});
module.exports={main,initialize,listen};
