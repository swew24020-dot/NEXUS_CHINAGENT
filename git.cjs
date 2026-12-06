const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const workspace=require('./workspace.cjs');
const path=require('node:path');
const {existsSync}=require('node:fs');
const git=promisify(execFile);

const actions={
  status:['status','--short','--untracked-files=normal','--ignore-submodules=all'],
  diff:['diff','--no-ext-diff','--no-textconv','--ignore-submodules=all','--relative'],
  staged:['diff','--cached','--no-ext-diff','--no-textconv','--ignore-submodules=all','--relative'],
};

async function executor(root, signal){
  const directory=await workspace.resolve(root,'');
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.toUpperCase().startsWith('GIT_')));
  env.GIT_OPTIONAL_LOCKS='0';
  env.GIT_TERMINAL_PROMPT='0';
  const binary=process.platform==='win32'
    ? [process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean)
      .map(dir=>path.join(dir,'Git','cmd','git.exe')).find(existsSync)
    : '/usr/bin/git';
  if(!binary)throw new Error('Git for Windows не найден в Program Files');
  const options={cwd:directory,env,signal,timeout:8000,maxBuffer:512000,windowsHide:true};
  const base=['--no-pager','-c','core.fsmonitor=false','-c','core.hooksPath='+ (process.platform==='win32'?'NUL':'/dev/null')];
  const {stdout:keys}=await git(binary,[...base,'config','--null','--name-only','--list'],options);
  const filters=new Set();
  for(const key of keys.split(String.fromCharCode(0))){
    const filter=/^(filter\..+)\.(clean|smudge|process|required)$/.exec(key);
    if(filter)filters.add(filter[1]);
  }
  const disabled=[...filters].flatMap(name=>['-c',name+'.clean=','-c',name+'.smudge=','-c',name+'.process=','-c',name+'.required=false']);
  return async args=>(await git(binary,[...base,...disabled,...args],options)).stdout;
}

async function inspect(root,action,signal){
  if(!Object.hasOwn(actions,action))throw new Error('Unknown Git action');
  const execute=await executor(root,signal);
  return execute([...actions[action],'--','.']);
}

async function changeIndex(root,action,message){
  if(!['stage','unstage','commit'].includes(action))throw new Error('Unknown Git action');
  if(action==='commit'&&(typeof message!=='string'||!message.trim()||message.length>2000)){
    throw new Error('Enter a commit message');
  }
  const execute=await executor(root);
  if(action==='commit'){
    if((await execute(['rev-parse','--show-prefix'])).trim())throw new Error('Open the repository root to commit staged changes');
    return execute(['-c','commit.gpgSign=false','commit','--no-verify','--no-gpg-sign','-m',message.trim()]);
  }
  if(action==='stage')return execute(['add','-A','--','.']);
  return execute(['reset','--quiet','--','.']);
}

module.exports={inspect,changeIndex};
