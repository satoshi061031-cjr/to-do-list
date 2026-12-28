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

async function connect({url,code,codex,project,planner,approveProject,name='Mac',log=()=>{}}) {
  const origin=originFor(url);
  const {identity}=codex;
  let key;
  async function post(op,data={}) {
    const res=await fetch(origin+'/api/bridge/mac/'+op,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{})},
      body:JSON.stringify({identity,...data})});
    if(!res.ok) throw Error(res.status===401?'REVOKED':'BRIDGE_UNAVAILABLE');
    return res.json();
  }
  const pair=await post('redeem',{code,name,planner,project:project?.fingerprint,parents:project?.parents});
  key=pair.key;
  if(project && (!approveProject || !await approveProject(pair.owner))){
    await post('disconnect').catch(()=>{});
    throw Error('PAIR_REFUSED');
  }
  let adapter;
  if(planner){
    try{
      adapter=require('./planner-adapter').createAdapter({codex,project,planner,owner:pair.owner,post});
      for(const threadId of planner.threadIds){
        if(!await codex.authorizeThread({owner:pair.owner,root:project.root,threadId})) throw Error('NO_GRANT');
      }
    }catch(error){await post('disconnect').catch(()=>{});throw error;}
  }
  log('Ghostly · '+pair.owner+' · 在手机确认配对 / Enter on phone: '+pair.digits);
  let running;
  return {
    adapter,
    async close() {
      running?.abort();
      codex.close();
      await post('disconnect').catch(()=>{});
      key=null;
    },
    async tick(){
      if(running) throw Error('BUSY');
      await codex.account();
      if(adapter){
        const plan=await post('planclaim');
        if(plan.pending) return 'pending';
        if(plan.job){
          running=new AbortController();
          try{return await adapter.start(plan.job,running);}
          finally{running=null;}
        }
      }
      const {job,pending}=await post('claim');
      if(pending || !job) return pending?'pending':'ready';
      const ctl=running=new AbortController();
      const timeout=setTimeout(()=>ctl.abort(),145000);
      const heartbeat=setInterval(async()=>{
        try { if(!(await post('check',{id:job.id})).active) ctl.abort(); }
        catch { ctl.abort(); }
      },3500);
      let reply;
      try {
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
  };
}

async function main() {
  const url=originFor(process.argv[2]||'http://localhost:3000');
  const threads=process.argv.slice(6);
  if(process.argv.length>4 && (process.argv[4]!=='--project'||!process.argv[5]||
      (threads.length && (threads[0]!=='--threads'||threads.length<2)))) throw Error('BAD_ARGUMENTS');
  const project=process.argv[5] ? openProject(process.argv[5]) : null;
  const codex=await openCodex(url);
  let connection,stop=false;
  const cli=createInterface({input:process.stdin,output:process.stdout});
  try {
    console.log('Ghostly Bridge · '+url+' · '+(project?'项目模式 / Project':'仅文本 / Text only')+' · Ctrl+C 断开，保留 Planner 绑定和回执 / Disconnect retains Planner receipts');
    const code=(await cli.question('配对码 / Pairing code: ')).trim();
    const planner=threads.length?{name:require('node:path').basename(project.root),threadIds:threads.slice(1)}:undefined;
    if(planner) console.log('Planner · Codex',planner.threadIds.join(', '));
    connection=await connect({url,code,codex,project,planner,log:console.log,approveProject:async owner=>{
      console.log('授权账户 / Account', JSON.stringify(owner),'\n目录 / Project',JSON.stringify(project.root));
      console.log('允许读取、写入、运行离线 Node 测试。相关源码会发给 OpenAI。不可推送或部署。');
      console.log('Allow reads, writes and offline Node tests. Relevant source goes to OpenAI. No push or deploy.');
      return (await cli.question('输入账户名确认 / Type account to grant access: ')).trim()===owner;
    }});
    cli.close();
    const shutdown=()=>{stop=true;codex.close();};
    process.once('SIGINT',shutdown);
    process.once('SIGTERM',shutdown);
    let online=false;
    while(!stop){
      const status=await connection.tick();
      if(!online && status!=='pending'){console.log('已连接 / Connected');online=true;}
      await wait(2000);
    }
  } catch(e) { if(!stop) throw e; }
  finally {cli.close(); if(connection) await connection.close();else codex.close();}
}
if(require.main===module)main().catch(e=>{
  console.error(e.message==='LOGIN_REQUIRED'?'请先登录本机 Codex / Sign into Codex first.'
    :'连接已停止。请核对 Codex 登录、站点和配对状态。 / Bridge stopped. Check sign-in, server and pairing.');
  process.exitCode=1;
});
module.exports={connect,originFor};
