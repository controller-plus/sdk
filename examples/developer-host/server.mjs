// Local developer example. Production games should supply their own host authentication.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {ControllerHost,serveControllerAssets} from '../../adapters/node-host.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),port=Number(process.env.PORT||4340);
// Phones reach this computer over its Wi-Fi or Ethernet. The networks of a VPN, WSL or a virtual machine come last.
const virtual=/^(bridge|utun|vmnet|vboxnet|docker|podman|veth|br-|virbr|tailscale|zt|zerotier|ham\d|hamachi|radmin|wg|wireguard|openvpn|tun|tap|llw|awdl|vEthernet|VirtualBox|VMware|Hyper-V)/i,home=/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./;
const rank=(name,address)=>(virtual.test(name)?4:0)+(home.test(address)?0:2)+(name==='en0'?0:1);
const interfaces=Object.entries(os.networkInterfaces()).flatMap(([name,entries])=>(entries||[]).map(a=>({...a,rank:rank(name,a.address)}))).sort((a,b)=>a.rank-b.rank);
const lan=interfaces.find(a=>a.family==='IPv4'&&!a.internal&&!a.address.startsWith('169.254.'))?.address||'127.0.0.1';
const origin=process.env.PUBLIC_ORIGIN||`http://${lan}:${port}`,ownIPs=new Set(['127.0.0.1','::1',...interfaces.map(a=>a.address)]);
const server=http.createServer(async(req,res)=>{
 try{
  if(await serveControllerAssets(req,res))return;
  if(req.method!=='GET'||req.url!=='/'){res.writeHead(404);res.end('Not found.');return;}
  if(!ownIPs.has((req.socket.remoteAddress||'').replace(/^::ffff:/,''))){res.writeHead(403);res.end('Open the host screen on the computer running this example.');return;}
  const qr=await host.qrSVG();
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Controller+ developer host</title><style>body{background:#24252b;color:#eee9da;font:18px system-ui;max-width:560px;margin:70px auto;padding:20px}svg{display:block;background:white;max-width:100%;margin:30px 0}</style><h1>Connect your phone.</h1><p>Scan this QR code with your phone’s camera or the Controller+ app.</p>'+qr+'<p>Game input arrives at your own server. Temporary engine credentials are saved in the local session file.</p>');
 }catch{res.writeHead(500);res.end('The local host could not finish this request.');}
});
const host=new ControllerHost({server,origin,game:{id:'developer-example',name:'Your own game',controls:{primary:'jump',move:['stick.left','dpad']}}});
const pressed=new Map();
host.on('join',({playerId,resumed})=>console.log(resumed?'Controller back:':'Controller joined:',playerId));
host.on('leave',({playerId})=>console.log('Controller left (seat kept for five minutes):',playerId));
host.on('removed',({playerId,reason})=>console.log('Seat removed:',playerId,reason));
host.on('input',({playerId,input})=>{const down=input.buttons[0]>.5;if(down&&!pressed.get(playerId))console.log(playerId,'pressed primary');pressed.set(playerId,down);});
await new Promise(r=>server.listen(port,'0.0.0.0',r));
const state=path.join(root,'.local');await fs.mkdir(state,{recursive:true,mode:0o700});await fs.chmod(state,0o700);
const credentials=path.join(state,'developer-session.json');await fs.writeFile(credentials,JSON.stringify(host.credentials()),{mode:0o600});await fs.chmod(credentials,0o600);
console.log('Host screen:',`http://localhost:${port}/`);console.log('Phone origin:',origin);console.log('Temporary credentials are in .local/developer-session.json. Keep that file private.');
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await host.close();server.close();});
