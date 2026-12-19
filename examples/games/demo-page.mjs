import {createScene} from './scene.mjs';
import * as plane from './plane-demo.mjs';
import * as car from './car-demo.mjs';
import {carRenderStats, disposeCarRenderer} from './car-scene.mjs';
import {planeRenderStats, disposePlaneRenderer} from './plane-scene.mjs';
const canvas=document.getElementById('game'),ctx=canvas.getContext('2d');
const scene=createScene(canvas,{audio:true,maxDpr:1});
scene.start();
let state=null,manual=false,running=true;
const modules={'plane-demo':plane,'car-demo':car};
function resize(){canvas.width=innerWidth;canvas.height=innerHeight;}
addEventListener('resize',resize);resize();
async function refresh(){
  const frame=await fetch('/demo/frame').then(r=>r.json());state=frame.game;scene.push(state);
  document.title=modules[state.id].definition.name;
  document.getElementById('keyboard-help').textContent=state.id==='plane-demo'?'Arrows fly. Hold Y to boost.':'Arrows drive. Space: nitro.';
  document.getElementById('join').hidden=!frame.keyboard;
  const link=document.getElementById('link');link.href=frame.joinURL;
  const qr=document.getElementById('qr');if(!qr.src)qr.src='/qr.svg';
  return frame;
}
// The same renderer and input path are used by the local showcase and the browser proof.
window.demo={refresh,stats:()=>planeRenderStats(canvas)||carRenderStats(canvas),get state(){return state;},
  async frame({gameplayOnly=false,time=state?.time||0}={}){manual=true;scene.stop();await refresh();modules[state.id].render(ctx,state,{time,gameplayOnly,sound:hostSound});return this.stats();},
  play(){manual=false;scene.start();},enableAudio:()=>scene.enableAudio(),setMuted:on=>scene.setMuted(on),
  stop(){running=false;scene.destroy();disposePlaneRenderer(canvas);disposeCarRenderer(canvas);}};
const hostSound={get enabled(){return scene.audioEnabled;},get muted(){return scene.muted;}};
addEventListener('pointerdown',()=>scene.enableAudio());addEventListener('keydown',()=>scene.enableAudio());
await refresh();
const timer=setInterval(()=>{if(!manual)refresh().catch(console.error);},50);
// Match the shared /play host's keyboard mapping.
const held=new Set(),mapping={ArrowUp:12,ArrowDown:13,ArrowLeft:14,ArrowRight:15,KeyW:12,KeyS:13,KeyA:14,KeyD:15,
  Space:0,ShiftLeft:1,ShiftRight:1,Backspace:1,KeyX:2,KeyY:3,KeyQ:6,KeyE:7,KeyR:8,Enter:9,NumpadEnter:9};
let send=Promise.resolve();
function keyboard(){const input={axes:[0,0,0,0],buttons:Array(16).fill(0)};for(const key of held)input.buttons[mapping[key]]=1;send=send.then(()=>fetch('/demo/keyboard',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}));}
addEventListener('keydown',e=>{if(e.code in mapping){e.preventDefault();if(!held.has(e.code)){held.add(e.code);keyboard();}}});
addEventListener('keyup',e=>{if(e.code in mapping){e.preventDefault();held.delete(e.code);keyboard();}});
addEventListener('blur',()=>{held.clear();keyboard();});
addEventListener('pagehide',()=>{running=false;clearInterval(timer);scene.destroy();disposePlaneRenderer(canvas);disposeCarRenderer(canvas);});
