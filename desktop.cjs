const MAX_SCREENSHOT=8_000_000;
let nut;
function loadNut(){
  if(nut!==undefined)return nut;
  try{nut=require('@nut-tree/nut-js');}catch{nut=null;}
  return nut;
}
function coordinate(value,name){if(!Number.isInteger(value) || value<0 || value>10000)throw new Error('Invalid desktop '+name);return value;}

class DesktopService {
  capabilities(){return {screenshot:true,control:!!loadNut(),operations:['screenshot',...(loadNut()?['click','type','key']:[])]};}
  async screenshot(){
    const {desktopCapturer}=require('electron');
    const sources=await desktopCapturer.getSources({types:['screen','window'],thumbnailSize:{width:1600,height:1000}});
    return {screens:sources.slice(0,12).map(source=>{
      const image=source.thumbnail.toPNG();
      if(image.length>MAX_SCREENSHOT)throw new Error('Desktop screenshot exceeds size limit');
      return {id:source.id,name:source.name,mimeType:'image/png',data:image.toString('base64')};
    })};
  }
  async click(x,y){
    const api=loadNut();if(!api)throw new Error('Desktop control is unavailable; install @nut-tree/nut-js');
    coordinate(x,'x');coordinate(y,'y');await api.mouse.setPosition(new api.Point(x,y));await api.mouse.click(api.Button.LEFT);return {ok:true};
  }
  async type(text){
    const api=loadNut();if(!api)throw new Error('Desktop control is unavailable; install @nut-tree/nut-js');
    if(typeof text!=='string' || text.length>20_000)throw new Error('Invalid desktop text');await api.keyboard.type(text);return {ok:true};
  }
  async key(key){
    const api=loadNut();if(!api)throw new Error('Desktop control is unavailable; install @nut-tree/nut-js');
    if(typeof key!=='string' || !/^[A-Za-z0-9_]+$/.test(key) || key.length>32 || !api.Key[key])throw new Error('Invalid desktop key');await api.keyboard.pressKey(api.Key[key]);return {ok:true};
  }
}

module.exports={MAX_SCREENSHOT,DesktopService};
