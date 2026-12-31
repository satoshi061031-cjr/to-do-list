// PostgreSQL owns the durable state. Each request reuses the existing synchronous
// state machine in a private, disposable database for just the authorized owner.
// No private snapshot, local DB cache, or timer can grant authority after a wipe.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const hash = s => createHash('sha256').update(s).digest('hex');
const fail = (code='UNAVAILABLE', statusCode=503) => {
  throw Object.assign(Error('Bridge storage unavailable'), {code, statusCode});
};
const tables = ['bridge_links','planner_grants','bridge_jobs','bridge_spent','planner_defaults','planner_runs'];
const empty = () => Object.fromEntries(tables.map(table=>[table,[]]));

function scope(kind, who, op, body) {
  if (kind==='phone' && typeof who==='string' && who && who!=='guest') return ['owner',who];
  if (kind!=='mac' || !body || typeof body!=='object') fail('INVALID',400);
  if (op==='redeem' && !who && typeof body.code==='string' && /^[a-f0-9]{32}$/.test(body.code))
    return ['pairing',hash(body.code)];
  if ((op==='resume'||op==='challenge') && !who && typeof body.owner==='string' && body.owner && body.owner!=='guest')
    return ['owner',body.owner];
  if (/^Bearer [A-Za-z0-9_-]{43}$/.test(who)) return ['credential',hash(who.slice(7))];
  fail('REVOKED',401);
}

function load(db, owner, rows) {
  if (!rows || Object.keys(rows).length!==tables.length) fail();
  const link=rows.bridge_links?.[0]?.id;
  for (const table of tables) {
    if (!Array.isArray(rows[table])) fail();
    if (!rows[table].length) continue;
    const columns=db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name);
    const stmt=db.prepare('INSERT INTO '+table+' VALUES ('+columns.map(()=>'?').join(',')+')');
    for (const row of rows[table]) {
      if (columns.includes('owner') ? row.owner!==owner : !link || row.link!==link) fail();
      if (table==='planner_runs' && row.transport!=null && row.transport!==link) fail();
      if (!columns.every(k=>Object.hasOwn(row,k)) || columns.length!==Object.keys(row).length) fail();
      stmt.run(...columns.map(k=>row[k]));
    }
  }
}

function dump(db) {
  return Object.fromEntries(tables.map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()]));
}

function nextCleanup(data) {
  const dates=data.bridge_links.map(l=>l.expires);
  for (const j of data.bridge_jobs)
    dates.push(j.state==='queued'?j.created+60000:j.state==='running'?j.started+180000:j.created+28800000);
  for (const r of data.planner_runs) {
    if (r.state==='queued') dates.push(r.created+60000);
    if (r.state==='running'||r.state==='cancelling') dates.push(r.seen+30000);
  }
  return dates.length ? Math.min(...dates) : null;
}

function evaluate(createLocalState, owner, rows, time, method, args) {
  const db=new DatabaseSync(':memory:');
  try {
    const state=createLocalState(db,{now:()=>time});
    load(db,owner,rows);
    const before=db.prepare('SELECT total_changes() AS n').get().n;
    let result, rejection;
    try {
      result=state[method](...args);
    } catch(error) {
      // Wrong verification must consume the pairing even though the HTTP call fails.
      if (error.code!=='PAIR_FAILED') throw error;
      rejection=error;
    }
    const changed=db.prepare('SELECT total_changes() AS n').get().n!==before;
    return {result,rejection,rows:changed?dump(db):null};
  } finally { db.close(); }
}

function createStore(client) {
  async function rpc(name, args) {
    try {
      const {data,error}=await client.rpc(name,args).abortSignal(AbortSignal.timeout(5000));
      if (!error && data!==null && data!==undefined) return data;
    } catch { /* Do not propagate credentials, request bodies, or database errors. */ }
    fail();
  }
  async function save(owner,revision,rows,snapshotRevision,legacy=false,observed=null) {
    return rpc('bridge_commit_v1',{p_owner:owner,p_revision:revision,p_rows:rows,
      p_cleanup:nextCleanup(rows),p_snapshot:snapshotRevision??null,p_import:legacy,p_observed:observed});
  }
  function bind(createLocalState) {
    async function transact(method, args, locator, snapshotRevision) {
      for (let attempt=0;attempt<5;attempt++) {
        const [kind,key]=locator;
        const row=await rpc('bridge_read_v1',{p_kind:kind,p_key:key});
        if (row.owner===null) {
          if (kind==='pairing') fail('PAIR_FAILED',409);
          if (kind==='credential') fail('REVOKED',401);
          fail();
        }
        const {owner,revision,time,rows}=row;
        if (!owner || typeof owner!=='string' || (kind==='owner' && owner!==key) || !Number.isSafeInteger(time) ||
            !Number.isSafeInteger(revision) || revision<0 || (revision===0 && rows!==null) || (rows===null && revision>0 && row.cleared!==true)) fail();
        const action=evaluate(createLocalState,owner,rows??empty(),time,method,args);
        if (action.rows || method==='clear' || method==='purge') {
          const status=await save(owner,revision,action.rows??rows??empty(),snapshotRevision,false,time);
          // Only retry an explicit, atomic compare-and-swap miss. A lost
          // response to a committed claim is ambiguous and must never replay.
          if (status==='conflict') continue;
          if (status==='scope') fail('PAIR_FAILED',409);
          if (status==='thread') fail('THREAD_BOUND',409);
          if (status==='snapshot') fail('CHANGED',409);
          if (status!=='ok') fail();
        }
        if (action.rejection) throw action.rejection;
        return action.result;
      }
      fail('BUSY',409);
    }
    return {
      async run(kind,who,op,body,snapshotRevision) {
        const locator=scope(kind,who,op,body);
        if (locator[0]==='credential' && (op==='claim'||op==='planclaim') &&
            typeof body.identity==='string' && /^[a-f0-9]{64}$/.test(body.identity)) {
          const status=await rpc('bridge_idle_v1',{p_credential:locator[1],p_identity:body.identity});
          if (status==='idle') return {job:null};
          if (status!=='load') fail();
        }
        return transact('run',[kind,who,op,body],locator,snapshotRevision);
      },
      clear:owner=>transact('clear',[owner],['owner',owner]),
      purge:owner=>transact('purge',[owner],['owner',owner]),
      async expire() {
        const owners=await rpc('bridge_due_v1',{});
        if (!Array.isArray(owners)) fail();
        let incomplete=false;
        for (const owner of owners) {
          try { await transact('expire',[],['owner',owner]); }
          catch { incomplete=true; }
        }
        if (incomplete) fail();
      }
    };
  }
  async function clock() {
    const row=await rpc('bridge_read_v1',{p_kind:'clock',p_key:''});
    if (!Number.isSafeInteger(row?.time) || row.time<=0) fail();
    return row.time;
  }
  return {bind,save,clock};
}

function configuredStore(env=process.env) {
  const url=env.SUPABASE_URL?.trim(), key=env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url && !key) return null;
  if (!url || !key) fail();
  return createStore(createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:(url,init)=>fetch(url,{...init,redirect:'error'})}}));
}
module.exports={configuredStore,createStore,tables,empty,load,dump,nextCleanup};
