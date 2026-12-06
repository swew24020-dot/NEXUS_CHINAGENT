const {spawn}=require('node:child_process');
const path=require('node:path');

const SAFE_COMMAND = /^[\w./:@%+,-]+(?:\s+[\w./:@%+,-]+)*$/;

function childEnvironment() {
  const allowed = new Set(['PATH','Path','PATHEXT','SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH','APPDATA','LOCALAPPDATA','PROGRAMDATA','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)','COMSPEC','PSModulePath','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','CI','GIT_TERMINAL_PROMPT','NPM_CONFIG_UPDATE_NOTIFIER']);
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.has(name)));
}

function runCommand(cwd,command,signal,onOutput,{safe=false}={}){
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    if(typeof command!=='string' || !command.trim() || command.length>8000) return reject(new Error('Invalid command'));
    if(safe && (!SAFE_COMMAND.test(command.trim()) || command.includes('..'))) return reject(new Error('Agent command contains a blocked shell operator or path'));
    const system=path.join(process.env.SystemRoot || 'C:\\Windows','System32');
    const powershell=path.join(system,'WindowsPowerShell','v1.0','powershell.exe');
    const wrapper="$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n"+command+"\nif ($?) { exit 0 } else { exit 1 }";
    const child=spawn(powershell,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(wrapper,'utf16le').toString('base64')],
      {cwd,env:childEnvironment(),windowsHide:true,stdio:['ignore','pipe','pipe']});
    let remaining=150000;
    let cancelled=false;
    const stop=()=>{
      if(cancelled || child.exitCode!==null || !child.pid)return;
      cancelled=true;
      const killer=spawn(path.join(system,'taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
      killer.on('error',()=>child.kill());
      killer.on('exit',code=>{if(code!==0 && child.exitCode===null)child.kill();});
    };
    const timer=setTimeout(stop,300000);
    signal.addEventListener('abort',stop,{once:true});
    const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',stop);};
    for(const output of [child.stdout,child.stderr]){
      output.setEncoding('utf8');
      output.on('data',chunk=>{
        if(remaining<=0)return;
        onOutput(chunk.slice(0,remaining));
        remaining-=chunk.length;
        if(remaining<=0)onOutput('\n[Output limit reached]\n');
      });
    }
    child.once('error',error=>{cleanup();reject(error);});
    child.once('close',code=>{cleanup();resolve({code,cancelled});});
  });
}

module.exports={runCommand};
