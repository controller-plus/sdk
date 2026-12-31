import {EventEmitter} from 'node:events';
import type {Server,IncomingMessage,ServerResponse} from 'node:http';
import type {Server as SecureServer} from 'node:https';
import type {ConnectionManifest,ControlState,FeedbackCue,HapticEvent,FeedbackRequest} from '../src/index.js';
import type {Cockpit,GamepadInstruments,InstrumentPatch,PhoneMenu,VolumeKeys} from '../src/index.js';
import type {Feature,ClockEstimate,MotionState,ViewResult} from '../src/index.js';
import type {PlayerConnection,PlayerConnectionEvent,PlayerDisconnect,Network,ControllerRequirements} from '../src/index.js';
export type {PlayerConnection,PlayerConnectionEvent,PlayerDisconnect} from '../src/index.js';
import type {SurfacePatch} from '../src/surface.js';
export type {Cockpit,CockpitButton,GamepadInstruments,InstrumentPatch,PhoneMenu,PhoneMenuRow} from '../src/index.js';
export interface ControllerHostOptions {server:Server|SecureServer;origin:string;game?:{id:string;name:string;controls:Record<string,unknown>;privateView?:string;requires?:ControllerRequirements};path?:string;allowedOrigins?:string[];maxPlayers?:number;now?:()=>number;features?:readonly string[];}
export interface PlayerJoin {playerId:string;name:string;capabilities:string[];motionRevision:number|null;app:{platform:string;version:string}|null;resumed:boolean}
export interface HostPlayer {readonly id:string;readonly name:string;/** The phone's socket, or null while its seat is kept. */readonly socket:object|null;readonly app:{platform:string;version:string}|null;/** What the phone said it can do when it joined. */readonly capabilities:readonly string[];readonly motionRevision:number|null;readonly input:ControlState;readonly features:ReadonlySet<Feature>;readonly motion?:MotionState;readonly connection:PlayerConnection;readonly network:Network;readonly reservedUntil:number|null;}
export interface HostState {type:'state';room:{id:string;name:string;players:Array<{id:string;name:string;connected:boolean;connection:PlayerConnection;reservedUntil:number|null}>};game:unknown;tier:'developer'}
export class ControllerHost extends EventEmitter {
 constructor(options:ControllerHostOptions);room:string;origin:string;
 /** Every seat, including seats kept for offline phones. */
 readonly players:ReadonlyMap<string,HostPlayer>;
 readonly maxPlayers:number;
 /** When this session ends (Unix milliseconds). */
 readonly expires:number;
 readonly publicState:unknown;
 /** The roster and public state, as phones and engines receive them. */
 state():HostState;
 /** Send the current state to every phone and engine now. */
 broadcast():void;
 qrSVG():Promise<string>;qrPNG():Promise<Uint8Array>;
 qrText(options?:{small?:boolean}):Promise<string>;
 clock(playerId:string):ClockEstimate|null;
 patchSurface(playerId:string,patch:SurfacePatch):boolean;
 credentials():{room:string;hostToken:string;joinURL:string;endpoint:string;manifest:ConnectionManifest};
 setView(playerId:string,view:Record<string,unknown>&{kind:string;instruments?:GamepadInstruments|null;cockpit?:Cockpit|null;menu?:PhoneMenu|null;volumeKeys?:VolumeKeys<string>|null}):boolean;
 /** Merge into the saved gamepad view at most 20 times a second. False for unknown/non-gamepad seats. */
 instruments(playerId:string,patch:InstrumentPatch):boolean;
 registerFeedbackCatalog(entries:FeedbackCue[]):void;playFeedback(playerId:string,cue:string,options?:{id?:string;volume?:number;pattern?:HapticEvent[]}):boolean;rumble(playerId:string,options:{low:number;high:number;durationMs:number;id?:string}):boolean;stopFeedback(playerId:string,channel?:'all'|'sound'|'vibration'):boolean;feedback(playerId:string,request:FeedbackRequest):boolean;
 setDefaultView(view:Record<string,unknown>&{kind:string;instruments?:GamepadInstruments|null;cockpit?:Cockpit|null;menu?:PhoneMenu|null;volumeKeys?:VolumeKeys<string>|null}):void;
 publish(publicState:unknown):void;
 /** False leaves the request with the caller for retry. */
 output(playerId:string,type:'haptic'|'capability-request',payload?:Record<string,unknown>):boolean;remove(playerId:string):void;
 /** A new join link now (links already shared stop admitting phones); also fires invitation. */
 rotateInvitation():string;close():Promise<void>;
 on(event:'input',listener:(frame:{playerId:string;input:ControlState;time:number;recovered?:boolean})=>void):this;
 on(event:'status',listener:(frame:{playerId:string;motion:MotionState})=>void):this;
 on(event:'player-connection',listener:(frame:PlayerConnectionEvent)=>void):this;
 /** A reserved disconnect. Pause this player; removed is the final seat event. */
 on(event:'disconnect',listener:(frame:PlayerDisconnect)=>void):this;
 on(event:'view-result',listener:(frame:ViewResult&{playerId:string})=>void):this;
 /** A phone took a seat (resumed: false) or came back to its kept seat (resumed: true). It is
  * fully seated: setView, feedback and rumble work inside the listener. */
 on(event:'join',listener:(frame:PlayerJoin)=>void):this;
 /** The phone disconnected. Its seat is kept for five minutes; a return fires join with resumed. */
 on(event:'leave',listener:(frame:{playerId:string;name:string})=>void):this;
 /** The seat is gone: removed by the game (remove()) or expired after five minutes offline. */
 on(event:'removed',listener:(frame:{playerId:string;name:string;reason:'removed'|'expired'})=>void):this;
 /** The join link changed (after a removal): show the new QR. Old links stop admitting phones. */
 on(event:'invitation',listener:(frame:{joinURL:string})=>void):this;
 /** A phone's answer to playFeedback/rumble sent with an id: played, fallback (a built-in cue or
  * pattern instead), unavailable or rate_limited. Not proof of physical sound or vibration. */
 on(event:'feedback-result',listener:(frame:{playerId:string;id:string;status:'played'|'fallback'|'unavailable'|'rate_limited'})=>void):this;
 /** Older name: a new seat only (join with resumed: false). Prefer join. */
 on(event:'connected',listener:(frame:PlayerJoin)=>void):this;
 /** Older name for leave. */
 on(event:'disconnected',listener:(frame:{playerId:string})=>void):this;
 on(event:'event',listener:(frame:{playerId:string;event:string;payload:Record<string,unknown>})=>void):this;
 on(event:string|symbol,listener:(...args:any[])=>void):this;
}
export function serveControllerAssets(req:IncomingMessage,res:ServerResponse,options?:{supportEmail?:string;practice?:boolean}):Promise<boolean>;
