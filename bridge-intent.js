// Shared by the two home entry points and the trusted Mac worker. Recompute the
// maximum allowed operation locally. Model output can never widen that scope.
(function (root) {
  function route(raw) {
    const prefix = /^\s*(?:\/?@?codex\b|@mac\b|让\s*(?:Mac|Codex))[:：\s]*/i;
    const explicit = prefix.test(raw);
    const text = raw.replace(prefix,'').trim();
    const capture = /^(?:请|帮我|请帮我)?(?:记一下|笔记|记笔记|记账|记一笔|提醒我|给我提醒|添加提醒|添加日程|新增日程|日程|添加待办|新增待办|添加任务|新建任务|创建任务|添加 |完成任务|把.+标记|note\b|remind me\b|add (?:a )?(?:task|reminder|todo)\b|todo\b|log expense\b)|提醒我|标记(?:为)?完成|(?:早饭|午饭|晚饭|打车|餐饮)?花了?\s*\d|(?:昨天|今天)记一笔|(?:加入|放到|安排到)日历/i;
    if (!explicit && (capture.test(text) ||
      /^(?:今天|明天|周[一二三四五六日])?(?:待办|任务|提醒|收集箱)|^(?:完成|做完|取消完成|删除任务|complete |finish |done |reopen )/i.test(text))) return null;
    const releaseText = text.replace(/(?:先|暂时)?(?:别|不要|不用|禁止|不许|不)\s*(?:推送|部署|上线|push|deploy)(?:\s*(?:和|或|、|\/)\s*(?:推送|部署|上线|push|deploy))?|(?:don't|do not|without) (?:push(?:ing)?|deploy(?:ing)?)(?: (?:or|and) (?:push(?:ing)?|deploy(?:ing)?))?/gi,'');
    const release = /推送|部署|发布到|上线|\b(?:push|deploy(?:ment)?|publish)\b/i.test(releaseText);
    const tests = !/不(?:用|要)?(?:跑|运行|执行)|不要.{0,6}测试|别(?:跑|运行|执行)|只读|如何|怎么|[?？]|do not run|don't run|without running|read.only|\bhow\b/i.test(text) && /(?:跑|执行|运行|重跑).{0,60}(?:测试|单测|用例|test)|\b(?:npm test|node --test|run (?:the )?.*test|rerun .*test)/i.test(text);
    const path = /\.(?:[cm]?[jt]sx?|css|html|md|txt|json|py|swift|vue|rs|go|java|sql)\b/i.test(text);
    const technical = path || /代码|源码|仓库|项目目录|本地文件|测试失败|编译|调试|重构|报错|修复.{0,15}问题|(?:读取|查看|改写|新建|写入|修改|创建|列出).{0,20}(?:文件|目录)|\b(?:codebase|repository|repo|refactor|debug|bug|source code|code|file|directory|code review)\b/i.test(text);
    const complex = /(?:分析|总结|对比|比较|撰写|起草|设计|制定|调研).{0,36}(?:方案|报告|计划书|技术选型|架构|需求文档|产品规划)|\b(?:draft|compare|analyze|design) .*(?:proposal|architecture|report|specification)\b/i.test(text);
    if (!explicit && !release && !tests && !technical && !complex) return null;
    const edit = (technical || tests) && /修复|修好|改好|修正|修一下|修掉|修改|重构|写入|改写|新建|创建|替换|追加|改成|改为|更新|实现|新增|\b(?:edit|modify|rewrite|write|change|update|replace|append|fix|create|refactor|implement)\b/i.test(text)
      && !/只读|不要|不改|别改|禁止|如何|怎么|[?？]|\b(?:read.only|without|do not|don't|how|explain)\b/i.test(releaseText);
    return {text, release, edit, tests, project:tests || technical, explicit};
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = route;
  else root.ghostlyBridgeIntent = route;
})(globalThis);
