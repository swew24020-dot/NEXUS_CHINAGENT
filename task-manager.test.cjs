const {test}=require('node:test');
const assert=require('node:assert/strict');
const {TaskManager}=require('./task-manager.cjs');

const task=(id,workspace,mutating=false,session=id)=>({id,workspace,mutating,session,controller:new AbortController()});

test('task manager isolates mutating tasks by workspace',()=>{
  const manager=new TaskManager();
  manager.add(task('one','a',true));
  assert.equal(manager.canStart('a',true),false);
  assert.equal(manager.canStart('a',false),true);
  assert.equal(manager.canStart('b',true),true);
  manager.add(task('read','a',false));
  assert.equal(manager.values().length,2);
  assert.equal(manager.stop('read'),true);
  assert.equal(manager.get('read').controller.signal.aborted,true);
  manager.remove('read');
  assert.equal(manager.get('read'),undefined);
});

test('task manager stops only the requested session or all tasks',()=>{
  const manager=new TaskManager();
  manager.add(task('one','a',true,'same'));
  manager.add(task('two','b',true,'same'));
  manager.add(task('three','c',false,'other'));
  assert.equal(manager.stopSession('same'),2);
  assert.equal(manager.get('one').controller.signal.aborted,true);
  assert.equal(manager.get('two').controller.signal.aborted,true);
  assert.equal(manager.get('three').controller.signal.aborted,false);
  manager.stopAll();
  assert.equal(manager.get('three').controller.signal.aborted,true);
});
