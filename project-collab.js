// Shared surface for the personal planner only. Team membership, private notes
// and the paired Codex transport have their own authorization mechanisms.
window.mountProjectCollaboration=function({scope,t,add,openAgent,complete}) {
  const access=window.GhostlyProjects;
  const root=document.getElementById('collaboration');
  const trigger=document.getElementById('project-access');
  const subtitle=document.getElementById('project-intro');
  const params=new URLSearchParams(location.search);
  const classic=params.get('view')==='board'||params.get('focus')==='card';
  const phone=matchMedia('(max-width:819px)');
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null) node.textContent=text;
    if(cls) node.className=cls;
    return node;
  };
  function button(label,fn,cls='') {
    const control=el('button',label,cls);
    control.type='button';control.onclick=fn;
    return control;
  }
  const dialog=el('dialog',null,'project-sheet');
  dialog.id='project-sheet';dialog.dataset.i18nIgnore='';
  dialog.setAttribute('aria-labelledby','project-sheet-heading');
  document.body.append(dialog);
  const inverse=el('a',null,'project-view-link');
  inverse.href=classic?'planner.html':'planner.html?view=board';
  document.querySelector('.project-command-bar').append(inverse);
  const initialLane=new Map([['review',0],['queue',1],['archive',2]]).get(params.get('lane'))??0;
  const err=()=>t('Could not verify the change. Check sync and reopen this space.','未能核实这次更改，请检查同步后重新打开空间。');
  const date=at=>new Date(at).toLocaleString(window.DailySpaceI18n.localeTag(),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  let data, ctx, key, session=0, reading=0, lane=0, remote=null, runs=new Map(), delayedOpen=params.has('connect');
  let currentSheet, pending=false, refreshTimer;
  const valid=()=>data?.enabled && scope()?.owner===ctx?.owner && (!ctx || access.same(ctx) &&
    scope()?.board===ctx.board && scope()?.generation===ctx.generation);
  const close=()=>{session++; currentSheet=null; dialog.close();dialog.replaceChildren();};
  dialog.addEventListener('close',()=>{if(!dialog.open) {session++;currentSheet=null;dialog.replaceChildren();}});
  window.addEventListener('pagehide',close);
  window.addEventListener('daily-space-auth-updated',close);
  function sheet(kind,heading,kicker) {
    const ticket=++session;
    currentSheet=kind;
    const top=el('header'), main=el('div',null,'project-content'), footer=el('footer');
    const title=el('h2',heading);title.id='project-sheet-heading';
    const back=button(phone.matches && kind!=='access'?t('← Back to projects','← 返回项目'):'×',close,'project-close');
    back.setAttribute('aria-label',t('Close','关闭'));
    top.append(el('small',kicker),back);
    main.append(title);
    const message=el('p',null,'project-notice');message.setAttribute('role','status');
    dialog.dataset.sheet=kind;
    dialog.replaceChildren(top,main,message,footer);
    dialog.inert=false;
    if(!dialog.open) dialog.showModal();
    back.focus({preventScroll:true});
    return {main,footer,message,live:()=>dialog.open && ticket===session && valid()};
  }
  const remoteCard=id=>remote?.cards.find(c=>c.id===id);
  function stateOf(row) {
    const c=remoteCard(row.id);
    const run=runs.get(row.id);
    if(row.completed && !run) return c?.status==='accepted'?'accepted':'completed';
    if(c && c.status!=='queued') return c.status;
    if (run && ['review','accepted'].includes(run.state)) return run.state;
    if (run && ['queued','running','cancelling','unknown'].includes(run.state)) return 'running';
    if (row.completed) return 'completed';
    if (!c?.mcpClaimable && data.columns.some(col=>col.id===row.columnId && col.status==='progress')) return 'manual';
    return 'queued';
  }
  const label=state=>({
    review:t('Ready for your review','待你验收'),running:t('Running','执行中'),manual:t('In progress','进行中'),
    queued:t('Awaiting claim','待认领'),accepted:t('Accepted','已验收'),
    completed:ctx && !remote?t('Completed','已完成'):t('Completed manually','手动完成')
  })[state];
  const archived=state=>state==='completed' || state==='accepted';
  async function refresh(force=false) {
    clearTimeout(refreshTimer);
    if (!ctx || !valid() || pending || document.hidden) return;
    const tick=++reading;
    try {
      const result=await access.request(ctx);
      if (tick!==reading || !valid()) return;
      if (currentSheet==='access' && remote && remote.generation!==result.generation) close();
      const before=JSON.stringify(remote);
      remote={...result,cards:access.select(ctx,result)};
      if(force || JSON.stringify(remote)!==before) draw();
      if (delayedOpen) {delayedOpen=false; openAccess();}
    } catch {
      if(tick===reading && valid() && force) {
        remote=null;draw();
        if(delayedOpen) {delayedOpen=false;openAccess();}
      }
    } finally {
      if (tick===reading && valid()) refreshTimer=setTimeout(refresh,15000);
    }
  }
  async function mutate(resource,body,ui,method='POST') {
    if (!ctx || !valid() || pending || (ui && !ui.live())) return;
    pending=true; const tick=++reading;
    try {
      // A new card can be offered for collaboration before its ordinary cloud save.
      // Finish that save first, then recheck the exact card and workspace.
      if (resource==='card' && body.version==null && ['publish','spec'].includes(body.action)) {
        await window.DailySpaceDayPlanSync.prepare(ctx.owner);
        if (tick!==reading || !valid() || (ui && !ui.live())) return;
        if (!available({id:body.cardId,title:body.title})) throw Error('CHANGED');
      }
      const result=await access.request(ctx,resource,body,method);
      if(tick!==reading || !valid()) return;
      const {token,...next}=result;
      remote={...next,cards:access.select(ctx,next)};
      draw();
      if(!ui || ui.live()) return {token,ok:true};
    } catch {
      if (ui?.live()) ui.message.textContent=err();
      if (!ui && tick===reading) root.querySelector('[role=status]').textContent=err();
    } finally {
      pending=false;
      clearTimeout(refreshTimer);
      refreshTimer=setTimeout(refresh,1500);
    }
  }
  function change(row,action,extra,ui,version=null) {
    return mutate('card',{action,cardId:row.id,title:row.title,version,...extra},ui);
  }
  function openAccess(token) {
    const ui=sheet('access',t('Connect MCP','接入 MCP'),t('Personal project','个人项目'));
    const {main,footer,message}=ui;
    if(!ctx || !remote) {
      main.append(el('p',ctx?t('Sync this project before creating a key.','请先同步本项目，再创建密钥。'):
        t('Sign in and open your cloud workspace to share a project.','请登录并打开云端工作区，再连接项目。')));
      const link=el('a',t('Account & connections','账户与连接'));link.href='tools.html#connections';main.append(link);
      return;
    }
    const endpoint=new URL('/mcp/p/'+encodeURIComponent(ctx.board),location.origin).href;
    const generation=remote.generation;
    const url=el('code',endpoint);
    const section=el('div',null,'project-url');
    url.tabIndex=0; url.title=endpoint;
    async function copy(value) {
      if(!ui.live()) return;
      try { await navigator.clipboard.writeText(value); if(ui.live())message.textContent=t('Copied','已复制'); }
      catch {
        if(!ui.live()) return;
        const field=el('textarea');
        field.value=value;field.readOnly=true;field.spellcheck=false;
        field.setAttribute('aria-label',t('Copy manually','手动复制'));
        message.replaceChildren(t('Copy the selected text manually. Keep it private.','请手动复制选中文字，注意保密。'),field);
        field.select();
      }
    }
    section.append(url,button(t('Copy','复制'),()=>copy(endpoint)));
    const endpointTitle=el('div',null,'project-url');
    endpointTitle.append(el('h3',t('Project endpoint','项目专属地址')));
    if(remote.suffix) endpointTitle.append(button(t('Revoke key','吊销密钥'),()=>issue(true),'project-danger'));
    main.append(endpointTitle,section);
    const picker=el('div',null,'project-client');
    const choices=el('select'); picker.append(choices);
    choices.setAttribute('aria-label',t('Client','客户端'));
    for(const name of ['Claude Code / Cursor','Antigravity','Codex']) choices.append(new Option(name,name));
    const pre=el('pre'); pre.tabIndex=0;
    pre.setAttribute('aria-label',t('Configuration. Scroll horizontally to read long lines.','接入配置，左右滚动可查看完整内容。'));
    const bearer=token||'YOUR_PROJECT_KEY';
    function configuration() {
      const headers={Authorization:'Bearer '+bearer};
      const entry=choices.value==='Antigravity'?{serverUrl:endpoint,headers}:{type:'http',url:endpoint,headers};
      return choices.value==='Codex'?'[mcp_servers.ghostly_project]\nurl = '+JSON.stringify(endpoint)+'\nhttp_headers = { Authorization = '+JSON.stringify(headers.Authorization)+' }':
        JSON.stringify({mcpServers:{ghostly_project:entry}},null,2);
    }
    const copyConfig=button('',()=>copy(configuration()),'project-primary');
    const render=()=>{
      copyConfig.textContent=choices.value==='Codex'?t('Copy TOML','复制 TOML'):t('Copy JSON','复制配置 JSON');
      pre.textContent=configuration().replace(bearer,remote?.suffix?'••••••'+remote.suffix:'YOUR_PROJECT_KEY');
      pre.scrollLeft=0;
    };
    choices.onchange=render;render();
    main.append(picker,pre);
    const hint=el('p',token?t('Copy now. The full credential is available only until you close this panel.','请立即复制。完整密钥只在本次打开期间可用。'):
      remote.suffix?t('Only the suffix is visible. Reset to issue a new credential.','仅显示尾号。如需新凭证，请重置密钥。'):
        t('Create a key to copy a working configuration.','创建密钥后即可复制完整配置。'));
    main.append(hint);
    for(const [left,right] of [
      [t('Read and claim shared cards','读取与认领已开放卡片'),t('This space only','仅限此空间')],
      [t('Report progress and deliver','更新进度与提交回执'),t('Cannot accept','不可直接完成')],
      [t('Recent clients','近期客户端'),remote.clients.map(c=>c.name).join(' · ')||t('None yet','暂无')]
    ]) {
      const line=el('div',null,'project-boundary');
      line.append(el('span',left),el('strong',right));main.append(line);
    }
    async function issue(revoke) {
      if (remote.suffix && !window.confirm(t('Invalidate this key and release active claims?','使原密钥失效并释放正在执行的认领？'))) return;
      const result=await mutate('key',{generation},ui,revoke?'DELETE':'POST');
      if(result && ui.live()) openAccess(result.token);
    }
    footer.append(button(remote.suffix?t('Reset key','重置密钥'):t('Create key','创建密钥'),()=>issue(false),token?'':'project-primary'));
    if(token) footer.append(copyConfig);
    else if(remote.suffix) {
      const copyTemplate=button(t('Copy template','复制配置模板'),()=>copy(configuration()));
      footer.append(copyTemplate);
    }
  }
  trigger.onclick=()=>openAccess();
  function edit(row) {
    const link=el('a',t('Edit card details','编辑卡片详情'));
    link.href='planner.html?focus=card&id='+encodeURIComponent(row.id)+'&board='+encodeURIComponent(data.board);
    return link;
  }
  function openCard(row) {
    const c=remoteCard(row.id), state=stateOf(row), run=runs.get(row.id);
    const bridge=run && !c?.mcpClaimable;
    const source=bridge?'Codex · Bridge':c?.mcpClaimable?
      (c.agentName?c.agentName+' · MCP':t('MCP queue','MCP 队列')):t('Human only','仅人类');
    const ui=sheet('card',row.title||t('Untitled card','无标题卡片'),label(state)+' · '+source+' #'+row.id.slice(-6));
    const {main,footer}=ui;
    if(!c?.mcpClaimable && !bridge) main.append(edit(row));
    if(ctx && remote && !bridge && available(row)) {
      main.append(el('h3',t('Task specification','任务规格')));
      const spec=el('textarea');spec.maxLength=4000;spec.rows=4;
      spec.placeholder=t('Only this text and the card title are shared when queued.','开放认领后，仅分享标题、任务规格与协作回执。');
      spec.value=c?.spec||'';spec.setAttribute('aria-label',t('Task specification','任务规格'));
      spec.readOnly=state==='review' || archived(state);
      if (spec.readOnly) main.append(el('p',spec.value || t('No specification','暂无规格')));
      else main.append(spec);
      if (!spec.readOnly) {
        const save=button(t('Save specification','保存规格'),async()=>{
          if(await change(row,'spec',{spec:spec.value},ui,c?.version) && ui.live()) openCard(row);
        });
        save.hidden=true;spec.oninput=()=>{save.hidden=spec.value===(c?.spec||'');};main.append(save);
      }
    } else if(row.note && !bridge) main.append(el('p',row.note));
    const receipt=bridge?run.reply && {summary:run.reply,files:run.files,tests:run.tests}:c?.delivery;
    if (receipt) {
      const historical=state==='completed' || (!bridge && ['queued','running'].includes(state));
      main.append(el('h3',historical?t('Previous delivery · not accepted','历史回执 · 未验收'):t('Delivery','交付回执')),el('p',receipt.summary));
      for(const [name,items] of [[t('Files','变动文件'),receipt.files],[t('Tests','测试结果'),receipt.tests]]) {
        if(items?.length) {
          main.append(el('h4',name));
          for(const item of items) main.append(el('p',typeof item==='string'?item:JSON.stringify(item)));
        }
      }
    }
    if(state==='running' && c?.progress) main.append(el('p',c.progress));
    if(c?.feedback) main.append(el('p',t('Feedback · ','反馈 · ')+c.feedback));
    if(c?.timeline?.length) {
      main.append(el('h3',t('Activity','MCP 协作轨迹')));
      const events={claim:t('Claimed','认领卡片'),delivery:t('Submitted for review','提交交付，待复查'),
        progress:t('Updated progress','更新进度'),publish:t('Opened for claims','开放认领'),private:t('Made private','仅人类'),
        accept:t('Accepted','已验收'),return:t('Returned','退回重做'),release:t('Claim released','释放认领'),released:t('Claim released','释放认领'),spec:t('Updated specification','更新规格')};
      for(const e of c.timeline) main.append(el('p',[date(e.at),['claim','delivery','progress'].includes(e.type)?e.agentName:'',events[e.type]].filter(Boolean).join(' · '),'project-event'));
    }
    if(bridge) {
      footer.append(button(t('View in Bridge','在 Bridge 中查看'),()=>{close();openAgent(row.id);},'project-primary'));
    } else if(state==='running' && c?.mcpClaimable) {
      footer.append(button(t('Release claim','释放认领'),async()=>{
        if(!window.confirm(t('Return this card to the queue? The current agent can no longer submit.','将这张卡片放回待认领？当前 Agent 将无法再提交。'))) return;
        if(await change(row,'release',{},ui,c.version) && ui.live()) { close();lane=1;draw(); }
      }));
    } else if(state==='review') {
      const feedback=el('input');feedback.maxLength=500;
      feedback.placeholder=t('Feedback for another pass…','需要微调？输入一句反馈退回给 Agent…');
      feedback.setAttribute('aria-label',t('Feedback','反馈'));
      async function review(action) {
        if(action==='return' && !feedback.value.trim()) {
          ui.message.textContent=t('Add feedback first.','请先填写反馈。');feedback.focus();return;
        }
        if (await change(row,action,{feedback:feedback.value},ui,c.version) && ui.live()) {
          close();lane=action==='accept'?2:1;draw();
        }
      }
      footer.append(feedback,button(t('Return','退回重做'),()=>review('return')),
        button(t('Accept & complete','验收并完成'),()=>review('accept'),'project-primary'));
    } else if (!c?.mcpClaimable && !row.completed && state!=='accepted') {
      footer.append(button(t('Mark complete','标记完成'),()=>{close();complete(row.id);},'project-primary'));
    }
  }
  function available(row) {
    if (!ctx || !valid() || !row.title) return false;
    try {
      const data=JSON.parse(localStorage.getItem('planner-app-v1'));
      return window.DailySpaceAgentSources.plannerCardTitle(data,ctx.board,row.id)===row.title;
    } catch {return false;}
  }
  function updateElapsed(span) {
    const mins=Math.max(0,Math.floor((Date.now()-Number(span.dataset.started))/60000));
    span.textContent=' · '+(mins?t(mins+' min','已运行 '+mins+' 分'):t('Just started','刚刚开始'));
  }
  function updateClocks() {
    if (!document.hidden && data?.enabled) root.querySelectorAll('[data-started]').forEach(updateElapsed);
  }
  window.setInterval(updateClocks,30000);
  document.addEventListener('visibilitychange',updateClocks);
  function tile(row) {
    const c=remoteCard(row.id), run=runs.get(row.id), state=stateOf(row);
    const article=el('article',null,'project-tile');
    article.dataset.card=row.id;article.dataset.status=state;
    const top=el('div',null,'project-tile-head');
    const title=button(row.title||t('Untitled card','无标题卡片'),()=>openCard(row),'project-title');
    const action=el('div',null,'project-tile-actions');
    if(state==='queued') {
      const shared=c?.mcpClaimable;
      const tag=shared?t('MCP queue','MCP 队列'):t('Human only','仅人类');
      if(remote && available(row) && !run) {
        const toggle=button(tag,async()=>{
          if(await change(row,shared?'private':'publish',{},null,c?.version)) draw();
        });
        toggle.title=shared?t('Make human only','设为仅人类'):t('Allow MCP claims','设为 MCP 可认领');
        toggle.setAttribute('aria-label',toggle.title);
        top.append(toggle);
      } else top.append(el('small',tag));
      if(!shared && available(row)) action.append(button(t('Assign to Codex ›','指派给 Codex ›'),()=>openAgent(row.id)));
      else if(shared) action.append(el('small',t('Awaiting claim','等待认领')));
    } else {
      const actor=state==='completed'?'':run?'Codex':c?.mcpClaimable?c.agentName:'';
      const at=state==='review'?c?.delivery?.at||run?.finished:c?.claimedAt||run?.started;
      const status=el('small',[label(state),actor,state==='running' || archived(state) || !at?'':date(at)].filter(Boolean).join(' · '));
      if (state==='running' && at) {
        const elapsed=el('span');
        elapsed.dataset.started=String(at);
        status.append(elapsed); updateElapsed(elapsed);
      }
      top.append(status);
      if(state==='review' || state==='running') {
        action.append(button(state==='review'?t('Review ›','验收 ›'):t('View progress ›','查看进度 ›'),()=>openCard(row),
          state==='review'?'project-primary':''));
      }
      if(state==='accepted') {
        const d=run?.state==='accepted'?run:c?.delivery;
        if(d) {
          const files=d.files?.length||0,tests=d.tests?.length||0;
          action.append(el('small',t('Files '+files+' · Tests '+tests,files+' 项产出 · '+tests+' 项测试')));
        }
      }
    }
    article.append(top,title);
    const detail=state==='review'?c?.delivery?.summary||run?.reply:state==='running'?c?.progress:c?.feedback;
    if(detail && !archived(state)) article.append(el('p',detail));
    if(action.childElementCount) article.append(action);
    article.addEventListener('click',event=>{if(!event.target.closest('button,a'))openCard(row);});
    return article;
  }
  const entry=el('form',null,'project-entry');
  const input=el('input');input.maxLength=200;input.required=true;
  const save=button('↑',null);save.type='submit';entry.append(input,save);
  entry.onsubmit=e=>{e.preventDefault();if(input.value.trim() && valid()){add(input.value);input.value='';input.focus();}};
  function draw() {
    if(!data?.enabled) return;
    const clients=remote?.clients.map(x=>x.name).join(' · ');
    trigger.textContent=phone.matches?(remote?.suffix?'● MCP ›':'○ MCP ›'):
      remote?.suffix?(clients?t('● MCP connected · ','● MCP 已接入 · ')+clients+' ›':t('MCP key ready ›','MCP 密钥已生成 ›')):t('○ Connect MCP ›','○ 接入 MCP ›');
    trigger.setAttribute('aria-label',t('Connect MCP','接入 MCP'));
    const active=document.activeElement;
    const restore=active===input;
    const lists=[[],[],[]];
    for(const row of data.entries) {
      const state=stateOf(row);
      lists[archived(state)?2:state==='queued'?1:0].push(row);
    }
    const tabs=el('nav',null,'project-tabs'),grid=el('div',null,'project-lanes');
    const names=[t('In progress','协作中'),t('Queue','待认领'),t('Accepted','已验收')];
    const subtitles=[t('Agent collaboration','Agent 协作中'),t('Available via MCP','MCP 可拉取'),t('Archive','归档')];
    for(const i of [0,1,2]) {
      const tab=button(names[i]+' '+lists[i].length,()=>{lane=i;draw();tabs.focus();root.querySelector('[aria-pressed=true]')?.focus();});
      tab.dataset.lane=String(i);tab.setAttribute('aria-pressed',String(i===lane));tabs.append(tab);
    }
    for(const i of [1,0,2]) {
      const column=el('section',null,'project-lane');
      column.dataset.lane=String(i);column.classList.toggle('selected',i===lane);
      const heading=el('header');
      heading.append(el('h2',i===0?t('Execution & review','执行与待复查'):names[i]),el('small',subtitles[i]));
      column.append(heading);
      const rows=lists[i];
      if(i===0)rows.sort((a,b)=>Number(stateOf(b)==='review')-Number(stateOf(a)==='review'));
      for(const row of rows) column.append(tile(row));
      if(i===1) {
        input.placeholder=t('+ Write a task card…','+ 写一张新任务卡…');
        input.setAttribute('aria-label',input.placeholder);save.setAttribute('aria-label',t('Add card','新建卡片'));
        column.append(entry);
      } else if(!rows.length) column.append(el('p',i===0?t('Nothing in progress','暂无协作中的任务'):t('No accepted cards yet','暂无已验收卡片'),'project-empty'));
      grid.append(column);
    }
    const note=el('small');note.setAttribute('role','status');
    root.replaceChildren(tabs,grid,note);
    if(restore) input.focus({preventScroll:true});
  }
  function sync(next) {
    data={...next,enabled:next.enabled&&!classic};
    const live=data.enabled?scope():null;
    const nextKey=JSON.stringify([data.enabled,next.board,live?.owner,live?.generation]);
    if(key!==nextKey) {
      lane=initialLane;
      key=nextKey;ctx=live;reading++;remote=null;runs.clear();input.value='';close();
      root.replaceChildren();clearTimeout(refreshTimer);
    }
    inverse.hidden=!next.enabled;
    inverse.textContent=classic?t('Collaboration','协作视图'):t('Classic board','经典看板');
    root.hidden=trigger.hidden=subtitle.hidden=!data.enabled;
    document.body.classList.toggle('project-mode',data.enabled);
    if(!data.enabled) return;
    const addLabel=document.querySelector('#toggle-new-planner span');
    addLabel.dataset.i18nIgnore='';
    addLabel.textContent=t('+ New space','+ 新建空间');
    subtitle.textContent=t('You define the work. Agents claim and deliver it via MCP.','人定义需求，外部 Agent 通过 MCP 领卡交付');
    draw();
    if (ctx && !remote) refresh(true);
    else if (!ctx && delayedOpen && window.DailySpaceWorkbenchPreferences?.ready()) {
      delayedOpen=false;openAccess();
    }
  }
  window.addEventListener('ghostly-bridge-cards',e=>{
    if (!ctx || !valid() || e.detail.board!==ctx.board || e.detail.owner!==ctx.owner) return;
    const exclusive=['running','queued','cancelling','unknown','review','accepted'];
    const updated=new Map(e.detail.cards.filter(c=>exclusive.includes(c.state)).map(c=>[c.card,c]));
    if(JSON.stringify([...runs])!==JSON.stringify([...updated])) {runs=updated;draw();}
  });
  phone.addEventListener('change',draw);
  window.addEventListener('pageshow',()=>refresh());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  return {sync};
};
