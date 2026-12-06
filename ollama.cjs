const {endpoint}=require('./providers.cjs');
const local='http://127.0.0.1:11434';
function address(base, operation){
  const url=endpoint({url:base || local,chatEndpoint:base || local},'chat');
  url.pathname=url.pathname.replace(/\/(?:v1|api)\/?$/, '').replace(/\/+$/, '')+'/api/'+operation;
  url.search='';
  url.hash='';
  return url;
}
async function request(base,operation,model,signal){
  const method={tags:'GET',pull:'POST',delete:'DELETE'}[operation];
  if(!method|| (method!=='GET' && (typeof model!=='string'||!model.trim()||model.length>256))) throw new Error('Укажите имя модели');
  const result=await fetch(address(base,operation),{
    method,redirect:'error',signal:signal||AbortSignal.timeout(5000),
    ...(method==='GET'?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify({model,stream:false})}),
  });
  if(!result.ok)throw new Error('Ollama HTTP '+result.status);
  if(operation==='delete')return;
  const body=await result.json();
  if(body.error)throw new Error(body.error);
  if(operation==='tags')return body.models.map(({name,size})=>({name,size}));
  if(body.status!=='success')throw new Error('Ollama не подтвердил загрузку модели');
}
module.exports={request};