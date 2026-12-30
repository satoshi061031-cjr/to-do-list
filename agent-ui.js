(function () {
  const api = window.DailySpaceAgentData;
  const AGENT_REQUEST_TIMEOUT_MS = 22_000;
  const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
  const owner = () => window.DailySpaceView.owner();
  if (!api || typeof api.getSnapshot !== "function" || typeof api.applyActions !== "function") return;

  function currentPage() {
    const name = window.location.pathname.split("/").pop() || "index.html";
    const page = name.replace(/\.html$/i, "") || "welcome";
    return page === "todo-m" ? "todo" : page;
  }

  function shiftIso(iso, days) {
    const [y, mo, da] = String(iso || "").split("-").map(Number);
    if (!y || !mo || !da) return iso;
    const dt = new Date(y, mo - 1, da);
    dt.setDate(dt.getDate() + days);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    const dd = String(dt.getDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
  }

  const router = window.GhostlyRouter;
  const {complexTask} = router;

  function deleteTitles(raw) {
    const match = raw.match(/^(?:(?:请|帮我|请帮我)\s*(?:删除|去掉)|(?:删除|去掉)|(?:please\s+)?(?:delete|remove)\s+)\s*(.+)$/i);
    if (!match) return [];
    const literal = match[1].trim();
    // In “删除任务 买牛奶”, both “买牛奶” and “任务 买牛奶” are possible titles.
    const short = literal.replace(/^(?:任务|待办|(?:task|todo|to-do)\b)\s*[:：]?\s*/i, '');
    return short && short !== literal ? [literal, short] : [literal];
  }

  /** Lightweight offline capture so Todo never depends on an LLM key. */
  function localTodoActions(message, today) {
    const raw = String(message || "").trim();
    if (!raw) return { actions: [], reply: "" };

    let m = raw.match(/^(?:(?:complete|done|finish)\s+|(?:完成|搞定|做完)\s*)(.+)/i);
    if (m) {
      return {
        actions: [{ type: "todo_complete", matchText: m[1].trim() }],
        reply: t("Marked complete (offline).", "已在本机标记完成。"),
      };
    }

    m = raw.match(/^(?:(?:uncomplete|reopen)\s+|(?:恢复|取消完成)\s*)(.+)/i);
    if (m) {
      return {
        actions: [{ type: "todo_uncomplete", matchText: m[1].trim() }],
        reply: t("Reopened (offline).", "已在本机恢复为待办。"),
      };
    }

    if (deleteTitles(raw).length) {
      return {
        actions: [{ type: "todo_delete" }],
        reply: t("Deleted (offline).", "已在本机删除。"),
      };
    }

    const add = raw.match(/^(?:(?:add|create|new|todo)\s+|(?:请|帮我)?(?:添加|创建|新增|加个|加一下|加)\s*)(.+)/i);
    if (!add || complexTask.test(raw) || /^(?:请|帮我)?(?:添加|新增|加)(?:一笔|支出|记账|消费|\s*\d+(?:\.\d+)?\s*(?:元|人民币|cny|rmb|myr|rm|usd))/i.test(raw)) return { actions: [], reply: t('Not saved. Try “Add buy milk today” or “Log expense 12 CNY”.', '本地未识别，未保存。试试「添加 今天买牛奶」或「记账 12 元」。') };
    let text = add[1].trim();
    let dueDate = null;
    if (/\b(today|tonight)\b/i.test(text) || /今天|今晚/.test(text)) {
      dueDate = today;
      text = text
        .replace(/\b(today|tonight)\b/gi, "")
        .replace(/今天|今晚/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
    } else if (/\b(tomorrow)\b/i.test(text) || /明天/.test(text)) {
      dueDate = shiftIso(today, 1);
      text = text
        .replace(/\b(tomorrow)\b/gi, "")
        .replace(/明天/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
    }

    if (!text) {
      return { actions: [], reply: "Say what to add — e.g. “buy milk today”." };
    }

    return {
      actions: [{ type: "todo_add", text, dueDate, dueTime: null, categoryName: null }],
      reply: dueDate ? t(`Added for ${dueDate} (offline).`, `已在本机添加到 ${dueDate}。`) : t("Added (offline).", "已在本机添加。"),
    };
  }

  const pageMode = document.body.classList.contains("todo-agent-page");
  const mobileTodo = document.body.classList.contains("todo-mobile");
  const host = document.getElementById("todo-agent-host");
  const onMail = currentPage() === "mail";
  const agentTitle = mobileTodo ? "ghostly" : pageMode ? "Ask to add a task" : onMail ? "Ask about your inbox" : "ghostly Agent";
  const agentPlaceholder = pageMode
    ? "e.g. Add buy milk today…"
    : onMail
      ? "e.g. Turn the digest into today’s tasks…"
      : "Add a task for today…";
  const agentHint = pageMode
    ? "Tell the agent what to add, complete, or reschedule. Your list updates below."
    : onMail
      ? "Use the digest or ask the agent to turn important mail into Today."
      : "Primary capture for Todo — also reaches Planner, Calendar, and Tally.";

  const deviceAI = window.DayflyWorkspace?.deviceAgent;
  let groq = false;
  const panel = document.createElement("div");
  panel.className = "todo-agent";
  panel.innerHTML = `
    <button type="button" class="todo-agent-fab" aria-expanded="false" aria-controls="todo-agent-overlay" aria-label="Open ghostly Agent">
      <span class="todo-agent-fab-ghost" aria-hidden="true">${window.DayflyGhost?.outline || ""}</span>
    </button>
    <div data-dialog-root class="todo-agent-overlay" id="todo-agent-overlay" hidden>
      <button type="button" class="todo-agent-backdrop" aria-label="Close agent"></button>
      <section class="todo-agent-panel" id="todo-agent-panel" role="dialog" aria-modal="true" aria-labelledby="todo-agent-title">
        <header class="todo-agent-header">
          <div>
            ${window.DayflyGhost?.assistant || ""}
            <p class="todo-agent-kicker">ghostly</p>
            <h2 class="todo-agent-title" id="todo-agent-title">${agentTitle}</h2>
          </div>
          <button type="button" class="btn btn-ghost" id="agent-clear-chat" hidden>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 6.5h16M9 6.5V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M6 6.5l.9 12.6A2 2 0 0 0 8.9 21h6.2a2 2 0 0 0 2-1.9L18 6.5M10 10.5v6M14 10.5v6"/>
            </svg>
          </button>
          <button type="button" data-dialog-close class="todo-agent-close" aria-label="Close agent">×</button>
        </header>
        <div class="todo-agent-messages" id="todo-agent-messages" aria-live="polite"></div>
        <form class="todo-agent-form" autocomplete="off">
          <input
            class="todo-agent-input"
            type="text"
            maxlength="2000"
            placeholder="${agentPlaceholder}"
            aria-label="Message for ghostly Agent"
          />
          <button class="btn btn-primary todo-agent-send" type="submit">Send</button>
        </form>
        <div class="agent-connection">
          <p class="todo-agent-hint">${agentHint}</p>
          ${deviceAI ? '<button type="button" class="agent-service-link" data-i18n-ignore></button>' : ''}
        </div>
      </section>
    </div>
  `;

  document.body.appendChild(panel);

  const generatedFab = panel.querySelector(".todo-agent-fab");
  const capsule = mobileTodo && document.querySelector(".home-chat-open");
  const fab = capsule || document.querySelector(".page-action-cluster #m-agent-toggle, .page-action-cluster #daily-loop-focus") || generatedFab;
  if (fab !== generatedFab) {
    if (!capsule) fab.replaceChildren(...generatedFab.childNodes);
    generatedFab.remove();
  }
  fab.classList.remove("btn", "btn-primary", "daily-loop-focus", "m-agent-toggle");
  if (!capsule) fab.classList.add("todo-agent-fab", "workspace-icon-button", "workspace-agent-button");
  fab.setAttribute("data-workspace-agent", "");
  fab.setAttribute("aria-controls", "todo-agent-overlay");
  const overlay = panel.querySelector(".todo-agent-overlay");
  window.DailySpaceDialogHistory.fitViewport(overlay);
  const sheet = panel.querySelector(".todo-agent-panel");
  const backdrop = panel.querySelector(".todo-agent-backdrop");
  const closeBtn = panel.querySelector(".todo-agent-close");
  const form = panel.querySelector(".todo-agent-form");
  const input = panel.querySelector(".todo-agent-input");
  const messagesEl = panel.querySelector(".todo-agent-messages");
  const sendBtn = panel.querySelector(".todo-agent-send");
  const hintEl = panel.querySelector(".todo-agent-hint");

  if (
    !(fab instanceof HTMLButtonElement) ||
    !(overlay instanceof HTMLElement) ||
    !(sheet instanceof HTMLElement) ||
    !(backdrop instanceof HTMLButtonElement) ||
    !(closeBtn instanceof HTMLButtonElement) ||
    !(form instanceof HTMLFormElement) ||
    !(input instanceof HTMLInputElement) ||
    !(messagesEl instanceof HTMLElement) ||
    !(sendBtn instanceof HTMLButtonElement)
  ) {
    return;
  }

  window.DailySpaceDialogHistory.attachGesture?.(overlay, sheet);

  let busy = false, savingProposal=null;
  let configured = null;
  const serviceLink = panel.querySelector('.agent-service-link');
  serviceLink?.addEventListener('click', () => {
    if (!usable() || overlay.hidden) return;
    const enabled = deviceAI.toggle(t(
      'Use Groq on this page? Each message sent for AI interpretation and the local date go through ghostly to Groq. No saved records, selected notes, login or chat history are attached. Changes stay on this device. Turn off here or leave the page to stop.',
      '在本页开启 Groq？需要 AI 理解时，ghostly 会将当前输入和当地日期发送给 Groq。不附带账本、已选笔记、登录信息或对话历史。修改保存在本机，可随时关闭，离开此页后自动关闭。'));
    if (!enabled && activeRequest) {
      const pending = activeRequest;
      generation++; activeRequest = null; busy = false;
      pending.controller.abort();
      if (pending.bubble) pending.bubble.textContent = t('Stopped. No changes made.', '已停止，未执行修改。');
      restoreInput(pending.message);
    }
    connection = 'unknown';
    refreshStatus({force:true});
  });
  let identity = owner(), generation = 0, activeRequest = null;
  let statusVersion = 0, statusController = null, connection = 'unknown';
  const isCurrent = request => request === activeRequest && request.owner === owner() && request.generation === generation;
  const chatKey = 'dayfly-agent-tab-chat-v1';
  const clearChat = document.getElementById('agent-clear-chat');
  const byteLength = value => new TextEncoder().encode(JSON.stringify(value)).length;
  let conversation = [];
  const retiredTools = new WeakSet();
  function currentTools() {
    const tools=window.GhostlyReadTools;
    if (window.DayflyWorkspace?.local || !(tools instanceof Map) || !usable() ||
        identity!==owner() || identity==='guest' || !identity) return;
    return new Map([...tools].filter(([,grant])=>grant?.owner===identity && !retiredTools.has(grant)));
  }
  const usable = () => !window.DayflyWorkspace?.departing && window.DailySpaceWorkbenchPreferences?.ready() !== false;
  const home = window.mountHomeAgent?.({
    t,owner,usable,open:()=>setOpen(true),panelInput:input,
    messages:messagesEl,append:appendMessage,clear:clearChat,remember:storeTurn,
  });
  const mac = home && window.mountHomeBridge?.({t,owner,usable,input,messages:messagesEl,append:appendMessage,changed:chatIndicator,local:home.local});
  function chatIndicator() {
    fab.classList.toggle('has-conversation', Boolean(conversation.length || mac?.hasTurns()));
    clearChat.hidden = !conversation.length && !mac?.hasTurns();
    clearChat.title = t('Clear conversation','清空对话');
    clearChat.setAttribute('aria-label',clearChat.title);
  }
  function appendSources(bubble,sources) {
      if (sources.length) {
        const list = document.createElement('ul'); list.className = 'agent-source-links';
        list.setAttribute('aria-label', t('Sources', '参考记录'));
        for (const source of sources) {
          const item = document.createElement('li'), link = document.createElement('a');
          link.href = source.href; link.textContent = source.label;
          item.append(link); list.append(item);
        }
        bubble.append(list);
      }
  }
  function persistConversation() {
    try {
      sessionStorage.removeItem(chatKey);
      sessionStorage.setItem(chatKey,JSON.stringify({owner:identity,conversation}));
    } catch (_) { /* In-memory conversation only. */ }
  }
  // A local answer, tool call or Mac turn need not be saved in the chat.
  // Still close the older thread for follow-ups, including after reload.
  function stopSharingHistory() {
    const last=conversation.at(-1);
    if (last?.localOnly===false) {
      last.localOnly=true;
      persistConversation();
    }
  }
  function storeTurn(question, answer, sources = []) {
    const d=activeRequest?.decision;
    const localOnly=!!deviceAI || d?.route!=='cloud_llm' || d.allowedSources.some(key=>['planner','notes'].includes(key));
    conversation.push({localOnly, question:question.slice(0,2000), answer:answer.slice(0,4000), sources:sources.map(source => source.key) });
    conversation = conversation.slice(-10);
    while (byteLength(conversation) > 32768) conversation.shift();
    persistConversation();
    chatIndicator();
  }
  function clearConversation() {
    router.clear();
    home?.reset();
    mac?.reset();
    conversation = [];
    try { sessionStorage.removeItem(chatKey); } catch (_) {}
    chatIndicator();
  }
  try {
    const stored = JSON.parse(sessionStorage.getItem(chatKey));
    if (stored?.owner === identity && Array.isArray(stored.conversation) && byteLength(stored.conversation)<=32768) {
      conversation = stored.conversation.slice(-10).filter(turn => typeof turn?.question==='string' && typeof turn.answer==='string');
      for (const turn of conversation) {
        appendMessage('user',turn.question);
        const bubble = appendMessage('assistant',turn.answer);
        if (Array.isArray(turn.sources) && turn.sources.length) bubble.dataset.sourceKeys = JSON.stringify(turn.sources);
      }
    } else clearConversation();
  } catch (_) { clearConversation(); }
  chatIndicator();
  clearChat.addEventListener('click', () => {
    generation++; activeRequest?.controller.abort(); activeRequest=null; busy=false;
    clearConversation(); messagesEl.replaceChildren(); input.value=''; applyConfiguredUi();
  });
  window.addEventListener('daily-space-locale-changed',chatIndicator);
  function restoreInput(message) { if (!input.value.trim()) input.value = message; }
  function notApplied(request) {
    if (request.result==='conflict') return t('Records changed. No changes applied.', '记录已变化，未执行修改。');
    if (request.result==='clarify') return t('No unique task found. Select one in the list. Nothing deleted.', '无法确定唯一任务，请在列表中选择。未删除任何待办。');
    return t('Cancelled. No changes were applied.', '已取消，未执行任何修改。');
  }
  function applyConfirmed(actions, request, contextUnchanged) {
    if (!isCurrent(request) || !usable() || request.decision.route==='clarify' ||
        request.applied || !actions.length || request.decision.intent.access==='read') return null;
    const bound = api.bindTodoDeletes(actions, deleteTitles(request.message));
    if (!bound) {
      request.result='clarify';
      return null;
    }
    const cloud = request.decision.route==='cloud_llm';
    if (cloud || api.needsConfirmation(bound.actions)) {
      const prompt=api.confirmationText(bound.actions) || t('Apply these changes?', '确认执行以下操作？');
      const details=cloud ? bound.actions.filter(a=>a.type!=='todo_delete')
        .map(a=>a.type+' · '+(a.text || a.title || a.matchText || a.name || a.recordId || a.budget || '')) : [];
      if (!window.confirm([prompt,...details].join('\n'))) {
        request.result='cancelled';
        return null;
      }
      if (!isCurrent(request) || !usable()) return null;
      if ((cloud && !contextUnchanged()) || !bound.unchanged()) {
        request.result='conflict';
        return null;
      }
    }
    request.applied=true;
    const results = api.applyActions(bound.actions);
    const count=results.filter(row=>row.ok).length;
    if (count) request.onCall('write');
    request.result = !count?'failed':count===actions.length?'applied':'partial';
    if (results.some(result=>result?.ok)) home?.forgetReceipt();
    return results;
  }
  const agentHistory = window.DailySpaceDialogHistory.create("agent", {
    isOpen: () => !overlay.hidden,
    restore: () => setOpen(true, true),
    close: () => setOpen(false, true),
  });

  function publishStatus() {
    document.body.dataset.agentConfigured = configured === true ? "1" : "0";
    document.dispatchEvent(
      new CustomEvent("daily-space-agent-status", {
        detail: { configured: configured === true, connection },
      })
    );
  }

  function appendMessage(role, text) {
    const bubble = document.createElement("div");
    bubble.className = `todo-agent-msg todo-agent-msg-${role}`;
    bubble.textContent = text;
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubble;
  }

  function applyConfiguredUi() {
    const ready = configured === true;
    // Input always works — LLM when ready, local Todo capture otherwise.
    sendBtn.disabled = busy || !!savingProposal;
    input.disabled = false;
    if (hintEl) {
      hintEl.textContent = configured == null
        ? connection === 'error'
          ? t('Agent status could not be checked. Explicit local task commands remain available.', '暂时无法检查助手状态，仍可使用明确的本地任务指令。')
          : t('Checking agent availability…', '正在检查助手状态…')
        : !ready
          ? t('Local commands · No AI model connected.', '本地指令 · 未连接 AI 模型')
          : connection === 'error'
            ? t('The last AI request failed. Retry, or use an explicit local task command.', '上次 AI 请求失败，可重试或使用明确的本地任务指令。')
            : connection === 'verified'
              ? t('AI responded successfully in this session. Todo, Calendar, Planner and Tally are available.', '本次会话已收到 AI 回复，可操作任务、日历、项目和记账。')
              : t('AI is configured; model connectivity has not been verified yet.', 'AI 已配置，模型连通性尚未验证。');
    }
    if (deviceAI) {
      serviceLink.textContent = deviceAI.enabled ? t('Turn off Groq','关闭 Groq') : t('Enable Groq','开启 Groq');
      serviceLink.title = serviceLink.textContent;
      hintEl.textContent = !deviceAI.enabled ? t('Offline · On device','本机 · 离线指令')
        : connection === 'error' ? t('Groq unavailable · Local commands','Groq 不可用 · 本地指令')
        : t('Groq · Message and date','Groq · 仅当前输入和日期');
    } else if (groq) {
      hintEl.textContent = connection === 'error' ? t('Groq unavailable · Local commands','Groq 不可用 · 本地指令')
        : connection === 'verified' ? t('Groq · Connected','Groq · 已连接') : t('Groq · Not yet verified','Groq · 待验证');
    }
    if (capsule && ready && !groq && !deviceAI) {
      hintEl.textContent = connection==='verified' ? t('AI responded successfully','AI 已响应')
        : connection==='error' ? t('AI unavailable','AI 暂不可用') : t('AI has not been verified','AI 待验证');
    }
    if (capsule && !ready && !deviceAI && !groq) {
      hintEl.textContent = t('Local commands ready','本地指令可用');
    }
    publishStatus();
  }

  function setOpen(open, fromHistory = false) {
    if (open && !usable()) return false;
    const wasOpen = !overlay.hidden;
    if (open && !wasOpen && !fromHistory && !agentHistory.push({})) return false;
    if (!open && wasOpen && activeRequest) {
      const cancelled = activeRequest;
      generation++; statusVersion++;
      activeRequest = null; busy = false;
      cancelled.controller.abort(); statusController?.abort(); statusController = null;
      if (cancelled.mac) {
        const last=messagesEl.querySelector('[data-mac-turn]:last-child span');
        if(last) last.textContent=t('Check progress in Bridge.','请在 Bridge 查看进度。');
      } else if (cancelled.bubble) cancelled.bubble.textContent = t('Cancelled. Your message is ready to retry.', '已取消，消息已保留，可重新发送。');
      if (!cancelled.mac) restoreInput(cancelled.message);
      applyConfiguredUi();
    }
    if (host instanceof HTMLElement) {
      host.hidden = !open;
    }
    overlay.hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    if (!capsule) fab.setAttribute("aria-label", open ? "Close ghostly Agent" : "Open ghostly Agent");
    panel.classList.toggle("is-open", open);
    document.body.classList.toggle("todo-agent-open", open);
    document.body.classList.toggle("m-agent-sheet-open", mobileTodo && open);
    document.dispatchEvent(new CustomEvent("daily-space-agent-open", { detail: { open } }));
    if (!open && wasOpen && !fromHistory) agentHistory.back();
    if (open) {
      for (const bubble of messagesEl.querySelectorAll('[data-source-keys]')) {
        const context = api.citationContext(JSON.parse(bubble.dataset.sourceKeys));
        const sources = window.DailySpaceAgentSources?.resolve(context,JSON.parse(bubble.dataset.sourceKeys)) || [];
        appendSources(bubble,sources); delete bubble.dataset.sourceKeys;
      }
      home?.restore();
      mac?.preview();
      refreshStatus({ force: true });
      (mobileTodo ? closeBtn : input).focus({preventScroll:true});
    }
  }

  async function refreshStatus(options) {
    if (!options?.force && configured != null) return;
    if (window.DayflyWorkspace?.local) {
      groq = Boolean(deviceAI?.enabled);
      configured = groq;
      connection = groq ? 'unverified' : 'unconfigured';
      applyConfiguredUi(); return;
    }
    const version = ++statusVersion, requestedOwner = owner(), requestedGeneration = generation;
    statusController?.abort();
    const controller = new AbortController(); statusController = controller;
    const timer = setTimeout(() => controller.abort(), 6000);
    const current = () => version === statusVersion && requestedOwner === owner() && requestedGeneration === generation;
    try {
      const response = await fetch('/api/agent/status', { signal: controller.signal });
      const data = await response.json();
      if (!response.ok || typeof data.configured !== 'boolean') throw new Error('Invalid agent status');
      if (!current()) return;
      configured = data.configured;
      groq = configured && data.builtInGroq === true;
      if (!configured) connection = 'unconfigured';
      else if (connection !== 'verified' && connection !== 'error') connection = 'unverified';
    } catch (_) {
      if (!current()) return;
      configured = null; groq = false; connection = 'error';
    } finally {
      clearTimeout(timer);
      if (current()) {
        if (statusController === controller) statusController = null;
        applyConfiguredUi();
      }
    }
  }

  // Never execute a proposal from a stale page, account, newer turn or changed
  // workspace. Server-backed acceptance also compares the actual delivery version.
  let proposalTurn=0;
  function clearProposalPrompt() {
    const prompt=messagesEl.querySelector('[data-proposal-prompt]');
    if (!prompt || messagesEl.querySelector('.chat-proposal footer')) return;
    prompt.remove();
  }
  function proposal(request,title,detail,label,commit,authorize=router.confirmedProject) {
    const ticket=proposalTurn;
    const current=()=>ticket===proposalTurn && request.generation===generation && request.owner===owner() &&
      usable() && save.isConnected;
    const card=document.createElement('section');
    card.className='chat-proposal';
    card.dataset.i18nIgnore='';
    const heading=document.createElement('strong'), info=document.createElement('small'), bar=document.createElement('footer');
    heading.textContent=title; info.textContent=detail;
    const cancel=document.createElement('button'), save=document.createElement('button');
    cancel.textContent=t('Cancel','取消'); save.textContent=label;
    // A delivery batch shares a single pending prompt. Keep it only as long
    // as at least one choice is still actionable.
    request.bubble.dataset.proposalPrompt='';
    function finish(text) {
      card.replaceChildren(text);
      clearProposalPrompt();
    }
    cancel.onclick=()=>{if(!savingProposal && current() && !overlay.hidden) finish(t('Cancelled.','已取消。'));};
    save.onclick=async()=>{
      const approval=authorize(request.decision);
      if (!approval || !current() || overlay.hidden || savingProposal || busy || save.disabled) return;
      savingProposal=save;
      for(const button of messagesEl.querySelectorAll('.chat-proposal footer button')) button.disabled=true;
      applyConfiguredUi();
      try {
        const result=await commit();
        if (current()) finish(result);
        router.record(approval,{calls:['write'],result:'applied'});
      } catch {
        if (current()) finish(approval.allowedSources.includes('todo')
          ? t('Could not verify this change. Check your tasks.','无法核实改动，请查看任务。')
          : t('Could not verify this change. Check the project.','无法核实改动，请查看项目。'));
        router.record(approval,{result:'conflict'});
      } finally {
        if (savingProposal===save) {
          savingProposal=null;
          for(const button of messagesEl.querySelectorAll('.chat-proposal footer button')) button.disabled=false;
          applyConfiguredUi();
        }
      }
    };
    bar.append(cancel,save);card.append(heading,info,bar);
    messagesEl.append(card);messagesEl.scrollTop=messagesEl.scrollHeight;clearChat.hidden=false;
    request.result='draft';
  }
  function taskProposal(request,action) {
    const labels={
      todo_complete:t('Mark complete','标记完成'),todo_uncomplete:t('Reopen task','恢复待办'),
      todo_delete:t('Delete task','删除待办'),todo_add:t('Create task','新增待办')
    };
    const bound=api.bindTodoDeletes([action],deleteTitles(request.message));
    const change=bound?.actions[0], type=change?.type, title=change?.text || change?.matchText || '';
    const matches=api.exactTodos(title);
    const add=type==='todo_add';
    if (!title || !Object.hasOwn(labels,type) || (!add && (matches.length!==1 || !matches[0].id))) {
      request.bubble.textContent=t('Check the task title. Nothing changed.','请核对任务标题，未执行修改。');
      return;
    }
    if (!add) change.todoId=matches[0].id;
    const raw=localStorage.getItem('todo-app-v2');
    const ids=new Set(matches.map(m=>m.id));
    request.bubble.textContent=t('Task proposal · not saved','任务建议 · 尚未保存');
    proposal(request,title,[labels[type],change.dueDate,change.dueTime].filter(Boolean).join(' · '),
      type==='todo_delete'?t('Confirm delete','确认删除'):t('Confirm & save','确认写入'),()=>{
        if (raw!==localStorage.getItem('todo-app-v2') || !bound.unchanged()) throw Error('CHANGED');
        if (!api.applyActions([change])[0]?.ok) throw Error('FAILED');
        const saved=api.exactTodos(title).find(m=>add?!ids.has(m.id):m.id===change.todoId);
        if (type==='todo_delete'?saved:!saved || !!saved.completed!==(type==='todo_complete')) throw Error('VERIFY');
        home?.forgetReceipt();
        return t('Saved · ','已保存 · ')+labels[type]+' · '+title;
      },router.confirmedTask);
  }
  function newProjectCard(request,action) {
    const key='planner-app-v1', raw=localStorage.getItem(key);
    let data;
    try { data=JSON.parse(raw); } catch { /* Refuse to normalize a damaged snapshot. */ }
    const selected=data?.selectedPlannerId, board=data?.boards?.[selected];
    if (raw!==null && (!selected || !Array.isArray(data.planners) || !board || !Object.hasOwn(data.boards,selected) ||
        data.planners.filter(p=>p?.id===selected).length!==1 || !data.planners.every(p=>p?.id) ||
        !Array.isArray(board.entries) || !Array.isArray(board.columns) || !board.columns.every(col=>col?.id))) {
      request.bubble.textContent=t('Open a valid personal project first. Nothing saved.','请先打开有效的个人项目。尚未保存。');
      return;
    }
    const ids=new Set(board?.entries.map(e=>e?.id));
    const name=raw===null?t('New personal board','新建个人看板'):data.planners.find(row=>row.id===selected).name||t('My board','我的看板');
    const title=typeof action.title==='string'?action.title.trim():'';
    const {note='',tags=[],dueDate,columnId,columnTitle}=action;
    const columns=data?.boards?.[selected]?.columns||[];
    const column=columnId || columnTitle ? columns.find(c=>columnId?c.id===columnId:c.title===columnTitle) :
      columns.find(c=>c.status==='planned');
    if (!title || title.length>200 || (action.workspaceId && action.workspaceId!==selected) ||
        ((columnId || columnTitle) && !column) || !Array.isArray(tags) || tags.length>16 ||
        tags.some(tag=>typeof tag!=='string'||tag.length>32) || typeof note!=='string' || note.length>4000 ||
        (dueDate && !window.DailySpaceTaskFields?.validDate?.(dueDate))) {
      request.bubble.textContent=t('Check the title and project. Nothing saved.','请核对标题与项目。尚未保存。');return;
    }
    request.bubble.textContent=t('New project card · not saved','新项目卡 · 尚未保存');
    const preview=[name,column?.title,note,dueDate,tags.join(' · ')].filter(Boolean).join('\n');
    proposal(request,title,preview,t('Confirm & save','确认写入'),()=>{
      if (localStorage.getItem(key)!==raw) throw Error('CHANGED');
      const result=api.applyActions([{type:'planner_add_card',title,workspaceId:selected,columnId:column?.id,note,tags,dueDate}]);
      const after=JSON.parse(localStorage.getItem(key));
      const entries=after?.boards?.[selected || after.selectedPlannerId]?.entries;
      if (!result[0]?.ok || !entries?.some(e=>e?.id && !ids.has(e.id) && e.title===title)) throw Error('VERIFY');
      return t('Card saved · ','已新建卡片 · ')+title;
    });
  }
  async function reviewDeliveries(request) {
    const projects=window.GhostlyProjects, ctx=projects.current();
    request.bubble.textContent=t('Open a synced personal project to see deliveries.','请打开已同步的个人项目以查看交付。');
    if (!ctx) return;
    const state=await projects.request(ctx,'key?view=review');
    if (!isCurrent(request)) return;
    const cards=projects.select(ctx,state);
    request.bubble.textContent=cards.length?t('Ready to review','待你验收'):t('No deliveries awaiting review.','暂无待验收交付。');
    request.result='answered';
    for (const c of cards) {
      const receipt=c.delivery;
      proposal(request,c.title,[c.agentName,receipt.summary,...receipt.files,...receipt.tests].join('\n'),
        t('Accept & complete','验收并完成'),async()=>{
          if (!projects.select(ctx,state).some(item=>item.id===c.id)) throw Error('CHANGED');
          const next=await projects.request(ctx,'card',{cardId:c.id,version:c.version,title:c.title,action:'accept'});
          if(!next.cards.some(row=>row.id===c.id && row.status==='accepted')) throw Error('VERIFY');
          return t('Accepted · ','已验收 · ')+c.title;
        });
    }
  }

  async function sendMessage(raw) {
    const message = String(raw || '').trim();
    if (!message || busy || savingProposal) return;
    if (identity !== owner()) { resetForIdentityChange(); return; }
    if (!usable()) return;
    proposalTurn++;
    for(const pending of messagesEl.querySelectorAll('.chat-proposal:has(footer)')) pending.remove();
    clearProposalPrompt();
    const calls=[];
    const requestId=crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)),
      value=>value.toString(16).padStart(2,'0')).join('');
    const request = { requestId, owner: owner(), generation, controller: new AbortController(),
      message, onCall:kind=>calls.push(kind),result:'clarify' };
    activeRequest = request; busy = true; applyConfiguredUi();
    input.value = '';
    mac?.preview();
    let timer, thinking;
    try {
      const intent=mac?.route(message);
      const today=api.todayIso();
      const scope=deviceAI ? {modules:new Set(),turns:[]} :
        window.DailySpaceAgentSources.scope(message,conversation,currentPage());
      const localModel=window.GhostlyLocalModel?.onDevice===true ? window.GhostlyLocalModel : null;
      const choose=(statusKnown=configured!=null || !navigator.onLine || !!deviceAI)=>router.decide({requestId:request.requestId,message,mac:intent,capture:home?.local,
        scope,statusKnown,state:home?.routingState(),deviceWorkspace:!!window.DayflyWorkspace?.local,
        deviceConsent:deviceAI?.enabled===true,owner:request.owner,tools:currentTools(),
        localModel,cloud:configured===true && navigator.onLine});
      let selected=choose();
      if (selected.decision.reason==='unavailable' && configured!==true && navigator.onLine) {
        await refreshStatus({force:true});
        if (!isCurrent(request) || !usable()) return;
        selected=choose(true);
      }
      const {decision,plan,captures,completion,task}=selected;
      request.decision=decision;
      if (decision.route!=='cloud_llm' || !decision.allowedSources.includes('conversation')) stopSharingHistory();
      if (decision.route==='codex_thread') {
        request.mac=true;
        request.result=await mac.send(intent,request,()=>isCurrent(request));
        return;
      }
      if (decision.route==='local_rule') request.onCall('local_rule');
      appendMessage('user', message);
      thinking = appendMessage('assistant', t('Working…', '处理中…'));
      request.bubble = thinking;
      if(decision.intent.kind==='project_card') return newProjectCard(request,{title:selected.cardTitle});
      if(decision.intent.kind==='review_deliveries') {await reviewDeliveries(request);return;}
      if (decision.reason==='too_large') throw Error('AGENT_TOO_LARGE');
      if (decision.reason==='preview_only') {
        clearChat.hidden=false;
        thinking.textContent=t('Preview only. Nothing saved.','仅预览，未保存。');
        return;
      }
      if (decision.reason==='not_authorized' || decision.reason==='tool_unavailable' || plan.stop==='ambiguous') {
        clearChat.hidden=false;
        thinking.textContent=plan.stop==='ambiguous' ?
          t('Which item and action? Nothing changed.','请明确操作对象和动作。未执行修改。') :
          t('No authorized connection for this request. Nothing sent.','没有可用的授权连接，未发送请求。');
        return;
      }
      if (plan.stop) {
        clearChat.hidden = false;
        thinking.textContent = plan.stop === 'cancel'
          ? t('Nothing changed. Use Undo on the receipt or select the entry in Tally.', '未执行修改。请在回执上撤销，或在记账页选择原记录。')
          : plan.stop === 'negative'
          ? t('Understood. Nothing changed.', '好的，未执行任何修改。')
          : plan.stop === 'invalid'
            ? t('Invalid time. What time did you mean? Nothing changed.', '时间无效，请补充正确的时间。未执行修改。')
            : t('Which day and time? Nothing changed.', '请补充具体日期和时间。未执行修改。');
        return;
      }
      if (decision.route==='mcp_tool') {
        const answer=await router.externalRead(selected.tool,request.controller.signal,()=>
          isCurrent(request) && currentTools()?.get(selected.tool.name)===selected.tool.grant);
        if (isCurrent(request) && usable()) thinking.textContent=answer;
        return;
      }
      if (decision.route==='local_llm') {
        request.onCall('local_llm');
        const kind=await router.classifyLocal(decision,localModel,message,request.controller.signal);
        if (!isCurrent(request) || !usable()) return;
        const follow=router.classifiedRead(decision,kind);
        if (follow) {
          router.record(decision,{calls,result:'ok'});
          calls.length=0;
          request.decision=follow;
          request.onCall('local_rule');
        }
        if (kind==='schedule_today') plan.schedule=true;
        else if (kind==='expense_today') plan.totalOffset=0;
        else { thinking.textContent=t('Please clarify. No changes made.','请补充具体要求，未执行修改。'); return; }
      }
      if (plan.schedule || plan.totalOffset!=null) {
        clearChat.hidden=false;
        if (plan.schedule) {
          const rows=api.todaySchedule(today);
          thinking.textContent=(rows.map(r=>[r.startTime,r.text].filter(Boolean).join(' ')).join('\n') ||
            t('No reminders today.','今天暂无日程。'))+t(' · No changes made.',' · 未执行修改。');
        } else if (home) {
          thinking.textContent=home.spendingTotal(shiftIso(today,plan.totalOffset));
        } else {
          thinking.textContent=t('Spending is unavailable. Nothing changed.','暂时无法读取支出，未执行修改。');
          request.result='unavailable';
          return;
        }
        request.result='answered';
        return;
      }
      if (['receipt','revise'].includes(decision.intent.kind)) {
        if (!home.follow(message,thinking,decision)) thinking.textContent=t('Which record? Nothing changed.','请明确哪一条记录。未执行修改。');
        else request.result=decision.intent.kind==='revise'?'edited':'ok';
        return;
      }
      if (captures?.length) {
        home.propose(captures,thinking,decision.requiresConfirmation?undefined:message,decision);
        request.result=home.routingState().draft?'draft':home.routingState().receipt?'applied':'failed';
        return;
      }
      if (completion) {
        const title = completion[1].trim();
        const matches = api.exactTodos(title);
        const task = matches[0];
        if (!title || matches.length !== 1 || !task.id) {
          thinking.textContent = matches.length > 1
            ? t('Multiple tasks have that title. Nothing changed. Select one in the list.', '有多条同名任务，未修改。请在列表中选择。')
            : t('No exact task title found. Nothing changed.', '没有找到标题完全匹配的任务，未修改。');
          restoreInput(message);
        } else if (task.completed) {
          thinking.textContent = t('Already complete. Nothing changed.', '这条任务已完成，未修改。');
        } else {
          if (decision.intent.access==='draft') return taskProposal(request,{type:'todo_complete',matchText:title});
          const result = applyConfirmed([{type:'todo_complete',todoId:task.id}], request);
          if (!isCurrent(request)) return;
          if (result?.[0]?.ok && api.exactTodos(title).some(row=>row.id===task.id && row.completed)) {
            if (connection === 'error') connection = 'unverified';
            thinking.textContent = t('Marked complete: ', '已标记完成：') + task.text;
            storeTurn(message,thinking.textContent);
          } else {
            thinking.textContent = t('Could not verify completion. Check your list.', '无法确认完成状态，请核对任务列表。');
          }
        }
        return;
      }
      if (decision.route==='local_rule' || decision.route==='clarify') {
        if (plan.readOnly || plan.expense || plan.onlyAction || router.isRead(message,plan)) {
          thinking.textContent = t('AI unavailable. Nothing changed.', 'AI 暂不可用，未执行修改。');
          restoreInput(message);
          return;
        }
        if (decision.route==='clarify') {
          thinking.textContent=t('Not saved. Please clarify the action and target.', '本地未识别，请明确操作和目标。未执行修改。');
          restoreInput(message);
          return;
        }
        const parsed = localTodoActions(task ? 'todo '+task : message, api.todayIso());
        if (task && parsed.actions.length) {
          const scheduled = window.DailySpaceQuickTask?.parse(task);
          if (scheduled?.text && !scheduled.repeat) {
            Object.assign(parsed.actions[0], scheduled);
            const detail = window.DailySpaceQuickTask.describe(scheduled, t);
            if (detail) parsed.reply = t('Added locally · ', '已在本机添加 · ') + detail;
          }
        }
        if (parsed.actions[0]?.type==='todo_add' && api.exactTodos(parsed.actions[0].text).some(row=>
          !row.completed && (row.dueDate||null)===(parsed.actions[0].dueDate||null) &&
          (row.dueTime||null)===(parsed.actions[0].dueTime||null))) {
          thinking.textContent=t('An identical task already exists. Nothing changed.','已有同名同时间待办，未重复添加。');
          return;
        }
        if (decision.intent.access==='draft') {
          if (parsed.actions.length===1) return taskProposal(request,parsed.actions[0]);
          // A draft without a matching editor must never reach the quick-write path.
          thinking.textContent=parsed.actions.length
            ? t('Please send one task at a time. Nothing saved.','请一次发送一条待办。尚未保存。')
            : parsed.reply;
          restoreInput(message);
          return;
        }
        const applied = parsed.actions.length ? applyConfirmed(parsed.actions, request) : [];
        if (!isCurrent(request)) return;
        if (applied === null) { thinking.textContent = notApplied(request); restoreInput(message); }
        else {
          const changed = applied.some(action => action?.ok === true);
          thinking.textContent = parsed.actions.length && !changed ? t('No matching task was changed. Check the task name and retry.', '未修改任何匹配的任务，请核对任务名称后重试。') : parsed.reply;
          if (changed) storeTurn(message,thinking.textContent); else restoreInput(message);
        }
        return;
      }
      if (decision.route!=='cloud_llm' || !usable() || !isCurrent(request) ||
          configured!==true || (deviceAI && !deviceAI.enabled)) return;
      timer = setTimeout(() => request.controller.abort(), AGENT_REQUEST_TIMEOUT_MS);
      const context = deviceAI ? {} : api.requestContext(scope,today,decision.allowedSources);
      request.onCall('cloud_llm');
      const response = deviceAI ? await deviceAI.request(message, api.todayIso(), request.controller.signal)
        : await fetch('/api/agent', {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId:request.requestId, allowedSources:decision.allowedSources, message, context, conversation: scope.turns, today, currentPage: currentPage(), homeCapture: Boolean(home && currentPage() === "todo") }),
        signal: request.controller.signal,
      });
      const data = await response.json().catch(()=>({}));
      if (data.evidence?.requestId===request.requestId) {
        request.attempts=data.evidence.attempts;
        if (request.attempts?.length && request.attempts.every(a=>Number.isSafeInteger(a.tokens)))
          request.tokens=request.attempts.reduce((n,a)=>n+a.tokens,0);
      }
      if (response.status===413) throw Error('AGENT_TOO_LARGE');
      if (!isCurrent(request)) return;
      if (!usable() || (deviceAI && !deviceAI.enabled)) return;
      if (request.controller.signal.aborted) throw new Error('Agent request timed out.');
      if ([401,403,409].includes(response.status) || (deviceAI && response.ok && data.provider !== 'groq')) {
        throw new Error('AGENT_CHANGED');
      }
      if (!response.ok) throw new Error(data.code || 'Agent request failed.');
      if (!Array.isArray(data.actions) || typeof data.reply !== 'string') throw new Error('Invalid agent response.');
      connection = 'verified';
      const badClock = data.actions.some(row => ['dueTime','startTime','endTime'].some(key =>
        row?.[key] != null && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row[key])));
      if (badClock || decision.intent.access==='read' && data.actions.length || (plan.readOnly && data.actions.length) ||
          (plan.onlyAction && (data.actions.length !== 1 || data.actions[0]?.type !== plan.onlyAction)) ||
          (plan.expense && !window.DailySpaceAgentSources.matchesExpense(plan.expense,data.actions,today))) {
        thinking.textContent = t('The suggestion did not match your request. Nothing changed.', '建议与原话不符，未执行修改。请核对后重试。');
        restoreInput(message);
        return;
      }
      if (data.actions.length) {
        if (!router.permits(decision,data.actions,context,message) ||
            (!deviceAI && JSON.stringify(context)!==JSON.stringify(api.requestContext(scope,today,decision.allowedSources)))) {
          thinking.textContent=t('No changes made. Check the requested action and target.','未执行任何修改。请确认操作和目标。');
          request.result='denied';
          return;
        }
        if (document.body.classList.contains('conversation-home') && data.actions.length===1 && data.actions[0].type==='planner_add_card')
          return newProjectCard(request,data.actions[0]);
        if (home?.propose(data.actions,thinking,undefined,decision)) {
          request.result=home.routingState().draft?'draft':'denied';
          return;
        }
      }
      if (deviceAI && data.actions.length && !data.actions.every(a => a.type === 'todo_add')) {
        thinking.textContent = t('Cannot change existing records in this mode.', '本机 AI 不支持改动已有记录。');
        return;
      }
      // Model prose is never proof of a write. Keep read-only answers and their references.
      if (!data.actions.length) {
        const reply = window.DailySpaceAgentSources.answerOnly(data.reply.trim(), message);
        if (!reply) {
          thinking.textContent = t('No changes made. No action was proposed. Check the details and try again.', '未执行任何修改。没有生成可确认的操作，请核对内容后重试。');
          restoreInput(message);
          return;
        }
        request.result='answered';
        thinking.textContent = reply + '\n\n' + t('Reply only. No changes made.', '仅回复，未执行任何修改。');
      } else {
        const applied = applyConfirmed(data.actions, request, () => deviceAI ||
          JSON.stringify(context)===JSON.stringify(api.requestContext(scope,today,decision.allowedSources)));
        if (!isCurrent(request)) return;
        if (applied === null) { thinking.textContent = notApplied(request); restoreInput(message); return; }
        const count = applied.filter(action => action?.ok === true).length;
        if (!count) {
          thinking.textContent = t('No changes made. Check the target and try again.', '未执行任何修改，请核对操作对象后重试。');
          restoreInput(message);
          return;
        }
        const receipt = t('Applied', '已执行') + ' ' + count + ' ' + t('change(s).', '项改动。');
        const failed = data.actions.length - count;
        thinking.textContent = failed ? receipt + t(' Not applied: ', ' 未执行项数：') + failed
          : receipt;
      }
      const sources = window.DailySpaceAgentSources?.resolve(context, data.sources) || [];
      appendSources(thinking,sources);
      storeTurn(message,thinking.firstChild.textContent,sources);
    } catch (error) {
      if (!isCurrent(request)) return;
      if (request.mac) {
        request.result='error';
        appendMessage('assistant', t('Check Bridge on your Mac.','请在 Mac 上核对 Bridge。'));
        return;
      }
      request.result=request.controller.signal.aborted || error.message==='AGENT_TIMEOUT'?'timeout':'error';
      if (request.decision?.route==='mcp_tool') {
        thinking.textContent=t('Tool unavailable. No changes made.', '工具暂不可用，未执行修改。');
        restoreInput(message); return;
      }
      if (request.decision?.route==='local_llm') {
        thinking.textContent=t('Local model unavailable. No changes made.','本地模型不可用，未执行修改。');
        request.result='unavailable'; restoreInput(message); return;
      }
      if (error.message !== 'AGENT_TOO_LARGE') connection = 'error';
      if (!usable() || (deviceAI && !deviceAI.enabled)) return;
      if (error.message === 'AGENT_TOO_LARGE') {
        request.result='too_large';
        thinking.textContent = t('Too much context. Narrow your request and retry. Nothing changed.', '内容超出上限，请缩小范围后重试。未执行修改。');
        restoreInput(message);
        return;
      } else {
        const text = error.message === 'AGENT_DEVICE_LIMIT' ? t('Only new personal entries are supported here. Nothing changed.', '本机 AI 仅支持新增个人记录，未修改数据。')
          : error.message === 'AGENT_UNCONFIGURED' ? t('Groq unavailable. Try a local command.', 'Groq 尚未配置，可使用本地指令。')
          : request.result==='timeout'
          ? t('Agent request timed out. No local changes were applied; your message is ready to retry.', '助手请求超时，未执行本地修改，已保留消息供重试。')
          : t('Agent request failed. No automatic local changes were applied; your message is ready to retry.', '助手请求失败，未自动执行本地修改，已保留消息供重试。');
        if (thinking) thinking.textContent = text;
        restoreInput(message);
      }
    } finally {
      clearTimeout(timer);
      if (isCurrent(request) && request.decision?.route!=='mcp_tool') {
        router.record(request.decision,{calls,result:request.result,tokens:request.tokens,attempts:request.attempts});
      }
      if (isCurrent(request)) {
        activeRequest = null; busy = false; applyConfiguredUi();
        if (!overlay.hidden && !window.matchMedia("(max-width: 819px)").matches) input.focus({preventScroll:true});
      }
    }
  }

  function resetForIdentityChange(force = false) {
    if (!force && identity === owner()) return;
    const tools=window.GhostlyReadTools;
    if (tools instanceof Map) {
      for (const grant of tools.values()) {
        if (grant && grant.owner===identity) retiredTools.add(grant);
      }
    }
    clearConversation();
    groq = false; identity = owner(); generation++; statusVersion++;
    activeRequest?.controller.abort(); statusController?.abort();
    activeRequest = null; statusController = null; busy = false; savingProposal=null; configured = null; connection = 'unknown';
    messagesEl.replaceChildren(); input.value = '';
    if (!overlay.hidden) setOpen(false, true);
    applyConfiguredUi();
  }
  if (mac) window.addEventListener('pagehide', () => {
    if (activeRequest?.mac) {
      activeRequest.controller.abort(); activeRequest=null; busy=false;
    }
    mac.reset(); chatIndicator(); applyConfiguredUi();
  });
  if (deviceAI) {
    window.addEventListener('dayfly-device-account-changed', () => resetForIdentityChange(true));
    window.addEventListener('pagehide', () => {
      if (activeRequest) {
        restoreInput(activeRequest.message);
        if (activeRequest.bubble) activeRequest.bubble.textContent = t('Cancelled. No changes made.', '已取消，未执行修改。');
      }
      generation++;
      activeRequest?.controller.abort();
      activeRequest = null; busy = false;
      refreshStatus({force:true});
    });
  }
  window.addEventListener('daily-space-auth-updated', () => resetForIdentityChange());
  window.addEventListener('daily-space-user-sync-updated', () => {
    if (!usable()) resetForIdentityChange(true);
  });
  window.addEventListener('storage', event => {
    if (event.key === 'daily-space-auth-v1' || event.key === null) resetForIdentityChange(true);
  });

  if (!capsule) fab.addEventListener("click", function () {
    setOpen(overlay.hidden);
  });

  function closeAgent() {
    setOpen(false);
  }

  closeBtn.addEventListener("click", closeAgent);
  backdrop.addEventListener("click", closeAgent);
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !overlay.hidden) closeAgent();
  });
  setOpen(false);

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    sendMessage(input.value);
  });

  function mountInHeader() {
    if (capsule) return true;
    const actions = document.querySelector("[data-page-header] .page-action-cluster");
    if (!(actions instanceof HTMLElement)) return false;
    actions.classList.add("has-workspace-agent");
    panel.classList.add("todo-agent-header-host");
    if (actions.lastElementChild !== fab) actions.appendChild(fab);
    return true;
  }
  mountInHeader();
  document.addEventListener("DOMContentLoaded", mountInHeader);
  document.addEventListener("dailyspace:bento-rail-ready", mountInHeader);

  function focusComposer(seed) {
    if (setOpen(true) === false) return;
    const text = typeof seed === "string" ? seed.trim() : "";
    if (text) input.value = text;
    queueMicrotask(function () {
      if (overlay.hidden) return;
      input.focus({preventScroll:true});
      if (text) {
        const len = input.value.length;
        try {
          input.setSelectionRange(len, len);
        } catch (_) {
          /* ignore */
        }
      }
    });
  }

  window.DailySpaceAgentUi = {
    mountInHeader,
    setOpen,
    focusComposer,
    isPageMode: pageMode,
  };
  if (history.state?.workspaceSheet?.key === "agent" && history.state.workspaceSheet.owner === window.DailySpaceView.owner()) setOpen(true, true);
})();
