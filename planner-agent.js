// A card is a pointer to an owner-scoped receipt. Never put Bridge history,
// credentials, project paths or model output into the Planner snapshot.
window.mountPlannerAgent = function({boardEl, t, scope, title}) {
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  function button(text, action, cls) {
    const node = el('button',text,cls);
    node.type = 'button';
    node.onclick = action;
    return node;
  }
  const ghost = () => {
    const node = el('span');
    node.innerHTML = window.DayflyGhost.outline;
    return node.firstElementChild;
  };
  const label = state => ({
    queued:t('Queued','排队中'), running:t('Running','执行中'), review:t('For review','待复查'),
    cancelling:t('Cancelling…','正在取消…'), cancelled:t('Cancelled','已取消'), expired:t('Expired','已过期'), failed:t('Failed','未完成'),
    unknown:t('Check Mac','需核对 Mac')
  })[state] || '';
  const pending = run => ['queued','running','cancelling'].includes(run?.state);
  const panel = el('dialog');
  panel.id = 'planner-agent';
  panel.dataset.i18nIgnore = '';
  panel.setAttribute('aria-labelledby','planner-agent-title');
  const heading = el('h2');
  heading.id = 'planner-agent-title';
  const close = button('×',()=>panel.close(),'plan-close');
  const header = el('div',null,'plan-bar');
  header.append(heading,close);
  const body = el('div',null,'plan-body');
  const error = el('p',null,'plan-small');
  error.setAttribute('role','alert');
  panel.append(header,body,error);
  document.body.append(panel);

  // Scope all callbacks, including polling and edits, to this rendered owner and board.
  let target, view, poll, dialogTimer, dialogToken, boardToken;
  // Correlate receipts to this page's own requests without storing prompts or replaying a run.
  const submitted = new Map();
  function recordReceipt(run) {
    const decision=submitted.get(run?.requestId);
    if (!decision || pending(run)) return;
    const calls=run.turnId?['codex_thread']:[];
    const result=run.state==='review'?'done':run.state==='expired'?'timeout':run.state;
    window.GhostlyRouter.record(decision,{result,calls});
    submitted.delete(run.requestId);
  }
  const same = (a,b) => Boolean(a && b && a.owner===b.owner && a.board===b.board && a.generation===b.generation);
  const valid = ticket => ticket && ticket===dialogToken && panel.open && same(view,scope());
  function resetDialog() {
    clearTimeout(dialogTimer);
    dialogTimer=null;
    dialogToken=null;
    error.textContent='';
    body.replaceChildren();
    target=null;
  }
  panel.addEventListener('close',()=>{ if (!panel.open) resetDialog(); });
  function reset() {
    clearTimeout(poll);
    boardToken=null;
    submitted.clear();
    view=null;
    panel.close();
    resetDialog();
    boardEl.querySelectorAll('.planner-ask').forEach(b=>b.remove());
  }
  async function post(op,data,context) {
    if (!same(context,scope())) throw Error('CHANGED');
    const res = await fetch('/api/bridge/phone/'+op,{
      method:'POST', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json','X-Dayfly-Workspace-Owner':context.owner},
      body: JSON.stringify({board:context.board,...data})
    });
    if(res.status>=500||res.status===408)throw Error('RETRY');
    const next = await res.json().catch(error=>{
      if(res.status===429)throw Error('RETRY',{cause:error});
      throw error;
    });
    if(res.status===429)throw Error(next?.code==='LIMIT'?'LIMIT':'RETRY');
    if (!res.ok || !next.ok) throw Error(next.code || 'UNAVAILABLE');
    if (!same(context,scope()) || next.owner!==context.owner) throw Error('CHANGED');
    return next;
  }
  const transient=e=>e.message==='RETRY'||e.name==='TimeoutError'||e instanceof TypeError;
  function mark(control,run) {
    control.querySelector('span').textContent=run ? '· '+label(run.state) : '';
    control.dataset.state=run?.state||'';
  }
  async function refreshBoard() {
    clearTimeout(poll);
    if (!same(view,scope()) || !boardEl.querySelector('.planner-ask')) return;
    const ticket = boardToken = {};
    try {
      const {cards}=await post('planboard',{summaries:document.body.classList.contains('project-mode')},view);
      if (boardToken!==ticket) return;
      if (document.body.classList.contains('project-mode')) {
        window.dispatchEvent(new CustomEvent('ghostly-bridge-cards',{detail:{owner:view.owner,board:view.board,cards}}));
      }
      const byId=new Map(cards.map(row=>[row.card,row]));
      for (const node of boardEl.querySelectorAll('.planner-ask')) {
        mark(node,byId.get(node.closest('article').dataset.entryId));
      }
      if (cards.some(pending) && !document.hidden) poll=setTimeout(refreshBoard,2500);
    } catch(e) {
      if(transient(e)&&ticket===boardToken&&same(view,scope())&&!document.hidden)
        poll=setTimeout(refreshBoard,7500);
    }
  }
  function sync() {
    const current=scope();
    if (!same(view,current)) reset();
    if (!current) return;
    view=current;
    for (const card of boardEl.querySelectorAll('article.planner-card[data-entry-id]')) {
      if (card.dataset.localOnly || card.querySelector('.planner-ask')) continue;
      const ask=button(t('Ask Agent','询问助手'),()=>open(card.dataset.entryId),'planner-ask');
      ask.setAttribute('aria-haspopup','dialog');
      ask.dataset.i18nIgnore='';
      ask.prepend(ghost());
      ask.append(el('span'));
      card.append(ask);
    }
    refreshBoard();
  }
  function open(card) {
    if (!same(view,scope())) return;
    resetDialog();
    target=card;
    heading.replaceChildren(ghost(),document.createTextNode(t('Ask Agent','询问助手')));
    close.setAttribute('aria-label',t('Close','关闭'));
    body.textContent=t('Checking Bridge…','正在检查连接…');
    panel.showModal();
    if (!title(card)) {
      body.textContent=t('Check that this card has a saved, shareable title.','请确认卡片标题已保存且允许分享。');
      return;
    }
    load();
  }
  const retry=()=>button(t('Check status','检查状态'),()=>load());
  async function load(op='planner',extra={},decision) {
    if (!same(view,scope()) || !panel.open) return;
    // A background status read must not steal focus, disable cancellation or
    // make the existing Cancel handler stale while awaiting the response.
    const polling=op==='planner' && !extra.forget && !!dialogTimer;
    const ticket=polling?dialogToken:(dialogToken={});
    clearTimeout(dialogTimer);
    dialogTimer=null;
    const previous=target;
    const key={card:target,...extra};
    if (!polling) body.querySelectorAll('button,textarea,input,select').forEach(n=>n.disabled=true);
    error.textContent='';
    try {
      const next=await post(op,key,view);
      if (!valid(ticket) || target!==previous) return;
      if (decision && next.run?.requestId!==decision.requestId) throw Error('CHANGED');
      if (decision) {
        if (submitted.size>=50) submitted.delete(submitted.keys().next().value);
        submitted.set(decision.requestId,decision);
        window.GhostlyRouter.record(decision,{result:'queued'});
      }
      ticket.retryDelay=0;
      recordReceipt(next.run);
      boardToken=null;
      for(const control of boardEl.querySelectorAll('.planner-ask')) {
        if (control.closest('article').dataset.entryId===target) mark(control,next.run);
      }
      const fingerprint=next.run && [next.run.runId,next.run.state,next.run.turnId,next.run.files.length,next.run.tests.length].join('/');
      if(!polling || ticket.fingerprint!==fingerprint) {
        const openDetails=polling && body.querySelector('details')?.open;
        const focused=polling ? document.activeElement : null;
        ticket.fingerprint=fingerprint;
        render(next,ticket);
        if(openDetails && body.querySelector('details')) body.querySelector('details').open=true;
        if(focused?.matches('summary')) body.querySelector('summary')?.focus({preventScroll:true});
        if(focused?.matches('button.plan-cancel')) body.querySelector('.plan-cancel')?.focus({preventScroll:true});
      }
      if (pending(next.run)) {
        dialogTimer=setTimeout(()=>{ if (valid(ticket) && !document.hidden) load(); },1500);
      }
    } catch(e) {
      if (!valid(ticket)) return;
      if(polling&&transient(e)){
        // Preserve cancel and receipt controls. Only poll the original status.
        ticket.retryDelay=Math.min(15000,(ticket.retryDelay||1250)*2);
        dialogTimer=setTimeout(()=>{if(valid(ticket)&&!document.hidden)load();},ticket.retryDelay);
        error.textContent=t('Reconnecting…','正在重连…');
        return;
      }
      const message={
        CLARIFY:t('Give a specific instruction. Releases need manual approval on your Mac.','请明确指令。发布需要在 Mac 上手动确认。'),
        BUSY:t('Mac is busy. Check again shortly.','Mac 正忙，请稍后检查。'),
        THREAD_BOUND:t('This thread is already bound. Choose another thread.','该线程已有绑定，请选择其他线程。'),
        CHANGED:t('The card or connection changed. Check its current status.','卡片或连接已变更，请核对状态。'),
        RECONNECT:t('Check the last run on your Mac.','请在 Mac 上核实上一次执行。'),
        LIMIT:t('Request limit reached. Try again later.','请求已达上限，请稍后再试。'),
        OFFLINE:t('Reconnect your Mac before sending.','请先重新连接 Mac。'),
        NOT_AUTHORIZED:t('Check this thread’s permission on your Mac.','请在 Mac 上核对线程授权。')
      }[e.message];
      if (decision) window.GhostlyRouter.record(decision,{result:message?'denied':'unknown'});
      body.replaceChildren(retry());
      error.textContent=message||t('Status unknown. Check Bridge before sending anything else. No automatic retry.',
        '状态未知，请先在 Bridge 核对。不会自动重新发送。');
    }
  }
  function selector(text,choices,value) {
    const field=el('label',text), select=el('select');
    for (const [v,name] of choices) select.add(new Option(name,v));
    if (value) select.value=value;
    field.append(select);
    return field;
  }
  function render(state,ticket) {
    const {run,grants,binding}=state;
    const cardTitle=title(target);
    const intro=el('strong',cardTitle||t('Untitled card','无标题卡片'));
    body.replaceChildren(intro);
    if (run) {
      const receipt=el('section',null,'plan-summary');
      const summary=el('strong',label(run.state));
      summary.setAttribute('role','status');
      receipt.append(summary);
      if (run.reply) receipt.append(el('p',run.reply));
      if (run.state==='review' || run.files.length || run.tests.length) {
        receipt.append(el('p',t('Files','文件变更')+' · '+(run.files.join('\n')||t('None','无')),'plan-small'),
          el('p',t('Tests','测试')+' · '+(run.tests.join('\n')||t('No recorded tests','无测试记录')),'plan-small'));
      }
      if (run.state==='unknown' || run.state==='failed' || (run.state==='cancelled' && run.started)) {
        receipt.append(el('p',t('Files may already have changed. Check your Mac before another request. Nothing will be resubmitted automatically.',
          '文件可能已修改。请先在 Mac 核对，再决定是否继续。不会自动重发。')));
      }
      const info=el('details');
      const date=ms=>new Date(ms).toLocaleString();
      info.append(el('summary',t('Execution details','执行详情')),
        el('p',['Run · '+run.runId,'Request · '+run.requestId,'Thread · '+run.threadId,
          ...run.turnIds.map(id=>'Turn · '+id),t('Created','发起')+' · '+date(run.created),
          run.started && t('Started','开始')+' · '+date(run.started),run.finished && t('Finished','结束')+' · '+date(run.finished)]
          .filter(Boolean).join('\n'),'plan-small'));
      receipt.append(info);
      body.append(receipt);
      if (pending(run)) {
        if (run.state!=='cancelling') body.append(button(t('Cancel request','取消请求'),()=>{if(valid(ticket))load('plancancel',{runId:run.runId});},'plan-cancel'));
        return;
      }
      info.append(button(t('Forget binding and receipts','清除绑定和回执'),()=>{
        if (run.runId && valid(ticket) && confirm(t('Verify the run on Mac first. Remove this card’s binding and all receipts? This cannot stop or undo work on Mac.',
          '请先核对 Mac。确定清除这张卡片的绑定和全部回执？此操作无法停止或撤销 Mac 上的工作。'))) load('planner',{forget:true,runId:run.runId});
      }));
      if (run.state==='unknown') { body.append(retry()); return; }
    }
    if (!cardTitle?.trim()) {
      body.append(el('p',t('Save a title on this card first.','请先保存卡片标题。'),'plan-small'));
      return;
    }
    const available=grants.filter(g=>g.executor==='codex');
    if (state.status!=='online'||!available.length) {
      const pair=el('a',t('Open Bridge','打开 Bridge'));
      pair.href='tools.html#ghostly-bridge';
      const actions=el('div',null,'plan-bar');
      actions.append(pair,retry());
      body.append(el('p',t('Connect your Mac and authorize a project and an existing Codex thread.',
        '请连接 Mac，并授权项目和已有的 Codex 线程。'),'plan-small'),actions);
      return;
    }
    const form=el('form');
    const projects=[...new Map(available.map(g=>[g.project,g.name]))];
    const executor=selector(t('Executor','执行器'),[['codex','Codex · Mac']],state.defaultExecutor);
    const authorized=available.find(g=>g.project===binding?.project && g.threadId===binding?.threadId);
    if (binding && !authorized) {
      body.append(el('p',t('The previous thread is unavailable. Reauthorize it on Mac or explicitly select a new thread.',
        '原线程暂不可用。请在 Mac 上重新授权，或手动选择新线程。'),'plan-small'));
    }
    const project=selector(t('Project','项目'),projects,authorized?.project || projects[0][0]);
    const row=el('div',null,'plan-bar');
    row.append(executor,project);
    const thread=selector(t('Existing thread','已有线程'),[]);
    const threads=thread.querySelector('select');
    function updateThreads() {
      const items=available.filter(g=>g.project===project.querySelector('select').value);
      threads.replaceChildren();
      for (const g of items) {
        const option=new Option(g.threadId.slice(0,12)+'…'+g.threadId.slice(-12),g.threadId);
        option.title=g.threadId;
        threads.add(option);
      }
      if (binding) threads.value=authorized?.threadId||'';
      if (!threads.value || (!binding && items.length!==1)) {
        threads.add(new Option(t('Choose an authorized thread','选择已授权的线程'),''),0);
        threads.value='';
      }
      threads.required=true;
    }
    updateThreads();
    project.onchange=updateThreads;
    const useDefault=el('label',t('Make Codex the default','设为默认执行器'),'plan-default');
    const remember=el('input'); remember.type='checkbox';
    useDefault.prepend(remember);
    const edit=el('label',run?t('Follow up','继续提问'):t('Instruction','指令'));
    const input=el('textarea');
    input.maxLength=2000;
    input.rows=3;
    input.required=true;
    input.placeholder=t('What should Codex do?','想让 Codex 做什么？');
    edit.append(input);
    const start=el('button',t('Preview','预览指令'),'plan-submit');
    const actions=el('div',null,'plan-bar');
    actions.append(state.defaultExecutor==='codex'?el('span',t('Default · Codex','默认 · Codex'),'plan-small'):useDefault,start);
    form.append(row,thread,edit,actions);
    body.append(form);
    form.onsubmit=e=>{
      e.preventDefault();
      if (!valid(ticket)) return;
      const instruction=input.value.trim();
      const projectId=project.querySelector('select').value;
      const grant=available.find(g=>g.threadId===threads.value && g.project===projectId);
      const requestId=crypto.randomUUID();
      const mac=window.ghostlyBridgeIntent('Codex '+instruction);
      const {decision}=window.GhostlyRouter.decide({requestId,message:instruction,mac,plannerCard:true});
      if (!instruction || !grant || !mac || mac.release || mac.blocked || mac.projectName || decision.route!=='codex_thread' || !decision.requiresConfirmation) {
        error.textContent=t('Specify an allowed task. Push and deployment require manual review on Mac.',
          '请明确允许的任务。推送和部署需在 Mac 上手动确认。');
        return;
      }
      error.textContent='';
      const access=mac.edit && mac.tests?t('Edit and test','修改并测试'):mac.edit?t('Edit files','修改文件'):
        mac.tests?t('Run tests','运行测试'):t('Read only','只读');
      const preview=el('div',null,'plan-summary');
      preview.append(el('strong','Codex · '+access),el('p',grant.name+'\n'+grant.threadId,'plan-small'),el('p',instruction));
      const hint=el('p',t('Sends only this title and instruction to Codex. Relevant project files may be shared with OpenAI.',
        '仅将当前卡片标题和指令发送给 Codex。相关项目文件可能发送至 OpenAI。'),'plan-small');
      const bar=el('div',null,'plan-bar');
      const editor=Array.from(body.children);
      const back=button(t('Edit','修改'),()=>{
        if (!valid(ticket)) return;
        body.replaceChildren(...editor);
        input.focus();
      });
      const send=button(t('Confirm and send','确认发送'),()=>{
        if (!valid(ticket)) return;
        if (title(target)!==cardTitle) {
          send.disabled=true;
          error.textContent=t('The card changed. Reopen it to review the new title.','卡片已更改，请重新打开核对标题。');
          return;
        }
        load('planstart',{requestId,link:state.link,expectedRunId:state.run?.runId||null,executor:'codex',project:grant.project,threadId:grant.threadId,
          title:cardTitle,instruction,makeDefault:remember.checked},decision);
      },'plan-submit');
      bar.append(back,send);
      body.replaceChildren(intro,preview,hint,bar);
      back.focus();
    };
  }
  panel.addEventListener('close',()=>{if(!panel.open) refreshBoard();});
  window.addEventListener('pagehide',reset);
  window.addEventListener('pageshow',e=>{if(e.persisted)sync();});
  window.addEventListener('daily-space-auth-updated',reset);
  window.addEventListener('daily-space-locale-changed',reset);
  window.addEventListener('daily-space-user-sync-updated',()=>{if(!same(view,scope()))reset();});
  window.addEventListener('storage',e=>{if(!e.key||e.key==='daily-space-auth-v1')reset();});
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && same(view,scope())) {
      if (panel.open && dialogTimer) load();
      else refreshBoard();
    }
  });
  return {sync,open};
};
