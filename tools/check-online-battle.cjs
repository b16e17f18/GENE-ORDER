// Two real browsers, formal CSV only. No client combat formulas or master edits.
const {chromium}=require(process.env.GO_PLAYWRIGHT_PATH||'playwright');
const {createServer}=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const plan=require('./online-test-plan.cjs');
const reconnect=process.env.GO_CHECK_RECONNECT==='1';
const root=path.resolve(__dirname,'..'),shots=path.join(root,'.cache/online-battles');
const staticServer=createServer(async(req,res)=>{try{const f=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));if(!f.startsWith(root+path.sep)||f.includes(path.sep+'server'+path.sep)||f.includes(path.sep+'.cache'+path.sep)||f.includes(path.sep+'.git'+path.sep))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.csv':'text/csv','.gif':'image/gif','.png':'image/png','.webp':'image/webp','.mp3':'audio/mpeg'}[path.extname(f)]||'application/octet-stream')+'; charset=utf-8');res.end(await fs.readFile(f));}catch{res.writeHead(404).end();}});
async function instrument(page){await page.addInitScript(()=>{const Native=WebSocket;window.__onlinePackets=[];window.__onlineSent=[];window.WebSocket=class extends Native{constructor(...args){super(...args);window.__onlineSocket=this;this.addEventListener('message',e=>{const p=JSON.parse(e.data);if(p.type==='resume_token')return;p.at=Date.now();window.__onlinePackets.push(p);if(p.state)window.__onlineState=p.state;if(p.type==='battle_prompt')window.__onlinePrompt=p;if(p.type==='battle_restored'){window.__onlinePrompt=p.prompt;if(p.result)window.__onlineResult=p.result;}if(p.type==='battle_finished')window.__onlineResult=p.result;});}send(data){const p=JSON.parse(data);delete p.token;window.__onlineSent.push({...p,at:Date.now()});super.send(data);}};});}
async function reconnectPage(p,other,reload=false){
 const peerPauses=await other.evaluate(()=>window.__onlinePackets.filter(p=>p.type==='battle_connection'&&p.paused).length);
 const before=await p.evaluate(()=>window.__onlinePackets.filter(p=>p.type==='battle_restored').length);
 if(reload)await p.reload();else await p.evaluate(()=>window.__onlineSocket.close());
 if(!reload)await other.waitForFunction(n=>window.__onlinePackets.filter(p=>p.type==='battle_connection'&&p.paused).length>n,peerPauses);
 await p.waitForFunction(n=>window.__onlinePackets.filter(p=>p.type==='battle_restored').length>n,reload?0:before);
 await p.locator('#online-reconnect-status').filter({hasText:'再接続しました'}).waitFor();
 assert.equal(await p.evaluate(()=>location.search.includes('token')||location.hash.includes('token')),false);
}
async function run(edge,chrome,base,endpoint,mode){
 const contexts=await Promise.all([edge.newContext({viewport:{width:mode==='special'?390:1280,height:950}}),chrome.newContext({viewport:{width:1280,height:950}})]),pages=await Promise.all(contexts.map(c=>c.newPage())),errors=[];
 try{
 for(const p of pages){p.on('pageerror',e=>errors.push(e.message));await instrument(p);await p.goto(base+'/online.html');await p.locator('summary').click();await p.locator('#online-endpoint').fill(endpoint);}
 await pages[0].locator('#online-create').click();await pages[0].locator('#online-code').filter({hasText:/\S/}).waitFor();const code=await pages[0].locator('#online-code').textContent();await pages[1].locator('#online-join-code').fill(code);await pages[1].locator('#online-join').click();
 const teams=mode==='normal'?[['003','016','043'],['002','009','008']]:[['040','035','043'],['043','003','024']];
 for(let side=0;side<2;side++){const p=pages[side];await p.getByText('正式CSVの一致を確認しました。',{exact:true}).waitFor();for(const no of teams[side]){const id='character_'+no;await p.locator('[data-online-pick="'+id+'"]').click();await p.locator('[data-online-remove="'+id+'"]').waitFor();}await p.locator('#online-ready').click();}
 for(const p of pages)await p.locator('#online-battle-view').waitFor({state:'visible'});
 for(const p of pages)await p.locator('#online-fast').check();
 if(mode==='normal')await pages[0].locator('#online-fast').uncheck();
 for(const p of pages){await p.locator('#online-dodge:enabled').waitFor();await p.locator('#enemySprite').click();await p.locator('#enemyInfoPanel').waitFor({state:'visible'});assert.equal(await p.locator('#enemyInfoPanel [data-own-value]').count(),0);await p.locator('[data-online-inspect-back]').click();await p.locator('#glossaryButton').click();assert.equal(await p.locator('#online-details tbody tr').count(),9);await p.locator('[data-online-detail-close]').click();}
 if(reconnect){
  if(mode==='normal'){await reconnectPage(pages[0],pages[1],true);await pages[0].locator('#online-dodge:enabled').waitFor();}
  else{
   const counts=await Promise.all(pages.map(p=>p.evaluate(()=>window.__onlinePackets.filter(p=>p.type==='battle_restored').length)));
   await Promise.all(pages.map(p=>p.evaluate(()=>window.__onlineSocket.close())));
   for(let i=0;i<2;i++){await pages[i].waitForFunction(n=>window.__onlinePackets.filter(p=>p.type==='battle_restored'&&!p.paused).length>n,counts[i]);await pages[i].locator('#online-dodge:enabled').waitFor();}
  }
  for(const p of pages)await p.locator('#online-fast').check();
  if(mode==='normal')await pages[0].locator('#online-fast').uncheck();
 }
 const memo={player:{},enemy:{}},done=[false,false];let actions=0,replacements=0,animationChecked=false,lockedChecked=false,replacementChecked=false,statusChecked=false;const started=Date.now();
 while(!done.every(Boolean)){
  assert.ok(Date.now()-started<90000,mode+' browser timeout');let progressed=false;
  for(let side=0;side<2;side++){
   const p=pages[side];done[side]=await p.evaluate(()=>!!window.__onlineResult);if(done[side])continue;
   const replacement=p.locator('[data-online-replace]:enabled');if(await replacement.count()){if(reconnect&&!replacementChecked){await reconnectPage(p,pages[1-side]);replacementChecked=true;await replacement.first().waitFor({state:'visible'});}await replacement.first().click();await p.locator('[data-online-confirm-switch]').click();replacements++;progressed=true;continue;}
   const canChoose=await p.locator('[data-online-open]:enabled,#online-dodge:enabled,[data-online-skip]:enabled').count();if(!canChoose)continue;
   const input=await p.evaluate(()=>({state:window.__onlineState,prompt:window.__onlinePrompt}));if(input.prompt?.phase!=='choice'||input.prompt.selected.self)continue;
   const action=plan.choose(input.state,input.prompt.controls,side===0?'player':'enemy',mode,memo[side===0?'player':'enemy']);assert.ok(action);
   if(action.type==='switch'){await p.locator('#switchTab').click();await p.locator('[data-online-switch="'+action.index+'"]').click();await p.locator('[data-online-confirm-switch]').click();}
   else if(action.type==='skip')await p.locator('[data-online-skip]').click();
   else if(action.moveId==='skill_000'){await p.locator('#online-dodge').click();await p.locator('[data-online-confirm-dodge]').click();}
   else{await p.locator('[data-online-open="'+action.moveId+'"]').click();await p.locator('[data-online-use="'+action.moveId+'"]').click();}
   actions++;progressed=true;
   if(reconnect&&mode==='normal'&&!lockedChecked&&side===0){await reconnectPage(p,pages[1]);assert.equal(await p.evaluate(()=>window.__onlinePrompt.selected.self),true);lockedChecked=true;}
  }
  if(mode==='normal'&&!animationChecked&&await pages[0].evaluate(()=>window.__onlinePackets.some(p=>p.type==='battle_update'&&p.events.some(e=>e.type==='move')))){await pages[0].locator('.online-attacking').first().waitFor({state:'attached',timeout:8000});assert.ok((await pages[0].locator('#battleLog').textContent()).length>0);if(reconnect)await reconnectPage(pages[0],pages[1]);await pages[0].locator('#online-fast').check();animationChecked=true;}
  if(reconnect&&mode==='special'&&!statusChecked&&await pages[0].evaluate(()=>window.__onlineState.self.statuses.length||window.__onlineState.opponent.statuses.length)){
   const prior=await pages[0].evaluate(()=>window.__onlineState);
   await reconnectPage(pages[0],pages[1]);
   assert.deepEqual(await pages[0].evaluate(()=>window.__onlineState),prior);
   assert.ok(await pages[0].evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   statusChecked=true;
  }
  if(!progressed)await new Promise(r=>setTimeout(r,15));
 }
 if(mode==='normal'&&!reconnect){
  const hostAck=await pages[0].evaluate(()=>window.__onlineSent.find(p=>p.type==='battle_ack'&&p.revision===1)?.at);
  const guestNext=await pages[1].evaluate(()=>window.__onlinePackets.find(p=>p.type==='battle_prompt'&&p.phase==='choice'&&p.turn===2)?.at);
  assert.ok(hostAck&&guestNext>=hostAck,'Next choice must wait for the slower browser ACK');
  assert.ok(animationChecked,'Non-skipped attack animation was observed');
 }
 if(reconnect){const result=await pages[1].evaluate(()=>window.__onlineResult);await reconnectPage(pages[1],pages[0],true);await pages[1].locator('#online-result').waitFor({state:'visible'});assert.equal(await pages[1].evaluate(()=>window.__onlineResult),result);assert.ok(replacementChecked);if(mode==='special')assert.ok(statusChecked);}
 const reports=[];
 for(let side=0;side<2;side++){
  const p=pages[side];await p.locator('#online-result').waitFor({state:'visible'});await p.screenshot({path:path.join(shots,mode+'-'+(side===0?'edge':'chrome')+'.png'),fullPage:true});
  const report=await p.evaluate(()=>{const packets=window.__onlinePackets,updates=packets.filter(p=>p.type==='battle_update'||p.type==='battle_restored').map(p=>({...p,events:p.events||[]})),ids=[...new Set(packets.filter(p=>p.battle_id).map(p=>p.battle_id))];for(const p of updates)for(const s of [p.state,...p.events.map(e=>e.state)])for(const key of ['hp','maxHp','energy','maxEnergy','stats','skills','base','passiveState','energyCharge'])if(Object.hasOwn(s.opponent,key))throw Error('Private opponent field '+key);return {result:window.__onlineResult,turn:window.__onlineState.turn,battleIds:ids,events:[...new Set(updates.flatMap(p=>p.events.map(e=>e.type)))],images:[...new Set(updates.flatMap(p=>p.events.flatMap(e=>[e.state.self.imageSrc,e.state.opponent.imageSrc])))]};});
  assert.equal(report.battleIds.length,1);reports.push(report);assert.equal(await p.evaluate(()=>typeof geneOrderBattle),'undefined');
 }
 assert.equal(reports[0].battleIds[0],reports[1].battleIds[0]);assert.deepEqual(reports.map(r=>r.result).sort(),['lose','win']);assert.equal(reports[0].turn,reports[1].turn);assert.deepEqual(errors,[]);
 if(mode==='special'){for(const type of ['form-changed','status-applied','residual','transformed','replacement'])assert.ok(reports[0].events.includes(type),type);assert.ok(reports[0].images.some(p=>p.includes('character_040_true')));assert.ok(reports[0].images.some(p=>p.includes('character_043_thunder')));}
 console.log(JSON.stringify({mode,reconnect,seed:process.env.GO_TEST_BASE?'server-generated':44004,actions,replacements,turn:reports[0].turn,results:reports.map(r=>r.result),events:reports[0].events,elapsedMs:Date.now()-started}));
 for(const p of pages){await p.locator('#online-battle-leave').click();await p.locator('#online-lobby').waitFor({state:'visible'});}
 }catch(error){for(const p of pages)console.error(JSON.stringify(await p.evaluate(()=>({fast:document.querySelector('#online-fast')?.checked,log:document.querySelector('#battleLog')?.textContent,prompt:window.__onlinePrompt&&{phase:window.__onlinePrompt.phase,revision:window.__onlinePrompt.revision,selected:window.__onlinePrompt.selected},received:window.__onlinePackets.filter(p=>['battle_update','battle_prompt'].includes(p.type)).slice(-7).map(p=>({type:p.type,turn:p.turn,revision:p.revision,phase:p.phase,at:p.at})),sent:window.__onlineSent.slice(-7)}))));throw error;}finally{for(const c of contexts)await c.close();}
}
(async()=>{if(process.env.GO_TEST_LAUNCHER==='1'){const {startLocalGame}=await import('./local-launcher.mjs'),{createRoomServer}=await import('../server/room-server.mjs'),{loadBattleAdapter}=await import('../server/battle-adapter.mjs');const real=loadBattleAdapter(),adapter={...real,createBattle:options=>real.createBattle({...options,seed:44004})};const game=await startLocalGame({webPort:Number(process.env.GO_LAUNCHER_WEB_PORT||8001),roomPort:0,browser:async()=>{},report:()=>{},loadRooms:async()=>({createRoomServer:options=>createRoomServer({...options,battleAdapter:adapter})})});await fs.mkdir(shots,{recursive:true});let edge,chrome;try{edge=await chromium.launch({channel:'msedge',headless:true});chrome=await chromium.launch({channel:'chrome',headless:true});for(const mode of ['normal','special'])await run(edge,chrome,game.url.replace(/\/$/,''),'ws://127.0.0.1:'+game.room.address().port+'/ws',mode);}finally{await edge?.close();await chrome?.close();await game.close();}return;}if(process.env.GO_TEST_BASE){const base=new URL(process.env.GO_TEST_BASE),endpoint=new URL(process.env.GO_TEST_WS||'ws://127.0.0.1:8787/ws');if(base.hostname!=='127.0.0.1'||base.protocol!=='http:'||endpoint.hostname!=='127.0.0.1'||endpoint.protocol!=='ws:')throw Error('Local launcher verification requires loopback URLs');await fs.mkdir(shots,{recursive:true});const edge=await chromium.launch({channel:'msedge',headless:true}),chrome=await chromium.launch({channel:'chrome',headless:true});try{for(const mode of ['normal','special'])await run(edge,chrome,base.origin,endpoint.href,mode);}finally{await edge.close();await chrome.close();}return;}const {createRoomServer}=await import('../server/room-server.mjs'),{loadBattleAdapter}=await import('../server/battle-adapter.mjs');await fs.mkdir(shots,{recursive:true});await new Promise(r=>staticServer.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+staticServer.address().port,real=loadBattleAdapter(),adapter={...real,createBattle:options=>real.createBattle({...options,seed:44004})},server=createRoomServer({allowedOrigins:[base],battleAdapter:adapter});await server.listen(0);let edge,chrome;try{edge=await chromium.launch({channel:'msedge',headless:true});chrome=await chromium.launch({channel:'chrome',headless:true});for(const mode of ['normal','special'])await run(edge,chrome,base,'ws://127.0.0.1:'+server.address().port+'/ws',mode);}finally{await edge?.close();await chrome?.close();await server.close();await new Promise(r=>staticServer.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});
