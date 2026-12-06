const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {run}=require('./agent.cjs');

for(const mode of ['Ask','Agent']){
  test(mode+' enforces workspace write permissions',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexus-agent-'));
    t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const profile={url:'https://test.example/v1',model:'test',tools:true};
    const call={id:'call_1',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'hello.py',content:'print("hello")'})}};
    let requests=0;
    t.mock.method(globalThis,'fetch',async(_url,options)=>{
      const body=JSON.parse(options.body);
      assert.equal(body.tools.some(item=>item.function.name==='write_file'),mode==='Agent');
      if(requests++===0)return Response.json({choices:[{message:{role:'assistant',tool_calls:[call]}}]});
      const result=JSON.parse(body.messages.at(-1).content);
      assert.equal(result.ok===true,mode==='Agent');
      return Response.json({choices:[{message:{role:'assistant',content:'Done'}}]});
    });
    let approved=0;
    assert.equal(await run({root,profile,key:'',history:[{role:'user',content:'Create hello.py'}],mode,
      signal:new AbortController().signal,emit:()=>{},approve:()=>{approved++;return true;}}),'Done');
    assert.equal(approved,mode==='Agent'?1:0);
    const file=path.join(root,'hello.py');
    if(mode==='Agent')assert.equal(await fs.readFile(file,'utf8'),'print("hello")');
    else await assert.rejects(fs.stat(file),{code:'ENOENT'});
  });
}
test('Agent completes a multi-file task through the provider tool loop',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexus-agent-multi-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const profile={url:'https://test.example/v1',model:'test',tools:true};
  const calls=[
    {id:'call_a',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'src/one.txt',content:'one'})}},
    {id:'call_b',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'src/two.txt',content:'two'})}},
  ];
  let requests=0;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const body=JSON.parse(options.body);
    if(requests++===0)return Response.json({choices:[{message:{role:'assistant',tool_calls:calls}}]});
    const results=body.messages.filter(message=>message.role==='tool');
    assert.equal(results.length,2);
    assert.ok(results.every(message=>JSON.parse(message.content).ok===true));
    return Response.json({choices:[{message:{role:'assistant',content:'Два файла готовы'}}]});
  });
  let approvals=0;
  const answer=await run({root,profile,key:'',history:[{role:'user',content:'Create two files'}],mode:'Agent',
    signal:new AbortController().signal,emit:()=>{},approve:()=>{approvals++;return true;}});
  assert.equal(answer,'Два файла готовы');
  assert.equal(approvals,2);
  assert.equal(await fs.readFile(path.join(root,'src','one.txt'),'utf8'),'one');
  assert.equal(await fs.readFile(path.join(root,'src','two.txt'),'utf8'),'two');
});

test('Responses Agent writes a file and sends function_call_output',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexus-responses-agent-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  let calls=0;
  const bodies=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';
    for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);
    bodies.push(body);
    assert.equal(req.url,'/v1/responses');
    assert.equal(req.headers.authorization,'Bearer local-key');
    res.writeHead(200,{'content-type':'application/json'});
    if(calls++===0){
      assert.equal(body.tools.some(item=>item.type==='function'&&item.name==='write_file'),true);
      res.end(JSON.stringify({output:[{type:'function_call',call_id:'call_1',name:'write_file',arguments:'{"path":"hello.txt","content":"hello"}'}]}));
      return;
    }
    assert.ok(body.input.some(item=>item.type==='function_call_output'&&item.call_id==='call_1'));
    res.end(JSON.stringify({output:[{type:'message',content:[{type:'output_text',text:'Файл готов'}]}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const profile={url:`http://127.0.0.1:${server.address().port}/v1`,protocol:'responses',model:'gpt-6-astra',tokens:128,tools:true,timeout:1000};
  const answer=await run({root,profile,key:'local-key',history:[{role:'user',content:'Create hello.txt'}],mode:'Agent',
    signal:new AbortController().signal,emit:()=>{},approve:()=>true});
  assert.equal(answer,'Файл готов');
  assert.equal(bodies.length,2);
  assert.equal(await fs.readFile(path.join(root,'hello.txt'),'utf8'),'hello');
});

test('Agent returns approval rejection to the model without writing',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexus-denied-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const profile={url:'https://test.example/v1',model:'test',tools:true};
  let requests=0;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    if(requests++===0)return Response.json({choices:[{message:{role:'assistant',tool_calls:[
      {id:'call_1',type:'function',function:{name:'write_file',arguments:'{"path":"note.txt","content":"hello"}'}}
    ]}}]});
    assert.match(JSON.parse(JSON.parse(options.body).messages.at(-1).content).error,/отклонено/);
    return Response.json({choices:[{message:{role:'assistant',content:'Declined'}}]});
  });
  const answer=await run({root,profile,key:'',history:[{role:'user',content:'Create a note'}],mode:'Agent',
    signal:new AbortController().signal,emit:()=>{},approve:()=>false});
  assert.equal(answer,'Declined');
  assert.deepEqual(await fs.readdir(root),[]);
});

test('Agent preview pins the original content until approval',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexus-preview-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=path.join(root,'note.txt');
  await fs.writeFile(file,'old text');
  const profile={url:'https://test.example/v1',model:'test',tools:true};
  let requests=0;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    if(requests++===0)return Response.json({choices:[{message:{role:'assistant',tool_calls:[
      {id:'edit',type:'function',function:{name:'edit_file',arguments:'{"path":"note.txt","before":"old","after":"new"}'}}
    ]}}]});
    assert.equal(typeof JSON.parse(JSON.parse(options.body).messages.at(-1).content).error,'string');
    return Response.json({choices:[{message:{role:'assistant',content:'Conflict'}}]});
  });
  const answer=await run({root,profile,key:'',history:[{role:'user',content:'Edit the note'}],mode:'Agent',
    signal:new AbortController().signal,emit:()=>{},approve:async(_name,_args,preview)=>{
      assert.deepEqual(preview,{before:'old text',after:'new text'});
      await fs.writeFile(file,'external edit');
      return true;
    }});
  assert.equal(answer,'Conflict');
  assert.equal(await fs.readFile(file,'utf8'),'external edit');
});

test('Agent can delegate one bounded read-only subagent without write tools',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexus-subagent-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const profile={url:'https://test.example/v1',model:'test',tools:true};
  let requests=0;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const body=JSON.parse(options.body);
    requests++;
    if(requests===1){
      assert.equal(body.tools.some(item=>(item.function||item).name==='ask_subagent'),true);
      return Response.json({choices:[{message:{role:'assistant',tool_calls:[
        {id:'delegate',type:'function',function:{name:'ask_subagent',arguments:'{"prompt":"Review the project safely"}'}}
      ]}}]});
    }
    if(requests===2){
      assert.equal(body.tools.some(item=>(item.function||item).name==='write_file'),false);
      return Response.json({choices:[{message:{role:'assistant',content:'Read-only review complete'}}]});
    }
    assert.match(body.messages.at(-1).content,/Read-only review complete/);
    return Response.json({choices:[{message:{role:'assistant',content:'Parent complete'}}]});
  });
  const events=[];
  const answer=await run({root,profile,key:'',history:[{role:'user',content:'Delegate a review'}],mode:'Agent',
    signal:new AbortController().signal,emit:event=>events.push(event),approve:async()=>false});
  assert.equal(answer,'Parent complete');
  assert.deepEqual(events.filter(event=>event.type==='subagent').map(event=>event.status),['started','completed']);
  assert.equal(requests,3);
});
