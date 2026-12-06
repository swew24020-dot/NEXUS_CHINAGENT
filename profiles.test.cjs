const {test}=require('node:test');
const assert=require('node:assert/strict');
const {serialize,parse,merge,MAX_BYTES}=require('./profiles.cjs');
const profile={name:'Local',url:'http://127.0.0.1:11434/v1',protocol:'compatible',model:'qwen',
  tools:false,tokens:4096,timeout:60000};

test('profile export omits secrets and import preserves local identities',()=>{
  const serialized=serialize([{...profile,id:'old',key:'hidden',authorization:'hidden'}]);
  assert.doesNotMatch(serialized,/hidden|authorization|"id"/);
  const incoming=parse(serialized);
  assert.deepEqual(incoming,[profile]);
  const local={...profile,name:'Existing',id:'original'};
  const supplied=parse(JSON.stringify({version:1,profiles:[{...profile,id:'original',key:'hidden'}]}));
  const imported=merge([local],supplied);
  assert.equal(imported.count,1);
  assert.deepEqual(imported.profiles[0],local);
  assert.notEqual(imported.profiles[1].id,local.id);
  assert.equal(imported.profiles[1].key,undefined);
  assert.equal(merge(imported.profiles,incoming).count,0);
});
test('profile transfer rejects credential-bearing URLs and invalid formats',()=>{
  for(const url of ['https://user:secret@example.com','https://example.com?key=secret','https://example.com#secret'])
    assert.throws(()=>serialize([{...profile,url}]),/Remove credentials/);
  assert.throws(()=>parse(JSON.stringify({version:1,profiles:[{...profile,chatEndpoint:'http://example.com/chat'}]})));
  assert.throws(()=>parse(JSON.stringify({version:2,profiles:[]})));
  assert.throws(()=>parse(' '.repeat(MAX_BYTES+1)),/512 KB/);
});
test('profile transfer preserves Responses protocol',()=>{
  const responses={...profile,protocol:'responses',url:'https://api.example/v1',model:'gpt-6-astra'};
  assert.equal(parse(serialize([responses]))[0].protocol,'responses');
});

test('configured prices are portable and estimate reported usage',()=>{
  const {estimate,prices}=require('./profiles.cjs');
  const config=parse(serialize([{...profile,inputPrice:'2.5',outputPrice:'10'}]))[0];
  assert.equal(estimate(config,{input:20000,output:5000}),0.1);
  assert.equal(estimate(profile,{input:20000,output:5000}),null);
  assert.equal(estimate(prices({inputPrice:0,outputPrice:0}),{input:10,output:20}),0);
  assert.throws(()=>prices({inputPrice:-1}));
});

test('profile limit requires prices and blocks at the recorded threshold',()=>{
  const {prices,checkBudget}=require('./profiles.cjs');
  assert.throws(()=>prices({spendLimit:'0.25'}),/both token prices/);
  const configured=prices({inputPrice:1,outputPrice:2,spendLimit:'0.25'});
  assert.doesNotThrow(()=>checkBudget(configured,0.249));
  assert.throws(()=>checkBudget(configured,0.25),/limit reached/);
  assert.throws(()=>checkBudget({...configured,spendLimit:0},0),/limit reached/);
  assert.doesNotThrow(()=>checkBudget({},100));
});
test('proxy URL is portable without embedded credentials',()=>{
  const {proxyUrl}=require('./profiles.cjs');
  assert.equal(proxyUrl('http://127.0.0.1:8080'),'http://127.0.0.1:8080/');
  assert.throws(()=>proxyUrl('https://user:secret@example.com'),/without credentials/);
  assert.throws(()=>proxyUrl('http://proxy.example/?token=secret'),/without credentials/);
  const exported=serialize([{...profile,proxy:'http://127.0.0.1:8080'}]);
  assert.equal(parse(exported)[0].proxy,'http://127.0.0.1:8080/');
});
