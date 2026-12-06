const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {browserUrl,BrowserManager}=require('./browser.cjs');

test('browser navigation accepts HTTPS and local HTTP only',()=>{
  assert.equal(browserUrl('https://example.com/path'),'https://example.com/path');
  assert.equal(browserUrl('http://127.0.0.1:3000/'),'http://127.0.0.1:3000/');
  for(const value of ['http://example.com','file:///secret','https://user:pass@example.com'])assert.throws(()=>browserUrl(value));
});

test('Playwright browser session navigates, snapshots and extracts local content',async t=>{
  const server=http.createServer((_request,response)=>{response.writeHead(200,{'content-type':'text/html'});response.end('<html><title>NEXUS</title><body><main>Hello browser</main></body></html>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const port=server.address().port;
  const manager=new BrowserManager();
  t.after(()=>manager.closeAll());
  const result=await manager.navigate('browser-test',`http://127.0.0.1:${port}/`,new AbortController().signal);
  assert.equal(result.title,'NEXUS');
  assert.match((await manager.snapshot('browser-test')).text,/Hello browser/);
  assert.match((await manager.extract('browser-test','main')).text,/Hello browser/);
  assert.equal((await manager.screenshot('browser-test')).mimeType,'image/png');
});
