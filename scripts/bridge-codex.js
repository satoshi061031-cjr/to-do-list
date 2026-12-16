// One local stdio process per binding. No TCP listener or browser-supplied
// command line. Each turn starts an ephemeral thread with no tool environment.
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

async function openCodex(origin) {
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
      pending.set(id,{resolve,reject,timer});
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
      if(msg.error) wait.reject(new Error('CODEX_REQUEST_FAILED'));
      else wait.resolve(msg.result);
      return;
    }
    if(method==='account/updated' && fingerprint && p.reason!=='workspaceRoutingReady') return close();
    if(!active || p?.threadId!==active.thread) return;
    if(method==='item/completed' && p.item?.type==='agentMessage') active.text=p.item.text;
    if(method==='turn/completed'){
      if(p.turn.status==='completed' && active.text?.trim()) active.resolve(active.text.trim());
      else active.reject(new Error('TURN_FAILED'));
    }
  });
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
    return {identity:fingerprint,account,close,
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
