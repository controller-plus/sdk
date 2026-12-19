import { Session, FEATURES, NEUTRAL, validateMotionState, validateViewResult,
  manifest, type Feature, type ClockEstimate, type MotionState, type ViewStatus } from '@controller-plus/sdk';
import { validateSurfacePatch, mergeSurfacePatch, surface, lcd, type SurfacePatch } from '@controller-plus/sdk/surface';
import type { ControllerHost } from '@controller-plus/sdk/node-host';
import { createRoom, type RelayRoom } from '@controller-plus/sdk/relay-host';
import type { TestPhone } from '@controller-plus/sdk/testing';
import { encodeInput, decodeInput, InputPacer, InputTrack } from '../src/wire.mjs';
import { InputClock } from '../src/timing.mjs';
import { combineSurfacePatches } from '../src/surface-patches.mjs';
declare const host: ControllerHost, room: RelayRoom, phone: TestPhone;
const session = new Session({ endpoint:'ws://localhost:49100/ws',room:'TEST01',token:'example-token',features:FEATURES });
const features: Set<Feature> = session.features;
const queued: boolean = session.command('instruments', {playerId:'p1',patch:{rpm:1}});
const recovered: boolean = new InputTrack().recovered;
manifest({id:'test',name:'Test',controls:{}}, 'http://localhost:49200', 'ROOM01', {path:'/game-input'});
void queued;void recovered;
session.input(NEUTRAL(),true,{at:123.5});
const motion: MotionState = {tilt:'needs-permission',receiving:false};
const sentMotion: boolean = session.reportMotion(motion);
const sentResult: boolean = session.viewResult('round-1','fallback');
const patch: SurfacePatch = {surface:'round-1',parts:{score:{text:'Perfect',title:null}},keys:{hit:{badge:'100',badgeTone:'good',selected:false,disabled:null,color:'#ffee00'}}};
const valid: SurfacePatch = validateSurfacePatch(patch);
host.patchSurface('p1', { surface: 'round-1', parts: { score: {
  sub: 'Perfect', meter: { value: 7, max: 8 }, flash: { text: 'Perfect', id: 'hit-1', tone: 'good' },
} } });
mergeSurfacePatch(surface({id:'round-1',root:lcd({id:'score'})}), valid);
session.on('surface-patch',value=>{const id:string=value.surface;void id;});
host.patchSurface('p1',patch); room.patchSurface('p1',patch);
const directClock: ClockEstimate|null=host.clock('p1'), relayClock: ClockEstimate|null=room.clock('p1');
host.on('input',({time})=>{const at:number=time;void at;});
room.on('input',({time})=>{const at:number=time;void at;});
host.on('status',({motion})=>{const state:MotionState=motion;void state;});
room.on('status',({motion,network})=>{const state:MotionState|undefined=motion;void state;void network;});
host.on('view-result',({status})=>{const result:ViewStatus=status;void result;});
room.on('view-result',({status})=>{const result:ViewStatus=status;void result;});
const terminal: Promise<string> = host.qrText({small:true});
phone.now().then(at=>phone.pressAt('face.south',at));
phone.viewResults();phone.motion();phone.surfacePatches();phone.features();
createRoom({game:{id:'test',name:'Test'},features:[]});
validateMotionState(motion);validateViewResult({id:'one',status:'shown'});
const binary = encodeInput(NEUTRAL(), 1, { at: 123 });
const sourceTime: number | undefined = decodeInput(binary, { timing: true }).at;
const pacer = new InputPacer({ send: bytes => { decodeInput(bytes, { timing: true }); } });
pacer.update(NEUTRAL(), { at: 123 }); pacer.flush({ at: 124 }); pacer.stop();
const clock = new InputClock(); clock.sample(123, 456); clock.read(); clock.reset();
combineSurfacePatches(null, patch);
// @ts-expect-error Status values are fixed.
session.viewResult('round-1','played');
// @ts-expect-error Motion reports contain both fields.
session.reportMotion({tilt:'on'});
// @ts-expect-error Timing uses milliseconds, never a string.
session.input(NEUTRAL(),true,{at:'123'});
// @ts-expect-error Surface patches cannot change key behavior.
host.patchSurface('p1',{surface:'round-1',keys:{hit:{event:'cheat'}}});
// @ts-expect-error A badge tone clears with null, not an unknown tone.
room.patchSurface('p1',{surface:'round-1',keys:{hit:{badgeTone:'warning'}}});
// @ts-expect-error Known touch times are numeric.
phone.pressAt('face.south','123');
// @ts-expect-error Wire timestamps are numbers.
encodeInput(NEUTRAL(),1,{at:'123'});
// @ts-expect-error Timing support is explicit and boolean.
decodeInput(binary,{timing:'yes'});
void features;void sentMotion;void sentResult;void directClock;void relayClock;void terminal;
void sourceTime;
