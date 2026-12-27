import test from "node:test";
import assert from "node:assert/strict";
import {NEUTRAL,fromGamepad} from "../src/controls.mjs";
import {ControllerManager} from "../src/actions.mjs";
import {PACING} from "../src/client.mjs";
import {InputPacer} from "../src/wire.mjs";
import {padLayout,padTargets,padScreenFit,hitPad,dpadDirections} from "../web/gamepad-layout.mjs";
import {padTilt,gravityFromOrientation,usableGravity} from "../web/surfaces.mjs";
import {phoneCue,deliverPhoneCues} from "../examples/games/common.mjs";

test("Full stick owns its entire well, including the arc under START",()=>{
  for(const [w,h,gap] of [[812,375,44],[844,390,47],[852,393,59],[932,430,59]]){
    const l=padLayout({complete:true,screen:padScreenFit(w,h,{left:gap,right:gap,bottom:21})});
    for(const t of padTargets(l)){
      if(t.kind!=="stick"){assert.equal(hitPad(l,t.center)?.id,t.id);continue;}
      for(let d=0;d<360;d++){
        const a=d*Math.PI/180;
        const xy=t.center.map((v,i)=>v+.96*t.radius*[Math.cos(a),Math.sin(a)][i]);
        assert.equal(hitPad(l,xy)?.id,t.id);
      }
    }
  }
});
test("both landscape holds steer in the same direction, flat cannot steer",()=>{
  for(const sign of [-1,1]) {
    const x=padTilt(gravityFromOrientation(sign*20,-sign*89.9),sign*90);
    assert.ok(Math.abs(x-(20/45-.02)/.98)<.001);
  }
  assert.equal(usableGravity({x:0,y:0,z:0}),false);
  assert.equal(padTilt({x:.01,y:0,z:-1},90),0);
});
test("the held D-pad ignores small rocks at a boundary",()=>{
  const held={};
  const get=(d,n=1)=>dpadDirections([Math.cos(d*Math.PI/180)*n, Math.sin(d*Math.PI/180)*n],[0,0],1,{held});
  for(const d of [21,23,21,23])assert.deepEqual(get(d),[15]);
  assert.deepEqual(get(28),[15,13]);assert.deepEqual(get(24,.16),[15,13]);assert.deepEqual(get(22,.12),[]);
});
test("one owner per vector, radial physical response and legacy mixing",()=>{
  const m=new ControllerManager();
  for (const [id,axes] of [["one",[1,0,0,0]],["two",[0,1,0,0]]]){
    m.connect(id,{player:1});m.update(id,{...NEUTRAL(),axes});
  }
  assert.deepEqual(m.state(1).axes,[1,0,0,0]);
  m.configure("two",{axisMode:"independent"});
  m.update("two",{...NEUTRAL(),axes:[0,1,0,0]});assert.deepEqual(m.state(1).axes,[1,1,0,0]);
  for(let d=0;d<360;d++){
    const a=d*Math.PI/180,x=Math.cos(a),y=Math.sin(a);
    const [X,Y]=fromGamepad({axes:[x*.25,y*.25],buttons:[]}).axes;
    assert.ok(Math.abs(Math.hypot(X,Y)-(.25-.12)/.88)<1e-9 && Math.abs(X*y-Y*x)<1e-9);
  }
});
test("a held button cannot postpone a stick reversal or pedal release on any route",()=>{
  for(const route of Object.values(PACING)){
    let count=0;
    const p=new InputPacer({send:()=>count++,now:()=>0});
    p.configure(route);
    const v=NEUTRAL();v.buttons[0]=1;v.buttons[7]=.2;v.axes[0]=.6;
    p.update(v);v.axes[0]=-.6;p.update(v);v.axes[0]=0;p.update(v);v.buttons[7]=0;p.update(v);
    assert.equal(count,4);p.stop();
  }
});
test("a gear change sends one sound-only cue and one rumble",()=>{
  const g={secret:{},public:{id:"car"}},calls=[];
  phoneCue(g,"1","game.dial",{low:.18,high:.12,durationMs:65});
  deliverPhoneCues(g,{playFeedback:(_,cue,opt)=>calls.push(opt.pattern),rumble:(_,opt)=>calls.push(opt.durationMs)});
  assert.deepEqual(calls,[[],65]);
});

test("a released brake is not latched as a digital tap",async()=>{
  const {EventEmitter}=await import("node:events");
  const drive=await import("../examples/games/car-demo.mjs");
  const emitter=new EventEmitter();
  const host={players:new Map([["p",{id:"p",connected:true}]]),on(type,fn){
    emitter.on(type,fn);return ()=>emitter.off(type,fn);
  },view(){},state(){},stopFeedback(){}};
  const game=drive.create([{id:"p",name:"Driver"}],1);
  const link=drive.connect(host,game,{autoStart:false});
  try {
    const v=NEUTRAL();v.buttons[6]=1;
    for(const input of [v,NEUTRAL()])emitter.emit("input",{playerId:"p",input});
    link.tick(1/60);
    assert.equal(game.public.vehicle.input.brake,0);
  } finally {link.close()}
});

test("a quick trigger shot survives even when the release arrives before the game tick",async()=>{
  const {EventEmitter}=await import("node:events");
  const {connectGame}=await import("../examples/games/common.mjs");
  const emitter=new EventEmitter(), p={id:"p",connected:true};
  const host={players:new Map([["p",p]]),on(type,fn){
    emitter.on(type,fn);return ()=>emitter.off(type,fn);
  },view(){},state(){},stopFeedback(){}};
  const game={public:{id:"target",players:[p],phase:"play"},secret:{}}, values=[];
  const link=connectGame(host,game,{definition:{features:[]},event(){},view(){return {kind:"gamepad"}},step(_,inputs){values.push(inputs.p.buttons[7])}},{autoStart:false});
  try {
    const v=NEUTRAL();v.buttons[7]=1;
    for(const input of [v,NEUTRAL()])emitter.emit("input",{playerId:"p",input});
    link.tick(1/60);link.tick(1/60);assert.deepEqual(values,[1,0]);
  } finally {link.close()}
});

test("an unplugged pad contributes no held button or axis through fromGamepad", () => {
  const held = { axes: [1, 0], buttons: [{ value: 1 }] };
  assert.equal(fromGamepad(held).buttons[0], 1);
  assert.deepEqual(fromGamepad({ ...held, connected: false }), NEUTRAL());
});
