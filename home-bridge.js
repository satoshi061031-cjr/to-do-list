// Only loaded by Home. Bridge prompts and replies never enter the built-in
// Agent's conversation, sessionStorage, snapshots or provider fallback.
window.mountHomeBridge = function({t,owner,usable,input,messages,append,changed,local}) {
  function route(text){
    const intent=window.ghostlyBridgeIntent(text);
    return intent && !intent.resume && !intent.blocked && !intent.explicit && !intent.release && local(text).length ? null : intent;
  }
  let link=null, chat=null, chatMode=null, active=null, visible=false;
  const denied=code=>['CHAT_REQUIRED','NOT_FOUND','PROJECT_REQUIRED','CHANGED','CLARIFY'].includes(code);
  const allowed=()=>usable() && owner() && owner()!=='guest' && !window.DayflyWorkspace?.local;
  function attachPreview(field,desktop){
    const badge=document.createElement('span');
    badge.className='home-mac-destination';
    badge.dataset.i18nIgnore='';
    badge.setAttribute('role','status');
    if(desktop) field.form.append(badge);
    else field.form.before(badge);
    function update(){
      const intent=route(field.value);
      badge.hidden=!intent || (desktop && (field.form.classList.contains('manual-task') || Boolean(field.dataset.quickExtras)));
      badge.textContent=!intent?'':intent.release?t('Manual release only','发布需在 Mac 手动确认'):
        t('Codex on Mac','Mac 上的 Codex')+' · '+(intent.edit && intent.tests?t('Edit and test','修改并测试'):intent.edit?t('Edit project','修改项目'):
          intent.tests?t('Run tests','运行测试'):intent.project?t('Read only','只读'):t('Text','文字'));
    }
    field.addEventListener('input',update);
    field.addEventListener('focus',update);
    if(desktop) document.getElementById('home-manual').addEventListener('click',update);
    window.addEventListener('daily-space-locale-changed',update);
    update();
    return update;
  }
  const preview=attachPreview(input,false);
  const chatInput=document.querySelector('body.conversation-home #chat-start input');
  if (chatInput) {
    const update=attachPreview(chatInput,false);
    chatInput.form.addEventListener('submit',()=>queueMicrotask(update));
  }
  const desktop=document.querySelector('[data-command-bar] #todo-input');
  if(desktop) attachPreview(desktop,true);
  async function post(user,op,fields,signal){
    if(!allowed() || user!==owner()) throw Error('ACCOUNT');
    const res=await fetch('/api/bridge/phone/'+op,{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json','X-Dayfly-Workspace-Owner':user},
      body:JSON.stringify({...fields,home:true}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000)});
    if(res.status>=500||res.status===408)throw Error('RETRY');
    const state=await res.json().catch(error=>{
      if(res.status===429)throw Error('RETRY',{cause:error});
      throw error;
    });
    if(res.status===429)throw Error(state?.code==='LIMIT'?'LIMIT':'RETRY');
    if(!res.ok && denied(state.code)) throw Error(state.code);
    if(!res.ok || !state.ok || state.owner!==user || user!==owner() || !allowed()) throw Error('ACCOUNT');
    return state;
  }
  function reset(){
    active?.abort();
    active=null;
    link=null;
    chat=null;
    chatMode=null;
    visible=false;
    for(const el of messages.querySelectorAll('[data-mac-turn]')) el.remove();
    preview();
  }
  function bubble(role,text){
    const el=append(role,text);
    el.dataset.macTurn='';
    el.dataset.i18nIgnore='';
    return el;
  }
  function delay(signal,ms=1300){
    return new Promise((resolve,reject)=>{
      const stop=()=>{clearTimeout(timer);reject(Error('STOP'));};
      const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
      signal.addEventListener('abort',stop,{once:true});
    });
  }
  async function send(intent,request,current){
    const {owner:user,controller,message}=request;
    active=controller;
    const {signal}=controller;
    const valid=()=>active===controller && current() && !signal.aborted && allowed();
    input.value='';preview();
    visible=true;changed();
    bubble('user',message);
    const reply=bubble('assistant','');
    const title=document.createElement('strong');
    title.textContent='Codex · Mac';
    const status=document.createElement('span');
    reply.append(title,status);
    const set=text=>{status.textContent=text;messages.scrollTop=messages.scrollHeight;};
    const tools=()=>{
      const a=document.createElement('a');
      a.href='tools.html#ghostly-bridge';
      a.textContent=t('Open Bridge ›','打开 Bridge ›');
      reply.append(a);
    };
    if(intent.blocked || (intent.resume && (!chat || intent.project!==chatMode))){
      active=null;
      set(t('No request sent. Check the current conversation and project first.',
        '未发送。请先核对当前会话与项目。'));
      tools();return 'denied';
    }
    if(intent.release){
      active=null;
      set(t('No push or deployment. Review the diff and confirm manually on your Mac.',
        '未推送、未部署。请在 Mac 核对差异后手动确认发布。'));
      return 'denied';
    }
    if(!allowed()){
      active=null;
      set(t('Sign in to your cloud workspace and pair your Mac. Nothing sent.','请先登录云端工作区并配对 Mac。未发送。'));
      tools();return 'denied';
    }
    set(t('Checking connection…','正在检查连接…'));
    let submitted=false;
    try {
      let state=await post(user,'state',{},signal);
      if(!valid()) return 'cancelled';
      if(state.status!=='online' || (intent.project && !state.project)){
        set(state.status==='online'?t('Text only. Grant project access on your Mac first.','仅文字连接。请在 Mac 上授权项目目录。'):
          t('Mac offline or not paired. Nothing sent.','Mac 未连接或离线。未发送。'));
        tools();
        if(!input.value){input.value=message;preview();}
        return 'denied';
      }
      if(link && link!==state.link){
        set(t('Pairing changed. Check your Mac and send again.','绑定已改变，请核对 Mac 后重新发送。'));
        chat=null;chatMode=null;link=null;tools();return 'denied';
      }
      link=state.link;
      const nonce=request.requestId || crypto.randomUUID();
      request.onCall?.('codex_thread');
      submitted=true;
      // Only independent requests may change mode. Never resume an older
      // history from a different mode just because its chat was seen before.
      const targetChat=chatMode===intent.project ? chat : null;
      state=await post(user,'send',{link,chat:targetChat,nonce,prompt:message,projectTask:intent.project},signal);
      if(!valid() || state.link!==link) return 'cancelled';
      if(targetChat && state.active!==targetChat) throw Error('CHANGED');
      chat=state.active;
      chatMode=intent.project;
      const job=state.jobs.filter(row=>row.chat===chat).at(-1);
      const stop=document.createElement('button');
      stop.type='button';
      stop.textContent=t('Stop','停止');
      stop.onclick=async()=>{
        if(!valid()) return;
        stop.disabled=true;
        try{await post(user,'cancel',{link,id:job.id},signal);}
        catch {if(valid()) stop.disabled=false;}
      };
      reply.append(stop);
      const deadline=Date.now()+260000;
      try {
        while(valid() && Date.now()<deadline){
          const row=state.jobs?.find(row=>row.id===job.id && row.chat===chat);
          if(state.link!==link || !row) throw Error('CHANGED');
          if(row.state==='done'){set(row.reply);return 'done';}
          if(!['running','queued'].includes(row.state)){
            set(row.state==='cancelled'?t('Stopped. Check any edits already made.','已停止。已写入的修改请在 Mac 核对。'):
              t('Not completed. Check project files on your Mac.','任务未完成，请在 Mac 核对项目文件。'));
            return row.state==='cancelled'?'cancelled':'failed';
          }
          set(row.state==='queued'?t('Queued','已排队'):t('Working on your Mac…','Mac 正在处理…'));
          // A lost state response is safe to read again. Never replay send.
          let pause=1300;
          while(valid()&&Date.now()<deadline){
            await delay(signal,pause);
            if(!valid())break;
            try{state=await post(user,'state',{link,chat,id:job.id},signal);break;}
            catch(error){
              if(error.message!=='RETRY'&&error.name!=='TimeoutError'&&!(error instanceof TypeError))throw error;
              set(t('Reconnecting…','正在重连…'));
              pause=Math.min(15000,pause*2);
            }
          }
        }
        if(valid()) throw Error('TIMEOUT');
        return 'cancelled';
      } finally {stop.remove();}
    } catch (error) {
      if(!valid()) return 'cancelled';
      if(error.message==='LIMIT'){
        set(t('Conversation limit reached. Delete an old chat in Bridge. Nothing sent.','会话已满，请先在 Bridge 删除旧会话。未发送。'));
        tools();
        return 'denied';
      }
      if(denied(error.message)){
        if(['NOT_FOUND','CHANGED','CHAT_REQUIRED'].includes(error.message)) {chat=null;chatMode=null;}
        set(t('Nothing sent. Check your conversation and project in Bridge.','未发送。请在 Bridge 核对会话和项目。'));
        tools();return 'denied';
      }
      set(submitted?t('Status unknown. Check Bridge before retrying.','执行状态待核对，请先打开 Bridge 查看，避免重复执行。'):
        t('Cannot reach your Mac. Nothing sent.','暂时无法连接 Mac。未发送。'));
      tools();
      return submitted?'unknown':'failed';
    } finally {if(active===controller)active=null;}
  }
  return {route,send,reset,preview,hasTurns:()=>visible};
};
