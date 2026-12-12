// Page-local time lens. Only the illustrated sky and the upcoming event use
// this clock. Scheduling, focus, spending and account preferences use real time.
(() => {
  const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
  const pad = n => String(n).padStart(2, '0');
  const stamp = minute => pad(Math.floor(minute / 60)) + ':' + pad(minute % 60);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const solid = matchMedia('(prefers-reduced-transparency: reduce)');

  function period(h) {
    if (h < 5 || h >= 21) return t('Night', '夜深');
    if (h < 8) return t('Dawn', '清晨');
    if (h < 11) return t('Morning', '上午');
    if (h < 13) return t('Noon', '正午');
    if (h < 16) return t('Afternoon', '午后');
    if (h < 18.5) return t('Evening', '傍晚');
    return t('Dusk', '入夜');
  }

  function attach(root, renderAgenda) {
    const phone = root.classList.contains('phone-workbench-overview');
    let sky = root;
    if (!phone) {
      sky = document.createElement('section');
      sky.dataset.i18nIgnore = '';
      sky.innerHTML = '<div class="editorial-hero"><time></time><div class="editorial-date-copy"><span class="editorial-month-label"></span></div></div>' +
        '<div class="phone-daily-progress"><progress max="100"></progress><div class="editorial-hours"><span></span><span></span><span></span></div></div>';
      root.before(sky);
    }
    sky.classList.add('hours-sky');
    const find = selector => sky.querySelector(selector);
    const hero = find('.editorial-hero');
    const date = find('time'), month = find('.editorial-month-label');
    const line = find('.phone-daily-progress'), progress = find('progress');
    const [dawn, passed, night] = find('.editorial-hours').children;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    hero.append(canvas);
    const clock = document.createElement('button');
    clock.type = 'button';
    clock.className = 'hours-now';
    month.after(clock);
    const thumb = document.createElement('span');
    thumb.className = 'hours-scrubber';
    thumb.tabIndex = 0;
    thumb.setAttribute('role', 'slider');
    thumb.setAttribute('aria-valuemin', '0');
    thumb.setAttribute('aria-valuemax', '1439');
    line.append(thumb);
    let preview = null, current = '', pointer = null, frame = 0, last = 0, start = 0;
    let warmth = 0, dark = false, displayDay = '';
    function paint(now) {
      frame = 0;
      if (document.hidden || sky.hidden) return;
      const animate = !reduce.matches && !solid.matches;
      if (!animate || now - last >= 33 || now - start >= 2700) {
        drawFlow(canvas, animate ? Math.max(0, now - start) : 2700, warmth, dark);
        last = now;
      }
      if (animate && now - start < 2700) frame = requestAnimationFrame(paint);
    }
    function wake() {
      start = performance.now();
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function refresh() {
      const now = new Date(), locale = t('en-US', 'zh-CN');
      const day = now.toDateString();
      if (displayDay !== day) { preview = null; displayDay = day; }
      const minutes = preview ?? now.getHours() * 60 + now.getMinutes();
      const h = minutes / 60;
      current = stamp(minutes);
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const fraction = preview == null ? (now - midnight) / (tomorrow - midnight) : minutes / 1440;
      const pct = Math.floor(fraction * 100);
      const monthName = locale === 'zh-CN' ? '一 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ')[now.getMonth()] + '月'
        : now.toLocaleDateString(locale, { month: 'long' });
      date.textContent = String(now.getDate());
      date.dateTime = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
      month.textContent = monthName + ' · ' + now.toLocaleDateString(locale, { weekday: t('short','long') });
      clock.textContent = current + '  ·  ' + (preview == null ? period(h) : t('Now ↩', '回到现在'));
      clock.disabled = preview == null;
      clock.title = preview == null ? '' : t('Return to the current time','回到当前时间');
      dawn.textContent = t('Dawn','晨');
      night.textContent = t('Night','夜');
      passed.textContent = preview == null ? t(pct + '% of day', '今日已过 ' + pct + '%') : t('Preview · ','预览 · ') + period(h);
      progress.max = 100;
      progress.value = pct;
      progress.setAttribute('aria-label', passed.textContent);
      line.style.setProperty('--day-elapsed', fraction * 100 + '%');
      thumb.setAttribute('aria-valuenow', String(minutes));
      thumb.setAttribute('aria-valuetext', current + ' · ' + period(h));
      thumb.title = t('Drag to preview the day. Escape returns to now.', '拖动预览光线与日程，按 Esc 回到现在');
      thumb.setAttribute('aria-label', thumb.title);
      canvas.dataset.hour = h;
      warmth = Math.max(Math.exp(-(((h - 17.7) / 1.94) ** 2)), Math.exp(-(((h - 6) / 1.8) ** 2)));
      const dusk = h < 5.5 || h >= 19;
      dark = document.documentElement.dataset.theme === 'dark' || (preview !== null && dusk);
      sky.classList.toggle('hours-night', preview !== null && dusk);
      document.body.style.setProperty('--hours-warm', (warmth * 100).toFixed(1) + '%');
      wake();
      return current;
    }
    function change(value) {
      preview = value == null ? null : Math.min(1439, Math.max(0, Math.round(value)));
      refresh();
      renderAgenda();
    }
    function reset() {
      if (preview !== null) change(null);
      pointer = null;
    }
    clock.addEventListener('click', () => { reset(); thumb.focus({ preventScroll: true }); });
    thumb.addEventListener('keydown', e => {
      const keys = { ArrowRight: 5, ArrowLeft: -5, ArrowUp: 5, ArrowDown: -5, PageUp: 60, PageDown: -60 };
      if (e.key === 'Escape') reset();
      else if (e.key === 'Home') change(0);
      else if (e.key === 'End') change(1439);
      else if (Object.hasOwn(keys, e.key)) change(Number(thumb.getAttribute('aria-valuenow')) + keys[e.key]);
      else return;
      e.preventDefault();
    });
    function slide(e) {
      if (e.pointerId !== pointer) return;
      const box = line.getBoundingClientRect();
      change((e.clientX - box.left) * 1440 / box.width);
    }
    // On touch devices only the thumb owns horizontal gestures. The rest
    // of the ruler is still available for the four-page swipe.
    line.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || (e.pointerType !== 'mouse' && e.target !== thumb)) return;
      pointer = e.pointerId;
      thumb.setPointerCapture(pointer);
      thumb.focus({ preventScroll: true });
      if (e.target !== thumb) slide(e);
    });
    thumb.addEventListener('pointermove', slide);
    thumb.addEventListener('lostpointercapture', e => { if (pointer === e.pointerId) pointer = null; });
    hero.addEventListener('pointermove', e => {
      if (reduce.matches || solid.matches || e.pointerType !== 'mouse') return;
      const box = canvas.getBoundingClientRect();
      canvas.hover = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
      wake();
    });
    hero.addEventListener('pointerleave', () => { delete canvas.hover; wake(); });
    for (const pref of [reduce, solid]) pref.addEventListener('change', wake);
    new ResizeObserver(wake).observe(canvas);
    new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('daily-space-auth-updated', reset);
    window.addEventListener('pageshow', reset);
    return { sky, refresh, time: () => current, reset };
  }

  // The Quiet Hours waterline settles after the last pointer movement.
  function drawFlow(c,t,warmth,dark){
    const r=c.getBoundingClientRect(),w=r.width,h=r.height;
    if(w<1||h<1)return;
    const d=Math.min(devicePixelRatio||1,2),a=c.getContext('2d');
    if(!a)return;
    if(c.width!==Math.round(w*d)||c.height!==Math.round(h*d)){c.width=Math.round(w*d);c.height=Math.round(h*d)}
    a.setTransform(d,0,0,d,0,0);a.clearRect(0,0,w,h);
    const small=w<500,hour=Number(c.dataset.hour||10.75),night=hour<5.5||hour>=19;
    const center=small?.61+.305*(hour/24):.35+.55*(hour/24);
    const sunY=h*(.46-.23*Math.sin(Math.max(0,Math.min(1,(hour-5.5)/13.5))*Math.PI));
    const radius=Math.min(h*.125,w*.042,20);
    const still=reduce.matches || solid.matches;
    const rest=still?0:Math.min(1,Math.max(0,1-t/2600))**2;
    const phase=still?0:t/810, hover=still?0:(c.hover??.5);
    c.force=(c.force||0)*.86+(c.hover==null?0:.14);
    const x0=center*w+(hover-.5)*c.force*w*.038;
    const tone=dark?'164,183,209':'63,95,135';
    const ink=(alpha)=>'rgba('+tone+','+alpha+')';
    const gold=night?(dark?'235,232,211':'145,157,188'):warmth>.48?'216,132,81':'210,172,107';
    const fade=a.createLinearGradient(0,0,w,0);
    fade.addColorStop(0,'transparent');fade.addColorStop(small?.20:.13,ink(0));fade.addColorStop(small?.59:.43,ink(.64));fade.addColorStop(.82,ink(.9));fade.addColorStop(1,ink(0));
    {
      const air=a.createRadialGradient(x0,sunY,0,x0,sunY,radius*5);
      air.addColorStop(0,'rgba('+gold+','+(dark?.06:.11)+')');air.addColorStop(1,'rgba('+gold+',0)');
      if(!solid.matches){a.fillStyle=air;a.fillRect(0,0,w,h)}
      a.fillStyle='rgba('+gold+','+(dark?.72:.69)+')';
      a.save();
      a.beginPath();a.arc(x0,sunY,radius,0,Math.PI*2);a.clip();
      if(night){a.moveTo(x0+radius*1.39,sunY-radius*.36);a.arc(x0+radius*.47,sunY-radius*.36,radius*.92,0,Math.PI*2)}
      a.fill('evenodd');
      a.restore();
    }
    // Soft, broken lines, widest near the horizon. Phase decays on release.
    const water=h*(.62);
    for(let j=0;j<7;j++){
      const u=j/7;
      a.beginPath();
      for(let i=0;i<=200;i++){
        const x=i/200, dx=(x-hover)*4.7;
        const focus=(.5+.5*Math.cos((x-center)*6))*((.17+.83*rest)*Math.sin(phase)*.52);
        const wake=still?0:c.force*Math.exp(-dx*dx)*Math.sin(dx*3+u*1.8);
        const y=water+h*(.032*j+(.043+.014*u)*Math.sin(10*x+u*3+hour*.093+focus)+.021*Math.cos(22*x+u*2+.42*focus)+.014*Math.sin(5*x+u*6)+.041*wake);
        if(!i)a.moveTo(0,y);else a.lineTo(x*w,y);
      }
      a.strokeStyle=fade;a.lineWidth=j===0?.95:.68;a.globalAlpha=(j===0?.58:.35)*(1-u*.71);a.stroke();
    }
    {
        a.fillStyle='rgba('+gold+',.75)';
        for(let j=0;j<10;j++){
            a.globalAlpha=(1-j/11)*.65;
            const dx=radius*(.35*Math.sin(19*j)+.16*Math.cos(j+phase)*rest);
            const len=radius*(1.6-.12*j)*(.81+.3*Math.cos(33*j+phase*rest));
            a.fillRect(x0+dx-len/2,water+h*(.015+.03*j),len,.92)
        }
    }
    a.globalAlpha=1;
  }
  function upcoming(hm, stats = window.DailySpaceLoop.getTodayStats(), tasks = window.DailySpaceTodo.getTasks()) {
    const items = stats.remindersToday
      .filter(item => item.startTime && !tasks.some(task => task.sourceReminderId === item.id && task.completed))
      .map(item => ({ text: item.text, time: item.startTime, end: item.endTime,
        href: 'calendar.html?focus=reminder&id=' + encodeURIComponent(item.id) }));
    for (const task of tasks) {
      if (task.completed || task.inbox || task.sourceReminderId || (task.plannedDate || task.dueDate) !== stats.today) continue;
      const time = task.plannedDate ? task.plannedTime : task.dueTime;
      if (time) items.push({ text: task.text, time, href: 'todo.html?focus=todo&id=' + encodeURIComponent(task.id) });
    }
    const item = items.filter(entry => entry.end ? entry.end > hm : entry.time >= hm)
      .sort((a,b) => a.time.localeCompare(b.time))[0];
    return { item, active: item && item.time <= hm };
  }
  // Keep the exact amount and currency text returned by the active ledger.
  function amount(el, formatted) {
    if (el.textContent === formatted) return;
    const parts = formatted.match(/^(\D*)(.*?)([.,]\d{2})?([^\d]*)$/u);
    if (!parts) { el.textContent = formatted; return; }
    const unit = document.createElement('small'), tail = document.createElement('small');
    unit.textContent = parts[1];
    tail.textContent = (parts[3] || '') + parts[4];
    el.replaceChildren(unit, parts[2], tail);
    el.dataset.long = String(formatted.length > 10);
  }
  window.DayflyQuietHours = { attach, upcoming, amount };
})();
