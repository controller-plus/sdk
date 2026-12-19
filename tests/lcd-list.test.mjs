import test from 'node:test';
import assert from 'node:assert/strict';
import {consoleRows} from '../web/console-menu.mjs';

test('the small-phone LCD always fits four readable rows',()=>{
  const rows=Array.from({length:14},(_,i)=>({title:'Choice '+i,value:'On'}));
  const l={lcd:[0,0,420,230],screen:{scale:1}};
  assert.ok(consoleRows(l,rows,0).visible>=4);
});

test('position includes section headers while navigation counts only controls',async()=>{
  const {menuStep}=await import('../web/console-menu.mjs');
  const rows=Array.from({length:24},(_,i)=>({title:'Choice '+i,value:'On',section:['PLAY','LOOK','FEEL','CONNECTION','ABOUT'][Math.min(4,Math.floor(i/5))]}));
  assert.equal(menuStep(0,-1,rows.length),23);assert.equal(menuStep(23,1,rows.length),0);
  for(const height of [230,320,700])for(let cursor=0;cursor<rows.length;cursor++){
    const g=consoleRows({lcd:[0,0,420,height],screen:{scale:1}},rows,cursor);
    assert.ok(g.items.some(i=>i.index===cursor));
    assert.ok(g.items.filter(i=>i.row).every(i=>i.index>=g.scroll));
    assert.ok(g.items.filter(i=>i.heading).every(i=>!i.row));
    if(cursor<rows.length-3)assert.ok(g.visible>=4);
  }
});

test('a QR link carries the game name without changing its connection credentials',async()=>{
 const {joinURL,parseJoinURL}=await import('../src/protocol.mjs');
 const plain=joinURL('http://127.0.0.1:49471','VOYAGER','local-test-invitation-0000');
 const named=joinURL('http://127.0.0.1:49471','VOYAGER','local-test-invitation-0000',{name:'VOYAGER'});
 assert.equal(new URLSearchParams(new URL(named).hash.slice(1)).get('name'),'VOYAGER');
 assert.deepEqual(parseJoinURL(named),parseJoinURL(plain));
});
