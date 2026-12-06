const {test}=require('node:test');
const assert=require('node:assert/strict');
const {request}=require('./ollama.cjs');
test('Ollama manager lists, pulls and deletes models with native routes',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url.pathname,options.method,options.body && JSON.parse(options.body)]);
    if(options.method==='GET')return Response.json({models:[{name:'test:latest',size:100}]});
    if(options.method==='POST')return Response.json({status:'success'});
    return new Response(null,{status:200});
  });
  const base='http://localhost:11434/v1';
  assert.deepEqual(await request(base,'tags'),[{name:'test:latest',size:100}]);
  await request(base,'pull','test:latest');
  await request(base,'delete','test:latest');
  assert.deepEqual(calls,[['/api/tags','GET',undefined],['/api/pull','POST',{model:'test:latest',stream:false}],['/api/delete','DELETE',{model:'test:latest',stream:false}]]);
});