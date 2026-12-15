/** A small private notebook; related records keep their original pages and IDs. */
(function () {
  function boot() {
    const Core = window.DailySpaceNotesCore;
    const standalone = document.body.classList.contains('notes-page');
    const Tasks = window.DailySpaceTodo || window.DailySpacePageTasks;
    if (!Core || !window.DailySpaceDialogHistory) return;
    const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
    const owner = () => String(window.DailySpaceView?.owner() || 'guest').toLowerCase();
    const ready = () => window.DailySpaceWorkbenchPreferences?.ready() === true;
    const node = (tag, text = '', cls = '') => { const el = document.createElement(tag); el.textContent = text; el.className = cls; el.dataset.i18nIgnore = ''; return el; };
    const action = (text, run, cls = '') => { const el = node('button', text, cls); el.type = 'button'; el.addEventListener('click', run); return el; };
    const parse = key => { const raw = localStorage.getItem(key); return raw === null ? null : JSON.parse(raw); };
    const phoneLayout = matchMedia('(max-width: 819px)');
    function placeNoteTools() {
      if (!standalone) return;
      const page = document.getElementById('notes-page-content');
      const advanced = page?.querySelector('[data-note-new]');
      if (!advanced) return;
      const mobile = phoneLayout.matches;
      page.querySelector('.stream-filters input').placeholder = mobile ? t('Search','搜索') : t('Search notes','搜索笔记');
      for (const card of page.querySelectorAll('.note-card')) {
        const destination = card.querySelector(mobile ? '.note-more' : '.note-operations');
        const context = card.querySelector('.note-context');
        if (destination !== context.parentElement) destination.insertBefore(context, destination.querySelector('.note-delete'));
      }
      const label = t('Detailed note','详细笔记');
      advanced.setAttribute('aria-label',label); advanced.title=label;
    }
    if (standalone) {
      phoneLayout.addEventListener('change',placeNoteTools);
      window.addEventListener('daily-space-locale-changed',placeNoteTools);
    }
    function read() { return ready() ? Core.normalize(parse(Core.KEY)) : { version: 1, notes: [] }; }
    function write(value) {
      if (!ready()) throw new Error(t('Workspace is still loading. Try again shortly.', '工作台正在加载，请稍后重试。'));
      const before = localStorage.getItem(Core.KEY), after = JSON.stringify(Core.portable(Core.normalize(value))), who = owner();
      try {
        localStorage.setItem(Core.KEY, after);
        if (!ready() || who !== owner() || localStorage.getItem(Core.KEY) !== after) throw new Error('Storage did not retain the note.');
      } catch (cause) {
        try { if (who === owner()) { if (before === null) localStorage.removeItem(Core.KEY); else localStorage.setItem(Core.KEY, before); } } catch (_) {}
        throw Object.assign(new Error(t('Could not save this note on the device. Your draft is still here; free space and retry.', '无法保存到本机，草稿仍在；请释放空间后重试。')), { cause });
      }
      try { window.DailySpaceHistory?.capture(Core.KEY, before, after); } catch (_) { /* Primary note save is already verified. */ }
      window.dispatchEvent(new CustomEvent('daily-space-notes-updated'));
      window.dispatchEvent(new CustomEvent('daily-space-agent-data-updated', { detail: { domains: ['notes'] } }));
      return Core.normalize(value);
    }
    const selectedKey = () => `dayfly-notes-context:${owner()}`;
    function selectedIds() { try { const value = JSON.parse(sessionStorage.getItem(selectedKey()) || '[]'); return Array.isArray(value) ? value.filter(id => typeof id === 'string').slice(0, 5) : []; } catch (_) { return []; } }
    function selectNote(id, selected) {
      const ids = selectedIds().filter(value => value !== id);
      if (selected && ids.length >= 5) throw new Error(t('Choose at most five notes for Agent.', '最多选择五篇笔记作为代理资料。'));
      if (selected) ids.push(id);
      sessionStorage.setItem(selectedKey(), JSON.stringify(ids));
      window.dispatchEvent(new CustomEvent('daily-space-notes-context-updated'));
    }
    function selectedContext() { try { return ready() ? Core.context(read(), selectedIds()) : []; } catch (_) { return []; } }
    function entities() {
      if (!ready()) return [];
      const optional = key => { try { return parse(key) || {}; } catch (_) { return {}; } };
      const todo = optional('todo-app-v2'), planner = optional('planner-app-v1'), travel = optional('travel-book-v1');
      const out = [];
      for (const item of (Array.isArray(todo.todos) ? todo.todos : []).slice(0, 200)) out.push({ type: 'todo', id: item.id, label: `${t('Task', '任务')} · ${item.text}` });
      for (const board of Object.values(planner.boards || {})) for (const item of (Array.isArray(board.entries) ? board.entries : []).slice(0, 100)) out.push({ type: 'planner', id: item.id, label: `${t('Project card', '项目卡片')} · ${item.title}` });
      for (const item of (Array.isArray(travel.trips) ? travel.trips : []).slice(0, 100)) out.push({ type: 'trip', id: item.id, label: `${t('Trip', '旅行')} · ${item.name}` });
      return out.filter(item => item.id && item.label);
    }
    function entityLabel(link) { return entities().find(item => item.type === link.type && item.id === link.id)?.label || `${t('Linked item', '关联条目')} · ${link.id}`; }
    const root = node('div', '', 'notes-sheet'); root.id = 'notes-sheet'; root.hidden = true; root.dataset.dialogRoot = '';
    const backdrop = action('', () => close(), 'notes-backdrop'); backdrop.dataset.dialogClose = ''; backdrop.setAttribute('aria-label', t('Close notes', '关闭笔记'));
    const panel = node('section', '', 'notes-panel'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'notes-title');
    const header = node('header'), heading = node('h2', t('Notes', '笔记')); heading.id = 'notes-title';
    const closeButton = action('×', () => close()); closeButton.dataset.dialogClose = ''; closeButton.setAttribute('aria-label', t('Close notes', '关闭笔记'));
    header.append(heading, closeButton);
    const content = node('div', '', 'notes-body'), status = node('p', '', 'notes-status'); status.setAttribute('role', 'status');
    panel.append(header, content, status); root.append(backdrop, panel);
    (standalone ? document.getElementById('notes-page-content') : document.body).append(root);
    if (standalone) { delete root.dataset.dialogRoot; delete closeButton.dataset.dialogClose; panel.setAttribute('role', 'region'); panel.removeAttribute('aria-modal'); }
    const motion = standalone ? { closing: false, open() { root.hidden = false; }, close(done) { root.hidden = true; done?.(); } } : window.DailySpaceDialogHistory.motion(root);
    const historyController = standalone ? {
      push(data) {
        const url = new URL(location.href); url.search = '';
        if (data.mode !== 'list') { if (data.id) url.searchParams.set('id', data.id); else url.searchParams.set('new', '1'); }
        const sameView = history.state?.notesPage?.mode === data.mode;
        history[sameView ? 'replaceState' : 'pushState']({ ...history.state, notesPage: data }, '', url);
        return true;
      }, back() { open(null, { list: true }); },
    } : window.DailySpaceDialogHistory.create('notes', { isOpen: () => !root.hidden && !motion.closing,
      restore: data => open(data.id || null, { list: data.mode === 'list', push: false }), close: () => close(true) });
    if (!standalone) window.DailySpaceDialogHistory.fitViewport(root);
    let activeOwner = '', activeId = null, workingId = '', baseline = '', form = null, draftKey = '', mode = 'list', formLinks = [], composing = false, trigger = null, query = '';
    let relationQueued = false, pageOwner = null, listSignature = '';
    let listReturn = null, refreshStream = null;
    function rememberList(id) {
      const scroll = [];
      for (let parent = panel; parent; parent = parent.parentElement) scroll.push([parent, parent.scrollTop, parent.scrollLeft]);
      listReturn = { owner: owner(), id, scroll, x: scrollX, y: scrollY };
    }
    function restoreList(id) {
      if (listReturn?.owner === owner()) {
        for (const [parent, top, left] of listReturn.scroll) if (parent.isConnected) { parent.scrollTop = top; parent.scrollLeft = left; }
        window.scrollTo({ left: listReturn.x, top: listReturn.y, behavior: 'instant' });
        id = listReturn.id || id;
      }
      (id && content.querySelector(`[data-note-id="${CSS.escape(id)}"]`) || content.querySelector('[data-note-new]'))?.focus({ preventScroll: true });
    }
    const listVersion = () => JSON.stringify([owner(), read(), t('Notes', '笔记')]);
    const draftName = id => `dayfly-note-draft:${owner()}:${id || 'new'}`;
    const active = () => !root.hidden && !motion.closing && ready() && owner() === activeOwner;
    function message(value, tone = value && typeof value === 'object' && value.message ? 'error' : 'info') {
      if (window.DailySpaceFeedback) window.DailySpaceFeedback.set(status, value, tone);
      else { status.textContent = value?.message || String(value || ''); status.dataset.feedback = tone; }
    }
    function formValue() {
      return { id: workingId, title: form.elements.title.value, body: form.elements.body.value,
        sourceUrl: form.elements.sourceUrl.value, tags: form.elements.tags.value, links: formLinks };
    }
    function stash() {
      if (mode !== 'edit' || !form || !active() || !draftKey) return;
      try { localStorage.setItem(draftKey, JSON.stringify({ ...formValue(), baseline })); } catch (_) { message(t('Draft could not be stored. Keep this editor open and retry saving.', '草稿未能保存，请保留编辑器并重试保存。')); }
    }
    function close(fromHistory = false, immediate = false) {
      if (!root.hidden && !motion.closing) stash();
      if (standalone && !fromHistory) { open(null, { list: true }); return; }
      motion.close(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); }, immediate);
      if (!fromHistory) historyController.back();
    }
    function open(id = null, options = {}) {
      if (!ready()) return false;
      const layout = window.DailySpaceLayoutMotion;
      const paintedTitle = layout?.captureTitle(standalone && !root.hidden ? mode === 'list' ? id ? content.querySelector(`[data-note-id="${CSS.escape(id)}"]`) : content.querySelector('[data-note-new]') : activeId ? form?.elements.title : heading : null);
      const interrupted = layout?.captureSurface(panel);
      const paintedOpacity = Number(getComputedStyle(content).opacity);
      layout?.cancel(panel);
      const nextMode = options.list ? 'list' : 'edit';
      const enteringEditor = standalone && !root.hidden && mode === 'list' && nextMode === 'edit';
      const returning = standalone && !root.hidden && mode === 'edit' && nextMode === 'list';
      const source = standalone && !root.hidden ? mode === 'list'
        ? id ? content.querySelector(`[data-note-id="${CSS.escape(id)}"]`) : content.querySelector('[data-note-new]')
        : activeId ? form?.elements.title : heading : null;
      const titleSnapshot = paintedTitle || layout?.captureTitle(source);
      const previousId = activeId;
      const fromSurface = returning || interrupted?.interrupted ? interrupted : enteringEditor ? layout?.captureSurface(id ? source?.closest('.notes-list-open') : source) : null;
      if (enteringEditor) rememberList(id);
      if (!root.hidden && owner() === activeOwner) stash();
      let retired = null, retiredBounds = null;
      if (returning && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        retiredBounds = content.getBoundingClientRect();
        retired = node('div', '', 'notes-panel continuity-retiring'); retired.setAttribute('aria-hidden', 'true'); retired.inert = true;
        retired.style.opacity = String(paintedOpacity);
        const body = node('div', '', content.className); body.append(...content.childNodes); retired.append(body);
        for (const item of retired.querySelectorAll('*')) { item.removeAttribute('id'); item.removeAttribute('name'); for (const key of Object.keys(item.dataset)) delete item.dataset[key]; }
      }
      activeOwner = owner(); if (standalone) pageOwner = activeOwner; trigger = document.activeElement; status.textContent = '';
      if (options.push !== false && !historyController.push({ mode: nextMode, id })) return false;
      motion.open();
      try { if (nextMode === 'list') showList(); else showEditor(id, options.link); }
      catch (error) { content.replaceChildren(); message(error); }
      if (standalone) {
        if (enteringEditor && mode === 'edit') panel.scrollIntoView({ block: 'start', behavior: 'instant' });
        const returnId = listReturn?.id || previousId;
        const destination = nextMode === 'list' ? returnId ? content.querySelector(`[data-note-id="${CSS.escape(returnId)}"]`) : content.querySelector('[data-note-new]') : null;
        const target = nextMode === 'list' ? destination?.querySelector('strong') || destination : id ? form?.elements.title : heading;
        if (retired) {
          const bounds = root.getBoundingClientRect();
          Object.assign(retired.style, { left: `${retiredBounds.left - bounds.left}px`, top: `${retiredBounds.top - bounds.top}px`, width: `${retiredBounds.width}px`, height: `${retiredBounds.height}px` }); root.append(retired);
        }
        const timing = layout?.surfaceTiming('panel', returning);
        if (fromSurface && (enteringEditor || returning && destination)) {
          layout?.morphSurface(panel, { host: root, from: fromSurface, to: returning ? layout.captureSurface(destination) : undefined, returning, above: returning, keepFill: returning, contents: returning ? [] : undefined, retiring: retired ? [retired] : [] });
        } else retired?.remove();
        layout?.carryTitle(titleSnapshot, target, { container: panel, returning, ...timing });
      }
      return true;
    }
    let filter = new URLSearchParams(location.search).get('filter') === 'inbox' ? 'inbox' : 'all';
    let categoryMenu = null;
    const glyphs = {
      pin: 'm8 3 8 0-2 6 4 4H6l4-4z M12 13v8',
      task: 'M3 5h11M3 10h7m4 5 3 3 5-7', agent: 'M4 4h16v12H9l-5 4z M8 9h8',
      context: 'M4 5h7v14H4z M14 7h6m-6 5h6m-6 5h4',
      more: 'M4 12h1m6 0h1m6 0h1', tag: 'M3 4h8l10 10-7 7L3 10z M7 7h1',
      plus: 'M12 5v14M5 12h14',
      detail: 'M5 4h11l3 3v13H5zM8 10h8M8 14h6',
    };
    function iconButton(key, label, run) {
      const btn = action('', run, 'note-icon');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', glyphs[key]);
      svg.append(path); btn.append(svg); btn.setAttribute('aria-label', label); btn.title = label;
      return btn;
    }
    function closeCategory(focus = false) {
      if (!categoryMenu) return;
      const { popup, toggle } = categoryMenu;
      window.DailySpaceLayoutMotion?.menuMotion(toggle, popup, false);
      categoryMenu.controller?.abort(); categoryMenu = null; popup.remove(); toggle.setAttribute('aria-expanded', 'false');
      if (focus && toggle.isConnected) toggle.focus({ preventScroll:true });
    }
    document.addEventListener('pointerdown', event => {
      if (categoryMenu && !categoryMenu.popup.contains(event.target) && !categoryMenu.toggle.contains(event.target)) closeCategory();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && categoryMenu) { event.preventDefault(); closeCategory(true); }
    });
    function chooseCategory(toggle, chosen, apply, createOnly = false) {
      const same = categoryMenu?.toggle === toggle; closeCategory();
      if (same || !active()) return;
      const popup = node('div', '', 'note-category-menu');
      const who = owner();
      const run = (tag, isNew) => {
        if (!active() || owner() !== who || !popup.isConnected) return;
        try { apply(tag, isNew); closeCategory(true); } catch (error) { message(error); }
      };
      popup.setAttribute('role','group'); popup.setAttribute('aria-label', t('Categories','分类'));
      if (!createOnly) for (const tag of Core.categories(read())) {
        const btn = action(tag, () => run(tag,false)); btn.setAttribute('aria-pressed', String(chosen.includes(tag)));
        popup.append(btn);
      }
      const input = node('input'); input.placeholder = t('Category name','分类名称');
      input.setAttribute('aria-label',input.placeholder); input.maxLength = 32;
      const add = action(t('Create','新建'), submit);
      function submit() { const [name] = Core.labels([input.value]); if (name) run(name,true); else input.focus(); }
      input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); submit(); } });
      const row = node('div','','note-category-new'); row.append(input,add); popup.append(row);
      toggle.setAttribute('aria-expanded','true');
      popup.setAttribute('popover','manual');
      toggle.after(popup);
      popup.showPopover();
      categoryMenu = { popup, toggle };
      function place() {
        if (!popup.isConnected) return;
        const anchor = toggle.getBoundingClientRect();
        const floor = Math.min(innerHeight, document.querySelector('body.has-mobile-dock .bento-rail')?.getBoundingClientRect().top || innerHeight);
        const bounds = popup.getBoundingClientRect();
        popup.style.left = Math.max(8, Math.min(anchor.left, document.documentElement.clientWidth-bounds.width-8))+'px';
        popup.style.top = Math.max(8, anchor.bottom+bounds.height+4 <= floor ? anchor.bottom+4 : Math.min(floor,anchor.top)-bounds.height-4)+'px';
      }
      place();
      window.DailySpaceLayoutMotion?.menuMotion(toggle, popup, true);
      const controller = new AbortController();
      categoryMenu.controller = controller;
      window.addEventListener('resize',place,{signal:controller.signal});
      document.addEventListener('scroll',place,{capture:true,signal:controller.signal});
      if (createOnly || !popup.querySelector('[aria-pressed]')) input.focus({preventScroll:true});
      else popup.querySelector('[aria-pressed]').focus({preventScroll:true});
    }
    function stream() {
      const expanded = new Set();
      const who = owner(), draft = 'dayfly-note-capture:' + who;
      const current = () => active() && mode === 'list' && owner() === who && capture.isConnected;
      const capture = node('form','','note-capture'); capture.setAttribute('aria-label',t('Quick note','速记'));
      let saved = {}; try { saved = parse(draft) || {}; } catch (_) {}
      const text = node('textarea'); text.rows=2; text.maxLength=10000;
      text.placeholder=t('Write a note…','随手记点什么…'); text.setAttribute('aria-label',t('Quick note','速记')); text.value=saved.body || '';
      const tags = Core.labels(saved.tags);
      const url = node('input'); url.type='url'; url.placeholder=t('Original link','原文链接'); url.setAttribute('aria-label',url.placeholder); url.value=saved.url || '';
      const link = node('select'); link.setAttribute('aria-label',t('Related item','关联条目'));
      link.append(new Option(t('Choose a related item','选择关联条目'),''));
      for (const e of entities()) link.append(new Option(e.label,e.type+':'+e.id)); link.value=saved.link || '';
      const extra=node('details','','note-extra'), summary=node('summary');
      const linkLabel=t('Add link','添加关联');
      summary.setAttribute('aria-label',linkLabel); summary.title=linkLabel;
      summary.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m10 14 4-4m-5 1-3 3a3.5 3.5 0 0 0 5 5l3-3m1-3 3-3a3.5 3.5 0 0 0-5-5l-3 3"/></svg>';
      summary.append(node('span',linkLabel)); extra.append(summary,link,url); extra.open=Boolean(saved.link||saved.url);
      const stashQuick=()=>{ if(current()) try { localStorage.setItem(draft,JSON.stringify({body:text.value,tags,url:url.value,link:link.value})); } catch(error){message(error);} };
      const cat=action('',()=>chooseCategory(cat,tags,(tag,isNew)=>{
        const state=read(); const i=tags.indexOf(tag);
        if(i<0 && tags.length>=12) throw new Error(t('Choose at most 12 tags','最多选择 12 个标签'));
        if(i>=0 && !isNew) tags.splice(i,1); else if(i<0) tags.push(tag);
        stashQuick(); labelCat();
        if(isNew && !state.categories.includes(tag)) write({...state,categories:[...state.categories,tag]});
      }),'note-classify');
      const labelCat=()=>{
        const label=node('span',tags.join(' · ') || t('Inbox','待整理'));
        cat.replaceChildren(label);
      }; labelCat();
      cat.setAttribute('aria-expanded','false');
      const tag=iconButton('tag',t('Insert hashtag','插入标签'),()=>{
        const start=text.selectionStart, end=text.selectionEnd;
        text.setRangeText((start && !/\s/.test(text.value[start-1])?' #':'#'),start,end,'end');text.focus();stashQuick();
      });
      const send=node('button',t('Save note','记一笔'),'notes-primary'); send.type='submit';
      const bar=node('div','','note-capture-bar'); const slot=node('div','','note-menu-slot');slot.append(cat);
      const advanced=iconButton('detail',t('Detailed note','详细笔记'),()=>open());advanced.dataset.noteNew='';
      bar.append(slot,tag,extra,advanced,send); capture.append(text,bar);
      let ime=false;
      capture.addEventListener('compositionstart',()=>{ime=true;});capture.addEventListener('compositionend',()=>{ime=false;stashQuick();});
      capture.addEventListener('input',stashQuick);capture.addEventListener('change',stashQuick);
      text.addEventListener('keydown',e=>{if(e.key==='Enter' && (e.metaKey||e.ctrlKey) && !ime && !e.isComposing){e.preventDefault();capture.requestSubmit();}});
      capture.addEventListener('submit',e=>{
        e.preventDefault(); if(!current()||ime||!text.value.trim()) return;
        try {
          if(url.value && !Core.safeUrl(url.value)) throw new Error(t('Use an http or https link.','请使用 http 或 https 链接。'));
          const split=link.value.indexOf(':');
          const next=Core.upsert(read(),{id:crypto.randomUUID(),body:text.value,tags,sourceUrl:url.value,links:split>0?[{type:link.value.slice(0,split),id:link.value.slice(split+1)}]:[]});
          write(next); localStorage.removeItem(draft); filter='all'; query=''; showList();
          content.querySelector('.note-capture textarea').focus({preventScroll:true});message(t('Note saved.','已记下。'),'success');
        } catch(error){message(error);}
      });
      const controls=node('div','','notes-controls stream-filters'),chips=node('div','','note-filter-chips'),search=node('input');
      search.type='search';search.placeholder=t('Search notes','搜索笔记'); search.setAttribute('aria-label',search.placeholder);search.value=query;
      const list=node('ul','','notes-list note-stream');list.id='notes-list';
      controls.append(chips,search);content.append(capture,controls,list);
      placeNoteTools();
      function fitCapture() {
        text.style.height='auto';
        text.style.height=text.scrollHeight + (text.offsetHeight-text.clientHeight) + 'px';
      }
      text.addEventListener('input',fitCapture);
      requestAnimationFrame(fitCapture);
      function update(note, patch, category) {
        if(!current())return;
        const state=read(),latest=state.notes.find(n=>n.id===note.id);
        if(JSON.stringify(latest)!==JSON.stringify(note)) throw new Error(t('This note changed. Reopen it to continue.','笔记已有更改，请重新打开。'));
        if(category && !state.categories.includes(category))state.categories.push(category);
        const changed = { ...latest, ...patch };
        if (patch.body !== undefined && latest.title === latest.body.split('\n')[0].trim().slice(0, 80)) changed.title = '';
        write(Core.upsert(state, changed));
      }
      function card(note) {
        const item=node('li','','note-card'); item.dataset.cardId=note.id;
        const head=node('div','','note-card-head'), stamp=node('time');
        if(note.updatedAt || note.createdAt){const date=new Date(note.updatedAt||note.createdAt);stamp.dateTime=date.toISOString();stamp.textContent=date.toLocaleString(window.DailySpaceI18n?.localeTag?.(),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}
        const edit=action('',()=>open(note.id),'notes-list-open note-stamp');
        edit.dataset.noteId=note.id;edit.title=t('Edit note','编辑笔记')+' · '+note.title;
        edit.setAttribute('aria-label',edit.title);
        edit.append(stamp.textContent ? stamp : t('Edit note','编辑笔记'));
        const pin=iconButton('pin',t('Pin note','置顶笔记'),()=>{try{update(note,{pinned:!note.pinned});}catch(e){message(e);}});
        pin.classList.add('note-pin');pin.setAttribute('aria-pressed',String(note.pinned));
        const more=node('details','','note-more'), toggle=node('summary','⋯');
        toggle.setAttribute('aria-label',t('More note actions','更多笔记操作'));
        more.append(toggle,action(t('Edit note','编辑笔记'),()=>open(note.id)),action(t('Ask Agent','询问 Agent'),()=>{if(current())askAgent(note);}));
        head.append(edit);if(note.pinned)head.append(node('small',t('Pinned','已置顶')));
        head.append(pin,more);item.append(head);
        if(note.title!==note.body.split('\n')[0].trim().slice(0,80))item.append(node('strong',note.title));
        const body=node('div','','note-card-text'),lines=note.body.split('\n');
        for(const [index,line] of lines.entries()){
          const match=/^(\s*- \[)([ xX])(\]\s*)(.*)$/.exec(line);
          if(!match){body.append(node('div',line||'\u00a0'));continue;}
          const label=node('label','','note-check'),box=node('input');box.type='checkbox';box.checked=match[2]!==' ';
          box.addEventListener('change',()=>{try{const next=[...lines];next[index]=match[1]+(box.checked?'x':' ')+match[3]+match[4];update(note,{body:next.join('\n')});}catch(e){box.checked=!box.checked;message(e);}});
          label.append(box,node('span',match[4]));body.append(label);
        }
        item.append(body);
        if(lines.length>6||note.body.length>320){
          body.classList.toggle('note-collapsed',!expanded.has(note.id)); const expand=action(expanded.has(note.id)?t('Show less','收起'):t('Read more','展开全文'),()=>{
            const collapsed=body.classList.toggle('note-collapsed');if(collapsed)expanded.delete(note.id);else expanded.add(note.id);expand.setAttribute('aria-expanded',String(!collapsed));expand.textContent=collapsed?t('Read more','展开全文'):t('Show less','收起');});
          expand.setAttribute('aria-expanded',String(expanded.has(note.id)));item.append(expand);
        }
        for(const rel of note.links){const a=node('a',entityLabel(rel),'note-link');a.href=Core.href(rel);item.append(a);}
        const foot=node('div','','note-card-foot');
        const pick=btn=>chooseCategory(btn,note.tags,(tag,isNew)=>{
          const selected=note.tags.includes(tag);
          const next=selected&&!isNew?note.tags.filter(v=>v!==tag):Core.labels([...note.tags,tag]);
          update(note,{tags:next},isNew?tag:null);
        });
        for(const tag of note.tags.length?note.tags:[null]){
          const slot=node('span','','note-menu-slot'),btn=action(tag || t('+ Categorize…','+ 归类到…'),()=>pick(btn),tag?'note-tag':'note-classify');
          btn.setAttribute('aria-expanded','false');slot.append(btn);foot.append(slot);
        }
        const actions=node('div','','note-operations');
        const task=iconButton('task',t('Create task','生成今日任务'),()=>{if(current())createTask(note);});
        const context=iconButton('context',t('Agent context','Agent 资料'),()=>{if(!current())return;try{selectNote(note.id,!selectedIds().includes(note.id));context.setAttribute('aria-pressed',String(selectedIds().includes(note.id)));}catch(e){message(e);}});
        context.setAttribute('aria-pressed',String(selectedIds().includes(note.id)));
        task.append(node('span',t('Create task','转为任务')));context.append(node('span',t('Agent context','Agent 资料')));
        context.classList.add('note-context');
        actions.append(task); (phoneLayout.matches ? more : actions).append(context);
        more.append(action(t('Delete note', '删除笔记'), () => {
          if (current() && item.isConnected) deleteNote(note.id, JSON.stringify(note));
        }, 'note-delete'));
        foot.append(actions);item.append(foot);return item;
      }
      function renderCards(){
        const state=read();
        const matches=n=>filter==='all'||(filter==='inbox'&&!n.tags.length)||(filter==='pinned'&&n.pinned)||(filter.startsWith('tag:')&&n.tags.includes(filter.slice(4)));
        const visible=state.notes.filter(n=>matches(n)&&[n.title,n.body,...n.tags].join(' ').toLowerCase().includes(query.toLowerCase()));
        visible.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||(b.createdAt||0)-(a.createdAt||0));
        list.replaceChildren(...visible.map(card));
        if(!visible.length)list.append(node('li',query?t('No matching notes','没有匹配的笔记'):t('No notes here yet','这里还没有笔记'),'notes-helper'));
        chips.replaceChildren();
        function chip(id,label,count){
          const btn=action(label,()=>{filter=id;renderCards();chips.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});},'note-filter');
          btn.append(node('span',String(count)));btn.setAttribute('aria-pressed',String(id===filter));btn.dataset.noteFilter=id;
          if(id==='inbox'&&count)btn.classList.add('has-inbox');chips.append(btn);
        }
        chip('all',t('All','全部'),state.notes.length);chip('inbox',t('Inbox','待整理'),state.notes.filter(n=>!n.tags.length).length);chip('pinned',t('Pinned','置顶'),state.notes.filter(n=>n.pinned).length);
        for(const tag of Core.categories(state))chip('tag:'+tag,tag,state.notes.filter(n=>n.tags.includes(tag)).length);
        const slot=node('div','','note-menu-slot');const add=action(t('+ New category','+ 新建分类'),()=>chooseCategory(add,[],tag=>{
          const latest=read();write({...latest,categories:Core.labels([...latest.categories,tag])});
        },true));slot.append(add);chips.append(slot);
      }
      refreshStream = () => {
        const el = categoryMenu?.toggle || document.activeElement;
        const item = el?.closest('[data-card-id]'), selector = 'button,input,a';
        const index = item ? [...item.querySelectorAll(selector)].indexOf(el) : -1;
        const chipId = el?.dataset.noteFilter;
        if (categoryMenu && !capture.contains(categoryMenu.toggle)) closeCategory();
        renderCards();
        if (index >= 0) {
          const row = list.querySelector('[data-card-id="' + CSS.escape(item.dataset.cardId) + '"]');
          (row?.querySelectorAll(selector)[index] || chips.querySelector('[aria-pressed=true]'))?.focus({preventScroll:true});
        } else if (chipId) chips.querySelector('[data-note-filter="' + CSS.escape(chipId) + '"]')?.focus({preventScroll:true});
      };
      search.addEventListener('input',()=>{query=search.value;renderCards();});renderCards();
    }

    function editorLayer(editing) {
      if (!standalone) return;
      panel.setAttribute('role', editing ? 'dialog' : 'region');
      if (editing) {
        panel.setAttribute('aria-modal','true');root.dataset.dialogRoot = '';
        closeButton.dataset.dialogClose = '';
      } else {
        panel.removeAttribute('aria-modal');delete root.dataset.dialogRoot;delete closeButton.dataset.dialogClose;
      }
    }
    function showList() {
      closeCategory(); editorLayer(false);
      window.DailySpaceLayoutMotion?.cancel(panel);
      const leavingEditor = mode === 'edit', previousId = activeId;
      listSignature = listVersion();
      mode = 'list'; root.dataset.noteView = mode; form = null; activeId = null; draftKey = ''; heading.textContent = t('Notes', '笔记'); content.replaceChildren();
      panel.querySelector('.notes-footer')?.remove();
      content.className = 'notes-body';
      if (standalone) {
        stream(); if (leavingEditor) restoreList(previousId);
        return;
      }
      const controls = node('div', '', 'notes-controls'), search = node('input'); search.type = 'search'; search.placeholder = t('Search notes or tags', '搜索笔记或标签'); search.setAttribute('aria-label', search.placeholder); search.value = query;
      const list = node('ul', '', 'notes-list'); list.id = 'notes-list';
      const render = () => {
        const notes = read().notes.filter(note => `${note.title} ${note.body} ${note.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
        list.replaceChildren();
        for (const note of notes) {
          const li = node('li'), control = action('', () => open(note.id), 'notes-list-open'); control.dataset.noteId = note.id;
          control.append(node('strong', note.title), node('span', note.body.replace(/\s+/g, ' ').slice(0, 110) || note.tags.map(tag => `#${tag}`).join(' ')));
          li.append(control); list.append(li);
        }
        if (!notes.length) list.append(node('li', t('Save an idea, a link or something worth keeping.', '记下想法、链接，或值得保留的资料。'), 'notes-helper'));
      };
      search.addEventListener('input', () => { query = search.value; render(); });
      const create = action(t('New note', '新建笔记'), () => open()); create.dataset.noteNew = '';
      controls.append(search, create); content.append(controls, list); render(); if (!standalone) search.focus({ preventScroll: true });
      if (standalone && leavingEditor) restoreList(previousId);
    }
    function showEditor(id, initialLink) {
      window.DailySpaceLayoutMotion?.cancel(panel);
      const state = read(), stored = id ? state.notes.find(note => note.id === id) : null;
      if (id && !stored) { showList(); message(t('This note is no longer available.', '这篇笔记已不存在。')); return; }
      closeCategory(); editorLayer(true);
      mode = 'edit'; root.dataset.noteView = mode; activeId = id; draftKey = draftName(id); baseline = JSON.stringify(stored);
      let draft = null; try { draft = parse(draftKey); } catch (_) {}
      const value = draft || stored || { title: '', body: '', tags: [], links: initialLink ? [initialLink] : [] };
      workingId = stored?.id || Core.normalizeNote({ ...value, title: value.title || 'draft' })?.id || crypto.randomUUID();
      if (draft?.baseline !== undefined) {
        try { baseline = JSON.stringify(Core.normalizeNote(JSON.parse(draft.baseline))); }
        catch (_) { baseline = draft.baseline; }
      }
      formLinks = Core.links(value.links);
      heading.textContent = stored ? t('Note', '笔记') : t('New note', '新建笔记');
      content.replaceChildren(); content.className = 'notes-body notes-editor-body';
      const back = action(t('All notes', '全部笔记'), () => { if (standalone) open(null, { list: true }); else { stash(); historyController.push({ mode: 'list' }); showList(); } });
      form = node('form', '', 'notes-form'); form.id = 'notes-form'; form.autocomplete = 'off';
      const fields = node('div', '', 'notes-edit-fields');
      function field(name, label, tag = 'input') {
        const wrap = node('label', label), input = node(tag); input.name = name;
        if (tag === 'input') input.type = name === 'sourceUrl' ? 'url' : 'text';
        input.value = name === 'tags' && Array.isArray(value[name]) ? value[name].join(', ') : value[name] || '';
        input.maxLength = name === 'body' ? 10000 : name === 'title' ? 80 : name === 'sourceUrl' ? 2000 : 500;
        if (tag === 'textarea') input.rows = 7;
        wrap.append(input); fields.append(wrap); return input;
      }
      const title = field('title', t('Title', '标题')); field('body', t('Text · Markdown is kept as plain text', '正文 · Markdown 按纯文本保留'), 'textarea'); field('sourceUrl', t('Original link (optional)', '原文链接（可选）')); field('tags', t('Tags, separated by commas', '标签，以逗号分隔'));
      const relationLabel = node('p', t('Related tasks, project cards and trips', '关联任务、项目卡片与旅行'), 'notes-helper');
      const picker = node('div', '', 'notes-link-picker'), select = node('select'); select.name = 'relation'; select.setAttribute('aria-label', t('Choose a related item', '选择关联条目'));
      select.append(new Option(t('Choose a related item', '选择关联条目'), ''));
      for (const item of entities()) select.append(new Option(item.label, `${item.type}:${item.id}`));
      const linked = node('ul', '', 'notes-links');
      function renderLinks() {
        linked.replaceChildren();
        for (const link of formLinks) {
          const li = node('li'), anchor = node('a', entityLabel(link)); anchor.href = Core.href(link);
          const remove = action('×', () => { formLinks = formLinks.filter(item => item !== link); renderLinks(); stash(); }); remove.setAttribute('aria-label', t('Unlink item', '取消关联'));
          li.append(anchor, remove); linked.append(li);
        }
      }
      picker.append(select, action(t('Link', '关联'), () => {
        if (!select.value) return;
        const split = select.value.indexOf(':'), link = { type: select.value.slice(0, split), id: select.value.slice(split + 1) };
        if (formLinks.length >= 20) { message(t('Keep at most 20 links per note.', '每篇笔记最多关联 20 个条目。')); return; }
        formLinks = Core.links([...formLinks, link]); renderLinks(); stash(); select.value = '';
      })); renderLinks();
      const selectedLabel = node('label', '', 'notes-context-toggle'), include = node('input'); include.type = 'checkbox'; include.name = 'agentContext'; include.checked = selectedIds().includes(workingId);
      selectedLabel.append(include, node('span', t('Use this saved note as Agent context', '将这篇已保存笔记选为代理资料')));
      include.addEventListener('change', () => { try { selectNote(workingId, include.checked); message(''); } catch (error) { include.checked = false; message(error); } });
      const more = node('div', '', 'notes-note-actions');
      more.append(action(t('Create task', '生成任务'), () => createTask()), action(t('Ask Agent', '询问代理'), () => askAgent()));
      fields.append(relationLabel, picker, linked, selectedLabel, more);
      const footer = node('div', '', 'notes-footer'), save = node('button', t('Save note', '保存笔记'), 'notes-primary');
      const remove = action(t('Delete note', '删除笔记'), () => {
        if (footer.isConnected && activeId) deleteNote(activeId, baseline);
      }, 'note-delete');
      remove.hidden = !stored;
      save.type = 'submit'; save.setAttribute('form', 'notes-form'); footer.append(remove, save);
      form.append(fields); content.append(back, form); panel.querySelector('.notes-footer')?.remove(); panel.append(footer);
      form.addEventListener('input', stash); form.addEventListener('change', stash);
      form.addEventListener('compositionstart', () => { composing = true; }); form.addEventListener('compositionend', () => { composing = false; stash(); });
      form.addEventListener('submit', event => { event.preventDefault(); if (!composing && !motion.closing) saveEditor(); });
      if (draft) message(t('Draft restored. Save when ready.', '已恢复草稿，准备好后保存。'));
      if (draft && JSON.stringify(stored || null) !== baseline) showConflict(stored);
      title.focus({ preventScroll: true });
    }
    function showConflict(saved) {
      if (!form) return;
      form.querySelector('.notes-conflict')?.remove();
      const box = node('section', '', 'notes-conflict'), summary = node('p', t('The saved note changed while this draft was open. Choose which text to continue with.', '已保存笔记在草稿编辑期间发生更改，请选择继续使用哪个版本。'), 'notes-helper');
      const preview = node('details'); preview.append(node('summary', t('View saved version', '查看已保存版本')), node('p', saved?.title || t('This note was deleted.', '这篇笔记已删除。')), node('pre', saved?.body || ''));
      const choices = node('div', '', 'notes-note-actions');
      choices.append(action(t('Continue with my draft', '继续使用我的草稿'), () => {
        baseline = JSON.stringify(saved || null); activeId = saved?.id || null;
        panel.querySelector('.notes-footer .note-delete').hidden = !activeId;
        box.remove(); stash(); message(t('Draft kept. Review it and save when ready.', '已保留草稿，检查后可重新保存。'));
      }), action(t('Use saved version', '使用已保存版本'), () => {
        try { localStorage.removeItem(draftKey); } catch (_) {}
        if (saved) { showEditor(saved.id); message(''); } else { draftKey = ''; form = null; showList(); }
      }));
      box.append(summary, preview, choices); form.prepend(box);
    }
    function saveEditor() {
      if (!active() || mode !== 'edit' || composing || !form.reportValidity()) return null;
      try {
        const current = read(), existing = current.notes.find(note => note.id === workingId) || null;
        if (JSON.stringify(existing) !== baseline) { stash(); showConflict(existing); message(t('Review the saved version before replacing it.', '请先检查已保存版本，再决定是否替换。')); return null; }
        const input = formValue();
        if (input.sourceUrl.trim() && !Core.safeUrl(input.sourceUrl)) throw new Error(t('Use a complete http or https link without a username or password.', '请输入完整的 http 或 https 链接，且不要包含账号密码。'));
        const next = write(Core.upsert(current, input));
        const saved = next.notes.find(note => note.id === workingId);
        activeId = saved.id; baseline = JSON.stringify(saved);
        // Back stashes the visible fields. Match the generated title, inline
        // hashtags and canonical URL so a saved note isn't mistaken for a draft.
        form.elements.title.value = saved.title;
        form.elements.body.value = saved.body;
        form.elements.tags.value = saved.tags.join(', ');
        form.elements.sourceUrl.value = saved.sourceUrl || '';
        heading.textContent = t('Note', '笔记');
        panel.querySelector('.notes-footer .note-delete').hidden = false;
        try { localStorage.removeItem(draftKey); } catch (_) {}
        draftKey = draftName(saved.id); historyController.push({ mode: 'edit', id: saved.id });
        message(t('Saved on this device.', '已保存到本机。'), 'success'); return saved;
      } catch (error) { message(error); return null; }
    }
    function deleteNote(id, expected) {
      if (!active()) return;
      try {
        const who = owner(), editing = mode === 'edit', current = read();
        const index = current.notes.findIndex(item => item.id === id), note = current.notes[index];
        if (!note || JSON.stringify(note) !== expected) {
          if (editing) { stash(); showConflict(note); }
          else refresh();
          message(t('The note changed. Review it before deleting.', '笔记已有更改，请检查后再删除。'));
          return;
        }
        // Leaving the editor also stashes unchanged fields. Only interrupt a
        // card deletion when there are actual edits to review.
        const key = draftName(id), rawDraft = localStorage.getItem(key);
        if (!editing && rawDraft) {
          let draft;
          try { draft = JSON.parse(rawDraft); } catch (_) { /* Keep unreadable drafts until reviewed. */ }
          if (!draft || typeof draft !== 'object') {
            open(id);
            message(t('This draft could not be read. Check the saved note before deleting.', '无法读取草稿，请检查已保存的笔记后再删除。'));
            return;
          }
          if (draft.title !== note.title || draft.body !== note.body || draft.sourceUrl !== (note.sourceUrl || '') ||
              draft.tags !== note.tags.join(', ') || JSON.stringify(draft.links) !== JSON.stringify(note.links)) {
            open(id);
            message(t('Review your unsaved draft before deleting.', '有未保存的草稿，请检查后再删除。'));
            return;
          }
        }
        write({ ...current, notes: current.notes.filter(item => item.id !== id) });
        try { if (rawDraft && localStorage.getItem(key) === rawDraft) localStorage.removeItem(key); } catch (_) {}
        try { selectNote(id, false); } catch (_) {}
        if (editing) {
          draftKey = ''; form = null; historyController.push({ mode: 'list' }); showList();
        }
        message('');
        const undo = () => {
          if (!ready() || owner() !== who) return;
          try {
            const value = read();
            if (value.notes.some(item => item.id === id)) return;
            value.notes.splice(index, 0, note);
            write(value);
            if (rawDraft && !localStorage.getItem(key)) localStorage.setItem(key, rawDraft);
          } catch (error) { message(error); }
        };
        // Offer one reachable action. The shared bar is outside a modal's focus trap.
        if (standalone && window.DailySpaceUndo) {
          window.DailySpaceUndo.offer(t('Note deleted', '已删除笔记'), undo);
        } else {
          const inlineUndo = action(t('Undo delete', '撤销删除'), undo); content.querySelector('.notes-controls')?.append(inlineUndo);
          setTimeout(() => inlineUndo.remove(), 6000);
        }
      } catch (error) { message(error); }
    }
    function createTask(savedNote) {
      const note = savedNote || saveEditor(); if (!note) return;
      if (!Tasks?.saveTask) { location.href = `todo.html?focus=note&id=${encodeURIComponent(note.id)}`; return; }
      try {
        const tasks = Tasks.getTasks();
        const existing = note.links.find(link => link.type === 'todo' && tasks.some(task => task.id === link.id));
        if (existing) { message(t('This note already links to a task. Open it from Related items.', '这篇笔记已有任务，请从关联条目打开。')); return; }
        const noteUrl = new URL(`notes.html?id=${encodeURIComponent(note.id)}`, location.href).href;
        // A previous task save can have succeeded while its note link failed.
        // Recover that relation on retry instead of creating another task.
        const legacyUrl = new URL(`todo.html?focus=note&id=${encodeURIComponent(note.id)}`, location.href).href;
        const task = tasks.find(item => [noteUrl, legacyUrl].some(url => item.sourceUrl === url || String(item.notes || '').includes(url))) ||
          Tasks.saveTask({ text: note.title, notes: `${note.body.slice(0, 9500)}\n\n${t('Source note', '来源笔记')}: ${noteUrl}`, sourceUrl: noteUrl, inbox: !savedNote, plannedDate: savedNote ? window.DailySpaceFocusCore.localDate() : null, dueDate: savedNote ? window.DailySpaceFocusCore.localDate() : null, dueTime: null, categoryId: null, repeat: null });
        if (!task?.id) throw new Error(t('The task could not be created.', '任务未能创建。'));
        const current = read(), latest = current.notes.find(item => item.id === note.id);
        if (!latest) throw new Error(t('This note was removed.','这篇笔记已被删除。'));
        const next = write(Core.upsert(current, { ...latest, links: [...latest.links, { type: 'todo', id: task.id }] }));
        const updated = next.notes.find(item => item.id === note.id);
        if (!savedNote) { baseline = JSON.stringify(updated); formLinks = updated.links; showEditor(note.id); }
        message(t('Task created in the workbench. Both records keep their link.', '已在工作台生成任务，并保留双向关联。'));
      } catch (error) { message(error); }
    }
    function askAgent(savedNote) {
      const note = savedNote || saveEditor(); if (!note) return;
      try { selectNote(note.id, true); } catch (error) { message(error); return; }
      if (!window.DailySpaceAgentUi) { message(t('Open the workbench to ask Agent about this saved note.', '可回到工作台，向代理询问这篇已保存笔记。')); return; }
      const who = owner();
      if (!savedNote) close();
      setTimeout(() => {
        if (!ready() || owner() !== who) return;
        window.DailySpaceAgentUi.setOpen(true); window.DailySpaceAgentUi.focusComposer();
        const input = document.querySelector('.todo-agent-input');
        if (input && !input.value) input.value = t('Summarize the selected notes and suggest a next step, citing sources.', '请总结选中的笔记，建议下一步，并标明来源。');
      }, 180);
    }
    function renderRelated(host, entity) {
      if (!host || !entity?.id || !ready()) return;
      let block = [...host.children].find(child => child.classList.contains('notes-related'));
      const notes = Core.forEntity(read(), entity), signature = JSON.stringify([owner(), entity, notes.map(note => [note.id, note.title])]);
      if (block?.dataset.signature === signature) return;
      if (!block) { block = node('section', '', 'notes-related'); host.append(block); }
      block.dataset.signature = signature; block.dataset.notesEntity = `${entity.type}:${entity.id}`; block.replaceChildren(node('h3', t('Related notes', '相关笔记')));
      const links = node('div', '', 'notes-related-list');
      for (const note of notes) links.append(action(note.title, () => open(note.id)));
      const add = action(t('Add note', '添加笔记'), () => open(null, { link: entity })); add.dataset.relatedNoteAdd = ''; links.append(add); block.append(links);
    }
    function relations() {
      relationQueued = false;
      if (!ready()) { document.querySelectorAll('.notes-related').forEach(el => el.remove()); return; }
      try {
        const desktop = document.querySelector('.task-desktop-editor:not([hidden]):not(.is-closing)');
        const taskId = history.state?.workspaceSheet?.key === 'task-details' ? history.state.workspaceSheet.data?.id : history.state?.mobileTaskSheet ? history.state.taskId : null;
        const mobile = document.querySelector('#m-task-editor:not([hidden]):not(.is-closing)');
        if (taskId) renderRelated(desktop?.querySelector('.task-desktop-body') || mobile?.querySelector('form'), { type: 'todo', id: taskId });
        document.querySelectorAll('[data-entry-id] .planner-card-drawer-inner').forEach(host => renderRelated(host, { type: 'planner', id: host.closest('[data-entry-id]').dataset.entryId }));
        const trip = window.DailySpaceTravel?.state()?.trip;
        if (trip) renderRelated(document.getElementById('travel-workspace'), { type: 'trip', id: trip.id });
      } catch (_) { /* Invalid legacy data remains available through its original editor. */ }
    }
    function queueRelations() { if (!relationQueued) { relationQueued = true; queueMicrotask(relations); } }
    const api = { ready, open, list: () => read().notes, forEntity: (entity, id) => Core.forEntity(read(), typeof entity === 'string' ? { type: entity, id } : entity),
      context: selectedContext, selectedContext, select: selectNote, read, save: input => { const next = write(Core.upsert(read(), input)); return next.notes.find(note => note.id === input.id); } };
    window.DailySpaceNotes = api;
    function refresh() {
      if (standalone) { document.getElementById('toolbox-title').textContent = t('Notes', '笔记'); document.getElementById('toolbox-description').textContent = t('Ideas and references, connected to your work.', '记录想法与资料，连接日常工作。'); document.title = `${t('Notes', '笔记')} · ghostly`; }
      if (!root.hidden && (!ready() || owner() !== activeOwner)) { draftKey = ''; form = null; close(true, true); }
      if (!ready() || (pageOwner && owner() !== pageOwner)) { closeCategory(); filter='all'; query=''; listReturn=null; if(root.hidden)content.replaceChildren(); }
      if (standalone && pageOwner && owner() !== pageOwner) { history.replaceState({ ...history.state, notesPage: { mode: 'list' } }, '', 'notes.html'); pageOwner = owner(); }
      if (standalone && root.hidden && ready()) openFromUrl();
      if (active() && mode === 'list') {
        try {
          if (listSignature !== listVersion()) {
            if (standalone && refreshStream) { listSignature = listVersion(); refreshStream(); queueRelations(); return; }
            const focused = document.activeElement, search = content.querySelector('input[type=search]');
            const selection = focused === search ? [search.selectionStart, search.selectionEnd] : null;
            const noteId = focused?.dataset.noteId, creating = focused?.hasAttribute('data-note-new');
            showList();
            if (selection) { const next = content.querySelector('input[type=search]'); next.focus({ preventScroll: true }); next.setSelectionRange(...selection); }
            else if (noteId) content.querySelector(`[data-note-id="${CSS.escape(noteId)}"]`)?.focus({ preventScroll: true });
            else if (creating) content.querySelector('[data-note-new]')?.focus({ preventScroll: true });
          }
        } catch (error) { message(error); }
      }
      queueRelations();
    }
    for (const event of ['daily-space-notes-updated', 'daily-space-agent-data-updated', 'daily-space-user-sync-updated', 'daily-space-travel-view-updated', 'storage']) window.addEventListener(event, refresh);
    window.addEventListener('daily-space-auth-updated', () => { window.DailySpaceLayoutMotion?.cancel(panel); listReturn = null; draftKey = ''; form = null; activeOwner = ''; close(true, true); refresh(); });
    window.addEventListener('daily-space-locale-changed', () => { if (!root.hidden) { if (standalone) { stash(); refresh(); openFromUrl(); } else close(); } queueRelations(); });
    window.addEventListener('pagehide', stash);
    new MutationObserver(queueRelations).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    function openFromUrl() {
      const params = new URLSearchParams(location.search);
      open(params.get('id'), { list: !params.has('id') && !params.has('new'), push: false });
    }
    window.addEventListener('popstate', () => { if (standalone) openFromUrl(); else refresh(); });
    if (standalone) { const params = new URLSearchParams(location.search); history.replaceState({ ...history.state, notesPage: { mode: params.has('id') || params.has('new') ? 'edit' : 'list', id: params.get('id') } }, '', location.href); }
    refresh();
    const target = new URLSearchParams(location.search);
    let targetOpened = false;
    function openTarget() {
      if (standalone || targetOpened || target.get('focus') !== 'note' || !ready()) return;
      targetOpened = true; open((target.get('id') || '').slice(0, 120));
    }
    openTarget(); window.addEventListener('daily-space-user-sync-updated', openTarget);
  }
  if (document.readyState === 'loading') document.addEventListener(window.DayflyArrival?.tools || 'DOMContentLoaded', boot, { once: true }); else boot();
})();
