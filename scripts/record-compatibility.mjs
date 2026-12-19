#!/usr/bin/env node
// Capture a release's actual transport implementation, or import a native test recording.
// No production service, store, driver or OS input helper is used.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { ControllerHost } from '../adapters/node-host.mjs';
import { Session } from '../src/client.mjs';
import { NEUTRAL } from '../src/controls.mjs';
import { waitFor } from '../testing/index.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=Object.fromEntries(process.argv.slice(2).reduce((pairs,value,index,all)=>{
  if(value.startsWith('--'))pairs.push([value.slice(2),all[index+1]]);return pairs;
},[]));
if(!['web','desktop','ios','android'].includes(args.kind)||!args.source||!args.version||!args.work) {
  throw Error('Use --kind web|desktop|ios|android --source REPOSITORY --ref COMMIT --version VERSION --work TEMP_DIRECTORY [--input NATIVE_RECORDING] [--out FIXTURE]');
}
if(!/^\d+\.\d+\.\d+$/.test(args.version))throw Error('Version must be major.minor.patch');
const source=path.resolve(args.source),work=path.resolve(args.work),recordPort=Number(args.port||49581);
if(!Number.isInteger(recordPort)||recordPort<1024||recordPort>65535)throw Error('Invalid recording port');
const commit=execFileSync('git',['rev-parse','--verify',(args.ref||'HEAD')+'^{commit}'],{cwd:source,encoding:'utf8'}).trim();
await fs.mkdir(work,{recursive:true});
const checkout=path.join(work,args.kind+'-'+args.version+'-'+commit.slice(0,12));
const out=path.resolve(args.out||path.join(root,'tests/compatibility/fixtures',args.kind+'-'+args.version+'.json'));
async function sourceCheckout() {
  await fs.mkdir(checkout,{recursive:true});
  const archive=path.join(work,'source-'+commit+'.tar');
  execFileSync('git',['archive','--format=tar','-o',archive,commit],{cwd:source});
  execFileSync('tar',['-xf',archive,'-C',checkout]);
}
async function run(command,parameters,env=process.env) {
  const logPath=path.join(work,args.kind+'-'+args.version+'-'+path.basename(command)+'.log');
  const log=await fs.open(logPath,'w');
  try {execFileSync(command,parameters,{cwd:checkout,env,stdio:['ignore',log.fd,log.fd]});}
  catch {throw Error('Release capture failed; see '+logPath);}
  finally {await log.close();}
}
async function nativeRecording() {
  await sourceCheckout();
  const templates=path.join(root,'testing/compatibility');
  const hosts=(await fs.readdir(path.join(root,'tests/compatibility/fixtures'))).filter(name=>name.startsWith('desktop-')&&name.endsWith('.json'));
  const capturePath=path.join(work,args.kind+'-'+args.version+'-native.json');
  if(args.kind==='android') {
    const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT;
    if(!sdk)throw Error('Set ANDROID_HOME to an installed SDK; no downloads are made');
    const native=path.resolve(args['native-lib']||path.join(source,'build/datachannel/android'));
    await fs.access(native);await fs.mkdir(path.join(checkout,'build/datachannel'),{recursive:true});
    await fs.symlink(native,path.join(checkout,'build/datachannel/android'),'dir').catch(e=>{if(e.code!=='EEXIST')throw e;});
    await fs.writeFile(path.join(checkout,'local.properties'),'sdk.dir='+sdk+'\n');
    for(const name of ['CompatibilityContext.kt','CompatibilityRecordingTest.kt'])await fs.copyFile(path.join(templates,name),path.join(checkout,'app/src/test/java/controller/plus',name));
    const resources=path.join(checkout,'app/src/test/resources/compatibility-hosts');await fs.mkdir(resources,{recursive:true});
    for(const name of hosts)await fs.copyFile(path.join(root,'tests/compatibility/fixtures',name),path.join(resources,name));
    await fs.writeFile(path.join(resources,'hosts.list'),hosts.join('\n')+'\n');
    const init=path.join(work,'capture.gradle');
    await fs.writeFile(init,"allprojects { tasks.withType(org.gradle.api.tasks.testing.Test).configureEach { systemProperty 'compatibility.recording', System.getenv('COMPATIBILITY_CAPTURE_PATH') } }\n");
    await run('./gradlew',['--offline','--no-daemon','--max-workers=1','-I',init,'-Pkotlin.incremental=false','-Pkotlin.compiler.execution.strategy=in-process','-Dorg.gradle.jvmargs=-Xmx3072m -Dfile.encoding=UTF-8',':app:testDebugUnitTest','--tests','controller.plus.CompatibilityRecordingTest'],{...process.env,COMPATIBILITY_CAPTURE_PATH:capturePath});
  } else {
    if(!args.simulator)throw Error('iOS recording needs --simulator UDID for a caller-owned, silenced simulator');
    const framework=path.resolve(args.framework||path.join(source,'Frameworks/LibDataChannel.xcframework'));
    await fs.access(framework);await fs.mkdir(path.join(checkout,'Frameworks'),{recursive:true});
    await fs.symlink(framework,path.join(checkout,'Frameworks/LibDataChannel.xcframework'),'dir').catch(e=>{if(e.code!=='EEXIST')throw e;});
    await fs.copyFile(path.join(templates,'CompatibilityRecordingTests.swift'),path.join(checkout,'CompatibilityRecordingTests.swift'));
    const resources=path.join(checkout,'CompatibilityHosts');await fs.mkdir(resources,{recursive:true});
    for(const name of hosts)await fs.copyFile(path.join(root,'tests/compatibility/fixtures',name),path.join(resources,name));
    // A blank test host avoids initializing StoreKit, analytics, sensors and the normal UI.
    await fs.writeFile(path.join(checkout,'Sources/App.swift'),`import UIKit\n@main @MainActor final class AppDelegate: UIResponder, UIApplicationDelegate {\nvar window:UIWindow?\nfunc application(_ app:UIApplication,didFinishLaunchingWithOptions options:[UIApplication.LaunchOptionsKey:Any]?=nil)->Bool {\nUserDefaults.standard.set("off",forKey:"press.sound");UserDefaults.standard.set(false,forKey:"feedback.sound");UserDefaults.standard.set(true,forKey:"feedback.defaults.playtest-v1")\nlet w=UIWindow(frame:UIScreen.main.bounds);w.rootViewController=UIViewController();w.makeKeyAndVisible();window=w;return true\n}\n}\n`);
    await run('python3',['-c',"import plistlib;from pathlib import Path;p=Path('Info.plist');d=plistlib.loads(p.read_bytes());d.pop('UIApplicationSceneManifest',None);d['ControllerPlusAnalyticsURL']='';d['ControllerPlusTrackingURL']='';p.write_bytes(plistlib.dumps(d))"]);
    const spec={name:'Compatibility',options:{deploymentTarget:{iOS:'17.0'}},settings:{base:{SWIFT_VERSION:'5.0',TARGETED_DEVICE_FAMILY:'1,2',CODE_SIGNING_ALLOWED:'NO'}},targets:{ControllerPlus:{type:'application',platform:'iOS',sources:[{path:'Sources'},{path:'Resources',buildPhase:'resources'},{path:'Assets.xcassets'}],settings:{base:{PRODUCT_BUNDLE_IDENTIFIER:'controller.plus',PRODUCT_NAME:'controller-plus',PRODUCT_MODULE_NAME:'ControllerPlus',INFOPLIST_FILE:'Info.plist',GENERATE_INFOPLIST_FILE:'NO'}},dependencies:[{framework:'Frameworks/LibDataChannel.xcframework',embed:false},{sdk:'libc++.tbd'}]},CompatibilityTests:{type:'bundle.unit-test',platform:'iOS',sources:[{path:'CompatibilityRecordingTests.swift'},{path:'CompatibilityHosts',type:'folder',buildPhase:'resources'}],settings:{base:{TEST_HOST:'$(BUILT_PRODUCTS_DIR)/controller-plus.app/controller-plus',BUNDLE_LOADER:'$(TEST_HOST)',PRODUCT_BUNDLE_IDENTIFIER:'tests.controller.plus',GENERATE_INFOPLIST_FILE:'YES'}},dependencies:[{target:'ControllerPlus'}]}},schemes:{Compatibility:{build:{targets:{ControllerPlus:'all',CompatibilityTests:['test']}},test:{targets:['CompatibilityTests'],commandLineArguments:{'--capture':true}}}}};
    const specPath=path.join(checkout,'compatibility-project.json');await fs.writeFile(specPath,JSON.stringify(spec,null,2));
    await run('xcodegen',['generate','--spec',specPath]);
    await run('xcodebuild',['-project',path.join(checkout,'Compatibility.xcodeproj'),'-scheme','Compatibility','-configuration','Debug','-destination','platform=iOS Simulator,id='+args.simulator,'-derivedDataPath',path.join(checkout,'derived'),'-parallel-testing-enabled','NO','-jobs','2','test']);
    const container=execFileSync('xcrun',['simctl','get_app_container',args.simulator,'controller.plus','data'],{encoding:'utf8'}).trim();
    await fs.copyFile(path.join(container,'Documents/compatibility-recording.json'),capturePath);
  }
  return JSON.parse(await fs.readFile(capturePath,'utf8'));
}
let artifact;
if(args.input) {
  artifact=JSON.parse(await fs.readFile(path.resolve(args.input),'utf8'));
  if(artifact.schema!==1||artifact.kind!==args.kind||artifact.version!==args.version||!artifact.frames?.length)throw Error('Recording identity does not match the requested release');
} else {
  if(['ios','android'].includes(args.kind))artifact=await nativeRecording();
  else {
  await sourceCheckout();
  await fs.symlink(path.join(source,'node_modules'),path.join(checkout,'node_modules'),'dir').catch(e=>{if(e.code!=='EEXIST')throw e;});
  const frames=[],observations={},sockets=[];
  const record=(direction,raw,binary=false,injected=false)=>{
    if(binary)frames.push({direction,hex:Buffer.from(raw).toString('hex'),...(injected?{injected:true}:{})});
    else {try{frames.push({direction,json:JSON.parse(String(raw)),...(injected?{injected:true}:{})});}catch{}}
  };
  const attach=socket=>{
    sockets.push(socket);const send=socket.send;
    socket.send=function(raw,...rest){record('host',raw,typeof raw!=='string');return send.call(this,raw,...rest);};
    socket.on('message',(data,binary)=>record('client',data,binary));
    socket.on('close',(code,reason)=>frames.push({direction:'host',close:{code,reason:String(reason)}}));
  };
  let phone,close,host;
  try {
    if(args.kind==='web') {
      const module=await import(pathToFileURL(path.join(checkout,'src/client.mjs')));
      const protocol=await import(pathToFileURL(path.join(checkout,'src/protocol.mjs')));
      if(protocol.SDK_VERSION!==args.version)throw Error('The source SDK version differs');
      const server=http.createServer();await new Promise(r=>server.listen(recordPort,'127.0.0.1',r));
      host=new ControllerHost({server,origin:'http://127.0.0.1:'+recordPort,game:{id:'compatibility',name:'Compatibility fixture',controls:{}}});
      host.wss.prependListener('connection',attach);
      close=async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));};
      phone=module.Session.fromQR(host.credentials().joinURL,{WebSocketImpl:WebSocket,peer:false,reconnect:false,app:{platform:'web',version:protocol.SDK_VERSION},name:'Compatibility'});
    } else {
      const pkg=JSON.parse(await fs.readFile(path.join(checkout,'package.json'),'utf8'));
      if(pkg.version!==args.version)throw Error('The source desktop version differs');
      const {createCompanion}=await import(pathToFileURL(path.join(checkout,'runtime/bridge.mjs')));
      class RecorderServer extends WebSocketServer {emit(type,...rest){if(type==='connection')attach(rest[0]);return super.emit(type,...rest);}}
      host=createCompanion({port:recordPort,host:'127.0.0.1',startHelper:false,asset:async()=>Buffer.from('local fixture'),WebSocketServerImpl:RecorderServer,
        computer:{name:'Compatibility host',os:'macOS',version:args.version},readApps:async()=>[],readSteamLibrary:async()=>[],
        actionRunner:async()=>{throw Error('OS actions are disabled in compatibility recordings');}});
      const address=await host.listen();close=()=>host.close();
      const q=new URLSearchParams(new URL(address.joinURL).hash.slice(1));
      phone=new Session({endpoint:'ws://127.0.0.1:'+recordPort+'/ws',room:host.room,token:q.get('token'),WebSocketImpl:WebSocket,peer:false,reconnect:false,name:'Compatibility',app:{platform:'ios',version:'1.11.0'}});
    }
    const received=[];phone.on('message',f=>received.push(f.type));phone.on('error',()=>{});
    await phone.connect();await waitFor(()=>sockets.length>0);
    const input={...NEUTRAL(),motion:{gyro:[1,2,3],accel:[0,0,1],orientation:[0,0,0,1]}};input.buttons[0]=1;
    phone.input(input,true);phone.event('controller-mode',{mode:'remote',hand:'right'});
    if(args.kind==='web')host.setView(phone.playerId,{kind:'surface',surface:{v:1,id:'compatibility',root:{type:'lcd',title:'Compatibility fixture',text:'Ready'}},legacy:{kind:'waiting',text:'Ready'}});
    phone.send({type:'ping',at:123});await waitFor(()=>frames.some(f=>f.direction==='host'&&f.json?.type==='pong'&&f.json.at===123));
    if(args.kind==='desktop') {
      const before=frames.length;phone.send({type:'compatibility-future'});phone.send({type:'ping',at:456});
      await waitFor(()=>frames.some(f=>f.direction==='host'&&f.json?.type==='pong'&&f.json.at===456));
      observations.unknownFrameErrors=frames.slice(before).filter(f=>f.direction==='host'&&f.json?.type==='error').map(f=>f.json.code);
    }
    observations.inputAccepted=args.kind==='web'?host.players.get(phone.playerId)?.input.buttons[0]===1:host.seats.get(phone.playerId)?.input.buttons[0]===1;
    // Injection is explicit: desktop releases do not themselves enforce game minimums.
    for(const frame of [{v:1,type:'future-extension',value:true},{v:1,type:'update-required',minimum:'99.0.0',game:'Compatibility fixture'},
      {v:1,type:'error',code:'app_update_required',message:'Update Controller+ to play this game.'}]) {
      record('host',JSON.stringify(frame),false,true);
      const socket=sockets[0],send=WebSocket.prototype.send;send.call(socket,JSON.stringify(frame));
    }
    sockets[0].close(4003,'app_update_required');await waitFor(()=>!phone.ready);
    observations.readyAfterRefusal=phone.ready;observations.updateReceived=received.includes('update-required');
    artifact={schema:1,kind:args.kind,version:args.version,frames,observations};
  } finally {phone?.close();await close?.();}
  }
}
if(artifact.kind!==args.kind||artifact.version!==args.version)throw Error('Captured version differs from the requested source');
function sanitize(value,key='') {
  if(Array.isArray(value))return value.map(v=>sanitize(v));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,sanitize(v,k)]));
  if(['token','resume','hostToken','secret','proof','keyProof','nonce','keyPin','fingerprint'].includes(key))return 'compatibility-placeholder';
  if(key==='room'&&typeof value==='string')return 'MATURE';
  if(typeof value==='string'&&/^https?:\/\//.test(value)&&value.includes('#'))return 'http://127.0.0.1:49581/join#v=1&room=MATURE&token=compatibility-placeholder';
  return value;
}
artifact=sanitize({...artifact,source:{commit,component:args.kind==='web'?'src/client.mjs (browser transport)':args.kind==='desktop'?'runtime/bridge.mjs':'native ControllerSession; local test socket'},recordedAt:new Date().toISOString()});
await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify(artifact,null,2)+'\n');
for(const [option,relative] of [['sync-ios','tests/CompatibilityHosts'],['sync-android','app/src/test/resources/compatibility-hosts']]) {
  if(!args[option])continue;
  const target=path.join(path.resolve(args[option]),relative);await fs.mkdir(target,{recursive:true});
  const names=(await fs.readdir(path.join(root,'tests/compatibility/fixtures'))).filter(name=>name.startsWith('desktop-')&&name.endsWith('.json')).sort();
  for(const name of names)await fs.copyFile(path.join(root,'tests/compatibility/fixtures',name),path.join(target,name));
  await fs.writeFile(path.join(target,'hosts.list'),names.join('\n')+'\n');
}
console.log(out);
