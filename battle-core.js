// Multiply defined nonzero attack-element matchups; all-zero remains immune.
function combineMoveElementMultipliers(values) {
  if (!values.length || values.some(value => !Number.isFinite(value) || value < 0)) throw new Error("属性相性が未定義です。");
  const nonzero = values.filter(value => value !== 0);
  return nonzero.length ? nonzero.reduce((product, value) => product * value, 1) : 0;
}

// GENE ORDER v0.50. The inherited MHB entry points below remain separate.
const geneOrderBattle = (() => {
  const START_ENERGY = 1;
  const MAX_ENERGY = 7;
  const SWITCH_PRIORITY = 6;
  const MIN_STAGE = -6;
  const MAX_STAGE = 6;
  const GUARD_BREAK_REMAINING_CUT = 0.5;
  const STATS = ["phy_atk", "phy_def", "sp_atk", "sp_def", "speed"];
  const DAMAGE_STATS = geneOrderDamageReferences.defaults;
  const SIDES = ["player", "enemy"];
  const opposingSide = (side) => side === "player" ? "enemy" : "player";

  function roundHalfDown(value) {
    const integer = Math.floor(value);
    return integer + Number(value - integer > 0.5);
  }

  function resetStages(fighter) {
    fighter.stages = Object.fromEntries(STATS.map((stat) => [stat, 0]));
  }

  // Direct assignments intentionally bypass change-trigger passives and debuff immunity.
  function setStage(fighter, stat, value) {
    if (!STATS.includes(stat) || !Number.isInteger(value)) throw new Error("無効な能力ランク設定です。");
    const before = fighter.stages[stat];
    fighter.stages[stat] = value === 0 ? 0 : Math.max(MIN_STAGE, Math.min(MAX_STAGE, value));
    return fighter.stages[stat] - before;
  }

  function previewStageInversion(fighter) {
    const projected = { ...fighter, stages: { ...fighter.stages }, passiveState:fighter.passiveState?geneOrderPassives.copyState(fighter):undefined }, changes = [];
    for (const stat of STATS) {
      const before = fighter.stages[stat];
      if (before === 0) continue;
      setStage(projected, stat, -before);
      changes.push({ stat, before, stage: projected.stages[stat], delta: projected.stages[stat] - before });
    }
    if(changes.length)checkFormChange(projected,undefined,[],{kind:"stage"});
    return { fighter: projected, changes };
  }

  function previewInstantEffect(fighter, definition) {
    const spec = geneOrderInstantEffects.spec(definition, MAX_ENERGY);
    if (!spec) return null;
    const projected = { ...fighter, stages: { ...fighter.stages }, statuses: [...fighter.statuses], passiveState:fighter.passiveState?geneOrderPassives.copyState(fighter):undefined };
    const changes = [], removed = [];
    if (spec.kind === "status-cure") {
      projected.statuses = projected.statuses.filter(status => {
        if (spec.status !== "all" && status.definition.effect_id !== spec.status) return true;
        removed.push({ id: status.definition.effect_id, name: status.definition.name });
        return false;
      });
    } else if (spec.kind === "set-en") {
      changeEnergy(projected, spec.energy - projected.energy);
    } else {
      for (const stat of spec.stats) {
        const before = projected.stages[stat];
        if (before === 0 || (spec.mode === "positive" && before < 0) || (spec.mode === "negative" && before > 0)) continue;
        setStage(projected, stat, 0);
        changes.push({ stat, before, stage: 0, delta: -before });
      }
    }
    if(changes.length)checkFormChange(projected,undefined,[],{kind:"stage"});
    return { fighter: projected, kind: spec.kind, changes, removed, before: fighter.energy, energy: projected.energy };
  }

  function previewStageChange(fighter, stat, delta, { source } = {}) {
    if (!STATS.includes(stat) || !Number.isInteger(delta)) throw new Error("無効な能力ランク変更です。");
    const before = fighter.stages[stat];
    const inversion = delta !== 0 && !fighter.fainted
      ? geneOrderPassives.first(fighter, "before-stage-change") : null;
    const effectiveDelta = inversion ? -delta : delta;
    const blocked = geneOrderPassives.blocksStage(fighter, stat, effectiveDelta, source);
    const protection = blocked ? null : stageProtection(fighter, stat, effectiveDelta, source);
    const stage = blocked || protection ? before : Math.max(MIN_STAGE, Math.min(MAX_STAGE, before + effectiveDelta));
    return { before, stage, requestedDelta: delta, effectiveDelta, applied: stage - before, inversion, blocked, protection };
  }

  function supportRecipients(battle, side, target) {
    if(!geneOrderTeamSupport.targets.has(target))return [];
    const first=battle.active[side],indices=target==='self_team'?[first,...battle.teams[side].map((_,i)=>i).filter(i=>i!==first)]:battle.teams[side].map((_,i)=>i).filter(i=>i!==first);
    return indices.filter(index=>!battle.teams[side][index].fainted&&battle.teams[side][index].hp>0)
      .map(index=>({index,active:index===first,fighter:battle.teams[side][index]}));
  }

  function applySupportEffect(fighter, definition, turn) {
    if(!geneOrderTeamSupport.supports(definition))throw new Error('控え支援に未対応の効果です。');
    const kind=effectKind(definition);
    if(kind==='heal')return {kind,recovered:recoverHP(fighter,hpEffectAmount('heal',fighter,0,definition.damage_value,definition.damage_type),{turn})};
    if(kind==='recover-en'){
      const before=fighter.energy;changeEnergy(fighter,definition.damage_value);return {kind,delta:fighter.energy-before};
    }
    const projection=previewInstantEffect(fighter,definition);
    if(kind==='set-en'){fighter.energy=projection.energy;return {kind,delta:projection.energy-projection.before};}
    fighter.statuses=projection.fighter.statuses;return {kind,removed:projection.removed};
  }

  function stageDelta(fighter, stat, delta, context) {
    return previewStageChange(fighter, stat, delta, context).applied;
  }

  function changeStage(fighter, stat, delta, { source, side, events } = {}) {
    const result = previewStageChange(fighter, stat, delta, { source });
    fighter.stages[stat] = result.stage;
    if (events && result.inversion) geneOrderPassives.activate(fighter, side, result.inversion, events,
      { stat, requestedDelta: delta, effectiveDelta: result.effectiveDelta, delta: result.applied, stage: result.stage });
    if (events && result.blocked) geneOrderPassives.activate(fighter, side, result.blocked, events,
      { stat, blockedDelta: result.effectiveDelta });
    if (events && result.protection) events.push({ type: "stage-protected", side, actor: fighter.base.name,
      name: result.protection.definition.name, effect: result.protection.id, stat, blockedDelta: result.effectiveDelta });
    if(result.applied)checkFormChange(fighter,side,events??[],{kind:'stage'});
    return result.applied;
  }

  const statusNumber = (value, fallback) => value == null || String(value).trim() === "" ? fallback : Number(value);
  const activeStatuses = (fighter) => (fighter.statuses ?? []).filter(status => status.turns == null || status.turns > 0);

  function statusStatMultiplier(fighter, stat) {
    return activeStatuses(fighter).reduce((product, { definition }) => definition.stat_modifier_target === stat
      ? product * statusNumber(definition.stat_modifier_multiplier, 1) : product, 1);
  }

  function actionFailureChance(fighter) {
    return activeStatuses(fighter).reduce((failure, { definition }) =>
      failure + (1 - failure / 100) * statusNumber(definition.action_failure_chance, 0), 0);
  }

  // Identity/HP/EN stay on the original individual; only this battle profile changes.
  const formProfile = fighter => fighter.form?.base ?? fighter.base ?? fighter;
  function appearanceForm(fighter) {
    if (fighter.transform) return null;
    return fighter.formDefs?.find(row => row.trigger_type === "element_change" && row.trigger_value === currentElements(fighter)[0]) ?? fighter.form?.definition ?? null;
  }
  function currentFormId(fighter) { return appearanceForm(fighter)?.form_id ?? null; }
  function formAppearance(fighter) {
    if (fighter.transform) return fighter.transform.appearance;
    const base=formProfile(fighter), visual=appearanceForm(fighter);
    return visual ? {...base, imageSrc:visual.imageSrc, battleImageSrc:visual.battleImageSrc, image:visual.image_id} : base;
  }
  function resetMoveExecutionHistory(fighter) {
    fighter.moveExecutionHistory = { lastSkillId: null, consecutive: 0 };
  }

  function prospectiveMoveUses(fighter, move, { continuation = false } = {}) {
    if (!move?.skill_id) throw new Error("連続使用回数の参照には技が必要です。");
    const history = fighter.moveExecutionHistory;
    if (history?.lastSkillId !== move.skill_id || !(history.consecutive > 0)) return 1;
    return continuation ? history.consecutive : Math.min(Number.MAX_SAFE_INTEGER, history.consecutive + 1);
  }

  function recordMoveExecution(fighter, move, options) {
    if (move.skill_id === COMMON_MOVE_ID) { resetMoveExecutionHistory(fighter); return 0; }
    const consecutive = prospectiveMoveUses(fighter, move, options);
    fighter.moveExecutionHistory = { lastSkillId: move.skill_id, consecutive };
    // Unlike the consecutive chain, a fixed-seal target survives failed actions and dodge.
    fighter.lastExecutedSkillId = move.skill_id;
    return consecutive;
  }

  function cloneBattleHistory(battle) {
    return { switchedThisTurn: { ...battle.switchedThisTurn },
      revealedFaints: Object.fromEntries(SIDES.map(side => [side, new Set(battle.revealedFaints?.[side] ?? [])])) };
  }

  function cloneFighter(fighter) {
    return {...fighter, statExchange: fighter.statExchange && Object.fromEntries(Object.entries(fighter.statExchange).map(([stat,entry])=>[stat,{...entry}])), stages:{...fighter.stages}, statuses:fighter.statuses.map(entry=>({...entry})),
      ...(fighter.equipmentState ? { equipmentState: { ...fighter.equipmentState } } : {}),
      passiveState:geneOrderPassives.copyState(fighter), moveExecutionHistory:{...fighter.moveExecutionHistory}, formUses:new Map(fighter.formUses??[]),
      timedEffects:new Map(fighter.timedEffects), defenses:new Map(fighter.defenses), nextElementPower:new Map(fighter.nextElementPower), moveUses:new Map(fighter.moveUses)};
  }
  function checkFormChange(fighter, side, events=[], trigger={kind:'entry'}) {
    if(fighter.transform || fighter.hp<=0 || fighter.fainted) return null;
    for(const effect of geneOrderPassives.matching(fighter,"hp-change")) {
      const definition=fighter.formDefs?.find(row=>row.form_id===effect.formId && row.character_id===fighter.base.character_id && row.trigger_type==="passive");
      if(!definition || fighter.form?.form_id===definition.form_id || (definition.once&&(fighter.formUses?.get(definition.form_id)??0)>0) ||
        !geneOrderPassives.formConditionMatches(fighter,effect.condition,trigger)) continue;
      const base={...fighter.base,...definition.overrides,...fighter.base.formStatOverrides?.[definition.form_id],skillIds:geneOrderFormData.skillsForForm(fighter.base.skillIds ?? [],definition)}, oldMaxHp=fighter.maxHp, oldHp=fighter.hp;
      const maxHp=base.hp;
      const previous=formProfile(fighter),elementChanged=Boolean(fighter.form?.elementChanged)||Object.keys(definition.elementOverrides??{}).length>0;
      base.element_1=previous.element_1;base.element_2=previous.element_2;
      if(Object.keys(definition.elementOverrides??{}).length){const elements=geneOrderFormData.elementsForForm(currentElements(fighter),definition);base.element_1=elements[0];base.element_2=elements[1]??null;fighter.currentElements=null;}
      fighter.form={form_id:definition.form_id,base,definition,elementChanged};
      if (fighter.pending && !base.skillIds.includes(fighter.pending.moveId)) fighter.pending = null;
      fighter.maxHp=maxHp;
      fighter.hp=Math.min(maxHp,Math.max(1,oldHp+(definition.hp_change_mode==="add_max_hp_difference"?maxHp-oldMaxHp:0)));
      fighter.formUses=new Map(fighter.formUses??[]);fighter.formUses.set(definition.form_id,(fighter.formUses.get(definition.form_id)??0)+1);
      geneOrderPassives.activate(fighter,side,effect,events,{formId:definition.form_id});
      events.push({type:"form-changed",side,actor:fighter.base.name,name:definition.name,formId:definition.form_id,oldHp,hp:fighter.hp,oldMaxHp,maxHp,hpGain:fighter.hp-oldHp});
      return definition;
    }
    return null;
  }
  function clearForm(fighter, side, events=[]) {
    if(!fighter.form) return;
    if(fighter.form.elementChanged)fighter.currentElements=null;
    fighter.form=null;fighter.maxHp=fighter.base.hp;fighter.hp=Math.min(fighter.hp,fighter.maxHp);
    events.push({type:"form-ended",side,actor:fighter.base.name});
  }
  function damageEvent(fighter, damage, side, events, event) {
    const forms=[];const actual=applyHPDamage(fighter,damage,{side,events:forms});
    events.push({...event,damage:actual});events.push(...forms);return actual;
  }

  const battleBase = fighter => fighter.transform?.base ?? formProfile(fighter);
  const battlePassive = fighter => fighter.transform ? fighter.transform.passive : fighter.passive;
  const battleSkills = fighter => battleBase(fighter).skillIds ?? [];
  const battleAppearance = fighter => {
    const appearance = formAppearance(fighter);
    return appearance.battleImageSrc ? { ...appearance, imageSrc: appearance.battleImageSrc } : appearance;
  };

  function transformFailure(battle, side, move, context = {}) {
    const actor = activeFighter(battle, side), target = context.target ?? activeFighter(battle, opposingSide(side));
    if (actor.fainted || (context.actorHp ?? actor.hp) <= 0) return "使用者が戦闘不能";
    if (!target || target.fainted || target.hp <= 0) return "変身先がいない";
    if (actor.transform) return "すでに変身している";
    if (target.transform) return "相手が変身している";
    const form = context.targetForm ?? target.form;
    if ([false, "FALSE"].includes(form?.definition.transform_allowed)) return `${form.definition.name}には変身できない`;
    if (move.category === "attack") return context.actualDamage > 0 && context.reason === "hit" ? "" : "本体にダメージを与えていない";
    if (move.category !== "status") return "対応していない技分類";
    if (geneOrderPassives.statusMoveBlock(target, actor, move)) return "変化技が無効";
    if (target.pending?.definition.battle_effect_group === "position" && move.hit_type !== target.pending.definition.weak_hit_type) return "相手を捉えられない";
    return "";
  }

  function transformedFighter(actor, target) {
    const source = battleBase(target), base = { ...battleBase(actor), skillIds: [...battleSkills(target)] };
    for (const stat of [...STATS, "regen_value"]) base[stat] = source[stat];
    const passive = battlePassive(target);
    return { ...actor, stages: { ...target.stages }, currentElements: currentElements(target),
      transform: { base, appearance: { ...battleAppearance(target) }, passive,
        passiveEffects: [...passiveEffectsOf(target)], originalStages: { ...actor.stages }, targetId: target.base.character_id },
      passiveState: geneOrderPassives.copyState(actor), moveUses: new Map(actor.moveUses) };
  }

  function previewTransform(battle, side, move, context) {
    if (move.category === "attack" && !context) return previewDamage(battle, side, move).transformation;
    const slot = transformSlot(activeFighter(battle, side), move, battle);
    if (!slot) return null;
    const reason = transformFailure(battle, side, move, context);
    return { success: !reason, reason, chance: slot.chance,
      fighter: reason ? null : transformedFighter(context?.actor ?? activeFighter(battle, side), context?.target ?? activeFighter(battle, opposingSide(side))) };
  }

  function transformSlot(fighter, move, battle) {
    return moveEffectsWithPassive(fighter, move).find(slot => slot.table === "effects" && slot.chance > 0 && effectKind(battle.effects.get(slot.id)) === "transform");
  }

  function applyAttackTransform(battle, side, move, slot, context, events) {
    const actor = activeFighter(battle, side);
    if (!slot || actor.fainted || actor.hp <= 0 || context.actualDamage <= 0 || context.reason !== "hit") return;
    if (!rollChance(slot.chance, battle.random)) return;
    const reason = transformFailure(battle, side, move, context);
    if (reason) events.push({ type: "transform-failed", side, actor: actor.base.name, reason });
    else {
      const projected = transformedFighter(actor, context.target);
      actor.transform = projected.transform;
      actor.stages = projected.stages;
      actor.currentElements = projected.currentElements;
      events.push({ type: "transformed", side, actor: actor.base.name, target: context.target.base.name });
    }
  }

  function clearTransform(fighter, events = [], side) {
    if (!fighter.transform) return;
    fighter.stages = { ...fighter.transform.originalStages };
    fighter.transform = null;
    fighter.currentElements = null;
    events.push({ type: "transform-ended", side, actor: fighter.base.name });
  }

  function exchangeStatTargets(effect) {
    const stats = String(effect?.target_stat ?? "").split("|");
    return stats.length && stats.every(stat => STATS.includes(stat)) && new Set(stats).size === stats.length ? stats : [];
  }

  function statExchangeSnapshot(actor, defender) {
    return [actor, defender].map((fighter, index, fighters) => Object.fromEntries(STATS.map(stat =>
      [stat, statValue(fighter, stat, { opponent: fighters[1 - index] })])));
  }

  // Each slot copies to its own recipient, always using the same pre-effects source values.
  function previewStatExchange(actor, defender, definition, target = "enemy", snapshot = statExchangeSnapshot(actor, defender)) {
    if (!["self", "enemy"].includes(target)) throw new Error("能力交換の対象はselfまたはenemyです。");
    const stats = exchangeStatTargets(definition);
    const fighters = [actor, defender], recipient = target === "self" ? 0 : 1;
    const projected = fighters.map((fighter, index) => index !== recipient ? fighter : ({ ...fighter,
      statExchange: { ...fighter.statExchange, ...Object.fromEntries(stats.map(stat => [stat, {
        value: snapshot[1 - index][stat],
        reference: effectiveStat(fighter, stat, { opponent: fighters[1 - index], ignoreExchange: true }).value,
      }])) },
    }));
    const after = projected.map((fighter, index) => Object.fromEntries(stats.map(stat =>
      [stat, statValue(fighter, stat, { opponent: projected[1 - index] })])));
    return { actor: projected[0], defender: projected[1], stats, before: snapshot, after };
  }

  function activeEquipmentItem(fighter) {
    return typeof geneOrderEquipment === "undefined" ? null : geneOrderEquipment.activeBattleItem(fighter);
  }

  function equipmentConditionMatches(item, fighter, move = null) {
    return Boolean(item) && typeof geneOrderEquipment !== "undefined" && geneOrderEquipment.conditionMatches(item, fighter, move);
  }

  function effectiveStat(fighter, stat, { opponent, fieldMultiplier = 1, ignoreExchange = false, ignoreStage = false, ignoreStatus = false } = {}) {
    if (!STATS.includes(stat)) throw new Error("無効な能力です。");
    const stage = ignoreStage ? 0 : fighter.stages[stat];
    const base = battleBase(fighter)[stat];
    const ranked = stage >= 0 ? base * (2 + stage) / 2 : base * 2 / (2 - stage);
    const passives = geneOrderPassives.statModifiers(fighter, stat, opponent);
    const statusMultiplier = ignoreStatus ? 1 : statusStatMultiplier(fighter, stat);
    const item = activeEquipmentItem(fighter);
    const equipmentMultiplier = stat === "speed" && item?.effect === "sp_multiplier" &&
      equipmentConditionMatches(item, fighter) ? Number(item.value) : 1;
    const multiplier = passives.reduce((product, effect) => product * effect.value, 1) * statusMultiplier * equipmentMultiplier;
    // Keep existing rounding when no stat modifier is active.
    const adjusted = passives.length || statusMultiplier !== 1 || equipmentMultiplier !== 1 ? ranked * multiplier : Math.max(1, Math.floor(ranked));
    const unexchanged = Math.max(1, Math.floor(adjusted * fieldMultiplier));
    const exchange = !ignoreExchange && fighter.statExchange?.[stat];
    return { value: exchange ? Math.max(1, Math.floor(unexchanged * exchange.value / exchange.reference)) : unexchanged,
      multiplier, statusMultiplier, equipmentMultiplier, passives, ...(exchange ? { exchangeMultiplier: exchange.value / exchange.reference } : {}) };
  }

  function statValue(fighter, stat, context) {
    return effectiveStat(fighter, stat, context).value;
  }

  function changeEnergy(fighter, delta) {
    if (!Number.isInteger(delta)) throw new Error("無効なEN変化量です。");
    fighter.energy = Math.max(0, Math.min(MAX_ENERGY, fighter.energy + delta));
  }

  // Base EN data stays immutable. These shared helpers read active individual modifiers.
  function effectiveEnergyCharge(fighter, turn) {
    let charge = formProfile(fighter).energy_charge;
    const effects = [...(fighter.timedEffects?.values() ?? [])].filter(entry => activeTimed(entry, turn) && effectKind(entry.definition) === "en-charge-modifier");
    for (const { definition } of effects) if (definition.damage_type === "none") charge += definition.damage_value;
    for (const { definition } of effects) if (definition.damage_type === "multiplier") charge *= definition.damage_value;
    return Math.max(0, Math.floor(charge));
  }

  function effectiveMoveCost(fighter, move, turn) {
    if (fighter.pending?.moveId === move.skill_id) return 0; // Paid when charging started.
    if (move.skill_id === COMMON_MOVE_ID) return move.cost; // Common dodge is a basic action.
    let cost = move.cost;
    for (const entry of fighter.timedEffects?.values() ?? []) {
      if (activeTimed(entry, turn) && effectKind(entry.definition) === "en-cost-modifier") cost += entry.definition.damage_value;
    }
    return Math.max(0, cost);
  }

  function moveElements(move) {
    if (typeof move?.element !== "string" || !move.element.trim()) throw new Error("攻撃技の属性が未定義です。");
    const second = move.element2;
    if (second != null && typeof second !== "string") throw new Error("第2属性が未定義です。");
    return [...new Set([move.element, ...(second && second !== "none" ? [second] : [])])];
  }

  // Battle-only attributes never alter the character master.
  function currentElements(fighter) {
    const base = battleBase(fighter);
    return [...new Set(fighter.currentElements ?? [base.element_1, base.element_2].filter(element => element != null))];
  }

  function attackElementChange(fighter, move, reason, hp = fighter.hp) {
    if (move.category !== "attack" || fighter.fainted || hp <= 0 || !["hit", "decoy", "absorbed", "reflected", "evaded", "blocked", "passive-immune", "position-miss"].includes(reason)) return null;
    const effect = geneOrderPassives.first(fighter, "after-attack");
    if (!effect) return null;
    const before = currentElements(fighter), after = moveElements(move);
    return before.length === after.length && before.every((element, i) => element === after[i]) ? null : { effect, before, after };
  }

  function applyAttackElementChange(fighter, move, reason, side, events) {
    const change = attackElementChange(fighter, move, reason);
    if (!change) return;
    fighter.currentElements = [...change.after];
    geneOrderPassives.activate(fighter, side, change.effect, events, { fromElements: change.before, toElements: change.after });
  }

  function moveHasElement(move, element) { return moveElements(move).includes(element); }

  function moveWeaknessMultiplier(defender, move, chart, override, context = {}) {
    const caps = [];
    const sourceFields = [...(context.sourceFields ?? [])];
    const resistances = [...(context.resistances ?? [])];
    const factors = moveElements(move).map(element => {
      const raw = effectivenessFor(element, defender, chart, override, (type, factor) => {
        if (factor !== 0) return factor;
        for (const entry of sourceFields) {
          const d = entry.definition;
          if (activeTimed(entry, context.turn ?? 1) && battleEffectKind(d) === "field-element-power" &&
            d.element === element && d.breakthrough_element === type) return Number(d.breakthrough_multiplier);
        }
        return factor;
      });
      const reduction = resistanceEffect(element, resistances, context.turn ?? 1);
      if (reduction) caps.push(Number(reduction.max_multiplier));
      return applyResistance(raw, reduction);
    });
    const result = combineMoveElementMultipliers(factors);
    return caps.length ? Math.min(result, ...caps) : result;
  }

  function resistanceEffect(element, effects = [], turn = 1) {
    return [...effects].find(entry => activeTimed(entry, turn) && effectKind(entry.definition) === "element-resistance-down" &&
      entry.definition.element === element)?.definition;
  }

  function applyResistance(multiplier, definition) {
    return !definition ? multiplier : Math.min(Number(definition.max_multiplier), multiplier === 0
      ? Number(definition.zero_multiplier) : multiplier * Number(definition.damage_value));
  }

  function elementResistanceMultiplier(element, fighter, chart, turn = 1) {
    return applyResistance(effectivenessFor(element, fighter, chart), resistanceEffect(element, fighter.timedEffects?.values(), turn));
  }

  const isFieldKind = kind => ["field-speed", "field-guard", "field-element-power", "field-periodic-damage", "field-reverse-speed"].includes(kind) || geneOrderEntryFields.groups.has(kind?.replaceAll('-','_'));
  const fieldDestination = definition => definition.field_target || "self";
  const fieldClearable = definition => ![false, "FALSE", "false"].includes(definition.field_clearable);

  function fieldPowerMultiplier(move, fields = [], turn = 1) {
    if (move.category !== "attack") return 1;
    return [...fields].filter(entry => activeTimed(entry, turn) && battleEffectKind(entry.definition) === "field-element-power" &&
      moveHasElement(move, entry.definition.element)).reduce((product, entry) => product * Number(entry.definition.modifier), 1);
  }

  function sameElementBonusForMove(attacker, move) {
    return currentElements(attacker).some(element => moveHasElement(move, element)) ? 1.25 : 1;
  }

  function effectivenessFor(element, defender, chart, override, transform = (_, factor) => factor) {
    const row = chart.get(element);
    const defendingTypes = currentElements(defender);
    if (!row || !defendingTypes.length) throw new Error("攻撃技または防御側の属性が未定義です。");
    let multiplier = 1;
    for (const type of new Set(defendingTypes)) {
      const factor = override?.element === type ? override.modifier : row.get(type);
      if (!Number.isFinite(factor) || factor < 0) throw new Error(`属性相性が未定義です (${element}/${type})。`);
      multiplier *= transform(type, factor);
    }
    return multiplier;
  }

  // Shared by resolution and future previews/AI. Modifiers are resolved inputs.
  function calculateDamage(attacker, defender, move, chart, modifiers = {}) {
    if (move.category !== "attack") return { damage: 0, reason: "not-attack" };
    modifiers = { ...modifiers, sourceFields: [...(modifiers.sourceFields ?? [])] };
    const stats = Object.hasOwn(DAMAGE_STATS, move.attack_type) && DAMAGE_STATS[move.attack_type];
    if (!stats) throw new Error("未対応の攻撃分類です。");
    const references = geneOrderDamageReferences.resolve({ ...move, attack_stat: modifiers.attackStat ?? move.attack_stat });
    if (moveElements(move).some(element => !chart.has(element))) throw new Error("攻撃技の属性が未定義です。");

    const effects = moveEffects(move).filter(({ table, chance }) => table === "battleEffects" && chance > 0)
      .map(({ id }) => modifiers.battleEffects?.get(id)).filter(Boolean);
    const override = effects.find((effect) => battleEffectKind(effect) === "type-override");
    const powerPassives = modifiers.power == null
      ? geneOrderPassives.matching(attacker, "power", (effect) => moveHasElement(move, effect.element)) : [];
    const power = modifiers.power ?? resolvePower(move, attacker, defender, modifiers, effects, powerPassives);
    const absorption = !defender.fainted && geneOrderPassives.first(defender, "element-absorb",
      effect => geneOrderPassives.attackElementMatches(effect, move));
    if (absorption) return { damage: 0, decoyDamage: 0, power, reason: "absorbed", absorption, powerPassives,
      attackPassives: [], defensePassives: [], damagePassives: [],
      heal: hpRecoveryAmount(defender, Math.floor(defender.maxHp * absorption.value), { turn: modifiers.turn ?? 1 }) };
    const immunity = geneOrderPassives.first(defender, "element-immunity",
      effect => geneOrderPassives.elementImmunityMatches(effect, move) && effect.value > 0);
    if (immunity) return { damage: 0, decoyDamage: 0, power, reason: "passive-immune", powerPassives, immunity };
    const pierce = move.hit_type === "guard_break"
      ? effects.find((effect) => battleEffectKind(effect) === "position")?.modifier ?? GUARD_BREAK_REMAINING_CUT : 1;
    const absorbs = activeDefenses(defender, "absorb", modifiers.turn ?? 1);
    const absorb = moveElements(move).map((element) => absorbs.find((effect) => effect.definition.element === element)).find(Boolean);
    const reflection = activeDefense(defender, "reflection", modifiers.turn ?? 1);
    const revenge = activeDefense(defender, "revenge", modifiers.turn ?? 1);
    const attackSource = references.attackStatSource === "enemy" ? defender : attacker;
    const attackOpponent = references.attackStatSource === "enemy" ? attacker : defender;
    const offenseIgnore = geneOrderPassives.first(attacker,"damage-stage-ignore",effect=>["all","offense"].includes(effect.damageRole));
    const defenseIgnore = geneOrderPassives.first(defender,"damage-stage-ignore",effect=>["all","defense"].includes(effect.damageRole));
    const stageIgnorePassives = [];
    const ignoreOpponentStage = (owner, stat) => {
      const effect = owner === defender ? offenseIgnore : defenseIgnore;
      if (effect && owner.stages[stat] !== 0 && !stageIgnorePassives.some(entry=>entry.effect===effect)) {
        stageIgnorePassives.push({source:owner===defender?"self":"enemy",effect});
      }
      return Boolean(effect);
    };
    const { value: attack, passives: attackPassives } = effectiveStat(attackSource, references.attackStat, {
      opponent: attackOpponent, ignoreStage: references.ignore_attack_stage || ignoreOpponentStage(attackSource,references.attackStat), ignoreStatus: references.ignore_attack_status });
    const { value: defense, passives: defensePassives } = effectiveStat(defender, references.defenseStat, {
      opponent: attacker, ignoreStage: references.ignore_defense_stage || ignoreOpponentStage(defender,references.defenseStat), ignoreStatus: references.ignore_defense_status });
    const guard = activeDefense(defender, "guard", modifiers.turn ?? 1);
    const cut = Math.max(guard?.definition.damage_cut ?? (defender.halfGuard ?? 0),
      ...absorbs.map((effect) => Number(effect.definition.damage_cut) || 0));
    const damagePassives = geneOrderPassives.damageModifiers(defender, move, attacker);
    const passiveMultiplier = damagePassives.reduce((multiplier, effect) => multiplier * effect.value, 1);
    const equipmentDamageEffects = [];
    const equipment = activeEquipmentItem(defender);
    if (equipment && ["conditional_damage_multiplier", "element_damage_multiplier"].includes(equipment.effect) &&
        equipmentConditionMatches(equipment, defender, move)) {
      equipmentDamageEffects.push({ equipmentId: equipment.equipment_id, name: equipment.name,
        multiplier: Number(equipment.value), consumable: equipment.consumable === "TRUE" });
    }
    const finalMultiplier = (modifiers.finalMultiplier ?? (100 - cut * pierce) / 100) *
      fieldDamageMultiplier(move, modifiers.targetFields ?? [], modifiers.turn ?? 1, pierce) * passiveMultiplier *
      equipmentDamageEffects.reduce((product, effect) => product * effect.multiplier, 1);
    if (!Number.isFinite(power) || power <= 0 || !Number.isFinite(finalMultiplier) || finalMultiplier < 0) {
      throw new Error("技威力または最終補正が無効です。");
    }

    const baseDamage = Math.floor(22 * power * attack / (50 * defense)) + 2;
    const stab = sameElementBonusForMove(attacker, move);
    const afterStab = roundHalfDown(baseDamage * stab);
    const effectiveness = moveWeaknessMultiplier(defender, move, chart, override, {
      sourceFields: modifiers.sourceFields, turn: modifiers.turn, resistances: defender.timedEffects?.values(),
    });
    const afterEffectiveness = Math.floor(afterStab * effectiveness);
    const reason = attackBlockReason(defender, move, effectiveness === 0 || finalMultiplier === 0 ||
      modifiers.blocked === true);
    const virtualDamage = reason ? 0 : Math.max(1, roundHalfDown(afterEffectiveness * finalMultiplier));
    const decoy = virtualDamage > 0 ? defender.decoy : null;
    const decoyDamage = decoy ? Math.min(virtualDamage, decoy.hp) : 0;
    const absorbed = virtualDamage > 0 && !decoy && Boolean(absorb);
    const reflected = virtualDamage > 0 && !decoy && !absorbed && reflection && guardApplies(reflection.definition, move);
    const incoming = decoy || absorbed || reflected ? 0 : virtualDamage;
    // Only the direct damage to the fighter can spend this passive's use.
    const survival = incoming > 0 ? geneOrderPassives.survive(defender, incoming) : null;
    const damage = survival ? defender.hp - 1 : incoming;
    // Only this incoming attack can trigger a response. Returned damage is applied directly to HP.
    const response = reflected ? reflection : damage > 0 && damage < defender.hp ? revenge : null;
    return { damage, decoyDamage, power, attack, defense, ...references, ...(stageIgnorePassives.length?{stageIgnorePassives}:{}), baseDamage, stab, afterStab, effectiveness, afterEffectiveness,
      reason: decoy ? "decoy" : absorbed ? "absorbed" : reflected ? "reflected" : reason ?? "hit",
      response: response ? { id: response.id, damage: Math.max(1, Math.round(virtualDamage * response.definition.damage_value / 100)) } : null,
      powerPassives, attackPassives, defensePassives, damagePassives, equipmentDamageEffects, survival,
      heal: absorbed ? hpRecoveryAmount(defender, Math.floor(defender.maxHp * absorb.definition.modifier / 100)) : 0 };
  }


  function attackBlockReason(defender, move, immune) {
    if (immune) return "blocked";
    if (defender.pending?.definition.battle_effect_group === "position" &&
      move.hit_type !== defender.pending.definition.weak_hit_type) return "position-miss";
    if (defender.dodgeActive && move.hit_type !== "ignore_dodge") return "evaded";
    return null;
  }

  function activeDefense(fighter, kind, turn) {
    return [...(fighter.defenses?.values() ?? [])].find((effect) => activeTimed(effect, turn) &&
      battleEffectKind(effect.definition) === kind);
  }

  function activeDefenses(fighter, kind, turn) {
    return [...(fighter.defenses?.values() ?? [])].filter((effect) => activeTimed(effect, turn) &&
      battleEffectKind(effect.definition) === kind);
  }

  const COMMON_MOVE_ID = "skill_000";
  const DODGE_ID = "bf_dodge_guard";
  const GUARD_ID = "bf_half_guard";
  const HP_ONE_RULE = "bf_hp_exact_1";

  const TARGET_STATUS_RULE = "target_status";
  const validAttackStat = (move) => !move.attack_stat || (move.category === "attack" && STATS.includes(move.attack_stat));

  function effectKind(effect) {
    if (!effect || effect.damage_value === "" || !Number.isFinite(Number(effect.damage_value))) return null;
    const value = Number(effect.damage_value);
    const statusMultiplier = statusNumber(effect.stat_modifier_multiplier, 1);
    const failure = statusNumber(effect.action_failure_chance, 0);
    const modifierTarget = effect.stat_modifier_target;
    if (!Number.isFinite(statusMultiplier) || statusMultiplier <= 0 || !Number.isFinite(failure) || failure < 0 || failure > 100 ||
      (modifierTarget && modifierTarget !== "none" && !STATS.includes(modifierTarget)) ||
      (statusMultiplier !== 1 && !STATS.includes(modifierTarget))) return null;
    if (effect.damage_type === "stat_stage" && STATS.includes(effect.target_stat) && Number.isInteger(value) && Math.abs(value) <= MAX_STAGE &&
      ((effect.effect_group === "buff" && value > 0) || (effect.effect_group === "debuff" && value < 0))) return "stage";
    if (effect.effect_group === "stat_stage_invert" && effect.damage_type === "none" && value === 0 &&
      Number(effect.turn) === 0 && effect.target_stat === "all") return "stage-invert";
    const duration = Number(effect.turn);
    const lasting = Number.isSafeInteger(duration) && duration > 0;
    if (["status", "control"].includes(effect.effect_group) && effect.damage_type === "none" && value === 0 && lasting) return "status";
    if (effect.damage_type === "percent_maxhp" && value > 0 && lasting) {
      if (effect.effect_group === "damage") return "status-damage";
      if (effect.effect_group === "bind") return "bind-damage";
    }
    if (effect.effect_group === "element_resistance_down" && effect.element && effect.damage_type === "multiplier" &&
      value > 1 && lasting && Number.isFinite(value) && Number.isFinite(Number(effect.zero_multiplier)) && Number.isFinite(Number(effect.max_multiplier)) &&
      Number(effect.zero_multiplier) > 0 && Number(effect.max_multiplier) >= Number(effect.zero_multiplier)) return "element-resistance-down";
    const delay = Number(effect.start_delay ?? 1);
    if (effect.effect_group === "evasion" && effect.damage_type === "multiplier" &&
      effect.target_stat === "evasion_percent" && value >= 0 && lasting &&
      Number.isSafeInteger(delay) && delay >= 0) return "evasion-boost";
    if (effect.effect_group === "stat_exchange" && effect.damage_type === "none" && value === 0 &&
      Number(effect.turn) === 0 && exchangeStatTargets(effect).length) return "stat-exchange";
    if (effect.effect_group === "transform" && effect.damage_type === "none" && Number(effect.turn) === 0) return "transform";
    if (effect.effect_group === "force_switch") return geneOrderForceSwitch.supports(effect) ? "force-switch" : null;
    if (effect.effect_group === "clear_field") return "clear-field";
    if (geneOrderInstantEffects.groups.has(effect.effect_group)) return geneOrderInstantEffects.spec(effect, MAX_ENERGY)?.kind ?? null;
    if (geneOrderProtectionEffects.groups.has(effect.effect_group)) return geneOrderProtectionEffects.spec(effect)?.kind ?? null;
    if (geneOrderRecoveryEffects.groups.has(effect.effect_group)) return geneOrderRecoveryEffects.spec(effect)?.kind ?? null;
    if (geneOrderSkillSeals.groups.has(effect.effect_group)) return geneOrderSkillSeals.spec(effect)?.kind ?? null;
    if (effect.effect_group === "recoil" && effect.damage_type === "actual_damage_percent" && value > 0) return "recoil";
    if (effect.effect_group === "en_drain" && effect.target_stat === "en" && effect.damage_type === "none" && Number.isSafeInteger(value) && value >= 0) return "en-drain";
    if (effect.effect_group === "en_charge_modifier" && effect.target_stat === "cost_charge" && lasting &&
      ((effect.damage_type === "none" && Number.isSafeInteger(value)) || (effect.damage_type === "multiplier" && Number.isSafeInteger(value) && value >= 0))) return "en-charge-modifier";
    if (effect.effect_group === "en_cost_modifier" && effect.target_stat === "en" && effect.damage_type === "none" && Number.isSafeInteger(value) && lasting) return "en-cost-modifier";
    if (effect.effect_group === "heal" && effect.target_stat === "en" && effect.damage_type === "none" && Number.isSafeInteger(value)) return "recover-en";
    if (effect.effect_group !== "heal" || value < 0) return null;
    if (effect.target_stat === "hp" && ["percent_maxhp", "fixed_hp"].includes(effect.damage_type)) return "heal";
    if (effect.target_stat === "hp" && effect.damage_type === "actual_damage_percent") return "drain";
    if (effect.target_stat === "en" && effect.damage_type === "none" && Number.isInteger(value)) return "recover-en";
    return null;
  }

  // Fractions keep exact HP costs even when max HP is divisible by the denominator.
  function hpRatio(value) {
    const match = /^(\d+)\/([1-9]\d*)$/.exec(value ?? "");
    if (!match) return null;
    const numerator = Number(match[1]);
    const denominator = Number(match[2]);
    return Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator) &&
      numerator > 0 && numerator <= denominator ? [numerator, denominator] : null;
  }

  function battleEffectKind(effect) {
    if (!effect || Number(effect.turn) < 1) return null;
    if (effect.field_target && !["self", "enemy", "both"].includes(effect.field_target)) return null;
    if (geneOrderEntryFields.groups.has(effect.battle_effect_group)) return geneOrderEntryFields.spec(effect)?.kind ?? null;
    if (effect.battle_effect_group === geneOrderReverseSpeedField.group) return geneOrderReverseSpeedField.valid(effect) ? 'field-reverse-speed' : null;
    if (effect.battle_effect_group === "field_element_power" && effect.element && Number(effect.modifier) > 0 &&
      Number.isFinite(Number(effect.modifier)) && effect.breakthrough_element && Number.isFinite(Number(effect.breakthrough_multiplier)) &&
      Number(effect.breakthrough_multiplier) >= 0) return "field-element-power";
    if (effect.battle_effect_group === "field_periodic_damage" && effect.damage_type === "percent_maxhp" &&
      Number.isFinite(Number(effect.damage_value)) && Number(effect.damage_value) > 0) return "field-periodic-damage";
    if (effect.battle_effect_group === "field_speed") return "field-speed";
    if (effect.battle_effect_group === "guard" && effect.battle_effect_id !== GUARD_ID &&
      (["phy_damage", "sp_damage"].includes(effect.guard_type) || effect.guard_type?.endsWith("_damage")) &&
      Number(effect.damage_cut) > 0 && Number(effect.damage_cut) <= 100) return "field-guard";
    const cut = Number(effect.damage_cut);
    if (effect.battle_effect_id === DODGE_ID && effect.battle_effect_group === DODGE_ID) return "dodge";
    if (effect.battle_effect_id === GUARD_ID && effect.battle_effect_group === "guard" && cut >= 0 && cut <= 100) return "guard";
    const group = effect.battle_effect_group;
    const modifier = Number(effect.modifier);
    const positiveModifier = modifier > 0 && Number.isFinite(modifier);
    if (group === "next_element_power" && effect.element && positiveModifier) return "next-element-power";
    if (group === "bf_water_absorb_guard" && effect.element && positiveModifier && cut >= 0 && cut <= 100) return "absorb";
    if (group === "bf_water_super_effective" && effect.element && positiveModifier) return "type-override";
    if (group === "trigger" && effect.damage_type === "received_damage_rate" && effect.damage_value > 0) return "revenge";
    if (group === "reflection" && effect.damage_type === "received_damage_rate" && effect.damage_value > 0) return "reflection";
    if (group === "charge") return "charge";
    if (group === "relay") return "relay";
    if (group === "change_character") return "post-attack";
    if (["decoy", "bf_shed_tail"].includes(group) && hpRatio(effect.hp_cost_ratio) && hpRatio(effect.decoy_hp_ratio)) {
      if (group === "decoy") return "decoy";
      if (Number.isInteger(Number(effect.max_uses)) && Number(effect.max_uses) > 0) return "tail-purge";
    }
    if (group === "position" && effect.weak_hit_type && positiveModifier && modifier <= 1) return "position";
    if (group === "equipment_steal" && effect.damage_type === "none" && Number(effect.damage_value) === 0) return "equipment-steal";
    if (group === "hit_power" && effect.damage_type === "multiplier" && effect.damage_value > 0) return "hit-power";
    return null;
  }

  const SPEED_ADVANTAGE_RULE = "speed_advantage";

  function powerRuleAt(group, powerRules, value) {
    return geneOrderPowerRules.at(group, powerRules?.get(group) ?? [], value);
  }

  function powerReferenceValue(group, attacker, defender, { speedFields = {}, battle, side, move, turn = battle?.turn ?? 1 } = {}) {
    const definition = geneOrderPowerRules.reference(group);
    if (!definition) throw new Error('未対応の威力ルール ' + group);
    const fighter = definition.subject === 'self' ? attacker : defender;
    switch (definition.metric) {
      case 'status': return Number(activeStatuses(fighter).some(status => !definition.status || status.definition.effect_id === definition.status));
      case 'hp_one': return Number(fighter.hp === 1);
      case 'hp_percent': return Math.max(0, Math.min(100, fighter.hp / fighter.maxHp * 100));
      case 'energy': return fighter.energy;
      case 'positive': return STATS.reduce((sum, stat) => sum + Math.max(0, fighter.stages[stat] ?? 0), 0);
      case 'negative': return STATS.reduce((sum, stat) => sum + Math.max(0, -(fighter.stages[stat] ?? 0)), 0);
      case 'consecutive': return prospectiveMoveUses(attacker, move, { continuation: attacker.pending?.moveId === move?.skill_id });
      case 'battle_turn': return turn;
      case 'entry_turn': return Math.max(1, turn - (fighter.enteredTurn ?? turn) + 1);
      case 'fainted_count': {
        if (!battle || !SIDES.includes(side)) throw new Error('戦闘不能数の参照には戦闘状態と陣営が必要です。');
        const destination = definition.subject === 'self' ? side : opposingSide(side);
        if (!battle?.teams?.[destination]) throw new Error('戦闘不能数の参照には戦闘状態が必要です。');
        return battle.teams[destination].filter(member => member.fainted).length;
      }
      case 'switched': {
        if (!battle || !SIDES.includes(side)) throw new Error('交代履歴の参照には戦闘状態と陣営が必要です。');
        return Number(Boolean(battle.switchedThisTurn?.[opposingSide(side)]));
      }
      case 'speed': {
        const own = statValue(attacker, 'speed', { opponent: defender, fieldMultiplier: speedFields.attacker });
        const other = statValue(defender, 'speed', { opponent: attacker, fieldMultiplier: speedFields.defender });
        return (definition.subject === 'self' ? own / other : other / own) * 100;
      }
    }
    throw new Error('未対応の威力参照値 ' + group);
  }

  function powerReferenceValues(group, attacker, defender, context) {
    const definition = geneOrderPowerRules.reference(group), fighter = definition?.subject === 'self' ? attacker : defender;
    const knowledge = fighter.powerRuleKnowledge;
    if (definition?.metric === 'fainted_count' && context.battle?.faintCountKnowledge) {
      const destination = definition.subject === 'self' ? context.side : opposingSide(context.side);
      const [min, max] = context.battle.faintCountKnowledge[destination];
      return Array.from({ length: max - min + 1 }, (_, index) => min + index);
    }
    if (knowledge && definition?.metric === 'hp_one') return 100 / fighter.maxHp >= knowledge.hpPercent[0] && 100 / fighter.maxHp <= knowledge.hpPercent[1] ? [0,1] : [0];
    if (knowledge && definition?.metric === 'energy') return Array.from({ length: knowledge.energy[1] - knowledge.energy[0] + 1 }, (_, i) => knowledge.energy[0] + i);
    if (knowledge && definition?.metric === 'hp_percent') {
      const [min, max] = knowledge.hpPercent;
      const boundaries = [...new Set([min, max, ...(context.powerRules?.get(group) ?? []).flatMap(rule => [rule.min_ratio, rule.max_ratio]).filter(value => value !== null && value >= min && value <= max)])].sort((a,b)=>a-b);
      return [...boundaries, ...boundaries.slice(1).map((value,index)=>boundaries[index]+(value-boundaries[index])/2)];
    }
    return [powerReferenceValue(group, attacker, defender, context)];
  }

  function resolvePower(move, attacker, defender, context, effects, powerPassives) {
    const { powerRules, sourceFields = [], turn = 1 } = context, group = move.power_rule;
    let multiplier = 1;
    if (group && group !== 'none') {
      const values = context.powerReferenceOverride != null ? [context.powerReferenceOverride] : powerReferenceValues(group, attacker, defender, context);
      const multipliers = values.map(value => {
        const rule = powerRuleAt(group, powerRules, value);
        if (!rule) throw new Error('未対応の威力ルール ' + group);
        return rule.power_multiplier;
      });
      // Public AI views use no secret EN/HP: outgoing estimates are lower bounds,
      // incoming threat estimates are upper bounds. Exact server battles have one value.
      multiplier = (attacker.powerRuleKnowledge ? Math.max : Math.min)(...multipliers);
    }
    if (attacker.tookDirectDamage) {
      const boost = effects.find(effect => battleEffectKind(effect) === 'hit-power');
      if (boost) multiplier *= boost.damage_value;
    }
    multiplier *= fieldPowerMultiplier(move, sourceFields, turn);
    for (const effect of powerPassives) multiplier *= effect.value;
    for (const element of moveElements(move)) multiplier *= attacker.nextElementPower?.get(element)?.modifier ?? 1;
    return geneOrderPowerRules.adjustedPower(move.power, multiplier, move.power_cap ?? Infinity);
  }

  function chargeSlot(move, data) {
    return moveEffects(move).find(({ id, table, chance }) => table === "battleEffects" && chance > 0 &&
      ["charge", "position"].includes(battleEffectKind(data.battleEffects?.get(id))));
  }

  function moveEffects(move) {
    return [
      ...[1, 2, 3].map((slot) => ({
        id: move[`effect${slot}`], chance: move[`effect_chance${slot}`],
        target: move[`effect_target${slot}`] ?? "enemy", table: "effects",
      })),
      ...[1, 2].map((slot) => ({
        id: move[`battle_effect${slot}`], chance: move[`battle_effect_chance${slot}`],
        target: "self", table: "battleEffects",
      })),
    ].filter(({ id }) => id && id !== "none");
  }

  function moveAvailability(move, data = {}) {
    if (!move) return { issues: ["技が登録されていません。"], supportedParts: 0 };
    const issues = [];
    const attack = move.category === "attack";
    const normalHit = !move.hit_type || ["normal", "ignore_dodge", "sure_hit", "guard_break"].includes(move.hit_type);
    let validElements = false;
    try {
      const master = data.elements ?? data.effectiveness;
      validElements = moveElements(move).every(element => !master || master.has(element));
    } catch { /* Invalid attributes remain unavailable rather than becoming neutral. */ }
    const validAttack = Object.hasOwn(DAMAGE_STATS, move.attack_type) && validElements && (!move.target || move.target === "enemy");
    let supportedParts = Number(attack && validAttack);
    if (attack && !validAttack) issues.push("攻撃分類・属性・対象");
    for (const issue of geneOrderDamageReferences.issues(move)) issues.push(`${issue.field === "attack_stat" ? "攻撃参照能力" : issue.field} ${issue.value}`);
    if (!attack && move.category !== "status") issues.push("技分類");
    if (!normalHit) issues.push(`命中種別 ${move.hit_type}`);
    const group = move.power_rule;
    if (group && group !== "none") {
      const supported = geneOrderPowerRules.supported(group, data.powerRules?.get(group) ?? []);
      if (!supported) issues.push(`威力ルール ${group}`);
    }
    const slots = moveEffects(move);
    for (const { id, target, table } of slots) {
      const definition = data[table]?.get(id);
      const kind = table === "effects" ? effectKind(definition) : battleEffectKind(definition);
      if (kind) supportedParts++;
      else issues.push(id);
      if(table==='effects')for(const issue of [...geneOrderTeamSupport.issues(definition,target),...geneOrderForceSwitch.issues(definition,target)])issues.push(issue.message);
      if (table==='battleEffects' && geneOrderEntryFields.groups.has(definition?.battle_effect_group)) {
        for(const issue of geneOrderEntryFields.issues(definition,[...(data.effects?.values()??[])]))issues.push(issue.message);
      }
      if (kind === "transform" && (!["status", "attack"].includes(move.category) || target !== "enemy")) issues.push("変身効果の対象は相手のみ");
      if (kind === "stage-invert" && !["self", "enemy"].includes(target)) issues.push("能力ランク反転の対象はselfまたはenemyです。");
      if (table === "effects" && geneOrderInstantEffects.groups.has(definition?.effect_group)) {
        if (!["self", "enemy"].includes(target)&&!geneOrderTeamSupport.targets.has(target)) issues.push("即時個体効果の対象はselfまたはenemyです。");
        for (const issue of geneOrderInstantEffects.issues(definition, [...(data.effects?.values() ?? [])])) issues.push(issue.message);
      }
      if (table === "effects" && geneOrderProtectionEffects.groups.has(definition?.effect_group)) {
        if (!["self", "enemy"].includes(target)) issues.push("予防・防止の対象はselfまたはenemyです。");
        for (const issue of geneOrderProtectionEffects.issues(definition, [...(data.effects?.values() ?? [])])) issues.push(issue.message);
      }
      if (table === "effects" && geneOrderRecoveryEffects.groups.has(definition?.effect_group)) {
        if (!["self", "enemy"].includes(target)) issues.push("回復補正・移し替え・自傷の対象はselfまたはenemyです。");
        if (kind === "status-transfer" && target !== "enemy") issues.push("状態異常移し替えの対象はenemyです。");
        if (kind === "self-damage" && target !== "self") issues.push("割合自傷の対象はselfです。");
        for (const issue of geneOrderRecoveryEffects.issues(definition, [...(data.effects?.values() ?? [])])) issues.push(issue.message);
      }
      if (table === 'effects' && geneOrderSkillSeals.groups.has(definition?.effect_group)) {
        if (!['self','enemy'].includes(target)) issues.push('技封印の対象はselfまたはenemyです。');
        for (const issue of geneOrderSkillSeals.issues(definition)) issues.push(issue.message);
      }
      if (kind === "stat-exchange" && !["self", "enemy"].includes(target)) issues.push("能力交換の対象はselfまたはenemyのみ");
      if (kind === "bind-damage" && target !== "enemy") issues.push("締め付けの対象は相手のみ");
    }
    for (const slot of slots) {
      const effect = data.battleEffects?.get(slot.id);
      if (slot.table === "battleEffects" && ["type-override", "hit-power", "charge", "position"].includes(battleEffectKind(effect)) &&
          slot.chance !== 100) issues.push(`${slot.id}の発動率`);
    }
    if (!attack && !supportedParts && !issues.length) issues.push("変化技の効果未設定");
    return { issues, supportedParts };
  }

  function unsupportedMoveReason(move, data) {
    const { issues } = moveAvailability(move, data);
    return issues.length ? `v0.32未対応（${issues.join("、")}）` : "";
  }

  function rollChance(chance, random) {
    return chance >= 100 || (chance > 0 && random() * 100 < chance);
  }

  function activeTimed(effect, turn) {
    return effect.starts <= turn && turn < effect.expires;
  }

  function protectionEffects(fighter, turn) {
    // These immediate-start effects remain active until the common expiry pass removes them.
    // An explicit turn also supports future-state queries without mutating the live map.
    return [...(fighter.timedEffects?.values() ?? [])].filter(entry =>
      geneOrderProtectionEffects.spec(entry.definition) && activeTimed(entry, turn ?? entry.createdTurn ?? entry.starts));
  }

  function statusApplicationBlock(fighter, statusId, turn) {
    const passive = geneOrderPassives.statusBlock(fighter, statusId);
    if (passive) return { passive };
    const protection = protectionEffects(fighter, turn).find(entry => {
      const spec = geneOrderProtectionEffects.spec(entry.definition);
      return spec.kind === "status-prevention" && ["all", statusId].includes(spec.status);
    });
    if (protection) return { protection };
    const element = currentElements(fighter).find(id => fighter.elementStatusImmunities?.get(id) === statusId);
    if (element) return { element };
    const species = battleBase(fighter).species_id;
    return fighter.speciesStatusImmunities?.get(species) === statusId ? { species } : null;
  }

  function hazardBlock(fighter, definition) {
    const type = geneOrderHazards.tag(definition);
    if (!fighter || !type) return null;
    const element = currentElements(fighter).find(id => {
      const immunity = fighter.elementHazardImmunities?.get(id) ?? [];
      return immunity.includes('all') || immunity.includes(type);
    });
    return element ? {element,type} : null;
  }

  function hazardImmunityLabels(fighter) {
    return geneOrderHazards.labels(currentElements(fighter), fighter.elementHazardImmunities ?? new Map());
  }

  function stageProtection(fighter, stat, delta, source) {
    if (delta === 0) return null;
    const origin = !source || source === fighter ? "self" : "enemy";
    return protectionEffects(fighter).find(entry => {
      const spec = geneOrderProtectionEffects.spec(entry.definition);
      return spec.kind === "stage-protection" && ["all", stat].includes(spec.stat) &&
        (spec.direction === 0 || spec.direction === Math.sign(delta)) && ["both", origin].includes(spec.source);
    }) ?? null;
  }

  function previewProtectionEffect(fighter, definition, turn) {
    if (!geneOrderProtectionEffects.spec(definition)) return null;
    const projected = { ...fighter, timedEffects: new Map(fighter.timedEffects) };
    const replaced = projected.timedEffects.has(definition.effect_id);
    const timed = setTimedEffect(projected.timedEffects, definition, turn);
    return { fighter: projected, replaced, timed };
  }

  function skillSeals(fighter, turn) {
    return [...(fighter.timedEffects?.values() ?? [])].filter(entry =>
      geneOrderSkillSeals.spec(entry.definition) && activeTimed(entry, turn));
  }

  function previewSkillSeal(fighter, definition, turn) {
    const spec = geneOrderSkillSeals.spec(definition);
    if (!spec || (spec.kind === 'skill-seal' && (!fighter.lastExecutedSkillId || fighter.lastExecutedSkillId === COMMON_MOVE_ID))) return null;
    const projected = {...fighter, timedEffects:new Map(fighter.timedEffects)};
    const replaced = projected.timedEffects.has(definition.effect_id), timed = setTimedEffect(projected.timedEffects, definition, turn);
    if (spec.kind === 'skill-seal') timed.sealedSkillId = fighter.lastExecutedSkillId;
    return {fighter:projected,replaced,timed};
  }

  function moveRestriction(battle, side, move) {
    const fighter = activeFighter(battle, side);
    if (move.skill_id !== COMMON_MOVE_ID) for (const entry of skillSeals(fighter, battle.turn)) {
      const spec = geneOrderSkillSeals.spec(entry.definition);
      let blocked;
      if (spec.kind === 'skill-category-seal') blocked = spec.category === 'status' ? move.category === 'status'
        : move.category === 'attack' && (spec.category === 'attack' || spec.category === move.attack_type);
      // A charged release continues the same execution, rather than repeating a move.
      else if (spec.kind === 'skill-repeat-seal') blocked = fighter.pending?.moveId !== move.skill_id &&
        fighter.moveExecutionHistory?.lastSkillId === move.skill_id && fighter.moveExecutionHistory.consecutive > 0;
      else blocked = entry.sealedSkillId === move.skill_id;
      if (blocked) return {effect:entry,reason:entry.definition.name+'により「'+move.name+'」は使えません。'};
    }
    const passive = geneOrderPassives.healBlock(fighter, activeFighter(battle, opposingSide(side)), move, battle.effects);
    return passive ? {passive,reason:passive.passive_name+'により回復技は使えません。'} : null;
  }

  function fieldEffectsForSide(battle, side) {
    if (!battle.fields.shared?.size) return battle.fields[side] ?? new Map();
    return new Map([...(battle.fields[side] ?? []), ...(battle.fields.shared ?? [])]);
  }

  // Store a global field once; expose it to either side for calculation/display.
  function installField(battle, side, definition, events = [], turn = battle.turn) {
    if (!isFieldKind(battleEffectKind(definition))) throw new Error("フィールド定義が不正です。");
    const destination = fieldDestination(definition);
    const fieldSide = destination === "both" ? "shared" : destination === "self" ? side : opposingSide(side);
    const fields = battle.fields[fieldSide] ??= new Map();
    const previous = fields.get(definition.battle_effect_id);
    const timed = setTimedEffect(fields, definition, turn, Number(definition.start_delay ?? 0));
    if (geneOrderEntryFields.spec(definition)) {
      timed.sourceSide = side;
      timed.placementOrder = previous?.placementOrder ?? (battle.entryFieldSequence = (battle.entryFieldSequence ?? 0) + 1);
    }
    events.push({ type: "field-applied", side: fieldSide, actor: activeFighter(battle, side).base.name,
      effect: timed.id, name: definition.name, starts: timed.starts, expires: timed.expires });
    return timed;
  }

  function clearFields(battle, side) {
    const removed = [];
    for (const fields of [battle.fields[side], battle.fields.shared]) {
      for (const [key, entry] of fields ?? []) if (fieldClearable(entry.definition)) {
        removed.push(entry.definition.name);
        fields.delete(key);
      }
    }
    return removed;
  }

  function setTimedEffect(effects, definition, turn, delay = 0) {
    const id = definition.battle_effect_id ?? definition.effect_id;
    const current = effects.get(id);
    const start = turn + delay;
    const effect = { id, definition, createdTurn: turn,
      starts: current && activeTimed(current, turn) ? turn : start,
      expires: start + definition.turn };
    effects.set(id, effect);
    return effect;
  }

  function tickTimedEffects(effects, turn, onExpire, include = () => true) {
    for (const [id, effect] of effects) {
      if (effect.expires <= turn + 1 && include(effect)) {
        effects.delete(id);
        onExpire(effect);
      }
    }
  }

  function guardApplies(effect, move) {
    const type = effect.guard_type;
    if (type === "phy_damage") return move.attack_type === "physical";
    if (type === "sp_damage") return move.attack_type === "special";
    return moveElements(move).some(element => type === element + "_damage");
  }

  function fieldDamageMultiplier(move, effects, turn, pierce) {
    let multiplier = 1;
    for (const effect of effects) {
      if (activeTimed(effect, turn) && effect.definition.battle_effect_group === "guard" &&
        guardApplies(effect.definition, move)) multiplier *= (100 - effect.definition.damage_cut * pierce) / 100;
    }
    return multiplier;
  }

  function fieldSpeedMultiplier(battle, side) {
    let fieldMultiplier = 1;
    for (const effect of fieldEffectsForSide(battle, side).values()) {
      if (activeTimed(effect, battle.turn) && effect.definition.battle_effect_group === "field_speed") {
        fieldMultiplier *= effect.definition.damage_value;
      }
    }
    return fieldMultiplier;
  }

  function speedDetails(battle, side) {
    return effectiveStat(activeFighter(battle, side), "speed", {
      opponent: activeFighter(battle, opposingSide(side)), fieldMultiplier: fieldSpeedMultiplier(battle, side),
    });
  }

  function effectiveSpeed(battle, side) {
    return speedDetails(battle, side).value;
  }

  function reverseSpeedActive(battle) {
    return [...(battle.fields.shared?.values() ?? [])].some(entry =>
      activeTimed(entry,battle.turn) && battleEffectKind(entry.definition) === 'field-reverse-speed');
  }

  // Positive means the first action comes first. Preserve priorities and the existing tie draw.
  function compareActionOrder(battle, first, second) {
    if (first.priority !== second.priority) return first.priority - second.priority;
    return (first.speed - second.speed) * (reverseSpeedActive(battle) ? -1 : 1);
  }

  function evasionRate(fighter, turn) {
    let rate = formProfile(fighter).evasion_percent ?? 0;
    for (const effect of (fighter.timedEffects ?? new Map()).values()) {
      if (activeTimed(effect, turn) && effectKind(effect.definition) === "evasion-boost") rate *= effect.definition.damage_value;
    }
    return Math.max(0, Math.min(100, rate)) * ((fighter.dodgeUses ?? 0) > 0 ? 0.5 : 1);
  }

  function priorityDetails(battle, side, move) {
    return geneOrderPassives.priorityDetails(activeFighter(battle, side), move, activeFighter(battle, opposingSide(side)));
  }

  function effectivePriority(battle, side, move) { return priorityDetails(battle, side, move).value; }

  function movePayment(actor, move, pending, priority = move.priority) {
    const hpCosts = pending ? [] : geneOrderPassives.moveCosts(actor, { ...move, priority });
    const afterCosts=hpCosts.length?cloneFighter(actor):actor;
    for(const cost of hpCosts) applyHPDamage(afterCosts,cost.damage);
    return { hpCosts, hpAfterCost:afterCosts.hp, afterCosts };
  }

  function evaluateMoveDamage(battle, side, move, plannedPriority) {
    const other = opposingSide(side);
    const actor = activeFighter(battle, side);
    const pending = actor.pending?.moveId === move.skill_id ? actor.pending : null;
    const priorityInfo = plannedPriority ?? priorityDetails(battle, side, move);
    const { hpCosts, hpAfterCost, afterCosts } = movePayment(actor, move, pending, priorityInfo.value);
    if (hpAfterCost <= 0) return { damage: 0, decoyDamage: 0, reason: "hp-cost-faint", hpCosts, priorityInfo, priority: priorityInfo.value };
    const attacker = afterCosts;
    const target = activeFighter(battle, other);
    if (target.fainted && move.category === "attack") return { damage: 0, reason: "no-target", hpCosts, priorityInfo, priority: priorityInfo.value };
    const result = calculateDamage(attacker, target, move, battle.effectiveness, {
      power: pending?.power, powerRules: battle.powerRules, battleEffects: battle.battleEffects,
      battle, side, move,
      powerReferenceOverride: battle.powerReferenceOverride,
      sourceFields: [...fieldEffectsForSide(battle, side).values()],
      targetFields: fieldEffectsForSide(battle, other).values(), turn: battle.turn,
      speedFields: geneOrderPowerRules.reference(move.power_rule)?.metric === "speed"
        ? { attacker: fieldSpeedMultiplier(battle, side), defender: fieldSpeedMultiplier(battle, other) } : undefined,
    });
    const nextPowers = !pending && move.category === "attack"
      ? moveElements(move).map(element => attacker.nextElementPower.get(element)).filter(Boolean) : [];
    const nextPower = nextPowers[0]; // Preserve the single-element preview field.
    if (pending || !chargeSlot(move, battle)) return { ...result, hpCosts, nextPower, nextPowers, priorityInfo, priority: priorityInfo.value };
    const { immunity, survival, ...charge } = result;
    return { ...charge, hpCosts, nextPower, nextPowers, priorityInfo, priority: priorityInfo.value, damage: 0, decoyDamage: 0, response: null, heal: 0, reason: "charging" };
  }

  function hpEffectAmount(kind, recipient, damage, value, damageType) {
    if (kind === "heal" && damageType === "fixed_hp") return Math.floor(value);
    const base = kind === "heal" || kind === "self-damage" ? recipient.maxHp : damage;
    return Math.floor(base * value / 100);
  }

  function hpRecoveryEffects(fighter, turn) {
    return [...(fighter.timedEffects?.values() ?? [])].filter(entry => effectKind(entry.definition) === "hp-recovery-modifier" &&
      activeTimed(entry, turn ?? entry.createdTurn ?? entry.starts));
  }

  function hpRecoveryAmount(fighter, amount, { hp = fighter.hp, turn, externalMultiplier = 1 } = {}) {
    if (fighter.fainted || hp <= 0 || !(amount > 0)) return 0;
    const individual = hpRecoveryEffects(fighter, turn).at(-1)?.definition.damage_value ?? 1;
    const multiplier = individual * externalMultiplier;
    if (!Number.isFinite(multiplier) || multiplier < 0) throw new Error("HP回復倍率が不正です。");
    // Preserve existing source rounding first; round down only the new multiplier step.
    const value = multiplier === 1 ? amount : Math.floor(amount * multiplier);
    return Math.max(0, Math.min(fighter.maxHp - hp, value));
  }

  function recoverHP(fighter, amount, context) {
    const recovered = hpRecoveryAmount(fighter, amount, context);
    fighter.hp += recovered;
    return recovered;
  }

  function previewRecoveryModifier(fighter, definition, turn) {
    const projected = { ...fighter, timedEffects: new Map(fighter.timedEffects) }, removed = [];
    for (const [id, entry] of projected.timedEffects) if (effectKind(entry.definition) === "hp-recovery-modifier") {
      removed.push(id); projected.timedEffects.delete(id);
    }
    const timed = setTimedEffect(projected.timedEffects, definition, turn);
    return { fighter: projected, timed, removed };
  }

  function transferStatuses(actor, defender, definition, { side, events = [] } = {}) {
    const moved = [], outcomes = [];
    for (const status of [...actor.statuses]) {
      const id = status.definition.effect_id;
      if (!(status.turns > 0) || !["status", "status-damage"].includes(effectKind(status.definition)) ||
        (definition.target_stat !== "all" && definition.target_stat !== id)) continue;
      if (defender.statuses.some(entry => entry.definition.effect_id === id)) {
        outcomes.push({ id, success: false, reason: "existing" });
        events.push({ type: "status-transfer-failed", side, actor: actor.base.name, name: status.definition.name, reason: "相手が既に同じ状態異常" });
        continue;
      }
      const success = applyStatus(defender, status.definition, { side: opposingSide(side), actor: defender.base.name, effect: definition.effect_id }, events, status.turns);
      outcomes.push({ id, success: Boolean(success), turns: status.turns });
      if (!success) continue;
      const cure = { effect_group: "status_cure", damage_type: "none", damage_value: 0, turn: 0, target_stat: id };
      actor.statuses = previewInstantEffect(actor, cure).fighter.statuses;
      moved.push(id);
      events.push({ type: "status-transferred", side, actor: actor.base.name, target: defender.base.name, name: status.definition.name, turns: status.turns });
    }
    return { moved, outcomes };
  }

  function previewStatusTransfer(actor, defender, definition) {
    const source = cloneFighter(actor), target = cloneFighter(defender);
    return { actor: source, defender: target, ...transferStatuses(source, target, definition, { side: "player" }) };
  }

  // Forecast this move against the current field. Other actions and upkeep are separate.
  function canChangeForm(fighter) {
    return !fighter.transform && fighter.formDefs?.some(row=>row.trigger_type==="passive" && row.form_id!==fighter.form?.form_id && !(row.once&&(fighter.formUses?.get(row.form_id)??0)>0));
  }
  function previewDamage(battle,side,move) {
    const result = [activeFighter(battle,side),activeFighter(battle,opposingSide(side))].some(canChangeForm)
      ? previewFormDamage(battle,side,move) : previewDamageBase(battle,side,move);
    const instant = previewInstantMoveEffects(battle, side, move, result);
    const forceSwitch = forceSwitchPreview(battle,side,move,instant);
    const projected = forceSwitch ? {...instant,forceSwitch} : instant;
    if (!move.power_rule || move.power_rule === 'none' || battle.powerReferenceOverride != null || activeFighter(battle,side).pending) return projected;
    const attacker = activeFighter(battle,side), defender = activeFighter(battle,opposingSide(side));
    const values = powerReferenceValues(move.power_rule, attacker, defender, { powerRules: battle.powerRules, battle, side, move });
    if (values.length <= 1) return projected;
    const ordered = values.map(value=>({value,multiplier:powerRuleAt(move.power_rule,battle.powerRules,value).power_multiplier})).sort((a,b)=>a.multiplier-b.multiplier);
    const low=ordered[0],high=ordered.at(-1),opposite=attacker.powerRuleKnowledge?low:high;
    const alternate=low.multiplier===high.multiplier?projected:previewDamage({...battle,powerReferenceOverride:opposite.value},side,move);
    const hpLowerBound = defender.powerRuleKnowledge ? Math.floor(defender.maxHp * defender.powerRuleKnowledge.hpPercent[0] / 100) : Infinity;
    return {...projected, powerRange:{min:Math.min(projected.power,alternate.power),max:Math.max(projected.power,alternate.power)},
      damageRange:{min:Math.min(projected.actualDamage,alternate.actualDamage,hpLowerBound),max:Math.max(projected.actualDamage,alternate.actualDamage)},
      referenceRange:{min:Math.min(...values),max:Math.max(...values)}, uncertain:true};
  }

  function previewInstantMoveEffects(battle, side, move, result) {
    const actor = activeFighter(battle, side), defender = activeFighter(battle, opposingSide(side));
    const slots = moveEffectsWithPassive(actor, move);
    if (!result.stageFormsProcessed && !slots.some(slot => slot.table === "effects" && (geneOrderInstantEffects.groups.has(battle.effects.get(slot.id)?.effect_group) ||
      geneOrderProtectionEffects.groups.has(battle.effects.get(slot.id)?.effect_group) || geneOrderRecoveryEffects.groups.has(battle.effects.get(slot.id)?.effect_group) || geneOrderSkillSeals.groups.has(battle.effects.get(slot.id)?.effect_group) || geneOrderTeamSupport.targets.has(slot.target))) &&
      ![actor, defender].some(fighter => protectionEffects(fighter, battle.turn).length)) return result;
    const actorAfter = cloneFighter(result.actorAfter ?? actor), targetAfter = cloneFighter(result.targetAfter ?? defender);
    actorAfter.hp = result.actorHp; targetAfter.hp = result.targetHp;
    actorAfter.fainted = actorAfter.hp <= 0; targetAfter.fainted = targetAfter.hp <= 0;
    if (result.wakesTarget) targetAfter.statuses = targetAfter.statuses.filter(status => status.definition.effect_id !== "sleep");
    changeEnergy(actorAfter, -result.energyCost);
    const projections = [], supportEffects = [];
    const supportTeam = slots.some(slot=>geneOrderTeamSupport.targets.has(slot.target)) ? battle.teams[side].map(cloneFighter) : null;
    if(supportTeam)supportTeam[battle.active[side]]=actorAfter;
    if (["hp-cost-faint", "no-target"].includes(result.reason)) return result;
    const blocked = geneOrderPassives.statusMoveBlock(defender, actor, move);
    const hidden = defender.pending?.definition.battle_effect_group === "position" && move.hit_type !== defender.pending.definition.weak_hit_type;
    for (const [slotIndex, slot] of slots.entries()) {
      const timing = result.effectHP?.[slotIndex];
      if (timing) {
        actorAfter.hp = timing.actorHp; targetAfter.hp = timing.targetHp;
        actorAfter.fainted = timing.actorHp <= 0; targetAfter.fainted = timing.targetHp <= 0;
        if (Object.hasOwn(timing, "actorForm")) {
          actorAfter.form = timing.actorForm; targetAfter.form = timing.targetForm;
          actorAfter.maxHp = timing.actorMaxHp; targetAfter.maxHp = timing.targetMaxHp;
          if(timing.actorStages){actorAfter.stages={...timing.actorStages};targetAfter.stages={...timing.targetStages};actorAfter.currentElements=timing.actorElements;targetAfter.currentElements=timing.targetElements;}
        }
      }
      if (slot.table !== "effects" || !(slot.chance > 0) || actorAfter.fainted) continue;
      if(geneOrderTeamSupport.targets.has(slot.target)){
        if(actor.pending?.moveId===move.skill_id)continue;
        const projected={...battle,teams:{...battle.teams,[side]:supportTeam}};
        for(const {fighter,index,active}of supportRecipients(projected,side,slot.target)){
          const recipient=slot.chance>=100?fighter:cloneFighter(fighter);
          const outcome=applySupportEffect(recipient,battle.effects.get(slot.id),battle.turn);
          supportEffects.push({id:slot.id,slotIndex,index,active,chance:slot.chance,...outcome});
        }
        continue;
      }
      const self = slot.target === "self", recipient = self ? actorAfter : targetAfter;
      if (self && actor.pending?.moveId === move.skill_id) continue;
      if (!self && (targetAfter.fainted || result.reason === "charging" || (move.category === "attack" && result.reason !== "hit") ||
        (move.category === "status" && (hidden || blocked)))) continue;
      const definition = battle.effects.get(slot.id), kind = effectKind(definition);
      if (slot.chance >= 100 && geneOrderProtectionEffects.spec(definition)) {
        recipient.timedEffects = previewProtectionEffect(recipient, definition, battle.turn).fighter.timedEffects;
      }
      if (slot.chance >= 100 && kind === "hp-recovery-modifier") recipient.timedEffects = previewRecoveryModifier(recipient, definition, battle.turn).fighter.timedEffects;
      if (slot.chance >= 100 && geneOrderSkillSeals.spec(definition)) {
        if (self) { recipient.lastExecutedSkillId = move.skill_id; recipient.moveExecutionHistory = {lastSkillId:move.skill_id,consecutive:prospectiveMoveUses(actor,move,{continuation:!!actor.pending})}; }
        const projection = previewSkillSeal(recipient, definition, battle.turn);
        if (projection) recipient.timedEffects = projection.fighter.timedEffects;
      }
      if (slot.chance >= 100 && kind === "status-transfer") transferStatuses(actorAfter, targetAfter, definition, { side });
      // Preserve slot order when an old effect precedes/follows an immediate effect.
      if (slot.chance >= 100) {
        if (kind === "stage") changeStage(recipient, definition.target_stat, definition.damage_value, { source: actorAfter });
        if (kind === "stage-invert") recipient.stages = previewStageInversion(recipient).fighter.stages;
        if (["status", "status-damage"].includes(kind)) applyStatus(recipient, definition, {}, []);
        if (kind === "recover-en") changeEnergy(recipient, definition.damage_value);
        if (kind === "en-drain") {
          const before = recipient.energy;
          changeEnergy(recipient, -definition.damage_value);
          changeEnergy(actorAfter, before - recipient.energy);
        }
      }
      const projection = previewInstantEffect(recipient, definition);
      if (!projection) continue;
      projections.push({ id: slot.id, target: slot.target, chance: slot.chance, ...projection });
      if (slot.chance >= 100) Object.assign(recipient, { stages: projection.fighter.stages, statuses: projection.fighter.statuses, energy: projection.energy });
    }
    actorAfter.hp = result.actorHp; targetAfter.hp = result.targetHp;
    actorAfter.fainted = result.actorHp <= 0; targetAfter.fainted = result.targetHp <= 0;
    if (result.actorAfter) {actorAfter.form = result.actorAfter.form; actorAfter.maxHp = result.actorAfter.maxHp;}
    if (result.targetAfter) {targetAfter.form = result.targetAfter.form; targetAfter.maxHp = result.targetAfter.maxHp;}
    if(result.stageFormsProcessed)for(const [copy,final]of [[actorAfter,result.actorAfter],[targetAfter,result.targetAfter]]){copy.stages={...final.stages};copy.currentElements=final.currentElements;}
    return { ...result, actorAfter, targetAfter, instantEffects: projections, ...(supportTeam?{supportEffects,supportTeamAfter:supportTeam}:{}),
      targetActionFailureChanceAfterDamage: actionFailureChance(targetAfter) };
  }
  function previewFormDamage(battle, side, move) {
    const result = evaluateMoveDamage(battle, side, move);
    const actor = activeFighter(battle, side);
    const defender = activeFighter(battle, opposingSide(side));
    const stageFormsProcessed=[actor,defender].some(f=>geneOrderPassives.matching(f,'hp-change',effect=>effect.condition?.kind==='stage').length>0);
    const hpCost = Math.min(actor.hp, result.hpCosts.reduce((sum, entry) => sum + entry.damage, 0));
    const actualDamage = Math.min(defender.hp, result.damage);
    const actualHeal = Math.min(defender.maxHp - defender.hp, result.heal ?? 0);
    const actorAfter=cloneFighter(actor), targetAfter=cloneFighter(defender), formEvents=[];
    for(const cost of result.hpCosts) applyHPDamage(actorAfter,cost.damage,{side,events:formEvents});
    applyHPDamage(targetAfter,result.damage,{side:opposingSide(side),events:formEvents,receivedElements:move.category==='attack'&&result.reason==='hit'?moveElements(move):undefined});
    targetAfter.hp+=actualHeal;
    const lifestealHeal=lifestealEffects(actorAfter,move,actualDamage,actorAfter.hp).reduce((n,e)=>n+e.recovered,0);
    actorAfter.hp+=lifestealHeal;
    if(stageFormsProcessed&&actualDamage>0){applyPassiveStages(targetAfter,opposingSide(side),'body-hit',formEvents,{move});applyPassiveStages(actorAfter,side,'hit-enemy-stage',formEvents,{move,target:targetAfter});}
    let contactResponseDamage=0;
    for(const entry of contactEffects(targetAfter,move,actualDamage,actorAfter.hp,actorAfter.maxHp)) contactResponseDamage+=applyHPDamage(actorAfter,entry.damage,{side,events:formEvents});
    const responseDamage=contactResponseDamage+applyHPDamage(actorAfter,result.response?.damage??0,{side,events:formEvents});
    let actorHp=actorAfter.hp,targetHp=targetAfter.hp;
    const hpEffects = [];
    const effectSlots = moveEffectsWithPassive(actor, move);
    const effectHP = stageFormsProcessed || effectSlots.some(slot => geneOrderTeamSupport.targets.has(slot.target) || geneOrderRecoveryEffects.groups.has(battle.effects.get(slot.id)?.effect_group)) ? [] : null;
    if (!["hp-cost-faint", "no-target"].includes(result.reason)) {
      const statusBlock = geneOrderPassives.statusMoveBlock(defender, actor, move);
      const hidden = defender.pending?.definition.battle_effect_group === "position" &&
        move.hit_type !== defender.pending.definition.weak_hit_type;
      const releasing = actor.pending?.moveId === move.skill_id;
      for (const [slotIndex, { id, chance, target, table }] of effectSlots.entries()) {
        if (effectHP) effectHP[slotIndex] = { actorHp, targetHp, actorForm: actorAfter.form, targetForm: targetAfter.form, actorMaxHp: actorAfter.maxHp, targetMaxHp: targetAfter.maxHp, ...(stageFormsProcessed?{actorStages:{...actorAfter.stages},targetStages:{...targetAfter.stages},actorElements:actorAfter.currentElements,targetElements:targetAfter.currentElements}:{}) };
        if (table !== "effects" || !(chance > 0) || !actorHp) continue;
        if (geneOrderTeamSupport.targets.has(target) && target === "self_reserves") continue;
        const self = target === "self" || target === "self_team";
        if (self && releasing) continue;
        if (!self && (!targetHp || result.reason === "charging" ||
          (move.category === "attack" && result.reason !== "hit") || (move.category === "status" && (hidden || statusBlock)))) continue;
        const definition = battle.effects.get(id);
        const kind = effectKind(definition);
        const recipient = self ? actorAfter : targetAfter;
        if(stageFormsProcessed&&chance>=100){
          const destination=self?side:opposingSide(side);
          if(kind==='stage')changeStage(recipient,definition.target_stat,definition.damage_value,{source:actorAfter,side:destination,events:formEvents});
          else if(kind==='stage-invert'){recipient.stages=previewStageInversion(recipient).fighter.stages;checkFormChange(recipient,destination,formEvents,{kind:'stage'});}
          else if(['clear-buff','stage-clear'].includes(kind)){const p=previewInstantEffect(recipient,definition);recipient.stages=p.fighter.stages;if(p.changes.length)checkFormChange(recipient,destination,formEvents,{kind:'stage'});}
          else if(['status','status-damage'].includes(kind))applyStatus(recipient,definition,{side:destination},formEvents);
          else if(kind==='status-transfer')transferStatuses(actorAfter,targetAfter,definition,{side,events:formEvents});
          actorHp=actorAfter.hp;targetHp=targetAfter.hp;
        }
        if (kind === "hp-recovery-modifier") {if(chance>=100)recipient.timedEffects=previewRecoveryModifier(recipient,definition,battle.turn).fighter.timedEffects;continue;}
        if (!["heal", "drain", "recoil", "self-damage"].includes(kind)) continue;
        const hp = self ? actorHp : targetHp;
        const amount = hpEffectAmount(kind, recipient, actualDamage + (result.decoyDamage ?? 0), definition.damage_value, definition.damage_type);
        const delta = ["recoil", "self-damage"].includes(kind) ? -Math.min(hp, amount) : hpRecoveryAmount(recipient, amount, { hp });
        if (!delta) continue;
        hpEffects.push({ id, kind, target: self ? "self" : "enemy", chance, delta });
        if (chance >= 100) {
          if(delta<0) applyHPDamage(recipient,-delta,{side:self?side:opposingSide(side),events:formEvents});
          else recipient.hp+=delta;
          actorHp=actorAfter.hp;targetHp=targetAfter.hp;
        }
      }
    }
    if(stageFormsProcessed&&!actor.pending&&!actorAfter.fainted){applyPassiveStages(actorAfter,side,'after-use',formEvents,{move});actorHp=actorAfter.hp;targetHp=targetAfter.hp;}
    const wakesTarget = wakesOnAttackDamage(defender, actualDamage);
    const targetAfterDamage = wakesTarget ? { ...targetAfter, statuses: targetAfter.statuses.filter(({ definition }) => definition.effect_id !== "sleep") } : targetAfter;
    const elementChange = attackElementChange(actor, move, result.reason, actorHp);
    let actorElementsAfter = actorHp > 0 ? elementChange?.after ?? currentElements(actor) : currentElements(actor.base);
    const failureChance = actionFailureChance(actor);
    const executionChance = 1 - failureChance / 100;
    const transformation = !["charging", "hp-cost-faint", "no-target"].includes(result.reason) && actorHp > 0 && transformSlot(actor, move, battle)
      ? previewTransform(battle, side, move, { actualDamage, reason: result.reason, actorHp, actor:actorAfter, targetForm:targetAfter.form }) : null;
    if (transformation?.success) actorElementsAfter = currentElements(transformation.fighter);
    return { ...result, actorAfter, targetAfter, stageFormsProcessed, formEvents:formEvents.filter(e=>e.type==="form-changed"), formHpGain:formEvents.filter(e=>e.type==="form-changed").reduce((n,e)=>n+Math.max(0,e.hpGain),0), transformation, elementChange, actorElementsAfter, lifestealHeal, contactResponseDamage, energyCost: effectiveMoveCost(actor, move, battle.turn), hpCost, actualDamage, actualHeal, responseDamage, hpEffects, effectHP, actorHp, targetHp,
      wakesTarget, targetActionFailureChanceAfterDamage: actionFailureChance(targetAfterDamage),
      actionFailureChance: failureChance, executionChance, expectedDamage: actualDamage * executionChance,
      expectedDecoyDamage: (result.decoyDamage ?? 0) * executionChance, expectedHpCost: hpCost * executionChance };
  }

  function previewDamageBase(battle, side, move) {
    const result = evaluateMoveDamage(battle, side, move);
    const actor = activeFighter(battle, side);
    const defender = activeFighter(battle, opposingSide(side));
    const hpCost = Math.min(actor.hp, result.hpCosts.reduce((sum, entry) => sum + entry.damage, 0));
    const actualDamage = Math.min(defender.hp, result.damage);
    const actualHeal = Math.min(defender.maxHp - defender.hp, result.heal ?? 0);
    let actorHp = actor.hp - hpCost;
    let targetHp = defender.hp - actualDamage + actualHeal;
    const lifestealHeal = lifestealEffects(actor, move, actualDamage, actorHp).reduce((n, e) => n + e.recovered, 0);
    actorHp += lifestealHeal;
    const contactResponseDamage = contactEffects(defender, move, actualDamage, actorHp, actor.maxHp).reduce((n, e) => n + e.damage, 0);
    actorHp -= contactResponseDamage;
    const responseDamage = contactResponseDamage + Math.min(actorHp, result.response?.damage ?? 0);
    actorHp -= responseDamage - contactResponseDamage;
    const hpEffects = [];
    const effectSlots = moveEffectsWithPassive(actor, move);
    const effectHP = effectSlots.some(slot => geneOrderTeamSupport.targets.has(slot.target) || geneOrderRecoveryEffects.groups.has(battle.effects.get(slot.id)?.effect_group)) ? [] : null;
    let actorHPState = actor, targetHPState = defender;
    if (!["hp-cost-faint", "no-target"].includes(result.reason)) {
      const statusBlock = geneOrderPassives.statusMoveBlock(defender, actor, move);
      const hidden = defender.pending?.definition.battle_effect_group === "position" &&
        move.hit_type !== defender.pending.definition.weak_hit_type;
      const releasing = actor.pending?.moveId === move.skill_id;
      for (const [slotIndex, { id, chance, target, table }] of effectSlots.entries()) {
        if (effectHP) effectHP[slotIndex] = { actorHp, targetHp };
        if (table !== "effects" || !(chance > 0) || !actorHp) continue;
        if (geneOrderTeamSupport.targets.has(target) && target === "self_reserves") continue;
        const self = target === "self" || target === "self_team";
        if (self && releasing) continue;
        if (!self && (!targetHp || result.reason === "charging" ||
          (move.category === "attack" && result.reason !== "hit") || (move.category === "status" && (hidden || statusBlock)))) continue;
        const definition = battle.effects.get(id);
        const kind = effectKind(definition);
        if (kind === "hp-recovery-modifier") {
          if(chance>=100){const projected=previewRecoveryModifier(self?actorHPState:targetHPState,definition,battle.turn).fighter;if(self)actorHPState=projected;else targetHPState=projected;}continue;
        }
        if (!["heal", "drain", "recoil", "self-damage"].includes(kind)) continue;
        const recipient = self ? actorHPState : targetHPState;
        const hp = self ? actorHp : targetHp;
        const amount = hpEffectAmount(kind, recipient, actualDamage + (result.decoyDamage ?? 0), definition.damage_value, definition.damage_type);
        const delta = ["recoil", "self-damage"].includes(kind) ? -Math.min(hp, amount) : hpRecoveryAmount(recipient, amount, { hp });
        if (!delta) continue;
        hpEffects.push({ id, kind, target: self ? "self" : "enemy", chance, delta });
        if (chance >= 100) {
          if (self) actorHp += delta;
          else targetHp += delta;
        }
      }
    }
    const wakesTarget = wakesOnAttackDamage(defender, actualDamage);
    const targetAfterDamage = wakesTarget ? { ...defender, statuses: defender.statuses.filter(({ definition }) => definition.effect_id !== "sleep") } : defender;
    const elementChange = attackElementChange(actor, move, result.reason, actorHp);
    let actorElementsAfter = actorHp > 0 ? elementChange?.after ?? currentElements(actor) : currentElements(actor.base);
    const failureChance = actionFailureChance(actor);
    const executionChance = 1 - failureChance / 100;
    const transformation = !["charging", "hp-cost-faint", "no-target"].includes(result.reason) && actorHp > 0 && transformSlot(actor, move, battle)
      ? previewTransform(battle, side, move, { actualDamage, reason: result.reason, actorHp }) : null;
    if (transformation?.success) actorElementsAfter = currentElements(transformation.fighter);
    return { ...result, transformation, elementChange, actorElementsAfter, lifestealHeal, contactResponseDamage, energyCost: effectiveMoveCost(actor, move, battle.turn), hpCost, actualDamage, actualHeal, responseDamage, hpEffects, effectHP, actorHp, targetHp,
      wakesTarget, targetActionFailureChanceAfterDamage: actionFailureChance(targetAfterDamage),
      actionFailureChance: failureChance, executionChance, expectedDamage: actualDamage * executionChance,
      expectedDecoyDamage: (result.decoyDamage ?? 0) * executionChance, expectedHpCost: hpCost * executionChance };
  }

  function previewRelease(battle, side, move, start) {
    if (start.reason !== "charging") return null;
    const index = battle.active[side];
    const actor = activeFighter(battle, side);
    const team = battle.teams[side].slice();
    const charging = { ...(start.actorAfter ?? actor), hp: start.actorHp, passiveState: geneOrderPassives.copyState(actor), stages: { ...actor.stages }, pending: {
      moveId: move.skill_id, power: start.power, definition: battle.battleEffects.get(chargeSlot(move, battle).id),
    } };
    geneOrderPassives.recordLowestHp({ ...charging, hp: actor.hp - start.hpCost });
    for (const { id, chance, target, table } of moveEffectsWithPassive(actor, move)) {
      const effect = battle.effects.get(id);
      if (table === "effects" && target === "self" && chance === 100 && effectKind(effect) === "stage") {
        changeStage(charging, effect.target_stat, effect.damage_value, { source: charging });
      }
    }
    for (const effect of geneOrderPassives.useStageEffects(charging, move)) {
      changeStage(charging, effect.stat, effect.value, { source: charging });
    }
    geneOrderPassives.recordMoveUse(charging, start.priorityInfo, side, []);
    recordMoveExecution(charging, move);
    team[index] = charging;
    return previewDamage({ ...battle, teams: { ...battle.teams, [side]: team } }, side, move);
  }

  // MHB sleep wakes only on direct attack damage to the body, before secondary effects.
  function wakesOnAttackDamage(fighter, damage) {
    return damage > 0 && activeStatuses(fighter).some(({ definition }) => definition.effect_id === "sleep");
  }

  function clearSleepOnAttackDamage(fighter, damage, side, events) {
    if (!wakesOnAttackDamage(fighter, damage)) return;
    fighter.statuses = fighter.statuses.filter(({ definition }) => definition.effect_id !== "sleep");
    if (fighter.hp > 0) events.push({ type: "awakened", side, actor: fighter.base.name, effect: "sleep" });
  }

  function applyStatus(recipient, definition, event, events, turns = definition.turn) {
    const immune = statusApplicationBlock(recipient, definition.effect_id);
    if (immune) {
      if (immune.passive) geneOrderPassives.activate(recipient, event.side, immune.passive, events, { blockedStatus: definition.effect_id });
      else if (immune.protection) events.push({ ...event, type: "status-prevented", name: immune.protection.definition.name, status: definition.name });
      else if (immune.species) events.push({ ...event, type: "species-status-immune", name: definition.name, status: definition.effect_id });
      else events.push({ ...event, type: "element-status-immune", name: definition.name, status: definition.effect_id, element: immune.element });
      return false;
    }
    const existing = recipient.statuses.find((status) => status.definition.effect_id === definition.effect_id);
    if (existing) existing.turns = Math.max(existing.turns, turns);
    else recipient.statuses.push({ definition, turns });
    events.push({ ...event, type: "status-applied", name: definition.name, turns: existing?.turns ?? turns });
    // The approved trigger includes refresh/reapplication, not only a newly added status.
    for (const effect of geneOrderPassives.matching(recipient, "on-status-applied", effect =>
      effect.condition.statusId === "all" || effect.condition.statusId === definition.effect_id)) {
      const delta = changeStage(recipient, effect.stat, effect.value, { source: recipient, side: event.side, events });
      if (delta) geneOrderPassives.activate(recipient, event.side, effect, events, { stat: effect.stat, delta });
    }
    return true;
  }

  function applyMoveEffects(battle, side, actor, defender, move, actualDamage, blocked, events, phase) {
    const slots = moveEffectsWithPassive(actor, move);
    const exchangeSnapshot = slots.some(slot => slot.table === "effects" && slot.chance > 0 && effectKind(battle.effects.get(slot.id)) === "stat-exchange")
      ? statExchangeSnapshot(actor, defender) : null;
    const statusBlock = geneOrderPassives.statusMoveBlock(defender, actor, move);
    let blockedStatus = false;
    let dodgeAction = false;
    for (const { id, chance, target: slotTarget, table } of slots) {
      const effect = battle[table].get(id);
      const kind = table === "battleEffects" ? battleEffectKind(effect) : effectKind(effect);
      if(table==='effects'&&geneOrderTeamSupport.targets.has(slotTarget)){
        if(actor.fainted||phase==='release')continue;
        const recipients=supportRecipients(battle,side,slotTarget);
        if(!recipients.length||!rollChance(chance,battle.random))continue;
        for(const {fighter,index,active}of recipients){
          const outcome=applySupportEffect(fighter,effect,battle.turn);
          events.push({type:'team-support',side,actor:fighter.base.name,effect:id,name:effect.name,index,reserve:!active,...outcome});
        }
        continue;
      }
      if (kind === "stat-exchange" && (defender.fainted || defender.hp <= 0)) continue;
      if (kind === "stat-exchange" && move.category === "attack" && blocked) continue;
      // Attack transforms resolve after all damage responses/recoil and original KO passives.
      if (kind === "transform" && move.category === "attack") continue;
      if (kind === "equipment-steal") {
        if (phase === "charge" || actor.fainted || defender.fainted || blocked || !rollChance(chance, battle.random) ||
            activeEquipmentItem(actor)) continue;
        const stolen = activeEquipmentItem(defender);
        if (stolen) {
          defender.equipmentState = { equipmentId: null, consumed: false, startApplied: true, spAnnounced: false };
          defender.equipmentDefinition = null;
          actor.equipmentState = { equipmentId: stolen.equipment_id, consumed: false, startApplied: true, spAnnounced: false };
          actor.equipmentDefinition = stolen;
          events.push({ type: "equipment", action: "stolen", side, actor: actor.base.name,
            target: defender.base.name, name: stolen.name });
        }
        continue;
      }
      const target = isFieldKind(kind) ? fieldDestination(effect) : slotTarget;
      if (actor.fainted ||
        (phase === "charge" && !["self", "both"].includes(target)) || (phase === "release" && ["self", "both"].includes(target))) continue;
      const recipient = target === "self" || target === "both" ? actor : defender;
      if (recipient === defender && (defender.fainted || blocked)) {
        if (kind === "transform") events.push({ type: "transform-failed", side, actor: actor.base.name, reason: "対象に効果を適用できない" });
        continue;
      }
      if (recipient === defender && defender.pending?.definition.battle_effect_group === "position" &&
        move.category === "status" && move.hit_type !== defender.pending.definition.weak_hit_type) {
        if (kind === "transform") events.push({ type: "transform-failed", side, actor: actor.base.name, reason: "相手を捉えられない" });
        continue;
      }
      if (["charge", "position", "type-override", "hit-power", "decoy", "tail-purge", "relay", "post-attack"].includes(kind) ||
        (kind === "revenge" && slots.some((slot) => battleEffectKind(battle.battleEffects.get(slot.id)) === "reflection"))) continue;
      if (recipient === defender && statusBlock && kind !== "clear-field" && !isFieldKind(kind)) {
        if (!blockedStatus && chance > 0) {
          geneOrderPassives.activate(defender, opposingSide(side), statusBlock, events);
          blockedStatus = true;
        }
        if (kind === "transform" && chance > 0) events.push({ type: "transform-failed", side, actor: actor.base.name, reason: "変化技が無効" });
        continue;
      }
      // Actual forced withdrawal resolves once after this move; immunity is checked above.
      if (kind === "force-switch") continue;
      if (!rollChance(chance, battle.random)) continue;
      const event = { side: recipient === actor ? side : (side === "player" ? "enemy" : "player"),
        actor: recipient.base.name, effect: id };
      if (table === "battleEffects") {
        if (kind === "dodge") {
          if (dodgeAction) continue;
          dodgeAction = true;
          applyPassiveStages(actor, side, "dodge-action", events);
          const chance = evasionRate(actor, battle.turn);
          const success = rollChance(chance, battle.random);
          actor.dodgeUses = (actor.dodgeUses ?? 0) + 1;
          if (success) {
            actor.dodgeActive = true;
            setTimedEffect(actor.defenses, effect, battle.turn);
          }
          events.push({ ...event, type: "dodge-attempt", chance, success });
        } else if (kind === "next-element-power") {
          const replaced = actor.nextElementPower.has(effect.element);
          actor.nextElementPower.set(effect.element, effect);
          events.push({ ...event, type: "next-power-ready", element: effect.element, multiplier: effect.modifier, replaced });
        } else if (isFieldKind(kind)) {
          installField(battle, side, effect, events);
        } else {
          const timed = setTimedEffect(actor.defenses, effect, battle.turn);
          if (kind === "guard" || kind === "absorb") {
            events.push({ ...event, type: "half-guard", cut: effect.damage_cut });
          }
          if (kind !== "guard") events.push({ ...event, type: "defense-ready", name: effect.name, expires: timed.expires });
        }
        continue;
      }
      const value = effect.damage_value;
      if (kind === "stat-exchange") {
        const projected = previewStatExchange(actor, defender, effect, target, exchangeSnapshot);
        if (recipient === actor) actor.statExchange = projected.actor.statExchange;
        else defender.statExchange = projected.defender.statExchange;
        events.push({ ...event, type: "stat-exchanged", source: recipient === actor ? defender.base.name : actor.base.name,
          stats: projected.stats, before: projected.before, after: projected.after, target, effect: id });
      } else if (kind === "transform") {
        const reason = transformFailure(battle, side, move);
        if (reason) events.push({ type: "transform-failed", side, actor: actor.base.name, reason });
        else {
          const projected = transformedFighter(actor, defender);
          actor.transform = projected.transform;
          actor.stages = projected.stages;
          actor.currentElements = projected.currentElements;
          events.push({ type: "transformed", side, actor: actor.base.name, target: defender.base.name });
        }
      } else if (kind === "hp-recovery-modifier") {
        const projection = previewRecoveryModifier(recipient, effect, battle.turn);
        recipient.timedEffects = projection.fighter.timedEffects;
        events.push({ ...event, type: "hp-recovery-modifier", name: effect.name, turns: effect.turn, multiplier: value, replaced: projection.removed.length > 0 });
      } else if (kind === "status-transfer") {
        transferStatuses(actor, defender, effect, { side, events });
      } else if (kind === "self-damage") {
        const damage = hpEffectAmount(kind, actor, 0, value);
        if (damage > 0) damageEvent(actor, damage, side, events, { ...event, type: "self-damage" });
      } else if (kind === "recoil") {
        const damage = hpEffectAmount(kind, recipient, actualDamage, value);
        if (damage > 0) damageEvent(recipient,damage,event.side,events,{...event,type:"recoil"});
      } else if (kind === "stage-invert") {
        const projection = previewStageInversion(recipient);
        recipient.stages = projection.fighter.stages;
        checkFormChange(recipient,event.side,events,{kind:"stage"});
        events.push({ ...event, type: "stage-inverted", changes: projection.changes });
      } else if (["clear-buff", "stage-clear", "status-cure", "set-en"].includes(kind)) {
        const projection = previewInstantEffect(recipient, effect);
        if (kind === "status-cure" && !projection.removed.length) continue;
        recipient.stages = projection.fighter.stages;
        recipient.statuses = projection.fighter.statuses;
        recipient.energy = projection.energy;
        if(projection.changes.length)checkFormChange(recipient,event.side,events,{kind:"stage"});
        if (kind === "status-cure") {
          if (projection.removed.length) events.push({ ...event, type: "status-cured", removed: projection.removed });
        } else if (kind === "set-en") {
          events.push({ ...event, type: "energy-set", before: projection.before, energy: projection.energy, delta: projection.energy - projection.before });
        } else for (const change of projection.changes) events.push({ ...event, type: "stage", ...change, direct: true });
      } else if (kind === "bind-damage") {
        recipient.bind = { source: actor, turns: effect.turn, definition: effect };
        events.push({ ...event, type: "bind", turns: effect.turn });
      } else if (kind === "status-damage" || kind === "status") {
        applyStatus(recipient, effect, event, events);
      } else if (geneOrderSkillSeals.spec(effect)) {
        const projection = previewSkillSeal(recipient, effect, battle.turn);
        if (projection) {
          recipient.timedEffects = projection.fighter.timedEffects;
          events.push({...event,type:'skill-seal-applied',name:effect.name,turns:effect.turn,replaced:projection.replaced});
        } else events.push({...event,type:'skill-seal-failed',name:effect.name});
      } else if (kind === "status-prevention" || kind === "stage-protection") {
        const projection = previewProtectionEffect(recipient, effect, battle.turn);
        recipient.timedEffects = projection.fighter.timedEffects;
        events.push({ ...event, type: "protection-applied", name: effect.name, kind, replaced: projection.replaced,
          turns: effect.turn, starts: projection.timed.starts, expires: projection.timed.expires });
      } else if (kind === "evasion-boost") {
        const timed = setTimedEffect(recipient.timedEffects, effect, battle.turn, effect.start_delay ?? 1);
        events.push({ ...event, type: "evasion-boost", starts: timed.starts,
          delay: timed.starts - battle.turn, duration: timed.expires - timed.starts, multiplier: value });
      } else if (kind === "clear-field") {
        const removed = clearFields(battle, event.side);
        events.push({ ...event, type: "field-cleared", removed });
      } else if (kind === "stage") {
        const delta = changeStage(recipient, effect.target_stat, value, { source: actor, side: event.side, events });
        events.push({ ...event, type: "stage", stat: effect.target_stat, delta, stage: recipient.stages[effect.target_stat] });
      } else if (kind === "element-resistance-down") {
        let replaced = false;
        for (const [key, entry] of recipient.timedEffects) if (effectKind(entry.definition) === kind && entry.definition.element === effect.element) {
          recipient.timedEffects.delete(key);
          replaced = true;
        }
        const timed = setTimedEffect(recipient.timedEffects, effect, battle.turn);
        events.push({ ...event, type: "resistance-down", name: effect.name, element: effect.element, turns: effect.turn, expires: timed.expires, replaced });
      } else if (kind === "en-charge-modifier" || kind === "en-cost-modifier") {
        const replaced = recipient.timedEffects.has(id);
        const timed = setTimedEffect(recipient.timedEffects, effect, battle.turn);
        events.push({ ...event, type: "en-modifier", name: effect.name, turns: effect.turn, replaced, kind,
          charge: effectiveEnergyCharge(recipient, battle.turn), expires: timed.expires });
      } else if (kind === "en-drain") {
        const before = recipient.energy;
        changeEnergy(recipient, -value);
        const lost = before - recipient.energy;
        const userBefore = actor.energy;
        changeEnergy(actor, lost);
        events.push({ ...event, type: "en-drain", user: actor.base.name, userSide: side, lost, recovered: actor.energy - userBefore });
      } else if (kind === "recover-en") {
        const before = recipient.energy;
        changeEnergy(recipient, value);
        events.push({ ...event, type: "effect-energy", recovered: recipient.energy - before });
      } else {
        if (kind === "drain" && actualDamage === 0) continue;
        const recovered = recoverHP(recipient, hpEffectAmount(kind, recipient, actualDamage, value, effect.damage_type));
        events.push({ ...event, type: "heal", recovered });
      }
    }
  }

  function applyPassiveStages(fighter, side, phase, events, { move, target = fighter } = {}) {
    const directHitPhase = phase === "body-hit" || phase === "hit-enemy-stage";
    if (!directHitPhase && (fighter.fainted || target.fainted)) return;
    const targetSide = target === fighter ? side : opposingSide(side);
    const effects = phase === "after-use" ? geneOrderPassives.useStageEffects(fighter, move) :
      geneOrderPassives.matching(fighter, phase, (effect) => !move || moveHasElement(move, effect.element));
    for (const effect of effects) {
      const delta = changeStage(target, effect.stat, effect.value, { source: fighter, side: targetSide, events });
      if (delta) geneOrderPassives.activate(fighter, side, effect, events, { stat: effect.stat, delta, target: target.base.name });
    }
  }

  function applyEntryPassive(battle, side, events, replacement = false, turn = battle.turn + (replacement ? 1 : 0)) {
    const fighter = activeFighter(battle, side), opponent = activeFighter(battle, opposingSide(side));
    if (fighter.fainted) return;
    checkFormChange(fighter,side,events);
    for (const effect of geneOrderPassives.matching(fighter, "entry")) {
      if (effect.handler === "on_entry_field_effect") {
        const definition = battle.battleEffects.get(effect.fieldId);
        if (!definition) throw new Error("登場時フィールドが未定義です: " + effect.fieldId);
        geneOrderPassives.activate(fighter, side, effect, events);
        // Replacements enter after this round's effects have already ticked.
        installField(battle, side, definition, events, turn);
      } else if (effect.handler === "on_entry_enemy_en_drain") {
        if (opponent.fainted) continue;
        const before = opponent.energy;
        changeEnergy(opponent, -effect.value);
        geneOrderPassives.activate(fighter, side, effect, events, { lostEnergy: before - opponent.energy, target: opponent.base.name });
      } else {
        const target = effect.handler === "on_entry_stat_stage" ? fighter : opponent;
        if (target.fainted) continue;
        const targetSide = target === fighter ? side : opposingSide(side);
        const delta = changeStage(target, effect.stat, effect.value, { source: fighter, side: targetSide, events });
        if (delta) geneOrderPassives.activate(fighter, side, effect, events, { stat: effect.stat, delta, target: target.base.name });
      }
    }
    if (replacement) for (const effect of geneOrderPassives.matching(fighter, "replacement-entry")) {
      restorePassiveEnergy(fighter, side, effect, events);
    }
  }

  function entryFields(battle, side, turn = battle.turn) {
    return [...fieldEffectsForSide(battle,side).values()].filter(entry =>
      geneOrderEntryFields.spec(entry.definition) && activeTimed(entry,turn))
      .sort((a,b)=>(a.placementOrder ?? 0)-(b.placementOrder ?? 0));
  }

  function applyEntryFields(battle, side, entries, events, turn = battle.turn) {
    const fighter=activeFighter(battle,side);
    for (const entry of entries) {
      if (fighter.fainted) break;
      const spec=geneOrderEntryFields.spec(entry.definition),event={side,actor:fighter.base.name,name:entry.definition.name,field:entry.id};
      if (hazardBlock(fighter,entry.definition)) { events.push({...event,type:'hazard-immune'}); continue; }
      if (spec.kind==='field-entry-damage') {
        const damage=spec.value>0?Math.max(1,Math.round(fighter.maxHp*spec.value/100)):0;
        damageEvent(fighter,damage,side,events,{...event,type:'entry-damage'});
      } else if (spec.kind==='field-entry-heal') {
        const recovered=recoverHP(fighter,hpEffectAmount('heal',fighter,0,spec.value,'percent_maxhp'),{turn});
        events.push({...event,type:'entry-heal',recovered});
      } else if (spec.kind==='field-entry-en') {
        const before=fighter.energy;changeEnergy(fighter,spec.value);
        events.push({...event,type:'entry-energy',delta:fighter.energy-before});
      } else if (spec.kind==='field-entry-stat') {
        const source=entry.sourceSide===side?fighter:activeFighter(battle,opposingSide(side));
        const delta=changeStage(fighter,spec.stat,spec.value,{source,side,events});
        events.push({...event,type:'entry-stage',stat:spec.stat,delta,stage:fighter.stages[spec.stat]});
      } else {
        const definition=battle.effects.get(spec.status);
        if (!definition || !['status','status-damage'].includes(effectKind(definition))) throw new Error('設置状態異常が未定義です: '+spec.status);
        const success=applyStatus(fighter,definition,{...event,effect:entry.id},events);
        events.push({...event,type:'entry-status',status:definition.name,success});
      }
    }
    if (fighter.fainted) recordFaint(battle,side,fighter,events);
  }

  // Snapshot fields before any entry passive in a simultaneous replacement batch installs new fields.
  function completeEntries(battle, entries, events) {
    for (const entry of entries) applyEntryPassive(battle,entry.side,events,entry.replacement,entry.turn);
    for (const entry of entries) applyEntryFields(battle,entry.side,entry.fields,events,entry.turn);
  }

  function previewEntryFields(battle, side, entries) {
    const teams=Object.fromEntries(SIDES.map(s=>[s,battle.teams[s].map(cloneFighter)]));
    const projected={...battle,teams,active:{...battle.active},...cloneBattleHistory(battle),onSwitch:null};
    applyEntryFields(projected,side,entries,[]);
    return projected;
  }

  function restorePassiveEnergy(fighter, side, effect, events) {
    const before = fighter.energy;
    changeEnergy(fighter, effect.value);
    if (fighter.energy !== before) geneOrderPassives.activate(fighter, side, effect, events,
      { recoveredEnergy: fighter.energy - before });
  }

  function lifestealEffects(fighter, move, damage, hp) {
    const result = [];
    if (hp <= 0 || damage <= 0) return result;
    for (const effect of geneOrderPassives.attackEffects(fighter, "after-damage", move)) {
      const recovered = hpRecoveryAmount(fighter, Math.floor(damage * effect.value), { hp });
      if (recovered) { result.push({ effect, recovered }); hp += recovered; }
    }
    return result;
  }

  function contactEffects(fighter, move, damage, attackerHp, attackerMaxHp) {
    const result = [];
    if (damage <= 0) return result;
    for (const effect of geneOrderPassives.attackEffects(fighter, "after-body-hit", move)) {
      const reflected = Math.max(0, Math.min(attackerHp, Math.floor(attackerMaxHp * effect.value)));
      if (reflected) { result.push({ effect, damage: reflected }); attackerHp -= reflected; }
    }
    return result;
  }

  function moveEffectsWithPassive(actor, move) {
    return moveEffects(move).map(slot => ({ ...slot, chance: geneOrderPassives.effectChance(actor, slot.chance) }));
  }

  function applyBodyHitPassives(battle, side, attacker, defender, move, events, actualDamage) {
    const targetSide = opposingSide(side);
    applyPassiveStages(defender, targetSide, "body-hit", events, { move });
    for (const effect of geneOrderPassives.matching(defender, "body-hit-energy")) {
      restorePassiveEnergy(defender, targetSide, effect, events);
    }
    applyPassiveStages(attacker, side, "hit-enemy-stage", events, { target: defender });
    for (const effect of geneOrderPassives.matching(defender, "body-hit-status",
      (entry) => entry.condition.attackType === move.attack_type)) {
      const definition = battle.effects.get(effect.statusId);
      if (!["status-damage", "status"].includes(effectKind(definition)) || !rollChance(effect.value * 100, battle.random)) continue;
      geneOrderPassives.activate(defender, targetSide, effect, events, { target: attacker.base.name });
      applyStatus(attacker, definition, { side, actor: attacker.base.name, effect: effect.statusId }, events);
    }
    for (const entry of contactEffects(defender, move, actualDamage, attacker.hp, attacker.maxHp)) {
      geneOrderPassives.activate(defender, targetSide, entry.effect, events);
      damageEvent(attacker,entry.damage,side,events,{type:"reflected",side:targetSide,actor:defender.base.name,target:attacker.base.name,source:"passive"});
    }
  }

  function createFighter(character, passives, forms, equipment) {
    if (!character?.name || ![character.hp, ...STATS.map((stat) => character[stat])]
      .every((value) => Number.isInteger(value) && value > 0)) throw new Error("戦闘個体の能力値が無効です。");
    if (!Number.isInteger(character.energy_charge) || character.energy_charge < 0) {
      throw new Error("戦闘個体のEN回復量が無効です。");
    }
    const equipmentId = String(character.equipment_id ?? "").trim();
    const equipmentDefinition = equipmentId ? equipment?.get(equipmentId) : null;
    if (equipmentId && (!equipmentDefinition || typeof geneOrderEquipment === "undefined" ||
        !geneOrderEquipment.canEquip(equipmentDefinition, character.species_id))) {
      throw new Error("戦闘個体の装備品が存在しないか、装備可能種族と一致しません。");
    }
    const fighter = { base: { ...character, skillIds: [...(character.skillIds ?? [])] },
      ...(equipmentId ? { equipmentDefinition, equipmentState: { equipmentId, consumed: false, startApplied: false, spAnnounced: false } } : {}),
      hp: character.hp, maxHp: character.hp, energy: START_ENERGY, fainted: false, dodgeActive: false, halfGuard: 0,
      statuses: [], timedEffects: new Map(), defenses: new Map(), nextElementPower: new Map(), bind: null, pending: null, lastExecutedSkillId:null, tookDirectDamage: false, decoy: null, moveUses: new Map() };
    fighter.formDefs = [...(forms?.values() ?? character.forms ?? [])].filter(row=>row.character_id===character.character_id).map(row=>row.overrides?row:geneOrderFormData.normalize(row));
    fighter.formUses = new Map();
    fighter.passive = passives.get(character.passive_id) ?? null;
    fighter.passiveEffects = fighter.passive?.effects ?? [];
    fighter.passiveState = { uses: new Map(), entryMoves: 0 };
    resetMoveExecutionHistory(fighter);
    fighter.enteredTurn = null;
    geneOrderPassives.recordLowestHp(fighter);
    resetStages(fighter);
    return fighter;
  }

  function createBattle({ player, enemy, skills, effectiveness, effects = new Map(), battleEffects = new Map(), powerRules = new Map(), equipment = new Map(),
    passives = new Map(), forms, elements = new Map(), species = new Map(), random = Math.random, manualSwitches = false, onSwitch = null, captureFrame = null }) {
    if (!player.length || !enemy.length) throw new Error("両チームに個体が必要です。");
    const elementStatusImmunities = geneOrderElementStatuses.compile(elements,
      new Set([...effects.values()].filter(definition => ["status", "status-damage"].includes(effectKind(definition))).map(definition => definition.effect_id)));
    const speciesStatusImmunities = geneOrderElementStatuses.compile(species,
      new Set([...effects.values()].filter(definition => ["status", "status-damage"].includes(effectKind(definition))).map(definition => definition.effect_id)), "species_id");
    const elementHazardImmunities = geneOrderHazards.compile(elements, battleEffects);
    const teams = { player: player.map((base) => createFighter(base, passives, forms, equipment)),
      enemy: enemy.map((base) => createFighter(base, passives, forms, equipment)) };
    for (const team of Object.values(teams)) for (const fighter of team) {
      fighter.elementStatusImmunities = elementStatusImmunities;
      fighter.speciesStatusImmunities = speciesStatusImmunities;
      fighter.elementHazardImmunities = elementHazardImmunities;
      for (const definition of fighter.formDefs) for (const column of geneOrderFormData.skillColumns) {
        const id = String(definition[column] ?? "").trim();
        if (id && !skills.has(id)) throw new Error(`フォルム ${definition.form_id} の ${column}: 技ID ${id} が存在しません。`);
      }
    }
    const startEvents = [];
    for (const side of SIDES) {
      for (const fighter of teams[side]) {
        const effect = geneOrderPassives.first(fighter, "battle-start");
        if (!effect) continue;
        changeEnergy(fighter, effect.value - fighter.energy);
        geneOrderPassives.activate(fighter, side, effect, startEvents, { energy: fighter.energy });
      }
    }
    for (const side of SIDES) for (const fighter of teams[side]) {
      const item = activeEquipmentItem(fighter);
      if (item?.effect !== "en_add" || fighter.equipmentState.startApplied) continue;
      const before = fighter.energy;
      changeEnergy(fighter, Number(item.value));
      fighter.equipmentState.startApplied = true;
      startEvents.push({ type: "equipment", action: "activated", side, actor: fighter.base.name,
        name: item.name, recoveredEnergy: fighter.energy - before });
    }
    const battle = {
      teams, startEvents, equipment,
      switchedThisTurn: { player: false, enemy: false }, revealedFaints: { player: new Set(), enemy: new Set() },
      active: { player: 0, enemy: 0 }, fields: { player: new Map(), enemy: new Map(), shared: new Map() }, skills, effectiveness, effects, battleEffects, powerRules, random, turn: 1, winner: null, manualSwitches, onSwitch, captureFrame, pendingSwitch: null,
    };
    for (const side of SIDES) { activeFighter(battle, side).enteredTurn = 1; applyEntryPassive(battle, side, startEvents); }
    return battle;
  }

  function activeFighter(battle, side) {
    return battle.teams[side][battle.active[side]];
  }

  function checkAction(battle, side, action) {
    const fighter = activeFighter(battle, side);
    if (battle.pendingSwitch) return "交代先の選択待ちです。";
    if (battle.winner || !fighter || fighter.fainted) return "行動できません。";
    if (action?.type === "skip") return legalActions(battle, side).length ? "選択可能な行動があるためスキップできません。" : "";
    if (fighter.pending && (action?.type !== "move" || action.moveId !== fighter.pending.moveId)) return "溜め技の予約行動が優先されます。";
    if (action?.type === "wait") return "";
    if (action?.type === "switch") {
      if (fighter.bind) return "締め付けで交代できません。";
      return switchTargets(battle, side).includes(action.index) ? "" : "交代先に指定できません。";
    }
    if (action?.type !== "move" || (action.moveId !== COMMON_MOVE_ID && !battleSkills(fighter).includes(action.moveId))) return "選択できない技です。";
    const move = battle.skills.get(action.moveId);
    const unsupported = unsupportedMoveReason(move, battle);
    if (unsupported) return unsupported;
    if (!Number.isInteger(move.cost) || move.cost < 0) return "技の消費ENが無効です。";
    if ((move.category === "attack" && (!Number.isFinite(move.power) || move.power <= 0)) || !Number.isInteger(move.priority)) {
      return "技の威力または優先度が無効です。";
    }
    const restriction = moveRestriction(battle, side, move);
    if (restriction) return restriction.reason;
    if (fighter.energy < effectiveMoveCost(fighter, move, battle.turn)) return "ENが不足しています。";
    const effect = specialSwitchEffect(move, battle);
    if (!effect) return "";
    const reason = battleEffectKind(effect.definition);
    if (reason === "decoy" || reason === "tail-purge") {
      const { hpAfterCost, afterCosts } = movePayment(fighter, move, fighter.pending);
      const error = decoyError(afterCosts, effect.definition, hpAfterCost > 0 ? hpAfterCost : fighter.hp);
      if (error) return error;
    }
    if (["tail-purge", "relay"].includes(reason) && !switchTargets(battle, side).length) return "生存している控えがいません。";
    if (reason !== "decoy" && action.switchIndex != null && !switchTargets(battle, side).includes(action.switchIndex)) {
      return "交代先に指定できません。";
    }
    return "";
  }

  // Player and AI share this list; voluntary waiting is deliberately not included.
  function legalActions(battle, side) {
    const fighter = activeFighter(battle, side);
    if (battle.winner || battle.pendingSwitch || !fighter || fighter.fainted) return [];
    const ids = fighter.pending ? [fighter.pending.moveId] : [...new Set([...battleSkills(fighter), COMMON_MOVE_ID])];
    return ids.map(moveId => ({ type: "move", moveId }))
      .concat(switchTargets(battle, side).map(index => ({ type: "switch", index })))
      .filter(action => !checkAction(battle, side, action));
  }

  function switchTargets(battle, side) {
    return battle.teams[side].flatMap((fighter, index) =>
      index !== battle.active[side] && !fighter.fainted && fighter.hp > 0 ? [index] : []);
  }

  function forceSwitchPreview(battle, side, move, result, { actor = activeFighter(battle,side), defender = activeFighter(battle,opposingSide(side)), decoy = defender.decoy } = {}) {
    const slots=moveEffectsWithPassive(actor,move).filter(slot=>slot.table==='effects'&&slot.target==='enemy'&&slot.chance>0&&effectKind(battle.effects.get(slot.id))==='force-switch');
    if(!slots.length)return null;
    const actorHp=result.actorHp??actor.hp,targetHp=result.targetHp??defender.hp;
    const hidden=defender.pending?.definition.battle_effect_group==='position'&&move.hit_type!==defender.pending.definition.weak_hit_type;
    const reason=actor.fainted||actorHp<=0?'使用者が戦闘不能':defender.fainted||targetHp<=0?'対象が戦闘不能':result.reason==='charging'?'溜め開始中':decoy?'デコイが防いだ':move.category==='attack'&&(result.reason!=='hit'||!(result.actualDamage>0))?'本体に命中していない':move.category==='status'&&(hidden||geneOrderPassives.statusMoveBlock(defender,actor,move))?'変化技が無効':'';
    return {possible:!reason,reason,chance:100*(1-slots.reduce((remaining,slot)=>remaining*(1-Math.min(100,slot.chance)/100),1))};
  }

  function forceSwitchChoice(battle, side, actor, defender, move, result, decoy) {
    const preview=forceSwitchPreview(battle,side,move,result,{actor,defender,decoy});
    if(!preview?.possible||activeFighter(battle,opposingSide(side))!==defender)return null;
    const candidates=switchTargets(battle,opposingSide(side));
    if(!candidates.length)return null;
    for(const slot of moveEffectsWithPassive(actor,move)){
      if(slot.table!=='effects'||slot.target!=='enemy'||effectKind(battle.effects.get(slot.id))!=='force-switch')continue;
      if(rollChance(slot.chance,battle.random))return {effect:slot.id,index:candidates.length===1?candidates[0]:candidates[Math.floor(battle.random()*candidates.length)]};
    }
    return null;
  }

  function postMoveSwitchApplies(move, actualDamage = 0, decoyDamage = 0) {
    return move.category === "status" || (move.category === "attack" && actualDamage + decoyDamage > 0);
  }

  function specialSwitchEffect(move, battle) {
    for (const slot of moveEffects(move)) {
      if (slot.table !== "battleEffects") continue;
      const definition = battle.battleEffects.get(slot.id);
      if (["decoy", "tail-purge", "relay", "post-attack"].includes(battleEffectKind(definition))) {
        return { definition, chance: slot.chance };
      }
    }
    return null;
  }

  function decoyValues(fighter, definition) {
    const fractionOfMaxHp = (ratio) => {
      const [numerator, denominator] = hpRatio(ratio);
      return Math.floor(fighter.maxHp * numerator / denominator);
    };
    return { cost: fractionOfMaxHp(definition.hp_cost_ratio), maxHp: fractionOfMaxHp(definition.decoy_hp_ratio) };
  }

  function decoyError(fighter, definition, hp = fighter.hp) {
    if (definition.max_uses != null && (fighter.moveUses.get(definition.battle_effect_id) ?? 0) >= definition.max_uses) {
      return "テールパージは使用済みです。";
    }
    if (fighter.decoy) return "デコイがすでに存在します。";
    const { cost, maxHp } = decoyValues(fighter, definition);
    if (maxHp < 1) return "デコイのHPが1未満になるため使用できません。";
    if (hp <= cost) return `デコイを出すためのHPが不足しています。消費は${cost}（最大HP基準）で、使用後にHPが1以上必要です。`;
    return "";
  }

  function createDecoy(fighter, definition, side, events) {
    const { cost, maxHp } = decoyValues(fighter, definition);
    const forms=[];
    applyHPDamage(fighter,cost,{side,events:forms});
    geneOrderPassives.recordLowestHp(fighter);
    fighter.decoy = { hp: maxHp, maxHp };
    if (definition.max_uses != null) {
      const id = definition.battle_effect_id;
      fighter.moveUses.set(id, (fighter.moveUses.get(id) ?? 0) + 1);
    }
    events.push({ type: "decoy-created", side, actor: fighter.base.name, cost, maxHp });
    events.push(...forms);
  }

  function switchFighter(battle, side, index, reason, events, deferredEntries, entryTurn = null) {
    if (!switchTargets(battle, side).includes(index)) throw new Error("交代先に指定できません。");
    const from = activeFighter(battle, side);
    const to = battle.teams[side][index];
    geneOrderPassives.recordLowestHp(from);
    const notify = (phase) => battle.onSwitch?.({ phase, battle, side, reason, from, to, events });
    notify("before-switch");
    notify("leave");
    const replacement = reason === "replacement" && from.fainted;
    const turn=entryTurn ?? battle.turn+(replacement?1:0);
    if (!from.fainted && from.hp > 0) {
      for (const effect of geneOrderPassives.matching(from, "normal-switch-heal", effect => reason === "normal" ||
        (effect.condition?.switchMode === "all" && ["relay", "tail-purge", "post-attack", "forced"].includes(reason)))) {
        // MHB switch_heal uses floor(max HP * percent / 100). GO stores a ratio.
        const recovered = hpRecoveryAmount(from, hpEffectAmount("heal", from, 0, effect.value * 100, "percent_maxhp"));
        if (!recovered) continue;
        from.hp += recovered;
        geneOrderPassives.activate(from, side, effect, events, { recovered });
        events.push({ type: "heal", side, actor: from.base.name, recovered, source: "passive" });
      }
    }
    const stages = reason === "relay" ? { ...from.stages } : null;
    const decoy = reason === "relay" || reason === "tail-purge" ? from.decoy : null;
    clearTransform(from, events, side);
    if(from.form&&!from.form.definition.persist) clearForm(from,side,events);
    from.statExchange = null;
    resetStages(from);
    from.currentElements = null;
    to.currentElements = null;
    from.timedEffects.clear();
    from.lastExecutedSkillId = null;
    from.defenses.clear();
    from.nextElementPower.clear();
    from.dodgeUses = 0;
    from.dodgeActive = false;
    from.halfGuard = 0;
    from.pending = null;
    from.bind = null;
    from.decoy = null;
    from.tookDirectDamage = false;
    releaseBinds(battle, events, from);
    if (stages) to.stages = stages;
    to.decoy = decoy;
    battle.active[side] = index;
    resetMoveExecutionHistory(from);
    resetMoveExecutionHistory(to);
    to.enteredTurn = turn;
    if (reason !== "replacement") (battle.switchedThisTurn ??= { player: false, enemy: false })[side] = true;
    battle.revealedFaints?.[side]?.delete(index);
    to.passiveState.entryMoves = 0;
    geneOrderPassives.recordLowestHp(to);
    if (!from.fainted) for (const effect of geneOrderPassives.matching(from, "switch-out")) {
      const delta = changeStage(to, effect.stat, effect.value, { source: to, side, events });
      if (delta) geneOrderPassives.activate(from, side, effect, events, { stat: effect.stat, delta, target: to.base.name });
    }
    notify("enter");
    const entry={side,replacement,turn,fields:entryFields(battle,side,turn)};
    if (deferredEntries) deferredEntries.push(entry);
    else applyEntryPassive(battle,side,events,replacement,turn);
    events.push({ type: reason === "replacement" ? "replacement" : "switch", side, reason,
      actor: from.base.name, target: to.base.name, inheritedStages: stages, decoyHp: decoy?.hp ?? 0 });
    if (!deferredEntries) applyEntryFields(battle,side,entry.fields,events,turn);
    notify("after-switch");
  }

  function previewSwitch(battle, side, index, reason, decoy = null) {
    const clone = cloneFighter;
    const other = opposingSide(side);
    const team = battle.teams[side].slice();
    team[battle.active[side]] = clone(activeFighter(battle, side));
    team[index] = clone(team[index]);
    const opponents = battle.teams[other].slice();
    opponents[battle.active[other]] = clone(activeFighter(battle, other));
    const projected = { ...battle, ...cloneBattleHistory(battle), onSwitch: null, pendingSwitch: null, active: { ...battle.active },
      teams: { [side]: team, [other]: opponents },
      fields: Object.fromEntries(Object.entries(battle.fields).map(([key, fields]) => [key, new Map(fields)])) };
    if (decoy) activeFighter(projected, side).decoy = decoy;
    const mapSource = (original, copy) => {
      if (!original.bind) return;
      const source = original.bind.source;
      const outgoing = activeFighter(battle, side);
      const target = activeFighter(battle, other);
      copy.bind = { ...original.bind, source: source === outgoing ? activeFighter(projected, side) :
        source === target ? activeFighter(projected, other) : source };
    };
    mapSource(activeFighter(battle, side), activeFighter(projected, side));
    mapSource(activeFighter(battle, other), activeFighter(projected, other));
    switchFighter(projected, side, index, reason, []);
    return projected;
  }

  function* selectSwitch(battle, side, reason, index) {
    const candidates = switchTargets(battle, side);
    if (!candidates.length) return null;
    if (candidates.includes(index)) return index;
    return battle.manualSwitches ? yield { side, reason, candidates } : candidates[0];
  }

  function* settleEntryFaints(battle, events, endOfTurn = false) {
    while (!battle.winner) {
      determineWinner(battle,events);
      if (battle.winner) return;
      const replacements=[];
      for (const side of SIDES) if (activeFighter(battle,side).fainted) {
        const index=yield* selectSwitch(battle,side,'replacement');
        if(index!==null)replacements.push({side,index});
      }
      if (!replacements.length) return;
      const entries=[];
      for (const {side,index} of replacements) switchFighter(battle,side,index,'replacement',events,entries,battle.turn+(endOfTurn?1:0));
      completeEntries(battle,entries,events);
      // Every further batch must consume at least one previously living reserve.
    }
  }

  function orderActions(battle, selected) {
    const actions = SIDES.map((side) => {
      const action = selected[side];
      const actor = activeFighter(battle, side);
      const move = action.type === "move" ? battle.skills.get(action.moveId) : null;
      const priorityInfo = move ? priorityDetails(battle, side, move) : null;
      const priority = action.type === "switch" ? SWITCH_PRIORITY : priorityInfo?.value ?? -Infinity;
      const speed = speedDetails(battle, side);
      return { side, action, actor, move, priority, priorityInfo, speed: speed.value, speedPassives: speed.passives };
    });
    const [first, second] = actions;
    const difference = compareActionOrder(battle, first, second);
    if (difference < 0 || (difference === 0 && battle.random() >= 0.5)) actions.reverse();
    return actions;
  }

  function applyHPDamage(fighter, damage, {side, events=[], receivedElements}={}) {
    const actualDamage = Math.min(fighter.hp, damage);
    fighter.hp -= actualDamage;
    geneOrderPassives.recordLowestHp(fighter);
    fighter.fainted = fighter.hp === 0;
    if (fighter.fainted) resetMoveExecutionHistory(fighter);
    if(actualDamage>0) checkFormChange(fighter,side,events,receivedElements?{kind:'direct',elements:receivedElements}:{kind:'hp'});
    return actualDamage;
  }

  function releaseBinds(battle, events, source) {
    for (const side of SIDES) {
      const target = activeFighter(battle, side);
      if (target.bind?.source !== source) continue;
      target.bind = null;
      events.push({ type: "bind-ended", side, actor: target.base.name });
    }
  }

  function recordFaint(battle, side, fighter, events) {
    resetMoveExecutionHistory(fighter);
    fighter.lastExecutedSkillId = null;
    for (const [id,entry] of fighter.timedEffects) if (geneOrderSkillSeals.spec(entry.definition)) fighter.timedEffects.delete(id);
    battle.revealedFaints?.[side]?.add(battle.teams[side].indexOf(fighter));
    clearTransform(fighter, events, side);
    fighter.dodgeUses = 0;
    fighter.statExchange = null;
    fighter.currentElements = null;
    fighter.bind = null;
    fighter.pending = null;
    fighter.decoy = null;
    fighter.defenses.clear();
    fighter.nextElementPower.clear();
    events.push({ type: "faint", side, actor: fighter.base.name });
    releaseBinds(battle, events, fighter);
  }

  function determineWinner(battle, events) {
    const alive = SIDES.filter((side) => battle.teams[side].some((fighter) => !fighter.fainted));
    if (alive.length === 2) return;
    battle.winner = alive[0] ?? "draw";
    for(const side of SIDES) for(const fighter of battle.teams[side]) clearForm(fighter,side,events);
    events.push(alive.length ? { type: "win", side: battle.winner } : { type: "draw" });
  }

  function residualDamage(fighter, definition) {
    const kind = effectKind(definition);
    if (battleEffectKind(definition) === "field-periodic-damage" && hazardBlock(fighter,definition)) return 0;
    if (!["status-damage", "bind-damage"].includes(kind) && battleEffectKind(definition) !== "field-periodic-damage") return 0;
    if (kind === "status-damage" && geneOrderPassives.statusBlock(fighter, definition.effect_id, "before-status-damage")) return 0;
    return Math.max(1, Math.round(fighter.maxHp * definition.damage_value / 100));
  }

  function naturalRecovery(fighter, hp = fighter.hp) {
    const item = activeEquipmentItem(fighter);
    const baseRecovery = battleBase(fighter).regen_value;
    // Keep the standalone battle-core usable by legacy/test hosts that load it
    // without equipment-data.js. With no equipment, preserve the original value.
    const value = typeof geneOrderEquipment === "undefined"
      ? baseRecovery
      : geneOrderEquipment.hpNaturalRecoveryValue(baseRecovery, 0, item);
    if (fighter.fainted || hp <= 0 || !Number.isFinite(value) || value <= 0) return 0;
    return hpRecoveryAmount(fighter, value, { hp });
  }

  // Current statuses only. Other actions, newly applied effects and switches are not assumed.
  function previewTurnEndRecovery(fighter, hp = fighter.hp, { fields = [], turn = 1 } = {}) {
    if(canChangeForm(fighter)) {
      const projected=cloneFighter(fighter);
      if(hp<fighter.hp) applyHPDamage(projected,fighter.hp-hp);else projected.hp=hp;
      let damage=0;
      for(const entry of [...projected.statuses,projected.bind].filter(Boolean)) if(projected.hp>0) damage+=applyHPDamage(projected,residualDamage(projected,entry.definition));
      for(const entry of [...fields].filter(entry=>activeTimed(entry,turn))) if(projected.hp>0) damage+=applyHPDamage(projected,residualDamage(projected,entry.definition));
      const recovered=naturalRecovery(projected);projected.hp+=recovered;
      return {hp:projected.hp,recovered,residualDamage:damage,fighter:projected};
    }
    const fieldDamage = [...fields].filter(entry => activeTimed(entry, turn)).reduce((sum, entry) => sum + residualDamage(fighter, entry.definition), 0);
    const damage = fieldDamage + [...fighter.statuses, fighter.bind].filter(Boolean)
      .reduce((sum, effect) => sum + residualDamage(fighter, effect.definition), 0);
    const afterResidual = fighter.fainted ? 0 : Math.max(0, hp - damage);
    const recovered = naturalRecovery(fighter, afterResidual);
    return { hp: afterResidual + recovered, recovered, residualDamage: Math.min(hp, damage) };
  }

  function finishResiduals(battle, events) {
    const defeated = [];
    // Defer faint cleanup until both active fighters have resolved residual damage.
    for (const side of SIDES) {
      const fighter = activeFighter(battle, side);
      if (fighter.fainted) continue;
      for (const effect of [...fighter.statuses, fighter.bind].filter(Boolean)) {
        if (fighter.fainted) break;
        const { definition } = effect;
        const immune = effectKind(definition) === "status-damage" && geneOrderPassives.statusBlock(fighter, definition.effect_id, "before-status-damage");
        if (immune) geneOrderPassives.activate(fighter, side, immune, events, { blockedStatusDamage: definition.effect_id });
        const amount = residualDamage(fighter, definition);
        if (amount > 0) {
          damageEvent(fighter,amount,side,events,{type:"residual",side,actor:fighter.base.name,name:definition.name});
        }
        effect.turns--;
        if (!effect.turns) {
          if (effect === fighter.bind) fighter.bind = null;
          events.push({ type: "effect-expired", side, actor: fighter.base.name, name: definition.name });
        }
      }
      fighter.statuses = fighter.statuses.filter(({ turns }) => turns > 0);
      for (const entry of fieldEffectsForSide(battle, side).values()) {
        if (fighter.fainted) break;
        if (!activeTimed(entry, battle.turn) || battleEffectKind(entry.definition) !== "field-periodic-damage") continue;
        if (hazardBlock(fighter,entry.definition)) { events.push({type:'hazard-immune',side,actor:fighter.base.name,name:entry.definition.name,field:entry.id}); continue; }
        damageEvent(fighter,residualDamage(fighter,entry.definition),side,events,{type:"residual",side,actor:fighter.base.name,name:entry.definition.name,field:entry.id});
      }
      if (fighter.fainted) defeated.push({ side, fighter });
    }
    for (const { side, fighter } of defeated) recordFaint(battle, side, fighter, events);
    determineWinner(battle, events);
    for (const [side, fields] of Object.entries(battle.fields)) {
      tickTimedEffects(fields, battle.turn, effect => events.push({ type: "field-expired", side, name: effect.definition.name }));
    }
    for (const side of SIDES) {
      for (const fighter of battle.teams[side]) {
        tickTimedEffects(fighter.timedEffects, battle.turn, (effect) => {
          events.push({ type: "effect-expired", side, actor: fighter.base.name, name: effect.definition.name });
        }, effect => !["en-charge-modifier", "en-cost-modifier", "hp-recovery-modifier"].includes(effectKind(effect.definition)));
      }
    }
  }

  function recordEquipmentThresholds(battle, events) {
    for (const side of SIDES) {
      const fighter = activeFighter(battle, side);
      const item = activeEquipmentItem(fighter);
      const active = item?.effect === "sp_multiplier" && equipmentConditionMatches(item, fighter);
      if (!fighter.equipmentState) continue;
      if (active && !fighter.equipmentState.spAnnounced) {
        events.push({ type: "equipment", action: "activated", side, actor: fighter.base.name,
          name: item.name, stat: "speed", multiplier: Number(item.value) });
      }
      fighter.equipmentState.spAnnounced = Boolean(active);
    }
  }

  function resolveTurn(battle, selected) {
    for (const side of SIDES) {
      const error = checkAction(battle, side, selected[side]);
      if (error) throw new Error(`${side}: ${error}`);
    }
    const state = { turn: battle.turn, events: [] };
    if (battle.captureFrame) {
      state.frames = [];
      state.events.push = (...entries) => {
        for (const entry of entries) state.frames.push(battle.captureFrame(battle, entry));
        return Array.prototype.push.apply(state.events, entries);
      };
    }
    recordEquipmentThresholds(battle, state.events);
    for (const side of SIDES) geneOrderPassives.recordLowestHp(activeFighter(battle, side));
    const actions = orderActions(battle, selected);
    if (actions[0].priority === actions[1].priority && !["wait", "skip"].includes(actions[0].action.type) && !["wait", "skip"].includes(actions[1].action.type)) {
      for (const { actor, side, speedPassives } of actions) {
        for (const effect of speedPassives) {
          geneOrderPassives.activate(actor, side, effect, state.events, { stat: "speed", multiplier: effect.value });
        }
      }
    }
    return advanceTurn(battle, state, runTurn(battle, actions, state.events));
  }

  function advanceTurn(battle, state, iterator, choice) {
    const next = iterator.next(choice);
    battle.pendingSwitch = next.done ? null : next.value;
    battle.turnContinuation = next.done ? null : { state, iterator };
    const result = { turn: state.turn, events: state.events.splice(0), winner: battle.winner, pendingSwitch: battle.pendingSwitch };
    if (state.frames) result.frames = state.frames.splice(0);
    return result;
  }

  function continueSwitch(battle, side, index) {
    const pending = battle.pendingSwitch;
    if (!pending || pending.side !== side || !pending.candidates.includes(index) ||
      !switchTargets(battle, side).includes(index)) throw new Error("交代先に指定できません。");
    const { state, iterator } = battle.turnContinuation;
    return advanceTurn(battle, state, iterator, index);
  }

  function* runTurn(battle, actions, events) {
    const displaced = new Set();
    for (const { side, action, actor, move, priority, priorityInfo } of actions) {
      if (battle.winner) break;
      let executionRecorded = false;
      try {
      if (actor.fainted || displaced.has(actor)) {
        events.push({ type: "skipped", side, actor: actor.base.name });
        continue;
      }
      const other = opposingSide(side);
      if (action.type === "switch") {
        switchFighter(battle, side, action.index, "normal", events);
        if (activeFighter(battle,side).fainted) yield* settleEntryFaints(battle,events);
        continue;
      }
      if (action.type === "skip") {
        events.push({ type: "forced-skip", side, actor: actor.base.name });
        continue;
      }
      if (action.type === "wait") {
        events.push({ type: "wait", side, actor: actor.base.name });
        continue;
      }
      if (move.skill_id !== COMMON_MOVE_ID && !battleSkills(actor).includes(move.skill_id)) {
        events.push({ type: "move-unavailable", side, actor: actor.base.name, move: move.name });
        continue;
      }
      const blocker = activeFighter(battle, other);
      const restriction = moveRestriction(battle, side, move);
      if (restriction) {
        if (restriction.passive) geneOrderPassives.activate(blocker, other, restriction.passive, events);
        events.push({ type: restriction.passive ? 'heal-blocked' : 'skill-sealed', side, actor: actor.base.name, move: move.name,
          name:restriction.effect?.definition.name });
        continue;
      }
      const cost = effectiveMoveCost(actor, move, battle.turn);
      if (actor.energy < cost) {
        events.push({ type: "insufficient-energy", side, actor: actor.base.name, move: move.name, cost, energy: actor.energy });
        continue;
      }
      const failureChance = actionFailureChance(actor);
      if (rollChance(failureChance, battle.random)) {
        events.push({ type: "action-failed", side, actor: actor.base.name, move: move.name, moveId: move.skill_id,
          chance: failureChance, statuses: activeStatuses(actor).filter(({ definition }) =>
            statusNumber(definition.action_failure_chance, 0) > 0).map(({ definition }) => definition.name) });
        continue;
      }
      const defender = activeFighter(battle, other);
      const defenderWasFainted = defender.fainted;
      const defenderHadDecoy = Boolean(defender.decoy);
      const special = specialSwitchEffect(move, battle);
      const kind = special && battleEffectKind(special.definition);
      let switchIndex = null;
      let specialTriggered = false;
      const pending = actor.pending;
      const { hpAfterCost, afterCosts } = movePayment(actor, move, pending, priority);
      if (hpAfterCost > 0 && ["tail-purge", "relay", "decoy"].includes(kind)) {
        if ((kind !== "decoy" && !switchTargets(battle, side).length) ||
          (kind !== "relay" && decoyError(afterCosts, special.definition, hpAfterCost))) {
          events.push({ type: "move-failed", side, actor: actor.base.name, move: move.name });
          continue;
        }
        specialTriggered = rollChance(geneOrderPassives.effectChance(actor, special.chance), battle.random);
        if (specialTriggered && kind !== "decoy") {
          switchIndex = yield* selectSwitch(battle, side, kind, action.switchIndex);
        }
      }
      const result = evaluateMoveDamage(battle, side, move, priorityInfo);
      changeEnergy(actor, -cost);
      for (const { effect, damage } of result.hpCosts) {
        if (damage > 0) {const forms=[];const paid=applyHPDamage(actor,damage,{side,events:forms});geneOrderPassives.activate(actor,side,effect,events,{damage:paid});events.push(...forms);}
        if (actor.fainted) break;
      }
      if (actor.fainted) {
        events.push({ type: "move-failed", side, actor: actor.base.name, move: move.name });
        recordFaint(battle, side, actor, events);
        determineWinner(battle, events);
        if (battle.winner) break;
        continue;
      }
      for (const effect of result.powerPassives ?? []) {
        geneOrderPassives.activate(actor, side, effect, events, { power: result.power });
      }
      if (result.reason === "no-target") {
        events.push({ type: "move-failed", side, actor: actor.base.name, move: move.name });
        actor.pending = null;
        continue;
      }
      if (move.skill_id !== COMMON_MOVE_ID) actor.dodgeUses = 0;
      geneOrderPassives.recordMoveUse(actor, priorityInfo, side, events);
      for (const nextPower of result.nextPowers ?? []) {
        const { element, modifier } = nextPower;
        actor.nextElementPower.delete(element);
        events.push({ type: "next-power-used", side, actor: actor.base.name, move: move.name,
          effect: nextPower.battle_effect_id, element, multiplier: modifier, power: result.power });
      }
      if (result.reason === "charging") {
        if (!battleSkills(actor).includes(move.skill_id)) {
          actor.pending = null;
          events.push({ type: "move-failed", side, actor: actor.base.name, move: move.name });
          continue;
        }
        recordMoveExecution(actor, move);
        executionRecorded = true;
        actor.pending = { moveId: move.skill_id, power: result.power, definition: battle.battleEffects.get(chargeSlot(move, battle).id) };
        events.push({ type: "charge", side, actor: actor.base.name, characterId: actor.base.character_id, formId: actor.transform?.targetId, move: move.name, moveId: move.skill_id, priority, cost, power: result.power });
        applyMoveEffects(battle, side, actor, defender, move, 0, false, events, "charge");
        if (!actor.fainted) applyPassiveStages(actor, side, "after-use", events, { move });
        continue;
      }
      recordMoveExecution(actor, move, { continuation: Boolean(pending) });
      executionRecorded = true;
      actor.pending = null;
      if (["hit", "decoy", "absorbed", "reflected"].includes(result.reason)) {
        for (const {source,effect} of result.stageIgnorePassives ?? []) {
          geneOrderPassives.activate(source === "self" ? actor : defender, source === "self" ? side : other, effect, events);
        }
        const attackSource = result.attackStatSource === "enemy" ? defender : actor;
        const attackSourceSide = result.attackStatSource === "enemy" ? other : side;
        for (const effect of result.attackPassives) {
          geneOrderPassives.activate(attackSource, attackSourceSide, effect, events, { stat: effect.stat, multiplier: effect.value });
        }
        for (const effect of result.defensePassives) {
          if (attackSource === defender && result.attackPassives.includes(effect)) continue;
          geneOrderPassives.activate(defender, other, effect, events, { stat: effect.stat, multiplier: effect.value });
        }
        for (const effect of result.damagePassives) {
          geneOrderPassives.activate(defender, other, effect, events, { multiplier: effect.value });
        }
      }
      if (result.immunity) geneOrderPassives.activate(defender, other, result.immunity, events);
      if (result.absorption) geneOrderPassives.activate(defender, other, result.absorption, events);
      if (result.survival) geneOrderPassives.activate(defender, other, result.survival, events);
      const attackTransformSlot = move.category === "attack" ? transformSlot(actor, move, battle) : null;
      const transformTarget = attackTransformSlot ? { ...defender, stages: { ...defender.stages }, currentElements: currentElements(defender) } : null;
      const damageForms=[];
      const actualDamage = applyHPDamage(defender, result.damage,{side:other,events:damageForms,receivedElements:move.category==='attack'&&result.reason==='hit'?moveElements(move):undefined});
      if (actualDamage > 0) {
        const spent = result.equipmentDamageEffects?.find(effect => effect.consumable &&
          defender.equipmentState?.equipmentId === effect.equipmentId && !defender.equipmentState.consumed);
        if (spent) {
          defender.equipmentState.consumed = true;
          defender.equipmentState.equipmentId = null;
          defender.equipmentDefinition = null;
          events.push({ type: "equipment", action: "consumed", side: other, actor: defender.base.name, name: spent.name });
        }
      }
      const decoyDamage = result.decoyDamage ?? 0;
      if (decoyDamage) {
        defender.decoy.hp -= decoyDamage;
        events.push({ type: "decoy-hit", side: other, actor: defender.base.name, damage: decoyDamage, hp: defender.decoy.hp });
        if (!defender.decoy.hp) {
          defender.decoy = null;
          events.push({ type: "decoy-broken", side: other, actor: defender.base.name });
        }
      }
      if (actualDamage > 0) defender.tookDirectDamage = true;
      events.push({ type: "move", side, actor: actor.base.name, target: defender.base.name, move: move.name, characterId: actor.base.character_id, formId: actor.transform?.targetId, moveId: move.skill_id,
        category: move.category, priority, elements: move.category === "attack" ? moveElements(move) : [], effectiveness: result.effectiveness, cost, power: result.power, damage: result.damage, actualDamage, decoyDamage, reason: result.reason });
      events.push(...damageForms);
      if (result.reason === "evaded") {
        events.push({ type: "evaded", side: other, actor: defender.base.name, move: move.name });
        applyPassiveStages(defender, other, "evaded", events);
        for (const effect of geneOrderPassives.matching(defender, "evaded-energy")) {
          restorePassiveEnergy(defender, other, effect, events);
        }
      }
      for (const entry of lifestealEffects(actor, move, actualDamage, actor.hp)) {
        actor.hp += entry.recovered;
        geneOrderPassives.activate(actor, side, entry.effect, events);
        events.push({ type: "heal", source: "passive", side, actor: actor.base.name, recovered: entry.recovered });
      }
      if (actualDamage > 0) {
        applyBodyHitPassives(battle, side, actor, defender, move, events, actualDamage);
        clearSleepOnAttackDamage(defender, actualDamage, other, events);
      }
      if (result.reason === "absorbed") {
        const recovered = Math.min(result.heal, defender.maxHp - defender.hp);
        defender.hp += recovered;
        events.push({ type: "absorbed", side: other, actor: defender.base.name, recovered });
      }
      if (result.response) {
        defender.defenses.delete(result.response.id);
        damageEvent(actor,result.response.damage,side,events,{type:result.response.id==="reflection"?"reflected":"revenge",side:other,actor:defender.base.name,target:actor.base.name});
      }
      applyMoveEffects(battle, side, actor, defender, move, actualDamage + decoyDamage,
        move.category === "attack" && result.reason !== "hit", events, pending ? "release" : null);
      if (!pending && !actor.fainted) applyPassiveStages(actor, side, "after-use", events, { move });
      applyAttackElementChange(actor, move, result.reason, side, events);
      const defenderJustFainted = defender.fainted && !defenderWasFainted;
      if (defenderJustFainted && move.category === "attack" && actualDamage > 0 && result.reason === "hit") {
        for (const effect of geneOrderPassives.matching(actor, "on-ko")) {
          if (effect.handler === "on_ko_stat_stage") {
            const delta = changeStage(actor, effect.stat, effect.value, { source: actor, side, events });
            if (delta) geneOrderPassives.activate(actor, side, effect, events, { stat: effect.stat, delta });
          } else {
            const before = actor.energy;
            changeEnergy(actor, effect.value);
            geneOrderPassives.activate(actor, side, effect, events, { recoveredEnergy: actor.energy - before });
          }
        }
      }
      if (attackTransformSlot) applyAttackTransform(battle, side, move, attackTransformSlot,
        { actualDamage, reason: result.reason, target: transformTarget, targetForm: defender.form }, events);
      if (defenderJustFainted) recordFaint(battle, other, defender, events);
      if (actor.fainted) recordFaint(battle, side, actor, events);
      if (defenderJustFainted || actor.fainted) determineWinner(battle, events);
      if (battle.winner || actor.fainted) continue;
      const forced=forceSwitchChoice(battle,side,actor,defender,move,{...result,actualDamage},defenderHadDecoy);
      if(forced){
        displaced.add(defender);
        switchFighter(battle,other,forced.index,'forced',events);
        if(activeFighter(battle,other).fainted)yield* settleEntryFaints(battle,events);
        if(battle.winner||actor.fainted)continue;
      }
      if (specialTriggered && (kind === "decoy" || kind === "tail-purge")) createDecoy(actor, special.definition, side, events);
      if (switchIndex !== null) {
        switchFighter(battle, side, switchIndex, kind, events);
        if (activeFighter(battle,side).fainted) yield* settleEntryFaints(battle,events);
      }
      if (kind === "post-attack" && postMoveSwitchApplies(move, actualDamage, decoyDamage) && switchTargets(battle, side).length &&
        rollChance(geneOrderPassives.effectChance(actor, special.chance), battle.random)) {
        const index = yield* selectSwitch(battle, side, kind, action.switchIndex);
        switchFighter(battle, side, index, kind, events);
        if (activeFighter(battle,side).fainted) yield* settleEntryFaints(battle,events);
      }
      } finally {
        // Only accepted actions reach this iterator. Failed execution breaks the chain;
        // rejected inputs and prediction calls must never consume execution history.
        if (!executionRecorded) resetMoveExecutionHistory(actor);
      }
    }

    if (!battle.winner) finishResiduals(battle, events);

    for (const side of SIDES) {
      for (const fighter of battle.teams[side]) {
        fighter.tookDirectDamage = false;
        tickTimedEffects(fighter.defenses, battle.turn, (effect) => {
          if (effect.id === DODGE_ID) return;
          events.push({ type: "effect-expired", side, actor: fighter.base.name, name: effect.definition.name });
        });
        if ((fighter.dodgeActive && !fighter.defenses.has(DODGE_ID)) || fighter.halfGuard) {
          events.push({ type: "defense-expired", side, actor: fighter.base.name,
            dodge: fighter.dodgeActive && !fighter.defenses.has(DODGE_ID), guard: fighter.halfGuard });
          fighter.dodgeActive = fighter.defenses.has(DODGE_ID);
          fighter.halfGuard = 0;
        }
      }
    }

    if (!battle.winner) {
      for (const side of SIDES) {
        const fighter = activeFighter(battle, side);
        if (fighter.fainted) continue;
        applyPassiveStages(fighter, side, "turn-end", events);
        const recovered = naturalRecovery(fighter);
        if (recovered > 0) {
          fighter.hp += recovered;
          events.push({ type: "heal", source: "natural", side, actor: fighter.base.name, recovered });
        }
        const before = fighter.energy;
        changeEnergy(fighter, effectiveEnergyCharge(fighter, battle.turn));
        events.push({ type: "energy", side, recovered: fighter.energy - before });
      }
      // Include the final natural recovery before expiring EN modifiers.
      for (const side of SIDES) for (const fighter of battle.teams[side]) {
        tickTimedEffects(fighter.timedEffects, battle.turn, effect => {
          events.push({ type: "effect-expired", side, actor: fighter.base.name, name: effect.definition.name });
        }, effect => ["en-charge-modifier", "en-cost-modifier", "hp-recovery-modifier"].includes(effectKind(effect.definition)));
      }
      yield* settleEntryFaints(battle,events,true);
      battle.turn += 1;
    }
    battle.switchedThisTurn = { player: false, enemy: false };
  }

  return { hazardBlock, hazardImmunityLabels, skillSeals, previewSkillSeal, moveRestriction, resetMoveExecutionHistory, prospectiveMoveUses, recordMoveExecution, powerReferenceValue, powerReferenceValues, powerRuleAt, hpRecoveryEffects, hpRecoveryAmount, recoverHP, previewRecoveryModifier, previewStatusTransfer, protectionEffects, statusApplicationBlock, previewProtectionEffect, previewInstantEffect, exchangeStatTargets, statExchangeSnapshot, previewStatExchange, formProfile, appearanceForm, currentFormId, cloneFighter, checkFormChange, clearForm, applyHPDamage, postMoveSwitchApplies, battleBase, battlePassive, battleSkills, battleAppearance, transformedFighter, previewTransform, transformFailure, clearTransform, legalActions, fieldEffectsForSide, installField, clearFields, START_ENERGY, MAX_ENERGY, SWITCH_PRIORITY, roundHalfDown, setStage, previewStageInversion, previewStageChange, changeStage, stageDelta, statValue, effectiveStat, changeEnergy,
    isFieldKind, fieldDestination, fieldClearable, fieldPowerMultiplier, elementResistanceMultiplier, effectivePriority, priorityDetails, currentElements, attackElementChange, moveElements, moveHasElement, moveWeaknessMultiplier, sameElementBonusForMove, calculateDamage, effectivenessFor, previewDamage, previewRelease, previewSwitch, moveEffects, moveEffectsWithPassive, decoyValues, residualDamage,
    naturalRecovery, previewTurnEndRecovery, statusStatMultiplier, actionFailureChance, effectiveEnergyCharge, effectiveMoveCost,
    forceSwitchPreview, supportRecipients, applySupportEffect, entryFields, applyEntryFields, previewEntryFields, guardApplies, activeTimed, effectiveSpeed, reverseSpeedActive, compareActionOrder, evasionRate, moveAvailability, unsupportedMoveReason, validAttackStat, effectKind, battleEffectKind, createBattle, activeFighter, switchTargets, checkAction, resolveTurn, continueSwitch };
})();

// Pure battle calculation and battle-state helpers shared by app.js.
// Loaded as a classic script before app.js; project-wide module conversion is intentionally avoided.

function pendingSkillFor(fighter) {
  return fighter?.pendingSkill ?? fighter?.pendingMove ?? null;
}

function pendingSkillId(fighter) {
  const pendingSkill = pendingSkillFor(fighter);
  return pendingSkill?.skillId ?? pendingSkill?.moveId ?? "";
}

function setPendingSkill(fighter, pendingSkill) {
  if (!fighter) return;
  fighter.pendingSkill = pendingSkill;
  fighter.pendingMove = pendingSkill;
}

function clearPendingSkill(fighter) {
  if (!fighter) return;
  fighter.pendingSkill = null;
  fighter.pendingMove = null;
}

const ELEMENT_GUARD_TYPES = {
  fire_damage: "fire",
  water_damage: "water",
  thunder_damage: "thunder",
  ice_damage: "ice",
  dragon_damage: "dragon",
};

const POWER_RULE_STATUS_IDS = new Set([
  "poison",
  "paralysis",
  "sleep",
  "burn",
  "blood",
]);

function createEmptyStatMods() {
  return STAT_MOD_KEYS.reduce((mods, stat) => {
    mods[stat] = 0;
    return mods;
  }, {});
}

function createEmptyWeakMods() {
  return ELEMENT_TYPES.reduce((mods, element) => {
    mods[element] = { value: 0, turns: 0 };
    return mods;
  }, {});
}

function ensureFighterWeakMods(fighter) {
  if (!fighter.weakMods || typeof fighter.weakMods !== "object") {
    fighter.weakMods = createEmptyWeakMods();
  }

  for (const element of ELEMENT_TYPES) {
    const current = fighter.weakMods[element];
    if (typeof current === "number") {
      fighter.weakMods[element] = {
        value: clamp(Math.round(current), TEMP_WEAK_MOD_MIN, TEMP_WEAK_MOD_MAX),
        turns: 0,
      };
      continue;
    }
    if (!current || typeof current !== "object") {
      fighter.weakMods[element] = { value: 0, turns: 0 };
      continue;
    }
    current.value = clamp(Math.round(number(current.value)), TEMP_WEAK_MOD_MIN, TEMP_WEAK_MOD_MAX);
    current.turns = Math.max(0, Math.floor(number(current.turns)));
  }

  return fighter.weakMods;
}

function moveElements(move) {
  const elements = [move?.element, move?.element2]
    .map((element) => safeText(element, "none"))
    .filter((element) => element !== "none" && ELEMENT_TYPES.includes(element));
  return [...new Set(elements)];
}

function moveHasElement(move, element) {
  const normalizedElement = safeText(element, "none");
  return normalizedElement !== "none" && moveElements(move).includes(normalizedElement);
}

function moveWeaknessMultiplier(target, move) {
  const elements = moveElements(move);
  if (!elements.length) return 1;

  return combineMoveElementMultipliers(elements.map(element => weaknessMultiplier(target, element)));
}

function sameElementBonusForMove(attacker, move) {
  const attackerElement = safeText(attacker?.base?.element, "none");

  if (attackerElement === "none") {
    const moveElement = safeText(move?.element, "none");
    const moveElement2 = safeText(move?.element2, "none");
    return moveElement === "none" && moveElement2 === "none" ? 1.15 : 1;
  }

  return moveHasElement(move, attackerElement) ? 1.15 : 1;
}

function moveWithEffectivePower(move, actor, target, powerRules) {
  const effectivePower = effectiveMovePower(move, actor, target, powerRules);
  return effectivePower === number(move?.power) ? move : { ...move, power: effectivePower };
}

function moveWithPendingPower(move, pendingSkill, actor, target, powerRules) {
  const pendingPower = optionalNumber(pendingSkill?.power);
  return pendingPower === null
    ? moveWithEffectivePower(move, actor, target, powerRules)
    : { ...move, power: pendingPower };
}

function effectiveMovePower(move, actor, target, powerRules) {
  const basePower = number(move?.power);
  const ruleGroup = safeText(move?.power_rule);
  if (!ruleGroup) return basePower;

  const multiplier = powerRuleMultiplier(ruleGroup, move, actor, target, powerRules);
  const uncappedPower = Math.round(basePower * multiplier);
  return Number.isFinite(move?.power_cap) ? Math.min(uncappedPower, move.power_cap) : uncappedPower;
}

function powerRuleMultiplier(ruleGroup, move, actor, target, powerRules) {
  const rules = powerRules?.get(ruleGroup);
  if (!rules?.length) {
    warnPowerRuleFallback(ruleGroup, move, "rule group not found");
    return 1;
  }

  const value = powerRuleValue(ruleGroup, move, actor, target);
  if (!Number.isFinite(value)) return 1;

  const matchedRule = rules.find((rule) => powerRuleMatchesValue(ruleGroup, rule, value));
  if (!matchedRule) {
    warnPowerRuleFallback(ruleGroup, move, "matching range not found", { value });
    return 1;
  }

  return number(matchedRule.power_multiplier, 1);
}

function powerRuleValue(ruleGroup, move, actor, target) {
  const definition = geneOrderPowerRules.reference(ruleGroup);
  if (definition && !["fainted_count", "switched", "battle_turn"].includes(definition.metric)) {
    return geneOrderBattle.powerReferenceValue(ruleGroup, actor, target, { move });
  }
  if (ruleGroup === "speed_ratio") {
    return speedRatioValue(actor, target, ruleGroup, move);
  }
  if (ruleGroup === "inverse_speed_ratio") {
    return speedRatioValue(target, actor, ruleGroup, move);
  }
  if (ruleGroup === "en_value") {
    if (!actor) {
      warnPowerRuleFallback(ruleGroup, move, "actor not found");
      return Number.NaN;
    }
    return number(actor.energy);
  }
  if (ruleGroup === "hp_ratio") {
    if (!actor || actor.maxHp <= 0) {
      warnPowerRuleFallback(ruleGroup, move, "actor hp not available");
      return Number.NaN;
    }
    return clamp(Math.floor((actor.hp / actor.maxHp) * 100), 0, 100);
  }
  if (ruleGroup === "self_status") {
    if (!actor) {
      warnPowerRuleFallback(ruleGroup, move, "actor not found");
      return Number.NaN;
    }
    return hasPowerRuleStatus(actor) ? 1 : 0;
  }
  if (ruleGroup === "target_status") {
    if (!target) {
      warnPowerRuleFallback(ruleGroup, move, "target not found");
      return Number.NaN;
    }
    return hasPowerRuleStatus(target) ? 1 : 0;
  }

  warnPowerRuleFallback(ruleGroup, move, "rule value calculation not implemented");
  return Number.NaN;
}

function hasPowerRuleStatus(fighter) {
  return Array.isArray(fighter?.statuses) &&
    fighter.statuses.some((status) => POWER_RULE_STATUS_IDS.has(status?.id));
}

function speedRatioValue(numeratorFighter, denominatorFighter, ruleGroup, move) {
  const numeratorSpeed = numeratorFighter ? effectiveStat(numeratorFighter, "speed") : 0;
  const denominatorSpeed = denominatorFighter ? effectiveStat(denominatorFighter, "speed") : 0;
  if (denominatorSpeed <= 0) {
    warnPowerRuleFallback(ruleGroup, move, "speed denominator is zero or below", {
      numeratorSpeed,
      denominatorSpeed,
    });
    return Number.NaN;
  }
  return (numeratorSpeed / denominatorSpeed) * 100;
}

function powerRuleMatchesValue(ruleGroup, rule, value) {
  if (rule.max_ratio !== null && rule.min_ratio === rule.max_ratio) {
    return value === rule.min_ratio;
  }
  const definition = geneOrderPowerRules.reference(ruleGroup);
  if (definition?.metric === "hp_percent") value = Math.floor(value);
  if (value < rule.min_ratio) return false;
  if (rule.max_ratio === null) return true;
  if (ruleGroup === "hp_ratio" || definition?.metric === "hp_percent") return value <= rule.max_ratio;
  return value < rule.max_ratio;
}

function warnPowerRuleFallback(ruleGroup, move, reason, details = {}) {
  console.warn("[PowerRule] falling back to multiplier 1", {
    skill_id: move?.skill_id,
    name: move?.name,
    power_rule: ruleGroup,
    reason,
    ...details,
  });
}

function estimateMoveDamage(
  attacker,
  target,
  move,
  aiConfig = ENEMY_AI_CONFIG,
  powerRules,
  targetFieldEffects = [],
) {
  if (!attacker || !target || !move) return 0;
  const hitCheck = canHitTarget(target, move);
  if (!hitCheck.canHit) return 0;

  const damageMove = moveWithEffectivePower(move, attacker, target, powerRules);
  const physical = move.attack_type !== "special";
  const attackStat = effectiveStat(attacker, physical ? "phy_atk" : "sp_atk");
  const defenseStat = effectiveStat(target, physical ? "phy_def" : "sp_def");
  const ratio = attackStat / Math.max(45, defenseStat + 40);
  const elementMultiplier = moveWeaknessMultiplier(target, move);
  const sameElementBonus = sameElementBonusForMove(attacker, move);
  const lowHpDamageMultiplier = lowHpDamageMultiplierFromPassive(attacker, damageMove);
  const equipmentDamage = equipmentDamageEffectFor(target, damageMove);
  let damage = 0.95 * (damageMove.power * 1.10 + attackStat * 0.60) * ratio;

  damage *= elementMultiplier *
    sameElementBonus *
    lowHpDamageMultiplier *
    (equipmentDamage?.multiplier ?? 1) *
    aiConfig.AVERAGE_DAMAGE_VARIANCE;
  damage = applyIncomingBattleEffects(target, damage, damageMove, targetFieldEffects);
  return Math.max(1, Math.round(damage));
}

function dealDamage(attacker, target, move, targetFieldEffects = []) {
  const hitCheck = canHitTarget(target, move);
  if (!hitCheck.canHit) {
    return {
      damage: 0,
      effectText: ` ${hitCheck.reason}`,
      actualDamage: 0,
      drainHeal: 0,
      revengeDamage: 0,
      events: [],
    };
  }

  const physical = move.attack_type !== "special";
  const attackStat = effectiveStat(attacker, physical ? "phy_atk" : "sp_atk");
  const defenseStat = effectiveStat(target, physical ? "phy_def" : "sp_def");
  const ratio = attackStat / Math.max(45, defenseStat + 40);
  const elementMultiplier = moveWeaknessMultiplier(target, move);
  const sameElementBonus = sameElementBonusForMove(attacker, move);
  const elementPassiveMultiplier = elementDamageMultiplierFromPassive(attacker, move);
  const lowHpDamageMultiplier = lowHpDamageMultiplierFromPassive(attacker, move);
  const damagePassiveMultiplier = damageMultiplierFromPassive(target, move, { actor: attacker });
  const equipmentDamage = equipmentDamageEffectFor(target, move);
  const variance = 0.9 + Math.random() * 0.15;
  let damage = 0.95 * (move.power * 1.10 + attackStat * 0.60) * ratio;
  let effectText = effectivenessText(elementMultiplier);

  damage *= elementMultiplier *
    sameElementBonus *
    elementPassiveMultiplier *
    lowHpDamageMultiplier *
    damagePassiveMultiplier *
    (equipmentDamage?.multiplier ?? 1) *
    variance;
  damage = applyIncomingBattleEffects(target, damage, move, targetFieldEffects, { actor: attacker });
  damage = Math.max(1, Math.round(damage));

  const beforeTargetHp = target.hp;
  const events = [];
  const endure = target.battleEffects.find((effect) => effect.id === "endure");
  if (endure && target.hp - damage <= 0) {
    target.hp = 1;
    removeBattleEffect(target, "endure");
    effectText += " こらえた！";
  } else if (attacker !== target && target.hp === target.maxHp && target.hp - damage <= 0) {
    const surviveOnce = target.passiveState?.survive_once_used
      ? null
      : surviveOncePassiveEffect(target, move, { actor: attacker });
    if (surviveOnce) {
      target.passiveState = target.passiveState ?? {};
      target.passiveState.survive_once_used = true;
      target.hp = 1;
      events.push(...passiveActivationLogEvents(target, surviveOnce));
    } else {
      target.hp = Math.max(0, target.hp - damage);
    }
  } else {
    target.hp = Math.max(0, target.hp - damage);
  }
  const actualDamage = Math.max(0, beforeTargetHp - target.hp);

  if (actualDamage > 0 && equipmentDamage?.consumable && target.equipmentState?.equipmentId === equipmentDamage.equipmentId) {
    target.equipmentState.equipmentId = null;
    target.equipmentState.consumed = true;
    target.equipmentDefinition = null;
    events.push({ type: "equipment", action: "consumed", side: "", actor: target.name || target.base?.name || "", name: equipmentDamage.name });
  }

  let drainHeal = 0;
  const drainPercent = attacker !== target ? damageDrainPercentFromPassive(attacker, move) : 0;
  if (actualDamage > 0 && drainPercent > 0 && attacker && !attacker.fainted && attacker.hp < attacker.maxHp) {
    const drainAmount = Math.floor(actualDamage * drainPercent / 100);
    const beforeAttackerHp = attacker.hp;
    attacker.hp = Math.min(attacker.maxHp, attacker.hp + drainAmount);
    drainHeal = attacker.hp - beforeAttackerHp;
  }

  const revenge = target.battleEffects.find((effect) => effect.id === "revenge");
  const revengeDamage =
    revenge && damage > 0 ? Math.max(1, Math.round(damage * ((revenge.damage_value || 50) / 100))) : 0;
  if (revenge) removeBattleEffect(target, "revenge");

  return { damage, effectText, actualDamage, drainHeal, revengeDamage, events };
}

function equipmentDamageEffectFor(fighter, move) {
  const item = typeof geneOrderEquipment === "undefined" ? null : geneOrderEquipment.activeBattleItem(fighter);
  if (!item || !["conditional_damage_multiplier", "element_damage_multiplier"].includes(item.effect) ||
      !geneOrderEquipment.conditionMatches(item, fighter, move)) return null;
  return { equipmentId: item.equipment_id, name: item.name, multiplier: Number(item.value), consumable: item.consumable === "TRUE" };
}

function addBattleEffect(fighter, battleEffect, currentTurn, extra = {}) {
  const current = fighter.battleEffects.find(
    (effect) => effect.id === battleEffect.battle_effect_id,
  );
  const next = {
    id: battleEffect.battle_effect_id,
    name: battleEffect.name,
    group: battleEffect.battle_effect_group,
    turns: battleEffect.turn,
    createdTurn: currentTurn,
    damage_type: battleEffect.damage_type,
    damage_value: battleEffect.damage_value,
    damage_cut: battleEffect.damage_cut,
    guard_type: battleEffect.guard_type,
    can_move: battleEffect.can_move,
    animation: battleEffect.animation,
    animation_duration_ms: battleEffect.animation_duration_ms,
    start_text: battleEffect.start_text,
    ...extra,
  };
  if (current) {
    Object.assign(current, next);
  } else {
    fighter.battleEffects.push(next);
  }
}

function removeBattleEffect(fighter, id) {
  fighter.battleEffects = fighter.battleEffects.filter((effect) => effect.id !== id);
}

function applyDamageLinkedStun(move, actor, target, battleEffects, currentTurn) {
  const appliedBattleEffects = [];
  const events = [];
  if (move.category !== "attack" || !target) return { appliedBattleEffects, events };

  const stunEffect = battleEffects?.get(STUN_BATTLE_EFFECT_ID);
  if (!stunEffect) return { appliedBattleEffects, events };

  const pairs = [
    [move.battle_effect1, move.battle_effect_chance1],
    [move.battle_effect2, move.battle_effect_chance2],
  ];

  for (const [battleEffectId, chance] of pairs) {
    if (battleEffectId !== STUN_BATTLE_EFFECT_ID || chance <= 0) continue;
    if (Math.random() * 100 > chance) continue;

    const blockedBy = findBlockingBattleEffectPassive({ actor, target, battleEffect: stunEffect, move });
    if (blockedBy) {
      events.push(...passiveActivationLogEvents(target, blockedBy));
      continue;
    }

    addBattleEffect(target, stunEffect, currentTurn);
    events.push(...battleEffectStartLogEvents(actor, stunEffect, target));
    appliedBattleEffects.push(stunEffect);
  }

  return { appliedBattleEffects, events };
}

function startTwoTurnMove(actor, move, effectId, targetSide, battleEffects, currentTurn) {
  const battleEffect = battleEffects?.get(effectId);
  if (!battleEffect) return null;

  setPendingSkill(actor, {
    skillId: move.skill_id,
    moveId: move.skill_id,
    power: move.power,
    effectId,
    target: move.target,
    targetSide,
    startedTurn: currentTurn,
  });
  addBattleEffect(actor, battleEffect, currentTurn);
  return {
    battleEffect,
    battleEffectId: effectId,
    events: battleEffectStartLogEvents(actor, battleEffect),
  };
}

function battleEffectStartTemplate(battleEffect) {
  const template = safeText(battleEffect?.start_text);
  if (!template) return null;
  return template.toLowerCase() === "none" ? "" : template;
}

function formatBattleEffectStartValue(value) {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && `${value}`.trim() !== "") {
    return Number.isInteger(numeric) ? `${numeric}` : `${Math.round(numeric * 100) / 100}`;
  }
  return safeText(value);
}

function renderBattleEffectStartTemplate(template, actor, battleEffect, recipient = actor) {
  const values = {
    actor: actor?.name ?? "",
    target: recipient?.name ?? "",
    name: battleEffect?.name ?? "",
    turn: battleEffect?.turn ?? "",
    damage_cut: battleEffect?.damage_cut ?? "",
  };
  return template.replace(/\{(actor|target|name|turn|damage_cut)\}/g, (_, key) => (
    formatBattleEffectStartValue(values[key])
  ));
}

function battleEffectStartText(actor, battleEffect, recipient = actor, fallbackText = null) {
  const template = battleEffectStartTemplate(battleEffect);
  if (template !== null) {
    return template ? renderBattleEffectStartTemplate(template, actor, battleEffect, recipient) : "";
  }

  if (fallbackText !== null) return fallbackText;
  if (!battleEffect) return "";

  if (battleEffect.battle_effect_id === "future_blast") {
    return "周囲に粉塵が舞う！";
  }

  if (battleEffect.battle_effect_group === "delayed_attack" && recipient !== actor) {
    return `${actor.name}は${recipient.name}に${battleEffect.name}を仕掛けた！`;
  }

  if (battleEffect.battle_effect_group === DELAYED_HEAL_BATTLE_EFFECT_GROUP) {
    return `${actor.name}は${battleEffect.name}を用意した！`;
  }

  if (battleEffect.battle_effect_id === STUN_BATTLE_EFFECT_ID) {
    return `${recipient.name}はスタンした！`;
  }

  if (battleEffect.battle_effect_id === "protect") {
    return `${actor.name}は防御態勢をとっている！`;
  }

  const positionMessages = {
    fly: "上空に飛び上がった",
    underground: "地中に潜った",
    underwater: "水中に潜った",
    ghost_phase: "姿を消した",
  };
  const message = positionMessages[battleEffect.battle_effect_id];
  return message
    ? `${actor.name}は${message}！`
    : `${actor.name}は${battleEffect.name}の構え！`;
}

function battleEffectStartLogEvents(actor, battleEffect, recipient = actor, fallbackText = null) {
  const text = battleEffectStartText(actor, battleEffect, recipient, fallbackText);
  return text ? [{ type: "log", text }] : [];
}

const EFFECT_START_STAT_LABELS = {
  phy_atk: "物理攻撃",
  phy_def: "物理防御",
  sp_atk: "特殊攻撃",
  sp_def: "特殊防御",
  speed: "敏捷",
  regen_value: "回復力",
  weak_fire: "火耐性",
  weak_water: "水耐性",
  weak_thunder: "雷耐性",
  weak_ice: "氷耐性",
  weak_dragon: "龍耐性",
  hp: "HP",
  en: "EN",
};

function effectStartTemplate(effect) {
  const template = safeText(effect?.start_text);
  if (!template) return null;
  return template.toLowerCase() === "none" ? "" : template;
}

function effectTargetStat(effect) {
  return safeText(effect?.target_stat ?? effect?.targetStat, "none");
}

function effectDamageValue(effect) {
  return number(effect?.damage_value ?? effect?.damageValue);
}

function effectStartStatLabel(effect, statLabels = {}) {
  const stat = effectTargetStat(effect);
  return EFFECT_START_STAT_LABELS[stat] ?? statLabels[stat] ?? stat;
}

function renderEffectStartTemplate(template, effect, actor, target, context = {}) {
  const value = Math.abs(effectDamageValue(effect));
  const changed = Object.prototype.hasOwnProperty.call(context, "changed")
    ? Math.abs(number(context.changed))
    : value;
  const values = {
    actor: actor?.name ?? "",
    target: target?.name ?? "",
    name: effect?.name ?? "",
    stat: effectStartStatLabel(effect, context.statLabels),
    value,
    turn: effect?.turn ?? "",
    changed,
  };
  return template.replace(/\{(actor|target|name|stat|value|turn|changed)\}/g, (_, key) => (
    formatBattleEffectStartValue(values[key])
  ));
}

function effectStartText(effect, actor, target, context = {}, fallbackText = null) {
  const template = effectStartTemplate(effect);
  if (template !== null) {
    return template ? renderEffectStartTemplate(template, effect, actor, target, context) : "";
  }
  return fallbackText ?? "";
}

function effectStartLogEvents(effect, actor, target, context = {}, fallbackText = null) {
  const text = effectStartText(effect, actor, target, context, fallbackText);
  return text ? [{ type: "log", text }] : [];
}

function applyStandardBattleEffect(actor, target, battleEffect, currentTurn, move = null) {
  const appliedBattleEffects = [];
  const events = [];
  const recipient =
    battleEffect.battle_effect_id === STUN_BATTLE_EFFECT_ID ||
    battleEffect.battle_effect_id === SWITCH_LOCK_BATTLE_EFFECT_ID
      ? target
      : actor;
  if (!recipient) return { appliedBattleEffects, events };

  const blockedBy = findBlockingBattleEffectPassive({ actor, target: recipient, battleEffect, move });
  if (blockedBy) {
    events.push(...passiveActivationLogEvents(recipient, blockedBy));
    return { appliedBattleEffects, events };
  }

  addBattleEffect(recipient, battleEffect, currentTurn);
  events.push(...battleEffectStartLogEvents(actor, battleEffect, recipient));
  appliedBattleEffects.push(battleEffect);
  return { appliedBattleEffects, events };
}

function isSideGuardBattleEffectId(effectId) {
  return [
    "phy_protect",
    "phy_protect2",
    "sp_protect",
    "sp_protect2",
    "fire_protect",
    "water_protect",
    "thunder_protect",
    "ice_protect",
    "dragon_protect",
  ].includes(effectId);
}

function applySideGuardBattleEffect(
  fieldEffects,
  actorSide,
  actor,
  battleEffect,
  currentTurn,
  nextFieldEffectId,
) {
  const appliedBattleEffects = [];
  const events = [];
  if (!actorSide) {
    return {
      applied: false,
      appliedBattleEffects,
      events,
      nextFieldEffectId,
    };
  }

  const effects = fieldEffectsForSide(fieldEffects, actorSide);
  const current = effects.find((effect) => effect.id === battleEffect.battle_effect_id);
  let updatedNextFieldEffectId = nextFieldEffectId;
  if (current) {
    Object.assign(current, {
      id: battleEffect.battle_effect_id,
      name: battleEffect.name,
      group: battleEffect.battle_effect_group,
      turns: battleEffect.turn,
      createdTurn: currentTurn,
      damage_type: battleEffect.damage_type,
      damage_value: battleEffect.damage_value,
      damage_cut: battleEffect.damage_cut,
      guard_type: battleEffect.guard_type,
      can_move: battleEffect.can_move,
      animation: battleEffect.animation,
      animation_duration_ms: battleEffect.animation_duration_ms,
      start_text: battleEffect.start_text,
    });
  } else {
    const fieldEffectResult = addFieldEffect(
      fieldEffects,
      actorSide,
      battleEffect,
      currentTurn,
      nextFieldEffectId,
    );
    updatedNextFieldEffectId = fieldEffectResult.nextFieldEffectId;
  }

  events.push(...battleEffectStartLogEvents(actor, battleEffect, actor));
  appliedBattleEffects.push(battleEffect);
  return {
    applied: true,
    appliedBattleEffects,
    events,
    nextFieldEffectId: updatedNextFieldEffectId,
  };
}

function applyChargeAttackBattleEffect(actor, battleEffect) {
  actor.statMods.phy_atk = clamp(actor.statMods.phy_atk + 10, -100, 100);
  return battleEffectStartLogEvents(actor, battleEffect, actor, `${actor.name}は勢いづいた！`);
}

function delayedBattleEffectPayload(move, actor, battleEffect, sourceSide = "", targetSide = "") {
  const fixedPower = battleEffect.damage_type === "fixed_power" ? battleEffect.damage_value : 0;
  const ratePower =
    battleEffect.damage_type === "skill_power_rate"
      ? Math.round(move.power * ((battleEffect.damage_value || 100) / 100))
      : 0;
  const delayedPower = Math.max(1, fixedPower || ratePower || move.power);
  return {
    delayedMove: {
      name: move.name,
      power: delayedPower,
      element: safeText(move.element, "none"),
      element2: safeText(move.element2, "none"),
      attack_type: safeText(move.attack_type, "special"),
      hit_type: safeText(move.hit_type, "sure_hit"),
      animation_id: safeText(move.animation_id),
      animation_duration_ms: Math.max(0, number(move.animation_duration_ms)),
      repeat_count: Math.max(0, number(move.repeat_count)),
      isBattleEffectDamage: true,
    },
    source: {
      name: actor.name,
      side: sourceSide,
      targetSide,
      element: actor.base.element,
      phy_atk: effectiveStat(actor, "phy_atk"),
      sp_atk: effectiveStat(actor, "sp_atk"),
    },
  };
}

function applyDelayedAttackBattleEffect(
  fieldEffects,
  targetSide,
  battleEffect,
  move,
  actor,
  target,
  currentTurn,
  nextFieldEffectId,
  actorSide = "",
) {
  const appliedBattleEffects = [];
  const events = [];
  if (!targetSide) {
    return {
      created: false,
      appliedBattleEffects,
      events,
      nextFieldEffectId,
    };
  }

  const fieldEffectResult = addFieldEffect(
    fieldEffects,
    targetSide,
    battleEffect,
    currentTurn,
    nextFieldEffectId,
    delayedBattleEffectPayload(move, actor, battleEffect, actorSide, targetSide),
  );
  appliedBattleEffects.push(battleEffect);
  events.push(...battleEffectStartLogEvents(actor, battleEffect, target));
  return {
    created: true,
    appliedBattleEffects,
    events,
    nextFieldEffectId: fieldEffectResult.nextFieldEffectId,
  };
}

function applyDelayedHealBattleEffect(
  fieldEffects,
  actorSide,
  battleEffect,
  actor,
  currentTurn,
  nextFieldEffectId,
) {
  const appliedBattleEffects = [];
  const events = [];
  if (!actorSide) {
    return {
      created: false,
      appliedBattleEffects,
      events,
      nextFieldEffectId,
    };
  }

  const fieldEffectResult = addFieldEffect(
    fieldEffects,
    actorSide,
    battleEffect,
    currentTurn,
    nextFieldEffectId,
  );
  appliedBattleEffects.push(battleEffect);
  events.push(...battleEffectStartLogEvents(actor, battleEffect, actor));
  return {
    created: true,
    appliedBattleEffects,
    events,
    nextFieldEffectId: fieldEffectResult.nextFieldEffectId,
  };
}

function fieldEffectsForSide(fieldEffects, side) {
  const key = side === "player" ? "player" : "enemy";
  if (!fieldEffects || typeof fieldEffects !== "object") return [];
  if (!Array.isArray(fieldEffects[key])) {
    fieldEffects[key] = [];
  }
  return fieldEffects[key];
}

function addFieldEffect(
  fieldEffects,
  side,
  battleEffect,
  currentTurn,
  nextFieldEffectId,
  extra = {},
) {
  const fieldEffect = {
    id: battleEffect.battle_effect_id,
    instanceId: nextFieldEffectId,
    name: battleEffect.name,
    group: battleEffect.battle_effect_group,
    turns: battleEffect.turn,
    createdTurn: currentTurn,
    damage_type: battleEffect.damage_type,
    damage_value: battleEffect.damage_value,
    damage_cut: battleEffect.damage_cut,
    guard_type: battleEffect.guard_type,
    can_move: battleEffect.can_move,
    animation: battleEffect.animation,
    animation_duration_ms: battleEffect.animation_duration_ms,
    start_text: battleEffect.start_text,
    ...extra,
  };
  fieldEffectsForSide(fieldEffects, side).push(fieldEffect);
  return {
    fieldEffect,
    nextFieldEffectId: nextFieldEffectId + 1,
  };
}

function removeFieldEffect(fieldEffects, side, effectToRemove) {
  const effects = fieldEffectsForSide(fieldEffects, side);
  const index = effects.indexOf(effectToRemove);
  if (index >= 0) {
    effects.splice(index, 1);
  }
}

function delayedBattleEffectReady(effect, currentTurn) {
  const delayTurns = Math.max(1, number(effect.turns, 1));
  return currentTurn - effect.createdTurn >= delayTurns;
}

function readyDelayedBattleEffects(fieldEffects, side, currentTurn) {
  const key = side === "player" ? "player" : "enemy";
  const effects =
    fieldEffects && typeof fieldEffects === "object" && Array.isArray(fieldEffects[key])
      ? fieldEffects[key]
      : [];
  return effects.filter(
    (effect) =>
      (effect.group === "delayed_attack" || effect.group === DELAYED_HEAL_BATTLE_EFFECT_GROUP) &&
      delayedBattleEffectReady(effect, currentTurn),
  );
}

function delayedEffectAttacker(effect, fallbackAttacker) {
  const source = effect.source;
  if (source) {
    return {
      name: source.name || effect.name,
      base: {
        element: safeText(source.element, "none"),
        phy_atk: Math.max(1, number(source.phy_atk, 1)),
        sp_atk: Math.max(1, number(source.sp_atk, 1)),
      },
      statMods: createEmptyStatMods(),
    };
  }

  return fallbackAttacker;
}

function prepareDelayedAttack(fieldEffects, side, effect, target, fallbackAttacker) {
  if (!target || target.fainted) {
    return {
      ready: false,
      removed: false,
      attacker: null,
      move: null,
    };
  }

  removeFieldEffect(fieldEffects, side, effect);
  const attacker = delayedEffectAttacker(effect, fallbackAttacker);
  const move = delayedEffectMove(effect);
  return {
    ready: Boolean(attacker && move),
    removed: true,
    attacker,
    move,
  };
}

function resolveDelayedHealState(fieldEffects, side, effect, target) {
  removeFieldEffect(fieldEffects, side, effect);
  if (!target || target.fainted) {
    return {
      validTarget: false,
      healAmount: 0,
      healed: 0,
    };
  }

  const healAmount = delayedHealAmount(effect, target);
  const beforeHp = target.hp;
  target.hp = Math.min(target.maxHp, target.hp + healAmount);
  return {
    validTarget: true,
    healAmount,
    healed: target.hp - beforeHp,
  };
}

function applyBattleEffects(
  move,
  actor,
  target,
  battleEffects,
  currentTurn,
  fieldEffects,
  nextFieldEffectId,
  skipEffectIds = null,
  actorSide = "",
  targetSide = "",
) {
  const appliedBattleEffects = [];
  const events = [];
  let updatedNextFieldEffectId = nextFieldEffectId;
  const pairs = [
    [move.battle_effect1, move.battle_effect_chance1],
    [move.battle_effect2, move.battle_effect_chance2],
  ];

  for (const [battleEffectId, chance] of pairs) {
    if (!battleEffectId || battleEffectId === "none" || chance <= 0) continue;
    if (skipEffectIds?.has(battleEffectId)) continue;
    if (move.category === "attack" && battleEffectId === STUN_BATTLE_EFFECT_ID) continue;
    const battleEffect = battleEffects?.get(battleEffectId);
    if (battleEffect?.battle_effect_group === CHANGE_CHARACTER_BATTLE_EFFECT_GROUP) continue;
    if (Math.random() * 100 > chance) continue;

    if (battleEffectId === "charge_attack") {
      events.push(...applyChargeAttackBattleEffect(actor, battleEffect));
      if (battleEffect) {
        appliedBattleEffects.push(battleEffect);
      }
      continue;
    }

    if (battleEffect?.battle_effect_group === "equipment_steal" &&
        battleEffect.damage_type === "none" && Number(battleEffect.damage_value) === 0) {
      const actorItem = geneOrderEquipment.activeBattleItem(actor);
      const targetItem = geneOrderEquipment.activeBattleItem(target);
      if (!actor.fainted && !target.fainted && !actorItem && targetItem) {
        target.equipmentState = { equipmentId: null, consumed: false, startApplied: true, spAnnounced: false };
        target.equipmentDefinition = null;
        actor.equipmentState = { equipmentId: targetItem.equipment_id, consumed: false, startApplied: true, spAnnounced: false };
        actor.equipmentDefinition = targetItem;
        events.push({ type: "equipment", action: "stolen", side: actorSide, actor: actor.name || actor.base?.name || "",
          target: target.name || target.base?.name || "", name: targetItem.name });
      }
      continue;
    }

    if (!battleEffect) continue;

    if (isSideGuardBattleEffectId(battleEffectId) && actorSide) {
      const sideGuardResult = applySideGuardBattleEffect(
        fieldEffects,
        actorSide,
        actor,
        battleEffect,
        currentTurn,
        updatedNextFieldEffectId,
      );
      if (!sideGuardResult.applied) continue;
      updatedNextFieldEffectId = sideGuardResult.nextFieldEffectId;
      events.push(...sideGuardResult.events);
      appliedBattleEffects.push(...sideGuardResult.appliedBattleEffects);
      continue;
    }

    if (battleEffect.battle_effect_group === "delayed_attack") {
      const delayedTargetSide = actorSide === "player"
        ? "enemy"
        : actorSide === "enemy"
          ? "player"
          : targetSide;
      const delayedBattleEffectResult = applyDelayedAttackBattleEffect(
        fieldEffects,
        delayedTargetSide,
        battleEffect,
        move,
        actor,
        target,
        currentTurn,
        updatedNextFieldEffectId,
        actorSide,
      );
      if (!delayedBattleEffectResult.created) continue;
      updatedNextFieldEffectId = delayedBattleEffectResult.nextFieldEffectId;
      events.push(...delayedBattleEffectResult.events);
      appliedBattleEffects.push(...delayedBattleEffectResult.appliedBattleEffects);
      continue;
    }

    if (battleEffect.battle_effect_group === DELAYED_HEAL_BATTLE_EFFECT_GROUP) {
      const delayedBattleEffectResult = applyDelayedHealBattleEffect(
        fieldEffects,
        actorSide,
        battleEffect,
        actor,
        currentTurn,
        updatedNextFieldEffectId,
      );
      if (!delayedBattleEffectResult.created) continue;
      updatedNextFieldEffectId = delayedBattleEffectResult.nextFieldEffectId;
      events.push(...delayedBattleEffectResult.events);
      appliedBattleEffects.push(...delayedBattleEffectResult.appliedBattleEffects);
      continue;
    }

    const standardBattleEffectResult = applyStandardBattleEffect(
      actor,
      target,
      battleEffect,
      currentTurn,
      move,
    );
    events.push(...standardBattleEffectResult.events);
    appliedBattleEffects.push(...standardBattleEffectResult.appliedBattleEffects);
  }

  return {
    appliedBattleEffects,
    events,
    nextFieldEffectId: updatedNextFieldEffectId,
  };
}

function applyIncomingBattleEffects(target, damage, move, targetFieldEffects = [], context = {}) {
  let adjusted = damage;
  const activeFieldEffects = (targetFieldEffects ?? []).filter((effect) => !(
    effect?.group === "guard" &&
    isSideGuardBattleEffectId(effect.id) &&
    ignoresOpponentFieldEffect(target, context.actor, effect)
  ));
  const incomingBattleEffects = [
    ...(target?.battleEffects ?? []),
    ...activeFieldEffects,
  ];
  const applicableGuards = incomingBattleEffects
    .filter((effect) => effect.group === "guard" && guardAppliesToMove(effect, move));
  const strongestGeneralGuard = applicableGuards
    .filter((effect) => !isSideGuardBattleEffectId(effect.id))
    .reduce((best, effect) => {
      if (!best || number(effect.damage_cut) > number(best.damage_cut)) {
        return effect;
      }
      return best;
    }, null);
  const sideGuardsById = new Map();
  for (const effect of applicableGuards) {
    if (!isSideGuardBattleEffectId(effect.id)) continue;
    const current = sideGuardsById.get(effect.id);
    if (!current || number(effect.damage_cut) > number(current.damage_cut)) {
      sideGuardsById.set(effect.id, effect);
    }
  }

  for (const guard of [strongestGeneralGuard, ...sideGuardsById.values()].filter(Boolean)) {
    const cutRate = move.hit_type === "guard_break" ? (guard.damage_cut || 50) / 200 : (guard.damage_cut || 50) / 100;
    adjusted *= 1 - cutRate;
  }

  const position = target.battleEffects.find((effect) => POSITION_EFFECT_IDS.includes(effect.id));
  if (position) {
    adjusted *= 0.75;
  }

  return adjusted;
}

function guardAppliesToMove(effect, move) {
  const guardType = safeText(effect?.guard_type, "all_damage");
  if (guardType === "all_damage") return true;
  if (guardType === "phy_damage") return move?.attack_type === "physical";
  if (guardType === "sp_damage") return move?.attack_type === "special";
  if (Object.prototype.hasOwnProperty.call(ELEMENT_GUARD_TYPES, guardType)) {
    return safeText(move?.element, "none") === ELEMENT_GUARD_TYPES[guardType];
  }
  return true;
}

function canHitTarget(target, move) {
  const position = target.battleEffects.find((effect) => POSITION_EFFECT_IDS.includes(effect.id));
  if (!position || move.hit_type === "sure_hit") {
    return { canHit: true, reason: "" };
  }

  const requiredHitType = {
    fly: "anti_air",
    underground: "ground_wave",
    underwater: "water_wave",
    ghost_phase: "sure_hit",
  }[position.id];

  if (move.hit_type === requiredHitType) {
    return { canHit: true, reason: "" };
  }

  return { canHit: false, reason: `${target.name}に届かなかった！` };
}

function clearSleepOnAttackDamage(target) {
  if (!target?.statuses?.some((status) => status.id === "sleep")) return [];
  target.statuses = target.statuses.filter((status) => status.id !== "sleep");
  return target.hp > 0
    ? [{ type: "log", text: `${target.name}は目を覚ました！` }]
    : [];
}

function statusSourceMetadata(actor, context = {}) {
  const metadata = {};
  const sourceName = safeText(actor?.name);
  const sourceSide = safeText(context.actorSide);
  const targetSide = safeText(context.targetSide);
  if (sourceName) metadata.sourceName = sourceName;
  if (sourceSide) metadata.sourceSide = sourceSide;
  if (targetSide) metadata.targetSide = targetSide;
  return metadata;
}

function addTimedStatusEffect(effect, actor, target, context = {}) {
  const current = target.statuses.find((status) => status.id === effect.effect_id);
  const sourceMetadata = statusSourceMetadata(actor, context);
  if (current) {
    current.turns = Math.max(current.turns, effect.turn);
    current.damageValue = effect.damage_value;
    current.targetStat = effect.target_stat;
    Object.assign(current, sourceMetadata);
  } else {
    target.statuses.push({
      id: effect.effect_id,
      name: effect.name,
      group: effect.effect_group,
      damageType: effect.damage_type,
      damageValue: effect.damage_value,
      targetStat: effect.target_stat,
      turns: effect.turn,
      ...sourceMetadata,
    });
  }
  return effectStartLogEvents(
    effect,
    actor,
    target,
    {},
    `${target.name}は${effect.name}になった！`,
  );
}

function ensureTimedStatMods(fighter) {
  if (!Array.isArray(fighter?.timedStatMods)) {
    if (!fighter) return [];
    fighter.timedStatMods = [];
  }
  return fighter.timedStatMods;
}

function clearTimedStatModsForStat(fighter, stat) {
  if (!fighter || !Array.isArray(fighter.timedStatMods)) return;
  fighter.timedStatMods = fighter.timedStatMods.filter((entry) => entry.stat !== stat);
}

function tickTimedStatModsAfterRound(fighter) {
  if (!fighter || !fighter.statMods || !Array.isArray(fighter.timedStatMods)) return;

  const remaining = [];
  for (const entry of fighter.timedStatMods) {
    const turns = Math.max(0, Math.floor(number(entry.turns))) - 1;
    if (turns > 0) {
      remaining.push({ ...entry, turns });
      continue;
    }

    const stat = safeText(entry.stat);
    if (!stat || !Object.prototype.hasOwnProperty.call(fighter.statMods, stat)) continue;
    fighter.statMods[stat] = number(fighter.statMods[stat]) - number(entry.amount);
  }
  fighter.timedStatMods = remaining;
}

function applyStatModifierEffect(effect, actor, target, statLabels = {}) {
  const stat = effect.target_stat;
  if (!target.statMods[stat] && target.statMods[stat] !== 0) return [];

  const amount = effect.effect_group === "buff" ? effect.damage_value : -effect.damage_value;
  const before = target.statMods[stat];
  const stageLimit = Math.max(0, Math.abs(effect.damage_value) * 4);
  target.statMods[stat] = clamp(target.statMods[stat] + amount, -stageLimit, stageLimit);
  const changed = target.statMods[stat] - before;

  if (changed !== 0 && stat === "regen_value" && effect.turn > 0) {
    ensureTimedStatMods(target).push({
      stat,
      amount: changed,
      turns: effect.turn,
    });
  }

  if (changed !== 0) {
    return effectStartLogEvents(
      effect,
      actor,
      target,
      { changed, statLabels },
      `${target.name}の${statLabels[stat] ?? stat}が${amount > 0 ? "上がった" : "下がった"}！`,
    );
  }
  return [];
}

function applyClearDebuffEffect(effect, actor, target) {
  if (!target?.statMods) return [];

  let cleared = false;
  for (const stat of Object.keys(target.statMods)) {
    if (target.statMods[stat] < 0) {
      target.statMods[stat] = 0;
      clearTimedStatModsForStat(target, stat);
      cleared = true;
    }
  }

  const weakMods = ensureFighterWeakMods(target);
  for (const element of ELEMENT_TYPES) {
    const current = weakMods[element];
    if (current.value > 0) {
      current.value = 0;
      current.turns = 0;
      cleared = true;
    }
  }

  return cleared
    ? effectStartLogEvents(effect, actor, target, {}, `${target.name}の弱体が解除された！`)
    : [];
}

function applyClearBuffEffect(effect, actor, target) {
  if (!target?.statMods) return [];

  let cleared = false;
  for (const stat of Object.keys(target.statMods)) {
    if (target.statMods[stat] > 0) {
      target.statMods[stat] = 0;
      clearTimedStatModsForStat(target, stat);
      cleared = true;
    }
  }

  return cleared
    ? effectStartLogEvents(effect, actor, target, {}, `${target.name}の強化が解除された！`)
    : [];
}

function applyClearStatusEffect(effect, actor, target) {
  if (!Array.isArray(target?.statuses)) return [];

  const remainingStatuses = target.statuses.filter(
    (status) => !PASSIVE_STATUS_IMMUNITY_ALL_EFFECT_IDS.has(status.id),
  );
  if (remainingStatuses.length === target.statuses.length) return [];

  target.statuses = remainingStatuses;
  return effectStartLogEvents(
    effect,
    actor,
    target,
    {},
    `${target.name}の状態異常が回復した！`,
  );
}

function applyGenericStatusEffect(effect, actor, target, context = {}) {
  const current = target.statuses.find((status) => status.id === effect.effect_id);
  const sourceMetadata = statusSourceMetadata(actor, context);
  if (current) {
    current.turns = Math.max(current.turns, effect.turn);
    Object.assign(current, sourceMetadata);
  } else {
    target.statuses.push({
      id: effect.effect_id,
      name: effect.name,
      group: effect.effect_group,
      damageType: effect.damage_type,
      damageValue: effect.damage_value,
      targetStat: effect.target_stat,
      turns: effect.turn,
      ...sourceMetadata,
    });
  }
  return effectStartLogEvents(
    effect,
    actor,
    target,
    {},
    `${target.name}は${effect.name}になった！`,
  );
}

function applyEffect(effectId, actor, target, effects, statLabels = {}, context = {}) {
  if (!target) return [];

  if (effectId === "def_down") {
    return [
      ...applyEffect("phy_def_down", actor, target, effects, statLabels, context),
      ...applyEffect("sp_def_down", actor, target, effects, statLabels, context),
    ];
  }

  const effect = effects?.get(effectId);
  if (!effect) return [];

  const blockedBy = findBlockingEffectPassive({ actor, target, effect, move: context.move });
  if (blockedBy) return passiveActivationLogEvents(target, blockedBy);

  if (effect.effect_group === "heal") {
    return applyHealEffect(effect, actor, target);
  }

  if (effect.effect_group === "energy_up" || effect.effect_group === "energy_down") {
    return applyEnergyEffect(effect, actor, target);
  }

  if (effect.effect_group === "buff" || effect.effect_group === "debuff") {
    return applyStatModifierEffect(effect, actor, target, statLabels);
  }

  if (effect.effect_group === "clear_debuff") {
    return applyClearDebuffEffect(effect, actor, target);
  }

  if (effect.effect_group === "clear_buff") {
    return applyClearBuffEffect(effect, actor, target);
  }

  if (effect.effect_group === "clear_status") {
    return applyClearStatusEffect(effect, actor, target);
  }

  if (effect.effect_group === "resistance") {
    return applyResistanceEffect(effect, actor, target);
  }

  return applyGenericStatusEffect(effect, actor, target, context);
}

function normalizeEffectTarget(value) {
  return safeText(value, "enemy").toLowerCase() === "self" ? "self" : "enemy";
}

function applySkillEffects(move, actor, target, effects, statLabels, options = {}) {
  const events = [];
  const context = { ...options, move };
  const allowedTargets = Array.isArray(options.targets)
    ? new Set(options.targets.map(normalizeEffectTarget))
    : null;
  const pairs = [
    [move.effect1, move.effect_chance1, move.effect_target1],
    [move.effect2, move.effect_chance2, move.effect_target2],
    [move.effect3, move.effect_chance3, move.effect_target3],
  ];

  for (const [effectId, chance, effectTarget] of pairs) {
    if (!effectId || effectId === "none" || chance <= 0) continue;
    const normalizedTarget = normalizeEffectTarget(effectTarget);
    if (allowedTargets && !allowedTargets.has(normalizedTarget)) continue;
    if (Math.random() * 100 <= effectChanceWithPassive(actor, chance)) {
      const recipient = skillEffectRecipient(normalizedTarget, actor, target);
      events.push(...applyEffect(
        effectId,
        actor,
        recipient,
        effects,
        statLabels,
        {
          ...context,
          targetSide: normalizedTarget === "self" ? options.actorSide : options.targetSide,
        },
      ));
    }
  }

  return events;
}

function skillEffectRecipient(effectTarget, actor, target) {
  return normalizeEffectTarget(effectTarget) === "self" ? actor : target;
}

function elementFromWeakTargetStat(targetStat) {
  const match = safeText(targetStat).match(/^weak_(fire|water|thunder|ice|dragon)$/);
  return match?.[1] ?? "";
}

function elementFromResistanceEffectId(effectId) {
  const match = safeText(effectId).match(/^(fire|water|thunder|ice|dragon)_weak_(?:up|down)$/);
  return match?.[1] ?? "";
}

function resistanceEffectElement(effect) {
  return (
    elementFromWeakTargetStat(effect?.target_stat ?? effect?.targetStat) ||
    elementFromResistanceEffectId(effect?.effect_id ?? effect?.id)
  );
}

function resistanceWeakModDelta(effect) {
  const effectId = safeText(effect?.effect_id ?? effect?.id);
  const amount = Math.abs(number(effect?.damage_value ?? effect?.damageValue));
  if (effectId.endsWith("_weak_up")) return amount;
  if (effectId.endsWith("_weak_down")) return -amount;

  const name = safeText(effect?.name).toLowerCase();
  if (name.endsWith("down")) return amount;
  if (name.endsWith("up")) return -amount;
  return 0;
}

function applyResistanceEffect(effect, actor, target) {
  const element = resistanceEffectElement(effect);
  const delta = resistanceWeakModDelta(effect);
  if (!element || !delta) return [];

  const weakMods = ensureFighterWeakMods(target);
  const current = weakMods[element];
  const beforeValue = current.value;
  current.value = clamp(current.value + delta, TEMP_WEAK_MOD_MIN, TEMP_WEAK_MOD_MAX);
  current.turns = Math.max(0, Math.floor(number(effect.turn)));
  return effectStartLogEvents(
    effect,
    actor,
    target,
    { changed: current.value - beforeValue },
    `${target.name}は${effect.name}になった！`,
  );
}

function applyHealEffect(effect, actor, target) {
  const amount = Math.max(0, Math.abs(effect.damage_value));
  if (amount <= 0) return [];

  if (effect.target_stat === "hp") {
    const beforeHp = target.hp;
    target.hp = Math.min(target.maxHp, target.hp + amount);
    const healed = target.hp - beforeHp;
    if (healed > 0) {
      return effectStartLogEvents(
        effect,
        actor,
        target,
        { changed: healed },
        `${target.name}は ${healed} 回復した！`,
      );
    }
    return [];
  }

  if (effect.target_stat === "en") {
    const beforeEnergy = target.energy;
    target.energy = clamp(target.energy + amount, 0, target.maxEnergy);
    const recovered = target.energy - beforeEnergy;
    if (recovered > 0) {
      return effectStartLogEvents(
        effect,
        actor,
        target,
        { changed: recovered },
        `${target.name}のENが ${recovered} 回復した！`,
      );
    }
  }

  return [];
}

function applyEnergyEffect(effect, actor, target) {
  if (effect.target_stat !== "en") return [];

  const amount = Math.max(0, Math.abs(effect.damage_value));
  if (amount <= 0) return [];

  if (effect.turn <= 0) {
    const beforeEnergy = target.energy;
    const nextEnergy = effect.effect_group === "energy_up"
      ? target.energy + amount
      : target.energy - amount;
    target.energy = clamp(nextEnergy, 0, target.maxEnergy);
    const changed = target.energy - beforeEnergy;
    if (changed > 0) {
      return effectStartLogEvents(
        effect,
        actor,
        target,
        { changed },
        `${target.name}のENが ${changed} 増えた！`,
      );
    }
    if (changed < 0) {
      return effectStartLogEvents(
        effect,
        actor,
        target,
        { changed },
        `${target.name}のENが ${Math.abs(changed)} 減った！`,
      );
    }
    return [];
  }

  return addTimedStatusEffect(effect, actor, target);
}

function twoTurnBattleEffectId(move) {
  return [
    [move.battle_effect1, move.battle_effect_chance1],
    [move.battle_effect2, move.battle_effect_chance2],
  ].find(([effectId, chance]) => (
    TWO_TURN_BATTLE_EFFECT_IDS.has(effectId) && chance > 0
  ))?.[0] ?? "";
}

function hasSetupOnlyDelayedAttackBattleEffect(move) {
  return [
    [move.battle_effect1, move.battle_effect_chance1],
    [move.battle_effect2, move.battle_effect_chance2],
  ].some(([effectId, chance]) => (
    chance > 0 && DELAYED_ATTACK_SETUP_ONLY_EFFECT_IDS.has(effectId)
  ));
}

function delayedHealAmount(effect, target) {
  if (effect.damage_type === "percent_maxhp") {
    return Math.max(0, Math.round(target.maxHp * ((effect.damage_value || 0) / 100)));
  }
  return Math.max(0, Math.round(effect.damage_value || 0));
}

function delayedEffectMove(effect) {
  if (!effect.delayedMove) return null;
  return {
    skill_id: effect.id,
    name: effect.delayedMove.name || effect.name,
    category: "attack",
    power: Math.max(1, number(effect.delayedMove.power, 1)),
    element: safeText(effect.delayedMove.element, "none"),
    attack_type: safeText(effect.delayedMove.attack_type, "special"),
    hit_type: safeText(effect.delayedMove.hit_type, "sure_hit"),
    animation_id: safeText(effect.delayedMove.animation_id),
    animation_duration_ms: Math.max(0, number(effect.delayedMove.animation_duration_ms)),
    repeat_count: Math.max(0, number(effect.delayedMove.repeat_count)),
    isBattleEffectDamage: true,
    target: "enemy",
  };
}

function effectiveEnergyCharge(fighter) {
  const baseCharge = Math.max(0, fighter?.base?.energy_charge || 0);
  const modifier = fighterEnergyChargeModifier(fighter);
  return Math.max(0, baseCharge + modifier);
}

function effectiveRegenValue(fighter) {
  const baseRegen = Math.max(0, fighter?.base?.regen_value || 0);
  const modifier = fighter?.statMods?.regen_value || 0;
  const item = typeof geneOrderEquipment === "undefined" ? null : geneOrderEquipment.activeBattleItem(fighter);
  return typeof geneOrderEquipment === "undefined"
    ? Math.max(0, Math.round(baseRegen + modifier))
    : geneOrderEquipment.hpNaturalRecoveryValue(baseRegen, modifier, item);
}

function fighterEnergyChargeModifier(fighter) {
  if (!fighter) return 0;
  return fighter.statuses.reduce((total, status) => {
    if (status.targetStat !== "en") return total;
    const amount = Math.max(0, Math.abs(status.damageValue || 0));
    if (status.group === "energy_up") return total + amount;
    if (status.group === "energy_down") return total - amount;
    return total;
  }, 0);
}

function tickWeakModsAfterRound(fighter) {
  if (!fighter) return;
  const weakMods = ensureFighterWeakMods(fighter);
  for (const element of ELEMENT_TYPES) {
    const current = weakMods[element];
    if (current.turns <= 0) continue;
    current.turns -= 1;
    if (current.turns <= 0) {
      current.value = 0;
      current.turns = 0;
    }
  }
}

function effectiveStat(fighter, stat) {
  const item = typeof geneOrderEquipment === "undefined" ? null : geneOrderEquipment.activeBattleItem(fighter);
  const itemMultiplier = stat === "speed" && item?.effect === "sp_multiplier" && geneOrderEquipment.conditionMatches(item, fighter)
    ? Number(item.value) : 1;
  return Math.max(1, Math.round(fighter.base[stat] * (1 + (fighter.statMods[stat] || 0) / 100) * itemMultiplier));
}

function weaknessMultiplier(target, element) {
  if (!element || element === "none") return 1;
  return effectiveWeakPercent(target, element) / 100;
}

function effectiveWeakPercent(target, element) {
  const baseWeak = Math.round(number(target?.base?.weaknesses?.[element], 1) * 100);
  return baseWeak + temporaryWeakModValue(target, element);
}

function temporaryWeakModValue(target, element) {
  if (!target || !ELEMENT_TYPES.includes(element)) return 0;
  return ensureFighterWeakMods(target)[element].value;
}
