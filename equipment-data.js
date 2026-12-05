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

  return Object.freeze({ triggers, effects, attackTypes, effectOf, speciesIds, canEquip, imagePath, validate });
})();
