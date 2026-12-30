// Separate from Agent and MCP. No conversation, device secret or code in browser storage.
window.GhostlyBridge = (() => {
  const t = (en,zh) => window.DailySpaceI18n?.t(en,zh) || en;
  const card = document.createElement('details');
  card.id = 'ghostly-bridge';
  card.className = 'toolbox-connect';
  card.dataset.i18nIgnore = '';
  card.innerHTML = `
    <summary><span class="toolbox-connect-title"><strong>Ghostly Bridge</strong>
      <span class="toolbox-connect-state"></span></span><span class="toolbox-connect-chevron" aria-hidden="true">›</span></summary>
    <div class="toolbox-connect-body">
      <p class="bridge-info"></p>
      <button type="button" data-connect-primary data-pair></button>
      <div class="bridge-code"><code></code><output></output></div>
      <form class="bridge-verify" autocomplete="off">
        <input inputmode="numeric" pattern="[0-9]{6}" required maxlength="6"><button data-connect-primary></button>
      </form>
      <section class="bridge-chat">
        <select></select>
        <div class="bridge-log" role="log"></div>
        <form autocomplete="off"><textarea required rows="2" maxlength="2000"></textarea>
          <button data-connect-primary></button></form>
        <div class="toolbox-connect-actions"><button data-cancel></button><button data-forget></button></div>
      </section>
      <p role="alert"></p><button data-unlink></button>
    </div>`;
  const $ = s=>card.querySelector(s);
  const account = ()=>{
    const who = window.DailySpaceView?.owner()?.trim().toLowerCase();
    return who && who!=='guest' && window.DailySpaceWorkbenchPreferences?.ready() &&
      !window.DayflyWorkspace?.local && !window.DayflyWorkspace?.departing ? who : '';
  };
  const log=$('.bridge-log'), picker=$('select'), prompt=$('textarea'), digits=$('input'), error=$('[role=alert]');
  let owner='', data={}, chat=null, pending, timer, signature='', nonce, retries=0;
  function wipe(){
    clearTimeout(timer);
    pending?.abort();
    pending=null;
    data={}; owner=''; retries=0; chat=null; signature=''; nonce=null;
    prompt.value=digits.value=$('output').textContent=error.textContent='';
    log.replaceChildren();picker.replaceChildren();
  }
  function draw(){
    const status=data.status;
    const paired=['online','offline'].includes(status);
    const jobs=data.jobs||[];
    const busy=jobs.find(j=>['queued','running'].includes(j.state));
    const state={
      pairing:t('Waiting for your Mac','等待 Mac 配对'),verify:t('Check your Mac','请核对 Mac'),
      offline:t('Offline','离线'),online:t('Online','在线')
    };
    $('.toolbox-connect-state').textContent=state[status] ? (data.name||'Codex')+' · '+state[status] :
      t('Send a request to Codex on your Mac','向 Mac 上的 Codex 发送任务');
    $('.bridge-info').textContent=!owner ? t('Sign in to the cloud workspace to pair.','请登录并切换到云端工作区。')
      : status==='pairing' ? t('Run the command on your Mac. Append --project /absolute/path to allow edits and offline Node tests. Code expires in 5 min.','在 Mac 上运行下方命令，5 分钟内粘贴配对码。需要读写和离线测试时，在命令后加 --project 目录绝对路径。')
      : status==='verify' && data.project ? t('Confirm project access only for your Mac. Source may go to OpenAI. Enter the six digits.','仅确认你自己的 Mac。将授权读写与测试，相关源码会发给 OpenAI。请输入六位数字。')
      : status==='verify' ? t('Enter the six digits shown on your Mac.','输入 Mac 上显示的六位数字。')
      : paired && data.project ? t('Project access · Use Home for code and tests. This chat is text only.','已授权项目 · 请在首页修改代码、运行测试。此处仅对话。')
      : paired ? t('Text only · 5 previous turns · Disconnect clears chat.','仅文字 · 续接最近 5 轮 · 断开即清空会话。')
      : t('Use your own Codex for up to 8 hours. Text goes to OpenAI. Text only unless you grant project access on your Mac.','使用自己的 Codex，连接最长 8 小时。文字会发给 OpenAI，默认仅文字，项目需在 Mac 单独授权。');
    if(status==='pairing') $('.bridge-info').textContent+=t(' On your own Mac, add --trust immediately after the URL to request 30 days.', ' 仅在自己的 Mac 上，可在网址后紧接 --trust 申请信任 30 天。');
    if(data.trusted) $('.bridge-info').textContent+=' '+t('Trusted until ','信任到期 ')+new Date(data.expires).toLocaleDateString();
    $('[data-pair]').hidden=status!=='unpaired';
    $('[data-pair]').textContent=t('Pair Mac','配对 Mac');
    $('.bridge-code').hidden=status!=='pairing';
    $('code').textContent='npm run bridge -- '+location.origin;
    if (status!=='pairing') $('output').textContent='';
    else if (!$('output').textContent) $('.bridge-info').textContent=t('Code hidden. Cancel and pair again to get a new one.','配对码已隐藏。请取消后重新配对。');
    $('.bridge-verify').hidden=status!=='verify';
    digits.placeholder=t('Six digits','六位验证码');
    digits.setAttribute('aria-label',digits.placeholder);
    $('.bridge-verify button').textContent=data.trustRequested?t('Trust for 30 days','确认信任 30 天'):t('Confirm','确认');
    $('.bridge-chat').hidden=!paired;
    $('[data-unlink]').hidden=!data.link;
    $('[data-unlink]').textContent=data.trusted?t('Revoke trust','撤销信任'):paired?t('Disconnect','断开连接'):t('Cancel pairing','取消配对');
    if (!paired) return;
    const next=JSON.stringify([chat,jobs,document.documentElement.lang]);
    if(signature!==next){
      signature=next;
      const threads=new Map();
      for(const j of jobs) if(!threads.has(j.chat)) threads.set(j.chat,j.prompt.slice(0,40));
      picker.setAttribute('aria-label',t('Conversation','会话'));
      picker.replaceChildren(new Option(t('New conversation','新会话'),''),...[...threads].map(([id,text])=>new Option(text,id)));
      picker.value=chat||'';
      log.replaceChildren();
      const states={queued:t('Queued','已排队'),running:t('Working…','处理中…'),failed:t('Failed','未完成'),expired:t('Timed out','已超时'),cancelled:t('Cancelled','已取消')};
      for(const j of jobs.filter(j=>j.chat===chat)){
        for(const text of [j.prompt,j.reply||states[j.state]]){
          const row=document.createElement('div');row.textContent=text;log.append(row);
        }
      }
      log.scrollTop=log.scrollHeight;
    }
    prompt.placeholder=t('Ask Codex on your Mac…','让 Mac 上的 Codex 帮你…');
    prompt.setAttribute('aria-label',prompt.placeholder);
    // Toolbox can inspect and forget project chats but can only send text.
    prompt.disabled=jobs.some(job=>job.chat===chat && job.projectTask);
    $('.bridge-chat form button').disabled=prompt.disabled||retries>0||status!=='online'||Boolean(busy);
    $('.bridge-chat form button').textContent=t('Send','发送');
    $('[data-cancel]').hidden=!busy || busy.chat!==chat;
    $('[data-cancel]').textContent=t('Stop','停止');
    $('[data-forget]').hidden=!chat || Boolean(busy);
    $('[data-forget]').textContent=t('Delete chat','删除会话');
  }
  async function request(op='state',extra={}){
    if (!card.open || !owner || account()!==owner || document.hidden) return;
    clearTimeout(timer);
    if (pending) {
      if (pending.op!=='state') return;
      pending.abort();
    }
    const ctl=pending=new AbortController();
    ctl.op=op;
    const current=()=>pending===ctl && owner===account() && card.open;
    const timeout=setTimeout(()=>ctl.abort(),10000);
    const sent=prompt.value;
    try {
      const response=await fetch('/api/bridge/phone/'+op,{method:'POST',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json','X-Dayfly-Workspace-Owner':owner},
        signal:ctl.signal,body:JSON.stringify({link:data.link,...extra})});
      if(response.status>=500||response.status===408)throw Error('RETRY');
      if(response.status===401)throw Error('SIGN_IN');
      const update=await response.json().catch(error=>{
        if(response.status===403)throw Error('SIGN_IN',{cause:error});
        if(response.status===429)throw Error('RETRY',{cause:error});
        throw error;
      });
      if(response.status===403)throw Error(op==='send'&&update?.code==='CHAT_REQUIRED'?'CHAT_REQUIRED':'SIGN_IN');
      if(response.status===429)throw Error(update?.code==='LIMIT'?'LIMIT':'RETRY');
      if(!current()) return;
      if(!response.ok || !update.ok || update.owner!==owner) throw Error(update.code||'CHANGED');
      if (data.link!==update.link) {
        prompt.value=digits.value=$('output').textContent='';
        nonce=null;chat=update.jobs?.at(-1)?.chat||null;signature='';log.replaceChildren();picker.replaceChildren();
      }
      if (update.code) $('output').textContent=update.code;
      if (op==='send') { if(prompt.value===sent) prompt.value='';nonce=null;chat=update.active; }
      if (chat && !update.jobs?.some(j=>j.chat===chat)) {chat=null;prompt.value='';}
      if (op!=='state'||retries) error.textContent='';
      retries=0;
      if (update.status!=='verify') digits.value='';
      delete update.code;
      data=update;
    } catch(err){
      if(!current()) return;
      if(err.message==='RETRY'||err instanceof TypeError||ctl.signal.aborted){
        retries++;
        error.textContent=op==='state'?t('Reconnecting…','正在重连…'):t('Checking status. Check the result before retrying.','正在恢复连接，请先核对结果再重试。');
        return;
      }
      if(op==='state'||['CHANGED','SIGN_IN','ORIGIN','PAIR_FAILED'].includes(err.message)) wipe();
      error.textContent=err.message==='CHAT_REQUIRED'?t('Select the original conversation before continuing.','请先选择原会话再继续。'):
        err.message==='LIMIT'?t('Delete a chat to make room.','请先删除旧会话。'):
        t('Check your connection and account, then reopen Bridge.','请检查连接和账号，重新打开 Bridge。');
    } finally {
      clearTimeout(timeout);
      if (pending===ctl){
        pending=null;
        if (account()!==owner) wipe();
        else if(card.open) timer=setTimeout(()=>request(),Math.min(30000,1800*2**Math.min(5,retries)));
      }
      draw();
    }
  }
  $('[data-pair]').onclick=()=>request('pair');
  $('.bridge-verify').onsubmit=e=>{e.preventDefault();request('confirm',{digits:digits.value,trust:data.trustRequested===true});};
  picker.onchange=()=>{chat=picker.value||null;prompt.value='';nonce=null;draw();};
  prompt.oninput=()=>{nonce=null;};
  $('.bridge-chat form').onsubmit=e=>{
    e.preventDefault();
    if(!retries && !prompt.disabled && prompt.value.trim()) request('send',{prompt:prompt.value,chat,nonce:nonce??=crypto.randomUUID()});
  };
  $('[data-cancel]').onclick=()=>request('cancel',{id:data.jobs?.find(j=>['queued','running'].includes(j.state))?.id});
  $('[data-forget]').onclick=()=>{if(confirm(t('Delete this conversation?','删除这段会话？'))) request('forget',{chat});};
  $('[data-unlink]').onclick=()=>{if(confirm(t('Disconnect and clear all conversations?','断开并清空所有会话？'))) request('unlink');};
  function sync(){
    const who=card.open ? account() : '';
    if (!who || who!==owner) {wipe();owner=who;}
    draw();
    if (who && !pending && !document.hidden) request();
  }
  card.ontoggle=sync;
  window.addEventListener('online',sync);
  for(const event of ['daily-space-user-sync-updated','daily-space-auth-updated','daily-space-locale-changed','storage','pageshow'])
    window.addEventListener(event,sync);
  window.addEventListener('pagehide',()=>{wipe();draw();});
  document.addEventListener('visibilitychange',sync);
  return {element(){draw();return card;}};
})();
