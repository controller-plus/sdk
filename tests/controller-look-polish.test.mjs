import test from 'node:test';
import assert from 'node:assert/strict';
import { surfaceFit, layoutSurface, normalizeSurface, keyGrid, keyboardGrid } from '../src/surface.mjs';
import { keyRows, LAYOUTS } from '../src/keyboards.mjs';
import * as ink from '../examples/games/drawing.mjs';
import * as vault from '../examples/games/heist.mjs';
import { desktopSurface, desktopEvent } from '../web/desktop.mjs';
import { paintLCDNotice, LCD_PAGE_MS } from '../web/lcd-text.mjs';

const sizes=[[320,568],[390,844],[430,932],[768,1024]].flatMap(([w,h])=>[[w,h],[h,w]]);
const inside=([x,y,w,h],[a,b,c,d])=>x>=a-1e-6&&y>=b-1e-6&&x+w<=a+c+1e-6&&y+h<=b+d+1e-6;
const overlap=([a,b,c,d],[x,y,w,h])=>a<x+w-1e-6&&x<a+c-1e-6&&b<y+h-1e-6&&y<b+d-1e-6;
const roster=[{id:'p1',name:'Ada'},{id:'p2',name:'Ben'}],drawing=ink.create(roster,7),heist=vault.create(roster,7);
const views=[...roster.map(p=>ink.view(drawing,p.id)),vault.view(heist,'p1'),desktopSurface({title:'Your computer'}),desktopSurface({textInput:false})];

// The widest and the tallest a key of each shape may be, width and height as a ratio (29 Dec 2026).
// The one key that matters fills its tray. Every other key keeps the proportions of a real one.
const shapeOf=(node,count)=>({round:[1,1],screen:[1.75,1.25],paddle:[3.5,2.8],tile:count===1?[Infinity,1.8]:[3.6,1]}[node.shape]||[1.9,1]);
test('R1/R2: adaptive surface parts and key artwork fit phones, tablets and safe areas',()=>{
  for(const [w,h] of sizes)for(const insets of [{},{left:24,right:38,bottom:21}])for(const view of views){
    const fit=surfaceFit(w,h,insets),desc=normalizeSurface(view.surface),layout=layoutSurface(desc,fit),id=`${desc.id} ${w}x${h}`;
    assert.ok(Math.abs(fit.size[0]*fit.scale-w)<1e-6&&Math.abs(fit.size[1]*fit.scale-h)<1e-6,id);
    assert.ok(fit.side*fit.scale>=Math.max(insets.left||0,insets.right||0)&&fit.bottom*fit.scale>=(insets.bottom||0),id+': safe area');
    for(const part of layout.parts){
      assert.ok(inside(part.rect,layout.content),id+': part in shell');
      assert.ok(part.rect[2]>0&&part.rect[3]>0,id+': positive part');
      if(part.node.type==='trackpad')assert.ok(Math.min(part.rect[2],part.rect[3])*fit.scale>=44,id+': usable trackpad after row reflow');
      if(part.node.type==='keys'){
        const grid=keyGrid(part.node,part.rect);
        for(const key of grid){
          assert.ok(inside(key.rect,part.rect),id+': key in tray');
          assert.ok(Math.min(key.rect[2],key.rect[3])>=24,id+': usable key');
          const [widest,tallest]=shapeOf(part.node,grid.length);
          assert.ok(key.rect[2]<=key.rect[3]*widest+1e-6&&key.rect[3]<=key.rect[2]*tallest+1e-6,`${id}: physical key proportions (${part.node.shape} ${key.rect.slice(2).map(Math.round)})`);
        }
        for(let i=0;i<grid.length;i++)for(const other of grid.slice(i+1))assert.ok(!overlap(grid[i].rect,other.rect),id+': separate keys');
      }
    }
    for(let i=0;i<layout.parts.length;i++)for(const other of layout.parts.slice(i+1))assert.ok(!overlap(layout.parts[i].rect,other.rect),id+': separate bays');
  }
});

test('R2: all bundled language keyboards keep shaped letters and separate rows in tall and short trays',()=>{
  for(const {id:language} of LAYOUTS)for(const charset of ['letters','text','digits'])for(const page of ['letters','symbols'])for(const shift of [false,true])for(const rect of [[0,0,402,600],[0,0,820,125],[0,0,400,240]]){
    const board=keyRows(language,{charset,page,shift}),grid=keyboardGrid(board.rows,rect,board);
    for(const {key,rect:r} of grid){
      assert.ok(inside(r,rect),language+': key inside board');
      if(!key.width||key.width===1)assert.ok(Math.max(r[2],r[3])/Math.min(r[2],r[3])<=1.3+1e-6,language+': ordinary key shape');
    }
    for(let i=0;i<grid.length;i++)for(const other of grid.slice(i+1))assert.ok(!overlap(grid[i].rect,other.rect),language+': separate keys');
  }
});

test('R4: canvas notices page at a fixed font size with a code and count on every page',()=>{
  const text='The game needs every phone to stay open. Keep Controller+ in front while you play. If a phone sleeps, unlock it and wait for the game to reconnect before trying again.';
  const paint=[],ctx={font:'',save(){},restore(){},measureText(word){return {width:word.length*14*.6}},fillText(word){paint.push({word,font:this.font})}};
  const box={x:0,y:0,w:160,h:62},first=paintLCDNotice(ctx,box,'#000',{hint:text,code:'X42'},14);
  assert.ok(first.pages>1);
  const shown=[];
  for(let page=0;page<first.pages;page++){
    paint.length=0;
    const info=paintLCDNotice(ctx,box,'#000',{hint:text,code:'X42',hintPage:page},14);
    assert.equal(paint[0].word,`X42  ${page+1}/${first.pages}`);
    assert.ok(paint.every(p=>p.font==='800 14px Pixel, monospace'),'paging retains the chosen readable font');
    shown.push(...info.shown);
  }
  assert.equal(shown.join(' '),text.toUpperCase());
  assert.equal(LCD_PAGE_MS,2500,'all browser canvas modes share one page interval');
});

test('R1: the desktop adapter keeps pointer, scroll, text, key and mode event contracts',()=>{
  const events=[],send=(name,payload)=>events.push({name,payload});
  desktopEvent('pointer',{dx:12,dy:-3},send);
  desktopEvent('scroll',{dx:0,dy:4},send);
  desktopEvent('click',{button:2,down:true},send);
  desktopEvent('desktop-key',{key:'Enter'},send);
  desktopEvent('desktop-text',{text:'hello'},send);
  desktopEvent('desktop-gamepad',{},send);
  assert.deepEqual(events,[
    {name:'system',payload:{action:'move',x:12,y:-3}},
    {name:'system',payload:{action:'scroll',x:0,y:4}},
    {name:'system',payload:{action:'click',button:1,down:true}},
    {name:'system',payload:{action:'key',key:'Enter',down:true}},
    {name:'system',payload:{action:'key',key:'Enter',down:false}},
    {name:'system',payload:{action:'text',text:'hello'}},
    {name:'desktop-mode',payload:{enabled:false}},
  ]);
});
