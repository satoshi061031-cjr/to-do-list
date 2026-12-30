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
  const go = route=>page.goto(base+'/'+route+'.html'+(route.startsWith('todo')?'?view=tasks':''));
  const get = ()=>page.evaluate(()=>['tally-book-v1','calendar-app-v1','dayfly-notes-v1'].map(k=>JSON.parse(localStorage.getItem(k))));
  const send = async (s,selector='.todo-agent-input')=>{
    if(await page.isVisible('.home-chat-open')) await page.tap('.home-chat-open');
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
  assert.match(await page.innerText('#todo-agent-messages'),/草稿已调整，尚未保存 · 日历.*17:00/);
  assert.deepEqual(await get(),initial);
  await close();
  assert.match(await page.innerText('.home-chat-open'),/今天想做些什么/);
  await open();
  const entries = page.locator('.home-entry button');
  const applyDraft = page.getByRole('button',{name:'应用到草稿',exact:true});
  const focused = locator=>locator.evaluate(node=>node === document.activeElement);
  await edit(1);
  assert.equal(await page.locator('.home-commit').count(),0);
  await page.fill('.home-plan [name=startTime]','17:30');
  await applyDraft.press('Enter');
  assert.ok(await focused(entries.nth(1)));
  assert.match(await page.innerText('.home-feedback'),/尚未保存.*17:30/);
  await page.keyboard.press('Tab');
  assert.ok(await focused(entries.nth(2)));
  assert.deepEqual(await get(),initial);
  await edit(1);
  await page.fill('.home-plan [name=startTime]','17:00');
  await applyDraft.tap();
  await edit(0);
  await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).press('Enter');
  assert.ok(await focused(entries.first()));
  await edit(0);
  await page.fill('.home-plan [name=amount]','0');await applyDraft.click();
  assert.match(await page.innerText('.home-feedback'),/金额/);
  await page.fill('.home-plan [name=amount]','26');
  await page.fill('.home-plan [name=text]','');await applyDraft.click();
  assert.match(await page.innerText('.home-feedback'),/填写/);
  await page.fill('.home-plan [name=text]','午餐');await applyDraft.click();
  assert.match(await page.innerText('.home-feedback'),/草稿已调整，尚未保存.*MYR 26/);
  assert.deepEqual(await get(),initial);
  await page.locator('.home-commit').evaluate(b=>{b.click();b.click();});
  await page.waitForSelector('.home-undo');
  assert.match(await page.innerText('#todo-agent-messages'),/已保存 · .*交作业.*17:00/);
  assert.equal(await page.locator('.home-commit').count(),0);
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
  assert.ok(await focused(entries.last()));
  await commit();
  await page.evaluate(()=>{
    const k='dayfly-notes-v1',s=JSON.parse(localStorage.getItem(k));
    s.notes[0].body='edited elsewhere';localStorage.setItem(k,JSON.stringify(s));
  });
  const changed=await get();await undo();
  assert.match(await page.innerText('.home-feedback'),/变更/);
  assert.deepEqual(await get(),changed);
  assert.deepEqual(changed[1],protectedRows[1]);
  await close();await page.tap('.home-chat-open');await page.fill('.todo-agent-input','private draft');
  await page.evaluate(()=>{
    localStorage.setItem('daily-space-auth-v1',JSON.stringify({email:'b@example.test'}));
    window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
  });
  assert.equal(await page.inputValue('.todo-agent-input'),'');
  assert.equal(await page.locator('.home-undo').count(),0);
  assert.deepEqual(errors,[]);
});

test('Home Agent draft boundaries', async t=>{
  const {base}=await startTestServer(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  async function fixture(t,message,setup,expectDraft=true,prepare) {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    t.after(()=>page.close());
    page.setDefaultTimeout(6000);
    await page.route('https://**/*',r=>r.abort());
    await page.addInitScript(()=>{
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
      localStorage.setItem('daily-space-language-v1','zh');
    });
    if (setup) await setup(page);
    await page.goto(base+'/todo-m.html?view=tasks');
    await page.tap('.home-chat-open');
    if (prepare) await prepare(page);
    await page.fill('.todo-agent-input',message);
    await page.press('.todo-agent-input','Enter');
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
  await t.test('calendar request in natural Chinese saves tomorrow at 16:00 and corrects the linked task',async t=>{
    const page=await fixture(t,original,model(claim),false);
    const tomorrow=await page.evaluate(()=>{
      const d=new Date();
      d.setDate(d.getDate()+1);
      return new Intl.DateTimeFormat('sv-SE').format(d);
    });
    assert.equal(await page.locator('.home-commit').count(),0);
    assert.doesNotMatch(await page.innerText('#todo-agent-messages'),/为您添加了/);
    assert.match(await page.innerText('#todo-agent-messages'),/已保存.*16:00/);
    const [events,tasks]=await records(page);
    assert.deepEqual(events.map(e=>[e.date,e.startTime,e.text]),[[tomorrow,'16:00','复习计划']]);
    assert.equal(tasks.length,1);
    assert.equal(events[0].linkedTodoId,tasks[0].id);
    await page.fill('.todo-agent-input','改到五点');
    await page.press('.todo-agent-input','Enter');
    await page.getByText(/已更新.*17:00/).waitFor();
    const [later,linked]=await records(page);
    assert.deepEqual(later.map(r=>[r.id,r.startTime]),[[events[0].id,'17:00']]);
    assert.deepEqual(linked.map(r=>[r.id,r.dueTime]),[[tasks[0].id,'17:00']]);
    await page.click('.home-undo');
    assert.deepEqual(await records(page),[events,tasks]);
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
  await t.test('a stale model response cannot claim more than its verified action',async t=>{
    const page=await fixture(t,'帮忙处理阅读计划',model('已为您添加待办并设置提醒。',[
      {type:'todo_add',text:'阅读'},
    ]),false,p=>p.once('dialog',d=>d.accept()));
    assert.equal(await page.innerText('.todo-agent-msg-assistant'),'已执行 1 项改动。');
    const [events,tasks]=await records(page);
    assert.deepEqual(events,[]);
    assert.deepEqual(tasks.map(task=>task.text),['阅读']);
    assert.doesNotMatch(await page.evaluate(()=>sessionStorage.getItem('dayfly-agent-tab-chat-v1')||''),/设置提醒/);
  });
  await t.test('empty action claims are suppressed even without an explicit request verb', async t=>{
    const page=await fixture(t,'处理一下',model('Successfully saved.'),false);
    assert.match(await page.innerText('.todo-agent-msg-assistant'),/未执行/);
    assert.doesNotMatch(await page.innerText('.todo-agent-msg-assistant'),/Successfully saved/);
    assert.deepEqual(await records(page),[[],[]]);
  });
  await t.test('conversational acknowledgement without actions never reaches the chat history', async t=>{
    const page=await fixture(t,'处理一下',model('好的，帮您记下来了。'),false);
    const reply=await page.innerText('.todo-agent-msg-assistant');
    assert.match(reply,/未执行/);
    assert.doesNotMatch(reply,/记下来了/);
    assert.doesNotMatch(await page.evaluate(()=>sessionStorage.getItem('dayfly-agent-tab-chat-v1')||''),/记下来了/);
    assert.deepEqual(await records(page),[[],[]]);
  });
  await t.test('read-only completion summaries remain available without a write receipt',async t=>{
    const page=await fixture(t,'帮我总结今天的完成情况',model('今天已完成 0 项任务。'),false);
    assert.match(await page.innerText('.todo-agent-msg-assistant'),/今天已完成 0 项任务。/);
    assert.deepEqual(await records(page),[[],[]]);
  });
  await t.test('an unresolved second step cannot authorize even a partial write',async t=>{
    const page=await fixture(t,'添加阅读并完成另一项任务',model('全部完成。',[
      {type:'todo_add',text:'阅读',dueDate:null},
      {type:'todo_complete',matchText:'missing'},
    ]),false);
    const reply=await page.innerText('.todo-agent-msg-assistant');
    assert.doesNotMatch(reply,/全部完成/);
    assert.match(reply,/未执行/);
    assert.deepEqual(await records(page),[[],[]]);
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
    const page=await fixture(t,'明天下午三点提醒我交作业',null,true,p=>p.evaluate(()=>{
      localStorage.removeItem('todo-app-v2');
      localStorage.removeItem('calendar-app-v1');
    }));
    const read=()=>page.evaluate(()=>[JSON.parse(localStorage.getItem('todo-app-v2'))?.todos,
      JSON.parse(localStorage.getItem('calendar-app-v1'))?.reminders]);
    assert.deepEqual(await read(),[undefined,undefined]);
    await page.click('.home-commit');
    const [tasks,events]=await read();
    assert.equal(events?.length,1);
    assert.equal(tasks?.length,1);
    assert.equal(events[0].text,'交作业');
    assert.equal(events[0].startTime,'15:00');
    assert.equal(events[0].linkedTodoId,tasks[0].id);
    await page.fill('.todo-agent-input','改到五点');
    await page.press('.todo-agent-input','Enter');
    await page.getByText(/已更新.*17:00/).waitFor();
    const [later,linked]=await records(page);
    assert.deepEqual(later.map(r=>[r.id,r.startTime]),[[events[0].id,'17:00']]);
    assert.deepEqual(linked.map(r=>[r.id,r.dueTime]),[[tasks[0].id,'17:00']]);
    await page.click('.home-undo');
    assert.deepEqual(await records(page),[events,tasks]);
    assert.equal(tasks[0].sourceReminderId,events[0].id);
    await page.click('.home-undo');
    assert.deepEqual(await read(),[[],[]]);
  });
  await t.test('malformed stored tasks still block reminder creation without losing data',async t=>{
    const read=p=>p.evaluate(()=>['todo-app-v2','calendar-app-v1'].map(k=>localStorage.getItem(k)));
    let before;
    const page=await fixture(t,'明天下午三点提醒我交作业',null,true,async p=>{
      await p.evaluate(()=>localStorage.setItem('todo-app-v2',JSON.stringify({todos:{legacy:true}})));
      before=await read(p);
    });
    await page.click('.home-commit');
    assert.match(await page.innerText('#todo-agent-messages'),/变更/);
    assert.deepEqual(await read(page),before);
  });
  await t.test('questions, foreign currency without a rate and model proposals do not write silently',async t=>{
    for (const message of ['如果午饭花了25','午饭花了 USD 25','帮我登记车费']) {
      const page=await fixture(t,message,model('已记账',[{type:'tally_add_expense',date:'2026-01-02',category:'交通',amount:25,currency:'CNY'}]),true,
        p=>p.evaluate(()=>localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[]}))));
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records),[]);
    }
  });
  await t.test('zero follow-up warns immediately and preserves last valid amount after saving',async t=>{
    const page=await fixture(t,'午饭花了 25',null,false);
    for(const phrase of ['金额改为 28','金额改成 0','把金额改成 0.00']){
      await page.fill('.todo-agent-input',phrase);
      await page.press('.todo-agent-input','Enter');
      await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
      if(phrase.includes('0')) assert.match(await page.locator('.todo-agent-msg-assistant').last().innerText(),/金额必须大于 0/);
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.map(r=>r.amount)),[28]);
    }
    const amounts=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1'))?.records?.map(r=>r.amount) || []);
    assert.equal(await page.locator('.home-commit').count(),0);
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
    await page.goto(base+'/todo-m.html?view=tasks');
    return {page,calls:()=>calls};
  }
  for(const [label,names,done] of [['unique',['C30','C3'],true],['duplicate',['C3','c3'],false],['partial',['C30'],false]]) {
    await t.test('c3标记完成 · '+label,async t=>{
      const {page,calls}=await setup(t,names);
      await page.tap('.home-chat-open');
      await page.fill('.todo-agent-input','c3标记完成');
      await page.press('.todo-agent-input','Enter');
      await page.waitForFunction(()=>document.querySelector('.todo-agent-msg-assistant') && !document.querySelector('.todo-agent-send').disabled);
      const reply=await page.innerText('.todo-agent-msg-assistant');
      const completed=await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos.filter(x=>x.completed).map(x=>x.id));
      assert.deepEqual(completed,done?['t1']:[],reply);
      assert.equal(calls(),0,reply);
      assert.match(reply,done?/已标记完成/:/未修改/);
    });
  }
  await t.test('昨天记一笔116cny，分类餐饮 stays local even when the model fails',async t=>{
    const {page,calls}=await setup(t,[]);
    await page.evaluate(()=>localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[]})));
    const records=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records);
    const yesterday=await page.evaluate(()=>{
      const d=new Date();
      d.setDate(d.getDate()-1);
      return new Intl.DateTimeFormat('sv-SE').format(d);
    });
    await page.tap('.home-chat-open');
    const say=async text=>{
      await page.fill('.todo-agent-input',text);
      await page.tap('.todo-agent-send');
      await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
    };
    const phrase='昨天记一笔116cny，分类餐饮';
    await say(phrase);
    assert.equal(calls(),0,JSON.stringify([await page.innerText('#todo-agent-messages'),await records()]));
    const first=await records();
    assert.deepEqual(first.map(r=>[r.date,r.amount,r.currency,r.category]),[[yesterday,116,'CNY','餐饮']]);
    await say(phrase);
    assert.deepEqual(await records(),first);
    await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).tap();
    await page.tap('.home-undo');
    assert.deepEqual(await records(),[]);
    await say('帮我记账54rmb');
    assert.deepEqual((await records()).map(r=>[r.amount,r.currency]),[[54,'CNY']]);
    await page.tap('.home-undo');
    assert.equal(calls(),0);
    await say('昨天记一笔116cny，分类餐饮再记一笔');
    assert.deepEqual(await records(),[]);
  });
  await t.test('昨天添加116cny记账 saves yesterday locally and supports undo',async t=>{
    const {page,calls}=await setup(t,[]);
    await page.evaluate(()=>localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[]})));
    const records=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records);
    const yesterday=await page.evaluate(()=>{
      const day=new Date();
      day.setDate(day.getDate()-1);
      return new Intl.DateTimeFormat('sv-SE').format(day);
    });
    await page.tap('.home-chat-open svg');
    await page.fill('.todo-agent-input','昨天添加116cny记账');
    await page.tap('.todo-agent-send');
    await page.waitForSelector('.home-undo');
    assert.deepEqual((await records()).map(r=>[r.date,r.amount,r.currency]),[[yesterday,116,'CNY']]);
    assert.equal(calls(),0);
    const first=await records();
    const say=async text=>{
      await page.fill('.todo-agent-input',text);
      await page.press('.todo-agent-input','Enter');
      await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
    };
    await say('不对，是126，改成餐饮');
    assert.deepEqual((await records()).map(r=>[r.id,r.amount,r.category]),[[first[0].id,126,'餐饮']]);
    await say('金额改成 135');
    assert.equal((await records())[0].amount,135);
    await page.tap('.home-undo');
    assert.equal((await records())[0].amount,126);
    await page.tap('.home-undo');
    assert.deepEqual(await records(),first);
    await say('昨天添加116cny记账');
    assert.deepEqual(await records(),first);
    await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).tap();
    await page.tap('.home-undo');
    assert.deepEqual(await records(),[]);
    await say('午饭花了 25');
    await page.evaluate(()=>{
      const book=JSON.parse(localStorage.getItem('tally-book-v1'));
      book.records[0].amount=38;
      localStorage.setItem('tally-book-v1',JSON.stringify(book));
    });
    await say('金额改为 42');
    assert.match(await page.innerText('#todo-agent-messages'),/记录已变更/);
    await page.tap('.home-undo');
    assert.deepEqual((await records()).map(r=>r.amount),[38]);
    assert.equal(calls(),0);
  });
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
      // Keep the inline launcher in view so Playwright does not scroll it into view before tapping.
      window.scrollTo(0,150);
      return scrollY;
    });
    assert.ok(y>0);
    assert.equal(await page.locator('#home-chat input').count(),0);
    await page.tap('.home-chat-open');
    await page.waitForSelector('#todo-agent-panel');
    assert.equal(await page.evaluate(()=>document.activeElement.matches('.todo-agent-input')),true);
    assert.equal(await page.evaluate(()=>scrollY),y);
    await keyboard(456,0);
    const home=await page.locator('.todo-agent-form').boundingBox();
    assert.ok(home.y+home.height<=456,JSON.stringify(home));
    await page.fill('.todo-agent-input','明天下午四点提醒我复习');
    await page.press('.todo-agent-input','Enter');
    await page.click('.home-commit');
    await page.waitForSelector('.home-undo');
    for(const [height,top] of [[456,0],[356,95],[844,0]]){
      await keyboard(height,top);
      for(const selector of ['#todo-agent-panel','.todo-agent-form','.todo-agent-close']){
        const box=await page.locator(selector).boundingBox();
        assert.ok(box.y>=top-1 && box.y+box.height<=top+height+1,selector+JSON.stringify(box));
      }
      const panel=await page.locator('#todo-agent-panel').boundingBox();
      const form=await page.locator('.todo-agent-form').boundingBox();
      assert.equal(panel.width,390);
      assert.equal(panel.height,height);
      assert.ok(top+height-form.y-form.height<=18,JSON.stringify(form));
      assert.equal(await page.evaluate(()=>scrollY),y);
    }
    await page.tap('.todo-agent-close');
    await page.waitForSelector('.home-chat-open');
    assert.equal(await page.evaluate(()=>scrollY),y);
  });
});

test('Quick capture and correction across desktop pages, safe form shortcuts', {timeout:90000}, async t=>{
  const {base}=await startTestServer(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  await page.route('https://**/*',r=>r.abort());
  await page.route('**/api/agent/status',r=>r.fulfill({json:{configured:false}}));
  await page.addInitScript(()=>{
    sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
    localStorage.setItem('daily-space-language-v1','zh');
  });
  const go=async path=>{
    await page.goto(base+'/'+path+'.html'+(path.startsWith('todo')?'?view=tasks':path==='planner'?'?view=board':''));
    await page.locator('[data-workspace-agent]').first().click();
    await page.waitForSelector('.todo-agent-input');
  };
  const say=async text=>{
    await page.fill('.todo-agent-input',text);
    await page.press('.todo-agent-input','Enter');
    await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
  };
  const notes=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('dayfly-notes-v1'))?.notes?.map(n=>n.body)||[]);
  await go('todo');
  await say('记笔记 周五出发');
  assert.deepEqual(await notes(),['周五出发']);
  await go('notes');
  await say('笔记改成周六出发');
  assert.deepEqual(await notes(),['周六出发']);
  await page.click('.home-undo');
  assert.deepEqual(await notes(),['周五出发']);
  await page.click('.home-undo');
  assert.deepEqual(await notes(),[]);
  for(const route of ['calendar','planner','tools','mail','travel','tally']){
    await go(route);
    await say('午饭花了 25');
    await page.waitForSelector('.home-undo');
    assert.equal(await page.locator('.home-commit').count(),0,route);
    await page.click('.home-undo');
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records),[],route);
  }
  await page.click('.todo-agent-close');
  await page.click('#tally-add-open');
  await page.fill('#tally-amount','21');
  await page.locator('#tally-amount').dispatchEvent('keydown',{key:'Enter',ctrlKey:true,isComposing:true,bubbles:true});
  assert.ok(await page.isVisible('#tally-add-sheet'));
  await page.press('#tally-amount','Control+Enter');
  await page.waitForSelector('#tally-add-sheet',{state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.map(r=>r.amount)),[21]);
});

test('Home command bar separates tasks, explicit questions and personal capture, with a manual override',async t=>{
  const {base}=await startTestServer(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  for(const mobile of [true,false]){
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},
      isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
    page.setDefaultTimeout(5000);
    await page.route('https://**/*',r=>r.abort());
    await page.route('**/api/agent/status',r=>r.fulfill({json:{configured:false}}));
    await page.addInitScript(()=>{
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
      localStorage.setItem('daily-space-language-v1','zh');
      localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[]}));
    });
    await page.goto(base+(mobile?'/todo-m.html?view=tasks':'/todo.html?view=tasks'));
    if(mobile){
      assert.equal(await page.locator('.page-action-cluster [data-workspace-agent]').count(),0);
      const a=await page.locator('.home-chat-open').boundingBox(),b=await page.locator('#m-add-task').boundingBox();
      const dock=await page.locator('.bento-rail').boundingBox();
      assert.ok(a.y+a.height < (await page.locator('.home-views').boundingBox()).y);
      assert.ok(b.x>300 && b.y+b.height < dock.y && b.y>650);
      assert.equal(a.height,58);
      assert.equal(b.height,48);
      assert.equal(b.width,b.height);
      assert.equal(await page.isVisible('[data-workbench-section=shortcuts]'),false);
      assert.equal(await page.locator('.home-up').evaluate(el=>el.getBoundingClientRect().width),34);
      assert.equal(await page.evaluate(()=>getComputedStyle(document.body,'::after').height),'164px');
      await page.evaluate(()=>document.querySelector('.home-chat-open').addEventListener('click',()=>{
        window.focusOnClick=document.activeElement.matches('.todo-agent-input');
      }));
      await page.tap('.home-chat-open');
      assert.equal(await page.evaluate(()=>window.focusOnClick),true);
      const options=page.locator('.home-examples button');
      assert.equal(await options.count(),3);
      for(const option of await options.all()){
        await option.tap();
        assert.equal(await page.inputValue('.todo-agent-input'),await option.locator('span').innerText());
        assert.equal(await page.locator('.todo-agent-messages > *').count(),0);
      }
      await page.click('.todo-agent-send');
      await page.locator('.home-examples').waitFor({state:'hidden'});
      await page.locator('.home-undo').waitFor();
      await page.click('.home-undo');
    } else {
      const submit=async text=>{await page.fill('#todo-input',text);await page.press('#todo-input','Enter');};
      await submit('整理画册');
      await page.locator('#todo-list').getByText('整理画册',{exact:true}).waitFor();
      await submit('午饭花了 38 元');
      await page.locator('.home-undo').waitFor();
      await page.click('.home-undo');
      await page.fill('.todo-agent-input','午饭花了 RM 38');
      await page.click('.todo-agent-send');
      await page.locator('.home-warning').waitFor();
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records),[]);
      await page.click('.todo-agent-close');
      await page.waitForFunction(()=>!history.state?.agent);
      await page.click('#home-manual');
      await page.locator('#deadline-trigger').waitFor();
      await submit('午饭花了 38 元');
      await page.locator('#todo-list').getByText('午饭花了 38 元',{exact:true}).waitFor();
      await page.click('#home-manual');
      await submit('今天有什么安排？');
      await page.locator('.todo-agent-msg-user').filter({hasText:'今天有什么安排？'}).waitFor();
      assert.equal(await page.locator('#todo-list').getByText('今天有什么安排？').count(),0);
    }
  }
});

test('AI workbench keeps manual capture separate and never requests Planner activity for a guest',async t=>{
  const {base}=await startTestServer(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1' ? ['--no-sandbox']:[]});
  t.after(()=>browser.close());
  for (const width of [320,390,820,1440]) {
    const phone=width<820;
    const page=await browser.newPage({viewport:{width,height:width===320?568:844},isMobile:phone,hasTouch:phone,serviceWorkers:'block'});
    page.setDefaultTimeout(5000);
    await page.route('https://**/*',r=>r.abort());
    const calls=[];
    page.on('request',r=>{ if(r.url().includes('/phone/plan')) calls.push(r.url()); });
    await page.addInitScript(()=>{
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
      localStorage.setItem('daily-space-language-v1','zh');
      localStorage.setItem('planner-app-v1',JSON.stringify({selectedPlannerId:'guest-board',planners:[{id:'guest-board'}],
        boards:{'guest-board':{columns:[{id:'open'}],entries:[{id:'secret',title:'Guest-only title',columnId:'open'}]}}}));
    });
    await page.goto(base+(phone?'/todo-m.html?view=tasks':'/todo.html?view=tasks'));
    const today=page.locator('.home-today');
    assert.equal(await today.innerText(),'今日安排');
    assert.equal(await page.locator('.task-planning-bar').isVisible(),false);
    await page.locator('.home-activity').click();
    await page.locator('.home-jobs a[href="planner.html"]').waitFor();
    assert.doesNotMatch(await page.locator('.home-jobs').innerText(),/Guest-only/);
    assert.deepEqual(calls,[]);
    if (phone) {
      const original=await page.getAttribute('html','data-theme');
      await page.locator('.home-theme').click();
      assert.notEqual(await page.getAttribute('html','data-theme'),original);
      await page.tap('#m-add-task');
      await page.fill('#m-task-title','独立添加测试');
      await page.tap('.m-task-save');
      await page.tap('#m-task-close');
      await page.locator('#m-task-editor').waitFor({state:'hidden'});
    } else {
      await page.click('#home-manual');
      await page.fill('#todo-input','独立添加测试');
      await page.press('#todo-input','Enter');
    }
    const row=page.locator('#todo-list .todo-item').filter({hasText:'独立添加测试'});
    await row.waitFor();
    assert.equal(await row.count(),1);
    if (phone) {
      const target=await row.locator('.todo-check-target').boundingBox();
      assert.ok(target.width>=44 && target.height>=44);
      assert.equal(await row.locator('.todo-label').evaluate(el=>getComputedStyle(el).fontWeight),'400');
      assert.ok(await today.evaluate(el=>el.getBoundingClientRect().height>=44));
    }
    assert.equal(await today.getAttribute('aria-pressed'),'true');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.equal(await page.locator('#todo-agent-panel').isVisible(),false);
    if (width===1440) {
      // A resized desktop tab retains the mounted editor rather than loading todo-m.
      await page.fill('#todo-input','未提交的草稿');
      for (const next of [819,768,390,320,820,1440]) {
        await page.setViewportSize({width:next,height:900});
        await page.waitForFunction(narrow=>document.body.classList.contains('has-mobile-dock')===narrow,next<820);
        assert.equal(await page.inputValue('#todo-input'),'未提交的草稿');
        for (const selector of ['[data-workspace-search]','#daily-loop-focus']) {
          const action=page.locator('.today-hero-actions '+selector);
          assert.ok(await action.isVisible(),selector+' hidden at '+next);
          await action.click({trial:true});
          const box=await action.boundingBox();
          assert.ok(box.width>=44 && box.height>=44 && box.x>=0 && box.x+box.width<=next,selector+' hit area at '+next);
        }
        assert.ok(await page.evaluate(()=>{
          const box=sel=>document.querySelector(sel).getBoundingClientRect();
          const hero=box('.today-hero-copy'),hills=box('.home-hills');
          return hills.top>=hero.top && hills.bottom<=hero.bottom && hills.right<=innerWidth &&
            document.documentElement.scrollWidth<=innerWidth;
        }), 'Masthead at '+next);
        assert.equal(await page.locator('.workbench-desktop-overview').isVisible(),false);
      }
      await page.fill('#todo-input','');
    }
    await page.click('.home-more');
    const shortcuts = page.locator('.home-actions');
    assert.equal(await shortcuts.locator('a').getAttribute('href'),'notes.html?filter=inbox');
    await shortcuts.getByText('安排今天').click();
    const field = page.locator('.todo-agent-input');
    assert.equal(await field.inputValue(),'帮我安排今天的任务');
    assert.ok(await field.evaluate(input=>input===document.activeElement));
    assert.equal(await page.locator('.todo-agent-messages > *').count(),0);
    assert.deepEqual(calls,[]);
    await page.close();
  }
});

test('Conversation home has one prompt, projected links and explicit, reversible paper proposals', {timeout:45000}, async t=>{
  const {base}=await startTestServer(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  for (const width of [390,1440]) {
    const phone=width===390;
    const page=await browser.newPage({viewport:{width,height:phone?844:860},isMobile:phone,hasTouch:phone,serviceWorkers:'block'});
    const errors=[],cloud=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.route('https://**/*',route=>route.abort());
    await page.route(/\/api\/agent(?:\/.*)?$/,route=>{
      if(route.request().method()==='POST') cloud.push('model');
      return route.fulfill({json:{configured:false}});
    });
    await page.addInitScript(()=>{
      if (sessionStorage.homeSeed) return;
      sessionStorage.homeSeed='1';
      localStorage.setItem('daily-space-language-v1','zh');
      localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[]}));
      localStorage.setItem('calendar-app-v1',JSON.stringify({reminders:[]}));
      localStorage.setItem('planner-app-v1',JSON.stringify({selectedPlannerId:'project',planners:[{id:'project',name:'Studio'}],
        boards:{project:{columns:[{id:'planned',title:'Queue',status:'planned'}],entries:[]}}}));
    });
    await page.goto(base+(phone?'/todo-m.html':'/todo.html'));
    const input=page.locator('#chat-start input');
    await input.waitFor();
    await page.locator('#chat-greeting .home-greeting').waitFor();
    const rail=page.locator('.bento-rail-nav [data-rail-page]');
    assert.deepEqual(await rail.evaluateAll(list=>list.map(x=>x.dataset.railPage)),
      phone?['todo','tasks','planner','tools']:['todo','tasks','calendar','planner','tally','tools']);
    assert.equal(await page.locator('main input:visible').count(),1);
    assert.equal(await page.locator('#chat-suggestions button:visible').count(),3);
    assert.equal(await page.locator('#chat-glance a').first().getAttribute('href'),'?view=tasks');
    assert.equal(await page.locator('#chat-glance a').last().getAttribute('href'),'calendar.html#today');
    const box=await page.locator('#chat-start').boundingBox();
    assert.ok(Math.abs(box.x+box.width/2-(phone?width/2:width/2+30))<8);
    const read=key=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
    const say=async (message,field=page.locator('.todo-agent-input'))=>{await field.fill(message);await field.press('Enter');};
    await say('午饭花了 38 元',input);
    await page.waitForSelector('.home-commit');
    assert.ok(!await page.isVisible('#chat-greeting'));
    assert.equal((await read('tally-book-v1')).records.length,0);
    await page.click('.home-commit');
    assert.equal((await read('tally-book-v1')).records[0].amount,38);
    await page.click('.home-undo');
    assert.equal((await read('tally-book-v1')).records.length,0);
    await say('明天下午三点提醒我交作业');
    await page.waitForSelector('.home-commit');
    assert.equal((await read('calendar-app-v1')).reminders.length,0);
    await page.click('.home-commit');
    assert.equal((await read('calendar-app-v1')).reminders[0].startTime,'15:00');
    await page.click('.home-undo');
    assert.equal((await read('calendar-app-v1')).reminders.length,0);
    const projectCards=async()=>(await read('planner-app-v1')).boards.project.entries;
    await say('新建项目卡：核对印刷清单');
    const pendingCard=page.getByText('新项目卡 · 尚未保存',{exact:true});
    await pendingCard.waitFor();
    await page.click('.chat-proposal footer button:first-child');
    assert.equal(await pendingCard.count(),0);
    assert.equal((await projectCards()).length,0);
    await say('新建项目卡：核对印刷清单');
    await page.locator('.chat-proposal footer button:last-child').evaluate(button=>{button.click();button.click();});
    await page.getByText('已新建卡片 · 核对印刷清单',{exact:true}).waitFor();
    assert.equal(await pendingCard.count(),0);
    assert.deepEqual((await projectCards()).map(c=>c.title),['核对印刷清单']);
    const recorded=await page.evaluate(()=>window.GhostlyRouter.evidence().at(-1));
    assert.equal(recorded.intent.kind,'create_card');
    assert.equal(recorded.reason,'human_confirmed');
    const confirm=page.locator('.chat-proposal footer button:last-child');
    await say('新建项目卡：非空看板');
    await confirm.click();
    assert.equal((await projectCards()).length,2);
    await page.evaluate(()=>localStorage.setItem('planner-app-v1','{'));
    await say('新建项目卡：异常存储');
    await page.getByText(/请先打开有效的个人项目/).waitFor();
    assert.equal(await confirm.count(),0);
    assert.equal(await page.evaluate(()=>localStorage.getItem('planner-app-v1')),'{');
    await page.evaluate(()=>localStorage.removeItem('planner-app-v1'));
    await say('新建项目卡：第一张');
    await page.getByText('新建个人看板',{exact:true}).waitFor();
    assert.equal(await read('planner-app-v1'),null);
    await confirm.click();
    const fresh=await read('planner-app-v1');
    assert.equal(fresh.boards[fresh.selectedPlannerId].entries[0].title,'第一张');
    await page.evaluate(()=>localStorage.setItem('todo-app-v2',JSON.stringify({todos:[{id:'unique',text:'c3',completed:false}]})));
    await say('c3标记完成');
    await confirm.waitFor();
    assert.equal((await read('todo-app-v2')).todos[0].completed,false);
    await confirm.click();
    assert.equal((await read('todo-app-v2')).todos[0].completed,true);
    assert.equal(await page.getByText('任务建议 · 尚未保存',{exact:true}).count(),0);
    await say('删除任务 c3');
    await confirm.waitFor();
    await page.click('.chat-proposal footer button:first-child');
    assert.equal((await read('todo-app-v2')).todos.length,1);
    await page.fill('.todo-agent-input','尚未发送');
    await page.click('.todo-agent-close');
    await input.waitFor();
    await say('保留第二条',input);
    await page.waitForSelector('.chat-unsent');
    assert.equal(await page.inputValue('.todo-agent-input'),'尚未发送');
    assert.equal(await input.inputValue(),'保留第二条');
    await page.click('.todo-agent-close');
    await input.waitFor();
    if(phone) await page.evaluate(()=>{location.hash='today';});
    else await page.click('#chat-glance a:first-child');
    await page.locator('[data-rail-page=tasks][aria-current=page]').waitFor();
    assert.ok(!await input.isVisible());
    assert.deepEqual(cloud,[]);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
