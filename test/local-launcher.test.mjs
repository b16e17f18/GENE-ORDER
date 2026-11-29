import nodeTest from 'node:test';
const test=process.platform==='win32'?nodeTest:(name,fn)=>nodeTest(name,{skip:'Windows起動機能の検証はWindowsで実施'},fn);
import assert from 'node:assert/strict';
import {createServer,createConnection} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {access,readFile,mkdir,writeFile,symlink} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createLocalHttpServer} from '../tools/local-http.mjs';
import {startLocalGame,stopLocalGame,launcherPaths,checkPrerequisites} from '../tools/local-launcher.mjs';
const root=resolve(fileURLToPath(new URL('../',import.meta.url))),silent=()=>{},noBrowser=async()=>{};
async function bind(server,port=0){await new Promise((done,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',done);});return server.address().port;}
async function close(server){if(server.listening)await new Promise(done=>{server.close(done);server.closeAllConnections?.();});}
async function web(t,path=root){const s=createLocalHttpServer(path),port=await bind(s);t.after(()=>close(s));return 'http://127.0.0.1:'+port;}
async function game(t,extra={}){const g=await startLocalGame({webPort:0,roomPort:0,browser:noBrowser,report:silent,...extra});t.after(()=>g.close());return g;}
async function fixtureRoot(){const dir=join(root,'.cache','launcher-fixtures',randomUUID());await mkdir(join(dir,'asset'),{recursive:true});await writeFile(join(dir,'index.html'),'<title>GENE ORDER</title>');return dir;}
async function reusable(port){const s=createServer();await bind(s,port);await close(s);}

test('static server serves the title and UTF-8 JS/MJS/CSV without Python',async t=>{const base=await web(t);assert.match(await(await fetch(base+'/')).text(),/GENE ORDER/);for(const path of ['/go-ui.js','/online-config.mjs','/data/character.csv']){const r=await fetch(base+path);assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/javascript|csv/);assert.equal(r.headers.get('cache-control'),'no-store');}});
test('private runtime, environment, sources and path traversal are not served',async t=>{const base=await web(t);for(const path of ['/server/package.json','/tools/local-launcher.mjs','/.cache/local-launcher/instance.json','/.git/config','/.env','/data/reference/mhb/enemy_party.csv','/%2e%2e%5cserver%5cpackage.json'])assert.equal((await fetch(base+path)).status,404,path);assert.equal((await fetch(base+'/',{method:'POST'})).status,405);});
test('HTTP HEAD and byte ranges preserve streaming semantics',async t=>{const base=await web(t),head=await fetch(base+'/index.html',{method:'HEAD'});assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);const part=await fetch(base+'/index.html',{headers:{Range:'bytes=0-31'}});assert.equal(part.status,206);assert.equal((await part.arrayBuffer()).byteLength,32);assert.equal((await fetch(base+'/index.html',{headers:{Range:'bytes=999999999-'}})).status,416);});
test('junctions cannot expose a private directory or escape the served root',async t=>{const dir=await fixtureRoot();await mkdir(join(dir,'.cache'));await writeFile(join(dir,'.cache','secret.json'),'secret');await symlink(join(dir,'.cache'),join(dir,'asset','private'),'junction');const base=await web(t,dir);assert.equal((await fetch(base+'/asset/private/secret.json')).status,404);});
test('both services bind loopback and are ready before opening the browser',async t=>{let checked=false;const g=await game(t,{browser:async url=>{assert.equal((await fetch(url+'__go_local_health')).status,200);checked=true;}});assert.equal(checked,true);assert.equal(g.web.address().address,'127.0.0.1');assert.equal(g.room.address().address,'127.0.0.1');assert.equal((await fetch('http://127.0.0.1:'+g.room.address().port+'/health')).status,200);});
test('duplicate launch is rejected while the first instance stays operational',async t=>{const g=await game(t);await assert.rejects(()=>game(t),/既に起動中/);assert.equal((await fetch(g.url)).status,200);});
test('stop operation closes only owned services and removes instance state',async t=>{const unrelated=spawn(process.execPath,['-e','console.log("ready");setInterval(()=>{},1000)'],{windowsHide:true,stdio:['ignore','pipe','ignore']});t.after(()=>unrelated.kill());await once(unrelated.stdout,'data');const g=await game(t),ports=[g.web.address().port,g.room.address().port];await stopLocalGame();await g.closed;assert.equal(unrelated.exitCode,null);for(const port of ports)await reusable(port);await assert.rejects(()=>access(launcherPaths().state));});
test('invalid stop credential cannot stop the running instance',async t=>{const g=await game(t);const response=await new Promise((done,reject)=>{const c=createConnection(launcherPaths().pipe);let body='';c.on('error',reject);c.on('connect',()=>c.write(JSON.stringify({protocol:'GENE_ORDER_LOCAL_V1',key:'x'.repeat(64),action:'stop'})+'\n'));c.on('data',b=>body+=b);c.on('end',()=>done(JSON.parse(body)));});assert.equal(response.ok,false);assert.equal((await fetch(g.url)).status,200);});
test('HTTP port collision leaves the existing listener untouched and releases GO communication',async t=>{const blocker=createServer(),port=await bind(blocker);t.after(()=>close(blocker));await assert.rejects(()=>game(t,{webPort:port}),new RegExp('ポート'+port+'は使用中'));assert.equal(blocker.listening,true);await assert.rejects(()=>access(launcherPaths().state));const g=await game(t);assert.equal((await fetch(g.url)).status,200);});
test('communication port collision cleans the manager without touching the existing listener',async t=>{const blocker=createServer(),port=await bind(blocker);t.after(()=>close(blocker));await assert.rejects(()=>game(t,{roomPort:port}),new RegExp('ポート'+port+'は使用中'));assert.equal(blocker.listening,true);await assert.rejects(()=>access(launcherPaths().state));});
test('browser failure rolls back both listeners and permits a clean retry',async t=>{await assert.rejects(()=>game(t,{browser:async()=>{throw Error('ブラウザを開けません');}}),/ブラウザ/);await assert.rejects(()=>access(launcherPaths().state));const g=await game(t);assert.equal((await fetch(g.url)).status,200);});
test('missing dependencies give Japanese first-setup guidance',async()=>{const dir=await fixtureRoot();await mkdir(join(dir,'server'));await writeFile(join(dir,'server','package.json'),JSON.stringify({dependencies:{ws:'0.0.0'}}));await assert.rejects(()=>checkPrerequisites(dir),/初回準備/);});
test('missing title files give a recoverable Japanese error',async()=>{const dir=join(root,'.cache','launcher-fixtures',randomUUID());await mkdir(dir,{recursive:true});await assert.rejects(()=>checkPrerequisites(dir),/index.html/);});
test('PowerShell helper rejects a missing Node path and an old Node version',async()=>{const script=join(root,'tools','go-launcher.ps1');const run=env=>new Promise(done=>{const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',script,'start'],{windowsHide:true,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});let text='';child.stdout.on('data',b=>text+=b);child.stderr.on('data',b=>text+=b);child.on('exit',code=>done({code,text}));});let result=await run({GO_NODE_PATH:join(root,'.cache','missing-node.exe')});assert.equal(result.code,1);assert.match(result.text,/Node.jsが見つかりません/);const dir=await fixtureRoot(),old=join(dir,'old-node.cmd');await writeFile(old,'@echo v20.0.0\r\n');result=await run({GO_NODE_PATH:old});assert.equal(result.code,1);assert.match(result.text,/22以上/);});
test('stop without a running manager never kills another process',async()=>{await assert.rejects(()=>stopLocalGame(),/起動中のGO|管理プロセス/);});

test('stop during startup waits for initialization to settle and leaves no listeners',async()=>{
 let release,entered;const waiting=new Promise(done=>entered=done),pending=startLocalGame({webPort:0,roomPort:0,browser:noBrowser,report:silent,loadRooms:async()=>{entered();await new Promise(done=>release=done);return import('../server/room-server.mjs');}});await waiting;
 const info=JSON.parse(await readFile(launcherPaths().state,'utf8'));
 await new Promise((done,reject)=>{const socket=createConnection(launcherPaths().pipe);socket.on('error',reject);socket.on('connect',()=>socket.write(JSON.stringify({protocol:info.protocol,key:info.key,action:'stop'})+'\n'));socket.on('data',()=>{});socket.on('end',done);});
 await new Promise(setImmediate);release();await assert.rejects(()=>pending,/中止/);await assert.rejects(()=>access(launcherPaths().state));
});
test('communication module load failure rolls back the ownership state',async()=>{
 await assert.rejects(()=>startLocalGame({webPort:0,roomPort:0,browser:noBrowser,report:silent,loadRooms:async()=>{throw Error('Missing module');}}),/通信サーバーを読み込めません/);await assert.rejects(()=>access(launcherPaths().state));
});
