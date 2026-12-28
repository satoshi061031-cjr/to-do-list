// Explicit Mac-only enrollment. Never takes a thread ID from the network.
const {openCodex}=require('./bridge-codex');
const {originFor}=require('./ghostly-bridge');
async function create(){
  const [url,owner,root]=process.argv.slice(2);
  if(process.argv.length!==5||!url||!owner||!root)throw Error('ARGUMENTS_REQUIRED');
  const codex=await openCodex(originFor(url));
  try{console.log(await codex.createThread({root,owner}));}
  finally{codex.close();}
}
if(require.main===module)create().catch(()=>{
  console.error('Unable to create a dedicated thread. Check Codex login and use: node scripts/bridge-new-thread.js ORIGIN OWNER ABSOLUTE_PROJECT');
  process.exitCode=1;
});
