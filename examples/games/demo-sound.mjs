// Procedural TV sound. The host still owns the audio gesture and master mute.
// No browser globals are touched until update() sees an enabled host sound service.
export function createVehicleSound({sound = null, contextFactory} = {}) {
  let ac=null,master,engine,engineGain,engineFilter,gravel,gravelGain,gravelFilter,tyres,tyreGain,boost,boostGain;
  let previous=null,game=null,timeout=null,closed=false;
  const voices=new Set(),events={flare:0,impact:0,gear:0,boost:0};
  let values={enabled:false,muted:true,engineHz:0,engine:0,gravel:0,tyres:0,boost:0};
  const param=(p,v,time=.035)=>p.setTargetAtTime(v,ac.currentTime,time);
  function init() {
    const AC=globalThis.AudioContext||globalThis.webkitAudioContext;
    if(!contextFactory&&!AC)return false;
    ac=contextFactory?contextFactory():new AC({latencyHint:'interactive'});
    master=ac.createGain();master.gain.value=0;
    const limiter=ac.createDynamicsCompressor();limiter.threshold.value=-18;limiter.ratio.value=6;
    master.connect(limiter);limiter.connect(ac.destination);
    engine=ac.createOscillator();engine.type='sawtooth';engineGain=ac.createGain();engineFilter=ac.createBiquadFilter();engineFilter.type='lowpass';
    engine.connect(engineFilter);engineFilter.connect(engineGain);engineGain.connect(master);engineGain.gain.value=0;engine.start();
    const buffer=ac.createBuffer(1,ac.sampleRate*2,ac.sampleRate),data=buffer.getChannelData(0);
    for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1;
    gravel=ac.createBufferSource();gravel.buffer=buffer;gravel.loop=true;
    gravelFilter=ac.createBiquadFilter();gravelFilter.type='lowpass';gravelGain=ac.createGain();gravelGain.gain.value=0;
    gravel.connect(gravelFilter);gravelFilter.connect(gravelGain);gravelGain.connect(master);gravel.start();
    tyres=ac.createOscillator();tyres.type='triangle';tyreGain=ac.createGain();tyreGain.gain.value=0;tyres.connect(tyreGain);tyreGain.connect(master);tyres.start();
    boost=ac.createOscillator();boost.type='sine';boostGain=ac.createGain();boostGain.gain.value=0;boost.connect(boostGain);boostGain.connect(master);boost.start();
    return true;
  }
  function burst(name,strength=1) {
    events[name]++;
    if(!ac||values.muted)return;
    const at=ac.currentTime,noise=name==='flare'||name==='impact',source=noise?ac.createBufferSource():ac.createOscillator();
    const gain=ac.createGain(),filter=ac.createBiquadFilter(),duration=name==='flare'?.42:name==='impact'?.27:.12;
    filter.type='lowpass';filter.frequency.value=name==='flare'?1900:name==='impact'?380:1300;
    if(noise)source.buffer=gravel.buffer;
    else {source.type='triangle';source.frequency.setValueAtTime(name==='gear'?520:220,at);source.frequency.exponentialRampToValueAtTime(65,at+duration);}
    gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime((name==='gear'?.1:.3)*strength,at+.006);gain.gain.exponentialRampToValueAtTime(.0001,at+duration);
    source.connect(filter);filter.connect(gain);gain.connect(master);source.start(at);source.stop(at+duration+.02);voices.add(source);
    source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();voices.delete(source);};
  }
  function update(s) {
    if(closed||!s?.vehicle)return;
    const p=s.vehicle,plane=s.id==='plane-demo',enabled=!!sound?.enabled,muted=!enabled||!!sound?.muted||s.paused||!p.connected;
    values={...values,enabled,muted};
    if(enabled&&!ac)init();
    if(ac) {
      const power=plane?p.throttle:p.gas,rpm=plane?900+power*2300:840+p.rpm*6160;
      values.engineHz=(plane?rpm/30:rpm/30)*(p.shiftCut>0?.72:1);
      values.engine=plane?.055+power*.06:.035+power*.055;
      values.gravel=plane?(p.contact?.length?.07:0):p.offroad?Math.min(.18,p.speed*.004):.004;
      values.tyres=plane?0:p.slip*(p.offroad?.008:.045);values.boost=!plane&&p.boost?.035:0;
      param(master.gain,muted?0:.5,.015);param(engine.frequency,values.engineHz);param(engineGain.gain,values.engine);
      param(engineFilter.frequency,500+power*2200);param(gravelGain.gain,values.gravel);param(gravelFilter.frequency,plane?650:900+p.speed*18);
      param(tyres.frequency,650+Math.abs(p.steer||0)*340);param(tyreGain.gain,values.tyres);param(boost.frequency,180+power*160);param(boostGain.gain,values.boost);
      // Also silence a stopped/discarded render loop, even before it is disposed.
      clearTimeout(timeout);timeout=setTimeout(()=>{if(ac&&ac.state!=='closed')param(master.gain,0,.03);},250);
    }
    const current={flare:p.flareId||0,impact:p.impact?.id||0,gear:p.shiftId||0,boost:!!p.boost};
    if(previous&&game===s.id) {
      for(const name of ['flare','impact','gear'])if(current[name]>previous[name])burst(name,name==='impact'?.35+(p.impact?.strength||0)*.65:1);
      if(current.boost&&!previous.boost)burst('boost');
    }
    previous=current;game=s.id;
  }
  return {update,stats:()=>({...values,events:{...events},voices:voices.size}),dispose(){
    if(closed)return;closed=true;clearTimeout(timeout);
    for(const source of [engine,gravel,tyres,boost,...voices]){try{source?.stop();source?.disconnect();}catch{}}
    voices.clear();master?.disconnect();ac?.close?.().catch?.(()=>{});ac=null;
  }};
}
