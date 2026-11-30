// Fixture-only browser verification; formal CSV and images are never edited.
const {chromium}=require(process.env.GO_PLAYWRIGHT_PATH||'playwright');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const root=resolve(__dirname,'..'),{createLocalHttpServer}=await import('./local-http.mjs'),server=createLocalHttpServer(root);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 try{for(const channel of ['msedge','chrome']){const browser=await chromium.launch({channel,headless:true});try{for(const width of [1280,390]){
  const context=await browser.newContext({viewport:{width,height:900},isMobile:width<700,hasTouch:width<700,acceptDownloads:true}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
  await page.goto(url+'/GO_Editor.html');
  const files=await Promise.all(['form','character','skill','element','passive','passive_type'].map(async name=>({name:name+'.csv',mimeType:'text/csv',buffer:await readFile(resolve(root,'data',name+'.csv'))})));
  await page.locator('#files').setInputFiles(files);await page.waitForFunction(()=>!importing&&db.form.rows.length>0);
  await page.locator('#tabs button').filter({hasText:/^form$/}).click();
  for(const slot of [1,2,3,4])assert.equal(await page.locator('input[list="opt_skill'+slot+'"]').getAttribute('placeholder'),'通常時の技を引き継ぐ');
  const originalSlots=await page.evaluate(()=>geneOrderFormData.skillColumns.map(k=>db.form.rows[0][k]??''));
  const originalDownload=page.waitForEvent('download');await page.locator('#export').click();const originalFile=await originalDownload;
  assert.deepEqual(await readFile(await originalFile.path()),files[0].buffer);
  await page.locator('#files').setInputFiles({name:'form.csv',mimeType:'text/csv',buffer:await readFile(await originalFile.path())});await page.waitForFunction(()=>!importing);
  for(const [index,value]of originalSlots.entries())assert.equal(await page.locator('input[list="opt_skill'+(index+1)+'"]').inputValue(),value);
  assert.equal(await page.locator('input[list="opt_transform_allowed"]').inputValue(),'FALSE');
  for(const permission of ['TRUE','FALSE']){
   await page.locator('input[list="opt_transform_allowed"]').fill(permission);await page.locator('#save').click();
   const permissionDownload=page.waitForEvent('download');await page.locator('#export').click();const permissionFile=await permissionDownload;
   await page.locator('#files').setInputFiles({name:'form.csv',mimeType:'text/csv',buffer:await readFile(await permissionFile.path())});await page.waitForFunction(()=>!importing);
   assert.equal(await page.locator('input[list="opt_transform_allowed"]').inputValue(),permission);
  }
  await page.locator('input[list="opt_skill1"]').fill('skill_002');await page.locator('input[list="opt_skill3"]').fill('skill_066');await page.locator('#save').click();
  const dl=page.waitForEvent('download');await page.locator('#export').click();const download=await dl,bytes=await readFile(await download.path());
  await page.locator('#files').setInputFiles({name:'form.csv',mimeType:'text/csv',buffer:bytes});await page.waitForFunction(()=>db.form.rows[0].skill1==='skill_002');
  await page.locator('#tabs button').filter({hasText:/^form$/}).click();assert.equal(await page.locator('input[list="opt_skill3"]').inputValue(),'skill_066');
  await page.locator('input[list="opt_skill3"]').fill('');await page.locator('#save').click();assert.equal(await page.evaluate(()=>db.form.rows[0].skill3),'');
  // 18-column files from before this feature remain importable and gain blank slots.
  const lines=files[0].buffer.toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean).map(line=>line.split(',')),keep=lines[0].map((h,i)=>(/^skill_?[1-4]$/.test(h)||h==='transform_allowed')?-1:i).filter(i=>i>=0),legacy=lines.map(row=>keep.map(i=>row[i]).join(',')).join('\n')+'\n';
  await page.locator('#files').setInputFiles({name:'form.csv',mimeType:'text/csv',buffer:Buffer.from(legacy)});await page.waitForFunction(()=>db.form.rows[0].skill1==='');
  assert.equal(await page.locator('input[list="opt_skill1"]').inputValue(),'');assert.ok(await page.evaluate(()=>db.form.headers.includes('skill4')));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  // Exercise the real two-stage move cards with battle-local form overrides.
  await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{
   const create=geneOrderBattle.createBattle;geneOrderBattle.createBattle=options=>{const b=create(options),a=geneOrderBattle.activeFighter(b,'player'),enemy=geneOrderBattle.activeFighter(b,'enemy');window.__formSkillsBattle=b;
    const normal=Array.from({length:4},(_,i)=>'fixture_before'+(i+1)),fixed=['fixture_fixed1','fixture_fixed3'];
    a.base={...a.base,skillIds:normal,evasion_percent:0,energy_charge:0};a.hp=77;a.energy=7;a.formDefs=a.formDefs.map(d=>({...d,skill1:fixed[0],skill2:'',skill3:fixed[1],skill4:''}));
    for(const id of [...normal,...fixed])b.skills.set(id,{skill_id:id,name:id,category:'attack',attack_type:'physical',element:'none',element2:null,power:40,cost:0,priority:0,hit_type:'normal',...(id===normal[0]?{effect1:'recoil_25',effect_target1:'self',effect_chance1:100}:{})});
    enemy.base={...enemy.base,evasion_percent:0,regen_value:0};enemy.hp=enemy.maxHp=2000;enemy.passiveEffects=[];b.random=()=>.99;state.skills=b.skills;return b;};
  },{once:true}));
  await page.goto(url);const ui=page.locator('#go-app');await ui.locator('#battleModeButton').click();await ui.locator('#go-official-mode').selectOption('manual');
  for(const id of ['040','015','016'])await ui.locator('[data-go-pick="character_'+id+'"]').click();await ui.locator('#setupEnemyModeButton').click();await ui.locator('[data-go-pick="character_009"]').click();await ui.locator('#startButton').click();await ui.locator('#go-fast-battle').check();await ui.locator('#go-battle-bgm').uncheck();
  async function act(id){await ui.locator('[data-go-open-move="'+id+'"]').click();await ui.locator('[data-go-move="'+id+'"]').click();await ui.locator('#go-dodge').click();await page.waitForFunction(()=>!document.querySelector('#go-app #go-dodge').disabled);}
  await act('fixture_before1');await page.waitForFunction(()=>window.__formSkillsBattle.turn>=2);
  const expected=['fixture_fixed1','fixture_before2','fixture_fixed3','fixture_before4'];assert.deepEqual(await ui.locator('[data-go-open-move]').evaluateAll(nodes=>nodes.map(n=>n.dataset.goOpenMove)),expected);
  await act('fixture_fixed1');await page.waitForFunction(()=>window.__formSkillsBattle.turn>=3);assert.deepEqual(await page.evaluate(()=>geneOrderBattle.battleSkills(geneOrderBattle.activeFighter(window.__formSkillsBattle,'player'))),expected);
  assert.deepEqual(errors,[]);console.log(channel+' '+width+': GOE transform permission + edit/export/reload/legacy import + form move cards and execution OK');await context.close();
 }}finally{await browser.close();}}
 }finally{await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
