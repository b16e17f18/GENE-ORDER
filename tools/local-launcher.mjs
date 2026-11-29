// Owns two in-process local servers, never kills unrelated Node processes.
import {createServer,createConnection} from 'node:net';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {readFile,writeFile,mkdir,unlink,access} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {ONLINE_CONFIG} from '../online-config.mjs';
import {createLocalHttpServer} from './local-http.mjs';
const ROOT=resolve(fileURLToPath(new URL('../',import.meta.url))),MAGIC='GENE_ORDER_LOCAL_V1';
export function launcherPaths(root=ROOT){const dir=join(root,'.cache','local-launcher'),hash=createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0,24);return {dir,state:join(dir,'instance.json'),pipe:process.platform==='win32'?'\\\\.\\pipe\\gene-order-'+hash:join(dir,'control.sock')};}
function friendly(error,port,kind){if(error.code==='EADDRINUSE')return Error(`ポート${port}は使用中です。別のGOやサーバーが起動していないか確認してください。他のプロセスは停止しません。`);return Error(`${kind}を起動できませんでした。${error.code||error.message}`);}
async function listen(server,port){return new Promise((done,reject)=>{const bad=e=>{server.off('listening',ready);reject(e);},ready=()=>{server.off('error',bad);done(server.address());};server.once('error',bad);server.once('listening',ready);server.listen(port,'127.0.0.1');});}
export async function checkPrerequisites(root=ROOT){
 if(Number(process.versions.node.split('.')[0])<22)throw Error('Node.js 22以上が必要です。Node.jsを更新してください。');
 await access(join(root,'index.html')).catch(()=>{throw Error('ゲームのindex.htmlが見つかりません。リポジトリ全体を配置してください。');});
 try{const require=createRequire(join(root,'server','package.json'));const actual=require('ws/package.json'),expected=JSON.parse(await readFile(join(root,'server','package.json'),'utf8')).dependencies.ws;if(actual.version!==expected)throw Error();}
 catch{throw Error('必要な通信パッケージが未導入、または指定バージョンと異なります。「GENE ORDER 初回準備.bat」を実行してから、もう一度起動してください。');}
}
export function openDefaultBrowser(url){
 if(process.platform!=='win32')return Promise.reject(Error('この起動機能はWindows用です。'));
 if(!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url))return Promise.reject(Error('ローカルURLが不正です。'));
 return new Promise((done,reject)=>{const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',`Start-Process -FilePath '${url}' -ErrorAction Stop`],{windowsHide:true,stdio:'ignore'});const timer=setTimeout(()=>{child.kill();reject(Error('ブラウザの起動がタイムアウトしました。既定のブラウザ設定を確認してください。'));},8000);child.once('error',()=>{clearTimeout(timer);reject(Error('ブラウザを開けません。Windowsの既定のブラウザ設定を確認してください。'));});child.once('exit',code=>{clearTimeout(timer);code===0?done():reject(Error('ブラウザを開けません。Windowsの既定のブラウザ設定を確認してください。'));});});
}
export async function stopLocalGame(root=ROOT){
 const paths=launcherPaths(root);let info;try{info=JSON.parse(await readFile(paths.state,'utf8'));}catch{throw Error('起動中のGOが見つかりません。「GENE ORDER 起動.bat」から起動してください。');}
 if(info.protocol!==MAGIC||!/^[a-f0-9]{64}$/.test(info.key))throw Error('GOの起動情報を確認できません。他のプロセスは停止しません。');
 await new Promise((done,reject)=>{const socket=createConnection(paths.pipe);let body='';socket.setTimeout(3000);socket.once('connect',()=>socket.write(JSON.stringify({protocol:MAGIC,key:info.key,action:'stop'})+'\n'));socket.on('data',b=>body+=b);socket.once('end',()=>{try{if(JSON.parse(body).ok)done();else reject(Error());}catch{reject(Error('GOの終了要求を確認できません。他のプロセスは停止しません。'));}});socket.once('error',()=>reject(Error('GOの管理プロセスが見つかりません。他のプロセスは停止しません。')));socket.once('timeout',()=>{socket.destroy();reject(Error('GOの終了応答がありません。他のプロセスは停止しません。'));});});
 const until=Date.now()+10000;while(Date.now()<until){try{if(JSON.parse(await readFile(paths.state,'utf8')).key!==info.key)return;}catch{return;}await new Promise(r=>setTimeout(r,30));}
 throw Error('GOの終了確認がタイムアウトしました。起動ウィンドウを確認してください。他のプロセスは停止しません。');
}
export async function startLocalGame({root=ROOT,webPort=8000,roomPort=ONLINE_CONFIG.localServer.port,browser=openDefaultBrowser,report=console.log,loadRooms=()=>import('../server/room-server.mjs')}={}){
 const paths=launcherPaths(root);await mkdir(paths.dir,{recursive:true});const key=randomBytes(32).toString('hex');let web,room,closing=false,closePromise,resolveClosed;
 let finishStartup;const startupDone=new Promise(done=>finishStartup=done);
 const closed=new Promise(done=>resolveClosed=done),sockets=new Set();
 const control=createServer(socket=>{sockets.add(socket);socket.setTimeout(1500,()=>socket.destroy());let body='',handled=false;socket.on('error',()=>{});socket.on('data',b=>{if(handled)return;body+=b;if(body.length>1024){socket.destroy();return;}if(!body.includes('\n'))return;handled=true;try{const input=JSON.parse(body.trim()),valid=typeof input.key==='string'&&input.key.length===key.length&&timingSafeEqual(Buffer.from(input.key),Buffer.from(key));if(!valid||input.protocol!==MAGIC||input.action!=='stop')throw Error();socket.end(JSON.stringify({ok:true}));setImmediate(()=>void close());}catch{socket.end(JSON.stringify({ok:false}));}});socket.once('close',()=>sockets.delete(socket));});
 async function close(){if(closePromise)return closePromise;closing=true;closePromise=(async()=>{await startupDone;if(web){const wait=new Promise(done=>web.close(done));web.closeAllConnections();await wait;}if(room)await room.close();for(const s of sockets)s.destroy();if(control.listening)await new Promise(done=>control.close(done));try{const state=JSON.parse(await readFile(paths.state,'utf8'));if(state.key===key)await unlink(paths.state);}catch{}resolveClosed();})();return closePromise;}
 try{
  await new Promise((done,reject)=>{control.once('error',reject);control.listen(paths.pipe,done);}).catch(e=>{if(e.code==='EADDRINUSE')throw Error('GOは既に起動中です。最初の起動ウィンドウ、または「GENE ORDER 終了.bat」を確認してください。');throw e;});
  await writeFile(paths.state,JSON.stringify({protocol:MAGIC,key,pid:process.pid}),{mode:0o600});
  await checkPrerequisites(root);let createRoomServer;try{({createRoomServer}=await loadRooms());}catch{throw Error('通信サーバーを読み込めません。GENE-ORDERのファイル一式と初回準備の完了を確認してください。');}if(closing)throw Error('起動を中止しました。');
  room=createRoomServer({allowedOrigins:[`http://127.0.0.1:${webPort}`,'http://localhost:'+webPort],trustedProxyCidrs:[]});
  await room.listen(roomPort,'127.0.0.1').catch(e=>{throw friendly(e,roomPort,'通信サーバー');});
  if(closing)throw Error('起動を中止しました。');web=createLocalHttpServer(root);const address=await listen(web,webPort).catch(e=>{throw friendly(e,webPort,'HTTPサーバー');});
  const url='http://127.0.0.1:'+address.port+'/';
  for(const target of [url+'__go_local_health','http://127.0.0.1:'+room.address().port+'/health']){const response=await fetch(target,{signal:AbortSignal.timeout(5000)});if(!response.ok||(await response.json()).status!=='ok')throw Error('サーバーの起動確認に失敗しました。');}
  if(closing)throw Error('起動を中止しました。');await browser(url);if(closing)throw Error('起動を中止しました。');finishStartup();report('GENE ORDERを起動しました。'+url);report('ブラウザを閉じてもサーバーは動作します。終了はこの画面でEnter、または「GENE ORDER 終了.bat」を実行してください。');
  return {url,web,room,closed,close};
 }catch(error){finishStartup();await close();throw error;}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{if(process.argv[2]==='stop'){await stopLocalGame();console.log('GOの両サーバーの終了を確認しました。');}
  else{const webPort=Number(process.env.GO_HTTP_PORT||8000);if(!Number.isSafeInteger(webPort)||webPort<1||webPort>65535)throw Error('GO_HTTP_PORTには1～65535のポート番号を設定してください。');const game=await startLocalGame({webPort});const lines=createInterface({input:process.stdin,output:process.stdout});lines.on('line',line=>{if(['','q','quit','終了'].includes(line.trim().toLowerCase()))void game.close();});for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>void game.close());await game.closed;lines.close();console.log('GOのサーバーを終了しました。');}
 }catch(error){console.error('起動・終了エラー：'+error.message);process.exitCode=1;}
}
