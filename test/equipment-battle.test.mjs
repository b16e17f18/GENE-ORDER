import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const ctx = vm.createContext({ document: { addEventListener() {} } });
for (const file of ['data-validation.js', 'passive.js', 'equipment-data.js', 'battle-core.js', 'battle-ai.js', 'dialogue-manager.js', 'app.js', 'go-ui.js']) {
  vm.runInContext(read(file), ctx, { filename: file });
}
const get = name => vm.runInContext(name, ctx);
const go = get('geneOrderBattle');
const rows = name => get('rowsFromCsv')(read('data/' + name + '.csv'));
const elements = get('masterIdLookup')(rows('element'), 'element_id');
const effectiveness = new Map();
for (const row of rows('element_effectiveness')) {
  if (!effectiveness.has(row.attack_element)) effectiveness.set(row.attack_element, new Map());
  effectiveness.get(row.attack_element).set(row.defense_element, Number(row.multiplier));
}
const equipment = get('geneOrderEquipment').validateBattleCatalog(rows('equipment'));
const effects = new Map(rows('effect').map(row => [row.effect_id, get('normalizeEffect')(row)]));
const species = new Map(rows('species').map(row => [row.species_id, row]));
const passiveTypes = get('geneOrderPassives').readTypes(rows('passive_type'));
const statusIds = get('geneOrderStatusIds')([...effects.values()]);
const passives = new Map(rows('passive').filter(row => row.name).map(row => [row.passive_id,
  get('geneOrderPassives').normalize(row, elements, statusIds, passiveTypes)]));
const strike = { skill_id: 'fixture_hit', name: '検証攻撃', category: 'attack', attack_type: 'physical', element: 'none', element2: null,
  power: 80, cost: 1, priority: 0, hit_type: 'normal' };
const wait = { type: 'wait' };
const base = (overrides = {}) => ({ character_id: 'fixture', name: '検証個体', hp: 300, phy_atk: 120, phy_def: 100,
  sp_atk: 120, sp_def: 100, speed: 120, regen_value: 8, energy_charge: 1, element_1: 'none', element_2: null,
  species_id: 'beast', skillIds: [strike.skill_id], ...overrides });
function make({ player = [base()], enemy = [base({ character_id: 'target', name: '相手', hp: 3000 })], moves = [strike], passives = new Map(), random = () => 0.99 } = {}) {
  return go.createBattle({ player, enemy, skills: new Map(moves.map(move => [move.skill_id, move])), effectiveness, equipment,
    passives, forms: new Map(), elements: new Map(rows('element').map(row => [row.element_id, row])), species,
    effects, battleEffects: new Map(), powerRules: new Map(), random, manualSwitches: true });
}
const active = (battle, side = 'player') => go.activeFighter(battle, side);

test('official equipment catalog loads the five formal definitions and recovery remains HP natural recovery', () => {
  assert.equal(equipment.size, 5);
  assert.deepEqual([...equipment.values()].map(row => row.effect), [
    'en_add', 'sp_multiplier', 'conditional_damage_multiplier', 'element_damage_multiplier', 'regen_multiplier',
  ]);
  const battle = make({ player: [base({ equipment_id: 'equipment_005', species_id: 'aberrant', regen_value: 8 })] });
  assert.equal(go.naturalRecovery(active(battle), 100), 16);
});

test('Heart Equalizer applies once to active and reserve fighters without changing source profiles', () => {
  const player = base({ equipment_id: 'equipment_001' });
  const reserve = base({ character_id: 'reserve', name: '控え', equipment_id: 'equipment_001' });
  const battle = make({ player: [player, reserve] });
  assert.equal(active(battle).energy, go.START_ENERGY + 1);
  assert.equal(battle.teams.player[1].energy, go.START_ENERGY + 1);
  assert.equal(battle.startEvents.filter(event => event.type === 'equipment').length, 2);
  assert.equal(player.equipment_id, 'equipment_001');
});

test('Heart Equalizer respects the EN cap when a starting-EN passive is also active', () => {
  const battle = make({ player: [base({ equipment_id: 'equipment_001', passive_id: 'passive_031' })], passives });
  assert.equal(active(battle).energy, go.MAX_ENERGY);
  const activation = battle.startEvents.find(event => event.type === 'equipment' && event.action === 'activated');
  assert.equal(activation.recoveredEnergy, 0);
});

test('story-owned combat profile passes equipment_id into the shared battle core', () => {
  const characters = new Map([
    ['player', base({ character_id: 'player', equipment_id: 'equipment_001' })],
    ['enemy', base({ character_id: 'enemy' })],
  ]);
  const skills = new Map(rows('skill').filter(row => row.name).map(row => [row.skill_id, get('normalizeSkill')(row, elements)]));
  const data = { characterMap: characters, skills, elements, passives, forms: new Map(), speciesMap: species,
    effects, battleEffects: new Map(), powerRules: new Map(), effectiveness, storyEquipmentCatalog: equipment };
  const profile = { ...characters.get('player'), individual_id: 'owner-a', equipment_id: 'equipment_001', skillIds: ['skill_001'] };
  const settings = { mode: 'enemy', team: { player: ['player'], enemy: ['enemy'] }, lead: { player: 'player', enemy: 'enemy' },
    storyMembers: { player: [{ characterId: 'player', individualId: 'owner-a', skills: ['skill_001'], combatProfile: profile }],
      enemy: [{ characterId: 'enemy', individualId: 'npc-a', skills: ['skill_001'] }] } };
  const match = get('geneOrderUI').createMatch(data, settings);
  assert.equal(active(match.battle).equipmentState.equipmentId, 'equipment_001');
  assert.equal(active(match.battle).energy, go.START_ENERGY + 1);
});

test('legacy normal-battle profile resolves the same equipment IDs through battle-core helpers', () => {
  const state = get('state');
  state.storyEquipmentCatalog = new Map();
  state.equipmentMap = new Map([...equipment].map(([id, row]) => [id, get('normalizeEquipment')(row)]));
  state.passives = passives;
  const createLegacyFighter = get('createFighter');
  const legacy = createLegacyFighter(base({ character_id: 'legacy', species_id: 'beast' }),
    { ownedMonster: { ownedId: 'legacy-owned', equipment: { accessory: 'equipment_001' } } });
  assert.equal(legacy.base.equipment_id, 'equipment_001');
  assert.equal(legacy.energy, 2);

  const reactive = createLegacyFighter(base({ character_id: 'reactive', species_id: 'beast' }),
    { ownedMonster: { ownedId: 'legacy-reactive', equipment: { accessory: 'equipment_002' } } });
  reactive.hp = reactive.maxHp / 2;
  assert.equal(get('effectiveStat')(reactive, 'speed'), 180);

  const shield = createLegacyFighter(base({ character_id: 'shield', species_id: 'bird_beast' }),
    { ownedMonster: { ownedId: 'legacy-shield', equipment: { accessory: 'equipment_003' } } });
  const attacker = createLegacyFighter(base({ character_id: 'legacy-attacker' }));
  const hit = get('dealDamage')(attacker, shield, strike, []);
  assert.ok(hit.actualDamage > 0);
  assert.ok(hit.events.some(event => event.type === 'equipment' && event.action === 'consumed'));
  assert.equal(shield.equipmentState.equipmentId, null);
  assert.equal(get('geneOrderEquipment').activeBattleItem(shield), null);
});

test('Reactive Stimulant is dynamic at the 50 percent boundary and does not change HP or rank', () => {
  const battle = make({ player: [base({ equipment_id: 'equipment_002' })] });
  const fighter = active(battle);
  fighter.hp = 150;
  assert.equal(go.effectiveStat(fighter, 'speed').value, 180);
  fighter.hp = 151;
  assert.equal(go.effectiveStat(fighter, 'speed').value, 120);
  fighter.hp = 150;
  assert.equal(go.effectiveStat(fighter, 'speed').value, 180);
  assert.equal(fighter.stages.speed, 0);
});

test('equipment SP multiplier stacks with a matching passive and remains a calculated stat modifier', () => {
  const battle = make({ player: [base({ equipment_id: 'equipment_002', passive_id: 'passive_058' })], passives });
  const fighter = active(battle);
  fighter.hp = 150;
  assert.equal(go.effectiveStat(fighter, 'speed').value, 270);
  assert.equal(fighter.stages.speed, 0);
});

test('Barrier Charm reduces a direct physical hit once, is not spent by preview, and stays consumed', () => {
  const battle = make({ enemy: [base({ character_id: 'target', name: '相手', hp: 3000, species_id: 'bird_beast', equipment_id: 'equipment_003' }),
    base({ character_id: 'reserve', name: '控え' })] });
  const defender = active(battle, 'enemy');
  const projected = go.previewDamage(battle, 'player', strike);
  assert.ok(projected.actualDamage > 0);
  assert.equal(defender.equipmentState.consumed, false);
  const result = go.resolveTurn(battle, { player: { type: 'move', moveId: strike.skill_id }, enemy: wait });
  assert.ok(result.events.some(event => event.type === 'equipment' && event.action === 'consumed'));
  assert.equal(defender.equipmentState.equipmentId, null);
  assert.equal(defender.equipmentState.consumed, true);
  assert.equal(defender.hp, defender.maxHp - result.events.find(event => event.type === 'move').actualDamage + 8);
  go.resolveTurn(battle, { player: wait, enemy: { type: 'switch', index: 1 } });
  go.resolveTurn(battle, { player: wait, enemy: { type: 'switch', index: 0 } });
  assert.equal(defender.equipmentState.equipmentId, null);
});

test('Barrier Charm does not trigger from an evaded attack', () => {
  const battle = make({ enemy: [base({ character_id: 'target', name: '相手', hp: 3000, species_id: 'bird_beast', equipment_id: 'equipment_003' })] });
  active(battle, 'enemy').dodgeActive = true;
  const result = go.resolveTurn(battle, { player: { type: 'move', moveId: strike.skill_id }, enemy: wait });
  assert.equal(result.events.find(event => event.type === 'move').reason, 'evaded');
  assert.equal(active(battle, 'enemy').equipmentState.equipmentId, 'equipment_003');
});

test('Thermo-regulator halves ice damage for either attack type without consuming the item', () => {
  const ice = { ...strike, skill_id: 'fixture_ice', element: 'ice', attack_type: 'special' };
  const protectedBattle = make({ enemy: [base({ character_id: 'target', name: '相手', hp: 3000, species_id: 'reptile', equipment_id: 'equipment_004' })], moves: [ice] });
  const plainBattle = make({ enemy: [base({ character_id: 'target', name: '相手', hp: 3000 })], moves: [ice] });
  const protectedDamage = go.previewDamage(protectedBattle, 'player', ice).actualDamage;
  const plainDamage = go.previewDamage(plainBattle, 'player', ice).actualDamage;
  assert.ok(protectedDamage > 0 && protectedDamage < plainDamage);
  assert.equal(active(protectedBattle, 'enemy').equipmentState.equipmentId, 'equipment_004');
});

test('generic equipment-steal battle effect transfers one item after damage and rejects occupied holders', () => {
  const steal = { battle_effect_id: 'fixture_steal', name: '装備奪取検証', battle_effect_group: 'equipment_steal',
    damage_type: 'none', damage_value: 0, turn: 1 };
  assert.equal(go.battleEffectKind(steal), 'equipment-steal');
  const move = { ...strike, battle_effect1: steal.battle_effect_id, battle_effect_chance1: 100 };
  const defender = base({ character_id: 'target', name: '相手', hp: 3000, species_id: 'reptile', equipment_id: 'equipment_004' });
  const battle = make({ player: [base()], enemy: [defender], moves: [move] });
  battle.battleEffects.set(steal.battle_effect_id, steal);
  const result = go.resolveTurn(battle, { player: { type: 'move', moveId: move.skill_id }, enemy: wait });
  assert.ok(result.events.some(event => event.type === 'equipment' && event.action === 'stolen'));
  assert.equal(active(battle).equipmentState.equipmentId, 'equipment_004');
  assert.equal(active(battle, 'enemy').equipmentState.equipmentId, null);

  const occupied = make({ player: [base({ equipment_id: 'equipment_001' })], enemy: [base({ character_id: 'target', species_id: 'reptile', equipment_id: 'equipment_004' })], moves: [move] });
  occupied.battleEffects.set(steal.battle_effect_id, steal);
  const occupiedResult = go.resolveTurn(occupied, { player: { type: 'move', moveId: move.skill_id }, enemy: wait });
  assert.equal(active(occupied).equipmentState.equipmentId, 'equipment_001');
  assert.equal(active(occupied, 'enemy').equipmentState.equipmentId, 'equipment_004');
  assert.ok(occupiedResult.events.find(event => event.type === 'move').actualDamage > 0);

  const guarded = make({ player: [base()], enemy: [base({ character_id: 'target', species_id: 'bird_beast', equipment_id: 'equipment_003' })], moves: [move] });
  guarded.battleEffects.set(steal.battle_effect_id, steal);
  const guardedResult = go.resolveTurn(guarded, { player: { type: 'move', moveId: move.skill_id }, enemy: wait });
  assert.ok(guardedResult.events.some(event => event.type === 'equipment' && event.action === 'consumed'));
  assert.equal(guardedResult.events.some(event => event.type === 'equipment' && event.action === 'stolen'), false);
  assert.ok(guardedResult.events.find(event => event.type === 'move').actualDamage > 0);
});

test('online battle adapter uses the same equipment state while hiding unobserved opponent equipment', async () => {
  const { loadBattleAdapter } = await import('../server/battle-adapter.mjs');
  const { publicEvent } = await import('../server/public-event.mjs');
  const adapter = loadBattleAdapter();
  const ids = adapter.eligibleCharacterIds();
  const session = adapter.createBattle({ player: ids.slice(0, 3), enemy: ids.slice(3, 6), seed: 4107 });
  const own = active(session.battle);
  own.equipmentState = { equipmentId: 'equipment_001', consumed: false, startApplied: true, spAnnounced: false };
  own.equipmentDefinition = session.battle.equipment.get('equipment_001');
  const privateView = adapter.initialView(session, 'player');
  assert.equal(privateView.self.equipment, 'ハートイコライザー');
  assert.equal(Object.hasOwn(privateView.opponent, 'equipment'), false);
  assert.equal(privateView.ownTeam[0].equipment, 'ハートイコライザー');
  assert.match(publicEvent({ type: 'equipment', action: 'stolen', side: 'player', actor: '自分', target: '相手', name: 'ハートイコライザー' }, 'enemy').text,
    /奪った/);
});
