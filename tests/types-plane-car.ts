import {GAMES, type GameID, type DemoBinding} from '@controller-plus/sdk/games';
import type {ControllerHost} from '@controller-plus/sdk/node-host';
export function runDemo(host:ControllerHost) {
  for(const id of ['plane-demo','car-demo'] as const satisfies readonly GameID[]) {
    const game=GAMES[id],state=game.create([{id:'pilot',name:'Pilot'}],1);
    const binding:DemoBinding=game.connect(host,state,{autoStart:false,modes:{pilot:'keyboard'}});
    const changed:boolean=binding.setMode('pilot','gamepad');void changed;
    binding.tick(1/60);binding.sync();binding.close();
    const features:string[]|undefined=game.definition.features;
    const help:string|undefined=game.definition.instructions?.keyboard;
    void features;void help;
  }
}
