const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {startTestServer} = require('./test-server');

test('Home Agent stages, revises, commits and undoes real workspace records', {timeout:90000}, async t=>{
  const {base} = await startTestServer(t);
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://**/*',r=>r.abort());
  await page.addInitScript(()=>{
    sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
    if(sessionStorage.seed) return;
    sessionStorage.seed='1';
    localStorage.setItem('daily-space-language-v1','zh');
    localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'MYR',records:[]}));
    localStorage.setItem('calendar-app-v1',JSON.stringify({reminders:[{id:'old',date:'2026-01-01',text:'Existing'}]}));
    localStorage.setItem('dayfly-notes-v1',JSON.stringify({version:1,categories:['Keep'],notes:[]}));
  });
  const go = route=>page.goto(base+'/'+route+'.html');
  const get = ()=>page.evaluate(()=>['tally-book-v1','calendar-app-v1','dayfly-notes-v1'].map(k=>JSON.parse(localStorage.getItem(k))));
  const send = async (s,selector='#home-chat input')=>{
    await page.fill(selector,s);
    await page.press(selector,'Enter');
    await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
  };
  const sample = '午饭花了 RM 25，明天下午三点提醒我交作业，顺便记一下周末想去槟城。';
  const edit = i=>page.locator('.home-entry button').nth(i).click();
  const commit = ()=>page.locator('.home-commit').click();
  const undo = ()=>page.locator('.home-undo').click();
  const follow = s=>send(s,'.todo-agent-input');
  const open = ()=>page.locator('[data-workspace-agent]').click();
  const close = async ()=>{
    await page.click('.todo-agent-close');
    await page.waitForFunction(()=>!history.state?.workspaceSheet);
  };
  await go('todo-m');
  const initial = await get();
  await send(sample);
  await page.waitForSelector('.home-commit');
  assert.equal(await page.locator('.home-entry').count(),3);
  await follow('改到五点');
  assert.match(await page.innerText('#todo-agent-messages'),/已调整.*17:00/);
  await close();
  assert.match(await page.getAttribute('#home-chat input','placeholder'),/告诉/);
  await open();
  await edit(0);
  await page.fill('.home-plan [name=amount]','0');await commit();
  assert.match(await page.innerText('.home-feedback'),/金额/);
  await page.fill('.home-plan [name=amount]','26');
  await page.fill('.home-plan [name=text]','');await commit();
  assert.match(await page.innerText('.home-feedback'),/填写/);
  await page.fill('.home-plan [name=text]','午餐');await commit();
  assert.deepEqual(await get(),initial);
  await page.locator('.home-commit').evaluate(b=>{b.click();b.click();});
  await page.waitForSelector('.home-undo');
  const [book,calendar,notes]=await get();
  assert.deepEqual(book.records.map(r=>r.amount),[26]);
  assert.deepEqual(calendar.reminders.map(r=>r.text),['交作业','Existing']);
  assert.equal(calendar.reminders[0].startTime,'17:00');
  assert.deepEqual(notes.notes.map(r=>r.body),['周末想去槟城']);
  assert.deepEqual(notes.categories,['Keep']);
  await go('notes');await page.getByText('周末想去槟城',{exact:true}).first().waitFor();
  await go('tally');await page.locator('.tally-record').first().waitFor();
  await page.goto(base+'/calendar.html#'+calendar.reminders[0].date);
  await page.getByText('交作业',{exact:true}).filter({visible:true}).first().waitFor();
  await go('todo-m');await open();await undo();
  assert.match(await page.innerText('#todo-agent-messages'),/已撤销/);
  await close();
  await page.reload();
  const undone=await get();
  assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().some(r=>r.text==='交作业')),false);
  assert.equal(undone[0].records.length,0);
  assert.deepEqual(undone[1].reminders.map(r=>r.id),['old']);
  assert.equal(undone[2].notes.length,0);
  await send(sample);
  await follow('金额改为 28');
  await follow('笔记改为 私人灵感');
  await commit();
  await page.waitForSelector('.home-undo');
  assert.equal((await get())[0].records[0].amount,28);
  assert.equal((await get())[2].notes[0].body,'私人灵感');
  assert.doesNotMatch(await page.evaluate(()=>sessionStorage.getItem('dayfly-agent-tab-chat-v1')),/私人灵感/);
  await page.evaluate(()=>{
    const key='todo-app-v2', state=JSON.parse(localStorage.getItem(key));
    state.todos.find(row=>row.text==='交作业').text='用户修改';
    localStorage.setItem(key,JSON.stringify(state));
  });
  const protectedRows=await get();
  await undo();
  assert.match(await page.innerText('.home-feedback'),/变更/);
  assert.deepEqual(await get(),protectedRows);
  await close();
  await send(sample);
  await edit(1);await page.getByRole('button',{name:'移除',exact:true}).click();
  assert.equal(await page.locator('.home-entry').count(),2);
  await commit();
  await page.evaluate(()=>{
    const k='dayfly-notes-v1',s=JSON.parse(localStorage.getItem(k));
    s.notes[0].body='edited elsewhere';localStorage.setItem(k,JSON.stringify(s));
  });
  const changed=await get();await undo();
  assert.match(await page.innerText('.home-feedback'),/变更/);
  assert.deepEqual(await get(),changed);
  assert.deepEqual(changed[1],protectedRows[1]);
  await close();await page.fill('#home-chat input','private draft');
  await page.evaluate(()=>{
    localStorage.setItem('daily-space-auth-v1',JSON.stringify({email:'b@example.test'}));
    window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
  });
  assert.equal(await page.inputValue('#home-chat input'),'');
  assert.equal(await page.locator('.home-undo').count(),0);
  assert.deepEqual(errors,[]);
});

test('Home Agent draft boundaries', async t=>{
  const {base}=await startTestServer(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  async function fixture(t,message,setup,expectDraft=true) {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    t.after(()=>page.close());
    page.setDefaultTimeout(6000);
    await page.route('https://**/*',r=>r.abort());
    await page.addInitScript(()=>{
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
      localStorage.setItem('daily-space-language-v1','zh');
    });
    if (setup) await setup(page);
    await page.goto(base+'/todo-m.html');
    await page.fill('#home-chat input',message);
    await page.press('#home-chat input','Enter');
    if (expectDraft) await page.waitForSelector('.home-commit');
    else await page.waitForFunction(()=>document.querySelector('.todo-agent-msg-assistant') && !document.querySelector('.todo-agent-send').disabled);
    return page;
  }
  const original = '请帮我把明天下午四点的复习计划放到日历里。';
  const claim = '好的，我已在日历中为您添加了明天下午四点的复习计划提醒。';
  function model(reply,actions=[]) {
    return async p=>{
      await p.route('**/api/agent/status',r=>r.fulfill({json:{configured:true}}));
      await p.route('**/api/agent',r=>r.fulfill({json:{reply,actions}}));
    };
  }
  const records = page=>page.evaluate(()=>[
    JSON.parse(localStorage.getItem('calendar-app-v1'))?.reminders || [],
    JSON.parse(localStorage.getItem('todo-app-v2'))?.todos || [],
  ]);
  await t.test('calendar request in natural Chinese stages tomorrow at 16:00 before explicit confirmation',async t=>{
    const page=await fixture(t,original,model(claim),false);
    const tomorrow=await page.evaluate(()=>{
      const d=new Date();
      d.setDate(d.getDate()+1);
      return new Intl.DateTimeFormat('sv-SE').format(d);
    });
    assert.deepEqual(await records(page),[[],[]]);
    assert.doesNotMatch(await page.innerText('#todo-agent-messages'),/为您添加了/);
    assert.equal(await page.locator('.home-entry').count(),1);
    const draft=await page.innerText('.home-entry');
    assert.ok(draft.includes(tomorrow));
    assert.match(draft,/16:00/);
    assert.match(draft,/复习计划/);
    await page.locator('.home-commit').evaluate(b=>{b.click();b.click();});
    const [events,tasks]=await records(page);
    assert.deepEqual(events.map(e=>[e.date,e.startTime,e.text]),[[tomorrow,'16:00','复习计划']]);
    assert.equal(tasks.length,1);
    assert.equal(events[0].linkedTodoId,tasks[0].id);
    await page.click('.home-undo');
    assert.deepEqual(await records(page),[[],[]]);
  });
  await t.test('text-only success without actions is rejected, not remembered as an execution',async t=>{
    const page=await fixture(t,'请在日历中安排一次复习',model(claim),false);
    const reply=await page.innerText('.todo-agent-msg-assistant');
    assert.doesNotMatch(reply,/为您添加了/);
    assert.match(reply,/未执行/);
    assert.doesNotMatch(await page.evaluate(()=>sessionStorage.getItem('dayfly-agent-tab-chat-v1')||''),/为您添加了/);
    assert.deepEqual(await records(page),[[],[]]);
  });
  await t.test('read-only completion summaries remain available without a write receipt',async t=>{
    const page=await fixture(t,'帮我总结今天的完成情况',model('今天已完成 0 项任务。'),false);
    assert.match(await page.innerText('.todo-agent-msg-assistant'),/今天已完成 0 项任务。/);
    assert.deepEqual(await records(page),[[],[]]);
  });
  await t.test('partial execution reports actual counts instead of claiming all succeeded',async t=>{
    const page=await fixture(t,'添加阅读并完成另一项任务',model('全部完成。',[
      {type:'todo_add',text:'阅读',dueDate:null},
      {type:'todo_complete',matchText:'missing'},
    ]),false);
    const reply=await page.innerText('.todo-agent-msg-assistant');
    assert.doesNotMatch(reply,/全部完成/);
    assert.match(reply,/已执行 1 项改动。 未执行项数：1/);
    assert.deepEqual((await records(page))[1].map(task=>task.text),['阅读']);
  });
  await t.test('a failed apply never presents a model success as a receipt',async t=>{
    const page=await fixture(t,'把不存在的任务标为完成',model('已完成任务。',[{type:'todo_complete',matchText:'missing'}]),false);
    assert.match(await page.innerText('.todo-agent-msg-assistant'),/未执行/);
    assert.doesNotMatch(await page.innerText('.todo-agent-msg-assistant'),/已完成任务/);
    assert.deepEqual(await records(page),[[],[]]);
  });
  await t.test('configured agent cannot replace explicit drafts with a text-only success reply',async t=>{
    let requests=0;
    const page=await fixture(t,'午饭花了 25，明天下午三点提醒我交作业，顺便记一下周末想去槟城。',async p=>{
      await p.route('**/api/agent/status',r=>r.fulfill({json:{configured:true}}));
      await p.route('**/api/agent',r=>{
        requests++;
        return r.fulfill({json:{reply:'已记录',actions:[]}});
      });
    });
    assert.equal(await page.getAttribute('body','data-agent-configured'),'1');
    assert.equal(requests,0);
    assert.equal(await page.locator('.home-entry').count(),3);
    await page.fill('.todo-agent-input','改到五点');
    await page.press('.todo-agent-input','Enter');
    await page.waitForFunction(()=>document.querySelector('.home-plan').innerText.includes('17:00'));
    assert.equal(requests,0);
    await page.click('.home-commit');
    const times=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('calendar-app-v1')).reminders.map(e=>e.startTime));
    assert.deepEqual(await times(),['17:00']);
    await page.click('.home-undo');
    assert.deepEqual(await times(),[]);
  });
  await t.test('missing stores can create and undo one linked reminder',async t=>{
    const page=await fixture(t,'明天下午三点提醒我交作业');
    // Startup normally seeds these keys. Exercise the missing-key path at confirmation.
    await page.evaluate(()=>{
      localStorage.removeItem('todo-app-v2');
      localStorage.removeItem('calendar-app-v1');
    });
    const read=()=>page.evaluate(()=>[JSON.parse(localStorage.getItem('todo-app-v2'))?.todos,
      JSON.parse(localStorage.getItem('calendar-app-v1'))?.reminders]);
    await page.click('.home-commit');
    const [tasks,events]=await read();
    assert.equal(events?.length,1);
    assert.equal(tasks?.length,1);
    assert.equal(events[0].text,'交作业');
    assert.equal(events[0].startTime,'15:00');
    assert.equal(events[0].linkedTodoId,tasks[0].id);
    assert.equal(tasks[0].sourceReminderId,events[0].id);
    await page.click('.home-undo');
    assert.deepEqual(await read(),[[],[]]);
  });
  await t.test('malformed stored tasks still block reminder creation without losing data',async t=>{
    const page=await fixture(t,'明天下午三点提醒我交作业');
    await page.evaluate(()=>localStorage.setItem('todo-app-v2',JSON.stringify({todos:{legacy:true}})));
    const read=()=>page.evaluate(()=>['todo-app-v2','calendar-app-v1'].map(k=>localStorage.getItem(k)));
    const before=await read();
    await page.click('.home-commit');
    assert.match(await page.innerText('.home-feedback'),/变更/);
    assert.deepEqual(await read(),before);
  });
  await t.test('zero follow-up warns immediately and preserves last valid amount through confirmation',async t=>{
    const page=await fixture(t,'午饭花了 25');
    for(const phrase of ['金额改为 28','金额改成 0','把金额改成 0.00']){
      await page.fill('.todo-agent-input',phrase);
      await page.press('.todo-agent-input','Enter');
      await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
      if(phrase.includes('0')) assert.match(await page.locator('.todo-agent-msg-assistant').last().innerText(),/金额必须大于 0/);
      assert.match(await page.innerText('.home-entry'),/28\.00/);
    }
    const amounts=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1'))?.records?.map(r=>r.amount) || []);
    assert.deepEqual(await amounts(),[]);
    await page.click('.home-commit');
    assert.deepEqual(await amounts(),[28]);
  });
});

test('mobile Agent handles explicit completion and fits the visible keyboard viewport',async t=>{
  const {base}=await startTestServer(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  async function setup(t,names) {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    t.after(()=>page.close());
    page.setDefaultTimeout(5000);
    await page.route('https://**/*',r=>r.abort());
    await page.route('**/api/agent/status',r=>r.fulfill({json:{configured:true}}));
    let calls=0;
    await page.route('**/api/agent',r=>{calls++;return r.fulfill({status:502,json:{error:'unavailable'}});});
    await page.addInitScript(names=>{
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
      localStorage.setItem('daily-space-language-v1','zh');
      localStorage.setItem('todo-app-v2',JSON.stringify({categories:[],todos:names.map((text,i)=>({id:'t'+i,text,completed:false}))}));
    },names);
    await page.goto(base+'/todo-m.html');
    return {page,calls:()=>calls};
  }
  for(const [label,names,done] of [['unique',['C30','C3'],true],['duplicate',['C3','c3'],false],['partial',['C30'],false]]) {
    await t.test('c3标记完成 · '+label,async t=>{
      const {page,calls}=await setup(t,names);
      await page.fill('#home-chat input','c3标记完成');
      await page.press('#home-chat input','Enter');
      await page.waitForFunction(()=>document.querySelector('.todo-agent-msg-assistant') && !document.querySelector('.todo-agent-send').disabled);
      const reply=await page.innerText('.todo-agent-msg-assistant');
      const completed=await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos.filter(x=>x.completed).map(x=>x.id));
      assert.deepEqual(completed,done?['t1']:[],reply);
      assert.equal(calls(),0,reply);
      assert.match(reply,done?/已标记完成/:/未修改/);
    });
  }
  await t.test('keyboard height and iOS pan keep the composer visible without moving the page',async t=>{
    const {page}=await setup(t,[]);
    async function keyboard(height,top) {
      await page.evaluate(([height,top])=>{
        Object.defineProperties(visualViewport,{height:{configurable:true,value:height},offsetTop:{configurable:true,value:top}});
        for(const event of ['resize','scroll']) visualViewport.dispatchEvent(new Event(event));
      },[height,top]);
      await page.waitForTimeout(300);
    }
    const y=await page.evaluate(()=>{
      document.body.style.minHeight='2000px';
      window.scrollTo(0,260);
      return scrollY;
    });
    assert.ok(y>0);
    await page.tap('#home-chat input');
    await keyboard(456,0);
    const home=await page.locator('#home-chat').boundingBox();
    assert.ok(home.y+home.height<=456,JSON.stringify(home));
    await page.fill('#home-chat input','明天下午四点提醒我复习');
    await page.press('#home-chat input','Enter');
    await page.waitForSelector('.home-commit');
    for(const [height,top] of [[456,0],[356,95],[844,0]]){
      await keyboard(height,top);
      for(const selector of ['#todo-agent-panel','.todo-agent-form','.todo-agent-close']){
        const box=await page.locator(selector).boundingBox();
        assert.ok(box.y>=top-1 && box.y+box.height<=top+height+1,selector+JSON.stringify(box));
      }
      assert.equal(await page.evaluate(()=>scrollY),y);
    }
    await page.tap('.todo-agent-close');
    await page.waitForSelector('#home-chat input');
    assert.equal(await page.evaluate(()=>scrollY),y);
  });
});
