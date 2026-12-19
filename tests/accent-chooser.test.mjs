// Where the painted accent keys go. They sit above their key, inside the screen, and slide
// sideways rather than lie on a control the caller reserves (the round keys beside the LCD).
import test from 'node:test';
import assert from 'node:assert/strict';
import {accentKeys} from '../src/keyboard-input.mjs';

const overlap=([x,y,w,h],[ax,ay,aw,ah])=>x<ax+aw&&x+w>ax&&y<ay+ah&&y+h>ay;
const key=n=>({kind:'char',text:'e',alt:['é','è','ê','ë','ē','ė','ę'].slice(0,n)});

// The arithmetic before controls could be reserved, kept here so that "nothing reserved" can be
// held to exactly what it was (the first version of the fix moved the chooser 6 units closer to
// its key without meaning to; the Android port's differential test caught it).
function before(key,rect,bounds,minimum=44){
 const choices=[...new Set(key.alt||[])].filter(t=>t&&t!==key.text);if(!choices.length)return [];
 const gap=6,margin=8,[bx,by,bw,bh]=bounds,size=Math.min(Math.max(minimum,rect[2]),64,bw-margin*2);
 const columns=Math.max(1,Math.min(choices.length,Math.floor((bw-margin*2+gap)/(size+gap)))),rows=Math.ceil(choices.length/columns),width=columns*(size+gap)-gap;
 const x=Math.max(bx+margin,Math.min(bx+bw-margin-width,rect[0]+rect[2]/2-width/2));
 const y=Math.max(by+margin,Math.min(by+bh-margin-rows*(size+gap)+gap,rect[1]-gap-rows*(size+gap)));
 return choices.map((text,i)=>({key:{kind:"char",text},rect:[x+(i%columns)*(size+gap),y+Math.floor(i/columns)*(size+gap),size,size]}));
}
test('with nothing reserved every placement is exactly what it was before',()=>{
 let checked=0,clearOfTop=0;
 for(const [W,H] of [[844,390],[390,844],[1024,768],[568,320],[1366,1024]])
  for(const minimum of [44,30,52])for(const width of [28,44,60,90])for(let n=1;n<=8;n++)
   for(const y of [60,120,180,260,H-60])for(let x=0;x<=W-width;x+=17){
    const k={kind:'char',text:'e',alt:['é','è','ê','ë','ē','ė','ę','ě'].slice(0,n)},rect=[x,y,width,46];
    const was=before(k,rect,[0,0,W,H],minimum);
    assert.deepEqual(accentKeys(k,rect,[0,0,W,H],minimum),was);
    assert.deepEqual(accentKeys(k,rect,[0,0,W,H],minimum,[]),was);
    checked++;if(was[0].rect[1]>8)clearOfTop++;
   }
 assert(checked>20000&&clearOfTop>5000,`${checked} placements, ${clearOfTop} of them clear of the top edge`);
});

test('without reserved controls the chooser is centred above its key, as before',()=>{
 const cells=accentKeys(key(3),[400,150,60,50],[0,0,844,390]);
 assert.equal(cells.length,3);
 const left=cells[0].rect[0],right=cells.at(-1).rect[0]+cells.at(-1).rect[2];
 assert.equal((left+right)/2,430,'centred on the key');
 assert(cells.every(c=>c.rect[1]+c.rect[3]===150-12),'its bottom edge two gaps above the key');
 assert.deepEqual(accentKeys(key(3),[400,150,60,50],[0,0,844,390],44,[]),cells);
});

test('the chooser never lies on a reserved control, for every key position, count and screen',()=>{
 let moved=0,checked=0;
 for(const [W,H] of [[844,390],[390,844],[1024,768],[568,320]])
  for(const reserved of [[[W*.42,20,44,44],[W*.42,64,44,44]],[[W-70,20,44,88]],[[30,30,44,44]]])
   for(let n=1;n<=7;n++)for(let x=0;x<=W-50;x+=13){
    const rect=[x,140,50,46],plain=accentKeys(key(n),rect,[0,0,W,H]),cells=accentKeys(key(n),rect,[0,0,W,H],44,reserved);
    assert.equal(cells.length,n);checked++;
    for(const c of cells){
     assert(c.rect[0]>=0&&c.rect[1]>=0&&c.rect[0]+c.rect[2]<=W&&c.rect[1]+c.rect[3]<=H,'inside the screen');
     for(const r of reserved)assert(!overlap(c.rect,r),`an accent key lies on a reserved control (W ${W}, n ${n}, x ${x})`);
    }
    // "Clear" keeps a 6-unit gap, the same gap as between the accent keys themselves.
    const near=plain.some(c=>reserved.some(([ax,ay,aw,ah])=>overlap(c.rect,[ax-6,ay-6,aw+12,ah+12])));
    if(near)moved++;else assert.deepEqual(cells,plain,'left alone when it was already clear');
   }
 assert(moved>50&&checked>1000,`the reserved controls were really in the way ${moved} times of ${checked}`);
});

test('a long row that cannot get past a reserved control wraps into shorter rows beside it',()=>{
 const reserved=[[164,20,44,88]],cells=accentKeys(key(7),[170,140,50,46],[0,0,390,844],44,reserved);
 assert.equal(cells.length,7);
 assert(new Set(cells.map(c=>c.rect[1])).size>1,'more than one row');
 assert(cells.every(c=>!overlap(c.rect,reserved[0])&&c.rect[0]>=0&&c.rect[0]+c.rect[2]<=390&&c.rect[1]>=0));
});

test('where there is no clear place at all the chooser stays centred and inside the screen',()=>{
 // A reserved band across the whole width and height above the key: nothing to slide past.
 const plain=accentKeys(key(4),[100,140,50,46],[0,0,320,300]),cells=accentKeys(key(4),[100,140,50,46],[0,0,320,300],44,[[0,0,320,200]]);
 assert.deepEqual(cells,plain);
 assert(cells.every(c=>c.rect[0]>=0&&c.rect[0]+c.rect[2]<=320));
});
