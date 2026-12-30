// Device keys never go in project files, command arguments, browser storage or
// logs. Only a public key and a one-use proof ever leave the Mac.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const unsafe=()=>{throw Error('UNSAFE_REGISTRY');};
function createDevice({origin,identity,owner,project,planner,registryDir=path.join(os.homedir(),'.ghostly-bridge')},fresh){
  if(typeof owner!=='string'||!owner.trim()||owner==='guest'||!path.isAbsolute(registryDir)) unsafe();
  const root=project?.root;
  if(root&&(registryDir===root||registryDir.startsWith(root+'/')||root.startsWith(registryDir+'/'))) unsafe();
  if(fresh&&!fs.existsSync(registryDir))fs.mkdirSync(registryDir,{mode:0o700});
  const stat=fs.lstatSync(registryDir);
  if(!stat.isDirectory()||fs.realpathSync(registryDir)!==registryDir||stat.uid!==process.getuid()||(stat.mode&0o077))unsafe();
  const scope=[origin,identity,owner,project?.fingerprint,project?.parents,planner?.threadIds];
  const id=crypto.createHash('sha256').update(JSON.stringify(scope)).digest('hex');
  const file=path.join(registryDir,'device-'+id);
  const read=()=>{
    const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try{
      const st=fs.fstatSync(fd);
      if(!st.isFile()||st.nlink!==1||st.uid!==process.getuid()||(st.mode&0o077)||st.size>512)unsafe();
      return fs.readFileSync(fd);
    }finally{fs.closeSync(fd);}
  };
  const key=fresh?crypto.generateKeyPairSync('ed25519').privateKey:
    crypto.createPrivateKey({key:read(),format:'der',type:'pkcs8'});
  if(key.asymmetricKeyType!=='ed25519')unsafe();
  const publicKey=crypto.createPublicKey(key).export({format:'der',type:'spki'}).toString('base64url');
  return {
    publicKey,
    proof(nonce) {
      if(typeof nonce!=='string'||!/^[\w-]{43}$/.test(nonce))unsafe();
      return crypto.sign(null,Buffer.from('ghostly/bridge/resume/v1/'+nonce),key).toString('base64url');
    },
    save(){
      const tmp=file+'.'+crypto.randomUUID();
      fs.writeFileSync(tmp,key.export({format:'der',type:'pkcs8'}),{mode:0o600,flag:'wx',flush:true});
      fs.renameSync(tmp,file);
    },
    forget(){
      try {
        if(read().equals(key.export({format:'der',type:'pkcs8'})))fs.unlinkSync(file);
      }catch(error){if(error.code!=='ENOENT')throw error;}
    }
  };
}
module.exports={createDevice};
