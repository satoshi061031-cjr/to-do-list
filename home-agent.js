/* Mobile home only. Drafts stay in memory; the last receipt lives in this tab. */
window.mountHomeAgent = function ({t, owner, usable, open, send, panelInput, messages, append, clear, remember}) {
  const ledger = window.DailySpaceTallyCore, notes = window.DailySpaceNotesCore;
  const workspace = window.DailySpaceWorkspaceCore;
  const expense = 'tally_add_expense', event = 'calendar_add_reminder', note = 'note_add';
  const stores = new Map([
    [expense, [ledger.STORAGE_KEY, 'records', 'tally']],
    [event, ['calendar-app-v1', 'reminders', 'calendar']],
    [note, [notes.KEY, 'notes', 'notes']],
  ]);
  const bar = document.querySelector('#home-chat'), input = bar.querySelector('input');
  window.DailySpaceDialogHistory.fitViewport(bar);
  const receiptKey = 'ghostly-home-receipt-v1';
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
  function labels() {
    input.placeholder = t('Tell ghostly…','告诉 ghostly…');
    input.setAttribute('aria-label',input.placeholder);
    bar.querySelector('[type=submit]').setAttribute('aria-label',t('Send','发送'));
    panelInput.placeholder = draft.length ? t('Adjust this draft…','继续调整安排…') : input.placeholder;
  }
  labels();
  window.addEventListener('daily-space-locale-changed',labels);
  bar.addEventListener('submit',e => {
    e.preventDefault();
    if (bar.querySelector('[type=submit]').disabled) return;
    const message = input.value.trim();
    if (!valid() || !message || open() === false) return;
    input.value = '';
    send(message);
  });
  function saveReceipt(items) {
    receipt = items;
    receiptBase = base;
    try {
      sessionStorage.removeItem(receiptKey);
      if (items.length) sessionStorage.setItem(receiptKey, JSON.stringify({identity,items,base}));
    } catch (_) { /* Undo remains available on this page. */ }
  }
  function reset() {
    identity = owner();
    input.value = '';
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
    box.append(button(t('Remove','移除'),()=>{
      draft.splice(index,1);
      render(t('Removed from draft.','已从草稿移除。'));
    }),button(t('Cancel','取消'),()=>render()),button(t('Save','保存'),()=>{
      const error = validate(next);
      if (error) { feedback.textContent = error; return; }
      draft[index] = next;
      render(t('Updated · ','已调整 · ') + summary(next));
    },'home-commit'));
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
        box.append(button(t('Cancel','取消'),()=>{ draft=[]; render(t('Cancelled.','已取消，未保存。')); }),
          button(t('Confirm all','确认全部执行'),()=>apply(false),'home-commit'));
      }
    } else if (receipt.length) {
      clear.hidden = false;
      box.append(button(t('Undo last batch','撤销上次操作'),()=>apply(true),'home-undo'));
    }
    box.append(feedback);
    box.querySelector('input')?.focus({preventScroll:true});
    messages.scrollTop = Math.max(0,Math.min(messages.scrollHeight-messages.clientHeight, box.offsetTop-messages.offsetTop));
  }
  // Compare the inserted rows, never replace an entire ledger with an old snapshot.
  function apply(undo) {
    const items = undo ? receipt : draft;
    if (!items.length || !valid()) return;
    const baseline = {}, payload = {}, created = [], domains = [];
    const conflict = () => { feedback.textContent = t('Record changed. Nothing was written.', '记录已变更，未执行任何修改。'); };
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
        if (undo) {
          const matches = rows.filter(row=>row.id===a.record.id);
          if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(a.record)) return conflict();
          if (tasks) {
            const linked = tasks.state.todos.filter(item=>item.id===a.record.linkedTodoId || item.sourceReminderId===a.record.id);
            if (linked.length!==1 || JSON.stringify(linked[0])!==JSON.stringify(a.task)) return conflict();
            tasks.state.todos.splice(tasks.state.todos.indexOf(linked[0]),1);
          }
          rows.splice(rows.indexOf(matches[0]),1);
          continue;
        }
        const problem = validate(a);
        if (problem) return render(problem,draft.indexOf(a));
        const id = ledger.uid('home');
        let record, task;
        if (type === note) {
          record = notes.upsert(state,{id,body:a.text}).notes[0];
        } else if (type === expense) {
          record = ledger.normalizeRecord({...a,id,note:a.text,scope:'personal'},book);
          state.baseCurrency = base;
          state.people ??= book.people;
          state.selfPersonId ??= book.selfPersonId;
        } else {
          if (rows.length>=1000 || tasks.state.todos.length>=1000) throw Error('Calendar full');
          task = {...window.DailySpaceTaskFields.fields({createdAt:Date.now(),sourceReminderId:id}),
            id:ledger.uid('linked'),text:a.text,completed:false,dueDate:a.date,dueTime:a.startTime,categoryId:null,repeat:null};
          tasks.state.todos.unshift(task);
          record = {id,remindAt:null,date:a.date,text:a.text,startTime:a.startTime,endTime:a.endTime || null,
            priority:a.priority || 'medium',linkedTodoId:task.id,externalEventId:null};
          state.selectedDate ??= a.date;
        }
        state.version ??= type===expense ? 2 : 1;
        rows.unshift(record);
        created.push({type,record,task});
      }
      if (tasks) {
        domains.push('todo');
        payload['todo-app-v2'] = JSON.stringify(tasks.state);
      }
      domains.push(domain);
      payload[key] = JSON.stringify(state);
    }
    if (!valid() || !domains.length) return;
    workspace.apply({baseline,payload},localStorage);
    const result = undo ? t('Undone.','已撤销本次操作。') :
      t('Saved','已保存') + ' · ' + draft.map(a=>a.text+' '+summary(a)).join(' / ');
    draft = [];
    saveReceipt(created);
    append('assistant',result);
    // Conversation may be sent to a model later. Keep private record text out.
    remember(undo?t('Undo','撤销'):t('Confirm','确认'),undo ? result : t('Saved items: ','已保存条目数 ') + created.length);
    render();
    window.dispatchEvent(new CustomEvent('daily-space-agent-data-updated',{detail:{domains}}));
  }
  const quick = text=>window.DailySpaceQuickTask.parse(text);
  // Explicit offline capture only. Never invent an FX rate or resolve an ambiguous date.
  function local(message) {
    const parts = message.replace(/[。!！]$/,'').split(/[，,；;\n]/).map(s=>s.trim()).filter(Boolean);
    if (!parts.length || parts.length>16) return [];
    const rows = [];
    for (const part of parts) {
      const calendar = part.match(/^(?:请)?(?:帮我)?(?:把|将)\s*(.+?)(?:放到|放进|加到|加入|添加到|安排到|写入)日历(?:里|中)?$/);
      const memo = part.match(/^(?:顺便|帮我)?(?:记一下|记笔记|笔记[:：]|note[: ])\s*(.+)$/i);
      const cost = part.match(/^(?:今天)?(.{0,60}?)(?:花了?|消费|支付|spent)\s*(RM|MYR|CNY|USD|SGD|HKD|EUR|JPY|GBP|CN¥)?\s*(\d+(?:\.\d+)?)\s*(元|人民币|马币|美元)?$/i);
      if (memo) rows.push({type:note,body:memo[1]});
      else if (cost && !/昨天|明天|上周|上月|分账|转账|yesterday|split/i.test(cost[1])) {
        const code = (cost[2]||'').toUpperCase();
        const currency = ({RM:'MYR','CN¥':'CNY'})[code] || code || ({元:'CNY',人民币:'CNY',马币:'MYR',美元:'USD'})[cost[4]];
        rows.push({type:expense,amount:Number(cost[3]),currency,date:window.DailySpaceAgentData.todayIso(),
          category:/饭|餐|咖啡/.test(cost[1])?t('Food','餐饮'):t('Other','其他'),note:cost[1].trim()});
      } else if (calendar || /提醒我|remind me/i.test(part)) {
        const parsed = quick(calendar ? calendar[1] : part);
        if (!parsed?.dueDate || parsed.repeat) return [];
        rows.push({type:event,date:parsed.dueDate,startTime:parsed.dueTime,text:calendar ? parsed.text.trim().replace(/^的\s*/,'') : parsed.text.replace(/提醒我|remind me( to)?/i,'').trim()});
      } else return [];
    }
    return rows;
  }
  function propose(actions,bubble) {
    if (!actions.some(a=>stores.has(a.type) && a.scope!=='shared')) return false;
    if (!valid()) return true;
    if (actions.some(a=>!stores.has(a.type) || a.scope==='shared') || actions.length>16) {
      bubble.textContent=t('Send personal entries separately. Nothing changed.','请将个人记账、日程和笔记与其他操作分开发送，尚未写入。');
      return true;
    }
    base = ledger.readState().baseCurrency;
    draft = actions.map(a=>{
      if (a.type===note) return {type:note,text:a.body};
      if (a.type===event) return {...a,startTime:a.startTime||'',endTime:a.endTime||''};
      return {type:expense,date:a.date,category:a.category,text:a.note||a.category,amount:a.amount,
        currency:a.currency||base,fxRate:null};
    });
    bubble.textContent = t('Draft only · edit before confirming.','已整理成草稿，确认前可修改。');
    render();
    return true;
  }
  function follow(message,bubble) {
    if (!draft.length) return false;
    if (editing>=0) {
      bubble.textContent = t('Finish editing first.','请先保存或取消行内修改。');
      return true;
    }
    const parsed = quick(message);
    const one = type => draft.filter(a=>a.type===type).length===1 && draft.find(a=>a.type===type);
    const reminder = one(event), cost = one(expense), memo = one(note);
    const amount = message.match(/^(?:把)?(?:金额|支出|午饭|费用|amount)\s*(?:改成|改为|改到|to)\s*(-?\d+(?:\.\d+)?)$/i);
    const text = message.match(/^(笔记|日程|分类|note|category)\s*(?:改成|改为|to)\s*(.+)$/i);
    let change;
    if (reminder && parsed && /^(?:(?:时间|提醒|日程|把时间)\s*)?(?:改到|改成|改为|换到|move to|change to)$/i.test(parsed.text) && (parsed.dueTime||parsed.dueDate)) {
      const old = reminder.startTime;
      let time = parsed.dueTime;
      if (time && old >= '12:00' && Number(time.slice(0,2))<12 && /^[^0-9]*[一二三四五六七八九十]点$/.test(message) && !/上午|早上|凌晨/.test(message))
        time = String(Number(time.slice(0,2))+12)+time.slice(2);
      if (time) reminder.startTime=time;
      if (parsed.dueDate) reminder.date=parsed.dueDate;
      change = summary(reminder);
    } else if (cost && amount) {
      const value = Number(amount[1]);
      const error = amountError(value);
      if (error) {
        bubble.textContent = error + t(' Draft unchanged.', '已保留原金额。');
        render();
        return true;
      }
      cost.amount = value;
      change = summary(cost);
    } else if (text) {
      const category = /分类|category/i.test(text[1]);
      const a = category ? cost : text[1]==='日程' ? reminder : memo;
      if (a && text[2].length <= (category?40:a===memo?2000:200)) {
        a[category?'category':'text']=text[2];
        change=text[2];
      }
    }
    bubble.textContent = change ? t('Updated · ','已调整 · ')+change :
      t('Use Edit for a specific item, or say “Move to 17:00”.','可说「改到五点」「金额改为 26」「笔记改成…」，或点对应条目的编辑。');
    render();
    return true;
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(receiptKey));
    if (saved?.identity===identity && Array.isArray(saved.items) && saved.items.length && saved.items.length<=16 &&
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
  return {reset,restore,follow,propose,local};
};
