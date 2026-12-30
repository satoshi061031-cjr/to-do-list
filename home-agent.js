/* Personal capture on every Agent surface. Drafts stay in memory; the last receipt lives in this tab. */
window.mountHomeAgent = function ({t, owner, usable, open, panelInput, messages, append, clear, remember}) {
  const ledger = window.DailySpaceTallyCore, notes = window.DailySpaceNotesCore;
  const workspace = window.DailySpaceWorkspaceCore;
  const expense = 'tally_add_expense', event = 'calendar_add_reminder', note = 'note_add';
  const stores = new Map([
    [expense, [ledger.STORAGE_KEY, 'records', 'tally']],
    [event, ['calendar-app-v1', 'reminders', 'calendar']],
    [note, [notes.KEY, 'notes', 'notes']],
  ]);
  const trigger = document.querySelector('#home-chat .home-chat-open');
  panelInput.enterKeyHint = 'send';
  const receiptKey = 'ghostly-home-receipt-v1';
  const device = Boolean(window.DayflyWorkspace?.local);
  const router=window.GhostlyRouter;
  let draftRoute, receiptRoute;
  let identity = owner(), draft = [], receipt = [], receiptBase, base, editing = -1;
  const valid = () => usable() && identity === owner();
  const el = (tag, text = '', cls = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  const box = el('section', '', 'home-plan');
  box.dataset.i18nIgnore = '';
  const feedback = el('p', '', 'home-feedback');
  feedback.setAttribute('role','status');
  function button(label, action, cls) {
    const b = el('button', label, cls);
    b.type = 'button';
    b.onclick = () => {
      if (!valid() || !b.isConnected) return;
      try { action(); }
      catch (error) {
        feedback.textContent = error.code === 'NOTES_LIMIT' || error.code === 'NOTES_SIZE'
          ? t('Notes are full. Free space first.', '笔记空间已满，请先清理。')
          : t('Could not save. Check storage and workspace, then retry.', '保存失败，请检查存储空间及工作区后重试。');
      }
    };
    return b;
  }
  const defaultPrompt = panelInput.placeholder;
  const command = document.querySelector('[data-command-bar]');
  const manual = command?.querySelector('#home-manual');
  const entry = command?.querySelector('#todo-input');
  const intro = el('section','','home-examples');
  intro.dataset.i18nIgnore = '';
  if (trigger) messages.before(intro);
  for (const mark of document.querySelectorAll('.home-ghost')) mark.innerHTML = window.DayflyGhost.outline;
  function examples() {
    const mark = el('i');
    mark.innerHTML = window.DayflyGhost.outline;
    intro.replaceChildren(mark,el('h3',t('Log, schedule, or jot down','记一笔、排日程，或随手说')),
      el('p',t('Instant local parsing — review before saving','支持本地快速解析，保存前随时可改')));
    for (const [example,kind] of [
      [t('Lunch 38 CNY','午饭花了 38 元'),t('Tally','记账')],
      [t('Remind me review tomorrow 15:00','明天 15:00 提醒我策展评审'),t('Calendar','日程')],
      [t('Note: pick 120g eggshell paper','记一下 展览纸张选 120g 蛋壳白'),t('Notes','笔记')],
    ]) {
      const option = button('',()=>{
        panelInput.value = example;
        panelInput.dispatchEvent(new Event('input',{bubbles:true}));
        panelInput.focus({preventScroll:true});
      });
      option.append(el('span',example),el('small',kind));
      intro.append(option);
    }
  }
  function commandLabels() {
    const plain = command.classList.contains('manual-task');
    manual.textContent = plain ? t('− Task','− 普通待办') : t('+ Task','+ 普通待办');
    manual.setAttribute('aria-expanded',String(plain));
    manual.title = plain ? t('Return to ghostly','返回智能输入') : t('Add a task','手动添加任务');
    manual.setAttribute('aria-label', manual.title);
    entry.placeholder = plain ? t('Write down today’s task…','写下今天的任务…') :
      t('What’s on your mind today?','今天想做些什么？');
    entry.setAttribute('aria-label',entry.placeholder);
    command.querySelector('.add-form-submit').setAttribute('aria-label',plain ? t('Add','添加') : t('Send','发送'));
  }
  if (command) {
    manual.onclick = () => {
      command.classList.toggle('manual-task');
      commandLabels();
      entry.focus({preventScroll:true});
    };
    command.addEventListener('submit', e=>{
      const text = entry.value.trim();
      if (command.classList.contains('manual-task') || (text.startsWith('/') && !router.inspect(text).tool && !window.ghostlyBridgeIntent?.(text)?.explicit) || entry.dataset.quickExtras) return;
      if (!text) { e.preventDefault(); e.stopImmediatePropagation(); entry.focus(); return; }
      const question = /[?？]$|^(?:请问|请帮我|你能|能否|怎么|如何|为什么|帮我|告诉我|提醒我|(?:添加|新增|创建)(?:一条|一个)?(?:待办|任务)|ghostly\b|(?:can you|could you|how|what|why|when|where|who|please|remind me)\b)/i;
      const route = router.inspect(text);
      if (!route.stop && !route.tool && !router.isRead(text,route) && !route.expense && !route.onlyAction && !question.test(text) && !/^取消完成/.test(text) && !local(text).length && !window.ghostlyBridgeIntent?.(text)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!valid() || open() === false || panelInput.value.trim() || panelInput.form.querySelector('[type=submit]').disabled) return;
      panelInput.value = text;
      entry.value = '';
      entry.dispatchEvent(new Event('input',{bubbles:true}));
      panelInput.form.requestSubmit();
    },true);
  }
  function labels() {
    if (command) commandLabels();
    if (trigger && (intro.lang !== document.documentElement.lang || !intro.children.length)) {
      intro.lang = document.documentElement.lang;
      examples();
      document.getElementById('m-add-task').setAttribute('aria-label',t('New task','新建任务'));
    }
    const prompt = t('What’s on your mind?','今天想做些什么？');
    if (trigger) trigger.querySelector('span').textContent = prompt;
    panelInput.placeholder = draft.length ? t('Adjust this draft…','继续调整安排…') : trigger ? prompt : defaultPrompt;
  }
  labels();
  window.addEventListener('daily-space-locale-changed',labels);
  // Stay inside the original tap. WebKit needs a user gesture to show the keyboard.
  trigger?.addEventListener('click', () => {
    if (valid() && open() !== false) panelInput.focus({preventScroll:true});
  });
  // Bound tab history. At the limit stop undoing, never turn an edit into a deletion.
  function snapshot(item, depth=0) {
    const copy={type:item.type,record:item.record,task:item.task};
    if (item.before) {
      if (depth<4) copy.before=snapshot(item.before,depth+1);
      else copy.stop=true;
    }
    return copy;
  }
  function saveReceipt(items) {
    receipt = items;
    receiptBase = base;
    try {
      sessionStorage.removeItem(receiptKey);
      if (items.length) sessionStorage.setItem(receiptKey, JSON.stringify({identity,device,items,base}));
    } catch (_) { /* Undo remains available on this page. */ }
  }
  function reset() {
    draftRoute=receiptRoute=null;
    identity = owner();
    panelInput.value = '';
    draft = [];
    editing = -1;
    box.remove();
    box.replaceChildren();
    saveReceipt([]);
    labels();
  }
  function read(key) {
    const raw = localStorage.getItem(key);
    const state = raw === null ? {} : JSON.parse(raw);
    if (!state || Array.isArray(state) || typeof state !== 'object') throw Error('Invalid workspace');
    return {raw,state};
  }
  function amountError(value) {
    if (!(value > 0)) return t('Enter a positive amount.', '金额必须大于 0。');
    return value > 1e12 ? t('Amount is too large.', '金额过大。') : '';
  }
  function validate(a) {
    if (!a.text.trim()) return t('Enter some text first.', '请填写内容。');
    if (a.text.length > (a.type===note ? 2000 : a.type===expense ? 120 : 200)) return t('Shorten this entry.', '请缩短内容。');
    if (a.type === note) return '';
    if (!ledger.validDate(a.date)) return t('Choose a date.', '请选择日期。');
    if (a.type === event) {
      if (!workspace.time(a.startTime)) return t('Choose a time.', '请补充具体时间。');
      if (a.endTime && (!workspace.time(a.endTime) || a.endTime <= a.startTime)) return t('End must follow start.', '结束时间需晚于开始时间。');
    } else {
      const error = amountError(a.amount);
      if (error) return error;
      if (!a.category.trim()) return t('Enter a category.', '请填写分类。');
      if (!/^[A-Z]{3}$/.test(a.currency)) return t('Enter a currency code such as MYR.', '请填写三位币种代码，如 MYR。');
      if (a.currency !== base && !(a.fxRate > 0 && a.fxRate <= 1e6)) return t('Enter the rate to ','请填写换算汇率 → ') + base;
    }
    return '';
  }
  function summary(a) {
    if (a.type === note) return t('Notes','笔记');
    if (a.type === event) return [t('Calendar','日历'),a.date,a.startTime,a.endTime].filter(Boolean).join(' · ');
    return [a.date,a.category,a.currency + ' ' + Number(a.amount).toFixed(2),
      a.currency !== base && a.fxRate ? '× ' + a.fxRate + ' → ' + base : ''].filter(Boolean).join(' · ');
  }
  function draftUpdate(detail) {
    return t('Draft updated, not saved · ', '草稿已调整，尚未保存 · ') + detail;
  }
  function editor(a,index) {
    const next = {...a};
    function field(key,label,type='text',length=200) {
      const wrapper = el('label',label);
      const f = el('input');
      f.type = type;
      f.name = key;
      f.maxLength = length;
      if (type === 'number') { f.step = 'any'; f.inputMode = 'decimal'; }
      f.value = next[key] ?? '';
      f.oninput = () => {
        next[key] = type === 'number' ? f.valueAsNumber : f.value.trim();
        if (key === 'currency') {
          next.currency = next.currency.toUpperCase();
          next.fxRate = null;
          rate.value = '';
          rate.parentElement.hidden = next.currency === base;
        }
      };
      wrapper.append(f);
      box.append(wrapper);
      return f;
    }
    let rate;
    field('text',t('Content','内容'),'text',a.type === expense ? 120 : a.type === note ? 2000 : 200);
    if (a.type !== note) field('date',t('Date','日期'),'date');
    if (a.type === event) {
      field('startTime',t('Start','开始时间'),'time');
      field('endTime',t('End (optional)','结束时间（可选）'),'time');
    }
    if (a.type === expense) {
      field('amount',t('Amount','金额'),'number');
      field('category',t('Category','分类'),'text',40);
      field('currency',t('Currency','币种'),'text',3);
      rate = field('fxRate',t('Rate to ','汇率 → ') + base,'number');
      rate.parentElement.hidden = next.currency === base;
    }
    // Rendering replaces the editor. Resume at this entry, or its nearest neighbour.
    function finishEdit(message) {
      render(message);
      const edits = box.querySelectorAll('.home-entry button');
      const target = edits[Math.min(index, edits.length - 1)] || panelInput;
      target.focus({preventScroll:true});
      if (target !== panelInput) target.scrollIntoView({block:'nearest'});
    }
    box.append(button(t('Remove','移除'),()=>{
      draft.splice(index,1);
      finishEdit(t('Removed from draft.','已从草稿移除。'));
    }),button(t('Cancel','取消'),()=>finishEdit()),button(t('Apply to draft','应用到草稿'),()=>{
      const error = validate(next);
      if (error) { feedback.textContent = error; return; }
      draft[index] = next;
      finishEdit(draftUpdate(summary(next)));
    },'draft-apply'));
  }
  function render(info='', edit=-1) {
    editing = edit;
    labels();
    box.replaceChildren();
    feedback.textContent = info;
    messages.append(box);
    if (draft.length) {
      clear.hidden = false;
      if (edit >= 0) editor(draft[edit],edit);
      else {
        box.append(el('strong',t('Review changes','请确认以下安排') + ' · ' + draft.length));
        draft.forEach((a,i)=>{
          const row = el('div','','home-entry');
          const detail = el('div');
          detail.append(el('small',summary(a)),el('div',a.text));
          const warning = validate(a);
          if (warning) detail.append(el('small',warning,'home-warning'));
          const editButton = button(t('Edit','编辑'),()=>render('',i));
          editButton.setAttribute('aria-label',t('Edit ','编辑')+a.text);
          row.append(detail,editButton);
          box.append(row);
        });
        box.append(button(t('Cancel','取消'),()=>{ router.record(draftRoute,{result:'cancelled'}); draft=[]; render(t('Cancelled.','已取消，未保存。')); }),
          button(t('Confirm all','确认全部执行'),()=>apply(false),'home-commit'));
      }
    } else if (receipt.length) {
      clear.hidden = false;
      box.append(button(receipt.length===1 ? t('Undo','撤销') : t('Undo last batch','撤销上次操作'),()=>apply(true),'home-undo'));
    }
    box.append(feedback);
    box.querySelector('input')?.focus({preventScroll:true});
    messages.scrollTop = Math.max(0,Math.min(messages.scrollHeight-messages.clientHeight, box.offsetTop-messages.offsetTop));
  }
  // Compare the inserted rows, never replace an entire ledger with an old snapshot.
  function apply(undo, bubble, previous) {
    const items = undo ? receipt : draft;
    if (!items.length || !valid()) return;
    const baseline = {}, payload = {}, created = [], domains = [];
    const operation = undo ? receiptRoute : draftRoute;
    const conflict = () => { router.record(operation,{result:'conflict'}); (bubble || feedback).textContent = t('Record changed. Nothing was written.', '记录已变更，未执行任何修改。'); };
    for (const [type,[key,field,domain]] of stores) {
      const group = items.filter(item=>item.type===type);
      if (!group.length) continue;
      const {raw,state} = read(key);
      baseline[key] = raw;
      if (field in state && !Array.isArray(state[field])) return conflict();
      const rows = state[field] ??= [];
      const book = type === expense && ledger.normalizeState({...state,records:[]});
      if (book && book.baseCurrency !== (undo ? receiptBase : base)) return conflict();
      // Stage the companion task here so calendar navigation never creates
      // an untracked second write outside the undo boundary.
      const tasks = type === event && read('todo-app-v2');
      if (tasks) {
        baseline['todo-app-v2'] = tasks.raw;
        if (!undo && !('todos' in tasks.state)) tasks.state.todos = [];
        if (!Array.isArray(tasks.state.todos)) return conflict();
      }
      for (const a of group) {
        const prior = undo ? a : previous;
        let index = 0, taskIndex = 0;
        if (prior) {
          const a = prior;
          const matches = rows.filter(row=>row.id===a.record.id);
          if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(a.record)) return conflict();
          if (tasks) {
            const linked = tasks.state.todos.filter(item=>item.id===a.record.linkedTodoId || item.sourceReminderId===a.record.id);
            if (linked.length!==1 || JSON.stringify(linked[0])!==JSON.stringify(a.task)) return conflict();
            taskIndex = tasks.state.todos.indexOf(linked[0]);
            tasks.state.todos.splice(taskIndex,1);
          }
          index = rows.indexOf(matches[0]);
          rows.splice(index,1);
          if (undo) {
            if (a.before) {
              rows.splice(index,0,a.before.record);
              if (tasks) tasks.state.todos.splice(taskIndex,0,a.before.task);
              if (!a.before.stop) created.push(a.before);
            }
            continue;
          }
        }
        const problem = validate(a);
        if (problem) return render(problem,draft.indexOf(a));
        const id = previous?.record.id || ledger.uid('home');
        let record, task;
        if (type === note) {
          record = notes.upsert(state,{id,body:a.text,createdAt:previous?.record.createdAt}).notes[0];
        } else if (type === expense) {
          record = ledger.normalizeRecord({...a,id,note:a.text,scope:'personal'},book);
          state.baseCurrency = base;
          state.people ??= book.people;
          state.selfPersonId ??= book.selfPersonId;
        } else {
          if (rows.length>=1000 || tasks.state.todos.length>=1000) throw Error('Calendar full');
          task = {...window.DailySpaceTaskFields.fields({createdAt:Date.now(),sourceReminderId:id}),
            id:previous?.task.id || ledger.uid('linked'),text:a.text,completed:false,dueDate:a.date,dueTime:a.startTime,categoryId:null,repeat:null};
          if (previous) task = {...previous.task,text:a.text,dueDate:a.date,dueTime:a.startTime};
          tasks.state.todos.splice(taskIndex,0,task);
          record = {id,remindAt:null,date:a.date,text:a.text,startTime:a.startTime,endTime:a.endTime || null,
            priority:a.priority || 'medium',linkedTodoId:task.id,externalEventId:null};
          state.selectedDate ??= a.date;
        }
        state.version ??= type===expense ? 2 : 1;
        rows.splice(index,0,record);
        const item = {type,record,task};
        if (previous) item.before = snapshot(previous);
        created.push(item);
      }
      if (tasks) {
        domains.push('todo');
        payload['todo-app-v2'] = JSON.stringify(tasks.state);
      }
      domains.push(domain);
      payload[key] = JSON.stringify(state);
    }
    if (!valid() || !domains.length) return;
    if (!undo && !previous && (!operation || operation.intent.access==='read' ||
        (operation.route==='local_rule' && domains.some(domain=>!operation.allowedSources.includes(domain))))) return conflict();
    workspace.apply({baseline,payload},localStorage);
    if (!valid()) return;
    if (Object.keys(payload).some(key=>localStorage.getItem(key)!==payload[key])) {
      (bubble || feedback).textContent=t('Check the record. Save could not be verified.', '无法核实保存结果，请检查原记录。');
      return;
    }
    const result = undo ? (created.length ? t('Previous value restored.','已恢复修改前的内容。') : t('Undone.','已撤销本次操作。')) :
      (previous ? t('Updated','已更新') : t('Saved','已保存')) + ' · ' +
      draft.map(a=>a.type===expense ? summary(a) : a.text+' '+summary(a)).join(' / ');
    if (!undo) receiptRoute=operation;
    router.record(operation,{calls:[undo?'undo':'write'],result:undo?'undone':'applied'});
    draft = [];
    saveReceipt(created);
    if (bubble) bubble.textContent=result; else append('assistant',result);
    // Conversation may be sent to a model later. Keep private record text out.
    remember(undo?t('Undo','撤销'):t('Save','保存'),undo ? result : t('Saved items: ','已保存条目数 ') + created.length);
    render();
    window.dispatchEvent(new CustomEvent('daily-space-agent-data-updated',{detail:{domains}}));
  }
  const quick = text=>window.DailySpaceQuickTask.parse(text);
  // A daily total needs the full personal ledger, not the truncated model context.
  // Never add this private answer to the conversation sent on a later turn.
  function spendingTotal(date) {
    try {
      const {state} = read(ledger.STORAGE_KEY);
      const book = ledger.normalizeState(state);
      if (state.records != null && (!Array.isArray(state.records) || state.records.length !== book.records.length)) throw Error();
      const rows = ledger.personalRecords(book.records).filter(item=>item.date===date);
      const sum = rows.reduce((value,item)=>value+ledger.baseAmount(item),0);
      if (!Number.isFinite(sum)) throw Error();
      return date + t(' · Personal spending · ', ' · 个人支出 · ') + ledger.formatAmount(book,sum);
    } catch {
      return t('Could not verify the total. Check Tally.', '无法核实合计，请检查账本。');
    }
  }
  // Explicit offline capture only. Never invent an FX rate or resolve an ambiguous date.
  function simpleExpense(message) {
    // A trailing category belongs to this single expense, not a second command.
    const entry = message.trim().replace(/[。!！]$/,'').match(/^(?:请)?(?:帮我)?(昨天|今天)?\s*(?:记账|记一笔|记支出|记录支出|log expense)\s*(\d+(?:\.\d{1,2})?)\s*(CNY|RMB|人民币|元|MYR|RM|USD|SGD|HKD|EUR|JPY|GBP)?(?:\s*[,，]\s*分类(?:为|是)?\s*[:：]?\s*([\p{L}]{1,40}))?$/iu);
    if (!entry) return null;
    const [,when,amount,unit,category]=entry;
    if (category && /再记|记账|提醒|添加|删除|撤销|取消|改成|改为|然后|顺便|不要|不对|别记|再加|并且/.test(category)) return null;
    const code=unit?.toUpperCase();
    const currency=({元:'CNY',人民币:'CNY',RMB:'CNY',RM:'MYR'})[code]||code;
    let date=window.DailySpaceAgentData.todayIso();
    if (when==='昨天') {
      const day=new Date();
      day.setDate(day.getDate()-1);
      date=[day.getFullYear(),day.getMonth()+1,day.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
    }
    const review=Boolean(category && !/^(餐饮|交通|购物|娱乐|住宿|旅行|医疗|教育|其他|日用|生活|住房|通讯|运动|咖啡|food|transport|shopping|other)$/i.test(category));
    return {type:expense,amount:Number(amount),currency,date,category:category||t('Other','其他'),note:'',review};
  }
  function appointment(part) {
    const meeting = window.DailySpaceAgentSources.appointment(part, window.DailySpaceAgentData.todayIso());
    if (!meeting) return null;
    const {undated, ...row} = meeting;
    const now = new Date();
    const minutes = now.getHours()*60 + now.getMinutes();
    const [h,m] = row.startTime.split(':').map(Number);
    return {...row, review:undated && h*60+m < minutes};
  }
  function local(message) {
    const meal = message.trim().match(/^(breakfast|lunch|dinner|coffee)\s+(\d+(?:\.\d{1,2})?)\s+(CNY|USD|MYR|SGD|HKD|EUR|JPY|GBP)$/i);
    if (meal) message = meal[1]+' spent '+meal[3]+' '+meal[2];
    const entry=simpleExpense(message);
    if (entry) return [entry];
    const parts = message.replace(/[。!！]$/,'').split(/[，,；;\n]/).map(s=>s.trim()).filter(Boolean);
    if (!parts.length || parts.length>16) return [];
    const rows = [];
    for (const part of parts) {
      const calendar = part.match(/^(?:请)?(?:帮我)?(?:把|将)\s*(.+?)(?:放到|放进|加到|加入|添加到|安排到|写入)日历(?:里|中)?$/);
      const memo = part.match(/^(?:顺便|帮我)?(?:记一下|记笔记|笔记[:：]|note[: ])\s*(.+)$/i);
      const cost = part.match(/^(?:今天)?(.{0,60}?)(?:花了?|消费|支付|spent)\s*(RM|MYR|CNY|USD|SGD|HKD|EUR|JPY|GBP|CN¥)?\s*(\d+(?:\.\d+)?)\s*(元|人民币|马币|美元)?$/i);
      const dated = part.match(/^(昨天|今天)\s*(?:添加|记录)\s*(\d+(?:\.\d{1,2})?)\s*(CNY|人民币|元|MYR|RM|USD|SGD|HKD|EUR|JPY|GBP)\s*记账$/i);
      const simple = simpleExpense(part);
      if (simple) {
        rows.push(simple);
      } else if (dated) {
        const day = new Date();
        if (dated[1] === '昨天') day.setDate(day.getDate()-1);
        const date = [day.getFullYear(),day.getMonth()+1,day.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
        const code = dated[3].toUpperCase();
        rows.push({type:expense,amount:Number(dated[2]),currency:({元:'CNY',人民币:'CNY',RM:'MYR'})[code]||code,
          date,category:t('Other','其他'),note:''});
      } else if (memo) rows.push({type:note,body:memo[1]});
      else if (cost && !/昨天|明天|上周|上月|分账|转账|yesterday|split/i.test(cost[1])) {
        const code = (cost[2]||'').toUpperCase();
        const currency = ({RM:'MYR','CN¥':'CNY'})[code] || code || ({元:'CNY',人民币:'CNY',马币:'MYR',美元:'USD'})[cost[4]];
        rows.push({type:expense,amount:Number(cost[3]),currency,date:window.DailySpaceAgentData.todayIso(),
          review: Boolean(cost[2] && cost[4]) || !/^(?:我|我今天|我刚才|刚才|早饭|午饭|晚饭|早餐|午餐|晚餐|咖啡|打车|购物|餐饮|交通|i|breakfast|lunch|dinner|coffee)?$/i.test(cost[1].trim()),
          category:/饭|餐|咖啡|breakfast|lunch|dinner|coffee/i.test(cost[1])?t('Food','餐饮'):t('Other','其他'),note:cost[1].trim()});
      } else if (calendar || /提醒我|remind me/i.test(part)) {
        const parsed = quick(calendar ? calendar[1] : part);
        if (!parsed?.dueDate || parsed.repeat) return [];
        rows.push({type:event,review:!calendar,date:parsed.dueDate,startTime:parsed.dueTime,text:calendar ? parsed.text.trim().replace(/^的\s*/,'') : parsed.text.replace(/提醒我|remind me( to)?/i,'').trim()});
      } else {
        const meeting = appointment(part);
        if (!meeting) return [];
        rows.push(meeting);
      }
    }
    return rows;
  }
  function direct(item,bubble,previous) {
    draft=[item];
    try { apply(false,bubble,previous); }
    catch (_) {
      bubble.textContent=t('Could not verify the change. Check the record before retrying.','无法核实保存结果，请先检查原记录。');
    } finally {
      draft=[];
      labels();
    }
  }
  function propose(actions,bubble,command,decision) {
    if (!actions.some(a=>stores.has(a.type) && a.scope!=='shared')) return false;
    if (!valid()) return true;
    if (actions.some(a=>!stores.has(a.type) || a.scope==='shared') || actions.length>16) {
      bubble.textContent=t('Send personal entries separately. Nothing changed.','请将个人记账、日程和笔记与其他操作分开发送，尚未写入。');
      return true;
    }
    draftRoute=decision;
    base = actions.some(a=>a.type===expense) ? ledger.readState().baseCurrency : undefined;
    draft = actions.map(a=>{
      if (a.type===note) return {type:note,text:a.body};
      if (a.type===event) return {...a,startTime:a.startTime||'',endTime:a.endTime||''};
      return {type:expense,date:a.date,category:a.category,text:a.note||a.category,amount:a.amount,
        currency:a.currency||base,fxRate:null};
    });
    // Only the deterministic parser can supply a command. Model output stays reviewable.
    if (command && decision?.route==='local_rule' && decision.intent.access==='write' &&
        !decision.requiresConfirmation && draft.length===1 && !actions[0].review && !validate(draft[0]) &&
        !/[?？]|不要|不用|取消|别记|别帮|无需|不想|不需要|未支付|假设|如果|假如|是否|多少|查询|统计|总结|没有|没花|上周|前天|上个月|上月|分账|转账|收入|退款|\b(?:if|not|never|how|what|why|did|last)\b/i.test(command)) {
      const item=draft[0];
      const last=receipt.length===1 && receipt[0];
      const row=last?.record;
      const same=last?.type===item.type && (item.type===expense
        ? row.amount===item.amount && row.currency===item.currency && row.date===item.date && row.note===item.text
        : item.type===note ? row.body===item.text
        : row.text===item.text && row.date===item.date && row.startTime===item.startTime);
      if (!same) {
        direct(item,bubble);
        return true;
      }
      bubble.textContent=t('Same as the last entry. Save another?','与上一条相同，再记一条吗？');
      render();
      return true;
    }
    bubble.textContent = t('Draft only · edit before confirming.','已整理成草稿，确认前可修改。');
    render();
    return true;
  }
  function follow(message,bubble,decision) {
    const saved = !draft.length;
    const previous = saved && receipt.length===1 && receipt[0];
    if (saved && !previous) return false;
    if (saved && /[?？]/.test(message)) return false;
    if (saved && /^(?:撤销|撤回|undo)$/i.test(message)) {
      apply(true,bubble);
      return true;
    }
    if (editing>=0) {
      bubble.textContent = t('Apply or cancel the draft edit first.','请先应用到草稿，或取消本次编辑。');
      return true;
    }
    const parsed = quick(message);
    const row=previous?.record;
    const items=saved ? [{...row,type:previous.type,text:row.body||row.note||row.text}] : draft;
    const one = type => items.filter(a=>a.type===type).length===1 && items.find(a=>a.type===type);
    const reminder = one(event), cost = one(expense), memo = one(note);
    const amount = message.match(/^(?:把)?(?:金额|支出|午饭|费用|amount)\s*(?:改成|改为|改到|to)\s*(-?\d+(?:\.\d+)?)$/i);
    const text = message.match(/^(笔记|日程|分类|note|category)\s*(?:改成|改为|to)\s*(.+)$/i);
    const both=message.match(/^(?:不对[，, ]*)?(?:是|金额改成|金额改为)\s*(-?\d+(?:\.\d+)?)\s*(?:元)?[，, ]+(?:分类)?改(?:成|为)\s*([^，,。！？?]{1,40})$/);
    const categoryOnly=message.match(/^(?:(?:把)?(?:刚才|上)(?:那|这|一)笔(?:的分类)?)?改(?:成|为)\s*([\p{L} ]{1,40})$/u);
    let change;
    if (cost && categoryOnly && !parsed?.dueTime && !parsed?.dueDate) {
      cost.category=categoryOnly[1].trim();
      change=summary(cost);
    } else if (reminder && parsed && /^(?:(?:时间|提醒|日程|把时间)\s*)?(?:改到|改成|改为|换到|move to|change to)$/i.test(parsed.text) && (parsed.dueTime||parsed.dueDate)) {
      const old = reminder.startTime;
      let time = parsed.dueTime;
      if (time && old >= '12:00' && Number(time.slice(0,2))<12 && /^[^0-9]*[一二三四五六七八九十]点$/.test(message) && !/上午|早上|凌晨/.test(message))
        time = String(Number(time.slice(0,2))+12)+time.slice(2);
      if (time) reminder.startTime=time;
      if (parsed.dueDate) reminder.date=parsed.dueDate;
      change = summary(reminder);
    } else if (cost && (amount || both)) {
      const value = Number((amount || both)[1]);
      const error = amountError(value);
      if (error) {
        bubble.textContent = error + t(' Amount unchanged.', '已保留原金额。');
        render();
        return true;
      }
      cost.amount = value;
      if (both) cost.category=both[2].trim();
      change = summary(cost);
    } else if (text) {
      const category = /分类|category/i.test(text[1]);
      const a = category ? cost : text[1]==='日程' ? reminder : memo;
      if (a && text[2].length <= (category?40:a===memo?2000:200)) {
        a[category?'category':'text']=text[2];
        change=text[2];
      }
    }
    if (saved) {
      if (!change) {
        if (!amount && !both && !text && !categoryOnly) return false;
        bubble.textContent=t('Which entry should I change?', '要改哪一条？请补充记录信息。');
        return true;
      }
      const error=validate(items[0]);
      if (error) { bubble.textContent=error; return true; }
      base=receiptBase;
      draftRoute=decision;
      direct(items[0],bubble,previous);
      return true;
    }
    bubble.textContent = change ? draftUpdate(change) :
      t('Use Edit for a specific item, or say “Move to 17:00”.','可说「改到五点」「金额改为 26」「笔记改成…」，或点对应条目的编辑。');
    render();
    return true;
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(receiptKey));
    if (saved?.identity===identity && Boolean(saved.device)===device && Array.isArray(saved.items) && saved.items.length && saved.items.length<=16 &&
        saved.items.every(a=>stores.has(a?.type)&&a.record?.id)) {
      receipt = saved.items;
      receiptBase = saved.base;
    }
  } catch (_) { /* No valid receipt in this tab. */ }
  function restore() {
    labels();
    if (valid() && (draft.length || receipt.length) && !box.isConnected) render();
  }
  window.addEventListener('pageshow',e=>{if(e.persisted && !valid()) reset();});
  function forgetReceipt() {
    if (!receipt.length) return;
    saveReceipt([]);
    if (!draft.length) box.remove();
  }
  function routingState() {
    return {reviewFirst:document.body.classList.contains('conversation-home'),draft:!!draft.length,receipt:receipt.length===1,
      sources:router.captureSources(draft.length?draft:receipt)};
  }
  return {reset,restore,follow,propose,local,spendingTotal,forgetReceipt,routingState};
};
