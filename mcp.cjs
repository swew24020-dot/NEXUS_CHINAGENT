const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');

const MAX_MESSAGE=2_000_000;
const REQUEST_TIMEOUT=30_000;
const LOCAL_HOSTS=new Set(['localhost','127.0.0.1','[::1]']);

function abortError(){const error=new Error('Операция MCP отменена');error.name='AbortError';return error;}
function endpoint(raw){
  if(typeof raw!=='string' || raw.length>2048)throw new Error('Invalid MCP endpoint');
  const url=new URL(raw);
  if(!['http:','https:'].includes(url.protocol) || (url.protocol!=='https:' && !LOCAL_HOSTS.has(url.hostname)) || url.username || url.password)
    throw new Error('MCP endpoint must use HTTPS or local HTTP without credentials');
  return url;
}
function safeEnv(input){
  if(input===undefined)return {};
  if(!input || typeof input!=='object' || Array.isArray(input))throw new Error('Invalid MCP environment');
  const result={};
  for(const [key,value] of Object.entries(input)){
    if(!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key) || typeof value!=='string' || value.length>4096)throw new Error('Invalid MCP environment entry');
    result[key]=value;
  }
  return result;
}
function baseEnvironment(){
  const allowed=new Set(['PATH','Path','PATHEXT','SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH','APPDATA','LOCALAPPDATA','PROGRAMDATA','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)','COMSPEC','PSModulePath','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER']);
  return Object.fromEntries(Object.entries(process.env).filter(([key])=>allowed.has(key)));
}
function validateConfig(config){
  if(!config || typeof config!=='object')throw new Error('Invalid MCP server configuration');
  if(typeof config.id!=='string' || !/^[0-9a-f-]{36}$/.test(config.id))throw new Error('Invalid MCP server id');
  if(typeof config.name!=='string' || !config.name.trim() || config.name.length>160)throw new Error('Invalid MCP server name');
  if(!['stdio','http'].includes(config.transport))throw new Error('Invalid MCP transport');
  if(config.transport==='http'){
    endpoint(config.endpoint);
  }else{
    if(typeof config.command!=='string' || !config.command.trim() || config.command.length>1024)throw new Error('Invalid MCP command');
    if(config.args!==undefined && (!Array.isArray(config.args) || config.args.some(arg=>typeof arg!=='string'||arg.length>4096) || config.args.length>64))throw new Error('Invalid MCP arguments');
    if(config.cwd!==undefined && (typeof config.cwd!=='string' || config.cwd.length>2048))throw new Error('Invalid MCP working directory');
  }
  safeEnv(config.env);
  return {...config,args:config.args||[],env:config.env||{},enabled:config.enabled!==false};
}

class RpcPeer {
  constructor(send,close){this.send=send;this.closeTransport=close;this.pending=new Map();this.nextId=1;this.closed=false;}
  receive(message){
    if(!message || typeof message!=='object' || message.id===undefined)return;
    const pending=this.pending.get(message.id);
    if(!pending)return;
    this.pending.delete(message.id);clearTimeout(pending.timer);pending.signal?.removeEventListener('abort',pending.abort);
    if(message.error)pending.reject(new Error(String(message.error.message||'MCP request failed')));
    else pending.resolve(message.result);
  }
  request(method,params={},signal){
    if(this.closed)return Promise.reject(new Error('MCP connection is closed'));
    if(signal?.aborted)return Promise.reject(abortError());
    const id=this.nextId++;
    return new Promise((resolve,reject)=>{
      const abort=()=>{this.pending.delete(id);clearTimeout(timer);reject(abortError());};
      const timer=setTimeout(()=>{this.pending.delete(id);signal?.removeEventListener('abort',abort);reject(new Error('MCP request timeout'));},REQUEST_TIMEOUT);
      this.pending.set(id,{resolve,reject,timer,signal,abort});
      signal?.addEventListener('abort',abort,{once:true});
      try{this.send({jsonrpc:'2.0',id,method,params});}catch(error){this.pending.delete(id);clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(error);}
    });
  }
  notify(method,params={}){if(!this.closed)this.send({jsonrpc:'2.0',method,params});}
  close(){
    if(this.closed)return;
    this.closed=true;
    const error=new Error('MCP connection closed');
    for(const pending of this.pending.values()){clearTimeout(pending.timer);pending.signal?.removeEventListener('abort',pending.abort);pending.reject(error);}
    this.pending.clear();
    this.closeTransport?.();
  }
}

function parseLines(peer){
  let pending='';
  return chunk=>{
    pending+=chunk;
    if(pending.length>MAX_MESSAGE)throw new Error('MCP response exceeds size limit');
    const lines=pending.split(/\r?\n/);pending=lines.pop()||'';
    for(const line of lines){
      if(!line.trim())continue;
      peer.receive(JSON.parse(line));
    }
  };
}

class StdioClient {
  static async connect(config){
    const child=spawn(config.command,config.args,{cwd:config.cwd||undefined,env:{...baseEnvironment(),...safeEnv(config.env)},shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
    let stderr='';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-8000);});
    let peer;
    const onData=parseLines({receive:message=>peer?.receive(message)});
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{try{onData(chunk);}catch(error){peer?.close();child.kill();}});
    const close=()=>{if(!child.killed)child.kill();};
    peer=new RpcPeer(message=>{if(child.stdin.destroyed)throw new Error('MCP stdin is closed');child.stdin.write(JSON.stringify(message)+'\n');},close);
    child.once('error',error=>peer.close(error));
    child.once('exit',code=>{if(code!==0 && stderr)peer.close(new Error('MCP server exited: '+stderr));else peer.close();});
    return peer;
  }
}

class HttpPeer extends RpcPeer {
  constructor(url,headers){
    let session='';
    let receive;
    const send=message=>{
      const requestHeaders={...headers,...(session?{'mcp-session-id':session}:{})};
      if(message.id===undefined){
        void fetch(url,{method:'POST',headers:{...requestHeaders,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify(message)}).catch(()=>{});
        return;
      }
      const request=async()=>{
        const response=await fetch(url,{method:'POST',headers:{...requestHeaders,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify(message),redirect:'error'});
        if(!response.ok)throw new Error('MCP HTTP '+response.status);
        session=response.headers.get('mcp-session-id')||session;
        const contentType=response.headers.get('content-type')||'';
        if(contentType.includes('text/event-stream')){
          const text=await response.text();
          const line=text.split(/\r?\n/).find(item=>item.startsWith('data:'));
          if(!line)throw new Error('MCP response contains no data');
          receive(JSON.parse(line.slice(5).trim()));
        }else receive(await response.json());
      };
      void request().catch(error=>receive({jsonrpc:'2.0',id:message.id,error:{message:error.message}}));
    };
    super(send,()=>{});
    receive=message=>this.receive(message);
    this.url=url;this.headers=headers;
    this.session=()=>session;
  }
}

class McpClient {
  constructor(config){this.config=validateConfig(config);this.peer=null;this.tools=[];this.error='';}
  async connect(signal){
    this.peer=this.config.transport==='stdio' ? await StdioClient.connect(this.config) : new HttpPeer(endpoint(this.config.endpoint),this.config.headers||{});
    const result=await this.peer.request('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'NEXUS CODE',version:'0.1.0'}},signal);
    if(!result || typeof result!=='object')throw new Error('Invalid MCP initialize response');
    this.peer.notify('notifications/initialized');
    const listed=await this.peer.request('tools/list',{},signal);
    this.tools=Array.isArray(listed?.tools) ? listed.tools.slice(0,200).map(item=>({name:item.name,description:item.description||'',inputSchema:item.inputSchema||{type:'object',properties:{},additionalProperties:false},readOnly:item.annotations?.readOnlyHint===true})) : [];
    this.error='';
    return this.tools;
  }
  async call(name,args,signal){
    if(!this.tools.some(tool=>tool.name===name))throw new Error('MCP tool is not discovered');
    const result=await this.peer.request('tools/call',{name,arguments:args||{}},signal);
    return result;
  }
  close(){this.peer?.close();this.peer=null;}
}

class McpManager {
  constructor(){this.configs=new Map();this.clients=new Map();this.errors=new Map();}
  configure(config){const valid=validateConfig(config);this.configs.set(valid.id,valid);this.errors.delete(valid.id);return this.public(valid.id);}
  load(configs){for(const config of configs||[])try{this.configure(config);}catch{/* invalid saved configuration remains unavailable */}}
  public(id){
    const config=this.configs.get(id);if(!config)return undefined;
    const client=this.clients.get(id);
    return {id:config.id,name:config.name,transport:config.transport,endpoint:config.endpoint||'',command:config.command||'',enabled:config.enabled!==false,connected:!!client,tools:client?.tools.map(tool=>tool.name)||[],error:client?.error||this.errors.get(id)||''};
  }
  list(){return [...this.configs.keys()].map(id=>this.public(id));}
  async connect(id,signal){
    const config=this.configs.get(id);if(!config)throw new Error('MCP server not found');
    if(config.enabled===false)throw new Error('MCP server is disabled');
    this.clients.get(id)?.close();
    const client=new McpClient(config);this.clients.set(id,client);
    try{await client.connect(signal);this.errors.delete(id);return this.public(id);}catch(error){this.errors.set(id,error.message);client.close();this.clients.delete(id);throw error;}
  }
  disconnect(id){this.clients.get(id)?.close();this.clients.delete(id);return this.public(id)||null;}
  tools(){
    const result=[];
    for(const [id,client] of this.clients)for(const tool of client.tools)result.push({...tool,serverId:id,qualified:`${id}:${tool.name}`});
    return result;
  }
  async call(serverId,name,args,signal){const client=this.clients.get(serverId);if(!client)throw new Error('MCP server is not connected');return client.call(name,args,signal);}
  close(){for(const client of this.clients.values())client.close();this.clients.clear();}
}

module.exports={MAX_MESSAGE,REQUEST_TIMEOUT,endpoint,safeEnv,validateConfig,McpClient,McpManager};
