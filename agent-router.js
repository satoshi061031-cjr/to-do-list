// The route describes a maximum grant for one request. It is never read from
// a model response. Account, generation and storage checks stay at the sink.
(function (root) {
  const sources = root ? root.DailySpaceAgentSources : require('./agent-sources');
  const events = [];
  const stores = new Set(['todo','calendar','notes','tally','planner','conversation','day_plan','travel_plan','bridge']);
  const outcomes = new Set(['ok','queued','done','denied','cancelled','failed','unknown','error','answered','applied',
    'clarify','draft','edited','undone','conflict','partial','timeout','too_large','unavailable','invalid']);
  function decision(requestId, route, kind, access, reason, allowed = [], confirm = false) {
    return Object.freeze({requestId, route, intent:Object.freeze({kind,access}), reason,
      allowedSources:Object.freeze([...new Set(allowed)].filter(key=>stores.has(key))), requiresConfirmation:confirm});
  }
  function record(d, {calls=[], result, tokens, attempts=[]}) {
    if (!d) return;
    // Never retain arguments, text, tool output, credentials, account or project IDs.
    const used = calls.filter(k=>['local_rule','cloud_llm','local_llm','codex_thread','mcp_tool','write','undo'].includes(k));
    events.push({...d, calls:used, result:outcomes.has(result)?result:'unknown',
      tokens:Number.isSafeInteger(tokens)?tokens:used.some(c=>['cloud_llm','local_llm','codex_thread'].includes(c))?'unknown':0,
      attempts:attempts.slice(0,2).map(a=>({inputTokens:Number.isSafeInteger(a.inputTokens)?a.inputTokens:'unknown',
        countMode:['o200k_harmony','estimated_utf8_bytes'].includes(a.countMode)?a.countMode:'unknown',
        sources:a.sources?.filter(k=>stores.has(k)) || []}))});
    if (events.length > 50) events.shift();
  }
  function decideTool({requestId, name, allowedSources, access, authorized, whitelist}) {
    if (authorized !== true || !whitelist.includes(name) || !['read','draft','write'].includes(access))
      return decision(requestId,'clarify','tool','none','not_authorized');
    return decision(requestId,'mcp_tool',name,access,'authorized_tool',allowedSources);
  }

  const complexTask = /[?？,，;；\n]|(?:不要|取消|顺便|然后|并|提醒|记账|日历|删除|修改|是否|每|重复)|\b(?:and|every|if|not|daily|weekdays?|weekly|monthly|yearly|repeat)\b/i;
  const schedule = /^(?:请问|请|帮我看看|查询)?(?:今天|今日)(?:我|的)?(?:(?:有(?:什么|哪些)|的)?(?:日程|安排|提醒)|(?:日历|日程|安排)(?:里)?有什么)[?？。]?$/;
  const ambiguous = /^(?:请|帮我|please\s+)?(?:(?:处理|弄|做)一下|(?:删(?:除|掉)?|取消|改(?:掉|一下)?|完成|移除|创建|添加|提醒我)(?:所有|全部|这些|那些|这个|那个|它|一下)?(?:待办|任务|提醒|日程)?|(?:delete|remove|change|complete)(?:\s+(?:this|it|that|all|everything|tasks?)){0,2})[!。！.]?$/i;
  const explicitTool = /^(?:\/?mcp\b|(?:请|帮我)?通过外部服务(?:查询|搜索))/i;
  // Inspect the whole request before parsing, including parenthetical and
  // trailing restrictions. A preview cannot fall through to a receipt edit,
  // a task fast path or a provider when no suitable draft editor exists.
  const noWrite = /(?:别|勿|不许|不准|不能|不可|不|暂缓|禁止)(?:直接|自动|实际|真的|帮我?|先|再|给我)*(?:保存|存(?!在(?:$|[。！？.!?]))|写|落库|入库|记|执行|提交|发送|操作|新增|入账|修改|更新|删除|建任务|添加|创建)|\b(?:without\s+(?:saving|writing|applying)|no\s+(?:changes?|writes?|saving)|can(?:not|['’]t)\s+(?:save|write|change|create|add|delete))\b/i;
  const previewOnly = /预览|仅供参考|只读|(?:仅|只)(?:想|是|要)?(?:模拟|看看|看效果|看一下|试试|测试|草拟)|(?:仅|只)(?:给|做|生成|要)?(?:个|一份)?草稿|草稿模式|\b(?:preview|dry[ -]?run|read[ -]?only|draft only|only draft)\b/i;
  const reopen = /^取消完成\s*(.+)$/;
  function inspect(message) {
    const plan = sources.route(message);
    const normalized = message.normalize('NFKC').trim();
    const compact = normalized.replace(/\s+/g,'');
    if (noWrite.test(compact) || noWrite.test(normalized)) return {stop:'negative'};
    if (!plan.stop && (previewOnly.test(compact) || previewOnly.test(normalized))) {
      return {preview:true,readOnly:true};
    }
    if (!plan.stop && (ambiguous.test(message) || /^(?:可能|也许|考虑|或许|要不|不确定|maybe\b|possibly\b)/i.test(message) ||
        /^(?:不要|别|暂缓|不许|请别|请不要|不打算|禁止|do not\b|don't\b)/i.test(message))) plan.stop='ambiguous';
    if (!plan.stop && (schedule.test(message) || /^(?:what(?:'s| is) on (?:my )?(?:calendar|schedule) today|today['’]s schedule)\??$/i.test(message))) {
      plan.schedule=true;
      plan.readOnly=true;
    }
    if (explicitTool.test(message)) plan.tool=true;
    return plan;
  }
  const domains = {calendar_add_reminder:['calendar','todo'],tally_add_expense:['tally'],note_add:['notes']};
  const captureSources = items => items.flatMap(a=>domains[a.type] || []);
  function isRead(message,plan) { return plan.readOnly || /^(?:请|帮我)?(?:分析|总结|讲个|解释一下|聊聊|查看|列出|检查|比较|对比|介绍|解释|查找|显示|推荐|建议|看看)|\b(?:tell me|analyze|analyse|summarize|explain|list|show|suggest|prioritize)\b/i.test(message); }
  function decide({requestId, message, mac, plannerCard=false, capture, scope, localOnly, deviceWorkspace, deviceConsent,
    localModel, cloud, state, tools, owner, statusKnown=true}) {
    const choose = (...args)=>decision(requestId,...args);
    const bridge = mac && (root ? root.ghostlyBridgeIntent : require('./bridge-intent'));
    const plan = inspect(bridge?.withoutReleaseLimits?.(message) ?? message);
    const local = (kind,access,allowed,confirm=false)=>{
      if (state?.reviewFirst && ['complete','add_task','task_action'].includes(kind))
        return choose('local_rule',kind,'draft','explicit',allowed,true);
      return choose('local_rule',kind,access,'explicit',allowed,confirm);
    };
    const stop = reason=>choose('clarify','clarification','none',reason);
    if (message.length > 2000) return {plan:{stop:'too_large'}, decision:stop('too_large')};
    if (mac && !plan.tool) return {plan,decision:mac.blocked || localOnly || deviceWorkspace || plan.stop ||
        ((plan.preview || plan.readOnly) && (mac.edit || mac.tests)) ? stop('not_authorized') :
      choose('codex_thread','bridge',mac.edit || mac.tests?'write':'read','paired_only',
        plannerCard?['bridge','planner']:['bridge'],plannerCard||!!mac.release)};
    if (plan.stop) return {plan,decision:stop(plan.stop)};
    if (plan.tool) {
      // There is no installed outbound MCP client. Hosts can explicitly grant
      // one read-only capability. A natural language guess never selects it.
      const match=message.match(/^\/?mcp\s+([\w-]{1,64})\s+(.{1,500})$/i);
      if (!match || localOnly || deviceWorkspace || !(tools instanceof Map)) return {plan,decision:stop('tool_unavailable')};
      const tool=Object.freeze({requestId,name:match[1],args:Object.freeze({query:match[2]}),tools,localOnly,
        owner,grant:tools.get(match[1])});
      return {plan,tool,decision:readDecision(tool)};
    }
    if (plan.schedule) return {plan,decision:local('schedule_today','read',['calendar'])};
    if (plan.totalOffset != null) return {plan,decision:local('expense_total','read',['tally'])};
    if (state?.draft && !isRead(message,plan)) return {plan,decision:local('revise','draft',state.sources,true)};
    if (state?.reviewFirst && !plan.preview) {
      if (/^(?:查看(?:\s*Agent\s*)?待验收交付|review deliveries)$/i.test(message))
        return {plan,decision:local('review_deliveries','read',['planner'])};
      const create=message.match(/^(?:(?:创建|新建|添加)(?:一张)?项目卡(?:片)?|(?:add|create) (?:a )?project card)\s*[:：]?\s*([^，,。；;！？!?\n]{1,200})$/i);
      if (create && !plan.readOnly && !isRead(message,plan))
        return {plan,cardTitle:create[1].trim(),decision:local('project_card','draft',['planner'],true)};
    }
    const captureText = plan.preview ? message.replace(/[(（]\s*(?:仅预览|只预览|预览|preview(?: only)?|dry[ -]?run)\s*[)）]\s*$/i,'').trim() : message;
    const captures = plan.onlyAction || (isRead(message,plan) && !plan.preview) || (plan.preview && state?.draft)
      ? [] : capture?.(captureText) || [];
    if (captures.length) {
      const review = state?.reviewFirst || plan.preview || captures.length>1 || captures.some(a=>a.review);
      return {plan,captures,decision:local('capture',review?'draft':'write',captureSources(captures),!!review)};
    }
    if (plan.preview) return {plan,decision:stop('preview_only')};
    if (!isRead(message,plan) && state?.receipt && /^(?:撤销|撤回|undo|不对|是\s*\d|(?:把)?(?:金额|支出|午饭|费用|笔记|日程|分类|提醒|时间|刚才|上[一那]笔).{0,12}(?:改成|改为|改到|换到)|改[成为到]|换到|move to|change to|(?:amount|category|note)\s+to)/i.test(message))
      return {plan,decision:local('receipt','write',state.sources)};
    if (!isRead(message,plan) && !plan.onlyAction) {
      const completion = message.match(/^(?:请帮我把|帮我把|请把|把)?([^，,。！？!?；;\n]+?)\s*标记(?:为)?完成[。！!]?$/);
      if (completion) return {plan,completion,decision:local('complete','write',['todo'])};
      const task = message.match(/^(?:(?:请|帮我)?(?:添加|创建|新增)(?:一条|一个)?(?:待办|任务)\s*[:：]?\s*|(?:(?:add|create) (?:a )?)?todo[: ]\s*)(.{1,200})$/i);
      if (task?.[1].trim() && !plan.expense && !complexTask.test(message))
        return {plan,task:task[1].trim(),decision:local('add_task','write',['todo'])};
      const reopenTitle = message.match(reopen)?.[1].trim();
      if (reopenTitle && !complexTask.test(reopenTitle) ||
          !complexTask.test(message) && /^(?:(?:complete|done|finish|delete|remove|reopen|uncomplete)\s+|完成|搞定|做完|恢复|去掉)/i.test(message) ||
          /^删除(?:任务|待办)?\s*[^，,。！？!?；;\n]+$/.test(message) && !/提醒|日程|日历|记账|看板|卡片|笔记/.test(message))
        return {plan,decision:local('task_action','write',['todo'],/^(delete|remove|删除|去掉)/i.test(message))};
    }
    if (!isRead(message,plan) && !plan.expense && !plan.onlyAction && /^(?:请|帮我)?(?:添加|新增|创建)(?:\s+|今天|明天|今晚)[^\s]/.test(message) && !complexTask.test(message) && !/一笔|支出|消费|费用|元|日程|笔记|项目|预算/.test(message))
      return {plan,decision:local('add_task','write',['todo'])};
    if (!cloud && statusKnown && !plan.onlyAction && !plan.expense && !isRead(message,plan) &&
        /^(?:(?:add|create|new|todo)\s+|(?:请|帮我)?(?:添加|新增|创建|加个|加一下|加))\S/i.test(message) &&
        !complexTask.test(message) && !/支出|记账|消费|一笔|日程|笔记|项目|预算|reminder|budget|expense|note\b/i.test(message))
      return {plan,decision:local('add_task','write',['todo'])};
    if (localModel) return {plan,decision:choose('local_llm','classify','read','configured_local')};
    // Device consent permits only the existing anonymous message/date endpoint.
    // It never authorizes tools, Bridge, saved records, or conversation history.
    if (deviceWorkspace && !localOnly && deviceConsent === true && cloud)
      return {plan,decision:choose('cloud_llm','classify',isRead(message,plan)?'read':'draft','input_only',[],!isRead(message,plan))};
    if (deviceWorkspace) return {plan,decision:stop('local_only')};
    if (localOnly || !cloud) return {plan,decision:stop(localOnly?'local_only':'unavailable')};
    const allowed = [...(scope?.modules || [])];
    if (allowed.includes('notes')) allowed.push('todo'); // explicitly linked IDs only
    if (scope?.turns?.length) allowed.push('conversation');
    const read = isRead(message,plan);
    return {plan,decision:choose('cloud_llm',allowed.length?'interpret':'classify',read?'read':'draft',
      allowed.length?'scoped_request':'input_only',allowed,!read)};
  }

  // Capability injection only. No discovery, outbound endpoint, shell, model
  // fallback or new permissions. Adapter code, never the classifier, owns grants.
  function readDecision({requestId, name, args, tools, localOnly, owner, grant}) {
    const tool=tools.get(name);
    const authorized=!localOnly && typeof owner==='string' && !!owner.trim() && owner.trim().toLowerCase()!=='guest' &&
      tool===grant && tool?.owner===owner && tool.authorized === true && tool.readOnly === true && typeof tool.call==='function' &&
      args && Object.keys(args).length===1 && typeof args.query==='string' && args.query.trim().length>0 && args.query.length<=500;
    return decideTool({requestId,name,allowedSources:[],access:'read',authorized,whitelist:[...tools.keys()]});
  }
  async function externalRead(input,signal,current=()=>true) {
    const d=readDecision(input);
    const {grant,args}=input;
    const calls=[];
    try {
      if (d.route!=='mcp_tool' || !current()) throw Error('TOOL_DENIED');
      const result=await bounded(s=>{
        calls.push(d.route);
        return grant.call({query:args.query},s);
      },signal);
      if (!current() || readDecision(input).route!=='mcp_tool') throw Error('TOOL_DENIED');
      if (typeof result!=='string' || result.length>8000) throw Error('MCP_FAILED');
      record(d,{calls,result:'ok'});
      return result;
    } catch {
      // Never propagate an adapter exception or its potentially private payload.
      const active=current();
      const denied=!calls.length || !active || readDecision(input).route!=='mcp_tool';
      if (!signal?.aborted && active) record(d,{calls,result:denied?'denied':'error'});
      throw Error(denied?'TOOL_DENIED':'MCP_FAILED');
    }
  }
  async function bounded(call,parent) {
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if (parent?.aborted) throw Error('CANCELLED');
    parent?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,10000);
    try {
      const stopped=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('UNAVAILABLE')),{once:true}));
      return await Promise.race([stopped,call(controller.signal)]);
    } finally {
      clearTimeout(timer);
      parent?.removeEventListener('abort',abort);
    }
  }
  // Local classifier output is a choice, never a tool invocation. A host
  // must explicitly supply an on-device adapter; no automatic cloud retry.
  async function classifyLocal(d,model,message,signal) {
    if (d.route!=='local_llm' || model?.onDevice!==true) throw Error('LOCAL_UNAVAILABLE');
    const candidates=['schedule_today','expense_today','clarify'];
    const result=await bounded(s=>model.classify({message,candidates:[...candidates]},s),signal);
    if (!result || Object.keys(result).length!==1 || !candidates.includes(result.intent)) throw Error('INVALID_CLASSIFICATION');
    return result.intent;
  }

  function classifiedRead(d,kind) {
    if (d.route!=='local_llm' || !['schedule_today','expense_today'].includes(kind)) return null;
    return decision(d.requestId,'local_rule',kind,'read','classified',[kind==='schedule_today'?'calendar':'tally']);
  }

  // A normalized model response is still untrusted. Separate proposal
  // privileges from actual write grants and bind edits to supplied records.
  const mutations=new Set([
    'todo_add','todo_add_category','todo_complete','todo_uncomplete','todo_update','todo_delete',
    'planner_add_workspace','planner_add_column','planner_update_column','planner_delete_column',
    'planner_add_card','planner_update_card','planner_complete_card','planner_uncomplete_card','planner_move_card','planner_delete_card',
    'calendar_update_reminder','calendar_delete_reminder','tally_update_expense','tally_delete_expense','tally_set_budget',
  ]);
  function permits(d, actions, context, message) {
    if (!actions.length) return true;
    if (d.intent.access==='read' || d.route!=='cloud_llm' || actions.length>16) return false;
    const unique=new Set();
    return actions.every(a=>{
      if (!a || typeof a.type!=='string' || unique.has(JSON.stringify(a))) return false;
      unique.add(JSON.stringify(a));
      if (Object.hasOwn(domains,a.type) && a.scope!=='shared') return true; // review only
      if (!mutations.has(a.type) && a.type!=='tally_add_expense') return false;
      const domain=a.type.split('_')[0];
      if (domain==='todo' && a.type==='todo_add')
        return /任务|待办|创建|添加|新增|安排|计划|列入|\b(?:add|create|task|todo|plan)\b/i.test(message);
      if (!d.allowedSources.includes(domain)) return false;
      if (/delete/.test(a.type) && !/删除|删掉|移除|去掉|\b(delete|remove)\b/i.test(message)) return false;
      if (a.type==='todo_add_category') return /分类|category/i.test(message);
      if (a.type==='tally_set_budget') return /预算|budget/i.test(message);
      if (a.type==='tally_add_expense') return /分账|分摊|shared|split/i.test(message);
      if (a.type==='planner_add_workspace') return /项目|看板|board|project/i.test(message);
      const board=context.planner?.selectedPlannerId;
      if (domain==='planner') {
        if (!board || (a.workspaceId && a.workspaceId!==board)) return false;
        const current=context.planner.planners.find(row=>row.id===board);
        if (a.workspaceName && a.workspaceName!==current?.name) return false;
        if (!current || !context.planner.boards[board]) return false;
        if ((a.columnId || a.columnTitle) && context.planner.boards[board].columns.filter(c=>
          a.columnId?c.id===a.columnId:c.title===a.columnTitle).length!==1) return false;
        if (a.type==='planner_add_column' || a.type==='planner_add_card') return true;
        if (a.type.endsWith('_column')) return context.planner.boards[board]?.columns.some(c=>a.columnId?c.id===a.columnId:c.title===a.columnTitle);
      }
      const target={
        todo:[context.todo?.todos,a.todoId,'text'],
        planner:[context.planner?.boards[board]?.entries,a.cardId,'title'],
        calendar:[context.calendar?.reminders,a.reminderId,'text'],
        tally:[context.tally?.records,a.recordId,'category'],
      }[domain];
      if (!target) return false;
      const [rows,id,key]=target;
      const matches=(rows||[]).filter(row=>id ? row.id===id :
        a.matchText && row[key]?.toLowerCase()===a.matchText.toLowerCase());
      return matches.length===1;
    });
  }
  // Use only from a live human control. Reading the review queue on its own
  // grants no write, and no MCP tool is allowed to produce this decision.
  function confirmedProject(d) {
    if (!d?.allowedSources.includes('planner')) return;
    const review=d.route==='local_rule' && d.intent.kind==='review_deliveries';
    const create=d.intent.access==='draft' && (d.intent.kind==='project_card' || d.route==='cloud_llm');
    if (!review && !create) return;
    return decision(d.requestId,'local_rule',review?'accept_delivery':'create_card','write','human_confirmed',['planner']);
  }
  function confirmedTask(d) {
    if (d?.route!=='local_rule' || !d.requiresConfirmation || d.intent.access!=='draft' ||
        !d.allowedSources.includes('todo') || !['complete','add_task','task_action'].includes(d.intent.kind)) return;
    return decision(d.requestId,'local_rule',d.intent.kind,'write','human_confirmed',['todo']);
  }
  const api = {confirmedTask,confirmedProject,classifiedRead,classifyLocal,permits,inspect,isRead,decide,decideTool,record,complexTask,externalRead,captureSources,
    evidence:()=>JSON.parse(JSON.stringify(events)),clear:()=>{events.length=0;}};
  if (root) root.GhostlyRouter = Object.freeze(api);
  else module.exports = api;
})(typeof window !== 'undefined' ? window : null);
