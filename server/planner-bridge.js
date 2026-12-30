// Planner receipts belong to an authenticated card. A link is only a revocable transport.
const {randomUUID,createHash}=require('node:crypto');
const {planContext}=require('../scripts/planner-adapter');

function createPlannerBridge(db,{now,invalid,uuid,online}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS planner_grants (
      link TEXT PRIMARY KEY REFERENCES bridge_links(id) ON DELETE CASCADE, name TEXT, threads TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS planner_defaults(owner TEXT PRIMARY KEY, executor TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS planner_runs(
      owner TEXT NOT NULL, board TEXT NOT NULL, card TEXT NOT NULL, identity TEXT NOT NULL,
      project TEXT NOT NULL, threadId TEXT NOT NULL, runId TEXT PRIMARY KEY, requestId TEXT NOT NULL,
      digest TEXT NOT NULL, transport TEXT, state TEXT NOT NULL, created INTEGER NOT NULL,
      started INTEGER, finished INTEGER, seen INTEGER, turnId TEXT, turns TEXT NOT NULL DEFAULT '[]',
      payload TEXT, reply TEXT, files TEXT, tests TEXT, UNIQUE(owner,requestId)
    );
    CREATE INDEX IF NOT EXISTS planner_card ON planner_runs(owner,board,card);
    CREATE INDEX IF NOT EXISTS planner_thread ON planner_runs(threadId);
    CREATE INDEX IF NOT EXISTS planner_transport ON planner_runs(transport);
    CREATE UNIQUE INDEX IF NOT EXISTS planner_worker_busy ON planner_runs(owner)
      WHERE state IN ('queued','running','cancelling');
    CREATE TRIGGER IF NOT EXISTS retire_planner_link BEFORE DELETE ON bridge_links
    BEGIN
      UPDATE planner_runs SET state=CASE state WHEN 'queued' THEN 'expired' ELSE 'unknown' END,
        finished=unixepoch()*1000, payload=NULL,transport=NULL
      WHERE transport=OLD.id AND state IN ('queued','running','cancelling');
    END;
  `);
  const grant=link=>db.prepare('SELECT name,threads FROM planner_grants WHERE link=?').get(link.id);
  function offer(link,body){
    if(body.planner===undefined) return;
    const {name,threadIds}=body.planner||{};
    if(!body.project||typeof name!=='string'||!name.trim()||name.length>64||
      !Array.isArray(threadIds)||!threadIds.length||threadIds.length>12||
      threadIds.some(id=>!uuid(id))||new Set(threadIds).size!==threadIds.length) invalid();
    db.prepare('INSERT INTO planner_grants VALUES(?,?,?)').run(link.id,name,JSON.stringify(threadIds));
  }
  const busy=owner=>!!db.prepare("SELECT 1 FROM planner_runs WHERE owner=? AND state IN ('queued','running','cancelling')").get(owner);
  const clear=owner=>{
    db.prepare('DELETE FROM planner_runs WHERE owner=?').run(owner);
    db.prepare('DELETE FROM planner_defaults WHERE owner=?').run(owner);
  };
  function expire(){
    // Restrict the scan to the existing partial index, even with years of receipts.
    db.prepare(`UPDATE planner_runs SET state=CASE state WHEN 'queued' THEN 'expired' ELSE 'unknown' END,
      finished=?,payload=NULL,transport=NULL WHERE state IN ('queued','running','cancelling')
      AND ((state='queued' AND created<=?) OR (state IN ('running','cancelling') AND seen<=?))`)
      .run(now(),now()-60000,now()-30000);
  }
  function grants(link) {
    if(!link || link.verification || link.pairing) return [];
    const g=grant(link);
    return g ? JSON.parse(g.threads).map(threadId=>({executor:'codex',project:link.project,threadId,name:g.name})) : [];
  }
  function receipt(row){
    if(!row) return null;
    const {runId,requestId,threadId,turnId,state,created,started,finished,reply}=row;
    return {runId,requestId,threadId,turnId,state,created,started,finished,reply,
      turnIds:JSON.parse(row.turns),files:JSON.parse(row.files||'[]'),tests:JSON.parse(row.tests||'[]')};
  }
  function phone(owner,link,op,b) {
    const {board,card}=b;
    if(op==='planboard' && typeof board==='string' && /^[\w.:-]{1,128}$/.test(board)){
      const cards=db.prepare(`SELECT card,state,runId FROM planner_runs WHERE rowid IN
        (SELECT max(rowid) FROM planner_runs WHERE owner=? AND board=? AND state!='forgotten' GROUP BY card)`).all(owner,board);
      if (b.summaries===true) {
        const find=db.prepare('SELECT started,finished,reply,files,tests FROM planner_runs WHERE owner=? AND board=? AND card=? AND runId=?');
        for(const card of cards) {
          const row=find.get(owner,board,card.card,card.runId);
          Object.assign(card,{started:row.started,finished:row.finished,reply:row.reply?.slice(0,240),
            files:JSON.parse(row.files||'[]'),tests:JSON.parse(row.tests||'[]')});
        }
      }
      return {owner,cards};
    }
    if(![board,card].every(s=>typeof s==='string'&&/^[\w.:-]{1,128}$/.test(s))) invalid();
    const key=[owner,board,card];
    const last=()=>db.prepare("SELECT * FROM planner_runs WHERE owner=? AND board=? AND card=? AND state!='forgotten' ORDER BY rowid DESC LIMIT 1").get(...key);
    const view=(row=last())=>({owner,status:!link?'unpaired':link.pairing?'pairing':link.verification?'verify':online(link)?'online':'offline',
      link:link?.id,defaultExecutor:db.prepare('SELECT executor FROM planner_defaults WHERE owner=?').get(owner)?.executor||null,
      grants:grants(link),binding:row?{executor:'codex',project:row.project,threadId:row.threadId}:null,run:receipt(row)});
    if(op==='planner'){
      if(b.forget===true){
        const r=last();
        if(r && (['running','queued','cancelling'].includes(r.state)|| b.runId!==r.runId)) invalid('CHANGED',409);
        // Tombstones preserve idempotency without retaining context or results.
        db.prepare(`UPDATE planner_runs SET state='forgotten',payload=NULL,reply=NULL,files=NULL,tests=NULL,
          turns='[]',turnId=NULL,threadId='',project='',identity='',board='',card='',digest='' WHERE owner=? AND board=? AND card=?`).run(...key);
      }
      return view();
    }
    if(op==='plancancel'){
      if(!uuid(b.runId)||!db.prepare(`UPDATE planner_runs SET
        state=CASE state WHEN 'queued' THEN 'cancelled' ELSE 'cancelling' END,
        finished=CASE WHEN state='queued' THEN ? END,payload=NULL,
        transport=CASE WHEN state='running' THEN transport END
        WHERE owner=? AND board=? AND card=? AND runId=? AND state IN ('queued','running')`).run(now(),...key,b.runId).changes) invalid('CHANGED',409);
      return view();
    }
    if(op!=='planstart'||!uuid(b.requestId)||b.executor!=='codex'||!uuid(b.threadId)) invalid();
    if(!link||b.link!==link.id||!grants(link).some(g=>g.threadId===b.threadId&&g.project===b.project)) invalid('NOT_AUTHORIZED',403);
    let context;
    try{context=planContext(b);}catch{invalid('CLARIFY',400);}
    const payload=JSON.stringify(context);
    const digest=createHash('sha256').update(JSON.stringify([...key,link.identity,b.project,b.threadId,payload])).digest('hex');
    const dup=db.prepare('SELECT * FROM planner_runs WHERE owner=? AND requestId=?').get(owner,b.requestId);
    if(dup){
      if(dup.digest!==digest) invalid('CHANGED',409);
      return view(dup);
    }
    const previous=last();
    if(b.expectedRunId!==(previous?.runId??null)) invalid('CHANGED',409);
    if(!online(link)) invalid('OFFLINE',409);
    if(busy(owner)||db.prepare("SELECT 1 FROM bridge_jobs WHERE link=? AND state IN ('queued','running')").get(link.id)) invalid('BUSY',409);
    if(previous?.state==='unknown') invalid('RECONNECT',409);
    if(db.prepare(`SELECT 1 FROM planner_runs WHERE threadId=? AND
      (owner<>? OR identity<>? OR project<>? OR board<>? OR card<>? OR state='unknown')`)
      .get(b.threadId,owner,link.identity,b.project,board,card)) invalid('THREAD_BOUND',409);
    if(db.prepare('SELECT count(*) AS n FROM planner_runs WHERE owner=? AND created>?').get(owner,now()-8*3600000).n>=50) invalid('LIMIT',429);
    db.prepare(`INSERT INTO planner_runs(owner,board,card,identity,project,threadId,runId,requestId,digest,transport,state,created,payload)
       VALUES(?,?,?,?,?,?,?,?,?,?,'queued',?,?)`).run(...key,link.identity,b.project,b.threadId,randomUUID(),b.requestId,digest,link.id,now(),payload);
    if(b.makeDefault===true) db.prepare("INSERT OR REPLACE INTO planner_defaults VALUES(?,'codex')").run(owner);
    return view();
  }
  function mac(link,op,b){
    const key=[link.owner,link.id,link.identity,link.project];
    const scope="owner=? AND transport=? AND identity=? AND project=?";
    if(op==='planclaimstatus') return {status:'online'};
    if(op==='planclaim'){
      const r=db.prepare(`UPDATE planner_runs SET state='running',started=?,seen=?
        WHERE ${scope} AND state='queued' RETURNING *`).get(now(),now(),...key);
      if(!r) return {job:null};
      if(!grants(link).some(g=>g.threadId===r.threadId)) invalid('REVOKED',401);
      db.prepare('UPDATE planner_runs SET payload=NULL WHERE runId=?').run(r.runId);
      const cardScope=createHash('sha256').update(JSON.stringify([r.board,r.card])).digest('hex');
      return {job:{...JSON.parse(r.payload),cardScope,threadId:r.threadId,runId:r.runId,requestId:r.requestId,project:r.project}};
    }
    if(!uuid(b.runId)) invalid();
    const r=db.prepare(`SELECT * FROM planner_runs WHERE ${scope} AND state IN ('running','cancelling') AND runId=?`).get(...key,b.runId);
    if(op==='plancheck'){
      if(r?.state==='cancelling') return {active:false,cancelling:true};
      if(r) db.prepare('UPDATE planner_runs SET seen=? WHERE runId=?').run(now(),r.runId);
      return {active:!!r};
    }
    if(!r||r.threadId!==b.threadId) invalid('CHANGED',409);
    const lines=a=>Array.isArray(a)&&a.length<=10&&a.every(s=>typeof s==='string'&&s.length<=640);
    if(op==='planevidence'){
      if(!r.turnId||r.turnId!==b.turnId||!lines(b.files)||!lines(b.tests))invalid();
      const retains=(prior,items)=>JSON.parse(prior||'[]').every((s,i)=>s===items[i]);
      if(!retains(r.files,b.files)||!retains(r.tests,b.tests))invalid('CHANGED',409);
      db.prepare('UPDATE planner_runs SET files=?,tests=? WHERE runId=?')
        .run(JSON.stringify(b.files),JSON.stringify(b.tests),r.runId);
      return {};
    }
    if(op==='planturn'){
      if(r.state==='cancelling') invalid('CHANGED',409);
      if(!uuid(b.turnId)) invalid();
      const turns=JSON.parse(r.turns);
      if(r.turnId===b.turnId) return {};
      if(turns.length>=10 || turns.includes(b.turnId) || db.prepare('SELECT 1 FROM planner_runs WHERE threadId=? AND instr(turns,?)>0').get(r.threadId,b.turnId))
        invalid('CHANGED',409);
      turns.push(b.turnId);
      db.prepare('UPDATE planner_runs SET turnId=?,turns=?,seen=? WHERE runId=?').run(b.turnId,JSON.stringify(turns),now(),r.runId);
      return {};
    }
    if(op!=='planfinish'||!['review','unknown','failed','cancelled'].includes(b.state)) invalid();
    const ok=b.state==='review';
    if(b.state==='cancelled' && r.state!=='cancelling')invalid();
    if(ok && ((r.files&&r.files!==JSON.stringify(b.files)) || (r.tests&&r.tests!==JSON.stringify(b.tests))))invalid();
    if(ok && (!r.turnId||b.turnId!==r.turnId||typeof b.reply!=='string'||!b.reply.trim()||b.reply.length>4000||
       !lines(b.files)||!lines(b.tests))) invalid();
    db.prepare(`UPDATE planner_runs SET state=?,finished=?,transport=NULL,reply=?,files=?,tests=? WHERE runId=?`)
      .run(b.state,now(),ok?b.reply:null,ok?JSON.stringify(b.files):r.files,ok?JSON.stringify(b.tests):r.tests,r.runId);
    return {};
  }
  return {offer,expire,mac,phone,busy,clear,grants};
}
module.exports={createPlannerBridge};
