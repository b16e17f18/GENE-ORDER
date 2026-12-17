import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const editor = read('GO_Editor.html').match(/<script>([\s\S]*?)<\/script>/)[1].split("$('load').onclick")[0];

function fixture() {
  const message = {};
  const context = vm.createContext({ document: { getElementById() { return message; } } });
  for (const name of ['data-validation.js', 'passive.js', 'training-data.js', 'equipment-data.js', 'goe-training.js']) {
    vm.runInContext(read(name), context, { filename: name });
  }
  vm.runInContext(editor, context);
  const run = code => vm.runInContext(code, context);
  context.files = Object.fromEntries(['equipment', 'individual', 'species', 'element', 'character', 'skill', 'gene_assist', 'learnset', 'team']
    .map(key => [key, read('data/' + key + '.csv')]));
  run("for (const [key, raw] of Object.entries(files)) db[key]={...parse(raw,key),source:key+'.csv'}");
  run('openRow = index => { selected=index; draft={...db[tab].rows[index]}; }');
  const output = code => JSON.parse(run('JSON.stringify(' + code + ')'));
  return { run, context, output, message };
}

test('formal equipment registers exactly the five specified effects and species', () => {
  const { run, output } = fixture();
  assert.deepEqual(output('db.equipment.rows.map(({ equipment_id,name,species,trigger,effect,value,condition,consumable,image_id }) => [equipment_id,name,species,trigger,effect,value,condition,consumable,image_id])'), [
    ['equipment_001', 'ハートイコライザー', 'beast', 'battle-start', 'en_add', '1', '', 'FALSE', ''],
    ['equipment_002', '反応活性剤', 'beast', 'stat-multiplier', 'sp_multiplier', '1.5', 'self_hp_lte:1/2', 'FALSE', ''],
    ['equipment_003', 'バリアチャーム', 'bird_beast', 'incoming-damage', 'conditional_damage_multiplier', '0.75', 'attack_type:physical', 'TRUE', ''],
    ['equipment_004', '変温補助デバイス', 'reptile', 'incoming-damage', 'element_damage_multiplier', '0.5', 'element:ice', 'FALSE', ''],
    ['equipment_005', 'ムーングロウパワー', 'aberrant', 'continuous', 'regen_multiplier', '2', '', 'FALSE', ''],
  ]);
  assert.deepEqual(output("validate(db.equipment,'equipment')"), []);
  assert.equal(run('serialize(db.equipment)===files.equipment'), true);
  assert.deepEqual(output('db.equipment.description').slice(0, 3), ['装備ID', '装備品名', '装備可能種族']);
});

test('equipment edits round-trip Japanese descriptions, historical line endings and blank files', () => {
  const { run, output } = fixture();
  run("tab='equipment';openRow(0);draft.description='変更,効果「説明」\"引用\"\\n2行';saveTrainingRow()");
  const data = output("parse(serialize(db.equipment),'equipment')");
  assert.equal(data.rows[0].description, '変更,効果「説明」"引用"\n2行');
  assert.deepEqual(data.description, output('db.equipment.description'));
  assert.deepEqual(output("parse(serialize({...db.equipment,dirty:true,rows:[]}),'equipment').rows"), []);
  assert.throws(() => run("parse(files.equipment.replace(/(\\r?\\n)[^\\n]*\\n/,'$1'),'equipment')"), /日本語/);
});

test('equipment detects duplicates, invalid species, trigger, value, conditions, flags and images', () => {
  const { run, context, output } = fixture();
  assert.match(run("validate({rows:[...db.equipment.rows,db.equipment.rows[0]]},'equipment')[0]"), /ID重複/);
  const row = (index, patch) => {
    context.patch = patch;
    return output("validate({rows:[{...db.equipment.rows[" + index + "],...patch}]},'equipment')");
  };
  assert.deepEqual(row(0, { species: 'beast|bird_beast', image_id: 'gift.webp' }), []);
  for (const [field, value] of [
    ['species', 'beast|unknown'], ['species', 'beast|beast'], ['species', '獣族'], ['species', ''],
    ['trigger', 'continuous'], ['effect', 'prototype'], ['value', '1.5'], ['value', '0'], ['value', '1e2'],
    ['value', '-1'], ['value', 'Infinity'], ['consumable', 'yes'], ['image_id', '../battle.png'],
  ]) assert.ok(row(0, { [field]: value }).some(error => error.includes(' ' + field + '：')), field + ' ' + value);
  assert.match(row(1, { condition: 'self_hp_lte:2/1' })[0], /condition/);
  assert.match(row(2, { value: '1.1' })[0], /value/);
  assert.match(row(2, { condition: 'attack_type:wrong' })[0], /condition/);
  assert.match(row(3, { condition: 'element:frost' })[0], /condition/);
  assert.equal(run("geneOrderEquipment.imagePath('試験 1')"), './asset/equipment/%E8%A9%A6%E9%A8%93%201.png');
});

test('legacy 13-column individuals keep every original value and export empty equipment IDs', () => {
  const { run, context, output } = fixture();
  // The historical 13-column fixture is independent of the edited official header.
  const header = 'individual_id,character_id,skill1,skill2,skill3,skill4,hp,pa,pd,sa,sd,sp,order_id,equipment_id';
  const description = JSON.parse(run('JSON.stringify(goeTraining.descriptions.individual)')).join(',');
  const source = ['old_unit', 'character_001', '', '', '', '', '5', '2', '0', '0', '0', '1', 'order_000'];
  context.legacy = '\ufeff' + [header.slice(0, header.lastIndexOf(',')), description.slice(0, description.lastIndexOf(',')), source.join(',')].join('\r\n') + '\r\n';
  const migrated = output("parse(legacy,'individual')");
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.headers.length, 14);
  assert.equal(migrated.description.at(-1), '装備ID');
  assert.deepEqual(Object.values(migrated.rows[0]), [...source, '']);
  assert.equal(run("serialize(parse(legacy,'individual')).startsWith('\\ufeff')"), true);
  assert.equal(run("parse(serialize(parse(legacy,'individual')),'individual').migrated"), false);
  assert.equal(run("validate(parse(legacy,'individual'),'individual').length"), 0);
  context.emptyLegacy = context.legacy.slice(0, context.legacy.indexOf('old_unit'));
  assert.equal(run("parse(serialize(parse(emptyLegacy,'individual')),'individual').rows.length"), 0);
});

test('equipment assignment and reference-safe mutations are enforced by the normal save function', () => {
  const { run, output, message } = fixture();
  run("tab='individual';selected=-1;draft={...goeTraining.defaults(tab),individual_id:'eq_fixture',character_id:'character_001',equipment_id:'equipment_001'};saveTrainingRow()");
  assert.match(message.textContent, /登録しました/);
  assert.equal(run('db.individual.rows.at(-1).equipment_id'), 'equipment_001');
  run("draft.equipment_id='equipment_003';saveTrainingRow()");
  assert.match(message.textContent, /種族では装備できません/);
  run("draft.equipment_id='missing_equipment';saveTrainingRow()");
  assert.match(message.textContent, /参照先がありません/);
  run("tab='equipment';openRow(0);draft.equipment_id='renamed';saveTrainingRow()");
  assert.match(message.textContent, /参照中[\s\S]*eq_fixture/);
  assert.equal(run('db.equipment.rows[0].equipment_id'), 'equipment_001');
  assert.match(run("goeTraining.removalError('equipment',db.equipment.rows[0])"), /eq_fixture/);
  run("openRow(0);draft.species='bird_beast';saveTrainingRow()");
  assert.match(message.textContent, /装備条件を満たさなくなる[\s\S]*eq_fixture/);
  run("openRow(0);draft.species='beast|bird_beast';saveTrainingRow()");
  assert.match(message.textContent, /登録しました/);
  assert.deepEqual(output('goeTraining.equipmentReferenceErrors()'), []);
  run("tab='individual';openRow(db.individual.rows.length-1);draft.equipment_id='';saveTrainingRow()");
  assert.match(message.textContent, /登録しました/);
  assert.equal(run("goeTraining.removalError('equipment',db.equipment.rows[0])"), '');
  run("delete db.individual.source");
  assert.match(run("goeTraining.removalError('equipment',db.equipment.rows[0])"), /individual.csv/);
});
