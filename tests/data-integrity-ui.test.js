const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestServer } = require('./test-server');
const { chromium } = require('playwright-core');

test('data integrity and recovery workflows', { timeout: 120000 }, async t => {
  const { base, ready } = await startTestServer(t);
  assert.ok(ready,'Isolated test server starts');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const errors=[];
  async function pageFor(options={}) {
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',...options});t.after(()=>context.close());
    const page=await context.newPage();page.setDefaultTimeout(7000);page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://**/*',route=>route.abort());
    await page.addInitScript(()=>{
      if(sessionStorage.getItem('integrity-fixture'))return;sessionStorage.setItem('integrity-fixture','1');
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
      const now=new Date(),date=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
      localStorage.setItem('todo-app-v2',JSON.stringify({categories:[],todos:[{id:'private',text:'Private device task',dueDate:date,completed:false}]}));
      localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',budget:3000,records:[
        {id:'base',date,amount:70,currency:'CNY',fxRate:1,category:'Lunch',tripId:'trip-a',tripName:'Kyoto'},
        {id:'foreign',date,amount:10,currency:'USD',fxRate:7,category:'Train',tripId:'trip-a',tripName:'Kyoto'}]}));
      localStorage.setItem('travel-book-v1',JSON.stringify({version:5,activeTripId:'trip-a',trips:[{id:'trip-a',name:'Kyoto',destination:'Kyoto',startDate:date,endDate:date,lat:35, lng:135,zoom:12,stops:[]}]}));
    });
    return page;
  }
  const json=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  async function signedApi(page,user){
    await page.addInitScript(user=>{
      localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
    },user);
    let cloud={payload:{},revision:0,updatedAt:null};
    await page.route('**/api/user/snapshot',route=>{
      if(route.request().method()==='PUT')cloud={payload:route.request().postDataJSON().payload,revision:cloud.revision+1,updatedAt:new Date().toISOString()};
      return json(route,{ok:true,...cloud});
    });
    await page.route('**/api/auth/me',route=>json(route,{user:{...user,userId:user.email}}));
  }
  async function capture(page,name){if(!process.env.UI_CAPTURE_DIR)return;fs.mkdirSync(process.env.UI_CAPTURE_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.UI_CAPTURE_DIR,name),animations:'disabled',style:'#sidebar-hint{visibility:hidden}'});}

  await t.test('ledger preserves currency history, inherits trip scope and supports consecutive capture with one history entry',async()=>{
    const page=await pageFor({isMobile:true,hasTouch:true});
    await page.goto(`${base}/tally.html?tripFilter=trip-a`,{waitUntil:'load'});
    assert.equal(await page.locator('#tally-month-total').textContent(),'¥140.00');
    const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records);
    await page.locator('#tally-tools > summary').click();await page.locator('#tally-settings-toggle').click();
    assert.equal(await page.locator('#tally-currency').isEditable(),false);
    await page.locator('#tally-currency').evaluate(input=>{input.value='USD';input.dispatchEvent(new Event('change',{bubbles:true}));});
    assert.equal(await page.locator('#tally-month-total').textContent(),'¥140.00');
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records),before);
    await page.evaluate(()=>window.DailySpaceI18n.setLocale('zh'));
    await page.locator('#tally-add-open').click();
    assert.equal(await page.locator('#tally-trip').inputValue(),'trip-a');
    const date=await page.locator('#tally-date').inputValue(),historyLength=await page.evaluate(()=>history.length);
    await page.locator('#tally-amount').fill('25');await page.locator('#tally-category').fill('Coffee');
    await page.locator('#tally-save-another').click();
    assert.equal(await page.locator('#tally-add-sheet').isVisible(),true);
    assert.equal(await page.locator('#tally-amount').inputValue(),'');
    assert.equal(await page.locator('#tally-category').inputValue(),'Coffee');
    assert.equal(await page.locator('#tally-date').inputValue(),date);
    assert.equal(await page.locator('#tally-trip').inputValue(),'trip-a');
    assert.equal(await page.evaluate(()=>history.length),historyLength);
    assert.equal(await page.locator('#tally-month-total').textContent(),'¥165.00');
    for(const width of [390,320]){
      await page.setViewportSize({width,height:420});
      await page.evaluate(()=>window.DailySpaceI18n.setLocale('zh'));
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>['tally-save-another','tally-submit'].every(id=>{const box=document.getElementById(id).getBoundingClientRect();return box.y>=0&&box.bottom<=innerHeight;}));
      for(const id of ['tally-save-another','tally-submit']){const box=await page.locator(`#${id}`).boundingBox();assert.ok(box.width>=44&&box.height>=44&&box.y>=0&&box.y+box.height<=420,`${id}: ${JSON.stringify(box)}`);}
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await capture(page,`tally-continue-${width}-420.png`);
    }
    await page.locator('#tally-amount').fill('30');await page.locator('#tally-submit').click();await page.locator('#tally-add-sheet').waitFor({state:'hidden'});
    const linked=await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.filter(record=>record.category==='Coffee'));
    assert.deepEqual(linked.map(record=>record.amount),[30,25]);assert.ok(linked.every(record=>record.tripId==='trip-a'));
    await page.setViewportSize({width:390,height:844});
    await page.locator('#tally-quick-options > summary').click();await page.locator('#tally-quick-amount').fill('5');await page.locator('#tally-quick-form button').click();
    assert.equal(await page.locator('#tally-month-total').textContent(),'¥200.00');
    await page.locator('.tally-record').first().click();assert.equal(await page.locator('#tally-save-another').isVisible(),false);
  });

  await t.test('review both ledger versions on a 320px phone, back up and merge only selected entries', async () => {
    const page = await pageFor({viewport:{width:320,height:700}});
    const user = {provider:"Google",label:"Test",email:"test@example.com"};
    const item = {date:"2026-11-13",amount:54,category:"Lunch",currency:"CNY"};
    const device = {baseCurrency:"JPY",records:[{...item,id:"device",fxRate:20},{...item,id:"both",note:"Device",fxRate:20}]};
    const remote = {baseCurrency:"CNY",records:[{...item,id:"cloud"},{...item,id:"both",amount:77,note:"Cloud"}]};
    const key = "tally-book-v1";
    let cloud = {revision:7,updatedAt:"2026-11-13",payload:{[key]:JSON.stringify(remote),"todo-app-v2":"cloud tasks"}};
    let writes = 0;
    await page.addInitScript(({device,user}) => {
      localStorage.setItem("tally-book-v1",JSON.stringify(device));
      localStorage.setItem("daily-space-language-v1","en");
      localStorage.setItem("daily-space-auth-v1",JSON.stringify(user));
      localStorage.setItem("daily-space-workspace-owner-v1",JSON.stringify({owner:user.email}));
      localStorage.setItem("daily-space-user-baseline-v1:"+user.email,"prior revision");
    },{device,user});
    await page.route("**/api/auth/me",route=>json(route,{user:{...user,userId:user.email}}));
    await page.route("**/api/user/snapshot",route=>{
      if(route.request().method()==="PUT"){
        const sent=route.request().postDataJSON();
        if(sent.baseRevision!==cloud.revision)return json(route,{code:"SNAPSHOT_CONFLICT"},409);
        writes++; cloud={...cloud,revision:cloud.revision+1,payload:sent.payload};
      }
      return json(route,cloud);
    });
    await page.goto(base + "/tally.html#merge-expenses");
    const dialog = page.locator("#tally-merge-dialog");
    await dialog.locator("select").first().waitFor();
    assert.equal(writes,0);
    const original = await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
    assert.match(await dialog.innerText(),/Device · 54/);
    assert.match(await dialog.innerText(),/Cloud · 77/);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
    await page.locator("#tally-merge-apply").click();
    assert.match(await page.locator("#tally-merge-status").textContent(),/Choose a version/);
    await dialog.locator("details[open] select").selectOption("local");
    const localOnly = dialog.locator("details").filter({has:page.getByText("Only on this device (1)",{exact:true})});
    await localOnly.locator("summary").click();
    await localOnly.locator("select").selectOption("omit");
    const downloading = page.waitForEvent("download");
    await page.locator("#tally-merge-apply").click();
    const file = await downloading;
    const backup = JSON.parse(fs.readFileSync(await file.path(),"utf8"));
    assert.deepEqual(backup.local,original); assert.deepEqual(backup.cloud,remote);
    await dialog.waitFor({state:"hidden"});
    assert.equal(writes,1);
    assert.equal(cloud.payload["todo-app-v2"],"cloud tasks");
    const merged = JSON.parse(cloud.payload[key]);
    assert.deepEqual(merged.records.map(r=>[r.id,r.amount,r.fxRate]),[["cloud",54,1],["both",54,1]]);
    assert.match(await page.locator("#tally-merge-result").textContent(),/Other workspace conflicts/);
    assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key),merged);
  });

  await t.test('currency is beside the amount on desktop and phone and persists across standard and quick entry', async () => {
    const page = await pageFor();
    await page.route("**/api/fx/rate?**",route=>json(route,{rate:7}));
    await page.goto(base+"/tally.html");
    for(const width of [1280,320]){
      await page.setViewportSize({width,height:844});
      await page.locator("#tally-add-open").click();
      const [amount,currency] = await page.evaluate(()=>["tally-amount","tally-record-currency"].map(id=>document.getElementById(id).getBoundingClientRect().toJSON()));
      assert.ok(currency.left>=amount.right && currency.top<amount.bottom && amount.top<currency.bottom && currency.right<=width, JSON.stringify({width,amount,currency}));
      await page.locator("#tally-record-currency").selectOption("USD");
      await page.waitForFunction(()=>document.querySelector("#tally-fx-rate").value==="7");
      await page.locator("#tally-amount").fill("10");
      await page.locator("#tally-submit").click(); await page.locator("#tally-add-sheet").waitFor({state:"hidden"});
    }
    await page.reload(); await page.locator("#tally-quick-options > summary").click();
    assert.equal(await page.locator("#tally-quick-currency").inputValue(),"USD");
    await page.locator("#tally-quick-currency").selectOption("MYR");
    await page.waitForFunction(()=>document.querySelector("#tally-quick-rate").value==="7");
    await page.locator("#tally-quick-rate").fill("1.6");
    await page.locator("#tally-quick-amount").fill("5");
    await page.locator("#tally-quick-form button").click();
    const record=await page.evaluate(()=>JSON.parse(localStorage.getItem("tally-book-v1")).records[0]);
    assert.deepEqual([record.amount,record.currency,record.fxRate],[5,"MYR",1.6]);
    await page.locator("#tally-add-open").click();
    assert.equal(await page.locator("#tally-record-currency").inputValue(),"MYR");
  });

  await t.test('late team board replies and signout never expose a previously selected board',async()=>{
    const page=await pageFor({viewport:{width:1280,height:900}});
    const user={provider:'Google',email:'alice@example.com',label:'Alice'};await signedApi(page,user);
    let signed=true,hold=false,release,arrived;
    const waiting=new Promise(resolve=>{arrived=resolve;});
    const board=id=>({id,name:id==='a'?'Alpha':'Beta',workspaceId:'w',columns:[{id:'col',title:'Planned',status:'planned'}],tasks:[{id:`secret-${id}`,columnId:'col',title:`Private ${id.toUpperCase()}`,note:'',completed:false}]});
    await page.route('**/api/auth/me',route=>json(route,{user:signed?{...user,userId:user.email}:null}));
    await page.route('**/api/workspaces',route=>json(route,{workspaces:signed?[{id:'w',name:'Team',role:'owner',capabilities:{manageBoards:true}}]:[]}));
    await page.route('**/api/workspaces/w/boards',route=>json(route,{boards:[board('a'),board('b')]}));
    await page.route('**/api/workspaces/w/members',route=>json(route,{members:[]}));
    await page.route('**/api/boards/*',route=>{
      const id=route.request().url().split('/').at(-1);
      if(!signed)return json(route,{error:'Please sign in first.'},401);
      if(id==='a'&&hold)return new Promise(resolve=>{release=async()=>{await json(route,{board:board('a')}).catch(()=>{});resolve();};arrived();});
      return json(route,{board:board(id)});
    });
    await page.goto(`${base}/planner.html?view=board`,{waitUntil:'load'});
    await page.locator('[aria-label="Team board Alpha"]').waitFor({state:'attached'});
    hold=true;await page.locator('[aria-label="Team board Alpha"]').evaluate(button=>button.click());await waiting;
    await page.locator('[aria-label="Team board Beta"]').evaluate(button=>button.click());await page.locator('[data-entry-id="secret-b"]').waitFor({state:'visible'});
    await release();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.locator('[data-entry-id="secret-a"]').count(),0);assert.ok(await page.locator('[data-entry-id="secret-b"]').isVisible());
    signed=false;
    await page.evaluate(()=>{localStorage.removeItem('daily-space-auth-v1');window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));});
    assert.equal(await page.locator('[data-entry-id="secret-b"]').count(),0);
    assert.equal(await page.locator('[data-entry-id="secret-a"]').count(),0);
  });

  await t.test('mail times out a fetch ignoring abort, preserves selection and rejects its late reply after retry',async()=>{
    const page=await pageFor({isMobile:true,hasTouch:true});await page.clock.install();
    await signedApi(page,{provider:'Google',email:'mail@example.com',label:'Mail'});
    await page.route('**/api/mail/accounts',route=>json(route,{accounts:[{id:'personal',provider:'Gmail',email:'mail@example.com',hasCredentials:true}]}));
    const message={id:'message',subject:'Original mail',from:'Reader',receivedAt:new Date().toISOString(),snippet:'Mail preview'};
    let fresh=false;
    await page.route('**/api/mail/accounts/personal/digest?*',route=>json(route,{messages:[{...message,subject:fresh?'Fresh mail':message.subject}],digest:'Summary',summarized:true}));
    await page.addInitScript(()=>{
      const original=window.fetch;
      window.fetch=(url,options)=>{
        if(window.hangMail&&String(url).includes('/digest?')){window.hangMail=false;return new Promise(resolve=>{window.lateMail=()=>resolve(new Response(JSON.stringify({messages:[{id:'late',subject:'Late stale mail'}],digest:'Late',summarized:true}),{status:200,headers:{'Content-Type':'application/json'}}));});}
        return original(url,options);
      };
    });
    await page.goto(`${base}/mail.html`,{waitUntil:'load'});await page.locator('[data-open-mail="message"]').waitFor();
    await page.locator('#mail-select-toggle').click();await page.locator('[data-mail-check="message"]').check();
    await page.evaluate(()=>window.hangMail=true);await page.locator('#mail-refresh').click();
    await page.waitForFunction(()=>typeof window.lateMail==='function');
    await page.clock.runFor(20050);
    await page.locator('#mail-status .mail-retry-btn').waitFor({state:'visible'});
    assert.equal(await page.locator('#mail-refresh').isDisabled(),false);assert.ok(await page.locator('[data-mail-check="message"]').isChecked());
    fresh=true;await page.locator('#mail-status .mail-retry-btn').click();await page.locator('#mail-status').waitFor({state:'hidden'});
    assert.ok((await page.locator('[data-open-mail="message"]').textContent()).includes('Fresh mail'));
    await page.evaluate(()=>window.lateMail());
    assert.equal(await page.locator('[data-open-mail="late"]').count(),0);assert.ok(await page.locator('[data-mail-check="message"]').isChecked());
  });
  await t.test('first Google sign-in preserves Guest work through cloud choice, reload and signout',async()=>{
    const page=await pageFor({isMobile:true,hasTouch:true});
    const user={email:'guest-login@example.com',provider:'Google',label:'Reader'};
    const now=new Date(),date=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    const remote={'todo-app-v2':JSON.stringify({categories:[],todos:[{id:'cloud',text:'Cloud account task',dueDate:date,completed:false}]})};
    let puts=0;
    await page.route('**/api/user/snapshot',route=>{if(route.request().method()==='PUT')puts++;return json(route,{ok:true,userId:user.email,payload:remote,revision:1,updatedAt:'2026-11-01T10:00:00Z'});});
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    assert.ok(await page.locator('#todo-list [data-id="private"]').isVisible());
    await page.evaluate(user=>{localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));},user);
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Review sync differences'));
    assert.ok(await page.locator('#todo-list [data-id="private"]').isVisible());assert.equal(puts,0);
    assert.ok(await page.evaluate(()=>localStorage.getItem('daily-space-user-cache-v1:__guest__')?.includes('Private device task')));
    await page.locator('.workspace-save-status button').click();
    assert.equal(await page.locator('.auth-conflict-actions [data-sync-choice="local"]').isVisible(),false);
    await Promise.all([page.waitForNavigation({waitUntil:'load'}),page.locator('[data-workspace-controls] [data-cloud]').click()]);
    await page.locator('#todo-list [data-id="cloud"]').waitFor({state:'visible'});
    await page.evaluate(()=>{localStorage.removeItem('daily-space-auth-v1');window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));});
    await page.locator('#todo-list [data-id="private"]').waitFor({state:'visible'});assert.equal(await page.locator('#todo-list [data-id="cloud"]').count(),0);
  });

  await t.test('a failed local cloud apply pauses sync, keeps recovery data and retries without uploading stale data',async()=>{
    const page=await pageFor({isMobile:true,hasTouch:true});const user={email:'storage-reader@example.com',provider:'Google',label:'Reader'};
    await page.addInitScript(user=>{
      localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
    },user);
    let cloud={payload:{},revision:0,updatedAt:null},puts=0;
    await page.route('**/api/user/snapshot',route=>{
      if(route.request().method()==='PUT'){puts++;cloud={payload:route.request().postDataJSON().payload,revision:cloud.revision+1,updatedAt:new Date().toISOString()};}
      return json(route,{ok:true,userId:user.email,...cloud});
    });
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    const tasks=require('../server/snapshot-values').readStore(cloud.payload,'todo-app-v2');tasks.todos.find(task=>task.id==='private').text='Updated on another device';
    cloud={payload:{...cloud.payload,'todo-app-v2':JSON.stringify(tasks)},revision:cloud.revision+1,updatedAt:new Date().toISOString()};const writesBefore=puts;
    await page.evaluate(()=>{
      window.originalStorageSetItem=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){if(key==='todo-app-v2')throw new DOMException('Storage full','QuotaExceededError');return window.originalStorageSetItem.call(this,key,value);};
      document.activeElement?.blur();window.dispatchEvent(new Event('focus'));
    });
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Device storage failed'));
    assert.equal(puts,writesBefore);assert.ok(await page.locator('#todo-list [data-id="private"]').textContent().then(text=>text.includes('Private device task')));
    assert.ok(await page.evaluate(()=>Boolean(localStorage.getItem('daily-space-snapshot-recovery-v1'))));
    await page.evaluate(()=>Storage.prototype.setItem=window.originalStorageSetItem);
    await page.locator('[data-workspace-gate-retry]').click();
    await page.waitForFunction(()=>document.querySelector('#todo-list [data-id="private"] .todo-label')?.textContent==='Updated on another device');
    assert.equal(puts,writesBefore);
    assert.equal(await page.evaluate(()=>localStorage.getItem('daily-space-snapshot-recovery-v1')),null);
  });
  await t.test('another tab changing the account cannot leave writable controls for the old workspace',async()=>{
    const page=await pageFor({viewport:{width:1280,height:900}});
    const date=await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
    const alice={categories:[],todos:[{id:'alice-private',text:'Alice private task',completed:false,dueDate:date}]};
    const bob={categories:[],todos:[{id:'bob-private',text:'Bob private task',completed:false,dueDate:date}]};
    await page.addInitScript(data=>{
      localStorage.setItem('daily-space-auth-v1',JSON.stringify({provider:'Google',label:'Alice',email:'alice@example.com'}));
      localStorage.setItem('daily-space-last-user-v1','alice@example.com');
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:'alice@example.com'}));
      localStorage.setItem('todo-app-v2',JSON.stringify(data));
    },alice);
    let block=false,identity='alice@example.com';const held=[];
    const reply=route=>json(route,{ok:true,userId:identity,revision:1,updatedAt:'2026-11-01T00:00:00Z',payload:{'todo-app-v2':JSON.stringify(identity==='alice@example.com'?alice:bob)}});
    await page.route('**/api/user/snapshot',route=>{if(block){held.push(route);return;}return reply(route);});
    await page.goto(`${base}/todo.html?view=tasks&device=desktop`,{waitUntil:'load'});
    await page.locator('#todo-list [data-id="alice-private"]').waitFor();
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    const peer=await page.context().newPage();await peer.goto(`${base}/manifest.json`);
    block=true;identity='bob@example.com';
    await peer.evaluate(data=>{
      localStorage.setItem('daily-space-auth-v1',JSON.stringify({provider:'Google',label:'Bob',email:'bob@example.com'}));
      localStorage.setItem('todo-app-v2',JSON.stringify(data));
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:'bob@example.com'}));
    },bob);
    await page.waitForFunction(()=>{
      const old=document.querySelector('#todo-list [data-id="alice-private"]');
      return !old||Boolean(old.closest('[inert]'))||old.getBoundingClientRect().height===0;
    });
    block=false;for(const route of held)await reply(route).catch(()=>{});
    await page.locator('#todo-list [data-id="bob-private"]').waitFor({state:'visible'});
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')));
    assert.equal(stored.todos.some(task=>task.id==='alice-private'),false);
    assert.equal(stored.todos.some(task=>task.id==='bob-private'),true);
  });

  await t.test('unconfirmed Bridge revocation on sign-out is visible and retryable',async()=>{
    const page=await pageFor({viewport:{width:1280,height:850}});
    const email='bridge-retry@example.com';
    await signedApi(page,{provider:'Google',email,label:'Retry'});
    const messages=[],owners=[];
    page.on('dialog',async dialog=>{messages.push(dialog.message());await dialog.accept();});
    await page.route('**/api/mail/accounts/disconnect-linked',route=>json(route,{},503));
    await page.route('**/api/auth/logout',route=>{
      owners.push(route.request().headers()['x-dayfly-workspace-owner']);
      return json(route,{bridgeRevoked:owners.length===2},owners.length===1?503:200);
    });
    await page.goto(base+'/todo.html',{waitUntil:'load'});
    await page.locator('.sidebar-auth-entry').first().evaluate(button=>button.click());
    const signout=page.locator('.auth-logout');
    await signout.click();
    await page.locator('.auth-logout:enabled').waitFor({state:'visible'});
    assert.match(messages.join(' '),/Bridge/);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('daily-space-auth-v1'))?.email),email);
    await signout.click();
    await page.waitForFunction(()=>!localStorage.getItem('daily-space-auth-v1'));
    assert.deepEqual(owners,[email,email]);
  });

  await t.test('expired sign-in ends local access and explicitly tells the owner how to revoke the Mac',async()=>{
    const page=await pageFor({viewport:{width:1280,height:850}});
    const email='bridge-expired@example.com';
    await signedApi(page,{provider:'Google',email,label:'Expired'});
    const messages=[];
    page.on('dialog',async dialog=>{messages.push(dialog.message());await dialog.accept();});
    await page.route('**/api/mail/accounts/disconnect-linked',route=>json(route,{},401));
    await page.route('**/api/auth/logout',route=>json(route,{},401));
    await page.goto(base+'/todo.html',{waitUntil:'load'});
    await page.locator('.sidebar-auth-entry').first().evaluate(button=>button.click());
    await page.locator('.auth-logout').click();
    await page.waitForFunction(()=>!localStorage.getItem('daily-space-auth-v1'));
    assert.match(messages.join(' '),/Session expired.*unlink your Mac in Bridge/);
  });

  await t.test('storage failure during logout hides the previous account and keeps a reachable recovery path',async()=>{
    const page=await pageFor({isMobile:true,hasTouch:true});
    await signedApi(page,{provider:'Google',email:'logout@example.com',label:'Reader'});
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    await page.evaluate(()=>window.DailySpaceI18n.setLocale('zh'));
    await page.evaluate(()=>{
      window.savedStorageSetItem=Storage.prototype.setItem;
      Storage.prototype.setItem=function(){throw new DOMException('Full','QuotaExceededError');};
      localStorage.removeItem('daily-space-auth-v1');window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
    });
    await page.waitForFunction(()=>document.documentElement.dataset.workspaceLocked==='true');
    assert.equal(await page.locator('.main-area').isVisible(),false);
    const gate=page.locator('.workspace-account-gate');assert.ok(await gate.isVisible());
    assert.equal(await gate.locator('h2').textContent(),'工作区已保护');
    await page.setViewportSize({width:320,height:568});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    for(const button of await gate.locator('button').all()){const box=await button.boundingBox();assert.ok(box.width>=44&&box.height>=44&&box.y>=0&&box.y+box.height<=568);}
    await capture(page,'workspace-recovery-320.png');
    await page.evaluate(()=>Storage.prototype.setItem=window.savedStorageSetItem);
    await gate.locator('[data-workspace-gate-retry]').click();
    await page.waitForFunction(()=>document.documentElement.dataset.workspaceLocked==='false');
    assert.equal(await page.locator('.main-area').isVisible(),true);
    assert.equal(await page.evaluate(()=>localStorage.getItem('daily-space-auth-v1')),null);
  });
  assert.deepEqual(errors,[],'No browser JavaScript errors');
});

test('two isolated windows recover both edits after a workspace conflict', { timeout: 120000 }, async t => {
  const { setup } = require('./day-plan-fixture');
  const { readStore } = require('../server/snapshot-values');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());

  for (const choice of ['cloud', 'local']) await t.test('keep ' + choice, async t => {
    const f = await setup();
    t.after(f.close);
    async function openWindow() {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
      t.after(() => ctx.close());
      await ctx.addCookies([{ name: 'daily_space_session', value: f.cookie.split('=')[1], url: f.base }]);
      await ctx.addInitScript(user => {
        localStorage.setItem('daily-space-auth-v1', JSON.stringify(user));
        localStorage.setItem('daily-space-language-v1', 'zh');
      }, f.user);
      await ctx.route('https://**/*', route => route.abort());
      const page = await ctx.newPage();
      page.setDefaultTimeout(12000);
      await page.goto(f.base + '/todo.html?view=tasks');
      await synced(page);
      return page;
    }
    const synced = page => page.waitForFunction(() => document.querySelector('.workspace-save-status')?.innerText.includes('已同步到云端'));
    const hasTask = (page, text) => page.evaluate(text => window.DailySpaceTodo.getTasks().some(task => task.text === text), text);
    const edit = (page, text) => page.evaluate(text => window.DailySpaceTodo.createTasks([{ text }]), text);
    const cloudTasks = async () => readStore((await f.api('/api/user/snapshot')).payload, 'todo-app-v2').todos.map(task => task.text);
    const a = await openWindow(), b = await openWindow();
    const local = 'A offline edit', remote = 'B online edit';
    await a.context().setOffline(true);
    await edit(a, local);
    await edit(b, remote);
    await synced(b);
    assert.ok((await cloudTasks()).includes(remote));
    await a.context().setOffline(false);
    const review = a.locator('.workspace-save-status button');
    await review.waitFor();
    await a.reload();
    await review.waitFor();
    assert.ok(await hasTask(a, local));
    assert.equal(await hasTask(a, remote), false);
    assert.ok((await cloudTasks()).includes(remote));
    t.diagnostic('After refresh A retained its offline task, SQLite retained B’s online task.');
    assert.equal(await a.locator('.workspace-save-status').innerText(), '查看同步差异');
    assert.equal(await a.locator('.overview-notes-link').innerText(), '写条笔记 →');
    assert.equal(await a.locator('.overview-notes-link').getAttribute('href'), 'notes.html');
    await a.goto(f.base+'/todo.html');
    await a.locator('#conversation-home .workspace-save-status button').waitFor();
    assert.equal(await a.locator('#conversation-home .workspace-save-status').innerText(), '查看同步差异');
    await review.click();
    const explanation = a.locator('.auth-conflict-actions p');
    await a.evaluate(() => window.DailySpaceI18n.setLocale('en'));
    assert.match(await explanation.innerText(), /Choose the workspace to keep/);
    await a.evaluate(() => window.DailySpaceI18n.setLocale('zh'));
    assert.match(await explanation.innerText(), /请选择要保留的工作区/);
    const button = a.locator('[data-sync-choice="' + choice + '"]');
    if (choice === 'cloud') await Promise.all([a.waitForNavigation({ waitUntil: 'load' }), button.click()]);
    else await button.click();
    // Hiding the action also happens at the start of sync. Wait until the
    // backup and the chosen snapshot have both been saved before navigation.
    await a.locator('#conversation-home .workspace-save-status[data-settled]').waitFor({state:'attached'});
    assert.equal(await review.isVisible(),false);
    await a.goto(f.base+'/todo.html?view=tasks');
    await synced(a);
    await a.reload();
    await synced(a);
    await b.reload();
    await synced(b);
    const [winner, displaced] = choice === 'cloud' ? [remote, local] : [local, remote];
    assert.ok((await cloudTasks()).includes(winner));
    for (const page of [a, b]) {
      assert.ok(await hasTask(page, winner));
      assert.equal(await hasTask(page, displaced), false);
    }
    await a.evaluate(() => document.querySelector('.sidebar-auth-entry').click());
    const backupButton = a.locator('.auth-modal [data-conflict-backup]');
    assert.ok(await backupButton.isVisible(), 'Account offers the displaced workspace after resolution and reload');
    const pendingDownload = a.waitForEvent('download');
    await backupButton.click();
    const file = await pendingDownload;
    const content = fs.readFileSync(await file.path(), 'utf8');
    const archived = JSON.parse(content);
    assert.ok(JSON.parse(archived.payload['todo-app-v2']).todos.some(task => task.text === displaced));
    await a.locator('.auth-modal .auth-data-tools').click();
    await a.locator('#workspace-import-file').setInputFiles({
      name: file.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(content),
    });
    await a.locator('#workspace-import-apply:not([disabled])').click();
    await synced(a);
    await b.reload();
    await synced(b);
    for (const page of [a, b]) {
      assert.ok(await hasTask(page, local));
      assert.ok(await hasTask(page, remote));
    }
    const restored = await cloudTasks();
    for (const text of [local, remote]) assert.equal(restored.filter(task => task === text).length, 1);
    t.diagnostic('Recovered the displaced task via the Account import UI. Both tasks reached SQLite and both windows.');
  });
});
