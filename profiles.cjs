const {randomUUID}=require('node:crypto');
const {endpoint}=require('./providers.cjs');
const MAX_BYTES=512_000;

function prices(input){
  const result={};
  for(const field of ['inputPrice','outputPrice','spendLimit']){
    const raw=input[field];
    if(raw===undefined || raw==='')continue;
    const value=typeof raw==='string' && raw.trim() ? Number(raw) : raw;
    if(!Number.isFinite(value) || value<0 || value>1000000)throw new Error('Invalid USD price per million tokens');
    result[field]=value;
  }
  if(result.spendLimit!==undefined && (result.inputPrice===undefined || result.outputPrice===undefined)){
    throw new Error('Set both token prices to use a spending limit');
  }
  return result;
}

function checkBudget(profile,recorded){
  if(profile.spendLimit!==undefined && recorded>=profile.spendLimit){
    throw new Error('Estimated spending limit reached');
  }
}

function estimate(profile,usage){
  if(profile.inputPrice===undefined || profile.outputPrice===undefined)return null;
  return (usage.input*profile.inputPrice+usage.output*profile.outputPrice)/1000000;
}
function proxyUrl(raw){
  if(raw===undefined || raw==='')return undefined;
  if(typeof raw!=='string' || raw.length>2048)throw new Error('Invalid proxy URL');
  const parsed=new URL(raw);
  if(!['http:','https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash)
    throw new Error('Proxy URL must use HTTP(S) without credentials or query parameters');
  return parsed.toString();
}

function publicProfile(input) {
  if(!input || typeof input!=='object')throw new Error('Invalid provider profile');
  const {name,url,protocol,model,tools,tokens,timeout,chatEndpoint,modelsEndpoint,proxy,browser,desktop,mcp}=input;
  for(const value of [name,url,model]){
    if(typeof value!=='string' || !value.trim() || value.length>2048)throw new Error('Invalid provider profile');
  }
  if(!['compatible','anthropic','responses'].includes(protocol) || typeof tools!=='boolean' ||
     !Number.isSafeInteger(tokens) || tokens<1 || !Number.isSafeInteger(timeout) || timeout<1 || timeout>2147483647) {
    throw new Error('Invalid provider profile options');
  }
  for(const value of [browser,desktop,mcp])if(value!==undefined && typeof value!=='boolean')throw new Error('Invalid capability permission');
  for(const value of [url,chatEndpoint,modelsEndpoint]){
    if(value===undefined || value==='')continue;
    if(typeof value!=='string' || value.length>2048)throw new Error('Invalid provider URL');
    const parsed=new URL(value);
    if(parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error('Remove credentials, query parameters and fragments from provider URLs before transferring profiles');
    }
  }
  const profile={name,url,protocol,model,tools,tokens,timeout,...prices(input)};
  const safeProxy=proxyUrl(proxy);if(safeProxy)profile.proxy=safeProxy;
  if(browser===true)profile.browser=true;
  if(desktop===true)profile.desktop=true;
  if(mcp===true)profile.mcp=true;
  if(chatEndpoint)profile.chatEndpoint=chatEndpoint;
  if(modelsEndpoint)profile.modelsEndpoint=modelsEndpoint;
  endpoint(profile,'chat');
  endpoint(profile,'models');
  return profile;
}

function serialize(profiles){
  const data=JSON.stringify({version:1,profiles:profiles.map(publicProfile)},null,2);
  if(Buffer.byteLength(data)>MAX_BYTES)throw new Error('Provider export exceeds 512 KB');
  return data;
}

function parse(data){
  if(typeof data!=='string' || Buffer.byteLength(data)>MAX_BYTES)throw new Error('Provider import exceeds 512 KB');
  const parsed=JSON.parse(data.replace(/^\uFEFF/,''));
  if(parsed?.version!==1 || !Array.isArray(parsed.profiles))throw new Error('Unsupported provider export format');
  return parsed.profiles.map(publicProfile);
}

function merge(existing,incoming){
  const known=new Set();
  for(const profile of existing){
    try {known.add(JSON.stringify(publicProfile(profile)));} catch { /* Keep legacy profiles outside transfer validation. */ }
  }
  const added=[];
  for(const candidate of incoming){
    const profile=publicProfile(candidate);
    const signature=JSON.stringify(profile);
    if(known.has(signature))continue;
    known.add(signature);
    added.push({...profile,id:randomUUID()});
  }
  return {profiles:[...existing,...added],count:added.length};
}

module.exports={serialize,parse,merge,prices,proxyUrl,estimate,checkBudget,MAX_BYTES};
