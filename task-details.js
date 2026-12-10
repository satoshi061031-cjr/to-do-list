/** Quiet task details and explicit multi-selection, shared across Todo layouts. */
(function () {
  const t = (en, zh) => en;
  const localized = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
  function element(tag, text, cls) { const node = document.createElement(tag); if (text) node.textContent = text; if (cls) node.className = cls; return node; }
  function button(text, action, cls) { const node = element('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; }
  function mount(form, anchor) {
    const section = element('details', '', 'task-detail-fields');
    section.append(element('summary', t('Notes & checklist', '备注与子任务')));
    const noteLabel = element('label', t('Notes', '备注'));
    const notes = element('textarea'); notes.maxLength = 10000; notes.rows = 3; notes.dataset.taskNotes = ''; notes.setAttribute('data-i18n-ignore', '');
    notes.placeholder = localized('Details, links, or a next step', '记录细节、链接或下一步');
    window.addEventListener('daily-space-locale-changed', () => { notes.placeholder = localized('Details, links, or a next step', '记录细节、链接或下一步'); }); noteLabel.append(notes);
    const list = element('div', '', 'task-subtasks'); list.dataset.subtasks = '';
    const add = button(t('＋ Add a subtask', '＋ 添加子任务'), () => {
      if (list.children.length >= 100) return;
      row({ id: crypto.randomUUID(), text: '', completed: false });
      list.lastElementChild.querySelector('[data-subtask-text]').focus(); form.dispatchEvent(new Event('input', { bubbles: true }));
    }); add.dataset.subtaskAdd = '';
    const source = element('a', '', 'task-source-link'); source.hidden = true; source.setAttribute('data-i18n-ignore', '');
    const planning = element('div', '', 'task-planning-fields'); planning.dataset.i18nIgnore = '';
    const priorityLabel = element('label'), priority = element('select'); priority.dataset.taskPriority = '';
    const inboxLabel = element('label', '', 'task-inbox-option'), inbox = element('input'); inbox.type = 'checkbox'; inbox.dataset.taskInbox = '';
    const inboxText = element('span'); inboxLabel.append(inbox, inboxText);
    const sourceLabel = element('label'), sourceInput = element('input'); sourceInput.type = 'url'; sourceInput.maxLength = 2000; sourceInput.placeholder = 'https://'; sourceInput.pattern = 'https?://.*'; sourceInput.dataset.taskSourceUrl = '';
    const pin = button('', () => {
      const api = window.DailySpaceTodo;
      const task = api?.getTasks().find(item => item.id === currentId);
      if (!task) return;
      const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
      const wasPinned = task.todayPinDate === today;
      if (!api.pinTask(currentId, !wasPinned)) pinStatus.textContent = localized('Choose up to three unfinished tasks for today.', '今天最多选择三件未完成的重点任务。');
      else { pinStatus.textContent = localized('Today’s priorities updated.', '已更新今日重点。'); if (!wasPinned) inbox.checked = false; }
      refreshPlanning();
    }); pin.dataset.taskPin = '';
    const pinStatus = element('p', '', 'task-planning-status'); pinStatus.setAttribute('role', 'status');
    const tagsLabel = element('label'), tagsInput = element('input'); tagsInput.type = 'text'; tagsInput.maxLength = 200; tagsInput.dataset.taskTags = ''; tagsInput.setAttribute('data-i18n-ignore', '');
    const schedule = element('details', '', 'task-plan-options');
    const caption = element('summary');
    schedule.append(caption);
    const planFields = [['plannedDate','date','Plan date','计划日期'], ['plannedTime','time','Start time','计划开始时间'], ['estimateMinutes','number','Estimate (minutes)','预计耗时（分钟）']].map(([key,type,en,zh]) => {
      const label = element('label'), title = element('span'), input = element('input');
      input.type = type; input.dataset.planField = key;
      if (type === 'number') { input.min = '1'; input.max = '1440'; input.step = '1'; }
      label.append(title,input); schedule.append(label);
      return { key, input, title, en, zh };
    });
    const [planDate, planTime] = planFields.map(field => field.input);
    const syncPlanTime = () => { planTime.disabled = !planDate.value; if (planTime.disabled) planTime.value = ''; };
    planDate.addEventListener('input',syncPlanTime);
    planning.append(schedule);
    planning.append(priorityLabel, tagsLabel, inboxLabel, sourceLabel, pin, pinStatus);
    // Repeat details beside the editor's own Repeat select: every N, weekdays to use, an end date, count from completion.
    const repeatSelect = form.querySelector('select[name="repeat"], #m-task-repeat');
    const rule = element('div', '', 'task-repeat-rule'); rule.dataset.i18nIgnore = ''; rule.setAttribute('role', 'group');
    const everyLabel = element('label', '', 'task-repeat-every'), everyInput = element('input'), everyUnit = element('span');
    everyInput.type = 'number'; everyInput.min = '1'; everyInput.max = '99'; everyInput.step = '1'; everyInput.inputMode = 'numeric'; everyInput.dataset.repeatEvery = '';
    const everyText = element('span'); everyLabel.append(everyText, everyInput, everyUnit);
    const daysGroup = element('div', '', 'task-repeat-days'); daysGroup.setAttribute('role', 'group');
    const dayBoxes = [1, 2, 3, 4, 5, 6, 0].map(day => {
      const chip = element('label', '', 'task-repeat-day'), box = element('input'), name = element('span');
      box.type = 'checkbox'; box.value = String(day); box.dataset.repeatDay = String(day); chip.append(box, name); daysGroup.append(chip);
      return { day, box, name };
    });
    const untilLabel = element('label', '', 'task-repeat-until'), untilInput = element('input'), untilText = element('span');
    untilInput.type = 'date'; untilInput.dataset.repeatUntil = ''; untilLabel.append(untilText, untilInput);
    const fromLabel = element('label', '', 'task-repeat-from'), fromInput = element('input'), fromText = element('span');
    fromInput.type = 'checkbox'; fromInput.dataset.repeatFrom = ''; fromLabel.append(fromInput, fromText);
    rule.append(everyLabel, daysGroup, untilLabel, fromLabel);
    if (repeatSelect) (repeatSelect.closest('label') || repeatSelect).after(rule); else rule.hidden = true;
    function refreshRule() {
      const unit = repeatSelect?.value || '';
      rule.hidden = !unit;
      everyLabel.hidden = !unit || unit === 'weekdays';
      daysGroup.hidden = unit !== 'weekly';
      const units = { daily: ['day(s)', '天'], weekly: ['week(s)', '周'], monthly: ['month(s)', '个月'], yearly: ['year(s)', '年'] };
      everyText.textContent = localized('Every', '每');
      everyUnit.textContent = units[unit] ? localized(...units[unit]) : '';
      rule.setAttribute('aria-label', localized('Repeat options', '重复选项'));
      daysGroup.setAttribute('aria-label', localized('Repeat on', '在这些天重复'));
      const names = { 0: ['Sun', '日'], 1: ['Mon', '一'], 2: ['Tue', '二'], 3: ['Wed', '三'], 4: ['Thu', '四'], 5: ['Fri', '五'], 6: ['Sat', '六'] };
      dayBoxes.forEach(({ day, name }) => { name.textContent = localized(...names[day]); });
      untilText.textContent = localized('Ends on (optional)', '截止日期（可选）');
      fromText.textContent = localized('Count from when I finish it', '从完成那天开始算');
      tagsLabel.replaceChildren(document.createTextNode(localized('Tags (comma separated)', '标签（用逗号分隔）')), tagsInput);
      tagsInput.placeholder = localized('e.g. errands, health', '例如：杂事, 健康');
    }
    repeatSelect?.addEventListener('change', refreshRule);
    window.addEventListener('daily-space-locale-changed', refreshRule);
    refreshRule();
    const postpone = element('div', '', 'task-snooze-actions');
    let currentId = null, currentLink = null;
    window.addEventListener('daily-space-locale-changed', () => { if (currentLink) source.textContent = `${localized(currentLink.label, currentLink.zh)} ›`; });
    for (const [minutes, en, zh] of [[10, 'Remind in 10 min', '10 分钟后提醒'], ['tomorrow', 'Remind tomorrow', '明天提醒']]) {
      postpone.append(button(t(en, zh), async () => { if (currentId) await window.DailySpaceReminders?.defer('todo', currentId, minutes); }));
    }
    // Attachments: files are uploaded at once; the task keeps references, saved with the rest of the editor.
    const files = element('div', '', 'task-attachments'); files.dataset.i18nIgnore = ''; files.setAttribute('role', 'group');
    const filesTitle = element('span', '', 'task-attachments-title');
    const fileList = element('ul', '', 'task-attachment-list'); fileList.dataset.attachmentList = '';
    const fileInput = element('input'); fileInput.type = 'file'; fileInput.multiple = true; fileInput.hidden = true; fileInput.dataset.attachmentInput = '';
    const addFile = button('', () => fileInput.click(), 'task-attachment-add'); addFile.dataset.attachmentAdd = '';
    const fileStatus = element('p', '', 'task-attachment-status'); fileStatus.setAttribute('role', 'status');
    files.append(filesTitle, fileList, addFile, fileInput, fileStatus);
    let attachments = [], uploading = 0;
    const MAX_ATTACHMENTS = 20, MAX_FILE_BYTES = 10 * 1024 * 1024;
    const signedIn = () => (window.DailySpaceView?.owner?.() || 'guest') !== 'guest';
    const fileSize = bytes => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
    const fileUrl = item => `/api/attachments/${encodeURIComponent(item.id)}?name=${encodeURIComponent(item.name)}`;
    const PREVIEW = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
    function refreshFiles() {
      filesTitle.textContent = localized('Attachments', '附件');
      files.setAttribute('aria-label', localized('Attachments', '附件'));
      addFile.textContent = localized('＋ Add file', '＋ 添加文件');
      addFile.disabled = !signedIn() || attachments.length + uploading >= MAX_ATTACHMENTS;
      addFile.title = signedIn() ? '' : localized('Sign in to attach files', '登录后可添加附件');
      const pending = [...fileList.querySelectorAll('.is-uploading')];
      fileList.replaceChildren(...attachments.map(item => {
        const row = element('li', '', 'task-attachment'); row.dataset.attachmentId = item.id;
        const deviceOnly = window.DayflyWorkspace?.local;
        const link = element(deviceOnly ? 'span' : 'a', '', 'task-attachment-open');
        if (!deviceOnly) { link.href = fileUrl(item); link.target = '_blank'; link.rel = 'noopener'; }
        if (!deviceOnly && PREVIEW.has(item.type)) { const thumb = element('img', '', 'task-attachment-thumb'); thumb.src = link.href; thumb.alt = ''; thumb.loading = 'lazy'; thumb.decoding = 'async'; link.append(thumb); }
        else link.append(element('span', (item.name.split('.').pop() || 'file').slice(0, 4).toUpperCase(), 'task-attachment-kind'));
        const text = element('span', '', 'task-attachment-text');
        text.append(element('span', item.name, 'task-attachment-name'), element('span', fileSize(item.size), 'task-attachment-size'));
        link.append(text);
        const remove = button('×', () => {
          attachments = attachments.filter(entry => entry.id !== item.id); refreshFiles();
          fileStatus.textContent = localized('Removed. Save to keep this change.', '已移除，保存后生效。');
          form.dispatchEvent(new Event('input', { bubbles: true }));
        }, 'task-attachment-remove');
        remove.setAttribute('aria-label', localized(`Remove ${item.name}`, `移除 ${item.name}`));
        row.append(link, remove);
        return row;
      }), ...pending);
      files.classList.toggle('is-empty', !attachments.length && !uploading);
    }
    /** Large photos are resized before upload; other files go up as they are. */
    async function prepare(file) {
      if (!['image/jpeg', 'image/webp'].includes(file.type) || file.size < 1.5 * 1024 * 1024 || typeof createImageBitmap !== 'function') return file;
      try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close?.();
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
        return blob && blob.size < file.size ? blob : file;
      } catch (_) { return file; }
    }
    async function uploadFiles(list) {
      const chosen = [...list].slice(0, Math.max(0, MAX_ATTACHMENTS - attachments.length - uploading));
      if (!chosen.length) { fileStatus.textContent = localized('A task can have up to 20 files.', '每个任务最多 20 个附件。'); return; }
      const ownerAtStart = window.DailySpaceView?.owner?.();
      await Promise.all(chosen.map(async file => {
        const placeholder = element('li', '', 'task-attachment is-uploading');
        placeholder.append(element('span', file.name, 'task-attachment-name'), element('span', localized('Uploading…', '上传中…'), 'task-attachment-size'));
        uploading += 1; fileList.append(placeholder); refreshFiles();
        try {
          const body = await prepare(file);
          if (body.size > MAX_FILE_BYTES) throw new Error(localized(`${file.name} is larger than 10 MB.`, `${file.name} 超过 10 MB。`));
          const response = await fetch(`/api/attachments?name=${encodeURIComponent(file.name)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': body.type || 'application/octet-stream' }, body });
          const payload = await response.json().catch(() => ({}));
          if (response.status === 401) throw new Error(localized('Sign in again to attach files.', '请重新登录后再添加附件。'));
          if (!response.ok || !payload.attachment) throw new Error(payload.error || localized('Upload failed. Try again.', '上传失败，请重试。'));
          // A different account signed in meanwhile: this file is not theirs to keep.
          if (window.DailySpaceView?.owner?.() !== ownerAtStart) return;
          attachments.push(payload.attachment);
          fileStatus.textContent = localized('Added. Save to keep it with the task.', '已添加，保存后随任务保留。');
          form.dispatchEvent(new Event('input', { bubbles: true }));
        } catch (error) {
          fileStatus.textContent = error.message || localized('Upload failed. Try again.', '上传失败，请重试。');
        } finally {
          uploading -= 1; placeholder.remove(); refreshFiles();
        }
      }));
    }
    fileInput.addEventListener('change', () => { const chosen = fileInput.files; if (chosen?.length) uploadFiles(chosen); fileInput.value = ''; });
    // Saving while a file is still uploading would leave it out of the task.
    form.addEventListener('submit', event => {
      if (!uploading) return;
      event.preventDefault(); event.stopImmediatePropagation();
      fileStatus.textContent = localized('Wait for the upload to finish, then save.', '请等上传完成后再保存。');
    }, true);
    window.addEventListener('daily-space-locale-changed', refreshFiles);
    window.addEventListener('daily-space-auth-updated', refreshFiles);
    refreshFiles();
    section.append(noteLabel, list, add); anchor.after(planning, section, files, source, postpone);
    function refreshPlanning() {
      caption.textContent = localized('Plan time', '安排时间');
      planFields.forEach(field => { field.title.textContent = localized(field.en,field.zh); });
      const selected = priority.value;
      priorityLabel.replaceChildren(document.createTextNode(localized('Priority', '优先级')), priority);
      priority.replaceChildren(...[['normal','Normal','普通'],['high','Important','重要'],['low','Low','低']].map(([value,en,zh]) => new Option(localized(en,zh),value)));
      priority.value = selected || 'normal';
      inboxText.textContent = localized('Keep in Inbox to organize later', '放入收集箱，稍后整理');
      sourceLabel.replaceChildren(document.createTextNode(localized('Source link (optional)', '来源链接（可选）')), sourceInput);
      const task = window.DailySpaceTodo?.getTasks().find(item => item.id === currentId);
      const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
      pin.hidden = !task || task.completed || !window.DailySpaceTodo?.pinTask;
      const pinned = task?.todayPinDate === today;
      pin.textContent = pinned ? localized('Remove from Today Top 3', '移出今日重点') : localized('Add to Today Top 3', '设为今日重点');
      pin.setAttribute('aria-pressed', String(pinned));
    }
    window.addEventListener('daily-space-locale-changed', refreshPlanning);
    window.addEventListener('daily-space-agent-data-updated', refreshPlanning);
    refreshPlanning();
    function row(item) {
      const node = element('div', '', 'task-subtask-row'); node.dataset.subtaskId = item.id;
      const label = element('label', '', 'task-subtask-check'); const check = element('input'); check.type = 'checkbox'; check.checked = item.completed; check.setAttribute('aria-label', t('Complete subtask', '完成子任务')); label.append(check);
      const input = element('input'); input.type = 'text'; input.value = item.text; input.maxLength = 500; input.dataset.subtaskText = ''; input.setAttribute('data-i18n-ignore', ''); input.setAttribute('aria-label', t('Subtask', '子任务'));
      input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); if (!event.isComposing && event.keyCode !== 229) add.click(); } });
      const remove = button('×', () => { node.remove(); form.dispatchEvent(new Event('input', { bubbles: true })); }); remove.setAttribute('aria-label', t('Remove subtask', '删除子任务'));
      node.append(label, input, remove); list.append(node);
    }
    return {
      value: () => ({ ...Object.fromEntries(planFields.map(({key,input}) => [key,input.value || null])), priority: priority.value, inbox: inbox.checked, sourceUrl: sourceInput.value, notes: notes.value,
        tags: tagsInput.value.split(/[,，、#]+/).map(tag => tag.trim()).filter(Boolean),
        attachments: attachments.map(item => ({ ...item })),
        repeatEvery: repeatSelect?.value && repeatSelect.value !== 'weekdays' && Number(everyInput.value) > 1 ? Number(everyInput.value) : null,
        repeatDays: repeatSelect?.value === 'weekly' ? dayBoxes.filter(item => item.box.checked).map(item => item.day) : null,
        repeatUntil: repeatSelect?.value ? untilInput.value || null : null,
        repeatFrom: repeatSelect?.value && fromInput.checked ? 'completion' : null, subtasks: [...list.children].map(node => ({ id: node.dataset.subtaskId, text: node.querySelector('[data-subtask-text]').value.trim(), completed: node.querySelector('[type=checkbox]').checked })).filter(item => item.text) }),
      fill(value, task = value) {
        const fields = window.DailySpaceTaskFields.fields(value || {}); notes.value = fields.notes; list.replaceChildren(); fields.subtasks.forEach(row);
        for (const {key,input} of planFields) input.value = fields[key] ?? '';
        syncPlanTime(); schedule.open = Boolean(fields.plannedDate || fields.estimateMinutes);
        section.open = Boolean(fields.notes || fields.subtasks.length); currentId = task?.id || null; postpone.hidden = !currentId || task?.completed;
        priority.value = fields.priority; inbox.checked = fields.inbox; sourceInput.value = fields.sourceUrl || ''; pinStatus.textContent = ''; refreshPlanning();
        tagsInput.value = fields.tags.join(', ');
        attachments = fields.attachments.map(item => ({ ...item })); fileStatus.textContent = ''; refreshFiles();
        everyInput.value = String(fields.repeatEvery || 1); untilInput.value = fields.repeatUntil || ''; fromInput.checked = fields.repeatFrom === 'completion';
        dayBoxes.forEach(item => { item.box.checked = Boolean(fields.repeatDays?.includes(item.day)); });
        // The editor sets its Repeat select right after filling these fields.
        queueMicrotask(refreshRule);
        const link = window.DailySpaceTaskFields.source(task || {}); currentLink = link; source.hidden = !link;
        if (link) { source.textContent = `${localized(link.label, link.zh)} ›`; source.href = link.href; if (link.href.startsWith('https:')) { source.target = '_blank'; source.rel = 'noopener noreferrer'; } else { source.removeAttribute('target'); } }
      },
    };
  }
  function boot() {
    const calendar = Boolean(window.DailySpaceCalendarTodo);
    const api = window.DailySpaceTodo || window.DailySpaceCalendarTodo;
    if (!api) return;
    if (!document.body.classList.contains('todo-mobile')) {
      const root = element('div', '', 'task-desktop-editor'); root.hidden = true; root.dataset.dialogRoot = '';
      root.innerHTML = `<button type="button" class="task-desktop-backdrop" data-dialog-close aria-label="${t('Close task editor', '关闭任务编辑器')}"></button>
        <section role="dialog" aria-modal="true" aria-labelledby="task-desktop-title" class="task-desktop-panel">
          <header><h2 id="task-desktop-title">${t('Task details', '任务详情')}</h2><button type="button" data-dialog-close aria-label="${t('Close', '关闭')}">×</button></header>
          <form class="task-desktop-form"><div class="task-desktop-body">
            <label>${t('Task', '任务')}<input name="text" maxlength="500" required data-i18n-ignore></label>
            <div class="task-desktop-dates"><label>${t('Due date', '截止日期')}<input name="dueDate" type="date"></label><label>${t('Due time', '截止时间')}<input name="dueTime" type="time"></label></div>
            <div class="task-desktop-options"><label>${t('Category', '分类')}<select name="categoryId"></select></label><label>${t('Repeat', '重复')}<select name="repeat"><option value="">${t('Once', '一次')}</option><option value="daily">${t('Daily', '每天')}</option><option value="weekdays">${t('Weekdays', '工作日')}</option><option value="weekly">${t('Weekly', '每周')}</option><option value="monthly">${t('Monthly', '每月')}</option><option value="yearly">${t('Yearly', '每年')}</option></select></label></div>
            <p class="task-draft-status" role="status"></p></div><button class="btn btn-primary task-desktop-save" type="submit">${t('Save changes', '保存更改')}</button></form>
        </section>`;
      document.body.append(root);
      const motion = window.DailySpaceDialogHistory.motion(root);
      const form = root.querySelector('form'); const controls = form.elements;
      const extras = mount(form, root.querySelector('.task-desktop-options'));
      let taskId = null, draftKey = '', composing = false, baseTask = null;
      const draftStatus = root.querySelector('.task-draft-status'); draftStatus.setAttribute('role', 'status');
      const conflictActions = element('div', '', 'task-conflict-actions'); conflictActions.hidden = true;
      const loadLatest = button(localized('Load latest', '加载最新'), () => {
        if (!api.getTasks().some(task => task.id === taskId)) { draftStatus.textContent = localized('This task was removed. Your draft is still here.', '此任务已删除，草稿已保留。'); return; }
        localStorage.removeItem(draftKey); open(taskId, false);
      }); loadLatest.dataset.taskConflictLatest = '';
      const keepEdits = button(localized('Keep my edits', '保留我的修改'), () => submit(true)); keepEdits.dataset.taskConflictKeep = '';
      conflictActions.append(loadLatest, keepEdits); draftStatus.after(conflictActions);
      const restoreCalendarFocus = () => {
        if (!calendar) return;
        requestAnimationFrame(() => (document.querySelector(`#task-list [data-id="${CSS.escape(taskId || '')}"] .calendar-task-open`) || document.getElementById('calendar-capture'))?.focus({ preventScroll: true }));
      };
      const remove = button(t('Delete task', '删除任务'), () => {
        if (root.hidden || motion.closing || !taskId) return;
        localStorage.removeItem(draftKey);
        motion.close(calendar ? restoreCalendarFocus : () => requestAnimationFrame(() => document.getElementById('todo-input')?.focus({ preventScroll: true })));
        historyController.back();
        api.removeTask(taskId);
      }, 'task-desktop-delete');
      root.querySelector('.task-desktop-body').append(remove);
      const read = () => ({ text: controls.text.value, dueDate: controls.dueDate.value, dueTime: controls.dueTime.value, categoryId: controls.categoryId.value || null, repeat: controls.repeat.value || null, ...extras.value(), _baseTask: baseTask });
      const stash = () => { if (!root.hidden && !motion.closing && draftKey) localStorage.setItem(draftKey, JSON.stringify(read())); };
      const historyController = window.DailySpaceDialogHistory.create('task-details', { isOpen: () => !root.hidden&&!motion.closing, restore: data => open(data.id, false), close: () => close(true) });
      window.DailySpaceDialogHistory.fitViewport(root);
      function open(id, push = true) {
        const task = api.getTasks().find(item => item.id === id); if (!task) return;
        if (push && !historyController.push({ id })) return;
        taskId = id; draftKey = `daily-space-task-draft:${window.DailySpaceView.owner()}:${id}`;
        let draft; try { draft = JSON.parse(localStorage.getItem(draftKey) || 'null'); } catch (_) {}
        baseTask = structuredClone(draft?._baseTask || task);
        const value = draft || task;
        controls.text.value = value.text || ''; controls.dueDate.value = value.dueDate || ''; controls.dueTime.value = value.dueTime || ''; controls.repeat.value = value.repeat || '';
        controls.categoryId.replaceChildren(new Option(localized('No category', '无分类'), ''));
        controls.categoryId.dataset.i18nIgnore = ''; api.getCategories().forEach(category => controls.categoryId.add(new Option(category.name, category.id))); controls.categoryId.value = value.categoryId || '';
        extras.fill(value, task); draftStatus.textContent = draft ? localized('Draft restored', '已恢复草稿') : ''; conflictActions.hidden = true;
        const sourceTitle = () => document.querySelector(`#todo-list [data-id="${CSS.escape(id)}"] .todo-label, #task-list [data-id="${CSS.escape(id)}"] .todo-label`);
        motion.open({ sourceTitle, title: controls.text, origin: sourceTitle()?.closest('.todo-item') }); controls.text.focus({ preventScroll: true });
      }
      function close(fromHistory = false) { if (root.hidden || motion.closing) return; stash(); motion.close(restoreCalendarFocus); if (!fromHistory) historyController.back(); }
      root.querySelectorAll('[data-dialog-close]').forEach(node => node.addEventListener('click', () => close()));
      form.addEventListener('input', stash); form.addEventListener('change', stash); window.addEventListener('pagehide', stash);
      form.addEventListener('compositionstart', () => { composing = true; }); form.addEventListener('compositionend', () => { composing = false; stash(); });
      function submit(force = false) {
        if (motion.closing || composing || !form.reportValidity()) return;
        if (!api.saveTask({ ...read(), _forceTaskChanges: force }, taskId)) {
          const conflict = api.getSaveError?.() === 'conflict'; conflictActions.hidden = !conflict;
          draftStatus.textContent = conflict ? localized('This task changed in another tab. Load its latest version or keep the fields you edited.', '此任务已在其他标签页修改。可加载最新版本，或保留你修改过的字段。') : api.getSaveError?.() === 'storage' ? localized('Could not save. Your draft is still here.', '未能保存，草稿已保留。') : localized('This task is no longer available. Your draft is still here.', '这条任务已不存在，草稿已保留。'); stash(); return;
        }
        localStorage.removeItem(draftKey); motion.close(restoreCalendarFocus); historyController.back();
      }
      form.addEventListener('submit', event => { event.preventDefault(); submit(); });
      window.addEventListener('daily-space-auth-updated', () => { motion.close(null, true); draftKey = ''; });
      window.DailySpaceTaskDetails.open = open;
    }
    if (calendar) return;
    const list = document.getElementById('todo-list');
    const head = element('div', '', 'task-selection-head');
    const selected = new Set(); let selecting = false;
    const toggle = button(t('Select', '选择'), () => { selecting = !selecting; selected.clear(); refresh(); }); toggle.id = 'task-select-mode';
    const allLabel = element('label', '', 'task-select-all'); const all = element('input'); all.type = 'checkbox'; all.id = 'task-select-all'; const allText = element('span'); allLabel.append(all, allText);
    head.append(allLabel, toggle);
    const listActions = document.querySelector('.today-list-actions');
    if (listActions) listActions.append(head); else list.before(head);
    const bar = element('div', '', 'task-batch-bar'); bar.hidden = true; bar.setAttribute('aria-label', t('Batch task actions', '批量任务操作'));
    const count = element('span', '', 'task-batch-count'); count.setAttribute('role', 'status'); count.dataset.i18nIgnore = '';
    const complete = button(t('Complete', '完成'), () => apply('complete'));
    const tomorrow = button(t('Tomorrow', '移到明天'), () => { const value = new Date(); value.setDate(value.getDate() + 1); apply('date', localIso(value)); });
    const day = element('input'); day.type = 'date'; day.setAttribute('aria-label', t('Reschedule date', '改期日期'));
    const move = button(t('Reschedule', '改期'), () => { if (day.value) apply('date', day.value); }); move.disabled = true; day.addEventListener('input', () => { move.disabled = !day.value || !selected.size; });
    const category = element('select'); category.dataset.i18nIgnore = ''; category.setAttribute('aria-label', t('Batch category', '批量分类'));
    const categorise = button(t('Set category', '设置分类'), () => apply('category', category.value || null));
    const primary = element('div', '', 'task-batch-primary'); primary.append(count, complete, tomorrow);
    const secondary = element('details', '', 'task-batch-options'); secondary.append(element('summary', t('Date & category', '日期与分类')));
    const choices = element('div', '', 'task-batch-choices'); choices.append(day, move, category, categorise); secondary.append(choices);
    const saveTemplate = button(t('Save as template', '存为模板'), () => window.DailySpaceWorkspaceTools?.saveTemplate([...selected]));
    saveTemplate.dataset.saveTemplate = ''; secondary.append(saveTemplate); bar.append(primary, secondary); document.body.append(bar);
    function localIso(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
    function visibleRows() { return [...list.querySelectorAll('.todo-item:not(.is-leaving)')]; }
    function apply(action, value) { if (!selected.size) return; api.batchTasks([...selected], action, value); selected.clear(); selecting = false; refresh(); toggle.focus({ preventScroll: true }); }
    function refresh() {
      const personal = api.getView().source === 'personal'; head.hidden = !personal; if (!personal) { selecting = false; selected.clear(); }
      const rows = visibleRows(); const ids = new Set(rows.map(row => row.dataset.id)); selected.forEach(id => { if (!ids.has(id)) selected.delete(id); });
      document.body.classList.toggle('task-selecting', selecting); allLabel.hidden = !selecting; bar.hidden = !selecting;
      if (!selecting) secondary.open = false;
      allText.textContent = localized('Select visible', '选择当前列表');
      toggle.textContent = selecting ? localized('Cancel selection', '取消选择') : localized('Select', '选择'); toggle.setAttribute('aria-pressed', String(selecting));
      all.checked = rows.length > 0 && selected.size === rows.length; all.indeterminate = selected.size > 0 && selected.size < rows.length; all.disabled = !rows.length;
      rows.forEach(row => {
        let check = row.querySelector('.task-batch-check input');
        if (!check) { const label = element('label', '', 'task-batch-check'); check = element('input'); check.type = 'checkbox'; check.dataset.i18nIgnore = ''; check.setAttribute('aria-label', `${localized('Select task', '选择任务')}: ${row.querySelector('.todo-label')?.textContent || ''}`);
          check.addEventListener('change', () => { if (check.checked) selected.add(row.dataset.id); else selected.delete(row.dataset.id); refresh(); }); label.append(check); row.prepend(label); }
        const editable = row.querySelector('.todo-label[contenteditable]');
        if (editable) { editable.contentEditable = String(!selecting); if (selecting) editable.setAttribute('tabindex', '-1'); else editable.removeAttribute('tabindex'); }
        check.setAttribute('aria-label', `${localized('Select task', '选择任务')}: ${row.querySelector('.todo-label')?.textContent || ''}`);
        check.checked = selected.has(row.dataset.id); row.classList.toggle('task-is-selected', check.checked);
      });
      count.textContent = `${selected.size} ${localized('selected', '项已选')}`; [complete, tomorrow, categorise, saveTemplate].forEach(node => { node.disabled = !selected.size; }); move.disabled = !selected.size || !day.value;
      const categories = api.getCategories(); const categoryKey = JSON.stringify([categories, localized('No category', '无分类')]);
      if (category.dataset.optionsKey !== categoryKey) {
        const current = category.value; category.replaceChildren(new Option(localized('No category', '无分类'), '')); categories.forEach(item => category.add(new Option(item.name, item.id))); category.value = current; category.dataset.optionsKey = categoryKey;
      }
      window.DailySpaceUndo?.reposition();
    }
    window.DailySpaceTaskDetails.clearSelection = () => { selecting = false; selected.clear(); refresh(); };
    all.addEventListener('change', () => { selected.clear(); if (all.checked) visibleRows().forEach(row => selected.add(row.dataset.id)); refresh(); });
    const selectRow = event => { if (!selecting || (event.type === 'keydown' && !['Enter', ' '].includes(event.key))) return;
      const main = event.target.closest('.todo-main'); if (!main) return; event.preventDefault(); event.stopImmediatePropagation(); const id = main.closest('.todo-item').dataset.id;
      if (selected.has(id)) selected.delete(id); else selected.add(id); refresh(); };
    list.addEventListener('click', selectRow, true); list.addEventListener('keydown', selectRow, true);
    let refreshFrame = 0;
    function scheduleRefresh() { if (!refreshFrame) refreshFrame = requestAnimationFrame(() => { refreshFrame = 0; refresh(); }); }
    secondary.addEventListener('toggle', () => window.DailySpaceUndo?.reposition());
    new MutationObserver(scheduleRefresh).observe(list, { childList: true });
    window.addEventListener('daily-space-locale-changed', scheduleRefresh); window.addEventListener('daily-space-todo-view-updated', scheduleRefresh); window.addEventListener('daily-space-auth-updated', () => { selected.clear(); selecting = false; refresh(); }); refresh();
  }
  window.DailySpaceTaskDetails = { mount };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
