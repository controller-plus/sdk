import test from 'node:test';import assert from 'node:assert/strict';
import {surface,column,row,lcd,keys,normalizeSurface,surfaceFit,layoutSurface,keyGrid} from '../src/surface.mjs';
const deck=surface({id:'deck/readable',root:column([
 lcd({size:70,title:'Streaming deck',text:'Scenes'}),
 row([keys([{id:'prev',icon:'left',event:'prev'}],{size:52,shape:'paddle'}),keys(Array.from({length:15},(_,i)=>({id:'key-'+i,label:'Mute microphone',icon:'mic',event:'key'})),{columns:5,shape:'screen'}),keys([{id:'next',icon:'right',event:'next'}],{size:52,shape:'paddle'})])
])});
test('deck keys keep the spare height instead of giving it to the LCD',()=>{
 for(const [width,height,minimum]of[[667,375,64],[1376,1032,100]]){
  const fit=surfaceFit(width,height),layout=layoutSurface(normalizeSurface(deck.surface),fit),tray=layout.parts.find(p=>p.node.type==='keys'&&p.node.keys.length===15);
  const key=keyGrid(tray.node,tray.rect)[0].rect;
  assert.ok(key[2]*fit.scale>=minimum,`${width}: key is ${key[2]*fit.scale}px`);
  assert.ok(layout.parts.find(p=>p.node.type==='lcd').rect[3]*fit.scale<height*.3);
 }
});
