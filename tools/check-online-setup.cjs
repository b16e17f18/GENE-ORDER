const {chromium}=require(process.env.GO_PLAYWRIGHT_PATH||'playwright');
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const root=process.cwd(),out=path.join(root,'.cache/lobby-refresh');
(async()=>{
 const {createLocalHttpServer}=await import('./local-http.mjs'),{createRoomServer}=await import('../server/room-server.mjs'),{loadBattleAdapter}=await import('../server/battle-adapter.mjs');
 const http=createLocalHttpServer(root);await new Promise(r=>http.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+http.address().port;let now=100000;const adapter=loadBattleAdapter();
 const room=createRoomServer({allowedOrigins:[base],clock:{now:()=>now,setTimeout,clearTimeout,setInterval,clearInterval}});await room.listen(0);
 let edge,chrome;const errors=[],metrics=[];let host,guest;
 const click=async(p,selector)=>{now+=1200;await p.locator(selector).click();};
 async function measure(p,name){const m=await p.evaluate(()=>({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,internal:[...document.querySelectorAll('#online-lobby *')].filter(e=>e.getBoundingClientRect().height&&/auto|scroll/.test(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+1).map(e=>e.id||e.className),columns:getComputedStyle(document.querySelector('#online-roster')).gridTemplateColumns,cards:[...document.querySelectorAll('#online-lobby .character-card')].filter(e=>e.getBoundingClientRect().width).every(e=>[...e.querySelectorAll('button,img,.card-name')].every(n=>{const a=e.getBoundingClientRect(),b=n.getBoundingClientRect();return b.left>=a.left-1&&b.right<=a.right+1;}))}));assert.equal(m.overflow,false,name+' horizontal overflow');assert.deepEqual(m.internal,[],name+' internal scroll');assert.equal(m.cards,true,name+' card content');metrics.push({name,...m});await p.screenshot({path:path.join(out,name+'.png'),fullPage:true});}
 async function prepare(format){
  for(const p of [host,guest]){await p.goto(base+'/online.html');await p.locator('#online-create').waitFor();}
  await click(host,'[data-online-format="'+format+'"]');await click(host,'#online-create');await host.locator('#online-room').waitFor();const code=await host.locator('#online-code').textContent();await guest.locator('#online-join-code').fill(code);await click(guest,'#online-join');await guest.locator('#online-room').waitFor();
  for(const p of [host,guest])await p.locator('[data-rental-page="1"]:enabled').waitFor();
  assert.equal(await host.locator('#online-entry').isVisible(),false);await measure(host,format+'-team-mobile');
  await click(host,'[data-rental-page="1"]');await host.locator('#online-rental-list h3').filter({hasText:'B'}).waitFor();
  const name=await host.locator('#online-rental-list h3').textContent();await click(host,'[data-rental-inspect]:visible >> nth=0');await host.locator('#online-rental-details').waitFor();await click(host,'[data-rental-detail-close]');assert.equal(await host.locator('#online-rental-list h3').textContent(),name);
  await host.setViewportSize({width:1280,height:900});await measure(host,format+'-team-pc');await host.setViewportSize({width:844,height:390});await measure(host,format+'-team-landscape');await host.setViewportSize({width:390,height:844});
  await click(host,'#online-rental-lock');if(format==='vs6'){await host.locator('#online-setup[data-step="waiting"]').waitFor();assert.equal(await host.locator('#online-opponent-preview').textContent(),'');}
  await click(guest,'[data-rental-page="1"]');await click(guest,'#online-rental-lock');
  for(const p of [host,guest]){await p.locator('#online-setup[data-step="selection"]').waitFor();assert.equal(await p.locator('[data-online-pick]').count(),6);}
  if(format==='vs3')assert.equal(await host.locator('#online-opponent-preview').textContent(),'');else assert.equal(await host.locator('.online-opponent-members .character-card').count(),6);
  await measure(host,format+'-selection-mobile');await host.setViewportSize({width:844,height:390});await measure(host,format+'-selection-landscape');await host.setViewportSize({width:390,height:844});
  for(const p of [host,guest]){
   await click(p,'[data-online-pick="B1"]');await p.locator('[data-online-pick="B1"][aria-pressed="true"]').waitFor();await click(p,'[data-online-pick="B1"]');await p.locator('[data-online-pick="B1"][aria-pressed="false"]').waitFor();
   for(const id of ['B1','B2','B3']){await click(p,'[data-online-pick="'+id+'"]');await p.locator('[data-online-pick="'+id+'"][aria-pressed="true"]').waitFor();}
   assert.equal(await p.locator('[data-online-pick="B4"]').isDisabled(),true);await click(p,'[data-rental-inspect="B2"]');await click(p,'[data-rental-detail-close]');assert.equal(await p.locator('[data-online-pick][aria-pressed="true"]').count(),3);await click(p,'#online-selection-confirm');
  }
  for(const p of [host,guest])await p.locator('#online-setup[data-step="lead"]').waitFor();
  assert.equal(await host.locator('[data-online-lead]').count(),3);await click(host,'[data-online-lead="B2"]');await host.locator('[data-online-lead="B2"][aria-pressed="true"]').waitFor();await measure(host,format+'-lead-mobile');
  // Reconnect while choosing the lead. Server-owned selection and phase must restore.
  await host.reload();await host.locator('#online-setup[data-step="lead"]').waitFor();await host.locator('[data-online-lead="B2"][aria-pressed="true"]').waitFor();
  await click(guest,'[data-online-lead="B1"]');await guest.locator('[data-online-lead="B1"][aria-pressed="true"]').waitFor();
  await click(host,'#online-ready');await host.locator('#online-setup[data-step="ready"]').waitFor();await click(host,'#online-ready');await host.locator('#online-setup[data-step="lead"]').waitFor();await click(host,'#online-ready');await host.locator('#online-setup[data-step="ready"]').waitFor();await click(guest,'#online-ready');for(const p of [host,guest]){await p.locator('#online-battle-view').waitFor();await p.locator('#online-fast').check();}
  await click(host,'[data-online-inspect="enemy"]');await host.locator('.go-stat-comparison').first().waitFor();await host.screenshot({path:path.join(out,format+'-opponent-bars.png'),fullPage:true});assert.equal(await host.locator('[data-own-value]').count(),0);await click(host,'[data-online-inspect-back]');await click(host,'[data-online-inspect="player"]');assert.equal(await host.locator('[data-own-value]').count(),6);await host.screenshot({path:path.join(out,format+'-own-bars.png'),fullPage:true});await click(host,'[data-online-inspect-back]');
  for(let turn=0;turn<180;turn++){
   if(await host.locator('#online-result:not([hidden])').count())break;
   for(const p of [host,guest]){
    await p.waitForFunction(()=>{const x=window.__prompt;return document.querySelector('#online-result:not([hidden])')||x&&['choice','replacement'].includes(x.phase)&&!x.selected?.self&&!x.paused;},null,{timeout:15000});
    if(await p.locator('#online-result:not([hidden])').count())break;
    const prompt=await p.evaluate(()=>window.__prompt);if(prompt.phase==='replacement'){
     if(prompt.replacement?.candidates?.length){await click(p,'[data-online-replace="'+prompt.replacement.candidates[0].index+'"]');await click(p,'[data-online-confirm-switch]');}
    }else{
     const legal=prompt.controls?.moves??[],moves=legal.filter(m=>m.available&&m.id!=='skill_000').sort((a,b)=>(b.category==='attack'?b.power:0)-(a.category==='attack'?a.power:0));
     if(moves.length){const id=moves[0].id;await click(p,'[data-online-open="'+id+'"]');await click(p,'[data-online-use="'+id+'"]');}else if(await p.locator('[data-online-skip]').count())await click(p,'[data-online-skip]');else{await click(p,'#online-dodge');await click(p,'[data-online-confirm-dodge]');}
    }
   }
   await new Promise(r=>setTimeout(r,30));
  }
  await host.locator('#online-result:not([hidden])').waitFor({timeout:15000});await guest.locator('#online-result:not([hidden])').waitFor();metrics.push({format,result:await host.locator('#online-result').textContent(),other:await guest.locator('#online-result').textContent()});
  for(const p of [host,guest]){await click(p,'#online-battle-leave');await p.locator('#online-lobby').waitFor();}
 }
 try{
  edge=await chromium.launch({channel:'msedge',headless:true});chrome=await chromium.launch({channel:'chrome',headless:true});host=await edge.newPage({viewport:{width:390,height:844},hasTouch:true});guest=await chrome.newPage({viewport:{width:1280,height:900}});
  for(const p of [host,guest]){p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());await p.addInitScript(()=>{const WS=WebSocket;window.WebSocket=class extends WS{constructor(...a){super(...a);this.addEventListener('message',e=>{const p=JSON.parse(e.data);if(p.type==='battle_prompt')window.__prompt=p;});}};});await p.route('**/online-config.mjs',async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('port:8787','port:'+room.address().port)});});}
  
  await prepare('vs6');await prepare('vs3');await host.goto(base);await host.locator('#go-app [data-go-random-battle]').first().waitFor();await click(host,'#go-app [data-go-random-battle]:visible');await host.locator('#go-app #go-fast-battle').check();await host.locator('#go-app #enemySprite [data-fighter-side]').waitFor();await click(host,'#go-app #enemySprite [data-fighter-side]');await host.locator('#go-app .go-stat-comparison').first().waitFor();await host.screenshot({path:path.join(out,'offline-random-bars.png'),fullPage:true});await click(host,'#go-app [data-go-inspect-back]');await host.goto(base);await click(host,'#go-app #battleModeButton');await host.locator('#go-app #go-official-mode').selectOption('manual');for(const id of ['001','002','040'])await click(host,'#go-app [data-go-pick="character_'+id+'"]');await click(host,'#go-app #setupEnemyModeButton');for(const id of ['003','001','002'])await click(host,'#go-app [data-go-pick="character_'+id+'"]');await click(host,'#go-app #startButton');await host.locator('#go-app #go-fast-battle').check();await click(host,'#go-app #playerSprite [data-fighter-side]');await host.locator('#go-app .go-stat-comparison').first().waitFor();assert.equal(await host.locator('#go-app .go-stat-comparison').count(),6);await host.screenshot({path:path.join(out,'offline-normal-bars.png'),fullPage:true});assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify({metrics,errors},null,2));console.log(JSON.stringify({metrics,errors}));
 }catch(e){for(const [n,p]of [['host',host],['guest',guest]])if(p){await p.screenshot({path:path.join(out,'failure-'+n+'.png'),fullPage:true}).catch(()=>{});console.error(n,await p.locator('body').innerText().catch(()=>''));}throw e;}finally{await edge?.close();await chrome?.close();await room.close();await new Promise(r=>http.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
