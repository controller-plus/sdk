import test from "node:test";
import assert from "node:assert/strict";
import {SidePicker} from "../src/picker.mjs";
import {NEUTRAL} from "../src/controls.mjs";
const phone = {id:"p1",name:"River",source:"phone"};
const pad = {id:"pad1",name:"Controller",source:"gamepad"};
const axis = x => ({...NEUTRAL(),axes:[x,0,0,0]});
test("keyboard starts ready, a phone and hardware pad take separate sides",()=>{
  const p=new SidePicker();assert.equal(p.ready,true);p.join(phone);p.join(pad);
  assert.deepEqual(p.sides,["p1","pad1"]);p.join(pad);assert.equal(p.devices.size,4);
  p.update("pad1",axis(-.86));assert.deepEqual(p.sides,["p1","pad1"]);
  assert.equal(p.optionsFor(0).some(d=>d.id==="pad1"),false);
  assert.equal(p.choose(0,"pad1"),false);
  p.swap();p.update("pad1",axis(.90));assert.deepEqual(p.sides,["pad1","p1"]);
  const press=NEUTRAL();press.buttons[2]=1;p.update("pad1",press);p.update("pad1",press);
  assert.deepEqual(p.sides,["p1","pad1"]);
});
test("a manual choice survives new devices, and a controller cannot occupy two sides",()=>{
  const p=new SidePicker();p.choose(0,"keys:wasd");p.join(phone);p.join(pad);
  assert.deepEqual(p.sides,["keys:wasd","p1"]);assert.equal(p.choose(0,"p1"),false);assert.deepEqual(p.sides,["keys:wasd","p1"]);p.swap();assert.deepEqual(p.sides,["p1","keys:wasd"]);
  p.cycle(1,-1);assert.notEqual(...p.sides);assert.equal(p.choose(1,"missing"),false);
});
test("no phantom keyboard, no takeover in play, pause on unplug, neutral until fresh input",()=>{
  const p=new SidePicker({keyboard:false});p.join(phone);assert.equal(p.start(),false);
  p.join(pad);assert.equal(p.start(),true);p.join({id:"p3",name:"Guest"});
  assert.equal(p.choose(0,"p3"),false);p.swap();p.update("p1",axis(1));
  assert.equal(p.input(0).axes[0],1);assert.deepEqual(p.sides,["p1","pad1"]);
  p.leave("p3");assert.equal(p.playing,true);p.leave("p1");assert.equal(p.playing,false);
  assert.deepEqual(p.input(0),NEUTRAL());p.join(phone);assert.equal(p.ready,true);assert.deepEqual(p.input(0),NEUTRAL());
});
test("bottom face button starts once, release required before a second start",()=>{
  const p=new SidePicker();p.join(phone);const a=NEUTRAL();a.buttons[0]=1;
  p.update("p1",a);assert.equal(p.playing,true);
  p.reopen();p.update("p1",a);assert.equal(p.playing,false);
  p.update("p1",NEUTRAL());p.update("p1",a);assert.equal(p.playing,true);
});

test("the second phone takes an open keyboard side after swap, even during play",()=>{
  const p = new SidePicker();
  p.join(phone);
  p.swap();
  assert.equal(p.get(1).id,phone.id);
  assert.equal(p.isOpen(0),true);
  assert.equal(p.start(),true);
  p.join({id:"p2",source:"phone",name:"Drew"});
  assert.deepEqual(p.sides,["p2","p1"]);
  assert.equal(p.playing,true);
  assert.equal(p.isOpen(0),false);
});
test("stick movement never trades sides, an explicit swap leaves room for a late pad",()=>{
  const p=new SidePicker();p.join(phone);p.update(phone.id,axis(1));assert.equal(p.sides[0],phone.id);p.swap();
  p.join(pad);assert.deepEqual(p.sides,["pad1","p1"]);
});
test("using the keyboard claims just its own half, including through swaps",()=>{
  const p=new SidePicker();p.update("keys:wasd",axis(1));p.update("keys:wasd",NEUTRAL());
  p.swap();p.start();p.join(phone);p.join(pad);
  assert.deepEqual(p.sides,["p1","keys:wasd"]);assert.equal(p.isOpen(1),false);
});
test("an explicitly selected keyboard keeps the side during play",()=>{
  const p=new SidePicker();p.choose(1,"keys:arrows");p.start();
  p.join(phone);p.join(pad);assert.deepEqual(p.sides,["p1","keys:arrows"]);
});

test("a waiting player cannot start or steal either seat",()=>{
 const p=new SidePicker();p.join(phone);p.join(pad);p.join({id:"standby",name:"Other pad",source:"gamepad"});
 const button=NEUTRAL();button.buttons[0]=1;
 p.update("standby",button);assert.deepEqual(p.sides,["p1","pad1"]);assert.equal(p.playing,false);
 for(let n=0;n<8;n++){p.cycle(1);assert.equal(p.sides[0],"p1");assert.ok(!p.optionsFor(1).some(d=>d.id==="p1"));}
});
test("a controller that drops comes back to its own side, unless someone took it",()=>{
  const p=new SidePicker();p.join(phone);p.swap();p.start();
  p.leave(phone.id);assert.equal(p.playing,false);assert.equal(p.ready,true,"the keyboard covers the empty side");
  p.join(phone);assert.equal(p.sides[1],phone.id,"River played on the right and still does");
  // Both drop, and the second one is back first.
  p.join(pad);assert.deepEqual(p.sides,["pad1","p1"]);p.leave("pad1");p.leave("p1");
  p.join(phone);p.join(pad);assert.deepEqual(p.sides,["pad1","p1"]);
  // Someone sat down on that side meanwhile: the late player takes the open one.
  const q=new SidePicker({keyboard:false});q.join(phone);q.join(pad);q.leave("p1");
  q.join({id:"p2",name:"Drew"});assert.deepEqual(q.sides,["p2","pad1"]);
  q.leave("pad1");q.join(phone);assert.deepEqual(q.sides,["p2","p1"]);
});
