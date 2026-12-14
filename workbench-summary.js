/* Shared, read-only summary of the current local day. */
(() => {
  function dateLabel(date, weekday, now = new Date()) {
    const locale = window.DailySpaceI18n?.locale() === 'zh' ? 'zh-CN' : 'en-US';
    date.textContent = now.toLocaleDateString(locale,{month:'long',day:'numeric'});
    date.dateTime = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map(part => String(part).padStart(2,'0')).join('-');
    weekday.textContent = now.toLocaleDateString(locale,{weekday:'short'});
    return [now.getHours(),now.getMinutes()].map(part => String(part).padStart(2,'0')).join(':');
  }
  function upcoming(hm, stats = window.DailySpaceLoop.getTodayStats(), tasks = window.DailySpaceTodo.getTasks()) {
    const items = stats.remindersToday
      .filter(item => item.startTime && !tasks.some(task => task.sourceReminderId === item.id && task.completed))
      .map(item => ({ text: item.text, time: item.startTime, end: item.endTime,
        href: 'calendar.html?focus=reminder&id=' + encodeURIComponent(item.id) }));
    for (const task of tasks) {
      if (task.completed || task.inbox || task.sourceReminderId || (task.plannedDate || task.dueDate) !== stats.today) continue;
      const time = task.plannedDate ? task.plannedTime : task.dueTime;
      if (time) items.push({ text: task.text, time, href: 'calendar.html#today' });
    }
    const item = items.filter(entry => entry.end ? entry.end > hm : entry.time >= hm)
      .sort((a,b) => a.time.localeCompare(b.time))[0];
    return { item, count: items.length, active: item && item.time <= hm };
  }
  window.DayflySummary = { dateLabel, upcoming };
})();
