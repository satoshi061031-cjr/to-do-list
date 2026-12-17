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
    if (/待定|还没(?:有)?(?:确|决|想好|定)|(?:时间|日期|几点|哪天).{0,5}(?:没定|不定|未定|未确定|不确定|不清楚|再说)|\b(?:tbd|time undecided|time unknown)\b/i.test(text)) return {stop:'missing'};
    if (invalidClock(text)) return {stop:'invalid'};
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
    if (/笔记|速记|\bnotes?\b/i.test(message)) modules.add('notes');
    return modules;
  }

  function scope(message, history, page) {
    const plan = route(message);
    if (plan.stop || plan.expense) return {modules:new Set(), turns:[], message:''};
    const follow = /^(?:继续|刚才|那|还有|上面|前面|它|这[个些条笔]|改[成为到]|再[看说给]|接着|换成)|(?:昨天|明天|今天)呢|\b(continue|what about|how about|that one|those|tell me more|instead)\b/i.test(message);
    let turns = !follow || !Array.isArray(history) ? [] : history.slice(-2).map(turn => ({
      question: typeof turn?.question === 'string' ? turn.question.slice(0, 500) : '',
      answer: typeof turn?.answer === 'string' ? turn.answer.slice(0, 700) : '',
    }));
    // Keep one previous exchange, plus its immediate antecedent only if needed.
    if (turns.length > 1 && modulesFor(turns.at(-1).question).size) turns = turns.slice(-1);
    let modules = modulesFor(message);
    if (plan.onlyAction) modules.add('tally');
    if (!modules.size) {
      for (const turn of turns.slice().reverse()) {
        modules = modulesFor(turn.question);
        if (modules.size) break;
      }
    }
    if (!modules.size && /这些|这里|这页|这一页|上面|\b(this page|these items)\b/i.test(message) &&
        ['todo','tally','calendar','planner','notes'].includes(page)) modules.add(page);
    // Self-contained additions do not need existing records.
    if (!plan.onlyAction && /^(?:请)?(?:帮我)?(?:新增|添加|创建|记一笔|记账|提醒我|记一下)|^(?:add|create|log|remind me)\b/i.test(message)
        && !/修改|删除|已有|冲突|空档|根据|分账|看板|项目|上次|刚才|[?？]|\b(from|existing|split|board|project)\b/i.test(message)) modules.clear();
    return { modules, turns, message };
  }

  const list = rows => Array.isArray(rows) ? rows.filter(row => row && typeof row === 'object') : [];
  function fields(row, names) {
    const result = {};
    for (const key of names.split(' ')) {
      const value = row[key];
      if (typeof value === 'boolean' || Number.isFinite(value)) result[key] = value;
      if (typeof value === 'string' && value.length <= 200) result[key] = value;
    }
    return result;
  }

  function requestedDay(message, today) {
    const days = message.match(/\d{4}-\d\d-\d\d|昨天|今天|明天|\b(today|tomorrow|yesterday)\b/gi);
    if (days?.length !== 1 || /以来|之前|之后|最近|本[周月]|这[周月]|\b(since|until|before|after|week|month)\b/i.test(message)) return '';
    if (/^\d/.test(days[0])) return days[0];
    const date = new Date(today + 'T00:00:00Z');
    if (!Number.isFinite(+date)) return '';
    date.setUTCDate(date.getUTCDate() + (/昨天|yesterday/i.test(days[0]) ? -1 : /明天|tomorrow/i.test(days[0]) ? 1 : 0));
    return date.toISOString().slice(0,10);
  }

  function select({ modules, message }, today, read, { client = false, limit = 36, partial = false } = {}) {
    const context = {};
    const day = requestedDay(message, today);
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
    const useNotes = modules.has('notes') || /资料|来源|\bsources?\b/i.test(message);
    const notes = useNotes || modules.has('todo') ? list(read('notes')) : [];
    const links = new Set();
    if (notes.length) {
      context.notes = take(notes, Math.min(limit, 5), row => {
        const items = list(row.links).slice(0,20).map(link => fields(link, 'type id'));
        for (const item of items) if (item.type === 'todo' && item.id) links.add(item.id);
        return { ...fields(row,'id title'), ...clip(row,'body',Math.min(3000,limit*120)), links:items,
          ...(client ? clip(row,'sourceUrl',2000) : {}) };
      });
    }
    const todo = (modules.has('todo') || links.size) && read('todo');
    if (todo) {
      const rank = row => links.has(row.id) ? 0 : row.completed ? 3 :
        [row.dueDate,row.plannedDate,row.todayPinDate].includes(day || today) ? 1 : 2;
      const completedDays = new Map();
      const todos = list(todo.todos).filter(row => {
        if (links.has(row.id)) return true;
        if (!modules.has('todo')) return false;
        if (!day || [row.dueDate,row.plannedDate,row.todayPinDate].includes(day)) return true;
        if (!row.completed) return false;
        // Compute the local completion day in the browser, not in the server zone.
        let completedDay = row.completedDay;
        if (!completedDay && client && Number.isSafeInteger(row.completedAt)) {
          const d = new Date(row.completedAt);
          if (Number.isFinite(+d)) completedDay = [d.getFullYear(),d.getMonth()+1,d.getDate()]
            .map(n=>String(n).padStart(2,'0')).join('-');
        }
        if (!completedDay) partial = true;
        if (completedDay === day) completedDays.set(row,day);
        return completedDay === day;
      });
      todos.sort((a,b)=>rank(a)-rank(b));
      context.todo = { todos: take(todos,limit,row => ({
        ...fields(row,'id completed completedAt completedDay dueDate dueTime plannedDate plannedTime todayPinDate priority inbox repeat estimateMinutes categoryId'),
        ...clip(row,'text',300),
        ...(completedDays.has(row) ? {completedDay:day} : {}),
      })) };
      const used = new Set(context.todo.todos.map(row=>row.categoryId));
      const categories = list(todo.categories).filter(row=>used.has(row.id) || /分类|categor/i.test(message));
      if (categories.length) context.todo.categories = take(categories,limit,row=>fields(row,'id name'));
    }
    const calendar = modules.has('calendar') && read('calendar');
    if (calendar) {
      const reminders = list(calendar.reminders).filter(row=>!day || !row.date || row.date===day);
      context.calendar = { ...fields(calendar,'selectedDate'),
        reminders:take(reminders,limit,row=>fields(row,'id text date startTime endTime priority')) };
    }
    const tally = modules.has('tally') && read('tally');
    if (tally) {
      const shared = /分账|分摊|\b(shared|split)\b/i.test(message);
      const records = list(tally.records).filter(row=>!day || !row.date || row.date===day);
      context.tally = { ...fields(tally,'currency baseCurrency'),
        records:take(records,limit,row=>({
          ...fields(row,'id date amount currency fxRate category scope'),
          ...(/备注|商家|哪笔|那笔|哪一笔|商户|merchant|memo|note/i.test(message) ? clip(row,'note',120) : {}),
          ...(shared ? { ...fields(row,'paidById'), splitAmongIds:Array.isArray(row.splitAmongIds) ?
            row.splitAmongIds.filter(id=>typeof id==='string' && id.length<=160).slice(0,24) : [] } : {}),
        })) };
      if (/预算|budget/i.test(message)) Object.assign(context.tally,fields(tally,'budget budgetConfigured'));
      if (shared) {
        Object.assign(context.tally,fields(tally,'selfPersonId'));
        context.tally.people = take(list(tally.people),24,row=>fields(row,'id name isSelf'));
      }
    }
    const planner = modules.has('planner') && read('planner');
    if (planner) {
      const selected = fields(planner,'selectedPlannerId');
      const planners = take(list(planner.planners),Math.min(12,limit),row=>fields(row,'id name'));
      const boards = Object.create(null);
      const ids = new Set([selected.selectedPlannerId,...planners.map(row=>row.id)]);
      let left = limit;
      for (const id of ids) {
        if (typeof id !== 'string' || !id || !Object.hasOwn(planner.boards || {},id)) continue;
        const board = planner.boards[id];
        if (!board) continue;
        if (!left) { partial = true; break; }
        boards[id] = {
          columns: take(list(board.columns),Math.min(30,limit),row=>fields(row,'id title status systemKey')),
          entries: take(list(board.entries),left,row=>fields(row,'id columnId title completed')),
        };
        left -= boards[id].entries.length;
      }
      context.planner = { ...selected, planners, boards };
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

  const api = { references, resolve, scope, select, route, matchesExpense, appointment, answerOnly };
  if (global) global.DailySpaceAgentSources = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : null);
