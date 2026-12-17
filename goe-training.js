const goeTraining = (() => {
  const rules = geneOrderTraining;
  const labels = { gene_assist: '遺伝子補助', learnset: '習得技', equipment: '装備品', individual: '個体', team: 'チーム' };
  const descriptions = {
    gene_assist: ['遺伝子補助ID', '遺伝子補助名', '物理攻撃倍率', '物理防御倍率', '特殊攻撃倍率', '特殊防御倍率', '素早さ倍率'],
    learnset: ['キャラクターID', 'キャラクター名（確認用）', '習得段階', '技ID'],
    equipment: ['装備ID', '装備品名', '装備可能種族', '効果説明', '発動タイミング', '効果タイプ', '効果量', '発動条件', '発動後に消滅するか', '装備品画像ID'],
    individual: ['個体ID', 'キャラクターID', ...rules.skillSlots.map((_, i) => '技' + (i + 1) + 'のID'), ...rules.stats.map(stat => stat.toUpperCase() + '強化ポイント'), '遺伝子補助ID', '装備ID'],
    team: ['チームID', 'チーム名', 'チーム説明', ...rules.teamSlots.map((_, i) => '個体' + (i + 1) + 'のID')],
  };
  const has = key => Object.hasOwn(labels, key);
  const find = (key, id, field = db[key]?.headers[0]) => db[key]?.rows.find(row => row[field] === id);
  const named = key => db[key].rows.filter(row => row.name?.trim());
  const usable = (key, id) => find(key, id)?.name?.trim();
  const validId = value => typeof value === 'string' && /^[^\s]+$/.test(value);
  const keyOf = (key, row) => key === 'learnset' ? JSON.stringify([row.character_id, row.skill_id]) : row[db[key].headers[0]];
  const displaySkill = skill => skill.name + ' · ' + skill.skill_id;

  function characterSpecies(characterId) {
    const species = masterIdLookup(db.species?.rows ?? [], 'species_id');
    return species.get(find('character', characterId)?.species_id);
  }

  function equipmentError(individual, equipment = find('equipment', individual.equipment_id)) {
    if (!individual.equipment_id) return '';
    if (!equipment) return 'equipment.csv に参照先がありません（' + individual.equipment_id + '）';
    if (!db.species) return '装備条件の確認には species.csv の読み込みが必要です。';
    if (!geneOrderEquipment.canEquip(equipment, characterSpecies(individual.character_id))) {
      return equipment.name + 'はこのキャラクターの種族では装備できません。装備を選び直すか解除してください。';
    }
    return '';
  }

  function equipmentReferenceErrors() {
    return db.individual.rows.flatMap(row => {
      const error = equipmentError(row);
      return error ? ['個体 ' + row.individual_id + '：' + error] : [];
    });
  }

  function equipmentSpeciesChangeError(old, replacement) {
    const affected = db.individual.rows.filter(row => row.equipment_id === old.equipment_id && equipmentError(row, replacement));
    return affected.length ? '種族の変更で装備条件を満たさなくなる個体があります。\n' +
      affected.map(row => '個体 ' + row.individual_id).join('\n') : '';
  }

  function validate(types, rows) {
    const errors = [];
    const seen = new Set();
    const pairs = new Set();
    function reference(add, field, key, id, requireName = false) {
      if (!validId(id)) add(field, 'IDを選択してください');
      else if (!(requireName ? usable(key, id) : find(key, id))) add(field, key + '.csv に参照先がありません（' + id + '）');
    }
    for (const [index, row] of rows.entries()) {
      const add = (field, message) => errors.push(types + '.csv ' + (index + 3) + '行 ' + field + '：' + message);
      const idField = db[types].headers[0];
      const id = keyOf(types, row);
      if (!validId(row[idField])) add(idField, '空白を含まないIDが必要です');
      if (seen.has(id)) add(idField, 'ID重複');
      seen.add(id);
      switch (types) {
        case 'gene_assist': {
          if (!row.name?.trim()) add('name', '名称を入力してください');
          const pair = rules.assistPair(row);
          if (!pair) add('pa–sp', '異なる能力に1.1と0.9を一つずつ設定するか、全て1.0にしてください');
          else {
            const pairKey = pair.up + '/' + pair.down;
            if (pairs.has(pairKey)) add('pa–sp', '補助の組み合わせが重複しています');
            pairs.add(pairKey);
          }
          break;
        }
        case 'learnset':
          reference(add, 'character_id', 'character', row.character_id, true);
          reference(add, 'skill_id', 'skill', row.skill_id, true);
          if (rules.integer(row.phase, 1) === null) add('phase', '1以上の整数が必要です');
          break;
        case 'individual': {
          reference(add, 'character_id', 'character', row.character_id, true);
          reference(add, 'assist_id', 'gene_assist', row.assist_id);
          if (find('gene_assist', row.assist_id) && !rules.assistPair(find('gene_assist', row.assist_id))) {
            add('assist_id', '参照先の補正倍率が不正です');
          }
          const equipmentIssue = equipmentError(row);
          if (equipmentIssue) add('equipment_id', equipmentIssue);
          const { points, total } = rules.pointAllocation(row);
          for (const [i, stat] of rules.stats.entries()) {
            if (points[i] === null) add(stat, '0〜' + rules.pointLimit + 'の整数が必要です');
          }
          if (total > rules.totalLimit) add('hp–sp', '合計は' + rules.totalLimit + 'ポイントまでです');
          const allowed = new Set(rules.learnedSkills(db.learnset.rows, row.character_id).map(learned => learned.skill_id));
          for (const slot of rules.skillSlots) {
            if (!row[slot]) continue;
            reference(add, slot, 'skill', row[slot], true);
            if (!allowed.has(row[slot])) add(slot, 'このキャラクターの習得技ではありません');
          }
          break;
        }
        case 'equipment':
          geneOrderEquipment.validate(row, {
            species: db.species?.rows, elements: db.element?.rows, statCondition: geneOrderPassives.statCondition,
          }, add);
          break;
        case 'team': {
          if (!row.name?.trim()) add('name', '名称を入力してください');
          const slots = rules.teamSlots.filter(slot => row[slot]);
          if (!slots.length) add('individual1–6', '1体以上の個体を選択してください');
          for (const slot of slots) reference(add, slot, 'individual', row[slot]);
          break;
        }
      }
    }
    return errors;
  }

  function references(key, row) {
    if (!row) return [];
    const matched = [];
    if (key === 'individual') {
      for (const team of db.team.rows) {
        if (rules.teamSlots.some(slot => team[slot] === row.individual_id)) matched.push('チーム ' + team.name + '（' + team.team_id + '）');
      }
    } else if (key === 'equipment') {
      for (const individual of db.individual.rows) {
        if (individual.equipment_id === row.equipment_id) matched.push('個体 ' + individual.individual_id);
      }
    } else if (key === 'gene_assist' || key === 'learnset' || key === 'character' || key === 'skill') {
      for (const individual of db.individual.rows) {
        const skillUsed = rules.skillSlots.some(slot => individual[slot] === row.skill_id);
        if ((key === 'gene_assist' && individual.assist_id === row.assist_id)
          || (key === 'character' && individual.character_id === row.character_id)
          || (key === 'skill' && skillUsed)
          || (key === 'learnset' && individual.character_id === row.character_id && skillUsed)) {
          matched.push('個体 ' + individual.individual_id);
        }
      }
      for (const learned of db.learnset.rows) {
        if ((key === 'character' && learned.character_id === row.character_id) || (key === 'skill' && learned.skill_id === row.skill_id)) {
          matched.push('習得技 ' + learned.character_id + ' / ' + learned.skill_id);
        }
      }
    }
    return matched;
  }

  function removalError(key, row) {
    if (!row) return '';
    if (key === 'individual' && !db.team.source) return '参照確認のため team.csv を読み込んでください。';
    if (key === 'equipment' && !db.individual.source) return '参照確認のため individual.csv を読み込んでください。';
    const used = references(key, row);
    return used.length ? '参照中のため変更できません。\n' + used.join('\n') : '';
  }

  function defaults(key) {
    if (key === 'gene_assist') return rules.assistMultipliers('', '');
    if (key === 'learnset') return { character_id: characterFilter, phase: '1', character_name: find('character', characterFilter)?.name ?? '' };
    if (key === 'equipment') return { consumable: 'FALSE' };
    if (key === 'individual') {
      return { ...Object.fromEntries(rules.stats.map(stat => [stat, '0'])),
        assist_id: db.gene_assist.rows.find(row => rules.assistPair(row)?.up === '')?.assist_id ?? '' };
    }
    return {};
  }

  function updateNames(data) {
    for (const row of data.rows) {
      const name = find('character', row.character_id)?.name;
      if (name && row.character_name !== name) {
        row.character_name = name;
        data.dirty = true;
      }
    }
  }

  // All pairs in the official catalog are occupied. A replacement exchanges the two pairs.
  function stageRows(key, data, row, index) {
    const rows = data.rows.slice();
    let swapped = null;
    if (key === 'gene_assist' && index >= 0) {
      const oldPair = rules.assistPair(rows[index]);
      const newPair = rules.assistPair(row);
      if (oldPair && newPair && (oldPair.up !== newPair.up || oldPair.down !== newPair.down)) {
        const otherIndex = rows.findIndex((other, i) => {
          const pair = rules.assistPair(other);
          return i !== index && pair?.up === newPair.up && pair.down === newPair.down;
        });
        if (otherIndex >= 0) {
          swapped = rows[otherIndex];
          rows[otherIndex] = { ...swapped, ...rules.assistMultipliers(oldPair.up, oldPair.down) };
        }
      }
    }
    rows[index < 0 ? rows.length : index] = { ...row };
    return { rows, swapped };
  }

  let characterFilter = '';
  let equipmentSpeciesFilter = '';
  let equipmentEffectFilter = '';
  const speciesOptions = () => (db.species?.rows ?? []).map(row => [row.species_id, row.name + ' · ' + row.species_id]);
  const effectOptions = () => Object.entries(geneOrderEquipment.effects).map(([id, effect]) => [id, effect.name + ' · ' + id]);
  function renderListFilter(key, container) {
    container.replaceChildren();
    if (key === 'equipment') {
      select(container, '種族で絞り込み', speciesOptions(), equipmentSpeciesFilter, value => {
        equipmentSpeciesFilter = value;
        list();
      }, '全種族');
      select(container, '効果で絞り込み', effectOptions(), equipmentEffectFilter, value => {
        equipmentEffectFilter = value;
        list();
      }, '全効果');
      return;
    }
    if (key !== 'learnset') return;
    select(container, 'キャラクターで絞り込み', characterOptions(), characterFilter, value => {
      characterFilter = value;
      openRow(db.learnset.rows.findIndex(row => row.character_id === value || !value));
    }, '全キャラクター');
  }

  function visible(key, row) {
    if (key === 'equipment') {
      return (!equipmentSpeciesFilter || geneOrderEquipment.canEquip(row, equipmentSpeciesFilter)) &&
        (!equipmentEffectFilter || row.effect === equipmentEffectFilter);
    }
    return key !== 'learnset' || !characterFilter || row.character_id === characterFilter;
  }

  function rowLabel(key, row) {
    if (key === 'learnset') {
      const skill = find('skill', row.skill_id);
      return (find('character', row.character_id)?.name || row.character_name || row.character_id) +
        ' · ' + (skill?.name || row.skill_id) + ' · phase ' + row.phase;
    }
    if (key === 'individual') return row.individual_id + ' · ' + (find('character', row.character_id)?.name || row.character_id);
    if (key === 'equipment') {
      const species = geneOrderEquipment.speciesIds(row).map(id => find('species', id, 'species_id')?.name ?? id).join('・');
      return [row.name, row.equipment_id, species, geneOrderEquipment.effectOf(row.effect)?.name].filter(Boolean).join(' · ');
    }
    return row.name + ' · ' + row[db[key].headers[0]];
  }

  function characterOptions() {
    return named('character').map(row => [row.character_id, row.name + ' · ' + row.character_id]);
  }

  function field(parent, title, control) {
    const label = el('label', title);
    control.setAttribute('aria-label', title);
    label.append(control);
    parent.append(label);
    return control;
  }

  function select(parent, title, entries, value, change, empty = '選択してください') {
    const input = el('select');
    const options = [['', empty], ...entries];
    if (value && !options.some(([id]) => id === value)) options.push([value, '参照先不明 · ' + value]);
    for (const [id, label] of options) {
      const option = el('option', label);
      option.value = id;
      input.append(option);
    }
    input.value = value || '';
    input.onchange = () => change(input.value);
    return field(parent, title, input);
  }

  function input(parent, title, key, { multiline = false, numeric = false, change } = {}) {
    const control = el(multiline ? 'textarea' : 'input');
    if (numeric) control.inputMode = 'numeric';
    control.value = draft[key] ?? '';
    control.oninput = () => {
      draft[key] = control.value;
      change?.();
    };
    return field(parent, title, control);
  }

  function button(parent, title, action, disabled = false) {
    const control = el('button', title);
    control.type = 'button';
    control.disabled = disabled;
    control.onclick = action;
    parent.append(control);
    return control;
  }

  function box(parent, className) {
    const control = el('div');
    control.className = className;
    parent.append(control);
    return control;
  }

  function equipmentImage(container, id, name) {
    container.replaceChildren();
    if (!id) return;
    const path = geneOrderEquipment.imagePath(id);
    if (!path) {
      container.append(el('p', '画像IDの形式が不正です。'));
      return;
    }
    const image = el('img');
    image.alt = (name || '装備品') + 'の画像';
    image.onerror = () => container.replaceChildren(el('p', '画像が見つかりません（' + id + '）'));
    container.append(image);
    image.src = path;
  }

  function equipmentDetails(container, id) {
    container.replaceChildren();
    if (!id) {
      container.append(el('p', '装備なし'));
      return;
    }
    const equipment = find('equipment', id);
    if (!equipment) {
      container.append(el('p', '装備品参照先不明（' + id + '）'));
      return;
    }
    container.append(el('strong', equipment.name));
    if (equipment.description) container.append(el('p', equipment.description));
    equipmentImage(box(container, 'equipment-details'), equipment.image_id, equipment.name);
  }

  function renderEquipment(grid) {
    input(grid, '装備品ID', 'equipment_id');
    input(grid, '装備品名', 'name');
    const species = el('fieldset');
    species.className = 'wide';
    species.append(el('legend', '装備可能種族'));
    const choices = box(species, 'equipment-species');
    const selectedSpecies = new Set(geneOrderEquipment.speciesIds(draft));
    const speciesEntries = speciesOptions();
    const unknown = [...selectedSpecies].filter(id => !speciesEntries.some(([value]) => value === id));
    if (!db.species) species.append(el('p', '種族を選択するには species.csv を読み込んでください。'));
    for (const [id, name] of [...speciesEntries, ...unknown.map(id => [id, '不明な種族ID（' + id + '）'])]) {
      const control = el('input');
      control.type = 'checkbox';
      control.checked = selectedSpecies.has(id);
      control.onchange = () => {
        if (control.checked) selectedSpecies.add(id);
        else selectedSpecies.delete(id);
        draft.species = [...selectedSpecies].join('|');
      };
      field(choices, name, control);
    }
    grid.append(species);
    input(grid, '効果説明', 'description', { multiline: true }).parentElement.classList.add('wide');
    select(grid, '効果タイプ', effectOptions(), draft.effect, value => {
      draft.effect = value;
      draft.trigger = geneOrderEquipment.effectOf(value)?.trigger ?? '';
      draft.condition = '';
      renderForm();
    });
    select(grid, '発動タイミング', Object.entries(geneOrderEquipment.triggers), draft.trigger, value => { draft.trigger = value; });
    const amount = input(grid, '効果量', 'value');
    amount.inputMode = geneOrderEquipment.effectOf(draft.effect)?.value === 'integer' ? 'numeric' : 'decimal';
    const condition = geneOrderEquipment.effectOf(draft.effect)?.condition;
    if (condition === 'selfHp') {
      input(grid, '発動条件', 'condition').placeholder = 'self_hp_lte:1/2';
    } else if (condition === 'attackType' || condition === 'element') {
      const conditions = condition === 'attackType'
        ? Object.entries(geneOrderEquipment.attackTypes).map(([id, name]) => ['attack_type:' + id, name])
        : (db.element?.rows ?? []).map(row => ['element:' + row.element_id, row.name + ' · ' + row.element_id]);
      select(grid, '発動条件', conditions, draft.condition, value => { draft.condition = value; });
      if (condition === 'element' && !db.element) grid.append(el('p', '属性を選択するには element.csv を読み込んでください。'));
    } else {
      const control = input(grid, '発動条件', 'condition');
      control.placeholder = '条件なし';
      control.disabled = !draft.condition;
    }
    select(grid, '消費型', [['FALSE', '非消費型（FALSE）'], ['TRUE', '消費型（TRUE）']], draft.consumable, value => { draft.consumable = value; });
    input(grid, '装備品画像ID', 'image_id', { change: () => equipmentImage(preview, draft.image_id, draft.name) }).placeholder = '任意 · asset/equipment 内';
    const preview = box(grid, 'wide equipment-details');
    equipmentImage(preview, draft.image_id, draft.name);
  }

  function renderAssist(grid) {
    const id = input(grid, '遺伝子補助ID', 'assist_id');
    id.readOnly = selected >= 0;
    input(grid, '名称', 'name');
    const choices = rules.boostedStats.map(stat => [stat, stat.toUpperCase()]);
    let { up, down } = rules.assistPair(draft) ?? { up: '', down: '' };
    const set = (edit = true) => {
      const multipliers = rules.assistMultipliers(up, down);
      if (edit) Object.assign(draft, multipliers ?? Object.fromEntries(rules.boostedStats.map(stat => [stat, ''])));
      status.textContent = multipliers ? rules.boostedStats.map(stat => stat.toUpperCase() + ' ×' + Number(multipliers[stat]).toFixed(1)).join(' / ')
        : '異なる能力を両方選ぶか、両方を「なし」にしてください。';
    };
    const upControl = select(grid, '強化能力', choices, up, value => { up = value; set(); }, 'なし');
    const downControl = select(grid, '低下能力', choices, down, value => { down = value; set(); }, 'なし');
    const status = box(grid, 'wide training-summary');
    button(grid, '補助なしにする', () => {
      up = down = upControl.value = downControl.value = '';
      set();
    });
    if (rules.assistPair(draft)) set(false);
    else status.textContent = 'CSVの補正倍率が不正です。強化能力と低下能力を選び直してください。';
  }

  function skillDetails(container, skill) {
    container.replaceChildren();
    if (!skill) return;
    container.append(el('strong', displaySkill(skill)));
    container.append(el('p', [skill.element, skill.element2 === 'none' ? '' : skill.element2,
      skill.category, skill.attack_type === 'none' ? '' : skill.attack_type, '威力 ' + skill.power, 'EN ' + skill.cost].filter(Boolean).join(' · ')));
    if (skill.text) container.append(el('p', skill.text));
  }

  function renderLearnset(grid) {
    select(grid, 'キャラクター', characterOptions(), draft.character_id, value => {
      draft.character_id = value;
      draft.character_name = find('character', value)?.name ?? '';
      draft.skill_id = '';
      renderForm();
    });
    input(grid, '習得phase', 'phase', { numeric: true });
    const count = rules.learnedSkills(db.learnset.rows, draft.character_id).length;
    box(grid, 'wide training-summary').textContent = '登録済みの習得可能技 ' + count + ' 件';
    const search = el('input');
    field(grid, '技名・IDで検索', search);
    const skills = named('skill');
    const options = values => Array.from(new Set(values.filter(Boolean)), value => [value, value]);
    let element = '';
    let category = '';
    let attackType = '';
    select(grid, '属性', options(skills.flatMap(skill => [skill.element, skill.element2 === 'none' ? '' : skill.element2])), '', value => { element = value; refresh(); }, '全属性');
    select(grid, '技分類', options(skills.map(skill => skill.category)), '', value => { category = value; refresh(); }, '全分類');
    select(grid, '攻撃タイプ', options(skills.map(skill => skill.attack_type)), '', value => { attackType = value; refresh(); }, '全タイプ');
    const skillField = box(grid, 'wide');
    const detail = box(grid, 'wide training-summary');
    function refresh() {
      const registered = new Set(db.learnset.rows.filter((row, i) => i !== selected && row.character_id === draft.character_id).map(row => row.skill_id));
      const query = search.value.trim().toLowerCase();
      const choices = skills.filter(skill => skill.skill_id === draft.skill_id || (
        !registered.has(skill.skill_id) && displaySkill(skill).toLowerCase().includes(query)
        && (!element || skill.element === element || skill.element2 === element)
        && (!category || skill.category === category) && (!attackType || skill.attack_type === attackType)
      ));
      skillField.replaceChildren();
      select(skillField, '習得技（候補 ' + choices.length + ' 件）', choices.map(skill => [skill.skill_id, displaySkill(skill)]), draft.skill_id, value => {
        draft.skill_id = value;
        skillDetails(detail, find('skill', value));
      }).disabled = !draft.character_id;
      skillDetails(detail, find('skill', draft.skill_id));
    }
    search.oninput = refresh;
    refresh();
  }

  function statTable(container, row, compare) {
    const character = find('character', row.character_id);
    const trained = rules.calculateStats(character, row, find('gene_assist', row.assist_id));
    if (!trained) return;
    const table = el('table');
    const header = el('tr');
    for (const title of ['能力', ...(compare ? ['基礎'] : []), '育成後', 'ランク']) header.append(el('th', title));
    table.append(header);
    for (const [stat, key] of Object.entries(rules.statFields)) {
      const tr = el('tr');
      tr.append(el('th', stat.toUpperCase()));
      if (compare) tr.append(el('td', character[key]));
      tr.append(el('td', String(trained[key])));
      const rank = goStatRank(key, trained[key]);
      const grade = el('td', rank.letter);
      grade.style.color = rank.color;
      tr.append(grade);
      table.append(tr);
    }
    container.append(table);
  }

  function renderIndividual(grid) {
    input(grid, '個体ID', 'individual_id');
    select(grid, 'キャラクター', characterOptions(), draft.character_id, value => {
      if (draft.character_id === value) return;
      draft.character_id = value;
      for (const slot of rules.skillSlots) draft[slot] = '';
      renderForm();
    });
    const learned = rules.learnedSkills(db.learnset.rows, draft.character_id);
    const moves = learned.flatMap(row => {
      const skill = find('skill', row.skill_id);
      return skill?.name ? [[row.skill_id, displaySkill(skill) + ' · phase ' + row.phase]] : [];
    });
    for (const [i, slot] of rules.skillSlots.entries()) {
      select(grid, '技 ' + (i + 1), moves, draft[slot], value => { draft[slot] = value; }, '未設定');
    }
    select(grid, '遺伝子補助', db.gene_assist.rows.map(row => [row.assist_id, row.name + ' · ' + row.assist_id]),
      draft.assist_id, value => { draft.assist_id = value; refresh(); });
    const speciesId = characterSpecies(draft.character_id);
    const equipmentOptions = db.equipment.rows.filter(row => geneOrderEquipment.canEquip(row, speciesId))
      .map(row => [row.equipment_id, row.name + ' · ' + row.equipment_id]);
    if (draft.equipment_id && !equipmentOptions.some(([id]) => id === draft.equipment_id)) {
      const old = find('equipment', draft.equipment_id);
      equipmentOptions.push([draft.equipment_id, '再選択が必要 · ' + (old?.name || draft.equipment_id)]);
    }
    select(grid, '装備品', equipmentOptions, draft.equipment_id, value => {
      draft.equipment_id = value;
      refreshEquipment();
    }, '装備なし');
    const equipmentNotice = box(grid, 'wide equipment-warning');
    equipmentNotice.setAttribute('role', 'status');
    const equipmentSummary = box(grid, 'wide equipment-details');
    function refreshEquipment() {
      equipmentNotice.textContent = equipmentError(draft) ||
        (draft.character_id && !db.species ? '装備候補の表示には species.csv を読み込んでください。' : '');
      equipmentDetails(equipmentSummary, draft.equipment_id);
    }
    refreshEquipment();
    grid.append(el('strong', 'ジーンオーダー（能力強化ポイント配分）'));
    const points = box(grid, 'wide fields training-points');
    const controls = new Map();
    for (const stat of rules.stats) {
      const group = box(points, 'training-point');
      const control = input(group, stat.toUpperCase(), stat, { numeric: true, change: () => refresh() });
      controls.set(stat, control);
      const actions = box(group, 'training-actions');
      for (const [delta, title] of [[-1, '−'], [1, '＋']]) {
        const step = button(actions, title, () => {
          const current = rules.integer(draft[stat], 0, rules.pointLimit) ?? 0;
          const next = current + delta;
          const other = rules.stats.filter(key => key !== stat).reduce((sum, key) => sum + (rules.integer(draft[key], 0, rules.pointLimit) ?? 0), 0);
          if (next < 0 || next > rules.pointLimit || (delta > 0 && other + next > rules.totalLimit)) return;
          control.value = draft[stat] = String(next);
          refresh();
        });
        step.setAttribute('aria-label', stat.toUpperCase() + (delta < 0 ? 'を1減らす' : 'を1増やす'));
      }
    }
    const summary = box(grid, 'wide training-summary');
    button(grid, 'ポイント配分を初期化', () => {
      for (const [stat, control] of controls) control.value = draft[stat] = '0';
      refresh();
    });
    const comparison = box(grid, 'wide training-summary');
    function refresh() {
      const { total, valid } = rules.pointAllocation(draft);
      summary.textContent = total === null ? '各能力は0〜32の整数で入力してください。'
        : '使用済み ' + total + ' / 65 · 残り ' + (65 - total) + (valid ? '' : '（合計上限を超えています）');
      comparison.replaceChildren();
      statTable(comparison, draft, true);
    }
    refresh();
  }

  function teamMember(container, individual) {
    if (!individual) return;
    const character = find('character', individual.character_id);
    const imagePath = characterImagePath(character?.image);
    if (imagePath) {
      const image = el('img');
      image.alt = character.name;
      image.loading = 'lazy';
      const candidates = characterImageCandidates(character.image);
      image.src = candidates.shift();
      image.onerror = () => { if (candidates.length) image.src = candidates.shift(); else image.hidden = true; };
      container.append(image);
    }
    container.append(el('strong', character?.name || individual.character_id));
    const assist = find('gene_assist', individual.assist_id);
    container.append(el('p', '遺伝子補助 · ' + (assist?.name || individual.assist_id)));
    equipmentDetails(box(container, 'equipment-details'), individual.equipment_id);
    statTable(container, individual, false);
    const list = el('ul');
    for (const slot of rules.skillSlots) {
      const id = individual[slot];
      if (id) list.append(el('li', find('skill', id)?.name || id));
    }
    if (list.childNodes.length) container.append(list);
    else container.append(el('p', '技未設定'));
  }

  function renderTeam(grid) {
    input(grid, 'チームID', 'team_id');
    input(grid, 'チーム名', 'name');
    input(grid, 'チーム説明', 'description', { multiline: true }).parentElement.classList.add('wide');
    const entries = db.individual.rows.map(row => [row.individual_id, rowLabel('individual', row)]);
    for (const [index, slot] of rules.teamSlots.entries()) {
      const member = box(grid, 'training-member');
      const summary = el('div');
      const refresh = () => {
        summary.replaceChildren();
        teamMember(summary, find('individual', draft[slot]));
      };
      select(member, '個体 ' + (index + 1), entries, draft[slot], value => {
        draft[slot] = value;
        renderForm();
      }, '空き枠');
      const order = box(member, 'training-actions');
      for (const [delta, title] of [[-1, '前へ'], [1, '後ろへ']]) {
        const other = rules.teamSlots[index + delta];
        button(order, title, () => {
          [draft[slot], draft[other]] = [draft[other], draft[slot]];
          renderForm();
        }, !other || !draft[slot]);
      }
      member.append(summary);
      refresh();
    }
  }

  const renderers = { gene_assist: renderAssist, learnset: renderLearnset, equipment: renderEquipment, individual: renderIndividual, team: renderTeam };
  function render(key) {
    $('stats').textContent = '';
    renderers[key](box($('form'), 'fields training-fields'));
  }

  return { labels, descriptions, has, keyOf, validate, removalError, equipmentReferenceErrors, equipmentSpeciesChangeError, defaults, updateNames, stageRows,
    renderListFilter, visible, rowLabel, render };
})();
