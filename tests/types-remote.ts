import {Session,RemoteMotion,createRemotePlayer,remotePointer,remoteSwing,type RemoteView,type GamepadView,type RemoteEvent} from '@controller-plus/sdk';
import * as remote from '@controller-plus/sdk/remote';
import {validateRemoteView,validateRemoteEvent,validateNotice} from '@controller-plus/sdk/protocol';
import {serveControllerAssets} from '@controller-plus/sdk/node-host';
import {remotePointer as relayPointer,remoteAngles as relayAngles} from '@controller-plus/sdk/relay-host';
import type {TestPhone} from '@controller-plus/sdk/testing';
const v:RemoteView={kind:'remote',hand:'left',stick:true,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Lob'}],notice:{code:'D1',text:'Allow keys.',level:'warning'}};
const hints:GamepadView={kind:'gamepad',modes:['remote','gamepad'],motion:'remote',feedback:['rumble','sound'],volumeKeys:{up:'face.south',down:'shoulder.left'}};
const firing:RemoteView={kind:'remote',stick:false,buttons:[{id:'face.south',label:'Fire'}],volumeKeys:{up:'face.south'}};
// @ts-expect-error The D-pad and the sticks are not among the buttons a volume button may press.
const wrongKey:GamepadView={kind:'gamepad',volumeKeys:{up:'dpad.up'}};
void [firing,wrongKey];
validateRemoteView(v);validateNotice(v.notice);
const detector=new RemoteMotion({hand:'left'});detector.sample({t:1,orientation:[0,0,0,1],gyro:[0,0,0],accel:[0,0,0]});
const center:RemoteEvent=detector.center(2);validateRemoteEvent('remote-center',center.payload);
function sendGesture(session:Session,event:RemoteEvent){const accepted:boolean=session.event(event.event,event.payload);return accepted;}
const player=createRemotePlayer();player.update({axes:[0,0,0,0],buttons:Array(16).fill(0)},{motion:false,t:1});player.event(center);player.recenter();player.readSwings();
const pointer:number[]=remotePointer(null);relayPointer(null);remoteSwing({event:'choice',payload:{}});
const angles:{yaw:number;pitch:number;roll:number}|null=remote.remoteAngles({axes:[],buttons:[],motion:{orientation:[0,0,0,1]}});relayAngles(null);void angles;
async function browser(phone:TestPhone){await phone.setSetting('mode','remote');await phone.setSetting('hand','left');await phone.setSetting('buttons','one');await phone.setSetting('stick','on');await phone.deviceMotion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}});const d=await phone.diagnostics();const code:string|undefined=d.current?.code;return code;}
void [v,hints,remote.RemoteMotion,serveControllerAssets,pointer,browser,sendGesture];

const centred: boolean = remote.remoteCentre({orientation:[Math.SQRT1_2,0,0,Math.SQRT1_2],gyro:[0,0,0],accel:[0,0,0]}).centred;
void centred;
