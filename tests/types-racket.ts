import {GAMES,createGame,type GameID,type RacketModule} from '@controller-plus/sdk/games';
import type {ControllerHost} from '@controller-plus/sdk/node-host';
const id:GameID='racket-demo';
const demo:RacketModule=GAMES[id];
const {state}=createGame(id,[{id:'p',name:'Player'}],1);
const aim:[number,number]=state.public.aimPoint;
const score:number=state.public.score;
const fault:'NET'|'WIDE'|'LONG'|null=state.public.aimFault;
const outcome:'NET'|'WIDE'|'LONG'|'MISS'|undefined=state.public.outcome?.kind;
const wallPoints:number|undefined=state.public.wallHit?.points;
void [aim,score,fault,outcome,wallPoints];
export function attach(host:ControllerHost,canvas:HTMLCanvasElement){
  const binding=demo.connect(host,state,{autoStart:false,modes:{p:'gamepad'}});
  binding.tick(1/60);binding.sync(true);binding.setMode?.('p','remote');
  demo.render(canvas.getContext('2d')!,state.public,{width:1280,height:720,gameplayOnly:false});
  const position:{x:number;y:number;z:number}=demo.racketPosition(state.public);
  binding.close();demo.disposeRenderer(canvas);return position;
}
