import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {loadRuntimeConfig,createClientAddressResolver} from '../server/runtime-config.mjs';
import {createRoomServer} from '../server/room-server.mjs';
const {WebSocket}=createRequire(new URL('../server/package.json',import.meta.url))('ws');
const origin='https://b16e17f18.github.io';
const req=(remote,header)=>({socket:{remoteAddress:remote},headers:header===undefined?{}:{'x-forwarded-for':header}});

test('local CLI defaults remain loopback:8787 with local origins',()=>{const c=loadRuntimeConfig({});assert.equal(c.host,'127.0.0.1');assert.equal(c.port,8787);assert.deepEqual(c.trustedProxyCidrs,[]);assert.deepEqual(c.allowedOrigins,['http://127.0.0.1:8000','http://localhost:8000']);});
test('production binds all interfaces and reads PORT plus explicit HTTPS origins',()=>{const c=loadRuntimeConfig({NODE_ENV:'production',PORT:'12345',GO_ALLOWED_ORIGINS:origin});assert.equal(c.host,'0.0.0.0');assert.equal(c.port,12345);assert.deepEqual(c.allowedOrigins,[origin]);assert.equal(c.reconnectGraceMs,60000);});
test('production refuses missing PORT/origins and local HTTP fallback',()=>{
 for(const env of [{NODE_ENV:'production',PORT:'10000'},{NODE_ENV:'production',GO_ALLOWED_ORIGINS:origin},{NODE_ENV:'production',PORT:'10000',GO_ALLOWED_ORIGINS:'http://localhost:8000'}])assert.throws(()=>loadRuntimeConfig(env));
});
test('invalid startup ports and unsafe origins fail without echoing their values',()=>{
 for(const port of ['0','-1','65536','12.5','','secret-invalid-port'])assert.throws(()=>loadRuntimeConfig({PORT:port}),/Invalid PORT/);
 for(const allowed of ['*','https://b16e17f18.github.io/GENE-ORDER','https://user:secret@example.test','https://example.test,'])assert.throws(()=>loadRuntimeConfig({GO_ALLOWED_ORIGINS:allowed}),/Invalid GO_ALLOWED_ORIGINS/);
});
test('server-only proxy config is explicit and unsafe catch-all CIDRs are rejected',()=>{
 const c=loadRuntimeConfig({GO_TRUSTED_PROXY_CIDRS:'127.0.0.1/32,::1/128'});assert.equal(c.trustedProxyCidrs.length,2);
 for(const cidrs of [['0.0.0.0/0'],['::/0'],['bad'],['127.0.0.1/33'],['::1/129'],['127.0.0.1/']])assert.throws(()=>createClientAddressResolver(cidrs));
});
test('untrusted direct callers cannot spoof their address using forwarded headers',()=>{const address=createClientAddressResolver();assert.equal(address(req('::ffff:127.0.0.1','203.0.113.10')),'127.0.0.1');});
test('trusted proxy chain is read right-to-left, ignoring a caller-supplied leading address',()=>{
 const address=createClientAddressResolver(['127.0.0.1/32','10.0.0.0/24']);assert.equal(address(req('127.0.0.1','203.0.113.77, 198.51.100.5, 10.0.0.8')),'198.51.100.5');
});
test('trusted proxy requires a bounded, valid client chain',()=>{
 const address=createClientAddressResolver(['127.0.0.1/32']);for(const h of [undefined,'','unknown','198.51.100.4:123','198.51.100.4, bad',Array(17).fill('198.51.100.4').join(','),'x'.repeat(1025),'127.0.0.1'])assert.equal(address(req('127.0.0.1',h)),null);
});
test('IPv6 client aliases normalize consistently for address-based limits',()=>{
 const address=createClientAddressResolver(['::1/128']);assert.equal(address(req('::1','2001:0DB8:0:0:0:0:0:1')),'2001:db8::1');
});
async function setup(t,options={}){
 const app=createRoomServer({allowedOrigins:[origin],...options});await app.listen(0);const clients=[];t.after(async()=>{for(const ws of clients)ws.terminate();await app.close();});
 const connect=async (headers={},allowed=origin)=>{const ws=new WebSocket('ws://127.0.0.1:'+app.address().port+'/ws',{origin:allowed,headers});clients.push(ws);ws.on('error',()=>{});return ws;};
 return {app,connect};
}
test('trusted client-address resolution preserves separate quotas while forged prefixes do not bypass them',async t=>{
 const f=await setup(t,{trustedProxyCidrs:['127.0.0.1/32'],limits:{connectionsPerAddress:1}}),a=await f.connect({'X-Forwarded-For':'198.51.100.1'});await once(a,'open');
 const b=await f.connect({'X-Forwarded-For':'203.0.113.77,198.51.100.1'});assert.match((await once(b,'error'))[0].message,/429/);
 const c=await f.connect({'X-Forwarded-For':'198.51.100.2'});await once(c,'open');assert.equal(f.app.inspect().connections,2);
});
test('default proxy distrust keeps quotas effective despite arbitrary XFF values',async t=>{
 const f=await setup(t,{limits:{connectionsPerAddress:1}}),a=await f.connect({'X-Forwarded-For':'198.51.100.1'});await once(a,'open');const b=await f.connect({'X-Forwarded-For':'198.51.100.2'});assert.match((await once(b,'error'))[0].message,/429/);
});
test('missing trusted forwarding and forbidden Origin are rejected, while health remains available',async t=>{
 const f=await setup(t,{trustedProxyCidrs:['127.0.0.1/32']});let ws=await f.connect();assert.match((await once(ws,'error'))[0].message,/400/);ws=await f.connect({'X-Forwarded-For':'198.51.100.2'},'https://evil.example');assert.match((await once(ws,'error'))[0].message,/403/);const res=await fetch('http://127.0.0.1:'+f.app.address().port+'/health');assert.equal(res.status,200);assert.deepEqual(await res.json(),{status:'ok',protocol:1});assert.equal(res.headers.get('cache-control'),'no-store');
});
async function availablePort(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
for(const mode of ['development','production'])test('real Node process starts from PORT env and responds to health: '+mode,async t=>{
 const port=await availablePort(),env={...process.env,NODE_ENV:mode,HOST:mode==='production'?'0.0.0.0':'127.0.0.1',PORT:String(port),GO_ALLOWED_ORIGINS:origin,GO_TRUSTED_PROXY_CIDRS:'',GO_RECONNECT_GRACE_MS:'60000'};
 const child=spawn(process.execPath,['server/room-server.mjs'],{cwd:new URL('../',import.meta.url),env,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 t.after(async()=>{if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}});
 await new Promise((done,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timeout')),5000);const check=()=>{if(output.includes('room server listening')){clearTimeout(timer);child.stdout.off('data',check);done();}};child.stdout.on('data',check);child.once('exit',()=>{clearTimeout(timer);reject(Error('Server failed to start'));});});
 assert.match(output,new RegExp(':'+port));assert.equal((await fetch('http://127.0.0.1:'+port+'/health')).status,200);assert.equal(/token|seed/i.test(output),false);
});
test('deployment manifest retains the repository root, one process, manual deploy and no fabricated WSS URL',()=>{
 const text=readFileSync(new URL('../render.yaml',import.meta.url),'utf8');assert.match(text,/numInstances: 1/);assert.match(text,/autoDeployTrigger: 'off'/);assert.match(text,/healthCheckPath: \/health/);assert.match(text,/startCommand: node server\/room-server.mjs/);assert.match(text,/install --frozen-lockfile --prod/);assert.equal(text.includes('rootDir: server'),false);assert.equal(text.includes('wss://'),false);
});
