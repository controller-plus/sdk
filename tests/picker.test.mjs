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
  p.update("pad1",axis(-.86));assert.deepEqual(p.sides,["pad1","p1"]);
  p.swap();p.update("pad1",axis(-.90));assert.deepEqual(p.sides,["p1","pad1"]);
  p.update("pad1",axis(0));p.update("pad1",axis(-1));assert.equal(p.get(0).id,"pad1");
});
test("a manual choice survives new devices, and a controller cannot occupy two sides",()=>{
  const p=new SidePicker();p.choose(0,"keys:wasd");p.join(phone);p.join(pad);
  assert.deepEqual(p.sides,["keys:wasd","p1"]);p.choose(0,"p1");assert.deepEqual(p.sides,["p1","keys:wasd"]);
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
