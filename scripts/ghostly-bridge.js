#!/usr/bin/env node
const {createInterface} = require('node:readline/promises');
const {setTimeout:wait}=require('node:timers/promises');
const route=require('../bridge-intent');
const {openProject,runProject}=require('./bridge-project');
const {openCodex}=require('./bridge-codex');

function originFor(url) {
  const u=new URL(url);
  if(u.username || u.password || u.pathname!=='/' || u.search || u.hash ||
     !(u.protocol==='https:' || (u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)))) throw Error('URL_REQUIRED');
  return u.origin;
}

// Repeat only transport polling. A failed claim/finish may already be
// committed. Never put the prompt back in a queue or replay a native turn.
function retryDelay(failures){
  return Math.min(30000,Math.round(2000*2**Math.min(failures-1,4)*(1+Math.random()*0.25)));
}
async function connect({url,code,codex,project,planner,approveProject,trust,transport=fetch,name='Mac',log=()=>{},onVerify,onRunning=()=>{}}) {
  const origin=originFor(url);
  const {identity}=codex;
  const resuming=trust?.resume===true;
  if(trust && (!trust.owner||Boolean(code)===resuming))throw Error('BAD_ARGUMENTS');
  const device=trust?require('./bridge-device').createDevice({
    origin,identity,owner:trust.owner,project,planner,registryDir:trust.registryDir
  },!resuming):null;
  const scope={owner:trust?.owner,device:device?.publicKey,project:project?.fingerprint,
    parents:project?.parents,threadIds:planner?.threadIds};
  let key,renewal,closed=false,trusted=resuming,failures=0;
  async function http(op,data,bearer){
    let res;
    try{
      res=await transport(origin+'/api/bridge/mac/'+op,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'content-type':'application/json',...(bearer?{authorization:'Bearer '+bearer}:{})},
        body:JSON.stringify({...data,identity})});
    }catch(error){
      if(error instanceof TypeError||['AbortError','TimeoutError'].includes(error.name))throw Error('RETRY',{cause:error});
      throw error;
    }
    if(res.status>=500||[408,429].includes(res.status)){
      await res.body?.cancel().catch(()=>{});
      throw Error('RETRY');
    }
    const body=await res.json().catch(error=>{
      if(res.ok&&(error instanceof TypeError||['TimeoutError','AbortError'].includes(error.name)))throw Error('RETRY',{cause:error});
      return null;
    });
    if(res.status===401)throw Error(body?.code==='SESSION_EXPIRED'?'SESSION_EXPIRED':'REVOKED');
    if(res.status===409&&body?.code==='DEVICE_BUSY')throw Error('DEVICE_BUSY');
    if(!res.ok||!body?.ok)throw Error('BRIDGE_UNAVAILABLE');
    return body;
  }
  async function resume(){
    await codex.account();
    for(const threadId of planner?.threadIds||[]){
      if(!await codex.authorizeThread({owner:scope.owner,root:project.root,threadId}))throw Error('NO_GRANT');
    }
    key=null;
    const challenge=await http('challenge',scope);
    if(closed)throw Error('CLOSED');
    const pair=await http('resume',{...scope,proof:device.proof(challenge.nonce)});
    if(pair.owner!==scope.owner||!pair.key)throw Error('PAIR_REFUSED');
    key=pair.key;
  }
  function refresh(){
    return renewal??=resume().finally(()=>{renewal=null;});
  }
  async function post(op,data={}){
    if(closed)throw Error('CLOSED');
    if(!key&&trusted)await refresh();
    if(closed)throw Error('CLOSED');
    const sent=key;
    try{return await http(op,data,sent);}
    catch(error){
      // Only this explicit pre-dispatch rejection is safe to retry.
      if(error.message!=='SESSION_EXPIRED'||!trusted||closed)throw error;
      if(sent===key)await refresh();
      if(closed)throw Error('CLOSED',{cause:error});
      return http(op,data,key);
    }
  }
  const pair=resuming?{owner:scope.owner}:await post('redeem',{...scope,code,name,planner});
  key=pair.key;
  if((device&&!resuming&&(!pair.trustRequested||pair.owner!==scope.owner))||
      (project&&(!approveProject||!await approveProject(pair.owner)))){
    if(key)await post('disconnect').catch(()=>{});
    throw Error('PAIR_REFUSED');
  }
  let adapter;
  if(planner){
    try{
      adapter=require('./planner-adapter').createAdapter({codex,project,planner,owner:pair.owner,post});
      for(const threadId of planner.threadIds){
        if(!await codex.authorizeThread({owner:pair.owner,root:project.root,threadId})) throw Error('NO_GRANT');
      }
    }catch(error){if(key)await post('disconnect').catch(()=>{});throw error;}
  }
  if(resuming)log('正在恢复可信设备 / Restoring trusted Mac');
  else if(onVerify) onVerify(pair.digits);
  else log('Ghostly · '+pair.owner+' · 在手机确认配对 / Enter on phone: '+pair.digits);
  let running,polling=false,busySince;
  return {
    adapter,
    get pollDelay(){return failures?retryDelay(failures):2000;},
    async close({pause=false}={}) {
      if(closed)return;
      closed=true;
      running?.abort();
      codex.close();
      await renewal?.catch(()=>{});
      if(key){
        const action=pause&&trusted?'pause':'disconnect';
        const result=await http(action,{},key).catch(()=>null);
        if(result&&device&&trusted&&!pause)device.forget();
      }
      key=null;
    },
    async tick(){
      if(closed)throw Error('CLOSED');
      if(polling)throw Error('BUSY');
      polling=true;
      try{
        const state=await poll();
        failures=0;
        busySince=null;
        return state;
      }catch(error){
        if(error.message==='REVOKED'&&trusted&&!closed){
          // A second Mac process may now hold a newer session. Only a
          // rejected device challenge proves that the binding itself is gone.
          try{await http('challenge',scope);}
          catch(e){if(e.message==='REVOKED')device.forget();}
        }
        if(!['RETRY','DEVICE_BUSY'].includes(error.message)||closed)throw error;
        if(error.message==='DEVICE_BUSY'&&Date.now()-(busySince??=Date.now())>25000)throw error;
        if(!failures++)log('连接中断，正在重连 / Reconnecting');
        return 'reconnecting';
      }finally{polling=false;}
    }
  };
  async function poll(){
    await codex.account();
    if(device&&!trusted){
      const state=await post('verified');
      if(state.pending)return 'pending';
      if(!state.trusted||closed)throw Error('PAIR_REFUSED');
      device.save();
      trusted=true;
    }
    if(adapter){
      const plan=await post('planclaim');
      if(closed)throw Error('CLOSED');
      if(plan.pending) return 'pending';
      if(plan.job){
        onRunning();
        running=new AbortController();
        try{return await adapter.start(plan.job,running);}
        finally{running=null;}
      }
    }
    const {job,pending}=await post('claim');
    if(closed)throw Error('CLOSED');
    if(pending || !job) return pending?'pending':'ready';
    const ctl=running=new AbortController();
    const timeout=setTimeout(()=>ctl.abort(),145000);
    const heartbeat=setInterval(async()=>{
      try { if(!(await post('check',{id:job.id})).active) ctl.abort(); }
      catch { ctl.abort(); }
    },3500);
    let reply;
    try {
      onRunning();
      log('Codex · 处理中 / Running');
      const intent=route(job.prompt);
      if(intent?.blocked || (intent?.resume && (!job.chat || !job.history?.length ||
        intent.project!==Boolean(job.projectTask)))) throw Error('CHAT_REQUIRED');
      if(intent?.release){
        reply='未推送或部署。请在 Mac 核对差异并手动确认发布。 / Release requires manual confirmation on Mac.';
      } else if(job.projectTask){
        if(!project || !intent?.project) throw Error('PROJECT_REQUIRED');
        reply=await runProject({project,job,signal:ctl.signal,
          ask:step=>codex.run(job,ctl.signal,step),
          authorize:async()=>{
            await codex.account();
            if(!(await post('check',{id:job.id})).active){ctl.abort();throw Error('REVOKED');}
          }});
      } else reply=await codex.run(job,ctl.signal);
    } catch { log('Codex · 无法完成 / Failed or cancelled'); }
    finally { clearInterval(heartbeat);clearTimeout(timeout);running=null; }
    await codex.account();
    try {
      if(!(await post('check',{id:job.id})).active) return 'cancelled';
    } catch(error) {
      if(error.message==='REVOKED') return 'cancelled';
      throw error;
    }
    const failed=ctl.signal.aborted || typeof reply!=='string' || !reply.trim() || reply.length>8000;
    await post('finish',{id:job.id,...(failed?{failed:true}:{reply})});
    return failed?'failed':'done';
  }
}

async function main() {
  const url=originFor(process.argv[2]||'http://localhost:3000');
  const args=process.argv.slice(3);
  const mode=['--trust','--resume'].includes(args[0])?args.shift():null;
  const threads=args.slice(2);
  if(args.length && (args[0]!=='--project'||!args[1]||
      (threads.length && (threads[0]!=='--threads'||threads.length<2)))) throw Error('BAD_ARGUMENTS');
  const project=args[1] ? openProject(args[1]) : null;
  const codex=await openCodex(url);
  let connection,stop=false;
  const cli=createInterface({input:process.stdin,output:process.stdout});
  try {
    console.log('Ghostly Bridge · '+url+' · '+(project?'项目模式 / Project':'仅文本 / Text only')+' · Ctrl+C 断开，保留 Planner 绑定和回执 / Disconnect retains Planner receipts');
    const trust=mode?{resume:mode==='--resume',owner:(await cli.question('可信 Mac · 输入 Ghostly 账号 / Ghostly account: ')).trim()}:null;
    const code=trust?.resume?'':(await cli.question('配对码 / Pairing code: ')).trim();
    if(trust) console.log('信任最长 30 天。Ctrl+C 暂停，网页可撤权。 / Trust up to 30 days. Revoke on the web.');
    const planner=threads.length?{name:require('node:path').basename(project.root),threadIds:threads.slice(1)}:undefined;
    if(planner) console.log('Planner · Codex',planner.threadIds.join(', '));
    connection=await connect({url,code,trust,codex,project,planner,log:console.log,approveProject:async owner=>{
      console.log('授权账户 / Account', JSON.stringify(owner),'\n目录 / Project',JSON.stringify(project.root));
      console.log('允许读取、写入、运行离线 Node 测试。相关源码会发给 OpenAI。不可推送或部署。');
      console.log('Allow reads, writes and offline Node tests. Relevant source goes to OpenAI. No push or deploy.');
      return (await cli.question('输入账户名确认 / Type account to grant access: ')).trim()===owner;
    }});
    cli.close();
    const interrupt=new AbortController();
    const shutdown=()=>{stop=true;interrupt.abort();codex.close();};
    process.once('SIGINT',shutdown);
    process.once('SIGTERM',shutdown);
    let online=false;
    while(!stop){
      const status=await connection.tick();
      if(status==='reconnecting')online=false;
      else if(!online && status!=='pending'){console.log('已连接 / Connected');online=true;}
      if(!stop)await wait(connection.pollDelay,null,{signal:interrupt.signal});
    }
  } catch(e) { if(!stop) throw e; }
  finally {cli.close(); if(connection) await connection.close({pause:true});else codex.close();}
}
if(require.main===module)main().catch(e=>{
  console.error(e.message==='LOGIN_REQUIRED'?'请先登录本机 Codex / Sign into Codex first.'
    :'连接已停止。请核对 Codex 登录、站点和配对状态。 / Bridge stopped. Check sign-in, server and pairing.');
  process.exitCode=1;
});
module.exports={connect,originFor};
