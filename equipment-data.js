// Data rules shared by equipment editors. No battle state or effect execution.
const geneOrderEquipment = (() => {
  const triggers = Object.freeze({
    'battle-start': '戦闘開始時',
    'stat-multiplier': '能力値の計算時',
    'incoming-damage': '被ダメージ計算時',
    continuous: '常時',
  });
  const effects = Object.freeze({
    en_add: Object.freeze({ name: 'EN加算', trigger: 'battle-start', value: 'integer', condition: 'none' }),
    sp_multiplier: Object.freeze({ name: 'SP倍率', trigger: 'stat-multiplier', value: 'multiplier', condition: 'selfHp' }),
    conditional_damage_multiplier: Object.freeze({ name: '分類別被ダメージ倍率', trigger: 'incoming-damage', value: 'reduction', condition: 'attackType' }),
    element_damage_multiplier: Object.freeze({ name: '属性別被ダメージ倍率', trigger: 'incoming-damage', value: 'reduction', condition: 'element' }),
    regen_multiplier: Object.freeze({ name: '回復力倍率', trigger: 'continuous', value: 'multiplier', condition: 'none' }),
  });
  const attackTypes = Object.freeze({ physical: '物理', special: '特殊', all: '全分類' });
  const speciesIds = row => row.species ? row.species.split('|') : [];
  const canEquip = (row, speciesId) => Boolean(speciesId && speciesIds(row).includes(speciesId));
  const effectOf = id => Object.hasOwn(effects, id) ? effects[id] : undefined;

  function imagePath(id) {
    if (!id || /[\\/:*?"<>|\u0000-\u001f]/.test(id) || id === '.' || id === '..' || id !== id.trim()) return '';
    const file = /\.[a-z0-9]+$/i.test(id) ? id : id + '.png';
    if (!/\.(png|webp|gif|jpe?g)$/i.test(file)) return '';
    return './asset/equipment/' + encodeURIComponent(file);
  }

  function validate(row, { species, elements, statCondition }, add) {
    if (!row.name?.trim()) add('name', '名称を入力してください');
    const allowed = speciesIds(row);
    if (allowed.length === 0) add('species', '装備可能種族を選択してください');
    else if (!species) add('species', 'species.csv を読み込んでください');
    else {
      const ids = new Set(species.map(item => item.species_id));
      for (const id of allowed) {
        if (!id || !ids.has(id)) add('species', '不明な種族ID（' + id + '）');
      }
      if (new Set(allowed).size !== allowed.length) add('species', '種族IDが重複しています');
    }
    if (!['TRUE', 'FALSE'].includes(row.consumable)) add('consumable', 'TRUE または FALSE を選択してください');
    if (row.image_id && !imagePath(row.image_id)) add('image_id', '画像IDまたは画像ファイル名を指定してください');

    const effect = effectOf(row.effect);
    if (!effect) {
      add('effect', '定義済みの効果タイプを選択してください');
      return;
    }
    if (row.trigger !== effect.trigger) add('trigger', 'この効果の発動タイミングは「' + triggers[effect.trigger] + '」です');
    const value = Number(row.value);
    const decimal = /^(?:\d+|\d*\.\d+)$/.test(row.value ?? '');
    const isInteger = /^\d+$/.test(row.value ?? '') && Number.isSafeInteger(value);
    if (!decimal || !Number.isFinite(value) || value <= 0 ||
        (effect.value === 'integer' && !isInteger) || (effect.value === 'reduction' && value > 1)) {
      const range = { integer: '正の整数', multiplier: '0より大きい数値', reduction: '0より大きく1以下の数値' };
      add('value', range[effect.value] + 'を入力してください');
    }

    const condition = row.condition ?? '';
    switch (effect.condition) {
      case 'none':
        if (condition) add('condition', 'この効果の発動条件は空欄にしてください');
        break;
      case 'selfHp':
        if (statCondition(condition)?.kind !== 'self') add('condition', '自身のHP条件を指定してください（例：self_hp_lte:1/2）');
        break;
      case 'attackType':
        if (!Object.hasOwn(attackTypes, condition.split(':')[1]) || !/^attack_type:[^:]+$/.test(condition)) {
          add('condition', '攻撃分類を選択してください');
        }
        break;
      case 'element':
        if (!elements) add('condition', 'element.csv を読み込んでください');
        else if (!elements.some(item => condition === 'element:' + item.element_id)) add('condition', '正式な属性IDを選択してください');
        break;
    }
  }

  function ratio(value) {
    const match = /^(\d+)\/(\d+)$/.exec(value ?? "");
    if (!match) return null;
    const numerator = Number(match[1]), denominator = Number(match[2]);
    return Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator) && denominator > 0 && numerator <= denominator
      ? numerator / denominator : null;
  }

  function conditionMatches(item, fighter, move = null) {
    const condition = item?.condition ?? "";
    if (!condition) return true;
    if (condition.startsWith("self_hp_lte:")) {
      const threshold = ratio(condition.slice("self_hp_lte:".length));
      return threshold !== null && fighter.maxHp > 0 && fighter.hp / fighter.maxHp <= threshold;
    }
    if (condition.startsWith("attack_type:")) return move?.attack_type === condition.slice("attack_type:".length);
    if (condition.startsWith("element:")) {
      const element = condition.slice("element:".length);
      return Boolean(element) && [move?.element, move?.element2].includes(element);
    }
    return false;
  }

  function activeBattleItem(fighter) {
    return fighter?.equipmentState?.equipmentId && !fighter.equipmentState.consumed
      ? fighter.equipmentDefinition ?? null : null;
  }

  function hpNaturalRecoveryValue(baseValue, modifier = 0, item = null) {
    const base = Math.max(0, Number(baseValue) || 0);
    const adjusted = base + (Number(modifier) || 0);
    if (item?.effect !== "regen_multiplier") return Math.max(0, Math.round(adjusted));
    return Math.max(0, Math.floor(adjusted * Number(item.value)));
  }

  function validateBattleCatalog(rows, { speciesIds: knownSpecies = null, elementIds: knownElements = null } = {}) {
    const map = new Map();
    const species = knownSpecies ? new Set(knownSpecies) : null;
    const elements = knownElements ? new Set(knownElements) : null;
    for (const row of rows ?? []) {
      if (row?.equipment_id === "装備ID" && row?.name === "装備品名") continue;
      const effect = effectOf(row?.effect);
      const amount = Number(row?.value);
      const itemSpecies = speciesIds(row);
      const condition = String(row?.condition ?? "");
      const conditionValid = effect?.condition === "none" ? !condition :
        effect?.condition === "selfHp" ? condition.startsWith("self_hp_lte:") && ratio(condition.slice("self_hp_lte:".length)) !== null :
          effect?.condition === "attackType" ? /^attack_type:(physical|special|all)$/.test(condition) :
            effect?.condition === "element" ? /^element:[a-z][a-z0-9_]*$/.test(condition) &&
              (!elements || elements.has(condition.slice("element:".length))) : false;
      if (!row?.equipment_id || map.has(row.equipment_id) || !row.name || !effect || row.trigger !== effect.trigger ||
          !Number.isFinite(amount) || amount <= 0 || effect.value === "reduction" && amount > 1 ||
          effect.value === "integer" && !Number.isSafeInteger(amount) || !conditionValid || itemSpecies.length === 0 ||
          new Set(itemSpecies).size !== itemSpecies.length || species && itemSpecies.some(id => !species.has(id)) ||
          !["TRUE", "FALSE"].includes(row.consumable)) throw new Error("equipment.csv の戦闘効果定義が不正です。");
      map.set(row.equipment_id, Object.freeze({ ...row, value: amount, speciesIds: Object.freeze(itemSpecies) }));
    }
    return map;
  }

  return Object.freeze({ triggers, effects, attackTypes, effectOf, speciesIds, canEquip, imagePath, validate,
    ratio, conditionMatches, activeBattleItem, hpNaturalRecoveryValue, validateBattleCatalog });
})();
