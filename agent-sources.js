/** References are derived from the supplied records, never model-generated URLs. */
(function (global) {
  function references(context) {
    const result = [], seen = new Set();
    function add(type, id, label, page, focus, extra) {
      if (typeof id !== 'string' || !id || id.length > 200) return;
      const key = `${type}:${id}`;
      if (seen.has(key)) return;
      seen.add(key);
      const params = Object.entries({ focus, id, ...extra }).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`).join('&');
      result.push({ key, label: String(label || id).slice(0, 100), href: `${page}?${params}` });
    }
    for (const item of context?.todo?.todos || []) add('todo', item.id, item.text, 'todo.html', 'todo');
    for (const item of context?.calendar?.reminders || []) add('reminder', item.id, item.text, 'calendar.html', 'reminder');
    for (const [board, value] of Object.entries(context?.planner?.boards || {})) {
      for (const item of value?.entries || []) add('card', item.id, item.title, 'planner.html', 'card', { board });
    }
    for (const item of context?.tally?.records || []) add('expense', item.id, `${item.date} · ${item.category} · ${item.amount}`, 'tally.html', 'expense');
    for (const item of context?.notes || []) add('note', item.id, item.title, 'notes.html', 'note');
    for (const item of context?.travel?.trips || []) add('trip', item.id, item.name, 'travel.html', 'trip');
    return result;
  }
  function resolve(context, requested) {
    const catalog = new Map(references(context).map(item => [item.key, item]));
    return [...new Set(Array.isArray(requested) ? requested : [])].slice(0, 8).map(key => catalog.get(key)).filter(Boolean);
  }
  // Inspect the original text before parsing. A parser that loses a bad clock
  // must never turn it into a valid all-day entry. Reuse QuickTask's numerals.
  function invalidClock(message) {
    const { number } = global ? global.DailySpaceQuickTask : require('./quick-task');
    if (/(?:^|[^\d])[-−负]\s*[\d零〇一二两三四五六七八九十]+\s*(?:[点時时]|:\s*\d|[ap]\.?m\b)/i.test(message) ||
        /(?:\d\s*:|[点時时])\s*[-−负]\s*[\d零〇一二两三四五六七八九十]/.test(message)) return true;
    const validHour = (hour, period) => hour >= (period && period !== '凌晨' ? 1 : 0) && hour <= (period ? 12 : 23);
    const chinese = /(?:(上午|早上|下午|中午|傍晚|晚上|凌晨|今晚)\s*)?([\d零〇一二两三四五六七八九十]+)\s*[点時时]\s*([\d零〇一二两三四五六七八九十]+)?/gu;
    const withoutWeekday = message.replace(/(?:周|星期|礼拜)[一二三四五六日天]/g,' ');
    for (const [, period, h, m] of withoutWeekday.matchAll(chinese)) {
      const hour = number(h), minute = m ? number(m) : 0;
      if (!validHour(hour,period) || !(minute >= 0 && minute < 60)) return true;
    }
    for (const [,prefix,h,m,s,period] of message.matchAll(/(?:(上午|早上|下午|中午|傍晚|晚上|凌晨|今晚)\s*)?(\d+)\s*:\s*(\d+)(?::(\d+))?\s*([ap]\.?m\b)?/gi)) {
      if (!validHour(+h,period||prefix)) return true;
      if (m.length !== 2 || +m > 59 || (s && (s.length !== 2 || +s > 59))) return true;
    }
    for (const [,h] of message.matchAll(/\bat\s+(\d+)\b(?!\s*:)/gi)) if (+h > 23) return true;
    for (const [,h] of message.matchAll(/(?:^|[^\d:])(\d+)\s*[ap]\.?m\b/gi)) {
      if (+h < 1 || +h > 12) return true;
    }
    return false;
  }

  // Calendar shorthand needs a clear activity and an unambiguous leading clock.
  // Do not promote questions, past-tense reports, ranges or edits to new events.
  function appointment(part, today) {
    const match = part.match(/^((?:今天|明天|后天)?\s*(?:(?:上午|下午|晚上|早上|中午|傍晚|凌晨)\s*[一二三四五六七八九十\d]{1,3}点(?:半|一刻|三刻|[一二三四五六七八九十\d]{1,3}分)?|(?:[01]?\d|2[0-3]):[0-5]\d))\s*(.{1,100})$/u);
    if (!match || /[，,；;\n]/.test(part) || !/^(?:在|去|和|跟|到|与|参加|吃|开会|上课|复习|跑步|健身|见|面试|聚餐|午餐|晚餐)/.test(match[2])) return null;
    const title = match[2];
    if (!/(?:吃饭|吃午饭|午餐|晚餐|聚餐|开会|会议|上课|复习|跑步|健身|见面|面试|约会|打球|喝咖啡)$/.test(title) ||
        /[?？。！!]|[不没别吗呢么]|是否|能否|已经|刚才|取消|删除|推迟|改到|改成|提醒|点|[:：]|之后|以前|明天|今天|后天|周[一二三四五六日天]|然后|再去|顺便/.test(title)) return null;
    const base = new Date(today + 'T12:00:00');
    if (!Number.isFinite(+base) || base.getDate() !== Number(today.slice(-2))) return null;
    const quick = global ? global.DailySpaceQuickTask : require('./quick-task');
    const parsed = quick.parse(match[1] + ' ' + title, base);
    if (!parsed?.dueTime || parsed.text !== title || parsed.repeat) return null;
    return {type:'calendar_add_reminder', text:title, date:parsed.dueDate || today,
      startTime:parsed.dueTime, undated:!parsed.dueDate};
  }

  // Only a self-contained, single personal expense can use the small model
  // prompt. The model supplies a category and description, never a write.
  function expenseHint(text) {
    // Limit prefix recovery to a single explicit personal amount. Never
    // override another ISO code, interpret a split or supply an exchange rate.
    const ringgit = text.match(/^(昨天|昨日|昨晚|今天)?\s*([^\d,;\n]{0,60}?)(?:花了?|消费了?|支付了?|记账|记一笔|spent)\s*(?:RM|MYR)\s*(\d+(?:\.\d{1,2})?)[。!]?$/i);
    if (ringgit && !/昨天|昨晚|前天|明天|后天|周|月|年|日|号|那笔|上一笔|这笔|之前|另外|并且|分账|分摊|转账|退款|预算|汇率|提醒|日历|笔记|记一下|任务|待办|同时|然后|顺便|修改|取消|撤销|删除|不是|yesterday|tomorrow|last|split|shared|refund/i.test(ringgit[2])) {
      return {amount:Number(ringgit[3]),currency:'MYR',offset:ringgit[1]?.startsWith('昨')?-1:0,
        correction:false, explicitRinggit:true};
    }
    if (!/记账|记一笔|记一下|记录支出|登记一下/.test(text) ||
        /^(?:帮我)?记一下|笔记|日历|提醒|任务|待办|记两|分账|分摊|退款|转账|预算|汇率|和上次|那笔|上一笔|[年月周号]|前天|明天|后天|顺便|然后|并且|再帮|同时|另外|[;\n]/.test(text)) return null;
    const amounts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(元|块|人民币|CNY|RMB|MYR|马币|美元|USD|SGD|港币|HKD)/gi)];
    const last = amounts.at(-1);
    if (!last || !/花了?|消费|支付|记账|记一笔|记录支出/.test(text)) return null;
    const correction = amounts.length === 2 && /不是\s*$/.test(text.slice(0,amounts[0].index)) &&
      /^[,\s]*(?:而是|是|实际是)\s*$/.test(text.slice(amounts[0].index+amounts[0][0].length,last.index));
    if (amounts.length > 1 && !correction) return null;
    const unit = last[2].toUpperCase();
    return {amount:Number(last[1]), currency:({元:'CNY',块:'CNY',人民币:'CNY',RMB:'CNY',马币:'MYR',美元:'USD',港币:'HKD'})[unit] || unit,
      offset:/昨天|昨晚|昨日/.test(text) ? -1 : 0, correction};
  }

  function route(message) {
    const text = message.normalize('NFKC').trim();
    const negative = /不(?:要|必|用|想|需要|打算|再|去|在|吃|开会|记|添加|安排|提醒|执行|保存|创建|做|加|改|删|标记)|无需|禁止|暂不|先不|先别|并非|请勿|(?:别|勿)(?:再|帮|给|把|替|去|在|记|加|删|改|安排|提醒|标记|创建|添加)|没(?:有)?(?:花|消费|支付|让|说要|打算)|未支付/;
    const compact = text.replace(/\s/g,'');
    if (negative.test(compact) || /\b(?:don['’]?t|do\s+not|never|not|didn['’]?t)\b/i.test(text)) return {stop:'negative'};
    if (/待定|过几天|某一天|哪天再说|\bsomeday\b|还没(?:有)?(?:确|决|想好|定)|(?:时间|日期|几点|哪天).{0,5}(?:没定|不定|未定|未确定|不确定|不清楚|再说)|\b(?:tbd|time undecided|time unknown)\b/i.test(text)) return {stop:'missing'};
    if (invalidClock(text)) return {stop:'invalid'};
    // Never silently turn a date we cannot resolve into an unbounded search.
    if (modulesFor(text).size && unsupportedRange(text)) return {stop:'missing'};
    const total = text.match(/^(?:请问|帮我查一下)?(昨天|今天|前天)(?:我|的)?(?:一共|总共)?(?:花了?|消费了?|支出了?)(?:多少(?:钱|元)?)[?。]?$/);
    if (total) return {readOnly:true, totalOffset:({今天:0,昨天:-1,前天:-2})[total[1]]};
    if (/\?|(?:吗|呢|么)[。!]?$|是否|多少钱|花了多少|^(?:请问|怎么|如何|为什么|查询|统计)|^(?:how|what|when|where|who|why|did)\b/i.test(text)) return {readOnly:true};
    // A hypothetical local example may be previewed, never auto-applied.
    if (/^(?:如果|假如|假设|if\b)/i.test(text)) return {readOnly:true, preview:true};
    const expense = expenseHint(text);
    if (compact.includes('不是') && (!expense?.correction || compact.indexOf('不是')!==compact.lastIndexOf('不是'))) return {stop:'negative'};
    // An existing entry needs its original context, never the extraction prompt.
    // A cancellation is not permission to delete a record. A standalone undo
    // still goes to the receipt handler.
    if (expense || /记账|记一笔|记支出|花了|消费|支出|账单|流水|那笔|这笔|金额|费用/.test(compact)) {
      if (/取消|撤销|撤回|作废/.test(compact)) return {stop:'cancel'};
      if (/删|去掉|移除|抹掉/.test(compact)) return {onlyAction:'tally_delete_expense'};
      if (/修改|改成|改为|改到|更改|调整|更正|改一下/.test(compact)) return {onlyAction:'tally_update_expense'};
    }
    return expense ? {expense} : {};
  }
  function matchesExpense(hint, actions, today) {
    const [row] = actions;
    const expected = new Date(today + 'T00:00:00Z');
    expected.setUTCDate(expected.getUTCDate()+hint.offset);
    return actions.length === 1 && row?.type === 'tally_add_expense' && row.scope !== 'shared' &&
      row.amount > 0 && row.amount === hint.amount && row.currency === hint.currency &&
      Number.isFinite(+expected) && row.date === expected.toISOString().slice(0,10);
  }
  // Use exactly the same scope and field allowlist before the browser POST
  // and at the model boundary (including requests from older clients).
  function modulesFor(message) {
    const modules = new Set();
    if (/任务|待办|清单|收集箱|逾期|完成情况|安排|计划|要做|\b(tasks?|to-?dos?|inbox|plan|overdue)\b/i.test(message)) modules.add('todo');
    if (/日历|日程|提醒|安排|会议|预约|有空|空档|\b(calendar|reminders?|remind|schedule|meetings?|plan)\b/i.test(message)) modules.add('calendar');
    if (/记账|账本|账单|分账|消费|支出|开销|预算|花[费了多]|分摊|流水|\b(tally|budget|expenses?|spend|spent|spending|split)\b/i.test(message)) modules.add('tally');
    if (/项目|看板|卡片|\b(projects?|boards?|cards?|planner)\b/i.test(message)) modules.add('planner');
    if (/笔记|速记|资料|来源|\b(?:notes?|sources?)\b/i.test(message)) modules.add('notes');
    return modules;
  }

  const followUp = /^(?:继续|刚才|那|还有|上面|前面|它|这[个些条笔]|改[成为到]|再[看说给]|接着|换成)|(?:前天|昨天|明天|今天|后天)呢|\b(continue|what about|how about|that one|those|tell me more|instead)\b/i;
  function ledgerFor(message) {
    if (!/分账|分摊|共享账本|\b(shared|split)\b/i.test(message)) return 'personal';
    const personal = /(?<![几两一二三四五六七八九十\d])个人|私人|\bpersonal\b/i;
    const combine = /对比|比较|合并|合计|和|与|及|、|以及|\b(and|both|compare|combined|vs)\b/i;
    return personal.test(message) && combine.test(message) ? 'both' : 'shared';
  }

  // Never skip over a local or legacy turn to recover an older cloud topic.
  // Only a follow-up itself may depend on one more contiguous antecedent.
  function previous(history) {
    const turns = [];
    if (Array.isArray(history)) for (const turn of history.slice(-2).reverse()) {
      if (!shareable(turn) || turn.localOnly !== false ||
          typeof turn.question !== 'string' || typeof turn.answer !== 'string') break;
      const {question,answer} = turn;
      const topics = modulesFor(question);
      // Selections can change between turns. Never replay their former contents.
      if (topics.has('planner') || topics.has('notes')) return [];
      turns.unshift({question,answer,localOnly:false});
      if (topics.size || !followUp.test(question)) break;
    }
    return turns;
  }

  function scope(message, history, page) {
    const plan = route(message);
    if (plan.stop || plan.expense) return {modules:new Set(), turns:[], message:''};
    const modules = modulesFor(message);
    if (plan.onlyAction) modules.add('tally');
    if (!modules.size && /这些|这里|这页|这一页|上面|\b(this page|these items)\b/i.test(message) &&
        ['todo','tally','calendar','planner','notes'].includes(page)) modules.add(page);
    // Self-contained additions do not need existing records or previous turns.
    if (!plan.onlyAction && /^(?:请)?(?:帮我)?(?:新增|添加|创建|记一笔|记账|提醒我|记一下)|^(?:add|create|log|remind me)\b/i.test(message)
        && !/修改|删除|已有|冲突|空档|根据|分账|看板|项目|上次|刚才|[?？]|\b(from|existing|split|board|project)\b/i.test(message))
      return {modules:new Set(),turns:[],message};
    // A board's task cards are the project source. Never join the global list.
    if (modules.has('planner')) modules.delete('todo');
    const turns = followUp.test(message) ? previous(history) : [];
    let ledger = ledgerFor(message);
    if (turns.length) {
      const prior = turns[0].question;
      const topics = modulesFor(prior);
      const implicit = modules.size === 0;
      if (implicit) {
        for (const key of topics) modules.add(key);
        if (topics.has('tally') && !/个人|私人|\bpersonal\b/i.test(message)) ledger = ledgerFor(prior);
      }
      // A multi-domain answer cannot be safely split to serve a narrower query.
      if (topics.size !== modules.size || [...topics].some(key=>!modules.has(key)) ||
          (topics.has('tally') && ledger !== ledgerFor(prior))) turns.length = 0;
    }
    return {modules,turns,message,ledger};
  }

  const shareable = row => row && typeof row === 'object' && !row.localOnly && row.visibility !== 'local-only';
  const list = rows => Array.isArray(rows) ? rows.filter(shareable) : [];
  // Planner Bridge uses an exact projection. A duplicate ID or a hidden
  // ancestor must not silently select a different card.
  function plannerCardTitle(data, boardId, cardId) {
    const visible = item => shareable(item) && !item.private && item.visibility!=='private' && !item.teamId && !item.workspaceId;
    const unique = (rows,id) => {
      const matches = Array.isArray(rows) ? rows.filter(row=>row?.id===id) : [];
      return matches.length===1 && visible(matches[0]) ? matches[0] : null;
    };
    if (!visible(data) || !unique(data.planners,boardId) || !visible(data.boards) ||
        !Object.hasOwn(data.boards,boardId)) return null;
    const board = data.boards[boardId];
    const row = visible(board) && unique(board.entries,cardId);
    if (!row || !unique(board.columns,row.columnId) || typeof row.title!=='string' ||
        !row.title.trim() || row.title.length>300) return null;
    return row.title;
  }
  function fields(row, names) {
    const result = {};
    for (const key of names.split(' ')) {
      const value = row[key];
      if (typeof value === 'boolean' || Number.isFinite(value)) result[key] = value;
      if (typeof value === 'string' && value.length <= 200) result[key] = value;
    }
    return result;
  }

  const dayExpression = /\d{4}-\d\d-\d\d|(?:(?:\d{4}|去|今|明)年)?[\d一二三四五六七八九十]{1,2}月[\d一二三四五六七八九十]{1,3}[日号]|大后天|后天|前天|[昨今明][天日早晚]|(?:下下?|上|这|本)?(?:周|星期|礼拜)(?:[一二三四五六天]|日(?!程|历))|[\d一二两三四五六七八九十]{1,3}天[前后]|\b(?:in \d{1,3} days?|\d{1,3} days? ago|day after tomorrow|day before yesterday|today|tonight|tomorrow|yesterday|(?:this |next |last )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/gi;
  const periodExpression = /(?:本|这|上|下)(?:个)?(?:周末|周|月|星期)|周末|\b(?:(?:this|last|next) )?(?:weekend)\b|\b(?:this|last|next) (?:week|month)|最近|recent(?:ly)?/i;
  function unsupportedRange(text) {
    const rest=text.replace(dayExpression,'');
    return /(?:去年|明年|今年|\d{4}年|[\d一二三四五六七八九十]+(?:月|号)|\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|(?:过去|最近|未来)[\d一二两三四五六七八九十]+天|\b(?:last|next|past) \d+ (?:days?|weeks?)\b)/i.test(rest);
  }
  function requestedDay(day, today) {
    if (/^\d{4}-/.test(day)) return day;
    const date = new Date(today + 'T00:00:00Z');
    if (!Number.isFinite(+date)) return '';
    const parts=day.match(/^(?:(\d{4}|去|今|明)年)?(.+)月(.+)[日号]$/);
    if (parts) {
      const quick=global ? global.DailySpaceQuickTask : require('./quick-task');
      const year=Number(parts[1]) || date.getUTCFullYear()+(parts[1]==='去'?-1:parts[1]==='明'?1:0);
      const month=quick.number(parts[2]), d=quick.number(parts[3]);
      date.setUTCFullYear(year,month-1,d);
      return date.getUTCMonth()===month-1 && date.getUTCDate()===d ? date.toISOString().slice(0,10) : '';
    }
    const amount = day.match(/^(?:in )?([\d一二两三四五六七八九十]{1,3})(?:天| days?)/i);
    if (amount) {
      const quick = global ? global.DailySpaceQuickTask : require('./quick-task');
      const count = quick.number(amount[1]);
      if (!Number.isFinite(count)) return '';
      date.setUTCDate(date.getUTCDate()+(/前|ago/i.test(day)?-count:count));
      return date.toISOString().slice(0,10);
    }
    if (/周|星期|礼拜|(?:mon|tues|wednes|thurs|fri|satur|sun)day/i.test(day)) {
      const weekday=day.match(/^(上|本|这|下下?|this |last |next )(?:周|星期|礼拜)?(.+)$/i);
      if (weekday) {
        const shift=/上|last/i.test(weekday[1])?-1:/下下/.test(weekday[1])?2:/下|next/i.test(weekday[1])?1:0;
        const target=/[日天]/.test(weekday[2]) ? 6 : '一二三四五六'.indexOf(weekday[2]);
        const index=target>=0 ? target : ['mon','tue','wed','thu','fri','sat','sun'].indexOf(weekday[2].slice(0,3).toLowerCase());
        if (index<0) return '';
        date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7+7*shift+index);
        return date.toISOString().slice(0,10);
      }
      const quick = global ? global.DailySpaceQuickTask : require('./quick-task');
      return quick.parse(day+' event',new Date(today+'T12:00:00'))?.dueDate || '';
    }
    const offset = /前天|before yesterday/i.test(day) ? -2 : /昨|yesterday/i.test(day) ? -1 :
      /大后天/.test(day) ? 3 : /后天|after tomorrow/i.test(day) ? 2 : /明|tomorrow/i.test(day) ? 1 : 0;
    date.setUTCDate(date.getUTCDate()+offset);
    return date.toISOString().slice(0,10);
  }

  // ISO days are workspace-local strings. Use UTC only for calendar arithmetic.
  // Reuse a prior constraint on "continue", never widen it to the full store.
  function dateFilter(message,today,turns) {
    const dateQuery = [message,...turns.map(turn=>turn.question).reverse()]
      .find(text=>text.match(dayExpression) || periodExpression.test(text) || unsupportedRange(text));
    if (!dateQuery) return null;
    if (unsupportedRange(dateQuery)) return ()=>false;
    const days = dateQuery.match(dayExpression);
    if (days) {
      const dates=days.map(d=>requestedDay(d,today)).sort();
      if (dates.includes('')) return ()=>false;
      if (dates.length===2 && /(?:至|到|through|\bto\b)/i.test(dateQuery)) return date=>date>=dates[0] && date<=dates[1];
      return date=>dates.includes(date);
    }
    const when = dateQuery.match(periodExpression);
    if (!when) return null;
    const base = new Date(today+'T00:00:00Z');
    if (!Number.isFinite(+base)) return ()=>false;
    const shift = /上|last/i.test(when[0])?-1:/下|next/i.test(when[0])?1:0;
    const month = /月|month/i.test(when[0]);
    const weekend = /周末|weekend/i.test(when[0]);
    if (month) base.setUTCMonth(base.getUTCMonth()+shift,1);
    else base.setUTCDate(base.getUTCDate()+(/最近|recent/i.test(when[0])?-6:7*shift-(base.getUTCDay()+6)%7));
    if (weekend) base.setUTCDate(base.getUTCDate()+5);
    const start = base.toISOString().slice(0,10);
    if (month) base.setUTCMonth(base.getUTCMonth()+1);
    else base.setUTCDate(base.getUTCDate()+(weekend?2:7));
    const end = base.toISOString().slice(0,10);
    return date=>typeof date==='string' && date>=start && date<end;
  }

  function select({ modules, message, turns = [], ledger = ledgerFor(message) }, today, read, { client = false, limit = 36, partial = false } = {}) {
    const context = {};
    const within = dateFilter(message,today,turns);
    const prioritize = /优先级|优先顺序|轻重缓急|prioriti[sz]|priority/i.test(message);
    const store = key => { const value=read(key); return shareable(value) ? value : null; };
    const clip = (row, key, max) => {
      if (typeof row[key] !== 'string') return {};
      if (row[key].length > max) partial = true;
      return { [key]: row[key].slice(0, max) };
    };
    function take(rows, max, project) {
      if (rows.length > max) partial = true;
      return rows.slice(0, max).map(project);
    }
    // Notes are explicitly opted in by the user. Include linked tasks by ID
    // only, never other tasks just because the user is on the home page.
    const notes = modules.has('notes') ? list(store('notes')) : [];
    const links = new Set();
    if (notes.length) {
      context.notes = take(notes, Math.min(limit, 5), row => {
        const items = list(row.links).filter(link=>link.type==='todo').slice(0,20).map(link => fields(link, 'type id'));
        for (const item of items) if (item.id) links.add(item.id);
        return { ...fields(row,'id title'), ...clip(row,'body',Math.min(3000,limit*120)), links:items };
      });
    }
    const todo = (modules.has('todo') || links.size) && store('todo');
    if (todo) {
      const rank = row => links.has(row.id) ? 0 : row.completed ? 3 :
        [row.dueDate,row.plannedDate,row.todayPinDate].some(within || (date=>date===today)) ? 1 : 2;
      const completedDays = new Map();
      const todos = list(todo.todos).filter(row => {
        if (row.sourcePlannerId || row.projectId || row.boardId) return false;
        if (links.has(row.id)) return true;
        if (!modules.has('todo') || (prioritize && row.completed)) return false;
        if (!within || [row.dueDate,row.plannedDate,row.todayPinDate].some(within)) return true;
        if (!row.completed) return false;
        // Compute the local completion day in the browser, not in the server zone.
        let completedDay = row.completedDay;
        if (!completedDay && client && Number.isSafeInteger(row.completedAt)) {
          const d = new Date(row.completedAt);
          if (Number.isFinite(+d)) completedDay = [d.getFullYear(),d.getMonth()+1,d.getDate()]
            .map(n=>String(n).padStart(2,'0')).join('-');
        }
        if (!completedDay) partial = true;
        if (within(completedDay)) completedDays.set(row,completedDay);
        return within(completedDay);
      });
      todos.sort((a,b)=>rank(a)-rank(b));
      context.todo = { todos: take(todos,limit,row => ({
        ...fields(row,prioritize ? 'id priority dueDate dueTime plannedDate estimateMinutes' : 'id completed completedAt completedDay dueDate dueTime plannedDate plannedTime todayPinDate priority inbox repeat estimateMinutes categoryId'),
        ...clip(row,'text',300),
        ...(completedDays.has(row) ? {completedDay:completedDays.get(row)} : {}),
      })) };
      const used = new Set(context.todo.todos.map(row=>row.categoryId));
      const categories = list(todo.categories).filter(row=>used.has(row.id) || /分类|categor/i.test(message));
      if (categories.length) context.todo.categories = take(categories,limit,row=>fields(row,'id name'));
    }
    // Do not expose identifiers of excluded, deleted or project-linked tasks.
    if (links.size) {
      const visible = new Set(context.todo?.todos.map(row=>row.id));
      for (const note of context.notes) note.links = note.links.filter(link=>visible.has(link.id));
    }
    const calendar = modules.has('calendar') && store('calendar');
    if (calendar) {
      const reminders = list(calendar.reminders).filter(row=>!within || within(row.date));
      context.calendar = { ...(!within ? fields(calendar,'selectedDate') : {}),
        reminders:take(reminders,limit,row=>fields(row,'id text date startTime endTime priority')) };
    }
    const tally = modules.has('tally') && store('tally');
    if (tally) {
      const records = list(tally.records).filter(row=>(!within || within(row.date)) &&
        (ledger==='both' || (row.scope || 'personal')===ledger));
      context.tally = { ...fields(tally,'currency baseCurrency'),
        records:take(records,limit,row=>({
          ...fields(row,'id date amount currency fxRate category scope'),
          ...(/备注|商家|哪笔|那笔|哪一笔|商户|merchant|memo|note/i.test(message) ? clip(row,'note',120) : {}),
          ...(row.scope==='shared' ? { ...fields(row,'paidById'), splitAmongIds:Array.isArray(row.splitAmongIds) ?
            row.splitAmongIds.filter(id=>typeof id==='string' && id.length<=160).slice(0,24) : [] } : {}),
        })) };
      if (ledger!=='shared' && /预算|budget/i.test(message)) Object.assign(context.tally,fields(tally,'budget budgetConfigured'));
      if (ledger!=='personal') {
        const ids=new Set(context.tally.records.flatMap(row=>[row.paidById,...(row.splitAmongIds || [])]).filter(Boolean));
        if (ids.has(tally.selfPersonId)) Object.assign(context.tally,fields(tally,'selfPersonId'));
        context.tally.people = take(list(tally.people).filter(row=>ids.has(row.id)),24,row=>fields(row,'id name isSelf'));
      }
    }
    const planner = modules.has('planner') && store('planner');
    if (planner) {
      const id = planner.selectedPlannerId;
      const meta = list(planner.planners).find(p=>p.id===id);
      const board = typeof id==='string' && id && id.length<=200 && Object.hasOwn(planner.boards || {},id)
        ? planner.boards[id] : null;
      if (meta && shareable(board)) {
        const boards = Object.create(null);
        boards[id] = {
          columns: take(list(board.columns),Math.min(30,limit),row=>fields(row,'id title status systemKey')),
          entries: take(list(board.entries).filter(row=>(!within || within(row.dueDate)) &&
            (!prioritize || !row.completed)),limit,row=>fields(row,'id columnId title completed dueDate priority')),
        };
        context.planner = {selectedPlannerId:id,planners:[fields(meta,'id name')],boards};
      }
    }
    if (!Object.keys(context).length) return {};
    if (partial) context.partial = true;
    context.references = references(context).map(item=>item.key);
    return context;
  }
  // An action is only a proposal. A reply without actions can answer a
  // question, but must never stand in for an execution receipt.
  function answerOnly(reply, message = '') {
    const requestedChange = /^(?:请|please\s+)?(?:帮我|替我|麻烦)?(?:把.{1,80}(?:放到|加入|改成|移到|标为)|记账|新增|添加|创建|删除|安排|提醒我|在日历.{0,8}(?:添加|安排|创建)|(?:add|create|schedule|move|delete|save|remind|update)\b)/i.test(message);
    if (requestedChange) return '';
    const prose = reply.normalize('NFKC').trim();
    const zh = prose.replace(/\s/g,'');
    const change = /(?:已(?:经)?(?:为你|为您|帮你|帮您)?|(?:我已|已[于在]|已为[您你]|已帮[您你]).{0,48})(?:记录|记账|添加|安排|记下|创建|更新|修改|写入|保存|删除|加入|设置|标记|录入|登记|记好|办妥)/;
    const done = /(?:安排|添加|创建|记|保存|设置|处理|修改|删除)好了|(?:操作|记录|记账|添加|保存|创建|修改|删除)成功|^(?:已完成(?!\d|的)|全部完成)|(?:我已|已为[您你]|已帮[您你]).{0,20}完成|搞定了|^搞定[。!]?$/;
    // Conversational acknowledgements often omit 已 ("帮您记下来了").
    const acknowledgement = /(?:记下(?:来)?|安排上|记到(?:日历|账本|笔记|待办)(?:里|中)?|存好|记上|加上)了|(?:帮|给|替|为)[你您].{0,32}(?:记|记录|安排|添加|存|保存|设置|改|删|创建|更新)(?:好|完)?了/;
    const performed = /\b(?:i(?:['’]ve| have)?|successfully|has been|have been|was|were)\s+(?:successfully\s+)?(?:added|scheduled|saved|updated|created|deleted|completed|recorded|logged|set|marked)\b/i;
    const confirmation = /\b(?:task|reminder|event|note|expense)\s+(?:set|added|scheduled|created|saved|recorded|logged|deleted|updated)\b|^(?:all set|done|saved|added|scheduled|created|recorded|logged|updated|deleted|completed)\b(?!\s*(?:\d|tasks?\b))/i;
    return change.test(zh) || done.test(zh) || acknowledgement.test(zh) || performed.test(prose) || confirmation.test(prose) ? '' : reply;
  }

  const api = { references, resolve, scope, select, plannerCardTitle, route, matchesExpense, appointment, answerOnly };
  if (global) global.DailySpaceAgentSources = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : null);
