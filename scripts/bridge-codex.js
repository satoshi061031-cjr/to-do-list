// One local stdio process per binding. No TCP listener or browser-supplied
// command line. Legacy home jobs remain ephemeral. Planner resumes only Mac-enrolled threads.
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

async function openCodex(origin,{registryDir}={}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'ghostly-bridge-'));
  const disabled = ['plugins','apps','shell_tool','hooks','plugin_hooks','computer_use','browser_use',
    'image_generation','view_image','multi_agent_v2','memories','js_repl','in_app_browser'];
  const child = spawn('codex',['app-server','--stdio',...disabled.flatMap(f=>['--disable',f]),
    '-c','web_search="disabled"','-c','project_doc_max_bytes=0'],{
    cwd,stdio:['pipe','pipe','ignore'],shell:false,
    env:{PATH:process.env.PATH,HOME:os.homedir(),TMPDIR:os.tmpdir(),...(process.env.CODEX_HOME?{CODEX_HOME:process.env.CODEX_HOME}:{})}
  });
  const pending = new Map();
  let sequence=0, active=null, stopped=false, fingerprint;
  function close() {
    if (stopped) return;
    stopped=true;
    for (const wait of pending.values()) {clearTimeout(wait.timer); wait.reject(new Error('CODEX_CLOSED'));}
    pending.clear();
    active?.reject(new Error('CODEX_CLOSED'));
    child.kill();
  }
  child.once('close',()=>{close();fs.rmSync(cwd,{recursive:true,force:true});});
  child.on('error',close);
  child.stdin.on('error',close);
  function write(message) { child.stdin.write(JSON.stringify(message)+'\n'); }
  function rpc(method,params) {
    if(stopped) return Promise.reject(new Error('CODEX_CLOSED'));
    return new Promise((resolve,reject)=>{
      const id=++sequence, timer=setTimeout(()=>{close();},20000);
      pending.set(id,{resolve,reject,timer,method});
      write({id,method,params});
    });
  }
  createInterface({input:child.stdout}).on('line',line=>{
    let msg;
    try { msg=JSON.parse(line); } catch { return close(); }
    const {id,method,params:p}=msg;
    if(method && id!=null) {
      write({id,error:{code:-32601,message:'Bridge does not grant permissions'}});
      return close();
    }
    if(pending.has(id)){
      const wait=pending.get(id);
      pending.delete(id);clearTimeout(wait.timer);
      if(msg.error) wait.reject(Object.assign(new Error('CODEX_REQUEST_FAILED'),{
        rpcMethod:wait.method,rpcCode:Number.isInteger(msg.error.code)?msg.error.code:undefined
      }));
      else wait.resolve(msg.result);
      return;
    }
    if(method==='account/updated' && fingerprint && p.reason!=='workspaceRoutingReady') return close();
    if(!active || p?.threadId!==active.thread) return;
    if(active.onEvent)return active.onEvent(method,p);
    if(method==='item/completed' && p.item?.type==='agentMessage') active.text=p.item.text;
    if(method==='turn/completed'){
      if(p.turn.status==='completed' && active.text?.trim()) active.resolve(active.text.trim());
      else active.reject(new Error('TURN_FAILED'));
    }
  });
  // IDs on the returned turn, not notification arrival order, define the
  // response. Early notifications can precede the turn/start RPC answer.
  async function turn({threadId,text,outputSchema,signal,accepted}) {
    if(active)throw Error('BUSY');
    signal.throwIfAborted();
    let turnId,answer,interruptTimer,ready=false;
    const early=[];
    const result=new Promise((resolve,reject)=>{
      function onEvent(method,p){
        if(method!=='item/completed'&&method!=='turn/completed')return;
        if(!ready){
          if(early.length<128)early.push([method,p]);else close();
          return;
        }
        if(method==='item/completed'){
          if(p.turnId===turnId&&p.item?.type==='agentMessage')answer=p.item.text;
        }else if(p.turn?.id===turnId){
          if(p.turn.status==='interrupted'||p.turn.status==='failed'){
            reject(Object.assign(Error(signal.aborted?'CANCELLED':'TURN_FAILED'),{closedTurn:turnId}));
          }else if(p.turn.status==='completed'){
            if(typeof answer==='string' && answer.trim())resolve(answer.trim());
            else reject(Object.assign(Error('TURN_FAILED'),{closedTurn:turnId}));
          }else reject(Error('UNKNOWN_TURN'));
        }
      }
      active={thread:threadId,reject,onEvent};
    });
    const interrupt=()=>{
      if(!turnId)return close();
      if(interruptTimer)return;
      // The interrupt response alone does not mean the turn stopped.
      interruptTimer=setTimeout(close,4000);
      rpc('turn/interrupt',{threadId,turnId}).catch(close);
    };
    signal.addEventListener('abort',interrupt,{once:true});
    try{
      const start=rpc('turn/start',{threadId,outputSchema,environments:[],input:[{type:'text',text}]})
        .then(async({turn})=>{
          turnId=turn.id;
          signal.throwIfAborted();
          const current=active;
          try{await accepted(turnId);}catch(e){
            // The service may have lost this ID. Do not return a live
            // worker to the queue with an unacknowledged native turn.
            interrupt();
            close();
            throw e;
          }
          if(active!==current||!current)throw Error('CODEX_CLOSED');
          ready=true;
          for(const args of early)current.onEvent(...args);
        });
      const [reply]=await Promise.all([result,start]);
      return reply;
    }finally{
      clearTimeout(interruptTimer);
      signal.removeEventListener('abort',interrupt);
      active=null;
    }
  }
  async function account() {
    const info=await rpc('account/read',{refreshToken:false});
    if(info.account?.type!=='chatgpt' || !info.userId) throw Error('LOGIN_REQUIRED');
    const current=createHash('sha256').update(JSON.stringify(['ghostly-bridge-v1',origin,info.userId])).digest('hex');
    if(fingerprint && fingerprint!==current) {close(); throw Error('ACCOUNT_CHANGED');}
    return current;
  }
  try {
    await rpc('initialize',{clientInfo:{name:'ghostly_bridge',version:'0.1.0'},capabilities:{experimentalApi:true}});
    write({method:'initialized',params:{}});
    fingerprint=await account();
    const {config}=await rpc('config/read',{});
    const mcp_servers=Object.fromEntries(Object.keys(config.mcp_servers||{}).map(id=>[id,{enabled:false}]));
    const planner=require('./bridge-threads').dedicatedThreads({
      registryDir,identity:fingerprint,account,rpc,mcp_servers,turn});
    return {identity:fingerprint,account,close,...planner,
      async run(job,signal,step) {
        if(active || signal.aborted) throw Error('BUSY');
        await account();
        const session=await rpc('thread/start',{cwd,sandbox:'read-only',approvalPolicy:'never',ephemeral:true,
          environments:[],selectedCapabilityRoots:[],dynamicTools:[],config:{mcp_servers},
          baseInstructions:step?.instructions || 'You answer text requests from Ghostly Bridge. No tools, files or external actions. Never claim an external action occurred. Respond to the current request in its language, using previous turns only as context. Limit replies to 4000 characters.'});
        const threadId=session.thread.id;
        const tools=await rpc('mcpServerStatus/list',{threadId});
        if(!session.thread.ephemeral || session.modelProvider!=='openai' || session.sandbox?.type!=='readOnly' ||
           session.sandbox.networkAccess !== false || tools.nextCursor || tools.data.some(s=>s.runtimeStatus!=='disabled'||Object.keys(s.tools||{}).length))
          throw Error('UNSAFE_TOOLS');
        await account();
        signal.throwIfAborted();
        const response=new Promise((resolve,reject)=>{active={thread:threadId,resolve,reject};});
        let turnId;
        const cancel=()=>{
          if (!turnId) return close();
          active.reject(new Error('CANCELLED'));
          rpc('turn/interrupt',{threadId,turnId}).catch(close);
        };
        signal.addEventListener('abort',cancel,{once:true});
        try {
          const text=JSON.stringify(step?.input || {previousTurns:job.history,currentRequest:job.prompt});
          const [answer]=await Promise.all([response,rpc('turn/start',{threadId,outputSchema:step?.outputSchema,environments:[],input:[{type:'text',text}]})
            .then(({turn})=>{turnId=turn.id;})]);
          await account();
          return answer;
        } finally {
          signal.removeEventListener('abort',cancel);
          active=null;
          await rpc('thread/unsubscribe',{threadId}).catch(()=>{});
        }
      }};
  } catch(e) { close(); throw e; }
}
module.exports={openCodex};
