// Stage 1: real browser checks for shared theme components and title-only rollout.
// Usage: node tools/check-ui-theme.cjs (GO_PLAYWRIGHT_PATH may point to Playwright).
const {chromium}=require(process.env.GO_PLAYWRIGHT_PATH||'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const root=path.resolve(__dirname,'..'),out=path.join(root,'.cache/ui-theme-stage1');
async function checkUnchanged(page,selectors){
  const result=await page.evaluate(selectors=>{
    const sample=()=>selectors.flatMap(selector=>[...document.querySelectorAll(selector)].slice(0,8).map(n=>{const c=getComputedStyle(n),r=n.getBoundingClientRect();return {selector,color:c.color,background:c.backgroundColor,image:c.backgroundImage,border:c.border,font:c.fontFamily,shadow:c.boxShadow,width:r.width,height:r.height};}));
    // Keep the established title layout active: a modal can share its outer shell.
    const before=sample(),links=[...document.styleSheets].filter(s=>/go-theme\.css$/.test(s.href||''));
    links.forEach(s=>s.disabled=true);const after=sample();links.forEach(s=>s.disabled=false);return {before,after};
  },selectors);
  assert.deepEqual(result.before,result.after,'shared theme must not restyle screens outside stage 1');
}
function contrast(a,b){const lum=s=>s.match(/\d+/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
(async()=>{
 const {createLocalHttpServer}=await import('./local-http.mjs');const server=createLocalHttpServer(root);await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 let edge,chrome;const errors=[],metrics=[];await fs.mkdir(out,{recursive:true});
 try{
  edge=await chromium.launch({channel:'msedge',headless:true});chrome=await chromium.launch({channel:'chrome',headless:true});
  for(const [browser,width,height,touch]of [[edge,1440,900,false],[chrome,390,844,true],[chrome,320,568,true],[chrome,844,390,true],[chrome,667,375,true]]){
   const page=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch});page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
   const ui=page.locator('#go-app'),title=ui.locator('#titleView'),act=locator=>touch?locator.tap():locator.click();await title.waitFor({state:'visible'});
   await page.waitForFunction(()=>{const n=document.querySelector('.go-start-logo');return n?.complete&&n.naturalWidth>0&&Number(getComputedStyle(n).opacity)>.99;});
   assert.equal(await title.getAttribute('data-go-theme'),'sf');assert.equal(await title.getAttribute('data-go-atmosphere'),'showcase');
   assert.deepEqual(await title.locator('.go-start-menu button,.go-start-menu a').allTextContents(),['バトルモード','ランダムバトル（3対3）','通信対戦','ジーン名鑑','属性相性表','デバッグ']);
   const m=await title.evaluate(t=>{const rect=n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};const img=t.querySelector('.go-start-logo');return {width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,body:getComputedStyle(document.body).backgroundColor,logo:{...rect(img),natural:[img.naturalWidth,img.naturalHeight]},buttons:[...t.querySelectorAll('.go-start-primary')].map(n=>({...rect(n),select:getComputedStyle(n).userSelect,font:getComputedStyle(n).fontFamily})),version:{...rect(t.querySelector('.go-title-version')),text:t.querySelector('.go-title-version').textContent}};});
   assert.equal(m.overflow,false);assert.equal(m.body,'rgb(5, 5, 7)');assert.deepEqual(m.logo.natural,[1280,426]);assert.ok(Math.abs(m.logo.width/m.logo.height-1280/426)<.01);assert.equal(m.version.text,'v0.66');assert.ok(m.version.right<=width&&m.version.bottom<=height);
   for(const b of m.buttons){assert.equal(b.width,m.buttons[0].width);assert.ok(b.height>=44);assert.equal(b.select,'none');assert.ok(b.font.includes('Segoe UI'));assert.ok(b.left>=0&&b.right<=width&&b.bottom<=height);}
   assert.ok(m.buttons[0].bottom<m.buttons[1].top&&m.buttons[1].bottom<m.buttons[2].top);metrics.push(m);await page.screenshot({path:path.join(out,'title-'+width+'x'+height+'.png'),fullPage:true});
   await title.locator('#battleModeButton').focus();assert.equal(await title.locator('#battleModeButton').evaluate(n=>getComputedStyle(n).outlineStyle),'solid');await act(title.locator('#battleModeButton'));await ui.locator('#setupView').waitFor({state:'visible'});
   await checkUnchanged(page,['body','#setupView .team-panel','#setupView .primary-button','#setupView .character-card','#setupView select']);await act(ui.locator('#setupView [data-go-page="title"]'));
   await act(title.locator('[data-go-page="dex"]'));await ui.locator('#dexOverlay').waitFor({state:'visible'});await checkUnchanged(page,['#dexPanel','.detail-stat-grade','.go-attribute-icon']);await act(ui.locator('[data-go-close="dex"]'));
   await act(title.locator('[data-go-chart]'));await page.locator('.go-chart-panel').waitFor({state:'visible'});await checkUnchanged(page,['.go-chart-panel','.go-chart-table td']);await page.keyboard.press('Escape');
   await act(title.locator('[data-go-page="debug"]'));assert.equal(await page.locator('.go-preview').isVisible(),true);await checkUnchanged(page,['body','.go-preview','.go-report']);await act(page.getByRole('button',{name:'タイトルへ',exact:true}));
   await act(title.locator('[data-go-random-battle]'));await ui.locator('#battleView').waitFor({state:'visible'});await checkUnchanged(page,['body','#battleView .battle-field','#battleView .move-button','#battleView .hp-fill','#battleView .energy-segment','#battleView .move-kind','#battleView .go-attribute-icon']);await act(ui.locator('.go-battle-footer [data-go-page="title"]'));
   await act(title.locator('#onlineRoomButton'));await page.waitForURL('**/online.html');assert.equal(await page.locator('#online-create').isVisible(),true);assert.equal(await page.locator('[data-go-theme]').count(),0);assert.equal(await page.locator('link[href="./go-theme.css"]').count(),0);await page.close();console.log('PASS Japanese menus, all original routes, unchanged other screens: '+width+'x'+height);
  }
  const fixture=await chrome.newPage({viewport:{width:800,height:600},reducedMotion:'reduce'});await fixture.setContent('<link rel="stylesheet" href="'+base+'/go-theme.css"><main data-go-theme="sf" data-go-atmosphere="showcase"><section class="go-theme-panel"><button class="go-theme-button" id="normal">通常</button><button class="go-theme-button" id="selected" aria-pressed="true">選択中</button><button class="go-theme-button" id="disabled" disabled>使用不可</button><input class="go-theme-input" value="入力欄"></section></main>');
  await fixture.waitForFunction(()=>getComputedStyle(document.querySelector('#disabled')).color==='rgb(163, 157, 170)');
  const states=await fixture.evaluate(()=>{const row=id=>{const n=document.getElementById(id),c=getComputedStyle(n),p=getComputedStyle(n,'::after');return {color:c.color,background:p.backgroundColor,filter:c.filter,shape:p.clipPath,opacity:c.opacity,transition:c.transitionDuration};};return {normal:row('normal'),selected:row('selected'),disabled:row('disabled'),palette:['background','panel','accent','text'].map(k=>getComputedStyle(document.documentElement).getPropertyValue('--go-color-'+k).trim())};});
  assert.deepEqual(states.palette,['#050507','#171222','#8050e8','#d9dce3']);assert.equal(states.selected.background,'rgb(43, 27, 70)');assert.equal(states.disabled.opacity,'1');assert.equal(states.disabled.filter,'none');assert.ok(contrast(states.disabled.color,states.disabled.background)>=4.5);assert.equal(states.normal.shape,states.disabled.shape);assert.equal(states.normal.transition,'0s');
  await fixture.locator('#normal').focus();assert.equal(await fixture.locator('#normal').evaluate(n=>getComputedStyle(n).outlineStyle),'solid');await fixture.locator('input').focus();assert.equal(await fixture.locator('input').evaluate(n=>getComputedStyle(n).outlineStyle),'solid');
  for(const atmosphere of ['tactical','combat','research']){await fixture.evaluate(value=>{document.querySelector('main').dataset.goAtmosphere=value;document.activeElement?.blur();},atmosphere);if(atmosphere!=='tactical')assert.equal(await fixture.locator('#normal').evaluate(n=>getComputedStyle(n).filter),'none');}
  await fixture.close();const reduced=await chrome.newPage({reducedMotion:'reduce'});await reduced.goto(base);await reduced.locator('.go-start-logo').waitFor();assert.equal(await reduced.locator('.go-start-logo').evaluate(n=>getComputedStyle(n).animationName),'none');await reduced.close();assert.deepEqual(errors,[]);await fs.writeFile(path.join(out,'metrics.json'),JSON.stringify({metrics,states},null,2));console.log('PASS standalone common controls, selected/disabled contrast, future atmosphere presets and reduced motion.');
 }finally{await edge?.close();await chrome?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
