const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');

const MAX_MANIFEST=512_000;
const MAX_DOWNLOAD=600*1024*1024;
const LOCAL_HOSTS=new Set(['localhost','127.0.0.1','[::1]']);
function feedUrl(raw){
  if(typeof raw!=='string' || raw.length>2048)throw new Error('Invalid update feed URL');
  const url=new URL(raw);
  if(!['https:','http:'].includes(url.protocol) || (url.protocol!=='https:'&&!LOCAL_HOSTS.has(url.hostname)) || url.username||url.password)
    throw new Error('Update feed requires HTTPS or local HTTP without credentials');
  return url.toString();
}
function version(value){
  const match=typeof value==='string' && value.trim().replace(/^v/,'').match(/^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/);
  if(!match)throw new Error('Invalid update version');
  return [Number(match[1]),Number(match[2]),Number(match[3])];
}
function compare(a,b){const left=version(a),right=version(b);for(let i=0;i<3;i++)if(left[i]!==right[i])return left[i]-right[i];return 0;}
function manifest(value){
  if(!value || typeof value!=='object' || typeof value.version!=='string' || typeof value.url!=='string')throw new Error('Invalid update manifest');
  const url=feedUrl(value.url);if(typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(value.sha256))throw new Error('Update manifest requires SHA-256');
  if(value.notes!==undefined && (typeof value.notes!=='string'||value.notes.length>8000))throw new Error('Invalid update notes');
  return {version:value.version,url,sha256:value.sha256.toLowerCase(),notes:value.notes||''};
}
async function readResponse(response,max,signal){
  if(!response.ok)throw new Error('Update HTTP '+response.status);
  const length=Number(response.headers.get('content-length')||0);if(length>max)throw new Error('Update response is too large');
  const buffer=Buffer.from(await response.arrayBuffer());if(buffer.length>max)throw new Error('Update response is too large');return buffer;
}
async function check(feed,current,signal){
  const response=await fetch(feedUrl(feed),{redirect:'error',headers:{Accept:'application/json'},signal:signal||AbortSignal.timeout(15_000)});
  const data=JSON.parse((await readResponse(response,MAX_MANIFEST,signal)).toString('utf8'));
  const next=manifest(data);return {...next,available:compare(next.version,current)>0,current};
}
async function download(update,folder,signal){
  const next=manifest(update);const response=await fetch(next.url,{redirect:'error',signal:signal||AbortSignal.timeout(120_000)});
  const body=await readResponse(response,MAX_DOWNLOAD,signal);const hash=crypto.createHash('sha256').update(body).digest('hex');
  if(hash!==next.sha256)throw new Error('Update SHA-256 mismatch');
  await fs.mkdir(folder,{recursive:true});const file=path.join(folder,`NEXUS-CODE-${next.version}.exe`);await fs.writeFile(file,body,{flag:'wx'});return file;
}

module.exports={MAX_MANIFEST,MAX_DOWNLOAD,feedUrl,version,compare,manifest,check,download};
