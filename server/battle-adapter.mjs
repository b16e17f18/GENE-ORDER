// Server-only bridge for trusted repository scripts. This is not a network endpoint
// or a sandbox for client code. The browser boot callback is deliberately not run.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import vm from 'node:vm';
import {RENTAL_TABLES,readRentalTable,createRentalCatalog} from './rental-teams.mjs';
import {publicEvent} from './public-event.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRIPTS = ['data-validation.js', 'passive.js', 'equipment-data.js', 'battle-core.js', 'battle-ai.js', 'dialogue-manager.js', 'app.js'];
const SIDES = ['player', 'enemy'];
const hashFiles = entries => {
  const hash = createHash('sha256');
  for (const [name, bytes] of entries) hash.update(JSON.stringify([name, bytes.length])).update(bytes);
  return hash.digest('hex');
};
const clone = value => structuredClone(value);

export function seededRandom(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('seed must be a uint32');
  let state = seed, draws = 0;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; draws++; return state / 0x100000000; };
  next.inspect = () => ({ seed, state, draws });
  return next;
}

function inputAction(action) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) throw new Error('Invalid action');
  const formats = { move: ['type', 'moveId', 'switchIndex'], switch: ['type', 'index'], skip: ['type'] };
  const allowed = Object.hasOwn(formats, action.type) ? formats[action.type] : null;
  if (!allowed || Object.keys(action).some(key => !allowed.includes(key))) throw new Error('Unsupported action or fields');
  if (action.type === 'move' && (typeof action.moveId !== 'string' || !action.moveId)) throw new Error('Invalid moveId');
  if (action.type === 'switch' && !Number.isSafeInteger(action.index)) throw new Error('Invalid switch index');
  if ('switchIndex' in action && !Number.isSafeInteger(action.switchIndex)) throw new Error('Invalid switchIndex');
  return clone(action);
}

export function loadBattleAdapter({ root = ROOT } = {}) {
  const scripts = SCRIPTS.map(name => [name, readFileSync(resolve(root, name))]);
  const context = vm.createContext({ document: Object.freeze({ addEventListener() {} }) });
  for (const [filename, bytes] of scripts) vm.runInContext(bytes.toString('utf8'), context, { filename });
  // An accidental dependency on ambient randomness fails instead of desynchronizing.
  vm.runInContext('Math.random = () => { throw new Error("Use battle.random on the server"); };', context);
  const shared = vm.runInContext(`({ go: geneOrderBattle, paths: DATA_PATHS, ids: GO_DATA_IDS, columns: GO_REQUIRED_COLUMNS,
    parse: parseCsv, rows: rowsFromCsv, lookup: masterIdLookup, validate: validateGeneOrderData,
    character: normalizeCharacter, skill: normalizeSkill, effect: normalizeEffect,
    battleEffect: normalizeBattleEffect, power: normalizePowerRule, form: geneOrderFormData.normalize,
    passives: geneOrderPassives, statuses: geneOrderStatusIds, hazards: geneOrderHazards, grade: goStatRank, bars: geneOrderStatBars, imageCandidates: characterImageCandidates, animation: normalizeGoMoveAnimation,
    equipmentCatalog: geneOrderEquipment.validateBattleCatalog })`, context);
  const csvFiles = Object.entries(shared.paths).map(([key, path]) => [key, path, readFileSync(resolve(root, path))]);
  const tables = Object.fromEntries(csvFiles.map(([key, path, bytes]) => {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const header = shared.parse(text.replace(/^\uFEFF/, ''))[0] ?? [];
    if ([shared.ids[key], ...shared.columns[key]].some(column => !header.includes(column))) throw new Error('Missing CSV column: ' + path);
    return [key, shared.rows(text)];
  }));
  for (const [key,path] of Object.entries(RENTAL_TABLES)) {
    const bytes=readFileSync(resolve(root,path));csvFiles.push([key,path,bytes]);
    tables[key]=readRentalTable(new TextDecoder('utf-8',{fatal:true}).decode(bytes),key,shared.parse);
  }
  const diagnostics = clone(shared.validate(tables, path => existsSync(resolve(root, decodeURIComponent(path)))));
  if (diagnostics.some(d => d.level === '重複ID')) throw new Error('Duplicate master IDs: ' + JSON.stringify(diagnostics.filter(d => d.level === '重複ID')));
  const elements = shared.lookup(tables.elements, 'element_id'), species = shared.lookup(tables.species, 'species_id');
  const skills = new Map(tables.skills.map(r => shared.skill(r, elements)).filter(r => r.skill_id && r.name && r.category).map(r => [r.skill_id, r]));
  const effects = new Map(tables.effects.map(shared.effect).map(r => [r.effect_id, r]));
  const battleEffects = new Map(tables.battleEffects.map(r => shared.battleEffect(r, elements)).map(r => [r.battle_effect_id, r]));
  const animations = new Map(tables.animations.map(shared.animation).filter(Boolean).map(a=>[a.id,a]));
  const forms = new Map(tables.forms.map(shared.form).map(r => [r.form_id, r]));
  const battleImage = name => shared.imageCandidates(name).find(path => existsSync(resolve(root, decodeURIComponent(path)))) || "";
  for (const row of tables.forms) forms.get(row.form_id).battleImageSrc = battleImage(row.image_id);
  const catalog = shared.passives.readTypes(tables.passiveTypes);
  if (catalog.issues.length) throw new Error('Invalid passive type catalog: ' + JSON.stringify(catalog.issues));
  const fields = new Map([...battleEffects, ...forms]), statusIds = shared.statuses(tables.effects);
  const passives = new Map(tables.passives.filter(r => r.name || r.text).map(r => [r.passive_id, shared.passives.normalize(r, elements, statusIds, catalog, fields)]));
  const characters = new Map(tables.characters.filter(r => r.character_id && r.name && r.content_scope !== 'tutorial')
    .map(r => { const c = shared.character(r, elements, species); c.battleImageSrc = battleImage(r.image); return [c.character_id, c]; }));
  const powerRules = new Map();
  for (const rule of tables.powerRules.map(shared.power)) {
    if (!powerRules.has(rule.power_rule_group)) powerRules.set(rule.power_rule_group, []);
    powerRules.get(rule.power_rule_group).push(rule);
  }
  const effectiveness = new Map([...new Set(tables.elements.map(r => r.element_id))].map(id => [id, new Map()]));
  for (const row of tables.effectiveness) {
    const chart = effectiveness.get(row.attack_element), multiplier = Number(row.multiplier);
    if (!chart || !effectiveness.has(row.defense_element) || chart.has(row.defense_element) || row.multiplier === '' || !Number.isFinite(multiplier) || multiplier < 0) throw new Error('Invalid element chart');
    chart.set(row.defense_element, multiplier);
  }
  if ([...effectiveness.values()].some(chart => chart.size !== effectiveness.size)) throw new Error('Incomplete element chart');
  const equipment = shared.equipmentCatalog(tables.equipment, {
    speciesIds: tables.species.map(row => row.species_id), elementIds: tables.elements.map(row => row.element_id),
  });
  const assets = { skills, effects, battleEffects, forms, passives, powerRules, equipment, effectiveness, elements:new Map(tables.elements.map(row => [row.element_id,row])), species:new Map(tables.species.map(row => [row.species_id,row])) };
  const elementHazardImmunities = shared.hazards.compile(assets.elements,battleEffects);
  const dataVersion = hashFiles(csvFiles.map(([, path, bytes]) => [path, bytes]));
  const engineVersion = hashFiles([...scripts, ['training-data.js',readFileSync(resolve(root,'training-data.js'))],['server/rental-teams.mjs',readFileSync(new URL('./rental-teams.mjs',import.meta.url))],['server/battle-adapter.mjs', readFileSync(new URL('./battle-adapter.mjs', import.meta.url))]]);
  const rulesetVersion = hashFiles([['data', Buffer.from(dataVersion)], ['engine', Buffer.from(engineVersion)]]);

  function characterIssue(id, c = characters.get(id)) {
    if (!c || !Number.isSafeInteger(c.slot) || c.slot <= 0) return 'Unavailable character';
    if (!effectiveness.has(c.element_1) || (c.element_2 && !effectiveness.has(c.element_2)) || !c.species_id || ![c.hp,c.phy_atk,c.phy_def,c.sp_atk,c.sp_def,c.speed].every(n => Number.isSafeInteger(n) && n > 0) || !Number.isSafeInteger(c.energy_charge) || c.energy_charge < 0) return 'Invalid character stats or master reference';
    if (c.skillIds.some(skill => !skills.has(skill))) return 'Unknown learned skill';
    if (!c.skillIds.some(skill => !shared.go.moveAvailability(skills.get(skill), assets).issues.length)) return 'No usable learned skill';
    if (c.passive_id && c.passive_id !== 'none' && passives.get(c.passive_id)?.status !== 'implemented') return 'Unavailable passive';
    return '';
  }

  const rentals=createRentalCatalog(tables,{characters,skills,forms,passives,characterIssue,moveIssue:move=>shared.go.moveAvailability(move,assets).issues.length,grade:shared.grade});
  function validateTeam(ids, lead, { partial = false } = {}) {
    if (!Array.isArray(ids) || ids.length > 3 || (!partial && ids.length !== 3) || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string' || characterIssue(id)) || (ids.length ? !ids.includes(lead) : lead !== null)) throw new Error('Invalid team or lead');
    return [lead, ...ids.filter(id => id !== lead)].filter(Boolean);
  }
  function lobbyCatalog() {
    return { dataVersion, teamSize: 3, rentalTeams:rentals.catalog().map(team=>({...team,members:team.members.map(member=>member&&({...member,hazardImmunity:[...shared.hazards.labels(member.elements,elementHazardImmunities)]}))})), formats:["vs3","vs6"], effectiveness:tables.effectiveness.map(r=>({attack:r.attack_element,defense:r.defense_element,multiplier:Number(r.multiplier)})), elements: tables.elements.map(row => ({ id: row.element_id, name: row.name })),
      roster: [...characters.values()].filter(c => !characterIssue(c.character_id)).map(c => ({
        character_id: c.character_id, name: c.name, slot: c.slot, elements: [c.element_1,c.element_2].filter(Boolean), imageSrc: c.imageSrc })) };
  }
  function initialView(session, side) {
    if (!SIDES.includes(side)) throw new Error('Invalid side');
    const go = shared.go, battle = session.battle, other = side === 'player' ? 'enemy' : 'player';
    const view = (fighter, own) => {
      const appearance = go.battleAppearance(fighter), opponent = go.activeFighter(battle, own ? other : side);
      const baseStats=shared.bars.baseProfile(fighter,characters.get(fighter.transform?.targetId??fighter.base.character_id),[...forms.values()]);
      const statKeys=['phy_atk','phy_def','sp_atk','sp_def','speed','regen_value'];
      const current=stat=>stat==='regen_value'?go.battleBase(fighter).regen_value:stat==='speed'?go.effectiveSpeed({...battle,active:{...battle.active,[own?side:other]:battle.teams[own?side:other].indexOf(fighter)}},own?side:other):go.statValue(fighter,stat,{opponent});
      const common = { statBars:Object.fromEntries(statKeys.filter(stat=>own||stat!=='regen_value').map(stat=>[stat,shared.bars.segments(stat,baseStats[stat],current(stat))])), character_id: appearance.character_id, name: fighter.base.name, imageSrc: appearance.imageSrc,
        evasionPercent:go.evasionRate(fighter,battle.turn), hazardImmunity:go.hazardImmunityLabels(fighter),
        elements: [...go.currentElements(fighter)], hpPercent: Math.ceil(100 * fighter.hp / fighter.maxHp),
        energySegments: Array.from({length: go.MAX_ENERGY}, (_, i) => i < fighter.energy),
        recoveryModifiers: go.hpRecoveryEffects(fighter,battle.turn).map(entry=>({id:entry.id,name:entry.definition.name,turns:Math.max(0,entry.expires-battle.turn)})),
        protections: go.protectionEffects(fighter,battle.turn).map(entry=>({id:entry.id,name:entry.definition.name,turns:Math.max(0,entry.expires-battle.turn)})),
        skillSeals: go.skillSeals(fighter,battle.turn).map(entry=>({id:entry.id,name:entry.definition.name,turns:Math.max(0,entry.expires-battle.turn)})),
        statuses: fighter.statuses.map(s => ({ id:s.definition.effect_id,name: s.definition.name, turns: s.turns })),
        fainted:fighter.fainted, charging:!!fighter.pending, decoy:fighter.decoy?{hpPercent:Math.ceil(100*fighter.decoy.hp/fighter.decoy.maxHp)}:null,
        grades: Object.fromEntries(['phy_atk','phy_def','sp_atk','sp_def','speed'].map(stat => {
          const grade = shared.grade(stat, current(stat)); return [stat, {letter:grade.letter,color:grade.color}];
        })) };
      if (!own) return common;
      return { ...common, hp: fighter.hp, maxHp: fighter.maxHp, energy: fighter.energy, maxEnergy: go.MAX_ENERGY, evasionPercent:go.evasionRate(fighter,battle.turn),energyCharge:go.effectiveEnergyCharge(fighter,battle.turn),
        stats: Object.fromEntries(['phy_atk','phy_def','sp_atk','sp_def','speed','regen_value'].map(stat => [stat,current(stat)])),
        passive: go.battlePassive(fighter)?.name || '',
        equipment: own && fighter.equipmentState?.equipmentId && !fighter.equipmentState.consumed
          ? fighter.equipmentDefinition?.name || '' : '', stages: {...fighter.stages},
        skills: go.battleSkills(fighter).map(id => { const move=battle.skills.get(id); return {id,name:move.name,cost:go.effectiveMoveCost(fighter,move,battle.turn),power:move.power,category:move.category,attack_type:move.attack_type,elements:go.moveElements(move)}; }) };
    };
    const fields = which => [...go.fieldEffectsForSide(battle,which).values()].map(e=>({name:e.definition.name,turns:Math.max(0,e.expires-battle.turn)}));
    return clone({ turn:battle.turn, self:view(go.activeFighter(battle,side),true), opponent:view(go.activeFighter(battle,other),false),
      ownTeam:battle.teams[side].map((f,index)=>({...view(f,true),index,character_id:f.base.character_id})), opponentCount:battle.teams[other].length,
      fields:{self:fields(side),opponent:fields(other)} });
  }

  function createBattle({ player, enemy, seed, captureFrames = false, rentalTeams = null, format = null }) {
    const random = seededRandom(seed);
    const team = (ids,teamSide) => {
      if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== ids.length) throw new Error('Select exactly 3 distinct character IDs');
      if(rentalTeams){rentals.selection(rentalTeams[teamSide],ids,ids[0],{format});return ids.map(id=>rentals.profile(id));}
      return ids.map(id => { const issue = characterIssue(id); if (issue) throw new Error(id + ': ' + issue); return characters.get(id); });
    };
    const initial = clone({ player, enemy, seed, rulesetVersion, captureFrames, rentalTeams, format });
    const options = clone({ ...assets, player: team(player,"player"), enemy: team(enemy,"enemy") });
    const battle = shared.go.createBattle({ ...options, random, manualSwitches: true, captureFrame:captureFrames ? battle => Object.fromEntries(SIDES.map(side=>[side,initialView({battle},side)])) : null });
    const history = [];
    return {
      // Private server state only. Do not send battle, events, or this history to peers.
      battle, initial, history,
      randomState: () => random.inspect(),
      checkAction(side,action) {
        if(!SIDES.includes(side))throw Error('Invalid side');
        return shared.go.checkAction(battle,side,inputAction(action));
      },
      legalActions(side) {
        if (!SIDES.includes(side)) throw new Error('Invalid side');
        return clone(shared.go.legalActions(battle, side));
      },
      resolveTurn(selected) {
        if (!selected || Object.keys(selected).length !== 2 || SIDES.some(side => !Object.hasOwn(selected, side))) throw new Error('Both actions are required');
        const actions = Object.fromEntries(SIDES.map(side => [side, inputAction(selected[side])]));
        // The core validates both sides before it advances or consumes RNG.
        const result = shared.go.resolveTurn(battle, actions);
        history.push({ type: 'turn', actions });
        return result;
      },
      continueSwitch(side, index) {
        if (!SIDES.includes(side) || !Number.isSafeInteger(index)) throw new Error('Invalid replacement');
        const result = shared.go.continueSwitch(battle, side, index);
        history.push({ type: 'switch', side, index });
        return result;
      },
    };
  }

  function controls(session,side) {
    const go=shared.go,battle=session.battle,f=go.activeFighter(battle,side);
    const actions=session.legalActions(side);if(!actions.length&&!battle.winner&&!battle.pendingSwitch)actions.push({type:'skip'});
    const ids=[...new Set([...go.battleSkills(f),'skill_000',...(f.pending?[f.pending.moveId]:[])])];
    return clone({actions,moves:ids.filter(id=>battle.skills.has(id)).map(id=>{const move=battle.skills.get(id),reason=go.checkAction(battle,side,{type:'move',moveId:id});return {id,name:move.name,cost:go.effectiveMoveCost(f,move,battle.turn),power:f.pending?.moveId===id?f.pending.power:move.power,text:move.text,category:move.category,attack_type:move.attack_type,elements:go.moveElements(move),available:!reason,reason,affinity:move.category==='attack'?go.moveWeaknessMultiplier(go.activeFighter(battle,side==='player'?'enemy':'player'),move,battle.effectiveness,null,{sourceFields:[...go.fieldEffectsForSide(battle,side).values()],turn:battle.turn,resistances:go.activeFighter(battle,side==='player'?'enemy':'player').timedEffects.values()}):null};})});
  }
  function projectResult(session,result,side) {
    return {turn:result.turn,state:initialView(session,side),events:result.events.flatMap((e,index)=>{
      const move=session.battle.skills.get(e.moveId);
      const event=publicEvent(e,side,{passiveName:passives.get(e.passive)?.name,animation:animations.get(move?.animation_id),move});
      return event?[{...event,state:result.frames?.[index]?.[side]??initialView(session,side)}]:[];
    })};
  }

  return {
    dataVersion, engineVersion, rulesetVersion, diagnostics,
    rentalDiagnostics: clone(rentals.issues), rentals,
    counts: Object.fromEntries(Object.entries(tables).map(([key, rows]) => [key, rows.length])),
    eligibleCharacterIds: () => [...characters.keys()].filter(id => !characterIssue(id)),
    createBattle, validateTeam, lobbyCatalog, initialView, controls, projectResult,
    replay(initial, commands) {
      if (initial.rulesetVersion !== rulesetVersion) throw new Error('Ruleset mismatch');
      const session = createBattle(initial);
      for (const command of commands) {
        if (command.type === 'turn') session.resolveTurn(command.actions);
        else if (command.type === 'switch') session.continueSwitch(command.side, command.index);
        else throw new Error('Unknown replay command');
      }
      return session;
    },
  };
}
