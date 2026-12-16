// Only loaded by Home. Bridge prompts and replies never enter the built-in
// Agent's conversation, sessionStorage, snapshots or provider fallback.
window.mountHomeBridge = function({t,owner,usable,input,messages,append,changed,local}) {
  function route(text){
    const intent=window.ghostlyBridgeIntent(text);
    return intent && !intent.explicit && !intent.release && local(text).length ? null : intent;
  }
  let link=null, chat=null, active=null, visible=false;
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
  const desktop=document.querySelector('[data-command-bar] #todo-input');
  if(desktop) attachPreview(desktop,true);
  async function post(user,op,fields,signal){
    if(!allowed() || user!==owner()) throw Error('ACCOUNT');
    const res=await fetch('/api/bridge/phone/'+op,{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json','X-Dayfly-Workspace-Owner':user},
      body:JSON.stringify(fields),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000)});
    const state=await res.json();
    if(!res.ok || !state.ok || state.owner!==user || user!==owner() || !allowed()) throw Error('ACCOUNT');
    return state;
  }
  function reset(){
    active?.abort();
    active=null;
    link=null;
    chat=null;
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
  function delay(signal){
    return new Promise((resolve,reject)=>{
      const stop=()=>{clearTimeout(timer);reject(Error('STOP'));};
      const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},1300);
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
    if(intent.release){
      active=null;
      set(t('No push or deployment. Review the diff and confirm manually on your Mac.',
        '未推送、未部署。请在 Mac 核对差异后手动确认发布。'));
      return;
    }
    if(!allowed()){
      active=null;
      set(t('Sign in to your cloud workspace and pair your Mac. Nothing sent.','请先登录云端工作区并配对 Mac。未发送。'));
      tools();return;
    }
    set(t('Checking connection…','正在检查连接…'));
    let submitted=false;
    try {
      let state=await post(user,'state',{},signal);
      if(!valid()) return;
      if(state.status!=='online' || (intent.project && !state.project)){
        set(state.status==='online'?t('Text only. Grant project access on your Mac first.','仅文字连接。请在 Mac 上授权项目目录。'):
          t('Mac offline or not paired. Nothing sent.','Mac 未连接或离线。未发送。'));
        tools();
        if(!input.value){input.value=message;preview();}
        return;
      }
      if(link && link!==state.link){
        set(t('Pairing changed. Check your Mac and send again.','绑定已改变，请核对 Mac 后重新发送。'));
        chat=null;link=null;tools();return;
      }
      link=state.link;
      if(chat && !state.jobs.some(row=>row.chat===chat)) chat=null;
      const nonce=crypto.randomUUID();
      submitted=true;
      state=await post(user,'send',{link,chat,nonce,prompt:message,projectTask:intent.project},signal);
      if(!valid() || state.link!==link) return;
      chat=state.active;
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
          if(row.state==='done'){set(row.reply);return;}
          if(!['running','queued'].includes(row.state)){
            set(row.state==='cancelled'?t('Stopped. Check any edits already made.','已停止。已写入的修改请在 Mac 核对。'):
              t('Not completed. Check project files on your Mac.','任务未完成，请在 Mac 核对项目文件。'));
            return;
          }
          set(row.state==='queued'?t('Queued','已排队'):t('Working on your Mac…','Mac 正在处理…'));
          await delay(signal);
          if(valid()) state=await post(user,'state',{},signal);
        }
        if(valid()) throw Error('TIMEOUT');
      } finally {stop.remove();}
    } catch {
      if(!valid()) return;
      set(submitted?t('Status unknown. Check Bridge before retrying.','执行状态待核对，请先打开 Bridge 查看，避免重复执行。'):
        t('Cannot reach your Mac. Nothing sent.','暂时无法连接 Mac。未发送。'));
      tools();
    } finally {if(active===controller)active=null;}
  }
  return {route,send,reset,preview,hasTurns:()=>visible};
};
