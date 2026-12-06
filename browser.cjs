const workspace=require('./workspace.cjs');
const fs=require('node:fs');
const path=require('node:path');

const MAX_TEXT=120_000;
const MAX_SCREENSHOT=8_000_000;
const LOCAL_HOSTS=new Set(['localhost','127.0.0.1','[::1]']);
let playwright;

function loadPlaywright(){
  if(playwright!==undefined)return playwright;
  try{playwright=require('playwright');}
  catch{try{playwright=require('playwright-core');}catch{playwright=null;}}
  return playwright;
}
function findChromium(root){
  if(!root || !fs.existsSync(root))return '';
  const pending=[root];
  while(pending.length){
    const folder=pending.pop();
    let entries;try{entries=fs.readdirSync(folder,{withFileTypes:true});}catch{continue;}
    for(const entry of entries){
      const full=path.join(folder,entry.name);
      if(entry.isFile() && entry.name.toLowerCase()==='chrome.exe')return full;
      if(entry.isDirectory() && !entry.name.startsWith('.'))pending.push(full);
    }
  }
  return '';
}
function executablePath(){
  const api=loadPlaywright();
  const roots=[
    process.resourcesPath ? path.join(process.resourcesPath,'playwright-browsers') : '',
    path.join(__dirname,'.playwright-browsers'),
    process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH!=='0' ? process.env.PLAYWRIGHT_BROWSERS_PATH : '',
  ];
  for(const root of roots){const found=findChromium(root);if(found)return found;}
  try{const found=api?.chromium?.executablePath?.();if(found && fs.existsSync(found))return found;}catch{}
  return '';
}
function browserUrl(raw){
  if(typeof raw!=='string' || raw.length>4096)throw new Error('Invalid browser URL');
  const url=new URL(raw);
  if(!['https:','http:'].includes(url.protocol) || (url.protocol!=='https:' && !LOCAL_HOSTS.has(url.hostname)) || url.username || url.password)
    throw new Error('Browser navigation requires HTTPS or local HTTP without credentials');
  return url.toString();
}
function limit(value,max=MAX_TEXT){return String(value??'').slice(0,max);}

class BrowserManager {
  constructor(){this.sessions=new Map();}
  capabilities(){
    return {playwright:!!loadPlaywright() && !!executablePath(),operations:['navigate','dom_snapshot','screenshot','click','fill','extract']};
  }
  async get(taskId){
    if(!taskId)throw new Error('Browser task id is required');
    let session=this.sessions.get(taskId);
    if(session)return session;
    const api=loadPlaywright();
    if(!api?.chromium)throw new Error('Playwright is not installed');
    const executable=executablePath();
    if(!executable)throw new Error('Chromium for Playwright is unavailable; install the bundled browser');
    const browser=await api.chromium.launch({headless:true,executablePath:executable});
    const context=await browser.newContext({acceptDownloads:false});
    await context.route('**/*',async route=>{
      try{
        const url=new URL(route.request().url());
        if(['https:','http:'].includes(url.protocol) && (url.protocol==='https:' || LOCAL_HOSTS.has(url.hostname)))await route.continue();
        else await route.abort();
      }catch{await route.abort();}
    });
    const page=await context.newPage();
    session={browser,context,page};this.sessions.set(taskId,session);return session;
  }
  async navigate(taskId,url,signal){
    const session=await this.get(taskId);signal?.throwIfAborted();
    await session.page.goto(browserUrl(url),{waitUntil:'domcontentloaded',timeout:30_000});
    return {url:session.page.url(),title:limit(await session.page.title(),500)};
  }
  async snapshot(taskId,signal){
    const session=await this.get(taskId);signal?.throwIfAborted();
    return {url:session.page.url(),title:limit(await session.page.title(),500),text:limit(await session.page.locator('body').innerText({timeout:10_000}))};
  }
  async screenshot(taskId,signal){
    const session=await this.get(taskId);signal?.throwIfAborted();
    const image=await session.page.screenshot({type:'png',fullPage:false});
    if(image.length>MAX_SCREENSHOT)throw new Error('Browser screenshot exceeds size limit');
    return {url:session.page.url(),mimeType:'image/png',data:image.toString('base64')};
  }
  async click(taskId,selector,signal){
    const session=await this.get(taskId);signal?.throwIfAborted();
    if(typeof selector!=='string' || !selector.trim() || selector.length>2048)throw new Error('Invalid browser selector');
    await session.page.locator(selector).first().click({timeout:15_000});
    return {url:session.page.url()};
  }
  async fill(taskId,selector,value,signal){
    const session=await this.get(taskId);signal?.throwIfAborted();
    if(typeof selector!=='string' || !selector.trim() || selector.length>2048)throw new Error('Invalid browser selector');
    if(typeof value!=='string' || value.length>50_000)throw new Error('Invalid browser value');
    await session.page.locator(selector).first().fill(value,{timeout:15_000});
    return {ok:true};
  }
  async extract(taskId,selector,signal){
    const session=await this.get(taskId);signal?.throwIfAborted();
    if(typeof selector!=='string' || !selector.trim() || selector.length>2048)throw new Error('Invalid browser selector');
    return {text:limit(await session.page.locator(selector).first().innerText({timeout:15_000})),url:session.page.url()};
  }
  async close(taskId){const session=this.sessions.get(taskId);if(!session)return;this.sessions.delete(taskId);await session.browser.close();}
  async closeAll(){for(const id of [...this.sessions.keys()])await this.close(id);}
}

module.exports={MAX_TEXT,MAX_SCREENSHOT,browserUrl,findChromium,BrowserManager};
