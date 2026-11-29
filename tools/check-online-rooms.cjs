// Real-browser room integration: Edge host + Chrome guest, plus offline regression.
const {chromium}=require(process.env.GO_PLAYWRIGHT_PATH||'playwright');
const {createServer}=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),shots=path.join(root,'.cache/online-rooms');
const staticServer=createServer(async(req,res)=>{try{const f=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));if(!f.startsWith(root+path.sep)||f.includes(path.sep+'server'+path.sep)||f.includes(path.sep+'.cache'+path.sep)||f.includes(path.sep+'.git'+path.sep))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.csv':'text/csv','.gif':'image/gif','.png':'image/png','.webp':'image/webp','.mp3':'audio/mpeg'}[path.extname(f)]||'application/octet-stream')+'; charset=utf-8');res.end(await fs.readFile(f));}catch{res.writeHead(404).end();}});
(async()=>{const {createRoomServer}=await import('../server/room-server.mjs');await fs.mkdir(shots,{recursive:true});await new Promise(r=>staticServer.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+staticServer.address().port,rooms=createRoomServer({allowedOrigins:[base]});await rooms.listen(0);const endpoint='ws://127.0.0.1:'+rooms.address().port+'/ws';let edge,chrome;try{
 edge=await chromium.launch({channel:'msedge',headless:true});chrome=await chromium.launch({channel:'chrome',headless:true});
 const host=await edge.newPage({viewport:{width:1280,height:950}}),guest=await chrome.newPage({viewport:{width:1280,height:950}}),third=await chrome.newPage(),errors=[];
 for(const p of [host,guest,third])p.on('pageerror',e=>errors.push(e.message));
 await host.goto(base);await host.locator('#go-app #onlineRoomButton').click();assert.ok(host.url().endsWith('/online.html'));
 for(const p of [guest,third])await p.goto(base+'/online.html');
 for(const p of [host,guest,third]){await p.locator('summary').click();await p.locator('#online-endpoint').fill(endpoint);}
 await host.locator('#online-create').click();await host.locator('#online-room').waitFor({state:'visible'});const code=await host.locator('#online-code').textContent();
 await guest.locator('#online-join-code').fill(code);await guest.locator('#online-join').click();for(const p of [host,guest])await p.getByText('相手：参加中',{exact:true}).waitFor();
 await third.locator('#online-join-code').fill(code);await third.locator('#online-join').click();await third.getByText('部屋は満員です。',{exact:true}).waitFor();
 await third.locator('#online-join-code').fill('AAAAAAAAAAAAAAAA');await third.locator('#online-join').click();await third.getByText('その合言葉の部屋はありません。',{exact:true}).waitFor();
 await host.screenshot({path:path.join(shots,'edge-host.png'),fullPage:true});await guest.screenshot({path:path.join(shots,'chrome-guest.png'),fullPage:true});
 await guest.locator('#online-leave').click();await host.getByText('相手が退出しました。',{exact:true}).waitFor();await host.getByText('相手：入室待ち',{exact:true}).waitFor();
 await guest.locator('#online-join-code').fill(code);await guest.locator('#online-join').click();await host.getByText('相手：参加中',{exact:true}).waitFor();await guest.close();await host.getByText('相手の接続が切れました。',{exact:true}).waitFor();
 await host.locator('#online-leave').click();await host.locator('#online-room').waitFor({state:'hidden'});assert.equal(rooms.inspect().rooms,0);
 await host.setViewportSize({width:390,height:844});await host.locator('#online-create').click();await host.locator('#online-room').waitFor({state:'visible'});assert.ok(await host.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await host.screenshot({path:path.join(shots,'mobile-390.png'),fullPage:true});await host.locator('#online-leave').click();await host.locator('#online-room').waitFor({state:'hidden'});
 // Phase 3: independent teams, lead selection, readiness, cancellation, and initial synchronization.
 await host.locator('#online-create').click();await host.locator('#online-room').waitFor({state:'visible'});const battleCode=await host.locator('#online-code').textContent();
 await third.locator('#online-join-code').fill(battleCode);await third.locator('#online-join').click();
 for(const p of [host,third])await p.getByText('正式CSVの一致を確認しました。',{exact:true}).waitFor();
 const ids=await host.locator('[data-online-pick]').evaluateAll(nodes=>nodes.slice(0,6).map(n=>n.dataset.onlinePick));
 for(const [p,team]of [[host,ids.slice(0,3)],[third,ids.slice(3,6)]])for(const id of team){await p.locator('[data-online-pick="'+id+'"]').click();await p.locator('[data-online-remove="'+id+'"]').waitFor();}
 await host.locator('[data-online-lead="'+ids[2]+'"]').click();await host.waitForFunction(id=>document.querySelector('[data-online-lead="'+id+'"]').disabled,ids[2]);
 await host.locator('#online-ready').click();await host.getByRole('button',{name:'準備完了を取り消す',exact:true}).waitFor();assert.equal(await third.locator('#online-battle').isVisible(),false);
 await host.locator('#online-ready').click();await host.getByRole('button',{name:'準備完了',exact:true}).waitFor();
 await host.locator('#online-ready').click();await host.getByRole('button',{name:'準備完了を取り消す',exact:true}).waitFor();
 await host.locator('[data-online-lead="'+ids[1]+'"]').click();await host.getByRole('button',{name:'準備完了',exact:true}).waitFor();
 const hostName=await host.locator('[data-online-remove="'+ids[1]+'"]').locator('..').locator('..').locator('.slot-name').textContent();
 const guestName=await third.locator('[data-online-remove="'+ids[3]+'"]').locator('..').locator('..').locator('.slot-name').textContent();
 await host.locator('#online-ready').click();await host.getByRole('button',{name:'準備完了を取り消す',exact:true}).waitFor();await third.locator('#online-ready').click();
 for(const p of [host,third])await p.locator('#online-battle-view').waitFor({state:'visible'});
 assert.ok((await host.locator('#playerHud').textContent()).includes(hostName.replace('（先発）','')));assert.ok((await third.locator('#playerHud').textContent()).includes(guestName.replace('（先発）','')));
 for(const p of [host,third]){assert.equal(await p.locator('#enemyHud .hp-value').count(),0);assert.equal(await p.locator('#online-fast').count(),1);assert.equal(await p.evaluate(()=>typeof geneOrderBattle),'undefined');}
 assert.equal(rooms.inspect().battles,1);assert.ok(await host.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await host.screenshot({path:path.join(shots,'initial-edge-mobile.png'),fullPage:true});await third.screenshot({path:path.join(shots,'initial-chrome-pc.png'),fullPage:true});
 await host.locator('#online-battle-leave').click();await host.locator('#online-lobby').waitFor({state:'visible'});await third.getByText('相手が退出・切断したため、この対戦は停止しました。',{exact:true}).waitFor();await third.locator('#online-battle-leave').click();await third.locator('#online-lobby').waitFor({state:'visible'});
 console.log('PASS preparation: separate 3-member teams, lead change, ready/cancel/edit reset, shared battle initial views, private enemy HP, gated actions, no client engine');
 // Closed endpoint errors are visible and do not trap the page.
 await third.locator('#online-endpoint').fill('ws://127.0.0.1:1/ws');await third.locator('#online-create').click();await third.locator('#online-error').filter({hasText:/接続できません/}).waitFor();
 // Existing offline battle still enters and resolves both common dodge inputs.
 await host.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{const create=geneOrderBattle.createBattle;geneOrderBattle.createBattle=options=>(window.__roomOfflineBattle=create(options));},{once:true}));
 await host.goto(base);const ui=host.locator('#go-app');await ui.locator('#battleModeButton').click();await ui.locator('#go-official-mode').selectOption('manual');await ui.locator('[data-go-pick="character_001"]').click();await ui.locator('#setupEnemyModeButton').click();await ui.locator('[data-go-pick="character_002"]').click();await ui.locator('#startButton').click();await ui.locator('#go-fast-battle').check();await ui.locator('#go-battle-bgm').uncheck();await ui.locator('#go-dodge').click();await ui.locator('#go-dodge').click();await host.waitForFunction(()=>__roomOfflineBattle.turn===2&&!document.querySelector('#go-app #go-dodge').disabled);assert.deepEqual(errors,[]);
 console.log('PASS Edge + Chrome: title navigation, create/join, both presence, third-player rejection, invalid code, leave/disconnect, empty-room cleanup');console.log('PASS 390px room controls and visible connection failure; existing offline battle reaches turn 2');
 }finally{await edge?.close();await chrome?.close();await rooms.close();await new Promise(r=>staticServer.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});
