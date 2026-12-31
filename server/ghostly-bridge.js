// The HTTP server never runs Codex. Phone sessions and Mac credentials use
// separate endpoints. A conversation belongs to a binding, not just a user ID.
const { createHash, randomBytes, randomInt, randomUUID, createPublicKey, verify } = require('node:crypto');
const route = require('../bridge-intent');
const { createAgentLimiter } = require('./agent-limiter');
const hash = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const invalid = (code = 'INVALID', statusCode = 400) => {
  throw Object.assign(new Error('Bridge request rejected'), {code, statusCode});
};
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const minute = 60000, sessionMs = 8*60*minute, trustMs = 30*24*60*minute;
function deviceKey(value){
  if(typeof value==='string' && /^[A-Za-z0-9_-]{59}$/.test(value)){
    try{
      const key=createPublicKey({key:Buffer.from(value,'base64url'),format:'der',type:'spki'});
      if(key.asymmetricKeyType==='ed25519' && key.export({format:'der',type:'spki'}).toString('base64url')===value)return key;
    }catch{ /* malformed public key */ }
  }
  invalid();
}
function createLocalState(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bridge_links (
      owner TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, pairing TEXT UNIQUE, verification TEXT,
      credential TEXT UNIQUE, identity TEXT UNIQUE, name TEXT, seen INTEGER, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bridge_jobs (
      id TEXT PRIMARY KEY, link TEXT NOT NULL REFERENCES bridge_links(id) ON DELETE CASCADE,
      chat TEXT NOT NULL, nonce TEXT NOT NULL, prompt TEXT NOT NULL, created INTEGER NOT NULL,
      state TEXT NOT NULL, started INTEGER, reply TEXT, UNIQUE(link,nonce)
    );
    CREATE TABLE IF NOT EXISTS bridge_spent (
      link TEXT NOT NULL REFERENCES bridge_links(id) ON DELETE CASCADE,
      nonce TEXT NOT NULL, PRIMARY KEY(link,nonce)
    );
    CREATE INDEX IF NOT EXISTS bridge_history ON bridge_jobs(link,created);
    CREATE TRIGGER IF NOT EXISTS bridge_spend_nonce BEFORE DELETE ON bridge_jobs
      WHEN EXISTS (SELECT 1 FROM bridge_links WHERE id=OLD.link)
      BEGIN INSERT OR IGNORE INTO bridge_spent VALUES(OLD.link, OLD.nonce); END;
    CREATE INDEX IF NOT EXISTS bridge_retention ON bridge_jobs(created);
    CREATE UNIQUE INDEX IF NOT EXISTS bridge_busy ON bridge_jobs(link) WHERE state IN ('queued','running');
  `);
  // Existing text-only sessions keep their original privileges after upgrade.
  if (!db.prepare('PRAGMA table_info(bridge_links)').all().some(c=>c.name==='project')) {
    db.exec('ALTER TABLE bridge_links ADD COLUMN project TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS bridge_root ON bridge_links(project)');
  if (!db.prepare('PRAGMA table_info(bridge_links)').all().some(c=>c.name==='parents')) {
    db.exec("ALTER TABLE bridge_links ADD COLUMN parents TEXT NOT NULL DEFAULT '[]'");
  }
  if (!db.prepare('PRAGMA table_info(bridge_jobs)').all().some(c=>c.name==='projectTask')) {
    db.exec('ALTER TABLE bridge_jobs ADD COLUMN projectTask INTEGER NOT NULL DEFAULT 0');
  }
  // Device lifetime is absolute. The ordinary Mac bearer still lasts at most 8h.
  const columns=db.prepare('PRAGMA table_info(bridge_links)').all().map(col=>col.name);
  for(const [column,type] of [['device','TEXT'],['sessionUntil','INTEGER'],['challenge','TEXT'],['challengeUntil','INTEGER']]){
    if(!columns.includes(column))db.exec('ALTER TABLE bridge_links ADD COLUMN '+column+' '+type);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS bridge_device ON bridge_links(device)');
  const clear = owner => db.prepare('DELETE FROM bridge_links WHERE owner=?').run(owner);
  const get = owner => db.prepare('SELECT * FROM bridge_links WHERE owner=?').get(owner);
  const online = link => link.seen != null && now()-link.seen < 18000 && (!link.device||link.sessionUntil>now());
  const planner = require('./planner-bridge').createPlannerBridge(db,{now,invalid,uuid,online});
  function expire() {
    planner.expire();
    db.prepare('DELETE FROM bridge_links WHERE expires<=?').run(now());
    db.prepare(`UPDATE bridge_jobs SET state='expired' WHERE
      (state='queued' AND created<=?) OR (state='running' AND started<=?)`).run(now()-minute,now()-3*minute);
    // Trust never extends the retention of personal chat transcripts.
    db.prepare("DELETE FROM bridge_jobs WHERE created<=? AND state NOT IN ('queued','running')").run(now()-sessionMs);
  }
  function view(owner, scope) {
    const link = get(owner);
    if (!link) return {owner, status:'unpaired'};
    const common = {owner, link:link.id, name:link.name, project:Boolean(link.project), expires:link.expires};
    if (link.pairing) return {...common,status:'pairing'};
    if (link.verification) return {...common,status:'verify',trustRequested:Boolean(link.device)};
    if(link.device)common.trusted=true;
    // Home only needs pairing status and the current result. Keep the full
    // history view exclusively for the explicit Bridge conversation picker.
    if (scope?.home === true) {
      const jobs = scope.id && scope.link===link.id && uuid(scope.chat) && uuid(scope.id)
        ? db.prepare('SELECT id,chat,state,reply FROM bridge_jobs WHERE link=? AND chat=? AND id=?')
          .all(link.id,scope.chat,scope.id) : [];
      return {...common,status:online(link)?'online':'offline',jobs};
    }
    const jobs = db.prepare('SELECT id,chat,prompt,state,reply,created,projectTask FROM bridge_jobs WHERE link=? ORDER BY rowid').all(link.id);
    return {...common,status:online(link)?'online':'offline',jobs};
  }
  function phone(owner, op, body) {
    const link = get(owner);
    if (op.startsWith('plan')) return planner.phone(owner,link,op,body);
    if (op === 'state') return view(owner,body);
    if (op === 'pair') {
      if (link) invalid('CHANGED',409);
      const code = randomBytes(16).toString('hex');
      db.prepare('INSERT INTO bridge_links(owner,id,pairing,expires) VALUES (?,?,?,?)')
        .run(owner,randomUUID(),hash(code),now()+5*minute);
      return {...view(owner),code};
    }
    if (!link || body.link !== link.id) invalid('CHANGED',409);
    if (op === 'unlink') { clear(owner); return view(owner); }
    if (op === 'confirm') {
      if (!link.verification || typeof body.digits !== 'string' || link.verification !== hash(body.digits)) {
        if (link.verification) clear(owner); // One attempt, then start a fresh pairing.
        invalid('PAIR_FAILED',409);
      }
      if(Boolean(link.device)!==(body.trust===true)) invalid('TRUST_REQUIRED',409);
      const start=now();
      db.prepare('UPDATE bridge_links SET verification=NULL,expires=?,sessionUntil=? WHERE id=?')
        .run(start+(link.device?trustMs:sessionMs),start+sessionMs,link.id);
      return view(owner);
    }
    if (link.pairing || link.verification) invalid('PAIR_REQUIRED',403);
    if (op === 'send') {
      const projectTask=body.projectTask===true ? 1 : 0;
      if (projectTask && !link.project) invalid('PROJECT_REQUIRED',403);
      if (!uuid(body.nonce) || typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length>2000) invalid();
      const intent=route(body.prompt);
      if (intent?.blocked) invalid('CLARIFY',400);
      if (intent?.resume && (!uuid(body.chat) || intent.project!==Boolean(projectTask) ||
          !db.prepare("SELECT 1 FROM bridge_jobs WHERE link=? AND chat=? AND projectTask=? AND state='done'")
            .get(link.id,body.chat,projectTask))) invalid('CHAT_REQUIRED',403);
      const existing = db.prepare('SELECT * FROM bridge_jobs WHERE link=? AND nonce=?').get(link.id,body.nonce);
      if (existing) {
        if (existing.projectTask!==projectTask || body.prompt.trim()!==existing.prompt || (body.chat && body.chat!==existing.chat)) invalid('CHANGED',409);
        return {...view(owner,{home:body.home,link:link.id,chat:existing.chat,id:existing.id}),active:existing.chat};
      }
      // A forgotten or aged-out prompt must not make its request reusable.
      if (db.prepare('SELECT 1 FROM bridge_spent WHERE link=? AND nonce=?').get(link.id,body.nonce)) invalid('CHANGED',409);
      if (planner.busy(owner)) invalid('BUSY',409);
      if (!online(link)) invalid('OFFLINE',409);
      if (body.chat != null) {
        if (!uuid(body.chat)) invalid('NOT_FOUND',404);
        const modes=db.prepare('SELECT DISTINCT projectTask FROM bridge_jobs WHERE link=? AND chat=?').all(link.id,body.chat);
        if (!modes.length) invalid('NOT_FOUND',404);
        // A legacy mixed conversation remains readable, but must not seed
        // new work in either mode. Never choose a mode from older turns.
        if (modes.length!==1 || modes[0].projectTask!==projectTask) invalid('CHAT_REQUIRED',403);
      }
      if (db.prepare("SELECT 1 FROM bridge_jobs WHERE link=? AND state IN ('queued','running')").get(link.id)) invalid('BUSY',409);
      if (db.prepare('SELECT count(*) AS n FROM bridge_jobs WHERE link=?').get(link.id).n>=50) invalid('LIMIT',429);
      const chat = body.chat ?? randomUUID(), id = randomUUID();
      db.prepare("INSERT INTO bridge_jobs(id,link,chat,nonce,prompt,created,projectTask,state) VALUES (?,?,?,?,?,?,?,'queued')")
        .run(id,link.id,chat,body.nonce,body.prompt.trim(),now(),projectTask);
      return {...view(owner,{home:body.home,link:link.id,chat,id}),active:chat};
    }
    if (op === 'cancel') {
      if (!uuid(body.id) || !db.prepare("UPDATE bridge_jobs SET state='cancelled' WHERE link=? AND id=? AND state IN ('queued','running')")
        .run(link.id,body.id).changes) invalid('NOT_FOUND',404);
    } else if (op === 'forget') {
      if (!uuid(body.chat) || !db.prepare('DELETE FROM bridge_jobs WHERE link=? AND chat=?').run(link.id,body.chat).changes)
        invalid('NOT_FOUND',404);
    } else invalid();
    return view(owner,body);
  }
  function restore(op,body){
    // The owner is never inferred from a public key. Require an exact match
    // with the original, phone-approved scope before issuing a challenge.
    if(typeof body.owner!=='string'||typeof body.device!=='string')invalid('REVOKED',401);
    const link=get(body.owner);
    if(!link||link.verification||!link.device||link.device!==body.device||link.identity!==body.identity||
        link.project!==(body.project??null)||link.parents!==JSON.stringify(body.parents??[])||
        JSON.stringify(planner.grants(link).map(g=>g.threadId))!==JSON.stringify(body.threadIds??[]))invalid('REVOKED',401);
    if(op==='challenge'){
      const nonce=link.challenge&&link.challengeUntil>now()?link.challenge:secret();
      if(nonce!==link.challenge)db.prepare('UPDATE bridge_links SET challenge=?,challengeUntil=? WHERE id=?').run(nonce,now()+minute,link.id);
      return {nonce};
    }
    if(!link.challenge||link.challengeUntil<=now()||typeof body.proof!=='string'||!/^[\w-]{86}$/.test(body.proof)||
        !verify(null,Buffer.from('ghostly/bridge/resume/v1/'+link.challenge),deviceKey(link.device),Buffer.from(body.proof,'base64url')))
      invalid('INVALID_PROOF',403);
    // A renewed session replaces the old bearer. Never requeue work or
    // replace the link, history, project grants or native turn receipts.
    if(online(link))invalid('DEVICE_BUSY',409);
    const key=secret();
    db.prepare('UPDATE bridge_links SET credential=?,sessionUntil=?,seen=?,challenge=NULL,challengeUntil=NULL WHERE id=?')
      .run(hash(key),Math.min(now()+sessionMs,link.expires),now(),link.id);
    return {owner:link.owner,key};
  }
  function mac(op, token, body) {
    if(op==='challenge'||op==='resume'){
      if(token)invalid();
      return restore(op,body);
    }
    if (op === 'redeem') {
      if (token || typeof body.code!=='string' || !/^[0-9a-f]{32}$/.test(body.code) ||
          typeof body.identity!=='string' || !/^[0-9a-f]{64}$/.test(body.identity) ||
          typeof body.name!=='string' || !/^[\p{L}\p{N} ._’-]{1,48}$/u.test(body.name)) invalid();
      if (body.project!==undefined && (typeof body.project!=='string' || !/^[a-f0-9]{64}$/.test(body.project))) invalid();
      if (body.project) {
        if (!Array.isArray(body.parents) || body.parents.length>128 ||
            body.parents.some(p=>typeof p!=='string'||!/^[a-f0-9]{64}$/.test(p))) invalid();
        const bound=db.prepare('SELECT project,parents FROM bridge_links WHERE project IS NOT NULL').all();
        if (bound.some(b=>b.project===body.project || body.parents.includes(b.project) ||
            JSON.parse(b.parents).includes(body.project))) invalid('PAIR_FAILED',409);
      }
      const link = db.prepare('SELECT * FROM bridge_links WHERE pairing=?').get(hash(body.code));
      if (!link || db.prepare('SELECT 1 FROM bridge_links WHERE identity=?').get(body.identity)) invalid('PAIR_FAILED',409);
      if(body.device!==undefined){
        deviceKey(body.device);
        if(body.owner!==link.owner||db.prepare('SELECT 1 FROM bridge_links WHERE device=?').get(body.device))invalid('PAIR_FAILED',409);
        db.prepare('UPDATE bridge_links SET device=? WHERE id=?').run(body.device,link.id);
      }
      const key = secret(), digits = String(randomInt(100000,1000000));
      db.prepare('UPDATE bridge_links SET pairing=NULL, credential=?, verification=?, name=?, identity=?, project=?, parents=? WHERE id=?')
        .run(hash(key),hash(digits),body.name,body.identity,body.project??null,JSON.stringify(body.project?body.parents:[]),link.id);
      planner.offer(link,body);
      return {key,digits,owner:link.owner,...(body.device?{trustRequested:true}:{})};
    }
    if (!/^Bearer [A-Za-z0-9_-]{43}$/.test(token)) invalid('REVOKED',401);
    const link = db.prepare('SELECT * FROM bridge_links WHERE credential=?').get(hash(token.slice(7)));
    if (!link || link.identity!==body.identity) invalid('REVOKED',401);
    if(link.device&&link.sessionUntil!=null&&link.sessionUntil<=now())invalid('SESSION_EXPIRED',401);
    if (op === 'disconnect') { clear(link.owner); return {}; }
    if (link.verification) return {pending:true};
    if (op==='pause'&&link.device){
      db.prepare('UPDATE bridge_links SET seen=NULL,credential=NULL,sessionUntil=NULL,challenge=NULL,challengeUntil=NULL WHERE id=?').run(link.id);
      return {};
    }
    if(op==='verified')return {trusted:Boolean(link.device)};
    db.prepare('UPDATE bridge_links SET seen=? WHERE id=?').run(now(),link.id);
    if (op.startsWith('plan')) return planner.mac(link,op,body);
    if (op === 'claim') {
      const job = db.prepare(`UPDATE bridge_jobs SET state='running',started=? WHERE link=? AND state='queued'
        RETURNING id,chat,prompt,projectTask,nonce AS requestId`).get(now(),link.id);
      if (!job) return {job:null};
      const history = db.prepare(`SELECT prompt,reply FROM bridge_jobs WHERE link=? AND chat=? AND projectTask=? AND state='done'
        ORDER BY rowid DESC LIMIT 5`).all(link.id,job.chat,job.projectTask).reverse();
      return {job:{...job,history}};
    }
    if (!uuid(body.id)) invalid();
    if (op === 'check') {
      return {active:Boolean(db.prepare("SELECT 1 FROM bridge_jobs WHERE link=? AND id=? AND state='running'").get(link.id,body.id))};
    }
    if (op !== 'finish') invalid();
    const failed = body.failed===true;
    if (!failed && (typeof body.reply!=='string' || !body.reply.trim() || body.reply.length>8000)) invalid();
    if (!db.prepare("UPDATE bridge_jobs SET state=?,reply=? WHERE link=? AND id=? AND state='running'")
      .run(failed?'failed':'done',failed?null:body.reply.trim(),link.id,body.id).changes) invalid('NOT_FOUND',404);
    return {};
  }
  function run(kind, who, op, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    // No asynchronous gap between credential validation and the scoped mutation.
    db.exec('BEGIN IMMEDIATE');
    try {
      expire();
      const result = kind==='phone' ? phone(who,op,body) : mac(op,who,body);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      // Expiration and a failed one-use confirmation are intentionally durable.
      db.exec(error.code==='PAIR_FAILED' ? 'COMMIT' : 'ROLLBACK');
      throw error;
    }
  }
  return {clear,run,expire,purge:owner=>{clear(owner);planner.clear(owner);}};
}

function createBridge(db, { now = Date.now, store } = {}) {
  const attempts = createAgentLimiter({now, clientLimit:15, ipLimit:60});
  const backend=store ? store.bind(createLocalState) : createLocalState(db,{now});
  async function handle(req,res,path,session,{readJson,sendJson,origins,getUserSnapshotStore}) {
    const h=req.headers;
    let release;
    try {
      const match = /^\/api\/bridge\/(phone|mac)\/([a-z]+)$/.exec(path);
      if (!match || req.method!=='POST') invalid('NOT_FOUND',404);
      if (!/^application\/json(?:\s*;|$)/i.test(h['content-type']||'')) invalid('JSON',415);
      const [,kind,op]=match;
      if (kind==='phone') {
        if (!session?.userId || session.userId==='guest') invalid('SIGN_IN',401);
        if (!/^(google|gmail)$/i.test(session.provider)) invalid('SIGN_IN',403);
        if (!h.origin || h.origin!==origins(req).hostOrigin || h['sec-fetch-site']==='cross-site' || h.authorization) invalid('ORIGIN',403);
        if (h['x-dayfly-workspace-owner']!==session.userId) invalid('CHANGED',409);
      } else if (h.cookie || h.origin || h['sec-fetch-site']) invalid('DEVICE_ONLY',403);
      if (['pair','confirm','redeem','resume','challenge','send','planstart'].includes(op)) release=attempts.acquire(req.socket.remoteAddress,session?.userId);
      const body=await readJson(req,40000);
      const checkedRun=async()=>{
        let snapshotRevision;
        if(kind==='phone' && op==='planstart'){
          // Check the synced card and exclude a simultaneous MCP claim.
          const snapshot=await getUserSnapshotStore().getSnapshot(session.userId,false);
          if(require('./project-mcp').locked(snapshot?.payload||{},body?.board,body?.card)) invalid('CHANGED',409);
          const source=require('./snapshot-values').readStore(snapshot?.payload||{},'planner-app-v1');
          const title=require('../agent-sources').plannerCardTitle(source,body?.board,body?.card);
          if(!title||title!==body.title) invalid('CHANGED',409);
          snapshotRevision=snapshot.revision;
        }
        return backend.run(kind,kind==='phone'?session.userId:h.authorization||'',op,body,snapshotRevision);
      };
      const data=kind==='phone' && op==='planstart'
        ? await require('./project-mcp').withCard(session.userId,body?.board,body?.card,checkedRun)
        : await checkedRun();
      return sendJson(res,{ok:true,...data});
    } catch (e) {
      return sendJson(res,{ok:false,code:e.statusCode ? e.code || 'INVALID':'UNAVAILABLE'},e.statusCode||503);
    } finally { release?.(); }
  }
  return {handle,...backend};
}
module.exports={createBridge,createLocalState};
