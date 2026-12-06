const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('nexus',{
  call:(channel,...args)=>ipcRenderer.invoke(channel,...args),
  events:(listener)=>{ const receive=(_event,data)=>listener(data); ipcRenderer.on('activity',receive); return ()=>ipcRenderer.removeListener('activity',receive); }
});