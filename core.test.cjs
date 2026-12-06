const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {tmpdir}=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {endpoint,models,complete,providerContent}=require('./providers.cjs');
const workspace=require('./workspace.cjs');

test('workspace create, read, compare and replace',async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),'nexus-'));
  try{
    await workspace.write(root,'src/main.py','first');
    assert.equal(await workspace.read(root,'src/main.py'),'first');
    await assert.rejects(workspace.write(root,'src/main.py','duplicate'),{code:'EEXIST'});
    await assert.rejects(workspace.write(root,'src/main.py','second','stale'));
    await workspace.write(root,'src/main.py','second','first');
    assert.equal(await workspace.read(root,'src/main.py'),'second');
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});
test('workspace rejects external, hidden and device paths',async()=>{
  await assert.rejects(workspace.resolve('','main.py'));
  const root=await fs.mkdtemp(path.join(tmpdir(),'nexus-'));
  try {
    for(const file of ['../secret','src\\..\\secret','.git/config','a:ads','NUL','src/file.','/external']){
      await assert.rejects(workspace.resolve(root,file,true));
    }
    await fs.symlink(tmpdir(),path.join(root,'outside'),'junction');
    await assert.rejects(workspace.resolve(root,'outside/secret',true));
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});
test('API enforces secure endpoint URLs',()=>{
  assert.equal(endpoint({url:'http://localhost:11434/v1'},'chat').pathname,'/v1/chat/completions');
  assert.equal(endpoint({protocol:'anthropic',url:'https://api.example/v1'},'chat').pathname,'/v1/messages');
  assert.equal(endpoint({protocol:'responses',url:'https://api.example/v1'},'chat').pathname,'/v1/responses');
  assert.throws(()=>endpoint({url:'http://api.example/v1'},'models'));
});
test('compatible provider handles discovery and streaming',async t=>{
  const profile={url:'https://test.example/v1',model:'test',tokens:400};
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer token');
    if(url.pathname.endsWith('/models'))return Response.json({data:[{id:'test'}]});
    assert.equal(JSON.parse(options.body).model,'test');
    return new Response('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  });
  assert.deepEqual(await models(profile,'token'),['test']);
  const chunks=[];
  const reply=await complete(profile,'token',[{role:'user',content:'Hi'}],[],undefined,text=>chunks.push(text));
  assert.equal(reply.content,'Hello');
  assert.deepEqual(chunks,['Hello']);
});
test('Responses provider handles models, tool calls and safe API errors',async t=>{
  const requests=[];
  let responseCalls=0;
  const server=http.createServer(async(req,res)=>{
    let raw='';
    for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):undefined;
    requests.push({path:req.url,headers:req.headers,body});
    const send=(status,data)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data));};
    if(req.url==='/v1/models')return send(200,{data:[{id:'gpt-6-astra'}]});
    if(req.url==='/v1/responses'){
      responseCalls++;
      if(responseCalls===1)return send(200,{output:[{type:'function_call',call_id:'call_1',name:'write_file',arguments:'{"path":"hello.txt","content":"hello"}'}],usage:{input_tokens:4,output_tokens:3}});
      return send(200,{output:[{type:'message',content:[{type:'output_text',text:'Done'}]}],usage:{input_tokens:8,output_tokens:2}});
    }
    if(req.url==='/forbidden')return send(403,{error:{message:'denied token',code:'client_not_allowed',type:'permission_error',secret:'do-not-leak'}});
    send(404,{error:{message:'missing'}});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const profile={url:`http://127.0.0.1:${server.address().port}/v1`,protocol:'responses',model:'gpt-6-astra',tokens:128,timeout:1000};
  assert.deepEqual(await models(profile,'token'),['gpt-6-astra']);
  const tools=[{name:'write_file',description:'write',parameters:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}}];
  const first=await complete(profile,'token',[{role:'user',content:'Create hello.txt'}],tools,undefined,()=>{});
  assert.equal(first.tool_calls[0].function.name,'write_file');
  const second=await complete(profile,'token',[{role:'user',content:'Create hello.txt'},{role:'assistant',content:'',tool_calls:first.tool_calls},{role:'tool',tool_call_id:'call_1',content:'{"ok":true}'}],tools,undefined,()=>{});
  assert.equal(second.content,'Done');
  const responseRequests=requests.filter(item=>item.path==='/v1/responses');
  assert.equal(responseRequests[0].headers.authorization,'Bearer token');
  assert.equal(responseRequests[0].body.tools[0].name,'write_file');
  assert.ok(responseRequests[1].body.input.some(item=>item.type==='function_call_output'));
  await assert.rejects(complete({...profile,chatEndpoint:`http://127.0.0.1:${server.address().port}/forbidden`},'token',[{role:'user',content:'Hi'}],[],undefined,()=>{}),error=>{
    assert.match(error.message,/HTTP 403/);assert.match(error.message,/denied/);assert.match(error.message,/client_not_allowed/);assert.doesNotMatch(error.message,/token/);assert.doesNotMatch(error.message,/do-not-leak/);return true;
  });
});
test('undo only removes a created file if its content still matches',async t=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),'nexus-undo-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await workspace.write(root,'created.txt','agent content');
  await assert.rejects(workspace.removeCreated(root,'created.txt','a different version'));
  assert.equal(await workspace.read(root,'created.txt'),'agent content');
  await workspace.removeCreated(root,'created.txt','agent content');
  await assert.rejects(workspace.read(root,'created.txt'),{code:'ENOENT'});
});

test('creating a project creates one new folder and preserves existing paths',async t=>{
  const parent=await fs.mkdtemp(path.join(tmpdir(),'nexus-project-'));
  t.after(()=>fs.rm(parent,{recursive:true,force:true}));
  for(const name of ['..','nested/name','nested\\name','C:drive','AUX.txt','LPT².txt','folder.',' folder']){
    await assert.rejects(workspace.createProject(parent,name));
  }
  const folder=await workspace.createProject(parent,'New project');
  assert.equal(path.basename(folder),'New project');
  const existing=path.join(folder,'existing.txt');
  await fs.writeFile(existing,'keep');
  await assert.rejects(workspace.createProject(parent,'New project'),{code:'EEXIST'});
  assert.equal(await fs.readFile(existing,'utf8'),'keep');
});

test('provider retries a transient rate limit and respects cancellation',async t=>{
  const profile={url:'https://test.example/v1',model:'test',timeout:1000};
  const controller=new AbortController();
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;
    if(calls===1)return new Response(null,{status:429,headers:{'Retry-After':'0'}});
    if(calls===2)return Response.json({choices:[{message:{content:'OK'}}]});
    controller.abort();
    return new Response(null,{status:503,headers:{'Retry-After':'1'}});
  });
  const prompt=[{role:'user',content:'Say OK'}];
  assert.equal((await complete(profile,'',prompt,[],undefined,()=>{})).content,'OK');
  await assert.rejects(complete(profile,'',prompt,[],controller.signal,()=>{}),{name:'AbortError'});
  assert.equal(calls,3);
});

test('provider reports token counts from JSON and streaming responses',async t=>{
  const reports=[];
  const report=usage=>reports.push(usage);
  let response;
  t.mock.method(globalThis,'fetch',async()=>response);
  const profile={url:'https://test.example/v1',model:'test',timeout:1000};
  response=Response.json({content:[{type:'text',text:'ok'}],usage:{input_tokens:12,output_tokens:4}});
  await complete({...profile,protocol:'anthropic'},'',[],[],undefined,()=>{},report);
  response=new Response('data: {"choices":[],"usage":{"prompt_tokens":35,"completion_tokens":8}}\n\n',
    {headers:{'content-type':'text/event-stream'}});
  await complete(profile,'',[],[],undefined,()=>{},report);
  assert.deepEqual(reports,[{input:12,output:4},{input:35,output:8}]);
});
test('provider converts generic image blocks for compatible APIs',()=>{
  const blocks=[{type:'text',text:'Look'},{type:'image',source:{type:'base64',media_type:'image/png',data:'AA=='}}];
  assert.deepEqual(providerContent(blocks,false),[{type:'text',text:'Look'},{type:'image_url',image_url:{url:'data:image/png;base64,AA=='}}]);
  assert.deepEqual(providerContent(blocks,true),blocks);
});
