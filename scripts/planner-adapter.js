// The only supported executor is Codex. Future adapters must implement the
// same lifecycle and be explicitly enabled on both sides of the pairing.
const route=require('../bridge-intent');
const router=require('../agent-router');
const reserved=Object.freeze(['claude-code','antigravity']);
const operations=Object.freeze(['connection','projects','threads','start','status','result','cancel']);
function planContext({title,instruction,requestId}){
  if(typeof title!=='string'||!title.trim()||title.length>300||typeof instruction!=='string'||
     !instruction.trim()||instruction.length>2000) throw Error('INVALID_CONTEXT');
  const mac=route('Codex '+instruction);
  const {decision}=router.decide({requestId,message:instruction,mac,plannerCard:true});
  if(!decision.requiresConfirmation||!decision.allowedSources.includes('planner')||mac?.release||mac?.blocked||mac?.projectName||decision.route!=='codex_thread') throw Error('DENIED');
  return {title,instruction,prompt:JSON.stringify({cardTitle:title,instruction})};
}
function createAdapter({executor='codex',codex,project,planner,owner,post,timeout=145000}) {
  if(executor!=='codex'||!project||!codex.runThread||!codex.authorizeThread) throw Error('NO_ADAPTER');
  const ids=[...planner.threadIds];
  const active=new Map();
  let last;
  const auth=async threadId=>{
    if(!ids.includes(threadId)) throw Error('NO_GRANT');
    await codex.account();
    if(!await codex.authorizeThread({root:project.root,owner,threadId})) throw Error('NO_GRANT');
  };
  const adapter={
    async connection(){await codex.account();return (await post('planclaimstatus')).status;},
    projects:()=>[{project:project.fingerprint,name:planner.name}],
    threads:key=>key===project.fingerprint?[...ids]:[],
    status:id=>active.has(id)?'running':last?.runId===id?last.state:'unknown',
    result:id=>last?.runId===id?last:undefined,
    cancel:id=>active.get(id)?.abort(),
    async start(job,ctl){
      const {runId,threadId}=job;
      if(active.size) throw Error('BUSY');
      active.set(runId,ctl);
      const signal=ctl.signal;
      let timer,beat,submitted=false,turnId,checking=false;
      async function authorize(){
        signal.throwIfAborted();
        await codex.account();
        if(!(await post('plancheck',{runId})).active) throw Error('REVOKED');
        signal.throwIfAborted();
      }
      let result={runId,threadId,state:'failed'};
      try{
        if(job.project!==project.fingerprint||job.prompt!==planContext(job).prompt) throw Error('DENIED');
        await auth(threadId);
        await authorize();
        timer=setTimeout(()=>ctl.abort(),timeout);
        beat=setInterval(async()=>{
          if(checking) return;
          checking=true;
          try {await authorize();}catch{ctl.abort();}
          finally {checking=false;}
        },3500);
        submitted=true;
        const reply=await codex.runThread(job,signal,{root:project.root,owner,project,authorize,
          async onEvidence({files,tests}){
            if(!turnId)throw Error('UNKNOWN_TURN');
            await post('planevidence',{runId,threadId,turnId,files,tests});
          },
          async onTurn(turn){
            if(!turn.turnId||turn.threadId!==threadId) throw Error('WRONG_THREAD');
            signal.throwIfAborted();
            await post('planturn',{runId,threadId,turnId:turn.turnId});
            turnId=turn.turnId;
          }});
        await authorize();
        if(!turnId||reply.threadId!==threadId||reply.turnId!==turnId) throw Error('UNKNOWN_TURN');
        result={runId,threadId,state:'review',turnId,reply:reply.reply,files:reply.files,tests:reply.tests};
      }catch(e){
        const rejected=['CHAT_REQUIRED','WRONG_CARD','THREAD_CHANGED','NO_GRANT','UNSAFE_THREAD','UNSAFE_TOOLS'].includes(e.message);
        if(submitted && !rejected && e.message!=='TURN_FAILED' && !e.closedTurn) result.state='unknown';
      }finally{
        clearTimeout(timer);clearInterval(beat);active.delete(runId);
      }
      // Never resubmit a claim. Only the server can settle an ambiguous receipt.
      try{
        const check=await post('plancheck',{runId});
        if(check.cancelling && result.state==='failed') result.state='cancelled';
        else if(!check.active && !check.cancelling) return 'unknown';
        await post('planfinish',result);
        last=result;
        return result.state;
      }catch{
        last={runId,state:'unknown'};
        return 'unknown';
      }
    }
  };
  return Object.freeze(adapter);
}
module.exports={createAdapter,operations,planContext,reserved};
