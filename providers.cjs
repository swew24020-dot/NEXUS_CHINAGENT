const {setTimeout:wait}=require('node:timers/promises');
let ProxyAgent;
try{ProxyAgent=require('undici').ProxyAgent;}catch{ProxyAgent=undefined;}
const agents=new Map();

function proxyDispatcher(profile){
  if(!profile.proxy)return undefined;
  if(!ProxyAgent)throw new Error('Прокси требует пакет undici');
  let agent=agents.get(profile.proxy);
  if(!agent){agent=new ProxyAgent(profile.proxy);agents.set(profile.proxy,agent);}
  return agent;
}

function endpoint(profile, kind) {
  const url = new URL(profile[kind + 'Endpoint'] || profile.url.replace(/\/+$/, '') +
    (kind === 'models' ? '/models' : profile.protocol === 'anthropic' ? '/messages' : profile.protocol === 'responses' ? '/responses' : '/chat/completions'));
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password) {
    throw new Error('Требуется HTTPS или локальный HTTP');
  }
  return url;
}

async function request(profile, key, kind, body, signal) {
  const headers = { 'Content-Type': 'application/json' };
  if (profile.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (key) headers['x-api-key'] = key;
  } else if (key) headers.Authorization = 'Bearer ' + key;
  const deadline=AbortSignal.timeout(profile.timeout || 60000);
  const requestSignal=signal ? AbortSignal.any([deadline,signal]) : deadline;
  const url=endpoint(profile,kind);
  const options={headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,redirect:'error',signal:requestSignal};
  const dispatcher=proxyDispatcher(profile);if(dispatcher)options.dispatcher=dispatcher;
  for(let attempt=0;;attempt++){
    requestSignal.throwIfAborted();
    const response=await fetch(url,options);
    if(response.ok)return response;
    const header=response.headers.get('Retry-After');
    const delay=header===null ? 500*2**attempt
      : /^\d+$/.test(header) ? Number(header)*1000 : Math.max(0,Date.parse(header)-Date.now());
    if(attempt===2 || ![429,503,529].includes(response.status) || !Number.isFinite(delay) || delay>10000){
      let detail='';
      try {
        const data=await response.clone().json();
        const error=data?.error && typeof data.error==='object' ? data.error : data;
        detail=[error?.message,error?.code,error?.type].filter(value=>typeof value==='string'&&value.trim()).join(' · ').slice(0,500);
        if(key && detail.includes(key)) detail=detail.split(key).join('[REDACTED]');
      } catch { /* Some gateways return an empty or non-JSON error body. */ }
      await response.body?.cancel();
      throw new Error('Ошибка API HTTP '+response.status+(detail ? ': '+detail : ''));
    }
    await response.body?.cancel();
    await wait(delay,undefined,{signal:requestSignal});
  }
}

async function models(profile, key) {
  const response = await request(profile, key, 'models');
  return (await response.json()).data.map(model => model.id);
}

function tokenUsage(usage,protocol){
  const input=usage?.[protocol==='compatible'?'prompt_tokens':'input_tokens'];
  const output=usage?.[protocol==='compatible'?'completion_tokens':'output_tokens'];
  if([input,output].every(value=>Number.isSafeInteger(value)&&value>=0))return {input,output};
}
function providerContent(content,anthropic){
  if(!Array.isArray(content) || anthropic)return content;
  return content.map(block=>block?.type==='image' && block.source?.type==='base64' ?
    {type:'image_url',image_url:{url:`data:${block.source.media_type};base64,${block.source.data}`}} : block);
}
function responseContent(content){
  if(typeof content==='string')return content;
  if(!Array.isArray(content))return String(content??'');
  return content.map(block=>{
    if(block?.type==='text')return {type:'input_text',text:block.text};
    if(block?.type==='image' && block.source?.type==='base64')return {type:'input_image',image_url:`data:${block.source.media_type};base64,${block.source.data}`};
    return block;
  });
}
function responseInput(messages){
  const system=messages.find(message=>message.role==='system')?.content;
  const input=[];
  for(const message of messages){
    if(message.role==='system')continue;
    if(message.role==='tool'){
      input.push({type:'function_call_output',call_id:message.tool_call_id,output:message.content});
      continue;
    }
    if(message.tool_calls){
      if(message.content)input.push({role:'assistant',content:responseContent(message.content)});
      for(const call of message.tool_calls){
        input.push({type:'function_call',call_id:call.id,name:call.function.name,arguments:call.function.arguments});
      }
      continue;
    }
    input.push({role:message.role,content:responseContent(message.content)});
  }
  return {input,instructions:system ? responseContent(system) : undefined};
}
function parseResponses(data){
  const hasOutputText=typeof data.output_text==='string';
  let content=hasOutputText ? data.output_text : '';
  const tool_calls=[];
  for(const item of Array.isArray(data.output) ? data.output : []){
    if(item?.type==='function_call'){
      tool_calls.push({id:item.call_id||item.id,type:'function',function:{name:item.name,arguments:typeof item.arguments==='string'?item.arguments:JSON.stringify(item.arguments??{})}});
      continue;
    }
    if(!hasOutputText && item?.type==='message')for(const part of Array.isArray(item.content)?item.content:[]){
      if(part?.type==='output_text' && typeof part.text==='string')content+=part.text;
    }
  }
  return {role:'assistant',content,tool_calls};
}

async function complete(profile, key, messages, tools, signal, delta, reportUsage=()=>{}) {
  const anthropic = profile.protocol === 'anthropic';
  const responses = profile.protocol === 'responses';
  const definitions = tools.map(({name, description, parameters}) => anthropic
    ? {name, description, input_schema:parameters}
    : responses ? {type:'function',name,description,parameters} : {type:'function',function:{name, description, parameters}});
  const responseHistory=responses ? responseInput(messages) : undefined;
  const body = responses ? {model:profile.model,max_output_tokens:profile.tokens || 4096,input:responseHistory.input,
    ...(responseHistory.instructions ? {instructions:responseHistory.instructions} : {}),...(tools.length ? {tools:definitions} : {})} :
    {model:profile.model, max_tokens:profile.tokens || 4096, stream:!anthropic && tools.length === 0,
    messages: anthropic ? messages.filter(m=>m.role !== 'system').map(m=>{
      if (m.role === 'tool') return {role:'user',content:[{type:'tool_result',tool_use_id:m.tool_call_id,content:m.content}]};
      if (!m.tool_calls) return m;
      return {role:'assistant', content:[...(m.content ? [{type:'text',text:m.content}] : []),
        ...m.tool_calls.map(c=>({type:'tool_use',id:c.id,name:c.function.name,input:JSON.parse(c.function.arguments)}))]};
    }) : messages.map(m=>({...m,content:providerContent(m.content,false)})),
    ...(anthropic ? {system:messages.find(m=>m.role==='system')?.content} : {}),
    ...(tools.length ? {tools:definitions} : {})};
  const response = await request(profile, key, 'chat', body, signal);
  if(responses){
    const data=await response.json();
    const usage=tokenUsage(data.usage,'responses');
    if(usage)reportUsage(usage);
    const reply=parseResponses(data);
    if(reply.content)delta(reply.content);
    return reply;
  }
  if (body.stream && response.headers.get('content-type')?.includes('text/event-stream')) {
    let pending='', content='', usage;
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      pending += decoder.decode(chunk,{stream:true});
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload=line.slice(5).trim();
        if (payload === '[DONE]' || !payload) continue;
        const value=JSON.parse(payload);
        if (value.error) throw new Error('Ошибка потокового ответа API');
        usage=tokenUsage(value.usage,'compatible') ?? usage;
        const text=value.choices?.[0]?.delta?.content;
        if (typeof text === 'string') { content+=text; delta(text); }
      }
    }
    if(usage)reportUsage(usage);
    return {role:'assistant',content};
  }
  const data = await response.json();
  const usage=tokenUsage(data.usage,anthropic?'anthropic':'compatible');
  if(usage)reportUsage(usage);
  if (!anthropic) return data.choices[0].message;
  return {role:'assistant',content:data.content.filter(x=>x.type==='text').map(x=>x.text).join('\n'),
    tool_calls:data.content.filter(x=>x.type==='tool_use').map(x=>({id:x.id,type:'function',
      function:{name:x.name,arguments:JSON.stringify(x.input)}}))};
}

module.exports = {endpoint, models, complete,providerContent};
