// The developer sample's QR code names an address phones can reach, whatever else is installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),session=root+'.local/developer-session.json',PORT=String(49000+process.pid%900);
const card=(address,internal=false)=>[{address,family:'IPv4',internal}];
async function printed(cards){
 const stub='data:text/javascript,'+encodeURIComponent(`import os from 'node:os';import {syncBuiltinESMExports} from 'node:module';os.networkInterfaces=()=>(${JSON.stringify(cards)});syncBuiltinESMExports();`);
 const child=spawn(process.execPath,['--import',stub,'examples/developer-host/server.mjs'],{cwd:root,env:{...process.env,PORT,PUBLIC_ORIGIN:''},stdio:['ignore','pipe','pipe']});
 try{let text='';for await(const part of child.stdout){text+=part;const found=text.match(/http:\/\/([\d.]+):/);if(found)return found[1];}}finally{child.kill();}
}
test('the developer sample prefers Wi-Fi and Ethernet to WSL, Docker and VPN networks',{timeout:30000},async t=>{
 const kept=await fs.readFile(session).catch(()=>null);t.after(()=>kept?fs.writeFile(session,kept,{mode:0o600}):fs.rm(session,{force:true}));
 assert.equal(await printed({'vEthernet (WSL (Hyper-V firewall))':card('172.28.16.1'),'Radmin VPN':card('26.4.5.6'),'Wi-Fi':card('192.168.1.20')}),'192.168.1.20');
 assert.equal(await printed({lo:card('127.0.0.1',true),docker0:card('172.17.0.1'),wlp2s0:card('10.0.0.8')}),'10.0.0.8');
 assert.equal(await printed({en5:card('192.168.7.2'),en0:card('192.168.1.21'),utun4:card('10.8.0.2')}),'192.168.1.21');
 assert.equal(await printed({eth0:card('130.12.4.5'),docker0:card('172.17.0.1')}),'130.12.4.5');
});
