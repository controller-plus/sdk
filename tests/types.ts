import http from 'node:http';
import {WebSocket} from 'ws';
import {Session,ControllerManager,NEUTRAL,TransportRegistry,websocketTransport,type ConnectionManifest} from '@controller-plus/sdk';
import {ControllerHost,serveControllerAssets} from '@controller-plus/sdk/node-host';
import * as relay from '@controller-plus/sdk/relay-host';
import * as sdk from '@controller-plus/sdk';
import * as controls from '@controller-plus/sdk/controls';
import * as protocol from '@controller-plus/sdk/protocol';
import * as actions from '@controller-plus/sdk/actions';
import * as connection from '@controller-plus/sdk/connection';
import * as games from '@controller-plus/sdk/games';
import {nativeIceServers,nodePeerConnection,type NodeDataChannelBinding,type PeerStat} from '@controller-plus/sdk/node-peer';
import {rhythmPad,privateView} from './types-surface.js';
const server=http.createServer(async(req,res)=>{if(await serveControllerAssets(req,res))return;res.end('game')});
const host=new ControllerHost({server,origin:'http://localhost:4340'});
host.on('input',({playerId,input})=>{const manager=new ControllerManager();manager.connect(playerId,{player:1});manager.update(playerId,input);manager.actions(1)});
const session=Session.fromQR(host.credentials().joinURL,{WebSocketImpl:WebSocket});
session.on('connection',info=>{const ms:number|null=info.roundTripMs;void ms});
session.input(NEUTRAL());
const routes:ConnectionManifest={v:1,policy:{allowOurRelay:false},routes:[{id:'own',transport:'websocket',scope:'developer',endpoint:'wss://game.example/ws',codec:'json-v1'}]};
new TransportRegistry().register('websocket',websocketTransport).connect(routes);
host.setView('player-1',rhythmPad(1250,4));

type Equal<A,B>=(<T>()=>T extends A?1:2) extends (<T>()=>T extends B?1:2)?true:false;
type Expect<T extends true>=T;
// The value names match the runtime namespaces. Type-only exports do not enter these lists.
type RootExports=Expect<Equal<keyof typeof sdk,
 |'APP_PLATFORMS'|'AXES'|'BUILTIN_FEEDBACK'|'BUTTONS'|'CLASSIC_LABELS'|'CONTROL_INPUT_LIMITS'
 |'ControllerManager'|'DEFAULT_BINDINGS'|'FEEDBACK_LIMITS'|'MAX_FRAME_BYTES'|'NETWORKS'|'NEUTRAL'|'MOTION_REVISION'|'motionRevision'|'normalizeMotion'|'normalizeMotionInput'
 |'PACING'|'ProtocolError'|'SDK_VERSION'|'STANDARD_LABELS'|'Session'|'TransportRegistry'|'VERSION'
 |'applyInput'|'clamp'|'compareVersions'|'controlValue'|'deadzone'|'physicalStick'|'evaluateActions'|'fromGamepad'
 |'inspectFeedbackWav'|'joinURL'|'manifest'|'movement'|'parseFrame'|'parseJoinURL'|'parseVersion'|'playerName'
 |'quantize'|'updateNeeded'|'validateBindings'|'validateCatalog'|'validateConnectionManifest'
 |'validateEvent'|'validateFeedback'|'validateHello'|'validateInstruments'|'validatePlayerLabel'|'validatePlayerColor'|'validatePattern'|'validateRequires'
 |'AIM_TARGETS'|'AIM_CORNERS'|'remoteAim'|'aimAxis'|'aimBarrel'|'aimMap'|'aimPoint'|'aimCentre'|'steadyAim'
 |'remoteCentre'|'RemoteMotion'|'createRemotePlayer'|'createRemoteHand'|'updateRemoteHand'|'centerRemoteHand'|'remotePointer'|'remoteAngles'|'remoteSwing'|'browserOrientation'|'browserMotion'|'multiplyQuaternion'|'rotateVector'|'validateNotice'|'validateRemoteView'|'validateRemoteEvent'
 |'webRTCTransport'|'websocketTransport'|'trackPlayers'|'hasVolumeKeys'|'FEATURES'|'negotiateFeatures'|'validateInputAt'|'validateMotionState'|'validateViewId'|'validateViewResult'|'CONNECTION_ROUTES'|'validateConnectionReport'>>;
type ControlsExports=Expect<Equal<keyof typeof controls,'AXES'|'BUTTONS'|'CLASSIC_LABELS'|'NEUTRAL'|'STANDARD_LABELS'|'clamp'|'controlValue'|'deadzone'|'physicalStick'|'fromGamepad'|'movement'|'quantize'>>;
type ProtocolExports=Expect<Equal<keyof typeof protocol,'APP_PLATFORMS'|'CONTROL_INPUT_LIMITS'|'MAX_FRAME_BYTES'|'NETWORKS'|'ProtocolError'|'SDK_VERSION'|'VERSION'|'applyInput'|'compareVersions'|'joinURL'|'manifest'|'parseFrame'|'parseJoinURL'|'parseVersion'|'playerName'|'updateNeeded'|'validateEvent'|'validateHello'|'validateInstruments'|'validatePlayerLabel'|'validatePlayerColor'|'validateRequires'|'FEATURES'|'negotiateFeatures'|'validateInputAt'|'validateMotionState'|'validateViewId'|'validateViewResult'|'validateNotice'|'validateRemoteView'|'validateRemoteEvent'|'CONNECTION_ROUTES'|'validateConnectionReport'>>;
type ActionExports=Expect<Equal<keyof typeof actions,'ControllerManager'|'DEFAULT_BINDINGS'|'evaluateActions'|'validateBindings'>>;
type ConnectionExports=Expect<Equal<keyof typeof connection,'TransportRegistry'|'validateConnectionManifest'|'webRTCTransport'|'websocketTransport'>>;
type GameExports=Expect<Equal<keyof typeof games,'GAMES'|'GAME_LIST'|'createGame'|'restoreGame'>>;
type RelayExports=Expect<Equal<keyof typeof relay,'BUTTONS'|'DEFAULT_RELAY'|'NEUTRAL'|'RelayRoom'|'createRoom'|'movement'|'trackPlayers'|'hasVolumeKeys'|'remotePointer'|'remoteAngles'|'remoteSwing'|'createRemotePlayer'>>;

const pad = controls.fromGamepad({ axes: [0.5], buttons: [{ value: 1 }] });
const rootPad = sdk.fromGamepad({ axes: [0.5], buttons: [{ value: 1 }] });
const handOptions: sdk.RemoteHandOptions = {hand: 'left', scale: 1};
const hand: sdk.RemoteHandState = sdk.createRemoteHand(handOptions);
sdk.centerRemoteHand(sdk.updateRemoteHand(hand, {input: NEUTRAL(), time: 0}));
const unplugged: sdk.PhysicalGamepad = { index: 0, id: 'Pad', axes: [1], buttons: [{value: 1}], connected: false };
new ControllerManager().pollGamepads([unplugged, null]);
const unpluggedInput = sdk.fromGamepad({ axes: [1], buttons: [{ value: 1 }], connected: false });
void [pad, rootPad, unpluggedInput];

// Session and createRoom accept both browser peers and the native adapter.
export async function nativePeerExample(binding:NodeDataChannelBinding) {
 const servers=nativeIceServers([{urls:['stun:stun.example:3478','turn:turn.example:3478'],username:'example-user',credential:'example-password'}]);
 const Peer=nodePeerConnection(binding,{log:'Warning'});
 const ctor:sdk.PeerConnectionConstructor=Peer;
 const browserCtor:sdk.PeerConnectionConstructor=RTCPeerConnection;
 const room=await relay.createRoom({game:{id:'native-example',name:'Native example'},
  RTCPeerConnectionImpl:Peer,localControllers:false});
 await room.close();
 const peer=new Peer({iceServers:[{urls:'stun:stun.example:3478'}],bundlePolicy:'max-bundle'});
 const client=new Session({endpoint:'wss://game.example/ws',room:'DEMO',token:'example-token',
  WebSocketImpl:WebSocket,RTCPeerConnectionImpl:Peer,peer:true,wire:true,app:{platform:'web',version:sdk.SDK_VERSION}});
 const channel=peer.createDataChannel('input',{negotiated:true,id:0,ordered:false,maxRetransmits:0,protocol:'controller-plus'});
 channel.onmessage=event=>{if(typeof event.data==='string'){const text:string=event.data;void text}};
 peer.onicecandidate=event=>{const candidate:string|undefined=event.candidate?.candidate;void candidate};
 await peer.setLocalDescription(await peer.createOffer());
 await peer.setRemoteDescription({type:'answer',sdp:'example-sdp'});
 await peer.addIceCandidate({candidate:'candidate:example',sdpMid:'0'});
 peer.setConfiguration({iceServers:[]});
 const stats:Map<string,PeerStat>=await peer.getStats();
 for(const stat of stats.values())if(stat.type==='candidate-pair'){const rtt:number|undefined=stat.currentRoundTripTime;void rtt}
 client.close();channel.close();peer.close();Peer.cleanup();
 void [servers,ctor,browserCtor];
}

const typed=Session.fromQR<{score:number},ReturnType<typeof rhythmPad>>(host.credentials().joinURL,{WebSocketImpl:WebSocket});
new ControllerManager().bindSession(typed);
typed.on('view',frame=>{const kind:'surface'=frame.view.kind;void kind});
typed.on('state',frame=>{const score:number|undefined=frame.game?.score;void score});
typed.on('route',info=>{const route:string=info.route;void route});
typed.on('binary',frame=>{const bytes:Uint8Array=frame.bytes;void bytes});
typed.on('device-input',frame=>{const axes:number[]=frame.input.axes;void axes});
typed.on('device-left',frame=>{const id:string=frame.playerId;void id});
typed.on('disconnected',frame=>{const code:number=frame.code;void code});
typed.on('settings',frame=>{const value:string|undefined=frame.set?.finish;void value});
typed.on('feedback',frame=>{if(frame.mode==='rumble'){const duration:number=frame.durationMs;void duration}});
typed.setNetwork('wifi');
typed.reportSettings([{id:'finish',title:'Finish',value:'classic',options:[['classic','Classic']]}]);
const binarySent:boolean=typed.sendBinary(new Uint8Array([1,2]));
const pacing:sdk.InputPacing=typed.pacingFor('peer','turn');
const catalog:sdk.FeedbackCue[]=[{id:'rhythm.perfect',fallback:'ui.confirm',pattern:[{atMs:0,durationMs:25,intensity:0.4}]}];
host.registerFeedbackCatalog(catalog);
host.playFeedback('player-1','rhythm.perfect',{id:'hit-1',volume:0.5,pattern:catalog[0].pattern});
host.feedback('player-1',{mode:'cue',cue:'ui.confirm',volume:0.4});
host.rumble('player-1',{low:0.4,high:0.2,durationMs:80});
host.stopFeedback('player-1','vibration');
typed.registerFeedbackCatalog(catalog);
typed.playFeedback('player-1','ui.tap',{volume:0.5});
typed.rumble('player-1',{low:0.1,high:0.2,durationMs:50});
typed.stopFeedback('player-1','sound');
const checkedRoute:number=connection.validateConnectionManifest(routes).routes[0].timeout;
const required=protocol.validateRequires({controller:{ios:'1.0.0',android:'1.0.0'}});
const needed:string|null=protocol.updateNeeded({platform:'ios',version:'0.1.0'},required);
const version:[number,number,number]|null=protocol.parseVersion(sdk.SDK_VERSION);
const comparison:-1|0|1=protocol.compareVersions('1.0.0','0.1.0');
const raw=protocol.parseFrame(new TextEncoder().encode('{"v":1,"type":"event"}').buffer);
const event=protocol.validateEvent({event:'vote'});
const hello=protocol.validateHello({type:'hello',role:'player',room:'DEMO',token:'example-token'});
const sharpness:number=sdk.validatePattern([{atMs:0,durationMs:40,intensity:0.5}])[0].sharpness;
const feedback=sdk.validateFeedback({mode:'cue',cue:'ui.tap'});
if(feedback.mode==='cue'){const volume:number=feedback.volume;void volume}
const started=games.createGame('bumper-circuit',[{id:'player-1',name:'Player'}],123);
const saved:games.SavedGameState={public:started.state.public,secret:started.state.secret,revision:started.state.revision,rngBox:started.state.rngBox};
const restored=games.restoreGame('bumper-circuit',saved);
const random:number=restored.state.rng();
const gates:24=games.GAMES['sky-slalom'].GATES;
const medal=games.GAMES['sky-slalom'].medalFor({medals:{gold:30,silver:45,bronze:60}},42);
void [binarySent,pacing,checkedRoute,needed,version,comparison,raw,event,hello,sharpness,random,gates,medal,privateView,relay.DEFAULT_RELAY];

function rejectedFeedback() {
 // @ts-expect-error Invalid feedback mode.
 sdk.validateFeedback({mode:'buzz'});
 // @ts-expect-error Rumble needs a duration and both motor strengths.
 sdk.validateFeedback({mode:'rumble',low:1});
 // @ts-expect-error The fallback must be a built-in cue.
 sdk.validateCatalog([{id:'custom',fallback:'custom.again'}],'wss://game.example/ws');
}
void rejectedFeedback;

// Optional look metadata remains part of the existing settings exchange.
typed.reportSettings([{id:'look-body',title:'Body',value:'#aabbcc',options:[['#aabbcc','Own colour']],custom:'color'}, {id:'finish',title:'Finish',value:'mix',options:[['mix','Mix']],looks:[{id:'saved-1',name:'My look',body:'slate',buttons:'sunflower',screen:'amber',effect:'sheen'}]}]);
