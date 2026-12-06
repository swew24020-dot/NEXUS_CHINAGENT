const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const crypto=require('node:crypto');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {feedUrl,compare,manifest,check,download}=require('./updates.cjs');

test('updates accept secure feeds and compare semantic versions',()=>{
  assert.equal(feedUrl('https://updates.example/feed.json'),'https://updates.example/feed.json');
  assert.equal(compare('1.2.0','1.1.9'),1);
  assert.equal(compare('1.2.0','1.2.0'),0);
  assert.throws(()=>feedUrl('http://updates.example/feed.json'));
  assert.throws(()=>manifest({version:'1.0.1',url:'https://updates.example/app.exe'}));
});

test('update checker validates manifest and reports availability',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({version:'0.2.0',url:'https://updates.example/app.exe',sha256:'a'.repeat(64),notes:'Bug fixes'}));
  const result=await check('https://updates.example/feed.json','0.1.0');
  assert.equal(result.available,true);assert.equal(result.sha256,'a'.repeat(64));
});

test('update check and download work through a local manifest with SHA-256 verification',async t=>{
  const payload=Buffer.from('nexus-update-test');
  const sha256=crypto.createHash('sha256').update(payload).digest('hex');
  const server=http.createServer((request,response)=>{
    if(request.url==='/feed.json'){
      response.setHeader('content-type','application/json');
      response.end(JSON.stringify({version:'0.2.1',url:`http://127.0.0.1:${server.address()?.port||0}/app.exe`,sha256,notes:'Local test'}));
      return;
    }
    if(request.url==='/app.exe'){response.end(payload);return;}
    response.writeHead(404);response.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const port=server.address().port;
  const feed=`http://127.0.0.1:${port}/feed.json`;
  const result=await check(feed,'0.2.0');
  assert.equal(result.available,true);
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'nexus-update-'));
  const file=await download(result,folder);
  assert.deepEqual(await fs.readFile(file),payload);
});
