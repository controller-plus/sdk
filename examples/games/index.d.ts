import type {ControlState,PlayerConnection,MotionState} from '../../src/index.js';
import type {RelayRoom} from '../../src/relay-host.js';
import type {ControllerHost} from '../../adapters/node-host.js';
import type {LegacyView,SurfaceView} from '../../src/surface.js';
export interface Player {id:string;name:string;bot?:boolean;color?:string;score?:number;source?:'phone'|'keyboard'|'gamepad';controllerMode?:string;connection?:PlayerConnection;reservedUntil?:number|null;}
export interface GameViewOptions {mode?:string;source?:Player['source'];motion?:MotionState;}
export interface GameConnectOptions {autoStart?:boolean;intervalMs?:number;modes?:Record<string,string>;}
export interface GameDefinition {id:string;name:string;genre:string;description:string;players:string;minPlayers:number;maxPlayers:number;controls:Record<string,unknown>;privateView:string;duration:number;bots?:boolean;modes?:string[];motion?:string;renderer?:string;types?:string[];features?:string[];instructions?:Record<string,string>;
  /** For each kind of controller, what to press and what it does: `[['GAS', 'Drive'], …]`. */
  help?:Record<string,Array<[string,string]>>;}
export interface SavedGameState {public:{id:string;phase:string;time:number;countdown:number;players:Player[];result:Record<string,unknown>|null;[key:string]:unknown};secret:Record<string,unknown>;revision:number;rngBox:{s:number};[key:string]:unknown;}
export interface GameRandom {():number;box:{s:number};}
export interface GameState extends SavedGameState {rng:GameRandom;}
export interface GameModule {definition:GameDefinition;create(players:Player[],seed:number,options?:Record<string,unknown>):GameState;step(game:GameState,input:Record<string,ControlState>,dt:number):void;event(game:GameState,playerId:string,event:string,payload:Record<string,unknown>):boolean;view(game:GameState,playerId:string,options?:GameViewOptions):LegacyView|SurfaceView;lobbyView?(again?:boolean,options?:GameViewOptions):LegacyView|SurfaceView;connect(host:ControllerHost|RelayRoom,game:GameState,options?:GameConnectOptions):GameBinding;advance?(game:GameState):void;feedback?(prev:{id:string;effectId:number}|null,next:SavedGameState['public']):{playerId:string;id:string;low:number;high:number;durationMs:number}[];connections?(game:GameState,api:RelayRoom|ControllerHost,input:Record<string,ControlState>):()=>void;
  /** Optional: the shared scene asks the game for its in-between state while drawing between two snapshots (Rally Court, Gamepad Demo). */
  interpolate?(view:SavedGameState['public'],a:SavedGameState['public'],b:SavedGameState['public'],t:number,dt:number):SavedGameState['public'];}
export interface FlightModule extends GameModule {GATES:24;medalFor(state:{medals:{gold:number;silver:number;bronze:number}},total?:number|null):'gold'|'silver'|'bronze'|null;}
export interface GameBinding {inputs:Record<string,ControlState>;tick(dt:number):void;sync(force?:boolean):void;close():void;setMode?(playerId:string,mode:string,options?:{hand?:'left'|'right'}):boolean;}
export type RacketFault='NET'|'WIDE'|'LONG';
export type RacketPublicState=SavedGameState['public'] & {
  score:number;rally:number;best:number;streak:number;bestChain?:number;lit:number;
  face:[number,number];aimFace:[number,number];aimBase:number|null;
  aimPoint:[number,number];aimTarget:number;aimFault:RacketFault|null;
  wallHit:{at:number;x:number;y:number;target:number;bull:boolean;lit:boolean;points:number;chain?:number;broken?:number}|null;
  outcome:{kind:RacketFault|'MISS';at:number;rally:number;chain?:number;side?:'left'|'right'}|null;firstServe?:boolean;
};
export type RacketGameState=GameState & {public:RacketPublicState};
export interface RacketModule extends GameModule {
  create(players:Player[],seed:number,options?:Record<string,unknown>):RacketGameState;
  connect(host:ControllerHost|RelayRoom,game:GameState,options?:{autoStart?:boolean;intervalMs?:number;modes?:Record<string,string>}):GameBinding;
  render(ctx:CanvasRenderingContext2D,state:GameState|SavedGameState['public'],options?:{width?:number;height?:number;time?:number;gameplayOnly?:boolean}):void;
  disposeRenderer(canvas:HTMLCanvasElement):void;
  racketPosition(state:SavedGameState['public']):{x:number;y:number;z:number};
}
export interface DemoBinding extends GameBinding {setMode(playerId:string,mode:string,options?:{hand?:'left'|'right'}):boolean;}
export interface FreeRoamModule extends GameModule {connect(host:RelayRoom|ControllerHost,game:GameState,options?:GameConnectOptions):DemoBinding;render(ctx:CanvasRenderingContext2D,state:SavedGameState['public'],options?:{time?:number;width?:number;height?:number;gameplayOnly?:boolean;reducedMotion?:boolean;fx?:{draw(layer:string,ctx:CanvasRenderingContext2D):void}}):void;}
export interface GamepadDemoModule extends GameModule {connect(host:RelayRoom|ControllerHost,game:GameState,options?:GameConnectOptions):DemoBinding;render(ctx:CanvasRenderingContext2D,state:GameState|GameState['public']|null,options?:{width?:number;height?:number;time?:number;gameplayOnly?:boolean;fx?:{draw(layer:string,ctx:CanvasRenderingContext2D):void}}):void;}
/** Shooter Demo: the phone is a light gun. `stage` runs centre (a shot at the middle of the screen), corner1, corner2, countdown, play, paused, over. */
export type ShooterStage='centre'|'corner1'|'corner2'|'countdown'|'play'|'paused'|'over';
export interface ShooterTarget {id:number;type:'can'|'bottle';phase:'rise'|'rest'|'air'|'down';x:number;y:number;z:number;vx:number;vy:number;vz:number;hits:number;tossed?:boolean;}
export type ShooterPublicState=SavedGameState['public'] & {
  /** 'range' is Shooter Demo; 'run' is Run and Gun Demo, the same gun with a character to run about. */
  variant:'range'|'run';
  stage:ShooterStage;after:'round'|'resume'|'over';count:number;calibrated:boolean;assist:boolean;
  /** The line of the phone the player points with, read from the three shots of a line-up. */
  axis:'top'|'bottom'|'back'|'front'|'right'|'left'|null;
  /** The map from where the phone points to the screen (aimMap), once the gun is lined up. */
  map:{yaw:number;x:number;y:number;right:number;up:number;short?:{x:boolean;y:boolean}}|null;
  /** What the last line-up measured: how large the screen looks from the player (degrees), on
   *  which of x and y the shots were too close together ('', 'x', 'y' or 'xy'), how far the
   *  phone turned right and tipped down between the two corner shots, and how far above level
   *  it pointed at the first (degrees). */
  lineup:{id:number;axis:'top'|'bottom'|'back'|'front'|'right'|'left';wide:number;tall:number;short:string;right:number;down:number;level:number}|null;
  /** The crosshair on the 16:9 playfield, as fractions (x right, y down). `aimRate` is how fast
   *  it moves per second when a stick or keys move it. */
  aim:[number,number];aimRate:[number,number];
  /** With a phone that points: its pose a moment ago (orientation x, y, z, w) and how it turns
   *  (radians a second about the world's axes). A picture carries the crosshair on from it. */
  /** The phone's pose for the picture (in Run and Gun Demo's first person drawn a little in the past so late samples still move smoothly: town-view.mjs). */
  drawPose:{q:[number,number,number,number];omega:[number,number,number]}|null;
  ammo:number;reload:number;score:number;best:number;shots:number;hits:number;streak:number;clock:number;round:number;
  /** The gun in hand: the six-shooter, or the gatling gun once its crate was shot (`crate`: the
   *  crate still stands; `heat`: 0 to 1, how hot the gatling's barrels are). */
  gun:'revolver'|'gatling';crate:boolean;heat:number;
  targets:ShooterTarget[];effects:Array<{id:number;type:string;at:number;[key:string]:unknown}>;
};
export type ShooterGameState=GameState & {public:ShooterPublicState};
/** Run and Gun Demo: Shooter Demo's state, as a first-person game in a town (town.mjs; metres, x
 *  to the east, z to the south, a yaw of 0 looking north and larger to the right). `hero` is the
 *  player: where it stands and looks (`yaw`, `pitch` in radians), its heading (`base`, `tilt`: where
 *  it looks with the phone at the middle of the screen), how fast it walks (`vx`, `vz`) and turns
 *  (`wy`, `wp`), and `hurtAt`, the game time a tumbleweed last reached it. `boards`
 *  are the outlaw boards standing or falling (`spot` indexes SPOTS; `at` when it rose, `until`
 *  when it fires). `targets` are the cans and bottles on the rails (`slot` indexes SLOTS). */
export type RunAndGunPublicState=ShooterPublicState & {
  variant:'run';hero:{x:number;z:number;yaw:number;pitch:number;base:number;tilt:number;vx:number;vz:number;wy:number;wp:number;hurtAt:number};
  boards:Array<{id:number;spot:number;phase:'up'|'shot'|'bang'|'gone';at:number;until:number;hitAt:number|null;bangAt:number|null}>;
  stars:Array<{id:number;x:number;z:number;at:number;from:[number,number,number]}>;
  weeds:Array<{id:number;x:number;z:number;vx:number;vz:number;rolled:number;length:number;roll:number}>;
  grabbed:number;outlaws:number;bangs:number;boardAt:number|null;weedAt:number|null;
  spotAt:Record<string,number>;refill:Record<string,number>;lock:'outlaw'|'can'|'bottle'|'weed'|'crate'|null;
};
export type RunAndGunGameState=GameState & {public:RunAndGunPublicState};
export interface ShooterModule extends GameModule {
  create(players:Player[],seed:number,options?:{mode?:'remote'|'gamepad'|'keyboard';hand?:'left'|'right'}):ShooterGameState;
  connect(host:ControllerHost|RelayRoom,game:GameState,options?:GameConnectOptions):DemoBinding;
  render(ctx:CanvasRenderingContext2D,state:GameState|SavedGameState['public']|null,options?:{width?:number;height?:number;time?:number;gameplayOnly?:boolean;fx?:{draw(layer:string,ctx:CanvasRenderingContext2D):void}}):void;
  RULES:Readonly<{round:number;shots:number;reload:number;quickReload:number;between:number;latch:number;assist:number;lead:number;edge:number;rise:number;steady:number}>;
}
export interface RunAndGunModule extends GameModule {
  create(players:Player[],seed:number,options?:{mode?:'remote'|'gamepad'|'keyboard';hand?:'left'|'right'}):RunAndGunGameState;
  connect(host:ControllerHost|RelayRoom,game:GameState,options?:GameConnectOptions):DemoBinding;
  render(ctx:CanvasRenderingContext2D,state:GameState|SavedGameState['public']|null,options?:{width?:number;height?:number;time?:number;gameplayOnly?:boolean;fx?:{draw(layer:string,ctx:CanvasRenderingContext2D):void}}):void;
  /** The range's numbers with this game's laid over them (town-play.mjs): more help with a shot
   *  (`assist`, `assistAir`, and `pad` more on a gamepad), walking `speed`, turning, the outlaw
   *  boards, the stars, the rails' refill and the tumbleweeds. */
  RULES:Readonly<{round:number;shots:number;reload:number;assist:number;assistAir:number;pad:number;speed:number;gravity:number;star:number;starFall:number;starLife:number;reach:number;refill:number;
    turn:Readonly<{past:number;most:number;glass:number;tilt:number;pad:number;keys:number;sticky:number;track:number}>;
    board:Readonly<{points:number;quick:number;quickTime:number;cost:number;stayFirst:number;stayLast:number;warn:number;rise:number;first:number;gapFirst:number;gapLast:number;near:number;steep:number}>;
    weed:Readonly<{speed:number;first:number;every:number;points:number;cost:number;daze:number;safe:number}>}>;
}
export type GameID='racket-demo'|'shooter-demo'|'run-and-gun-demo'|'plane-demo'|'car-demo'|'gamepad-demo'|'bumper-circuit'|'sky-slalom'|'orbit-crew'|'midnight-table'|'ink-heist'|'signal-vault'|'rally-court';
export const GAMES:Readonly<Record<Exclude<GameID,'sky-slalom'|'racket-demo'|'shooter-demo'|'run-and-gun-demo'|'plane-demo'|'car-demo'|'gamepad-demo'>,GameModule>&{'sky-slalom':FlightModule;'racket-demo':RacketModule;'shooter-demo':ShooterModule;'run-and-gun-demo':RunAndGunModule;'plane-demo':FreeRoamModule;'car-demo':FreeRoamModule;'gamepad-demo':GamepadDemoModule}>;
export const GAME_LIST:readonly GameDefinition[];
export function createGame<ID extends GameID>(id:ID,players:Player[],seed:number,options?:Record<string,unknown>):{module:typeof GAMES[ID];state:ID extends 'racket-demo'?RacketGameState:ID extends 'shooter-demo'?ShooterGameState:ID extends 'run-and-gun-demo'?RunAndGunGameState:GameState};
export function createGame(id:string,players:Player[],seed:number,options?:Record<string,unknown>):{module:GameModule;state:GameState};
export function restoreGame<ID extends GameID>(id:ID,state:SavedGameState):{module:typeof GAMES[ID];state:ID extends 'racket-demo'?RacketGameState:ID extends 'shooter-demo'?ShooterGameState:ID extends 'run-and-gun-demo'?RunAndGunGameState:GameState};
export function restoreGame(id:string,state:SavedGameState):{module:GameModule;state:GameState};
