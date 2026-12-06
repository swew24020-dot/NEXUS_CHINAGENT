const fs=require('node:fs/promises');
const path=require('node:path');

const MAX_ATTACHMENTS=4;
const MAX_ATTACHMENT_BYTES=8*1024*1024;
const IMAGE_TYPES=new Map([['.png','image/png'],['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.webp','image/webp'],['.gif','image/gif']]);
const TEXT_TYPES=new Map([['.txt','text/plain'],['.md','text/markdown'],['.json','application/json'],['.js','text/javascript'],['.ts','text/typescript'],['.tsx','text/typescript'],['.py','text/x-python'],['.css','text/css'],['.html','text/html'],['.xml','application/xml'],['.yml','text/yaml'],['.yaml','text/yaml']]);

function normalize(input){
  if(input===undefined)return [];
  if(!Array.isArray(input) || input.length>MAX_ATTACHMENTS)throw new Error('Слишком много вложений');
  let total=0;
  return input.map(item=>{
    if(!item || typeof item!=='object' || typeof item.name!=='string' || item.name.length>240 || typeof item.mime!=='string')throw new Error('Некорректное вложение');
    if(item.kind==='image'){
      if(!IMAGE_TYPES.has(path.extname(item.name).toLowerCase()) || !/^[-\w.+/]+$/.test(item.mime) || typeof item.data!=='string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.data))throw new Error('Некорректное изображение');
      const bytes=Math.floor(item.data.length*3/4);if(bytes>MAX_ATTACHMENT_BYTES)throw new Error('Изображение слишком большое');total+=bytes;
      return {kind:'image',name:item.name,mime:item.mime,data:item.data};
    }
    if(item.kind==='text' && typeof item.text==='string' && item.text.length<=MAX_ATTACHMENT_BYTES){total+=Buffer.byteLength(item.text);return {kind:'text',name:item.name,mime:item.mime,text:item.text};}
    throw new Error('Некорректное текстовое вложение');
  }).filter(()=>{if(total>MAX_ATTACHMENT_BYTES*2)throw new Error('Объём вложений слишком большой');return true;});
}

function encodeMessage(text,items){return items?.length ? JSON.stringify({__nexus:'attachments',text,attachments:items}) : text;}

async function choose(dialog,window){
  const result=await dialog.showOpenDialog(window,{title:'Добавить вложения',properties:['openFile','multiSelections'],filters:[{name:'Images and text',extensions:['png','jpg','jpeg','webp','gif','txt','md','json','js','ts','tsx','py','css','html','xml','yml','yaml']} ]});
  if(result.canceled)return [];
  if(result.filePaths.length>MAX_ATTACHMENTS)throw new Error('Можно выбрать не более четырёх вложений');
  let total=0;const selected=[];
  for(const file of result.filePaths){
    const stat=await fs.stat(file);if(!stat.isFile() || stat.size>MAX_ATTACHMENT_BYTES)throw new Error('Вложение слишком большое');
    const ext=path.extname(file).toLowerCase();const image=IMAGE_TYPES.get(ext);const text=TEXT_TYPES.get(ext);if(!image&&!text)throw new Error('Тип вложения не поддерживается');
    const buffer=await fs.readFile(file);total+=buffer.length;if(total>MAX_ATTACHMENT_BYTES*2)throw new Error('Объём вложений слишком большой');
    selected.push(image?{kind:'image',name:path.basename(file),mime:image,data:buffer.toString('base64')}:{kind:'text',name:path.basename(file),mime:text,text:buffer.toString('utf8')});
  }
  return selected;
}

module.exports={MAX_ATTACHMENTS,MAX_ATTACHMENT_BYTES,IMAGE_TYPES,TEXT_TYPES,normalize,encodeMessage,choose};
