const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalize,encodeMessage,MAX_ATTACHMENT_BYTES}=require('./attachments.cjs');

test('attachments validate image/text payloads and preserve a model envelope',()=>{
  const items=normalize([{kind:'image',name:'screen.png',mime:'image/png',data:'AA=='},{kind:'text',name:'notes.md',mime:'text/markdown',text:'# notes'}]);
  assert.equal(items.length,2);
  const envelope=JSON.parse(encodeMessage('Review these',items));
  assert.equal(envelope.__nexus,'attachments');
  assert.equal(envelope.attachments[1].text,'# notes');
  assert.deepEqual(normalize(undefined),[]);
});

test('attachments reject unsafe types, invalid base64 and oversize text',()=>{
  assert.throws(()=>normalize([{kind:'image',name:'script.exe',mime:'image/png',data:'AA=='}]));
  assert.throws(()=>normalize([{kind:'image',name:'screen.png',mime:'image/png',data:'not base64'}]));
  assert.throws(()=>normalize([{kind:'text',name:'notes.txt',mime:'text/plain',text:'x'.repeat(MAX_ATTACHMENT_BYTES+1)}]));
  assert.throws(()=>normalize(Array.from({length:5},(_,index)=>({kind:'text',name:`${index}.txt`,mime:'text/plain',text:'x'}))));
});
