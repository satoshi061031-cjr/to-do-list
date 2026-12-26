// Shared by the two home entry points and the trusted Mac worker. Recompute the
// maximum allowed operation locally. Model output can never widen that scope.
(function (root) {
  // A release prohibition never authorizes edits. Exclude only the negated
  // release itself when checking the remaining request for a positive grant.
  function withoutReleaseLimits(text) {
    return text.replace(/(?:先|暂时)?(?:别|不要|不用|禁止|不许|不)\s*(?:推送|部署|上线|push\b|deploy\b)(?:\s*(?:和|或|、|\/)\s*(?:推送|部署|上线|push\b|deploy\b))?|\b(?:don['’]?t|do not|without)\s+(?:push(?:ing)?|deploy(?:ing)?)(?:\s+(?:or|and)\s+(?:push(?:ing)?|deploy(?:ing)?))?\b/gi,' ');
  }
  function route(raw) {
    const prefix = /^\s*(?:\/?@?codex\b|@mac\b|让\s*(?:Mac|Codex))[:：\s]*/i;
    const explicit = prefix.test(raw);
    const text = raw.replace(prefix,'').trim();
    const capture = /^(?:请|帮我|请帮我)?(?:记一下|笔记|记笔记|记账|记一笔|提醒我|给我提醒|添加提醒|添加日程|新增日程|日程|添加待办|新增待办|添加任务|新建任务|创建任务|添加 |完成任务|把.+标记|note\b|remind me\b|add (?:a )?(?:task|reminder|todo)\b|todo\b|log expense\b)|提醒我|标记(?:为)?完成|(?:早饭|午饭|晚饭|打车|餐饮)?花了?\s*\d|(?:昨天|今天)记一笔|(?:加入|放到|安排到)日历/i;
    if (!explicit && (capture.test(text) ||
      /^(?:今天|明天|周[一二三四五六日])?(?:待办|任务|提醒|收集箱)|^(?:完成|做完|取消完成|删除任务|complete |finish |done |reopen )/i.test(text))) return null;
    const releaseText = withoutReleaseLimits(text);
    const release = /推送|部署|发布到|上线|\b(?:push|deploy(?:ment)?|publish)\b/i.test(releaseText);
    const testRequest = /(?:跑|执行|运行|重跑).{0,60}(?:测试|单测|用例|test)|\b(?:npm test|node --test|run (?:the )?.*test|rerun .*test)/i.test(text);
    const path = /\.(?:[cm]?[jt]sx?|css|html|md|txt|json|py|swift|vue|rs|go|java|sql)\b/i.test(text);
    const technical = path || /代码|源码|仓库|项目目录|本地文件|测试失败|编译|调试|重构|报错|修复.{0,15}问题|(?:读取|查看|改写|新建|写入|修改|创建|列出).{0,20}(?:文件|目录)|\b(?:codebase|repository|repo|refactor|debug|bug|source code|code|file|directory|code review)\b/i.test(text);
    const complex = /(?:分析|总结|对比|比较|撰写|起草|设计|制定|调研).{0,36}(?:方案|报告|计划书|技术选型|架构|需求文档|产品规划)|\b(?:draft|compare|analyze|design) .*(?:proposal|architecture|report|specification)\b/i.test(text);
    // A project continuation binds to the current conversation; never resolve
    // paths, pick a chat by recency, or create a new conversation by name.
    const named = text.match(/^(?:(?:请|帮我)\s*)?(?:继续|接着)\s*([\p{L}\p{N}_-]{1,80}?)\s*的\s*Codex\s*(?:任务|会话)[。!]?$|^(?:continue|resume)\s+([\p{L}\p{N}_-]{1,80})\s+codex\s+(?:task|chat)[.!]?$/iu);
    const mentioned = /继续|接着|恢复|\b(?:continue|resume)\b/i.test(text) && (explicit || /codex/i.test(text));
    if (!explicit && !release && !testRequest && !technical && !complex && !mentioned) return null;
    const resume = Boolean(named) || mentioned;
    // The worker and server also call this independently of the UI. Check the
    // whole request, including qualifiers after the filename and at the end.
    const qualifiers=releaseText.normalize('NFKC').replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/gu,'$1');
    const denied = /暂缓|先缓|暂停|先不|暂不|不(?:能|可|直接|自动|实际|真的|帮|给|把|将|对|让|允许|应|要|用|必|许|想|准|打算|需要|再|做|改|修|动|写|落库|操作|保存|存|发送|跑|运行|执行|测|创建|新建|新增|提交|替换|追加|更新|重构|实现|删|重跑)|无需|勿|严禁|禁止|取消|(?:^|[^区分特识])别|\b(?:never|don['’]?t|cannot|can['’]t|not|cancel|hold off|without|defer|postpone|no (?:changes?|writes?|saving|edits?|tests?))\b/i;
    const readOnly = /只读|(?:仅|只)(?:需|要|做)?(?:看|查|读|检查|审|分析|解释|给|列|展示|讨论|输出)|预览|草稿|模拟|仅供参考|如何|怎么|是否|如果|假设|假如|为什么|能否|可以吗|吗[。!]?$|[?？]|\b(?:read[ -]?only|preview|dry[ -]?run|review only|how|explain|what if|simulate|why|if)\b/i.test(qualifiers);
    const unclear = /可能|也许|考虑|或许|要不|不确定|\b(?:maybe|possibly)\b/i;
    const blocked = !releaseText.trim() || denied.test(qualifiers) || unclear.test(qualifiers)
      || (mentioned && !named && (!explicit || !/^(?:继续|接着|continue\b|resume\b)/i.test(text) || /项目|线程|project|thread|codex/i.test(text)));
    if (named || blocked) return {text, release, edit:false, tests:false, project:!!named, explicit,
      resume, projectName:named?.[1] || named?.[2], blocked};
    const tests = testRequest && !readOnly;
    const edit = !readOnly && (technical || tests) && /修复|修好|改好|修正|修一下|修掉|修改|重构|写入|改写|新建|创建|替换|追加|改成|改为|更新|实现|新增|\b(?:edit|modify|rewrite|write|change|update|replace|append|fix|create|refactor|implement)\b/i.test(text);
    return {text, release, edit, tests, project:tests || technical, explicit, resume};
  }
  route.withoutReleaseLimits=withoutReleaseLimits;
  if (typeof module !== 'undefined' && module.exports) module.exports = route;
  else root.ghostlyBridgeIntent = route;
})(globalThis);
