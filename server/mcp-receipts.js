// A receipt lives in the same CAS revision as its mutation, across processes
// and both snapshot stores. Nothing on the client can issue or erase one.
const {createHmac}=require('node:crypto');
const {readStore,writeStore}=require('./snapshot-values');
const KEY='ghostly-mcp-receipts-v1';
const LIMIT=2048, DAY=86400000, RETRY=60000;

function receipt({secret,key,requestId,explicit,name,args,now,ToolError}) {
  const scope=[key.userId,key.keyId,key.board??null];
  const digest=value=>createHmac('sha256',secret).update('ghostly/mcp-receipt/v1/')
    .update(JSON.stringify([scope,value])).digest('base64url');
  const id=digest(['id',requestId]);
  // JSON-RPC ids are routinely reused. Without an explicit id, give identical
  // submissions a short retry window. All writable schemas have flat fields
  // (including ordered arrays). A released card is a new claim opportunity.
  const fields=explicit?null:Object.keys(args).sort().map(k=>[k,args[k]]);
  return (payload,claimVersion)=>{
    const time=now();
    const saved=Object.hasOwn(payload,KEY)?readStore(payload,KEY):[];
    if(!Array.isArray(saved)||saved.length>LIMIT||!saved.every(row=>Array.isArray(row)&&
      row.length===3&&Number.isSafeInteger(row[0])&&typeof row[1]==='string'&&
      (row[2]===null||typeof row[2]==='string')))
      throw new ToolError('Cannot verify prior writes. No changes made.');
    const fingerprint=explicit?null:digest(['implicit',name,fields,claimVersion??null]);
    const recent=saved.filter(([at])=>time<at+DAY);
    if(recent.some(([at,rid,fp])=>rid===id||(fingerprint&&fp===fingerprint&&time<at+RETRY)))
      throw new ToolError('Duplicate write request. Check the original result before retrying.');
    if(recent.length>=LIMIT) throw new ToolError('Write history is full. Try again later.');
    // Even a legacy client can retry with the UUID returned in result._meta.
    return next=>writeStore(next,KEY,[...recent,[now(),id,fingerprint]]);
  };
}
module.exports={KEY,receipt};
