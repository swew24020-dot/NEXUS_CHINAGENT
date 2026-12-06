const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {endpoint,safeEnv,validateConfig,McpClient}=require('./mcp.cjs');

test('MCP validates secure HTTP and explicit environment',()=>{
  assert.equal(endpoint('https://mcp.example/tools').hostname,'mcp.example');
  assert.equal(endpoint('http://127.0.0.1:3456').port,'3456');
  assert.throws(()=>endpoint('http://mcp.example/tools'),/HTTPS or local HTTP/);
  assert.throws(()=>endpoint('https://user:secret@mcp.example'),/without credentials/);
  assert.deepEqual(safeEnv({MCP_TOKEN:'value'}),{MCP_TOKEN:'value'});
  assert.throws(()=>safeEnv({'BAD-NAME':'value'}),/Invalid MCP environment/);
  assert.throws(()=>validateConfig({id:randomUUID(),name:'remote',transport:'http',endpoint:'http://mcp.example'}));
});

test('MCP HTTP client initializes, discovers and calls a tool',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const body=JSON.parse(options.body);calls.push({body,headers:options.headers});
    if(body.method==='initialize')return Response.json({jsonrpc:'2.0',id:body.id,result:{protocolVersion:'2024-11-05',capabilities:{}}},{headers:{'mcp-session-id':'session-1'}});
    if(body.method==='tools/list')return Response.json({jsonrpc:'2.0',id:body.id,result:{tools:[{name:'echo',description:'Echo text',inputSchema:{type:'object',properties:{text:{type:'string'}},required:['text']},annotations:{readOnlyHint:true}}]}});
    if(body.method==='tools/call')return Response.json({jsonrpc:'2.0',id:body.id,result:{content:[{type:'text',text:body.params.arguments.text}]}});
    return Response.json({jsonrpc:'2.0',id:body.id,result:{}});
  });
  const client=new McpClient({id:randomUUID(),name:'test',transport:'http',endpoint:'https://mcp.example/tools'});
  assert.deepEqual((await client.connect()).map(tool=>tool.name),['echo']);
  assert.deepEqual(await client.call('echo',{text:'hello'}),{content:[{type:'text',text:'hello'}]});
  assert.deepEqual(calls.map(item=>item.body.method),['initialize','notifications/initialized','tools/list','tools/call']);
  client.close();
});
