const {app,BrowserWindow,ipcMain,dialog,safeStorage,Notification}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {randomUUID}=require('node:crypto');
const workspace=require('./workspace.cjs');
const providers=require('./providers.cjs');
const profileTransfer=require('./profiles.cjs');
const snapshots=require('./snapshots.cjs');
const {run}=require('./agent.cjs');
const {TaskManager}=require('./task-manager.cjs');
const {McpManager,validateConfig}=require('./mcp.cjs');
const {BrowserManager}=require('./browser.cjs');
const {DesktopService}=require('./desktop.cjs');
const attachmentTools=require('./attachments.cjs');
const updateTools=require('./updates.cjs');

let window, database, root='';
const taskManager=new TaskManager();
const mcpManager=new McpManager();
const browserManager=new BrowserManager();
const desktopService=new DesktopService();
const activeApprovals=new Map();
let pullController;
let undoing=false;
let commandController;
let updateController;
const smoke=process.argv.includes('--smoke-test');
if(smoke) app.disableHardwareAcceleration();
if(smoke) app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'nexus-smoke-')));
const config=()=>app.getPath('userData');
const profiles=()=>JSON.parse(database.prepare("SELECT value FROM settings WHERE name='profiles'").get()?.value || '[]');
const keyPath=(id)=>path.join(config(),'provider-'+id+'.secret');
function keyFor(id){
  if(!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Неверный идентификатор');
  return fs.existsSync(keyPath(id)) ? safeStorage.decryptString(fs.readFileSync(keyPath(id))) : '';
}
function profileFor(id){const profile=profiles().find(p=>p.id===id);if(!profile) throw new Error('Профиль не найден');return profile;}
function emit(event){if(window && !window.isDestroyed()) window.webContents.send('activity',event);}
function notify(title,body){if(smoke || !window || window.isDestroyed() || window.isFocused() || !Notification.isSupported())return;new Notification({title,body:sliceText(body,240)}).show();}
function sliceText(value,max){return String(value||'').slice(0,max);}
function append(session,role,content){database.prepare('INSERT INTO messages(session,role,content) VALUES(?,?,?)').run(session,role,content);}
function rawHistory(session){return database.prepare('SELECT role,content FROM messages WHERE session=? ORDER BY id').all(session);}
function messageEnvelope(content){
  if(typeof content!=='string' || !content.startsWith('{"__nexus":"attachments",'))return undefined;
  try{const value=JSON.parse(content);return value?.__nexus==='attachments' && typeof value.text==='string' && Array.isArray(value.attachments) ? value : undefined;}catch{return undefined;}
}
function modelHistory(session){
  return rawHistory(session).map(row=>{
    const envelope=messageEnvelope(row.content);
    if(!envelope)return row;
    const blocks=[{type:'text',text:envelope.text}];
    for(const attachment of envelope.attachments){
      if(attachment.kind==='image')blocks.push({type:'image',source:{type:'base64',media_type:attachment.mime,data:attachment.data}});
      else if(attachment.kind==='text')blocks.push({type:'text',text:`\n[Вложение ${attachment.name}]\n${attachment.text}`});
    }
    return {role:row.role,content:blocks};
  });
}
function displayHistory(session){
  return rawHistory(session).map(row=>{const envelope=messageEnvelope(row.content);return envelope ? {role:row.role,content:envelope.text+(envelope.attachments.length?'\n\n📎 '+envelope.attachments.map(item=>item.name).join(', '):'')} : row;});
}
function activeMutatingTask(folder,exceptId){return taskManager.values().find(task=>task.id!==exceptId && task.workspace===folder && task.mutating);}
function assertWorkspaceFree(folder,exceptId){if(activeMutatingTask(folder,exceptId))throw new Error('Проект занят другой задачей');}
async function projectGuidance(folder){
  if(!folder)return '';
  const sections=[];
  for(const file of ['AGENTS.md','NEXUS.md']){
    try{sections.push(`## ${file}\n${await workspace.read(folder,file)}`.slice(0,32000));}
    catch(error){if(error.code!=='ENOENT')console.warn('Project guidance skipped:',error.message);}
  }
  return sections.join('\n\n').slice(0,48000);
}
const snapshotStorage=()=>path.join(config(),'snapshots');
async function saveSnapshot(label){
  if(!root)throw new Error('Select a project first');
  await fs.promises.mkdir(snapshotStorage(),{recursive:true});
  const id=randomUUID();
  const manifest=await snapshots.create(root,snapshotStorage(),id,label);
  database.prepare('INSERT INTO snapshots(id,workspace,label,created,files,bytes) VALUES(?,?,?,?,?,?)')
    .run(id,root,manifest.label,manifest.created,manifest.files.length,manifest.bytes);
  return {id,workspace:root,label:manifest.label,created:manifest.created,files:manifest.files.length,bytes:manifest.bytes};
}
function activateProject(folder) {
  if(folder && (fs.realpathSync(folder)!==folder || !fs.statSync(folder).isDirectory())){
    throw new Error('Project folder is unavailable');
  }
  if(folder)database.prepare('INSERT OR REPLACE INTO projects(path,last_opened) VALUES(?,?)').run(folder,Date.now());
  database.prepare("INSERT OR REPLACE INTO settings(name,value) VALUES('activeProject',?)").run(folder);
  root=folder;
  return root;
}

function checkProfileBudget(profile){
  if(profile.spendLimit===undefined)return;
  const recorded=database.prepare(
    'SELECT COALESCE(SUM(estimated_usd),0) AS total FROM usage WHERE profile=?'
  ).get(profile.id).total;
  profileTransfer.checkBudget(profile,recorded);
}

function register(){
  const handlers={
    'attachments:open':()=>attachmentTools.choose(dialog,window),
    'commands:stop':()=>{commandController?.abort();},
    'commands:run':async (_,command)=>{
      if(!root || typeof command!=='string' || !command.trim() || command.length>8000)throw new Error('Select a project and enter a command');
      if(undoing || activeMutatingTask(root))throw new Error('Another operation is running');
      const directory=root;
      undoing=true;
      commandController=new AbortController();
      try {
        return await require('./commands.cjs').runCommand(directory,command,commandController.signal,
          chunk=>emit({type:'command-output',delta:chunk}));
      } finally {commandController=undefined;undoing=false;}
    },
    'projects:current':()=>root,
    'projects:list':()=>database.prepare('SELECT path FROM projects ORDER BY last_opened DESC,path').all().map(row=>row.path),
    'projects:select':(_,folder)=>{
      if(undoing)throw new Error('Another operation is running');
      if(typeof folder!=='string' || (folder && !database.prepare('SELECT 1 FROM projects WHERE path=?').get(folder))){
        throw new Error('Unknown project folder');
      }
      return activateProject(folder);
    },
    'projects:create':async (_,name)=>{
      workspace.projectName(name);
      if(undoing) throw new Error('Сначала завершите задачу');
      const result=await dialog.showOpenDialog(window,{title:'Select project parent folder',properties:['openDirectory']});
      if(result.canceled)return root;
      if(undoing) throw new Error('Сначала завершите задачу');
      undoing=true;
      try {return activateProject(await workspace.createProject(result.filePaths[0],name));}
      finally {undoing=false;}
    },
    'projects:open':async ()=>{
      if(undoing) throw new Error('Сначала завершите задачу');
      const result=await dialog.showOpenDialog(window,{properties:['openDirectory']});
      if(!result.canceled && !undoing) activateProject(fs.realpathSync(result.filePaths[0]));
      return root;
    },
    'git:change':async (_,action,message)=>{
      if(undoing)throw new Error('Another operation is running');
      assertWorkspaceFree(root);
      undoing=true;
      try {return await require('./git.cjs').changeIndex(root,action,message);}
      finally {undoing=false;}
    },
    'git:inspect':(_,action)=>{
      if(!['status','diff','staged'].includes(action))throw new Error('Недопустимое действие Git');
      return require('./git.cjs').inspect(root,action);
    },
    'snapshots:list':()=>database.prepare(
      'SELECT id,label,created,files,bytes FROM snapshots WHERE workspace=? ORDER BY created DESC LIMIT 50'
    ).all(root),
    'snapshots:create':async (_,label)=>{
      if(undoing)throw new Error('Another operation is running');
      assertWorkspaceFree(root);
      undoing=true;
      try{return await saveSnapshot(label);}
      finally{undoing=false;}
    },
    'snapshots:restore':async (_,id)=>{
      if(undoing)throw new Error('Another operation is running');
      assertWorkspaceFree(root);
      if(!/^[0-9a-f-]{36}$/.test(id))throw new Error('Invalid snapshot id');
      const target=database.prepare('SELECT * FROM snapshots WHERE id=? AND workspace=?').get(id,root);
      if(!target)throw new Error('Snapshot unavailable');
      const confirmation=await dialog.showMessageBox(window,{type:'warning',buttons:['Отмена','Восстановить'],defaultId:0,cancelId:0,
        message:'Восстановить точку проекта?',detail:'Текущее состояние будет сохранено автоматически перед восстановлением.'});
      if(confirmation.response!==1)return false;
      assertWorkspaceFree(root);
      undoing=true;
      try{
        await saveSnapshot('Перед восстановлением · '+target.label);
        await snapshots.restore(root,path.join(snapshotStorage(),target.id));
        return true;
      }finally{undoing=false;}
    },
    'snapshots:delete':async (_,id)=>{
      if(undoing)throw new Error('Another operation is running');
      assertWorkspaceFree(root);
      if(!/^[0-9a-f-]{36}$/.test(id))throw new Error('Invalid snapshot id');
      const target=database.prepare('SELECT * FROM snapshots WHERE id=? AND workspace=?').get(id,root);
      if(!target)throw new Error('Snapshot unavailable');
      const confirmation=await dialog.showMessageBox(window,{type:'warning',buttons:['Отмена','Удалить'],defaultId:0,cancelId:0,
        message:'Удалить точку проекта?',detail:target.label});
      if(confirmation.response!==1)return false;
      assertWorkspaceFree(root);
      undoing=true;
      try{
        await fs.promises.rm(path.join(snapshotStorage(),target.id),{recursive:true,force:true});
        database.prepare('DELETE FROM snapshots WHERE id=?').run(id);
        return true;
      }finally{undoing=false;}
    },
    'files:list':(_,file)=>workspace.list(root,file),
    'files:read':(_,file)=>workspace.read(root,file),
    'files:write':async (_,file,value,expected)=>{
      if(undoing) throw new Error('Сначала завершите задачу');
      assertWorkspaceFree(root);
      undoing=true;
      try {await workspace.write(root,file,value,expected);}
      finally {undoing=false;}
    },
    'ollama:list':(_,base)=>require('./ollama.cjs').request(base,'tags'),
    'ollama:stop':()=>{pullController?.abort();},
    'ollama:pull':async (_,base,model)=>{
      if(pullController)throw new Error('Загрузка уже выполняется');
      pullController=new AbortController();
      try {await require('./ollama.cjs').request(base,'pull',model,pullController.signal);}
      finally {pullController=undefined;}
    },
    'ollama:delete':async (_,base,model)=>{
      const result=await dialog.showMessageBox(window,{type:'warning',buttons:['Отмена','Удалить'],defaultId:0,cancelId:0,message:'Удалить модель Ollama?',detail:String(model)});
      if(result.response!==1)return false;
      await require('./ollama.cjs').request(base,'delete',model);
      return true;
    },
    'mcp:capabilities':()=>({browser:browserManager.capabilities(),desktop:desktopService.capabilities()}),
    'mcp:list':()=>mcpManager.list(),
    'mcp:save':(_,data)=>{
      const id=data?.id && /^[0-9a-f-]{36}$/.test(data.id) ? data.id : randomUUID();
      const config={id,name:data?.name,transport:data?.transport,endpoint:data?.endpoint,command:data?.command,args:data?.args,cwd:data?.cwd,env:data?.env,headers:data?.headers,enabled:data?.enabled!==false};
      const view=mcpManager.configure(config);
      database.prepare('INSERT OR REPLACE INTO mcp_servers(id,name,config,enabled) VALUES(?,?,?,?)').run(id,config.name,JSON.stringify(config),config.enabled?1:0);
      return view;
    },
    'mcp:connect':async (_,id)=>{if(!/^[0-9a-f-]{36}$/.test(id))throw new Error('Invalid MCP server id');return mcpManager.connect(id);},
    'mcp:disconnect':(_,id)=>{if(!/^[0-9a-f-]{36}$/.test(id))throw new Error('Invalid MCP server id');return mcpManager.disconnect(id);},
    'mcp:remove':(_,id)=>{
      if(!/^[0-9a-f-]{36}$/.test(id))throw new Error('Invalid MCP server id');
      mcpManager.disconnect(id);database.prepare('DELETE FROM mcp_servers WHERE id=?').run(id);return true;
    },
    'updates:feed':()=>database.prepare("SELECT value FROM settings WHERE name='updateFeed'").get()?.value || '',
    'updates:saveFeed':(_,feed)=>{const value=feed?updateTools.feedUrl(feed):'';database.prepare("INSERT OR REPLACE INTO settings(name,value) VALUES('updateFeed',?)").run(value);return value;},
    'updates:check':async (_,feed)=>updateTools.check(feed || database.prepare("SELECT value FROM settings WHERE name='updateFeed'").get()?.value || '',app.getVersion()),
    'updates:stop':()=>{updateController?.abort();},
    'updates:download':async (_,manifest)=>{
      if(updateController)throw new Error('Загрузка обновления уже выполняется');
      updateController=new AbortController();
      try{return await updateTools.download(manifest,path.join(config(),'updates'),updateController.signal);}
      finally{updateController=undefined;}
    },
    'profiles:list':()=>profiles(),
    'profiles:export':async ()=>{
      const data=profileTransfer.serialize(profiles());
      const result=await dialog.showSaveDialog(window,{defaultPath:'nexus-providers.json',filters:[{name:'JSON',extensions:['json']}]});
      if(result.canceled || !result.filePath)return false;
      await fs.promises.writeFile(result.filePath,data,{encoding:'utf8',flag:'wx'});
      return true;
    },
    'profiles:import':async ()=>{
      const result=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]});
      if(result.canceled)return null;
      const handle=await fs.promises.open(result.filePaths[0],'r');
      let incoming;
      try {
        const stat=await handle.stat();
        if(!stat.isFile() || stat.size>profileTransfer.MAX_BYTES)throw new Error('Invalid provider import file');
        const buffer=Buffer.alloc(profileTransfer.MAX_BYTES+1);
        let length=0;
        while(length<buffer.length){
          const {bytesRead}=await handle.read(buffer,length,buffer.length-length,length);
          if(!bytesRead)break;
          length+=bytesRead;
        }
        incoming=profileTransfer.parse(buffer.subarray(0,length).toString('utf8'));
      } finally {await handle.close();}
      const merged=profileTransfer.merge(profiles(),incoming);
      database.prepare('INSERT OR REPLACE INTO settings(name,value) VALUES(?,?)').run('profiles',JSON.stringify(merged.profiles));
      return merged;
    },
    'profiles:save':(_,data)=>{
      const {name,url,protocol,model,tools,tokens,timeout,chatEndpoint,modelsEndpoint,proxy,browser,desktop,mcp,key}=data;
      if(!name?.trim() || !model?.trim() || !['compatible','anthropic','responses'].includes(protocol)) throw new Error('Укажите название, протокол и модель');
      const id=data.id ? profileFor(data.id).id : randomUUID();
      const profile={id,name,url,protocol,model,tools:tools===true,browser:browser===true,desktop:desktop===true,mcp:mcp===true,proxy:profileTransfer.proxyUrl(proxy),tokens:Number(tokens)||4096,timeout:Number(timeout)||60000,chatEndpoint,modelsEndpoint,...profileTransfer.prices(data)};
      providers.endpoint(profile,'chat');
      providers.endpoint(profile,'models');
      if(key){
        if(!safeStorage.isEncryptionAvailable()) throw new Error('Системное хранилище секретов недоступно');
        fs.writeFileSync(keyPath(id),safeStorage.encryptString(key));
      }
      const next=[...profiles().filter(p=>p.id!==id),profile];
      database.prepare('INSERT OR REPLACE INTO settings(name,value) VALUES(?,?)').run('profiles',JSON.stringify(next));
      return next;
    },
    'profiles:models':(_,profile)=>providers.models(profile,profile.key || (profile.id ? keyFor(profile.id) : '')),
    'profiles:test':async (_,profile)=>{
      if(undoing)throw new Error('Another operation is running');
      const saved=profile.id ? profileFor(profile.id) : undefined;
      if(saved)checkProfileBudget(saved);
      undoing=true;
      try {
        const reply=await providers.complete({...profile,tokens:64},profile.key || (saved ? keyFor(saved.id) : ''),
          [{role:'user',content:'Reply briefly with OK'}],[],undefined,()=>{},usage=>{
            if(saved)database.prepare('INSERT INTO usage(session,input,output,estimated_usd,profile) VALUES(?,?,?,?,?)')
              .run('',usage.input,usage.output,profileTransfer.estimate(saved,usage),saved.id);
          });
        return {content:reply.content};
      } finally {undoing=false;}
    },
    'sessions:list':()=>database.prepare('SELECT id,title FROM sessions WHERE workspace=? ORDER BY rowid DESC').all(root),
    'sessions:new':(_,title)=>{const id=randomUUID();database.prepare('INSERT INTO sessions(id,title,workspace) VALUES(?,?,?)').run(id,title.slice(0,90),root);return id;},
    'sessions:history':(_,id)=>database.prepare('SELECT id FROM sessions WHERE id=? AND workspace=?').get(id,root) ? displayHistory(id) : [],
    'agent:stop':(_,session)=>session ? taskManager.stopSession(session) : (taskManager.stopAll(),true),
    'sessions:activity':(_,id)=>database.prepare(
      'SELECT a.name,a.path,a.ok FROM activity a JOIN sessions s ON s.id=a.session WHERE a.session=? AND s.workspace=? ORDER BY a.id DESC LIMIT 100'
    ).all(id,root),
    'sessions:usage':(_,id)=>database.prepare(
      'SELECT SUM(u.input) AS input,SUM(u.output) AS output,SUM(u.estimated_usd) AS cost FROM usage u JOIN sessions s ON s.id=u.session WHERE u.session=? AND s.workspace=?'
    ).get(id,root),
    'sessions:changes':(_,id)=>database.prepare(
      'SELECT c.id,c.path,c.undone FROM changes c JOIN sessions s ON s.id=c.session WHERE c.session=? AND s.workspace=? ORDER BY c.id DESC LIMIT 100'
    ).all(id,root),
    'tasks:list':()=>database.prepare(
      'SELECT id,session,mode,prompt,status,updated,error FROM tasks WHERE workspace=? AND status IN (\'interrupted\',\'failed\',\'running\') ORDER BY updated DESC LIMIT 20'
    ).all(root),
    'tasks:active':()=>taskManager.values().map(task=>({id:task.id,session:task.session,workspace:task.workspace,mode:task.mode,status:'running'})),
    'tasks:stop':(_,id)=>taskManager.stop(id),
    'sessions:undo':async (_,id)=>{
      if(undoing)throw new Error('Another operation is running');
      assertWorkspaceFree(root);
      const change=database.prepare(
        'SELECT c.* FROM changes c JOIN sessions s ON s.id=c.session WHERE c.id=? AND s.workspace=? AND c.undone=0'
      ).get(id,root);
      if(!change)throw new Error('Change unavailable');
      undoing=true;
      try {
        if(change.original===null)await workspace.removeCreated(root,change.path,change.modified);
        else await workspace.write(root,change.path,change.original,change.modified);
        database.prepare('UPDATE changes SET undone=1 WHERE id=?').run(id);
      } finally {undoing=false;}
    },
    'agent:approve':(_,id,allowed)=>{
      const pending=activeApprovals.get(id);
      if(!pending || !taskManager.get(pending.taskId))return false;
      pending.finish(allowed===true);
      return true;
    },
    'agent:send':async (_,session,id,mode,prompt,attachments)=>{
      if(undoing) throw new Error('Задача уже выполняется');
      if(!['Agent','Plan','Ask','Chat'].includes(mode) || !prompt?.trim() || prompt.length>40000 || !database.prepare('SELECT id FROM sessions WHERE id=? AND workspace=?').get(session,root)) throw new Error('Некорректный запрос');
      const safeAttachments=attachmentTools.normalize(attachments);
      const profile=profileFor(id);
      checkProfileBudget(profile);
      const key=keyFor(id);
      const taskRoot=root;
      const taskId=randomUUID();
      const taskWorkspace=taskRoot || `session:${session}`;
      const mutating=mode==='Agent' && !!taskRoot;
      if(!taskManager.canStart(taskWorkspace,mutating))throw new Error('Проект занят другой задачей');
      database.prepare('INSERT INTO tasks(id,session,workspace,profile,mode,prompt,status,created,updated,error) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(taskId,session,taskRoot,id,mode,prompt,'running',Date.now(),Date.now(),null);
      const controller=new AbortController();
      const signal=controller.signal;
      taskManager.add({id:taskId,session,workspace:taskWorkspace,mode,mutating,controller});
      try {
        append(session,'user',attachmentTools.encodeMessage(prompt,safeAttachments));
        const answer=await run({root:taskRoot,profile,key,history:modelHistory(session),mode,signal,taskId, browser:browserManager,desktop:desktopService,mcp:mcpManager,mcpTools:mcpManager.tools(),projectGuidance:await projectGuidance(taskRoot),beforeRequest:()=>checkProfileBudget(profile),emit:event=>{
          const taskEvent={...event,taskId};
          if(event.type==='usage'){
            event.cost=profileTransfer.estimate(profile,event);
            database.prepare('INSERT INTO usage(session,input,output,estimated_usd,profile) VALUES(?,?,?,?,?)')
              .run(session,event.input,event.output,event.cost,profile.id);
          }
          if(event.type==='tool')database.prepare('INSERT INTO activity(session,name,path,ok) VALUES(?,?,?,?)')
            .run(session,event.name,event.path || '',event.ok ? 1 : 0);
          emit(taskEvent);
        },
          applyChange:async (file,preview)=>{
            if(!taskManager.get(taskId))throw new Error('Задача больше не активна');
            await workspace.write(taskRoot,file,preview.after,preview.before);
            database.prepare('INSERT INTO changes(session,path,original,modified) VALUES(?,?,?,?)')
              .run(session,file,preview.before ?? null,preview.after);
          },
          approve:(name,args,preview)=>new Promise(resolve=>{
            const approvalId=randomUUID();
            const finish=(value)=>{activeApprovals.delete(approvalId);signal.removeEventListener('abort',cancel);resolve(value);};
            const cancel=()=>finish(false);
            activeApprovals.set(approvalId,{taskId,finish});
            signal.addEventListener('abort',cancel,{once:true});
            emit({type:'approval',taskId,id:approvalId,name,path:args.path,args,preview});
          })});
        append(session,'assistant',answer);
        database.prepare('UPDATE tasks SET status=\'completed\',updated=?,result=?,error=NULL WHERE id=?').run(Date.now(),answer,taskId);
        notify('NEXUS CODE','Задача завершена: '+prompt);
        return answer;
      } catch(error){
        database.prepare('UPDATE tasks SET status=?,updated=?,error=? WHERE id=?').run(signal.aborted?'interrupted':'failed',Date.now(),error.message,taskId);
        if(!signal.aborted)notify('NEXUS CODE','Задача завершилась ошибкой: '+error.message);
        throw error;
      } finally {taskManager.remove(taskId);await browserManager.close(taskId).catch(()=>{});}
    },
  };
  for(const [channel,handler] of Object.entries(handlers)) ipcMain.handle(channel,(event,...args)=>{
    if(event.sender!==window.webContents || event.senderFrame!==window.webContents.mainFrame) throw new Error('Запрос заблокирован');
    return handler(event,...args);
  });
}

app.whenReady().then(()=>{
  const {DatabaseSync}=require('node:sqlite');
  database=new DatabaseSync(path.join(config(),'nexus.sqlite'));
  database.exec('CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY,value TEXT); CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,title TEXT); CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,session TEXT,role TEXT,content TEXT)');
  database.exec('CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY,session TEXT NOT NULL,name TEXT NOT NULL,path TEXT NOT NULL,ok INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS activity_session ON activity(session,id)');
  database.exec('CREATE TABLE IF NOT EXISTS usage(session TEXT NOT NULL,input INTEGER NOT NULL,output INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS usage_session ON usage(session)');
  if(!database.prepare('PRAGMA table_info(usage)').all().some(column=>column.name==='estimated_usd')){
    database.exec('ALTER TABLE usage ADD COLUMN estimated_usd REAL');
  }
  if(!database.prepare('PRAGMA table_info(usage)').all().some(column=>column.name==='profile')){
    database.exec('ALTER TABLE usage ADD COLUMN profile TEXT');
  }
  database.exec('CREATE INDEX IF NOT EXISTS usage_profile ON usage(profile)');
  database.exec('CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY,session TEXT NOT NULL,path TEXT NOT NULL,original TEXT,modified TEXT NOT NULL,undone INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS changes_session ON changes(session,id)');
  if(!database.prepare("PRAGMA table_info(sessions)").all().some(column=>column.name==='workspace')) {
    database.exec("ALTER TABLE sessions ADD COLUMN workspace TEXT NOT NULL DEFAULT ''");
  }
  database.exec('CREATE TABLE IF NOT EXISTS projects(path TEXT PRIMARY KEY,last_opened INTEGER NOT NULL)');
  database.exec('CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,session TEXT NOT NULL,workspace TEXT NOT NULL,profile TEXT NOT NULL,mode TEXT NOT NULL,prompt TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,error TEXT,result TEXT); CREATE INDEX IF NOT EXISTS tasks_workspace ON tasks(workspace,status,updated)');
  database.prepare("UPDATE tasks SET status='interrupted',updated=? WHERE status='running'").run(Date.now());
  database.exec('CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,workspace TEXT NOT NULL,label TEXT NOT NULL,created INTEGER NOT NULL,files INTEGER NOT NULL,bytes INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS snapshots_workspace ON snapshots(workspace,created)');
  database.exec('CREATE TABLE IF NOT EXISTS mcp_servers(id TEXT PRIMARY KEY,name TEXT NOT NULL,config TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1)');
  for(const row of database.prepare('SELECT config FROM mcp_servers WHERE enabled=1').all()){
    try{mcpManager.configure(JSON.parse(row.config));}catch(error){console.warn('MCP configuration skipped:',error.message);}
  }
  database.prepare("INSERT OR IGNORE INTO projects(path,last_opened) SELECT DISTINCT workspace,0 FROM sessions WHERE workspace<>''").run();
  const savedProject=database.prepare("SELECT value FROM settings WHERE name='activeProject'").get()?.value;
  if(savedProject && database.prepare('SELECT 1 FROM projects WHERE path=?').get(savedProject)){
    try {activateProject(savedProject);} catch(error) {console.warn('Project restore skipped:',error.message);}
  }
  window=new BrowserWindow({show:!smoke,width:1440,height:900,minWidth:860,minHeight:560,backgroundColor:'#12151d',webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_w,_p,callback)=>callback(false));
  register();
  if(smoke)setTimeout(()=>{console.error('Smoke test timed out');app.exit(1);},60000).unref();
  window.loadFile(path.join(__dirname,'dist','index.html')).then(async()=>{
    if(!smoke)return;
    for(let attempt=0;attempt<50;attempt++){
      if(await window.webContents.executeJavaScript("Boolean(document.querySelector('textarea') && window.nexus)")) {
        const first=activateProject(fs.realpathSync(fs.mkdtempSync(path.join(config(),'workspace-'))));
        const second=activateProject(await workspace.createProject(config(),'New project'));
        activateProject(first);
        fs.writeFileSync(path.join(root,'edited.txt'),'after');
        fs.writeFileSync(path.join(root,'created.txt'),'created');
        fs.writeFileSync(path.join(root,'snapshot.txt'),'before snapshot');
        database.prepare('INSERT INTO sessions(id,title,workspace) VALUES(?,?,?)').run('smoke','Undo check',root);
        const insert=database.prepare('INSERT INTO changes(session,path,original,modified) VALUES(?,?,?,?)');
        insert.run('smoke','edited.txt','before','after');
        insert.run('smoke','created.txt',null,'created');
        const transferFile=path.join(config(),'provider-transfer.json');
        dialog.showSaveDialog=async()=>({canceled:false,filePath:transferFile});
        dialog.showOpenDialog=async()=>({canceled:false,filePaths:[transferFile]});
        dialog.showMessageBox=async()=>({response:1});
        const result=await window.webContents.executeJavaScript(`(async()=>{
           await window.nexus.call('profiles:save',{name:'Test provider',url:'http://127.0.0.1:11434/v1',protocol:'compatible',model:'test',tools:false,tokens:32,timeout:1000,key:'smoke-secret'});
          if(!await window.nexus.call('profiles:export'))return false;
          if((await window.nexus.call('profiles:import')).count!==0)return false;
          const command=await window.nexus.call('commands:run','Write-Output (Get-Location).Path');
          if(command.code!==0 || command.cancelled)return false;
          const snapshot=await window.nexus.call('snapshots:create','Smoke snapshot');
          const mutate=await window.nexus.call('commands:run',"Set-Content -LiteralPath snapshot.txt -Value 'after snapshot'; Set-Content -LiteralPath snapshot-extra.txt -Value 'remove on restore'");
          if(mutate.code!==0 || mutate.cancelled)return false;
          const snapshotRows=await window.nexus.call('snapshots:list');
          if(snapshotRows.length!==1 || snapshotRows[0].id!==snapshot.id)return false;
          if(!await window.nexus.call('snapshots:restore',snapshot.id))return false;
          const projects=await window.nexus.call('projects:list');
          const prior=await window.nexus.call('projects:current');
          if(await window.nexus.call('projects:select','unregistered').then(()=>true,()=>false))return false;
          const other=projects.find(item=>item!==prior);
          if(projects.length!==2 || other!==${JSON.stringify(second)})return false;
          await window.nexus.call('projects:select',other);
          if((await window.nexus.call('sessions:list')).length!==0)return false;
          await window.nexus.call('projects:select',prior);
          const sessions=await window.nexus.call('sessions:list');
          const activity=await window.nexus.call('sessions:activity','smoke');
          const changes=await window.nexus.call('sessions:changes','smoke');
          for(const change of changes)await window.nexus.call('sessions:undo',change.id);
          const refreshed=await window.nexus.call('sessions:changes','smoke');
          return sessions.some(item=>item.id==='smoke') && Array.isArray(activity) &&
            refreshed.length===2 && refreshed.every(item=>item.undone===1);
        })()`);
        const restored=fs.readFileSync(path.join(root,'edited.txt'),'utf8')==='before';
        const removed=!fs.existsSync(path.join(root,'created.txt'));
        const snapshotRestored=fs.readFileSync(path.join(root,'snapshot.txt'),'utf8').trim()==='before snapshot' && !fs.existsSync(path.join(root,'snapshot-extra.txt'));
        const transferred=profileTransfer.parse(fs.readFileSync(transferFile,'utf8'));
         const savedProfile=profiles().find(item=>item.name==='Test provider');
         const dpapiOk=Boolean(savedProfile && keyFor(savedProfile.id)==='smoke-secret');
        const browserOk=await (async()=>{
          const server=http.createServer((_request,response)=>{response.writeHead(200,{'content-type':'text/html'});response.end('<title>NEXUS smoke</title><main>browser smoke</main>');});
          await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
          try{
            if(!browserManager.capabilities().playwright)throw new Error('Playwright Chromium unavailable');
            const address=server.address();
            const page=await browserManager.navigate('smoke-browser',`http://127.0.0.1:${address.port}/`,AbortSignal.timeout(30000));
            const snapshot=await browserManager.snapshot('smoke-browser',AbortSignal.timeout(30000));
            return page.title==='NEXUS smoke' && snapshot.text.includes('browser smoke');
          }catch(error){console.error('Browser smoke failed:',error.message);return false;}
          finally{await browserManager.close('smoke-browser').catch(()=>{});server.close();}
        })();
         app.exit(result && restored && removed && snapshotRestored && transferred[0]?.name==='Test provider' && dpapiOk && browserOk ? 0 : 1);
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error('Renderer did not initialize');
  }).catch(error=>{console.error(error);app.exit(1);});
});
app.on('before-quit',()=>{commandController?.abort();updateController?.abort();taskManager.stopAll();void browserManager.closeAll();mcpManager.close();});
app.on('window-all-closed',()=>app.quit());
