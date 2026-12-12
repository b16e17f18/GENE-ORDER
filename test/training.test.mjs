import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import training from '../training-data.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const types = ['gene_order', 'learnset', 'individual', 'team'];
const editor = read('GO_Editor.html').match(/<script>([\s\S]*?)<\/script>/)[1].split("$('load').onclick")[0];

function fixture() {
  const message = {};
  const context = vm.createContext({ document: { getElementById() { return message; } } });
  for (const file of ['data-validation.js', 'training-data.js', 'goe-training.js']) {
    vm.runInContext(read(file), context, { filename: file });
  }
  vm.runInContext(editor, context);
  const run = script => vm.runInContext(script, context);
  context.files = Object.fromEntries([...types, 'character', 'skill', 'form'].map(key => [key, read('data/' + key + '.csv')]));
  run("for (const [key, raw] of Object.entries(files)) db[key]={...parse(raw,key),source:key+'.csv'};");
  // Keep the validation and mutation entry points, without requiring a DOM to repaint forms.
  run('openRow = index => { selected = index; draft = { ...db[tab].rows[index] }; };');
  return { context, run, message };
}

test('training CSVs retain their Japanese second rows, edited values and empty files', () => {
  const { context, run } = fixture();
  for (const key of types) {
    context.key = key;
    if(run('db[key].migrated')){
      assert.equal(key,'individual');assert.equal(run("db[key].headers.at(-1)"),'equipment_id');
      assert.equal(run("db[key].rows.every(row=>row.equipment_id==='')"),true);
      assert.equal(run("serialize({...db[key],headers:db[key].headers.slice(0,-1),description:db[key].description.slice(0,-1),dirty:true})"),context.files[key]);
    }else assert.equal(run('serialize(db[key])'), context.files[key]);
    assert.equal(run('db[key].description.length'), run('db[key].headers.length'));
    assert.equal(run('validate(db[key],key).length'), 0);
    assert.equal(run("parse(serialize({...db[key],dirty:true,rows:[]}),key).rows.length"), 0);
    assert.equal(run("JSON.stringify(parse(serialize({...db[key],dirty:true}),key).rows)"), run("JSON.stringify(db[key].rows)"));
    assert.equal(run("JSON.stringify(parse(serialize({...db[key],dirty:true}),key).description)"), run('JSON.stringify(db[key].description)'));
    assert.throws(() => run("parse(files[key].replace(/(\\r?\\n)[^\\n]*\\n/,'$1'),key)"), /日本語/);
  }
  assert.equal(run("parse(serialize({...db.individual,dirty:true,rows:[]}),'individual').rows.length"), 0);
  assert.equal(run("parse(serialize({...db.team,dirty:true,rows:[]}),'team').rows.length"), 0);
  const description = '日本語,「引用」"あり"\n2行目';
  context.description = description;
  assert.equal(run("parse(serialize({...db.team,dirty:true,rows:[{team_id:'test',description}]}),'team').rows[0].description"), description);
});

test('the 21 official orders contain each valid combination once and can exchange pairs', () => {
  const { run } = fixture();
  const orders = JSON.parse(run('JSON.stringify(db.gene_order.rows)'));
  const pairs = orders.map(training.orderPair);
  assert.equal(orders.length, 21);
  assert.equal(new Set(pairs.map(JSON.stringify)).size, 21);
  assert.deepEqual(pairs.filter(pair => !pair.up), [{ up: '', down: '' }]);
  assert.equal(training.orderMultipliers('pa', 'pa'), null);
  assert.equal(training.orderMultipliers('hp', 'sa'), null);
  assert.equal(training.orderPair({ ...orders[1], pa: '1.2' }), null);
  assert.equal(training.orderPair({ ...orders[1], pd: '1' }), null);
  assert.equal(run("validate({rows:[...db.gene_order.rows,{...db.gene_order.rows[0],order_id:'new'}]},'gene_order').length"), 1);
  assert.equal(run("goeTraining.stageRows('gene_order',db.gene_order,{...db.gene_order.rows[1],...geneOrderTraining.orderMultipliers('sa','sp')},1).swapped.order_id"),
    orders.find((_, i) => pairs[i].up === 'sa' && pairs[i].down === 'sp').order_id);
});

test('learnset preserves independently edited official selections and cumulative positive phases', () => {
  const { run } = fixture();
  const learned=JSON.parse(run('JSON.stringify(db.learnset.rows)'));
  const characters=new Set(JSON.parse(run('JSON.stringify(db.character.rows.filter(row=>row.name).map(row=>row.character_id))')));
  const skills=new Set(JSON.parse(run('JSON.stringify(db.skill.rows.filter(row=>row.name).map(row=>row.skill_id))')));
  const seen=new Set();assert.ok(learned.length>0);
  for(const row of learned){const id=row.character_id+'|'+row.skill_id;assert.ok(characters.has(row.character_id),id);assert.ok(skills.has(row.skill_id),id);assert.match(row.phase,/^[1-9][0-9]*$/);assert.equal(seen.has(id),false,id);seen.add(id);}
  const before=run('serialize(db.learnset)');run("db.character.rows=db.character.rows.map(row=>({...row,skill_1:'fixture_future_skill'}))");assert.equal(run('serialize(db.learnset)'),before,'editing normal slots must not rewrite independent learnset data');
  assert.equal(run("db.learnset.rows.some(row=>row.character_id==='character_040'&&row.skill_id==='skill_122')"), false);
  const phases = [1, 2, 4, 5000].map(phase => ({ character_id: 'ch', phase: String(phase) }));
  assert.deepEqual(training.learnedSkills(phases, 'ch', 2), phases.slice(0, 2));
  assert.deepEqual(training.learnedSkills(phases, 'ch'), phases);
  assert.equal(run("validate({rows:[db.learnset.rows[0],{...db.learnset.rows[0],phase:'2'}]},'learnset').length"), 1);
  assert.ok(run("validate({rows:[{...db.learnset.rows[0],skill_id:'unknown',phase:'0'}]},'learnset').length>=2"));
});

test('point limits, neutral HP and exact rounding use the shared game stat keys', () => {
  const base = { hp: 100, phy_atk: 90, phy_def: 157, sp_atk: 80, sp_def: 81, speed: 100 };
  const points = { hp: '1', pa: '0', pd: '13', sa: '32', sd: '19', sp: '0' };
  const order = training.orderMultipliers('pa', 'pd');
  assert.deepEqual(training.calculateStats(base, points, order), {
    hp: 101, phy_atk: 99, phy_def: 153, sp_atk: 112, sp_def: 100, speed: 100,
  });
  assert.deepEqual(training.calculateStats(base, { ...points, hp: '0' }, training.orderMultipliers('', '')), {
    hp: 100, phy_atk: 90, phy_def: 170, sp_atk: 112, sp_def: 100, speed: 100,
  });
  for (const value of ['33', '-1', '1.2', '1.0', 'bad', 'Infinity', '0x1', '1e1', '', ' ']) {
    assert.equal(training.calculateStats(base, { ...points, pa: value }, order), null, value);
  }
  assert.equal(training.calculateStats(base, { ...points, hp: '2' }, order), null);
  const { run } = fixture();
  assert.equal(run("goStatRank('hp',216).letter"), 'S');
  assert.equal(run("goStatRank('phy_atk',161).letter"), 'S');
});

test('editor saves and validates individuals and teams, with reference-safe updates', () => {
  const { run, message } = fixture();
  run('db.individual.rows=[];db.team.rows=[]'); // Isolate edits from the user-maintained data.
  run("tab='individual';selected=-1;draft={...goeTraining.defaults(tab),individual_id:'unit_1',character_id:db.learnset.rows[0].character_id,skill1:db.learnset.rows[0].skill_id};saveTrainingRow()");
  assert.equal(run('db.individual.rows.length'), 1);
  run("selected=-1;draft={...db.individual.rows[0],individual_id:'unit_2'};saveTrainingRow();draft.pa='20';saveTrainingRow()");
  assert.equal(run('db.individual.rows[1].pa'), '20');
  assert.equal(run('db.individual.rows[0].pa'), '0');
  run("draft.skill1='missing';saveTrainingRow()");
  assert.match(message.textContent, /習得技ではありません/);
  run("draft={...db.individual.rows[1],character_id:'unknown'};saveTrainingRow()");
  assert.match(message.textContent, /character.csv/);
  run("draft={...db.individual.rows[1],order_id:'unknown'};saveTrainingRow()");
  assert.match(message.textContent, /gene_order.csv/);
  run("tab='team';selected=-1;draft={team_id:'t1',name:'テスト',description:'検証',individual2:'unit_1'};saveTrainingRow()");
  assert.equal(run('db.team.rows.length'), 1);
  for (let size = 1; size <= 6; size++) {
    run("draft={...db.team.rows[0],...Object.fromEntries(geneOrderTraining.teamSlots.map((slot,i)=>[slot,i<" + size + "?'unit_'+(i%2+1):'']))};saveTrainingRow()");
    assert.equal(run("geneOrderTraining.teamSlots.filter(slot=>db.team.rows[0][slot]).length"), size);
  }
  assert.ok(run("validate({rows:[{team_id:'empty',name:'空'}]},'team').length"));
  assert.ok(run("validate({rows:[{team_id:'dangling',name:'欠落',individual1:'unknown'}]},'team').length"));
  assert.match(run("goeTraining.removalError('individual',db.individual.rows[0])"), /テスト（t1）/);
  assert.match(run("goeTraining.removalError('learnset',db.learnset.rows[0])"), /unit_1/);
  run("tab='individual';openRow(0);draft.individual_id='renamed';saveTrainingRow()");
  assert.match(message.textContent, /参照中/);
  assert.equal(run('db.individual.rows[0].individual_id'), 'unit_1');
  run("db.team.rows=[]");
  assert.equal(run("goeTraining.removalError('individual',db.individual.rows[0])"), '');
});
