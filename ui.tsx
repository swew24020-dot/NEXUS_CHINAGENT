/// <reference types="vite/client" />
import React, {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import Markdown from 'react-markdown';
import Editor, {DiffEditor,loader} from '@monaco-editor/react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/basic-languages/monaco.contribution';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import './ui.css';

loader.config({monaco});
Object.assign(globalThis,{MonacoEnvironment:{getWorker:()=>new EditorWorker()}});
type Profile={id?:string;name:string;url:string;protocol:string;model:string;tools:boolean;browser?:boolean;desktop?:boolean;mcp?:boolean;proxy?:string;tokens:number;timeout:number;key?:string;chatEndpoint?:string;modelsEndpoint?:string;inputPrice?:number|string;outputPrice?:number|string;spendLimit?:number|string};
type Message={role:string;content:string};
type Entry={name:string;directory:boolean};
type Activity={type:string;input?:number;output?:number;cost?:number|null;delta?:string;status?:string;name?:string;ok?:boolean;path?:string;id?:string;args?:unknown;preview?:{before?:string;after:string}};
type Session={id:string;title:string};
type Snapshot={id:string;label:string;created:number;files:number;bytes:number};
type Task={id:string;session:string;mode:string;prompt:string;status:string;updated:number;error:string|null};
type McpServer={id:string;name:string;transport:string;endpoint:string;command:string;enabled:boolean;connected:boolean;tools:string[];error:string};
type Attachment={kind:'image'|'text';name:string;mime:string;data?:string;text?:string};
type UpdateManifest={version:string;url:string;sha256:string;notes:string;available:boolean;current:string};
const api=(window as unknown as {nexus:{call:<T>(channel:string,...args:unknown[])=>Promise<T>;events:(listener:(event:Activity)=>void)=>()=>void}}).nexus;
const call=api.call;
const empty:Profile={name:'',url:'https://',protocol:'compatible',model:'',tools:true,browser:false,desktop:false,mcp:false,tokens:4096,timeout:60000};

function App(){
  const [profiles,setProfiles]=useState<Profile[]>([]);
  const [profile,setProfile]=useState('');
  const [settings,setSettings]=useState<Profile>();
  const [ollama,setOllama]=useState(false);
  const [ollamaBase,setOllamaBase]=useState('http://127.0.0.1:11434');
  const [ollamaModels,setOllamaModels]=useState<{name:string;size:number}[]>();
  const [ollamaName,setOllamaName]=useState('');
  const [pulling,setPulling]=useState(false);
  const [mcpOpen,setMcpOpen]=useState(false);
  const [mcpServers,setMcpServers]=useState<McpServer[]>([]);
  const [mcpDraft,setMcpDraft]=useState({name:'',transport:'stdio',command:'',args:'[]',endpoint:'',env:'{}'});
  const [capabilities,setCapabilities]=useState<{browser:{playwright:boolean};desktop:{screenshot:boolean;control:boolean}}>();
  const [updateOpen,setUpdateOpen]=useState(false);
  const [updateFeed,setUpdateFeed]=useState('');
  const [updateManifest,setUpdateManifest]=useState<UpdateManifest>();
  const [updateStatus,setUpdateStatus]=useState('');
  const [updateDownloading,setUpdateDownloading]=useState(false);
  const [models,setModels]=useState<string[]>([]);
  const [sessions,setSessions]=useState<Session[]>([]);
  const [session,setSession]=useState('');
  const [usage,setUsage]=useState<{input:number|null;output:number|null;cost:number|null}>({input:null,output:null,cost:null});
  useEffect(()=>{
    let active=true;
    setUsage({input:null,output:null,cost:null});
    if(session)void call<typeof usage>('sessions:usage',session).then(value=>{if(active)setUsage(value);}).catch(()=>{});
    return ()=>{active=false;};
  },[session]);
  const [messages,setMessages]=useState<Message[]>([]);
  const [prompt,setPrompt]=useState('');
  const [attachments,setAttachments]=useState<Attachment[]>([]);
  const [mode,setMode]=useState('Chat');
  const [root,setRoot]=useState('');
  const [projects,setProjects]=useState<string[]>([]);
  const [switching,setSwitching]=useState(false);
  const [newProject,setNewProject]=useState<string>();
  const [snapshotOpen,setSnapshotOpen]=useState(false);
  const [snapshotLabel,setSnapshotLabel]=useState('');
  const [snapshotList,setSnapshotList]=useState<Snapshot[]>([]);
  const [tasks,setTasks]=useState<Task[]>([]);
  const [folder,setFolder]=useState('');
  const [entries,setEntries]=useState<Entry[]>([]);
  const [file,setFile]=useState('');
  const [source,setSource]=useState('');
  const [original,setOriginal]=useState('');
  const [diff,setDiff]=useState(false);
  const [busy,setBusy]=useState(false);
  const [commandOpen,setCommandOpen]=useState(false);
  const [command,setCommand]=useState('');
  const [commandOutput,setCommandOutput]=useState('');
  const [commandRunning,setCommandRunning]=useState(false);
  const [commandResult,setCommandResult]=useState<{code:number|null;cancelled:boolean}>();
  const [partial,setPartial]=useState('');
  const [approval,setApproval]=useState<Activity>();
  const [changes,setChanges]=useState<{id:number;path:string;undone:number}[]>([]);
  const loadChanges=async(id:string)=>setChanges(await call<typeof changes>('sessions:changes',id));
  const [log,setLog]=useState<string[]>([]);
  const activityLabel=(event:{name?:string;path?:string;ok?:boolean|number})=>event.name+' '+(event.path || '')+' '+(event.ok?'✓':'✗');
  const [gitMessage,setGitMessage]=useState('');
  const [gitPending,setGitPending]=useState(false);
  const [gitResult,setGitResult]=useState<{title:string;content:string}>();
  const [status,setStatus]=useState('');
  const [light,setLight]=useState(localStorage.getItem('theme')==='light');
  const [english,setEnglish]=useState(localStorage.getItem('language')==='en');
  const [zoom,setZoom]=useState(Number(localStorage.getItem('zoom')) || 100);
  const t=(ru:string,en:string)=>english?en:ru;
  const guard=(fn:()=>Promise<void>)=>{setStatus('');void fn().catch((error:Error)=>setStatus(error.message));};
  const applyGit=(action:string,question:string)=>guard(async()=>{
    if(busy||gitPending||!confirm(question))return;
    setGitPending(true);
    try{
      const output=await call<string>('git:change',action,gitMessage);
      if(action==='commit')setGitMessage('');
      const snapshot=await call<string>('git:inspect','status');
      setGitResult({title:'Git · '+t('Статус','Status'),content:[output.trim(),snapshot.trim()].filter(Boolean).join('\n')});
    }finally{setGitPending(false);}
  });
  const loadSessions=async()=>setSessions(await call<Session[]>('sessions:list'));
  const loadMcp=async()=>setMcpServers(await call<McpServer[]>('mcp:list'));
  const loadSnapshots=async(project=root)=>setSnapshotList(project?await call<Snapshot[]>('snapshots:list'):[]);
  const loadTasks=async(project=root)=>setTasks(project?await call<Task[]>('tasks:list'):[]);
  const loadFiles=async(dir:string)=>{setEntries(await call<Entry[]>('files:list',dir));setFolder(dir);};
  const switchProject=async(next:string)=>{
    setRoot(next);setPrompt('');setSession('');setMessages([]);setLog([]);setChanges([]);
    setFile('');setSource('');setOriginal('');setFolder('');setEntries([]);
    await loadSessions();
    await loadSnapshots(next);
    await loadTasks(next);
    if(next)await loadFiles('');
  };
  const chooseProject=(channel:string,selected?:string)=>guard(async()=>{
    if(busy||switching)return;
    if(source!==original&&!confirm(t('Отбросить изменения?','Discard edits?')))return;
    setSwitching(true);
    try {
      const next=await call<string>(channel,...(selected===undefined?[]:[selected]));
      if(next!==root){
        await switchProject(next);
        if(channel==='projects:create')setNewProject(undefined);
      }
      setProjects(await call<string[]>('projects:list'));
    }finally{setSwitching(false);}
  });
  useEffect(()=>{
    guard(async()=>{const all=await call<Profile[]>('profiles:list');setProfiles(all);setProfile(all[0]?.id || '');setCapabilities(await call<typeof capabilities>('mcp:capabilities'));setUpdateFeed(await call<string>('updates:feed'));await loadMcp();setSwitching(true);
      try {
        const active=await call<string>('projects:current');
        setProjects(await call<string[]>('projects:list'));
        await switchProject(active);
      } finally {setSwitching(false);}
    });
    return api.events(event=>{
      if(event.type==='usage')setUsage(current=>({input:(current.input??0)+(event.input??0),output:(current.output??0)+(event.output??0),cost:event.cost==null?current.cost:(current.cost??0)+event.cost}));
      if(event.type==='command-output')setCommandOutput(current=>current+(event.delta||''));
      if(event.type==='delta')setPartial(current=>current+(event.delta || ''));
      if(event.type==='approval')setApproval(event);
      if(event.type==='subagent')setLog(current=>[`subagent ${event.status||''}`.trim(),...current].slice(0,100));
      if(event.type==='tool')setLog(current=>[activityLabel(event),...current].slice(0,100));
    });
  },[]);
  const send=()=>guard(async()=>{
    if(busy || switching || !prompt.trim() || !profile)return;
    setBusy(true);setPartial('');setLog([]);
    let current=session;
    try{
      if(!current){current=await call<string>('sessions:new',prompt.trim());setSession(current);await loadSessions();}
      const task=prompt;const taskAttachments=attachments;setPrompt('');setAttachments([]);setMessages(current=>[...current,{role:'user',content:task+(taskAttachments.length?'\n\n📎 '+taskAttachments.map(item=>item.name).join(', '):'')}]);
      await call('agent:send',current,profile,mode,task,taskAttachments);
    }finally{
      setBusy(false);setApproval(undefined);setPartial('');
      if(current){
        setUsage(await call<typeof usage>('sessions:usage',current));
        await loadChanges(current);
        setMessages(await call<Message[]>('sessions:history',current));
        setLog((await call<{name:string;path:string;ok:number}[]>('sessions:activity',current)).map(activityLabel));
        await loadTasks();
      }
      if(root)await loadFiles(folder);
      if(root)await loadSnapshots();
    }
  });
  const showFile=(entry:Entry)=>guard(async()=>{
    const next=[folder,entry.name].filter(Boolean).join('/');
    if(entry.directory){await loadFiles(next);return;}
    if(source!==original && !confirm(t('Отбросить изменения?','Discard edits?'))) return;
    const value=await call<string>('files:read',next);
    setFile(next);setSource(value);setOriginal(value);
  });
  const saveFile=()=>guard(async()=>{await call('files:write',file,source,original);setOriginal(source);});
  const reloadOllama=async()=>{setOllamaModels(undefined);setOllamaModels(await call('ollama:list',ollamaBase));};
  const addAttachments=()=>guard(async()=>{const selected=await call<Attachment[]>('attachments:open');setAttachments(current=>[...current,...selected].slice(0,4));});
  const selected=profiles.find(p=>p.id===profile);
  const recoverTask=(task:Task)=>guard(async()=>{
    setSession(task.session);setPrompt(task.prompt);setMessages(await call<Message[]>('sessions:history',task.session));
    await loadChanges(task.session);setTasks(current=>current.filter(item=>item.id!==task.id));
  });
  return <div className={'app '+(light?'light':'')} style={{zoom:zoom/100}}>
    <header><div className="brand"><b>◆</b> NEXUS CODE</div><div className="header-controls">
      <select aria-label={t('Профиль','Profile')} value={profile} disabled={busy} onChange={e=>setProfile(e.target.value)}>
        <option value="">{t('Выберите провайдера','Choose provider')}</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
      </select>
      <select aria-label={t('Режим','Mode')} value={mode} disabled={busy} onChange={e=>setMode(e.target.value)}>{['Chat','Ask','Plan','Agent'].map(value=><option key={value}>{value}</option>)}</select>
      <button onClick={()=>{setOllama(true);guard(reloadOllama);}}>Ollama</button><button onClick={()=>guard(async()=>{await loadMcp();setMcpOpen(true);})}>MCP</button><button onClick={()=>guard(async()=>{setUpdateFeed(await call<string>('updates:feed'));setUpdateOpen(true);})}>{t('Обновления','Updates')}</button><button onClick={()=>{setModels([]);setSettings(selected?{...selected}:{...empty});}}>{t('Настройки','Settings')}</button>
    </div></header>
    <div className="body"><aside>
      <button disabled={busy||switching} className="accent wide" onClick={()=>{setSession('');setMessages([]);setLog([]);setChanges([]);setAttachments([]);}}>＋ {t('Новый чат','New chat')}</button>
      <h2>{t('Проект','Project')}</h2>
      <label><select aria-label={t('Рабочий проект','Workspace project')} className="wide" value={root} disabled={busy||switching}
        onChange={event=>chooseProject('projects:select',event.target.value)}>
        <option value="">{t('Без проекта','No project')}</option>
        {projects.map(project=><option key={project} value={project} title={project}>{project}</option>)}
      </select></label>
      <button className="wide" disabled={busy||switching} onClick={()=>setNewProject('')}>{t('Новый проект','New project')}</button>
      <button className="wide" disabled={busy||switching} onClick={()=>chooseProject('projects:open')}>{t('Открыть папку','Open folder')}</button>
      {root&&<><p className="path" title={root}>{root.split(/[\\/]/).pop()}{folder&&'/'+folder}</p>
      {folder&&<button className="item" disabled={switching} onClick={()=>guard(()=>loadFiles(folder.split('/').slice(0,-1).join('/')))}>↰ ..</button>}
      <div className="file-list">{entries.map(entry=><button key={entry.name} className="item" disabled={switching} onClick={()=>showFile(entry)}>{entry.directory?'▸':'·'} {entry.name}</button>)}</div></>}
      {root&&<><h2>Git</h2><div className="row">{[['status',t('Статус','Status')],['diff',t('Раб. копия','Working tree')],['staged',t('Индекс','Staged')]].map(([action,label])=><button key={action} disabled={switching} onClick={()=>guard(async()=>setGitResult({title:'Git · '+label,content:await call<string>('git:inspect',action)}))}>{label}</button>)}</div></>}
      {root&&<><h2>{t('Восстановление','Recovery')}</h2><button className="wide" disabled={busy||switching} onClick={()=>guard(async()=>{await loadSnapshots();setSnapshotOpen(true);})}>{t('Точки проекта','Project snapshots')}</button></>}
      {root&&tasks.length>0&&<><h2>{t('Незавершённые задачи','Interrupted tasks')}</h2>{tasks.map(task=><button key={task.id} className="item" disabled={busy||switching} title={task.error||task.prompt} onClick={()=>recoverTask(task)}>↻ {task.prompt.slice(0,72)}</button>)}</>}
      <h2>{t('История','History')}</h2>
      <div className="history">{sessions.map(s=><button key={s.id} disabled={busy||switching} className={'item '+(session===s.id?'current':'')} onClick={()=>guard(async()=>{setMessages(await call<Message[]>('sessions:history',s.id));setSession(s.id);await loadChanges(s.id);setLog((await call<{name:string;path:string;ok:number}[]>('sessions:activity',s.id)).map(activityLabel));})}>{s.title}</button>)}</div>
    </aside>
    <main><section className="chat">
      <div className="thread">
      {!messages.length&&!busy&&<div className="welcome"><span>◆</span><h1>{t('Что создадим?','What will you build?')}</h1><p>{t('Выберите модель, откройте проект и опишите задачу.','Choose a model, open a project and describe your task.')}</p></div>}
      {messages.map((m,index)=><article key={index} className={m.role}><small>{m.role==='user'?t('Вы','You'):'NEXUS'}</small><Markdown skipHtml components={{a:({children})=><span>{children}</span>,img:()=>null}}>{m.content}</Markdown></article>)}
      {busy&&<article><small>NEXUS · {t('Выполняется','Running')}</small><p>{partial || prompt}</p></article>}
      </div>
      <div className="composer">{(mode==='Agent'||mode==='Ask'||mode==='Plan')&&(!root||!selected?.tools)&&<p>{t('Для инструментов откройте папку и включите tool calling в профиле.','Open a folder and enable tool calling in the profile to use tools.')}</p>}
      {attachments.length>0&&<div className="attachments">{attachments.map((item,index)=><span key={item.name+index}>📎 {item.name}<button type="button" aria-label={t('Удалить вложение','Remove attachment')} onClick={()=>setAttachments(current=>current.filter((_,position)=>position!==index))}>×</button></span>)}</div>}
      <textarea aria-label={t('Задача','Task')} placeholder={t('Опишите задачу…','Describe a task…')} value={prompt} onChange={e=>setPrompt(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey))send();}}/>
      <div className="composer-buttons"><small>Ctrl+Enter</small><button type="button" disabled={busy||switching||attachments.length>=4} onClick={addAttachments}>📎</button>{busy?<button onClick={()=>guard(()=>call('agent:stop',session))}>{t('Остановить','Stop')}</button>:<button className="accent" disabled={switching||!profile||!prompt.trim()} onClick={send}>{t('Отправить','Send')} ↑</button>}</div></div>
    </section>
    {file&&<section className="editor"><div className="editor-bar"><strong>{file}</strong><button onClick={()=>setDiff(!diff)}>{diff?t('Редактор','Editor'):'Diff'}</button><button disabled={busy||switching||source===original} onClick={saveFile}>{t('Сохранить','Save')}</button><button aria-label={t('Закрыть','Close')} onClick={()=>{if(source===original||confirm(t('Отбросить изменения?','Discard edits?')))setFile('');}}>×</button></div>
    {diff?<DiffEditor original={original} modified={source} theme={light?'vs':'vs-dark'} options={{readOnly:true,automaticLayout:true}}/>:<Editor path={file} value={source} theme={light?'vs':'vs-dark'} onChange={v=>setSource(v||'')} options={{minimap:{enabled:false},automaticLayout:true}}/>}</section>}
    </main></div>
    <footer><button disabled={!root||busy||switching} onClick={()=>setCommandOpen(true)}>{t('Команды','Commands')}</button>{usage.input!==null&&<small title={t('Токены по отчётам провайдера','Tokens reported by provider')}>{t('Токены','Tokens')} ↑ {usage.input} ↓ {usage.output}{usage.cost!==null&&<> · {t("Оценка","Estimate")} ${usage.cost.toLocaleString(undefined,{maximumFractionDigits:8})}</>}</small>}<span>{status||root||t('Рабочая папка не выбрана','No workspace selected')}</span>{log.length>0&&<details><summary>{t('Действия','Actions')} ({log.length})</summary><div>{log.map((line,i)=><div key={i}>{line}</div>)}</div></details>}{session&&changes.length>0&&<details><summary>{t('Правки агента','Agent changes')} ({changes.length})</summary><div>{changes.map(change=><div className="row" key={change.id}><span>{change.path}</span><button disabled={busy||switching||!!change.undone} onClick={()=>guard(async()=>{
      if(!confirm(t('Отменить правку файла ','Undo the change to ')+change.path+'?'))return;
      await call('sessions:undo',change.id);await loadChanges(session);
      if(root)await loadFiles(folder);
      if(file===change.path && source===original){setFile('');setSource('');setOriginal('');}
    })}>{change.undone?t('Отменено','Undone'):t('Отменить','Undo')}</button></div>)}</div></details>}</footer>
    {newProject!==undefined&&<div className="overlay"><form className="dialog" onSubmit={event=>{
      event.preventDefault();chooseProject('projects:create',newProject);
    }}><h2>{t('Новый проект','New project')}</h2>
      <label>{t('Имя папки','Folder name')} <input autoFocus value={newProject} maxLength={120} disabled={switching} onChange={event=>setNewProject(event.target.value)}/></label>
      {status&&<p role="alert">{status}</p>}
      <div className="row"><button type="button" disabled={switching} onClick={()=>setNewProject(undefined)}>{t('Отмена','Cancel')}</button>
      <button className="accent" disabled={switching||!newProject.trim()}>{t('Выбрать родительскую папку','Choose parent folder')}</button></div>
    </form></div>}
    {snapshotOpen&&<div className="overlay"><section className="dialog"><div className="row"><h2>{t('Точки проекта','Project snapshots')}</h2><button onClick={()=>setSnapshotOpen(false)}>×</button></div>
      <div className="row"><input aria-label={t('Название снимка','Snapshot label')} placeholder={t('Название снимка','Snapshot label')} value={snapshotLabel} maxLength={160} onChange={event=>setSnapshotLabel(event.target.value)}/><button className="accent" disabled={!snapshotLabel.trim()||switching} onClick={()=>guard(async()=>{await call('snapshots:create',snapshotLabel);setSnapshotLabel('');await loadSnapshots();})}>{t('Создать','Create')}</button></div>
      {!snapshotList.length&&<p>{t('Снимков пока нет.','No snapshots yet.')}</p>}
      {snapshotList.map(snapshot=><div className="row" key={snapshot.id}><span title={new Date(snapshot.created).toLocaleString()}>{snapshot.label} · {snapshot.files} {t('файлов','files')}</span><button disabled={busy||switching} onClick={()=>guard(async()=>{if(await call<boolean>('snapshots:restore',snapshot.id)){await loadSnapshots();await loadFiles(folder);}})}>{t('Восстановить','Restore')}</button><button disabled={busy||switching} onClick={()=>guard(async()=>{if(await call<boolean>('snapshots:delete',snapshot.id))await loadSnapshots();})}>{t('Удалить','Delete')}</button></div>)}
    </section></div>}
    {commandOpen&&<div className="overlay"><form className="dialog" onSubmit={event=>{
      event.preventDefault();
      if(commandRunning||!command.trim())return;
      guard(async()=>{
        setCommandRunning(true);setCommandOutput('');setCommandResult(undefined);
        try{setCommandResult(await call<typeof commandResult>('commands:run',command));}
        finally{setCommandRunning(false);}
      });
    }}><h2>{t('Команды проекта','Project commands')}</h2><p>{root}</p>
      <p>{t('PowerShell запускается с правами приложения. Запускайте команды из проектов, которым доверяете.','PowerShell runs with the app permissions. Run commands from projects you trust.')}</p>
      <input aria-label={t('Команда PowerShell','PowerShell command')} placeholder="npm test" value={command} maxLength={8000} disabled={commandRunning} onChange={event=>setCommand(event.target.value)}/>
      <pre style={{maxHeight:'40vh',overflow:'auto',whiteSpace:'pre-wrap'}}>{commandOutput}</pre>
      {commandResult&&<p>{commandResult.cancelled?t('Выполнение остановлено','Execution stopped'):t('Код завершения','Exit code')+' · '+commandResult.code}</p>}
      {status&&<p role="alert">{status}</p>}
      <div className="row"><button type="button" disabled={commandRunning} onClick={()=>setCommandOpen(false)}>{t('Закрыть','Close')}</button>
      {commandRunning?<button type="button" onClick={()=>guard(()=>call('commands:stop'))}>{t('Остановить','Stop')}</button>:
        <button className="accent" disabled={!command.trim()}>{t('Запустить','Run')}</button>}</div>
    </form></div>}
    {approval&&<div className="overlay"><section className="dialog"><h2>{approval.preview?t('Подтвердить изменение','Approve change'):t('Подтвердить команду','Approve command')}</h2><p>{approval.name}{approval.path&&' · '+approval.path}</p>{approval.preview?<DiffEditor height="min(48vh, 420px)" original={approval.preview.before ?? ''} modified={approval.preview.after} theme={light?'vs':'vs-dark'} options={{readOnly:true,originalEditable:false,renderSideBySide:false,automaticLayout:true}}/>:<pre>{JSON.stringify(approval.args,null,2)}</pre>}<div className="row">{[false,true].map(allow=><button key={String(allow)} className={allow?'accent':''} onClick={()=>guard(async()=>{await call('agent:approve',approval.id,allow);setApproval(current=>current?.id===approval.id?undefined:current);})}>{allow?t('Разрешить','Allow'):t('Отклонить','Deny')}</button>)}</div></section></div>}
    {gitResult&&<div className="overlay"><section className="dialog"><div className="row"><h2>{gitResult.title}</h2><button disabled={gitPending} onClick={()=>{setGitResult(undefined);setGitMessage('');}}>×</button></div>
      <pre style={{maxHeight:'40vh',overflow:'auto'}}>{gitResult.content||t('Изменений нет','No changes')}</pre>
      {status&&<p role="alert">{status}</p>}
      <div className="row">
        <button disabled={busy||gitPending} onClick={()=>applyGit('stage',t('Добавить все изменения выбранной папки в индекс?','Stage all changes in the selected folder?'))}>{t('В индекс','Stage')}</button>
        <button disabled={busy||gitPending} onClick={()=>applyGit('unstage',t('Убрать изменения выбранной папки из индекса?','Unstage changes in the selected folder?'))}>{t('Из индекса','Unstage')}</button>
      </div><div className="row">
        <input aria-label={t('Сообщение коммита','Commit message')} placeholder={t('Сообщение коммита','Commit message')} value={gitMessage} maxLength={2000} disabled={gitPending} onChange={event=>setGitMessage(event.target.value)}/>
        <button disabled={busy||gitPending||!gitMessage.trim()} onClick={()=>applyGit('commit',t('Создать коммит из всего индекса репозитория?','Commit the entire repository index?'))}>{t('Коммит','Commit')}</button>
      </div></section></div>}
    {ollama&&<div className="overlay"><section className="dialog"><div className="row"><h2>Ollama</h2><button onClick={()=>setOllama(false)}>×</button></div>
    <div className="row"><input aria-label={t('Сервер','Server')} value={ollamaBase} onChange={e=>{setOllamaBase(e.target.value);setOllamaModels(undefined);}}/><button onClick={()=>guard(reloadOllama)}>{t('Подключиться','Connect')}</button></div>
    {ollamaModels&&<p>{t('Сервер подключён','Connected')} · {ollamaModels.length}</p>}
    <div className="row"><input aria-label={t('Имя модели','Model name')} value={ollamaName} onChange={e=>setOllamaName(e.target.value)}/>
    {pulling?<button onClick={()=>guard(()=>call('ollama:stop'))}>{t('Отменить загрузку','Cancel pull')}</button>:<button disabled={!ollamaName.trim()} onClick={()=>guard(async()=>{setPulling(true);try{await call('ollama:pull',ollamaBase,ollamaName);await reloadOllama();}finally{setPulling(false);}})}>{t('Скачать','Pull')}</button>}</div>
    {ollamaModels?.map(model=><div className="row" key={model.name}><strong>{model.name}</strong><small>{(model.size/1e9).toFixed(2)} GB</small>
    <button onClick={()=>{setOllama(false);setSettings({...empty,name:'Ollama',url:ollamaBase.replace(/\/(?:v1|api)\/?$/,'').replace(/\/+$/,'')+'/v1',model:model.name,tools:false});}}>{t('Создать профиль','Create profile')}</button>
    <button onClick={()=>guard(async()=>{if(await call('ollama:delete',ollamaBase,model.name))await reloadOllama();})}>{t('Удалить','Delete')}</button></div>)}
    {status&&<p role="status">{status}</p>}</section></div>}
    {updateOpen&&<div className="overlay"><section className="dialog"><div className="row"><h2>{t('Обновления','Updates')}</h2><button onClick={()=>setUpdateOpen(false)}>×</button></div>
      <label>{t('HTTPS feed URL','HTTPS feed URL')}<input value={updateFeed} maxLength={2048} onChange={e=>setUpdateFeed(e.target.value)} placeholder="https://example.com/nexus-update.json"/></label>
      <div className="row"><button onClick={()=>guard(async()=>{setUpdateFeed(await call<string>('updates:saveFeed',updateFeed));setUpdateStatus(t('Адрес сохранён','Feed saved'));})}>{t('Сохранить адрес','Save feed')}</button><button className="accent" onClick={()=>guard(async()=>{const result=await call<UpdateManifest>('updates:check',updateFeed);setUpdateManifest(result);setUpdateStatus(result.available?t('Доступна новая версия','New version available'):t('Установлена последняя версия','Already up to date'));})}>{t('Проверить','Check')}</button></div>
      {updateManifest&&<><p>{updateManifest.available?t('Версия','Version')+' '+updateManifest.version:t('Обновлений нет','No update')} · {updateManifest.notes}</p>{updateManifest.available&&<div className="row"><button disabled={updateDownloading} onClick={()=>guard(async()=>{if(!confirm(t('Скачать установщик обновления?','Download the update installer?')))return;setUpdateDownloading(true);try{const file=await call<string>('updates:download',updateManifest);setUpdateStatus(t('Скачано в ','Downloaded to ')+file);}finally{setUpdateDownloading(false);}})}>{updateDownloading?t('Загрузка…','Downloading…'):t('Скачать установщик','Download installer')}</button></div>}</>}
      {updateStatus&&<p role="status">{updateStatus}</p>}
      <small>{t('Файл только скачивается и проверяется SHA-256; запуск и установка остаются ручным действием.','The file is only downloaded and SHA-256 verified; launching and installing remain manual.')}</small>
    </section></div>}
    {mcpOpen&&<div className="overlay"><section className="dialog settings"><div className="row"><h2>MCP</h2><button onClick={()=>setMcpOpen(false)}>×</button></div>
      <p>{t('Серверы MCP запускаются только после явного подключения. Ключи окружения не показываются в списке.','MCP servers start only after an explicit connection. Environment values are hidden from the list.')}</p>
      <form onSubmit={event=>{event.preventDefault();guard(async()=>{
        const args=JSON.parse(mcpDraft.args||'[]');const env=JSON.parse(mcpDraft.env||'{}');
        await call('mcp:save',{name:mcpDraft.name,transport:mcpDraft.transport,command:mcpDraft.command,args,endpoint:mcpDraft.endpoint,env,enabled:true});
        setMcpDraft({name:'',transport:'stdio',command:'',args:'[]',endpoint:'',env:'{}'});await loadMcp();
      });}}>
        <div className="form"><label>{t('Название','Name')}<input value={mcpDraft.name} required maxLength={160} onChange={e=>setMcpDraft({...mcpDraft,name:e.target.value})}/></label>
        <label>{t('Транспорт','Transport')}<select value={mcpDraft.transport} onChange={e=>setMcpDraft({...mcpDraft,transport:e.target.value})}><option value="stdio">stdio</option><option value="http">HTTP</option></select></label>
        {mcpDraft.transport==='stdio'?<><label>Command<input value={mcpDraft.command} required maxLength={1024} onChange={e=>setMcpDraft({...mcpDraft,command:e.target.value})}/></label><label>Arguments JSON<input value={mcpDraft.args} onChange={e=>setMcpDraft({...mcpDraft,args:e.target.value})}/></label></>:<label>HTTPS endpoint<input value={mcpDraft.endpoint} required maxLength={2048} onChange={e=>setMcpDraft({...mcpDraft,endpoint:e.target.value})}/></label>}
        <label>Environment JSON<textarea value={mcpDraft.env} onChange={e=>setMcpDraft({...mcpDraft,env:e.target.value})}/></label></div>
        <div className="row"><button type="submit" className="accent">{t('Сохранить сервер','Save server')}</button></div>
      </form>
      {!mcpServers.length&&<p>{t('Серверы ещё не добавлены.','No servers configured.')}</p>}
      {mcpServers.map(server=><div className="row" key={server.id}><span><strong>{server.name}</strong> · {server.transport} · {server.connected?t('подключён','connected'):t('не подключён','disconnected')}{server.error&&' · '+server.error}<br/><small>{server.tools.join(', ')}</small></span><button onClick={()=>guard(async()=>{await call(server.connected?'mcp:disconnect':'mcp:connect',server.id);await loadMcp();})}>{server.connected?t('Отключить','Disconnect'):t('Подключить','Connect')}</button><button onClick={()=>guard(async()=>{await call('mcp:remove',server.id);await loadMcp();})}>{t('Удалить','Remove')}</button></div>)}
    </section></div>}
    {settings&&<div className="overlay"><section className="dialog settings"><div className="row"><h2>{t('Настройки','Settings')}</h2><button onClick={()=>setSettings(undefined)}>×</button></div>
    <div className="row"><button onClick={()=>{setSettings({...empty});setModels([]);}}>{t('Новый профиль','New profile')}</button><button onClick={()=>{setSettings({...empty,name:'Ollama',url:'http://127.0.0.1:11434/v1',tools:false});setModels([]);}}>{t('Профиль Ollama','Ollama profile')}</button></div>
    <div className="form">
    {([['name',t('Название','Name')],['url','Base URL'],['proxy',t('Прокси URL (необязательно)','Proxy URL (optional)')],['model',t('Модель','Model')],['key','API Key'],['chatEndpoint','Chat endpoint'],['modelsEndpoint','Models endpoint'],['tokens','Max tokens'],['timeout','Timeout (ms)'],['inputPrice',t('Вход, USD / 1 млн токенов','Input USD / 1M tokens')],['outputPrice',t('Выход, USD / 1 млн токенов','Output USD / 1M tokens')],['spendLimit',t('Лимит учтённых расходов, USD','Recorded spending limit, USD')]] as const).map(([key,label])=><label key={key}>{label}<input autoComplete="off" type={key==='key'?'password':key==='timeout'||key==='tokens'?'number':'text'} value={settings[key]??''} onChange={e=>setSettings({...settings,[key]:e.target.value})}/></label>)}
    <label>{t('Протокол','Protocol')}<select value={settings.protocol} onChange={e=>setSettings({...settings,protocol:e.target.value})}><option value="compatible">OpenAI-compatible</option><option value="anthropic">Anthropic</option><option value="responses">OpenAI Responses</option></select></label>
    <label className="checkbox"><input type="checkbox" checked={settings.tools} onChange={e=>setSettings({...settings,tools:e.target.checked})}/> Tool calling</label>
    <label className="checkbox"><input type="checkbox" checked={settings.browser===true} disabled={!capabilities?.browser.playwright} onChange={e=>setSettings({...settings,browser:e.target.checked})}/> Browser (Playwright){!capabilities?.browser.playwright&&' · unavailable'}</label>
    <label className="checkbox"><input type="checkbox" checked={settings.desktop===true} disabled={!capabilities?.desktop.screenshot} onChange={e=>setSettings({...settings,desktop:e.target.checked})}/> Desktop screenshot permission</label>
    <label className="checkbox"><input type="checkbox" checked={settings.mcp===true} onChange={e=>setSettings({...settings,mcp:e.target.checked})}/> MCP tools permission</label></div>
    {models.length>0&&<select aria-label={t('Доступные модели','Available models')} value={settings.model} onChange={e=>setSettings({...settings,model:e.target.value})}><option value="">{t('Выберите модель','Choose model')}</option>{models.map(m=><option key={m}>{m}</option>)}</select>}
    <div className="row"><button onClick={()=>guard(async()=>setModels(await call<string[]>('profiles:models',settings)))}>{t('Список моделей','List models')}</button>
    <button onClick={()=>guard(async()=>{const result=await call<{content:string}>('profiles:test',settings);setStatus(result.content);})}>{t('Проверить','Test')}</button>
    <button className="accent" onClick={()=>guard(async()=>{const next=await call<Profile[]>('profiles:save',settings);setProfiles(next);setProfile(next.at(-1)?.id||'');setSettings(undefined);})}>{t('Сохранить профиль','Save profile')}</button></div>
    <div className="row">
      <button onClick={()=>guard(async()=>{
        if(await call<boolean>('profiles:export'))setStatus(t('Профили экспортированы без ключей','Profiles exported without keys'));
      })}>{t('Экспорт профилей','Export profiles')}</button>
      <button onClick={()=>guard(async()=>{
        const result=await call<{profiles:Profile[];count:number}|null>('profiles:import');
        if(!result)return;
        setProfiles(result.profiles);
        setProfile(current=>current||result.profiles[0]?.id||'');
        setStatus(t('Импортировано профилей','Profiles imported')+' · '+result.count);
      })}>{t('Импорт профилей','Import profiles')}</button>
    </div>
    {status&&<p role="status">{status}</p>}
    <div className="row"><button onClick={()=>{localStorage.setItem('theme',light?'dark':'light');setLight(!light);}}>{light?t('Тёмная тема','Dark theme'):t('Светлая тема','Light theme')}</button>
    <button onClick={()=>{localStorage.setItem('language',english?'ru':'en');setEnglish(!english);}}>{english?'Русский':'English'}</button>
    <select aria-label={t('Масштаб','Zoom')} value={zoom} onChange={e=>{setZoom(Number(e.target.value));localStorage.setItem('zoom',e.target.value);}}>{[80,90,100,110,125].map(n=><option key={n} value={n}>{n}%</option>)}</select></div>
    </section></div>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
