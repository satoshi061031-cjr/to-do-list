// Offline cutover only. Never call this from server startup or a request handler.
const {DatabaseSync}=require('node:sqlite');
const {tables,empty,load,dump,configuredStore}=require('../server/bridge-store');
const {createLocalState}=require('../server/ghostly-bridge');

function prepareOwner(source,owner,now,spent) {
  const rows=empty();
  const target=new DatabaseSync(':memory:');
  try {
    const state=createLocalState(target,{now:()=>now});
    // Read only the six Bridge tables. Do not copy sessions, mail or snapshots.
    const links=source.prepare('SELECT * FROM bridge_links WHERE owner=?').all(owner);
    const link=links[0];
    if(link && link.device && !link.pairing && !link.verification && link.expires>now) {
      // Keep the approved scope and original deadline. Force a fresh signature.
      rows.bridge_links=[{...link,seen:null,credential:null,sessionUntil:null,challenge:null,challengeUntil:null}];
      for(const table of ['planner_grants','bridge_jobs',...(spent?['bridge_spent']:[])]) {
        rows[table]=source.prepare('SELECT * FROM '+table+' WHERE link=? ORDER BY rowid').all(link.id);
      }
      for(const job of rows.bridge_jobs) {
        if(['queued','running'].includes(job.state)) job.state='expired';
      }
    }
    for(const table of ['planner_defaults','planner_runs']) {
      rows[table]=source.prepare('SELECT * FROM '+table+' WHERE owner=? ORDER BY rowid').all(owner);
    }
    for(const run of rows.planner_runs) {
      if(['queued','running','cancelling'].includes(run.state)) {
        run.state=run.state==='queued'?'expired':'unknown';
        run.finished=now;
      }
      run.payload=null;
      run.transport=null;
    }
    load(target,owner,rows);
    state.expire();
    return dump(target);
  } finally {target.close();}
}

async function migrate(file,store=null,now) {
  const db=new DatabaseSync(file,{readOnly:true});
  const totals={owners:0,trusted:0,grants:0,runs:0,jobs:0,inserted:0,protected:0};
  try {
    db.exec('BEGIN');
    const spent=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bridge_spent'").get();
    // Require the source schema with trusted devices, even on a dry run.
    db.prepare('SELECT device,sessionUntil,challengeUntil FROM bridge_links LIMIT 0').all();
    const owners=db.prepare('SELECT owner FROM bridge_links UNION SELECT owner FROM planner_defaults UNION SELECT owner FROM planner_runs').all();
    for(const {owner} of owners) {
      if(!owner||owner==='guest')throw Error('Invalid Bridge owner');
      // A large import may cross retention boundaries. Use database time
      // per owner and recompute on a rejected deadline, never on a lost reply.
      for (let attempt=0;attempt<4;attempt++) {
        const at=store ? await store.clock() : now??Date.now();
        const rows=prepareOwner(db,owner,at,spent);
        if (!tables.some(table=>rows[table].length)) break;
        if (store) {
          const status=await store.save(owner,0,rows,null,true);
          if (status==='conflict' && attempt<3) continue;
          if (status==='ok') totals.inserted++;
          else if (status==='protected') totals.protected++;
          else throw Error('Import rejected');
        }
        totals.owners++;
        totals.trusted+=rows.bridge_links.length;
        totals.grants+=rows.planner_grants.length;
        totals.runs+=rows.planner_runs.length;
        totals.jobs+=rows.bridge_jobs.length;
        break;
      }
    }
    return totals;
  } finally {db.close();}
}
async function main([file,mode,...extra]){
  if(!file || !['--dry-run','--apply-frozen-source'].includes(mode) || extra.length)
    throw Error('Expected a frozen SQLite path and explicit mode');
  const store=mode==='--dry-run'?null:configuredStore();
  if(mode!=='--dry-run'&&!store)throw Error('Supabase required');
  console.log(JSON.stringify(await migrate(file,store)));
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{
  console.error('Bridge migration stopped. Check source schema, credentials and existing grants. No existing cloud state was overwritten.');
  process.exitCode=1;
});
module.exports={migrate};
