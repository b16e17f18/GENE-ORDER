const GO_EFFECT_ALIASES = new Map(["heal_half", "drain_50", "heal_en"].map((id) => [id, `bf_${id}`]));
const GO_RANK_EFFECT_ALIAS = /^(?:pa|pd|sa|sd|sp)_(?:down|up)[1-6]$/;
const GO_BATTLE_EFFECT_ALIASES = new Map([
  ["dodge_guard", "bf_dodge_guard"], ["protect", "bf_half_guard"],
  ["shed_tail", "bf_shed_tail"], ["water_absorb_guard", "bf_water_absorb_guard"],
  ["water_super_effective", "bf_water_super_effective"],
]);

function canonicalizeGeneOrderSkill(row) {
  const skill = { ...row };
  for (const slot of [1, 2, 3]) {
    const field = `effect${slot}`;
    const id = row[field];
    skill[field] = GO_RANK_EFFECT_ALIAS.test(id) ? `bf_${id}` : GO_EFFECT_ALIASES.get(id) ?? id;
  }
  for (const slot of [1, 2]) {
    const field = `battle_effect${slot}`;
    skill[field] = GO_BATTLE_EFFECT_ALIASES.get(row[field]) ?? row[field];
  }
  if (row.power_rule === "hp_exact_1") skill.power_rule = "bf_hp_exact_1";
  return skill;
}

const GO_DATA_IDS = {
  characters: "character_id", passives: "passive_id", skills: "skill_id",
  passiveTypes: "passive_type_id", forms: "form_id",
  effects: "effect_id", battleEffects: "battle_effect_id", powerRules: "power_rule_id",
  elements: "element_id", effectiveness: "attack_element", species: "species_id", animations: "animation_id",
  equipment: "equipment_id",
};

const GO_REQUIRED_COLUMNS = {
  forms: ["character_id", "name", "trigger_type", "trigger_value", "hp", "pa", "pd", "sa", "sd", "sp", "regen_value", "evasion_percent", "cost_charge", "image_id", "hp_change_mode", "once_per_battle", "persist_on_switch"],
  passiveTypes: ["name", "handler", "phase", "target_kind", "value_type", "value_min", "value_max",
    "min_inclusive", "max_inclusive", "condition_kind", "aliases", "description"],
  characters: ["name", "element_1", "element_2", "species_id", "evasion_percent", "image", "passive_id",
    "hp", "phy_atk", "phy_def", "sp_atk", "sp_def", "speed", "regen_value", "cost_charge", "slot",
    "skill_1", "skill_2", "skill_3", "skill_4"],
  passives: ["name", "text", ...[1, 2, 3].flatMap((slot) => (
    [`passive_type${slot}`, `target_id${slot}`, `value${slot}`, `trigger_text${slot}`]
  ))],
  skills: ["name", "category", "element", "element2", "power", "cost", "priority", "power_rule",
    ...[1, 2, 3].flatMap((slot) => [`effect${slot}`, `effect_target${slot}`, `effect_chance${slot}`]),
    ...[1, 2].flatMap((slot) => [`battle_effect${slot}`, `battle_effect_chance${slot}`])],
  effects: ["name", "effect_group", "damage_type", "damage_value", "turn", "target_stat"],
  animations: ["image_file", "frame_width", "frame_height", "columns", "rows", "frame_order", "fps", "repeat_count"],
  battleEffects: ["name", "battle_effect_group", "damage_value", "turn", "damage_cut"],
  powerRules: ["power_rule_group", "power_multiplier", "min_ratio", "max_ratio"],
  elements: ["name"],
  effectiveness: ["defense_element", "multiplier"],
  species: ["name"],
  equipment: ["name", "species", "description", "trigger", "effect", "value", "condition", "consumable", "image_id"],
};

function masterIdLookup(rows, idColumn) {
  const lookup = new Map();
  for (const row of rows) {
    const id = row[idColumn];
    if (!id) continue;
    lookup.set(id, id);
    if (row.name) lookup.set(row.name, id);
  }
  return lookup;
}

function characterImagePath(imageName) {
  const name = imageName?.trim();
  if (!name || name === "none" || /[\\/]/.test(name) || name === "." || name === "..") return "";
  const folder = /\.gif$/i.test(name) ? "characterGIF" : "character";
  const file = /\.[a-z0-9]+$/i.test(name) ? name : name + (folder === "characterGIF" ? ".gif" : ".webp");
  return `./asset/${folder}/${encodeURIComponent(file)}`;
}

// Static GENE art prefers WebP and retains PNG fallback. Animated GIF references stay explicit.
function characterImageCandidates(imageName) {
  if (typeof imageName !== "string") return [];
  const name = imageName.trim();
  if (!characterImagePath(name)) return [];
  if (/\.gif$/i.test(name)) return [characterImagePath(name)];
  if (!/\.[a-z0-9]+$/i.test(name)) return [...new Set([characterImagePath(name + ".gif"), characterImagePath(name + ".webp"), characterImagePath(name + ".png")])];
  const stem = name.replace(/\.(?:png|webp)$/i, "");
  return [...new Set([characterImagePath(stem + ".webp"), characterImagePath(stem + ".png")])];
}

async function resolveCharacterImage(imageName, canLoad) {
  for (const path of characterImageCandidates(imageName)) if (await canLoad(path)) return path;
  return "";
}

function goMoveAnimationImagePath(fileName) {
  if (typeof fileName !== "string" || !/^[a-z0-9_.\[\]-]+\.(png|webp)$/i.test(fileName) || fileName.startsWith(".")) return "";
  return "./asset/battle-animation/" + encodeURIComponent(fileName);
}

function normalizeGoMoveAnimation(row) {
  const id = row.animation_id;
  const path = goMoveAnimationImagePath(row.image_file);
  if (!id || !/^[a-z0-9_]+$/i.test(id) || !path) return null;
  const [width, height, columns, rows, fps, repeatCount] =
    [row.frame_width, row.frame_height, row.columns, row.rows, row.fps, row.repeat_count].map(Number);
  if (![width, height, columns, rows, fps, repeatCount].every(n => Number.isSafeInteger(n) && n > 0)) return null;
  if (!/^\d+(?:-\d+)*$/.test(row.frame_order)) return null;
  const order = row.frame_order.split("-").map(Number);
  if (order.some(frame => frame >= columns * rows)) return null;
  return { id, path, fileName: row.image_file, width, height, columns, rows, order, fps, repeatCount };
}

// Immediate individual effects share the same contract in battle, validation and GOE.
const geneOrderInstantEffects = (() => {
  const stats = ["phy_atk", "phy_def", "sp_atk", "sp_def", "speed"];
  const groups = new Set(["status_cure", "clear_buff", "clear_debuff", "clear_stat_stages", "en_set"]);
  function spec(row, maxEnergy = 7) {
    if (!row || !groups.has(row.effect_group)) return null;
    const group = row.effect_group, target = String(row.target_stat ?? "").trim();
    // Legacy clear_buff has always cleared all positive stages, with target_stat=none.
    if (group === "clear_buff") return ["", "none", "all", ...stats].includes(target)
      ? { kind: "clear-buff", mode: "positive", stats: stats.includes(target) ? [target] : stats } : null;
    if (row.damage_type !== "none" || String(row.damage_value ?? "").trim() === "" ||
      String(row.turn ?? "").trim() === "" || Number(row.turn) !== 0) return null;
    const value = Number(row.damage_value);
    if (group === "en_set") return target === "en" && Number.isSafeInteger(value) && value >= 0 && value <= maxEnergy
      ? { kind: "set-en", energy: value } : null;
    if (value !== 0) return null;
    if (group === "status_cure") return target && target !== "none" ? { kind: "status-cure", status: target } : null;
    if (target !== "all" && !stats.includes(target)) return null;
    return { kind: "stage-clear", mode: group === "clear_debuff" ? "negative" : "all", stats: target === "all" ? stats : [target] };
  }
  function statusTargets(rows) {
    return new Map(rows.filter(row => row.effect_id && row.name && ["damage", "status", "control"].includes(row.effect_group) && Number(row.turn) > 0)
      .map(row => [row.effect_id, row.name]));
  }
  function issues(row, rows) {
    if (!groups.has(row.effect_group)) return [];
    const definition = spec(row);
    if (!definition) return [{ field: "target_stat", message: "即時効果の種類・対象・値・持続ターンの組み合わせが不正です。" }];
    if (definition.kind === "status-cure" && definition.status !== "all" && !statusTargets(rows).has(definition.status))
      return [{ field: "target_stat", message: "解除対象の状態異常IDが存在しません。" }];
    return [];
  }
  return { groups, stats, spec, statusTargets, issues };
})();

const geneOrderProtectionEffects = (() => {
  const groups = new Set(["status_prevention", "stat_stage_protection"]);
  function spec(row) {
    if (!row || !groups.has(row.effect_group)) return null;
    const value = Number(row.damage_value), turn = Number(row.turn), target = row.target_stat;
    if (row.damage_type !== "none" || String(row.damage_value ?? "").trim() === "" ||
      !Number.isSafeInteger(turn) || turn <= 0 || Number(row.start_delay ?? 0) !== 0) return null;
    if (row.effect_group === "status_prevention") return value === 0 && target && target !== "none"
      ? { kind: "status-prevention", status: target } : null;
    const source = row.change_source || "both";
    return [-1, 0, 1].includes(value) && ["self", "enemy", "both"].includes(source) &&
      ["all", ...geneOrderInstantEffects.stats].includes(target)
      ? { kind: "stage-protection", stat: target, direction: value, source } : null;
  }
  function issues(row, rows) {
    if (!groups.has(row.effect_group)) return [];
    const definition = spec(row);
    if (!definition) return [{ field: "effect_group", message: "予防・防止の対象、方向、由来、持続（1以上）、開始遅延（0）の設定が不正です。" }];
    if (definition.kind === "status-prevention" && definition.status !== "all" && !geneOrderInstantEffects.statusTargets(rows).has(definition.status))
      return [{ field: "target_stat", message: "予防対象の状態異常IDが存在しません。" }];
    return [];
  }
  return { groups, spec, issues };
})();

const geneOrderRecoveryEffects = (() => {
  const groups = new Set(["hp_recovery_modifier", "status_transfer", "self_damage"]);
  function spec(row) {
    if (!row || !groups.has(row.effect_group) || String(row.damage_value ?? "").trim() === "") return null;
    const value = Number(row.damage_value), turn = Number(row.turn);
    if (!Number.isFinite(value) || Number(row.start_delay ?? 0) !== 0) return null;
    if (row.effect_group === "hp_recovery_modifier") return row.target_stat === "hp" && row.damage_type === "multiplier" && value >= 0 && Number.isSafeInteger(turn) && turn > 0
      ? { kind: "hp-recovery-modifier", multiplier: value } : null;
    if (turn !== 0) return null;
    if (row.effect_group === "status_transfer") return row.damage_type === "none" && value === 0 && row.target_stat && row.target_stat !== "none"
      ? { kind: "status-transfer", status: row.target_stat } : null;
    return row.target_stat === "hp" && row.damage_type === "percent_maxhp" && value >= 0 ? { kind: "self-damage", percent: value } : null;
  }
  function issues(row, rows) {
    if (!groups.has(row.effect_group)) return [];
    const definition = spec(row);
    if (!definition) return [{ field: "effect_group", message: "回復補正・移し替え・自傷の対象、値、期間、開始遅延の組み合わせが不正です。" }];
    if (definition.kind === "status-transfer" && definition.status !== "all" && !geneOrderInstantEffects.statusTargets(rows).has(definition.status))
      return [{ field: "target_stat", message: "移し替え対象の状態異常IDが存在しません。" }];
    return [];
  }
  return { groups, spec, issues };
})();

// The added recipient scopes deliberately support only direct friendly recovery/cure/energy effects.
const geneOrderForceSwitch = (() => {
  function issues(row, target) {
    if(row?.effect_group!=='force_switch')return [];
    const issues=[];
    for(const [field,valid]of [['damage_type',row.damage_type==='none'],['damage_value',String(row.damage_value??'').trim()!==''&&Number(row.damage_value)===0],['turn',String(row.turn??'').trim()!==''&&Number(row.turn)===0],['target_stat',row.target_stat==='none'],['start_delay',Number(row.start_delay??0)===0]])if(!valid)issues.push({field,message:'強制交代は即時・ダメージなし（none／0／0ターン／target_stat=none／遅延0）で設定してください。'});
    if(target!==undefined&&target!=='enemy')issues.push({field:'effect_target',message:'強制交代の対象はenemyのみです。'});
    return issues;
  }
  const supports=row=>row?.effect_group==='force_switch'&&!issues(row).length;
  return {issues,supports};
})();

// The added recipient scopes deliberately support only direct friendly recovery/cure/energy effects.
const geneOrderTeamSupport = (() => {
  const targets=new Set(['self_reserves','self_team']);
  function supports(row) {
    if(!row)return false;
    const value=Number(row.damage_value);
    if(row.effect_group==='heal'&&row.target_stat==='hp')return ['fixed_hp','percent_maxhp'].includes(row.damage_type)&&Number.isFinite(value)&&value>=0;
    if(row.effect_group==='heal'&&row.target_stat==='en')return row.damage_type==='none'&&Number.isSafeInteger(value);
    const spec=geneOrderInstantEffects.spec(row);
    return !!spec&&['status-cure','set-en'].includes(spec.kind);
  }
  function issues(row,target) {
    if(targets.has(target))return supports(row)?[]:[{field:'effect_target',message:'味方控え・チーム対象は直接HP回復・EN増減／固定・状態異常解除のみ対応しています。'}];
    return !['self','enemy','',undefined,null].includes(target)?[{field:'effect_target',message:'未対応の効果対象です。'}]:[];
  }
  return {targets,supports,issues};
})();

// Optional battle-effect target_stat identifies an entry stat/status without repurposing guard/element columns.
const geneOrderEntryFields = (() => {
  const groups=new Set(['field_entry_damage','field_entry_stat','field_entry_en','field_entry_status','field_entry_heal']);
  const statuses=['poison','burn','paralysis','frostbite','sleep'];
  const stats=['phy_atk','phy_def','sp_atk','sp_def','speed'];
  function spec(row) {
    if(!row||!groups.has(row.battle_effect_group)||!['self','enemy','both'].includes(row.field_target)||
      !Number.isSafeInteger(Number(row.turn))||Number(row.turn)<=0||
      !Number.isSafeInteger(Number(row.start_delay??0))||Number(row.start_delay??0)<0||String(row.damage_value??'').trim()==='')return null;
    const value=Number(row.damage_value),target=row.target_stat;if(!Number.isFinite(value))return null;
    const kind=row.battle_effect_group.replaceAll('_','-');
    if(['field_entry_damage','field_entry_heal'].includes(row.battle_effect_group))return row.damage_type==='percent_maxhp'&&value>=0&&target==='hp'?{kind,value}:null;
    if(row.battle_effect_group==='field_entry_stat')return row.damage_type==='stat_stage'&&stats.includes(target)&&Number.isSafeInteger(value)&&Math.abs(value)<=6?{kind,value,stat:target}:null;
    if(row.battle_effect_group==='field_entry_en')return row.damage_type==='none'&&target==='en'&&Number.isSafeInteger(value)?{kind,value}:null;
    return row.damage_type==='none'&&value===0&&statuses.includes(target)?{kind,status:target}:null;
  }
  function issues(row,effects=[]) {
    if(!groups.has(row.battle_effect_group))return [];
    const s=spec(row);if(!s)return [{field:'battle_effect_group',message:'設置効果の対象・ダメージ種別・効果量・期間（1以上）・開始遅延（0以上）が不正です。'}];
    if(s.status&&!effects.some(e=>e.effect_id===s.status&&Number(e.turn)>0&&['status','control','damage'].includes(e.effect_group)))return [{field:'target_stat',message:'付与する状態異常の定義が存在しません。'}];
    return [];
  }
  return {groups,stats,statuses,spec,issues};
})();

// Shared-field contract; speed values and damage calculations never change.
const geneOrderReverseSpeedField = {
  group:'field_reverse_speed',
  valid(row) {
    return row?.battle_effect_group === this.group && row.field_target === 'both' &&
      row.damage_type === 'none' && String(row.damage_value ?? '').trim() !== '' && Number(row.damage_value) === 0 &&
      Number.isSafeInteger(Number(row.turn)) && Number(row.turn) > 0 &&
      Number.isSafeInteger(Number(row.start_delay ?? 0)) && Number(row.start_delay ?? 0) >= 0;
  },
  issues(row) {
    return row.battle_effect_group === this.group && !this.valid(row)
      ? [{field:'battle_effect_group',message:'SP順序反転はfield_target=both、damage_type=none、damage_value=0、turnに1以上、start_delayに0以上の整数を指定してください。'}] : [];
  },
};

// Individual move restrictions reuse the existing effect columns and timed-effect lifecycle.
const geneOrderSkillSeals = (() => {
  const groups = new Set(['skill_category_seal', 'skill_repeat_seal', 'skill_seal']);
  const categories = new Map([['physical','物理攻撃技'],['special','特殊攻撃技'],['status','変化技'],['attack','攻撃技全般']]);
  function spec(row) {
    if (!row || !groups.has(row.effect_group) || row.damage_type !== 'none' ||
      String(row.damage_value ?? '').trim() === '' || Number(row.damage_value) !== 0 ||
      !Number.isSafeInteger(Number(row.turn)) || Number(row.turn) <= 0 || Number(row.start_delay ?? 0) !== 0) return null;
    if (row.effect_group === 'skill_category_seal') return categories.has(row.target_stat) ? {kind:'skill-category-seal', category:row.target_stat}:null;
    return row.target_stat === 'last_used' ? {kind:row.effect_group === 'skill_repeat_seal'?'skill-repeat-seal':'skill-seal'}:null;
  }
  const issues = row => groups.has(row.effect_group) && !spec(row)
    ? [{field:'effect_group',message:'技封印はdamage_type=none、damage_value=0、turnは1以上、start_delay=0。対象は分類IDまたはlast_usedを指定してください。'}] : [];
  return {groups,categories,spec,issues};
})();

// Optional skill columns share defaults and validation between combat, CSV and GOE.
const geneOrderDamageReferences = (() => {
  const stats = geneOrderInstantEffects.stats;
  const labels = { phy_atk: "PA（物理攻撃）", phy_def: "PD（物理防御）", sp_atk: "SA（特殊攻撃）", sp_def: "SD（特殊防御）", speed: "SP（素早さ）" };
  const ignoreColumns = ["ignore_attack_stage", "ignore_defense_stage", "ignore_attack_status", "ignore_defense_status"];
  const columns = ["attack_stat", "attack_stat_source", "defense_stat", ...ignoreColumns];
  const defaults = { physical: ["phy_atk", "phy_def"], special: ["sp_atk", "sp_def"] };
  const text = value => String(value ?? "").trim();
  function flagValue(value) {
    const raw = text(value);
    if (!raw || /^false$/i.test(raw)) return false;
    if (/^true$/i.test(raw)) return true;
    return value; // Keep invalid input visible to the shared validator.
  }
  const normalizeFlags = move => Object.fromEntries(ignoreColumns.map(field => [field, flagValue(move[field])]));
  function issues(move) {
    const errors = [];
    for (const field of ["attack_stat", "defense_stat"]) {
      const value = text(move[field]);
      if (value && (move.category !== "attack" || !stats.includes(value))) errors.push({ field, value, message: "攻撃技のPA・PD・SA・SD・SPを指定してください。" });
    }
    const source = text(move.attack_stat_source);
    if (source && (!["self", "enemy"].includes(source) || move.category !== "attack" && source !== "self")) errors.push({ field: "attack_stat_source", value: source, message: "攻撃参照元はselfまたはenemyを指定してください。" });
    for (const field of ignoreColumns) {
      const value = flagValue(move[field]);
      if (typeof value !== "boolean") errors.push({ field, value: move[field], message: "TRUE／FALSEまたは空欄を指定してください。" });
      else if (value && move.category !== "attack") errors.push({ field, value: move[field], message: "補正無視は攻撃技に設定してください。" });
    }
    return errors;
  }
  function resolve(move) {
    const errors = issues(move);
    if (errors.length) throw new Error(errors.map(issue => issue.field + ": " + issue.value).join("、"));
    const pair = Object.hasOwn(defaults, move.attack_type) && defaults[move.attack_type];
    if (!pair) throw new Error("未対応の攻撃分類です。");
    return { attackStat: text(move.attack_stat) || pair[0], attackStatSource: text(move.attack_stat_source) || "self", defenseStat: text(move.defense_stat) || pair[1], ...normalizeFlags(move) };
  }
  return { stats, labels, columns, ignoreColumns, normalizeFlags, defaults, issues, resolve };
})();

// Five-column power tables: a known reference ID, optionally followed by __custom_name.
const geneOrderPowerRules = (() => {
  const references = new Map();
  const add = (id, label, metric, subject, domain, status = null) => references.set(id, { id, label, metric, subject, domain, status });
  const binary = { integer: true, max: 1 }, energy = { integer: true, max: 7 }, stages = { integer: true, max: 30 };
  add("bf_hp_exact_1", "自分のHPが1", "hp_one", "self", binary);
  add("target_status", "相手の状態異常の有無", "status", "target", binary);
  add("en_value", "自分の現在EN", "energy", "self", energy);
  add("speed_advantage", "自分の実効SP÷相手の実効SP（%）", "speed", "self", { max: Infinity });
  add("self_status", "自分の状態異常の有無", "status", "self", binary);
  for (const [status, name] of Object.entries({ poison: "毒", burn: "火やられ", paralysis: "麻痺", frostbite: "氷やられ", sleep: "睡眠" })) {
    for (const [subject, label] of [["self", "自分"], ["target", "相手"]]) add(subject + "_status_" + status, label + "の" + name, "status", subject, binary, status);
  }
  for (const [subject, label] of [["self", "自分"], ["target", "相手"]]) {
    add(subject + "_hp_percent", label + "の残りHP（%）", "hp_percent", subject, { max: 100 });
    for (const [sign, name] of [["positive", "正ランク合計"], ["negative", "負ランク絶対値合計"]]) add(subject + "_" + sign + "_stages", label + "の" + name, sign, subject, stages);
  }
  add("target_en_value", "相手の現在EN", "energy", "target", energy);
  add("target_speed_advantage", "相手の実効SP÷自分の実効SP（%）", "speed", "target", { max: Infinity });
  const positiveCount = { min: 1, integer: true, max: Infinity }, count = { min: 0, integer: true, max: Infinity };
  add("consecutive_uses", "同じ技の連続実行回数（初回1）", "consecutive", "self", positiveCount);
  add("battle_turn", "戦闘ターン番号（初回1）", "battle_turn", "self", positiveCount);
  add("turns_since_entry", "登場後の経過ターン（登場ターン1）", "entry_turn", "self", positiveCount);
  add("self_fainted_count", "自分チームの現在の戦闘不能数", "fainted_count", "self", count);
  add("target_fainted_count", "相手チームの現在の戦闘不能数", "fainted_count", "target", count);
  add("target_switched_this_turn", "相手が当該ターンに交代済み", "switched", "target", binary);
  function reference(group) {
    if (typeof group !== "string") return null;
    const [id, suffix, ...extra] = group.split("__");
    return references.has(id) && !extra.length && (suffix === undefined || /^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(suffix)) ? references.get(id) : null;
  }
  function normalize(row) {
    return { ...row, min_ratio: Number(row.min_ratio), max_ratio: row.max_ratio == null || String(row.max_ratio).trim() === "" ? null : Number(row.max_ratio), power_multiplier: Number(row.power_multiplier) };
  }
  const contains = (row, value, inclusiveMax = false) => row.min_ratio === row.max_ratio ? value === row.min_ratio :
    value >= row.min_ratio && (row.max_ratio === null || (inclusiveMax ? value <= row.max_ratio : value < row.max_ratio));
  function at(group, rows, value) {
    const definition = reference(group);
    if (!definition || !Number.isFinite(value) || value < (definition.domain.min ?? 0) || value > definition.domain.max ||
      definition.domain.integer && !Number.isSafeInteger(value)) return null;
    const percentMetric = definition.metric === "hp_percent";
    const lookupValue = percentMetric ? Math.floor(value) : value;
    return rows.map(normalize).find(row => Number.isFinite(row.power_multiplier) && row.power_multiplier > 0 &&
      contains(row, lookupValue, percentMetric)) ?? null;
  }
  function issues(rows, { complete = false } = {}) {
    const errors = [], groups = new Map(), ids = new Set();
    const error = (row, field, message) => errors.push({ id: row.power_rule_id, group: row.power_rule_group, field, message });
    for (const raw of rows) {
      const row = normalize(raw);
      if (!row.power_rule_id || ids.has(row.power_rule_id)) error(row, "power_rule_id", "IDなし、または重複ID");
      ids.add(row.power_rule_id);
      if (!reference(row.power_rule_group)) error(row, "power_rule_group", "未対応の参照条件／グループID");
      const minimum = reference(row.power_rule_group)?.domain.min ?? 0;
      if (String(raw.min_ratio ?? "").trim() === "" || !Number.isFinite(row.min_ratio) || row.min_ratio < 0) error(row, "min_ratio", "下限は0以上の有限数");
      else if (row.min_ratio < minimum) error(row, "min_ratio", "この参照値の最小値は" + minimum);
      if (row.max_ratio !== null && (!Number.isFinite(row.max_ratio) || row.max_ratio < row.min_ratio)) error(row, "max_ratio", "上限は下限以上の有限数または空欄");
      if (!Number.isFinite(row.power_multiplier) || row.power_multiplier <= 0) error(row, "power_multiplier", "威力倍率は0より大きい有限数");
      if (!groups.has(row.power_rule_group)) groups.set(row.power_rule_group, []);
      groups.get(row.power_rule_group).push(row);
    }
    for (const [group, list] of groups) {
      for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) {
        const a = list[i], b = list[j];
        if (a.min_ratio === a.max_ratio ? contains(b, a.min_ratio) : b.min_ratio === b.max_ratio ? contains(a, b.min_ratio) :
          Math.max(a.min_ratio, b.min_ratio) < Math.min(a.max_ratio ?? Infinity, b.max_ratio ?? Infinity)) {
          error(a, "min_ratio", "同一グループ内の条件範囲が重複");
        }
      }
      const definition = reference(group);
      if (!complete || !definition || errors.some(issue => issue.group === group)) continue;
      const max = definition.domain.max, min = definition.domain.min ?? 0;
      const boundaries = list.flatMap(row => [row.min_ratio, row.max_ratio]).filter(value => value !== null && value >= min && value <= max);
      const values = definition.domain.integer ? Number.isFinite(max) ? Array.from({ length: max - min + 1 }, (_, i) => i + min) :
        [...new Set([min, ...boundaries.flatMap(value => [Math.floor(value), Math.ceil(value), Math.ceil(value) + 1])])].filter(value => value >= min && Number.isSafeInteger(value)) :
        [...new Set([min, ...(Number.isFinite(max) ? [max] : []), ...boundaries])].sort((a, b) => a - b);
      const checks = definition.domain.integer ? values : [...values, ...values.slice(1).map((value, index) => values[index] + (value - values[index]) / 2)];
      if (checks.some(value => !at(group, list, value)) || max === Infinity && !list.some(row => row.max_ratio === null)) error(list[0], "power_rule_group", "参照値の範囲を網羅していません");
    }
    return errors;
  }
  function supported(group, rows) {
    return rows.length > 0 && !!reference(group) && issues(rows, { complete: true }).length === 0;
  }
  function adjustedPower(base, multiplier, cap = Infinity) {
    if (!Number.isFinite(base) || base < 0 || !Number.isFinite(multiplier) || multiplier <= 0 || !(cap > 0)) throw new Error("威力・倍率・上限が不正です。");
    return Math.min(Math.round(base * multiplier), cap);
  }
  function preview(group, rows, base, value, cap = Infinity) {
    const rule = at(group, rows, value);
    if (!rule) throw new Error("条件に該当する威力ルールがありません。");
    return { value, multiplier: rule.power_multiplier, power: adjustedPower(base, rule.power_multiplier, cap) };
  }
  return { references, reference, normalize, contains, at, issues, supported, adjustedPower, preview };
})();

function geneOrderStatusIds(rows) {
  return new Set(rows.filter((row) => row.name && ["status-damage", "status"].includes(geneOrderBattle.effectKind(normalizeEffect(row))))
    .map((row) => row.effect_id));
}

// Optional element metadata. Missing/blank legacy cells grant no status immunity.
const geneOrderElementStatuses = (() => {
  const status = row => String(row?.status_immunity ?? "").trim();
  function issues(rows, statusIds, idColumn = "element_id") {
    return rows.flatMap(row => status(row) && statusIds && !statusIds.has(status(row))
      ? [{ id: row[idColumn], field: "status_immunity", value: status(row) }] : []);
  }
  function compile(elements, statusIds, idColumn = "element_id") {
    const rows = [...(elements?.values?.() ?? elements ?? [])];
    const invalid = issues(rows, statusIds, idColumn);
    if (invalid.length) throw new Error((idColumn === "species_id" ? "種族 " : "属性 ") + invalid[0].id + " の status_immunity: 状態異常ID " + invalid[0].value + " が存在しません。");
    return new Map(rows.filter(row => status(row)).map(row => [row[idColumn], status(row)]));
  }
  return { issues, compile };
})();

// Data-driven classification only; entry and residual effects keep their existing execution paths.
const geneOrderHazards = (() => {
  const tag = row => String(row?.hazard_type ?? '').trim();
  const tokens = value => String(value ?? '').trim() ? String(value).trim().split(';').map(v=>v.trim()) : [];
  const identifier = value => /^[a-z][a-z0-9_]*$/.test(value) && value !== 'all';
  function fieldIssues(rows) {
    return rows.filter(row=>tag(row)&&!identifier(tag(row))).map(row=>({id:row.battle_effect_id,field:'hazard_type',value:tag(row)}));
  }
  function issues(rows, fields) {
    const known = fields == null ? null : new Set([...fields].map(tag).filter(Boolean));
    return rows.flatMap(row=>{
      const values=tokens(row.hazard_immunity);
      return values.some(v=>v!=='all'&&(!identifier(v)||(known&&!known.has(v)))) || new Set(values).size!==values.length || (values.includes('all')&&values.length!==1)
        ? [{id:row.element_id,field:'hazard_immunity',value:row.hazard_immunity}] : [];
    });
  }
  function compile(elements, fields) {
    const rows=[...(elements?.values?.()??elements??[])],definitions=[...(fields?.values?.()??fields??[])];
    const invalid=[...fieldIssues(definitions),...issues(rows,fields==null?null:definitions)];
    if(invalid.length)throw Error(invalid[0].id+' '+invalid[0].field+': '+invalid[0].value);
    return new Map(rows.filter(row=>tokens(row.hazard_immunity).length).map(row=>[row.element_id,tokens(row.hazard_immunity)]));
  }
  function labels(elements, immunity) {
    const values=[...new Set(elements.flatMap(id=>immunity.get(id)??[]))];
    return values.includes('all')?['設置物無効']:values.length?['設置物無効（'+values.join('・')+'）']:[];
  }
  return {tag,tokens,fieldIssues,issues,compile,labels};
})();

const geneOrderFormData = (() => {
  const columns = "form_id,character_id,name,trigger_type,trigger_value,hp,pa,pd,sa,sd,sp,regen_value,evasion_percent,cost_charge,image_id,hp_change_mode,once_per_battle,persist_on_switch,skill1,skill2,skill3,skill4,transform_allowed,element_1,element_2".split(",");
  const stats = {hp:"hp",pa:"phy_atk",pd:"phy_def",sa:"sp_atk",sd:"sp_def",sp:"speed",regen_value:"regen_value",evasion_percent:"evasion_percent",cost_charge:"energy_charge"};
  const blank = value => value == null || String(value).trim() === "";
  const skillColumns = ["skill1", "skill2", "skill3", "skill4"];
  function skillsForForm(original, definition) {
    const skills = [...original];
    for (const [slot, column] of skillColumns.entries()) {
      const id = String(definition[column] ?? "").trim();
      if (id) skills[slot] = id;
    }
    return skills.filter(Boolean);
  }
  const elementColumns=['element_1','element_2'];
  function canonicalElement(value,elements){const direct=elements?.get?.(value);return typeof direct==='string'?direct:direct?.element_id??[...(elements?.values?.()??[])].find(row=>row?.name===value)?.element_id??value;}
  function elementsForForm(original,definition){const result=[...original];for(const [i,key]of elementColumns.entries()){const value=definition.elementOverrides?.[key]??definition[key];if(blank(value))continue;if(i===1&&value==='clear')result.splice(1);else result[i]=value;}return [...new Set(result.filter(value=>value!=null))];}
  function normalize(row,elements) {
    const elementOverrides=Object.fromEntries(elementColumns.filter(key=>!blank(row[key])).map(key=>[key,canonicalElement(String(row[key]).trim(),elements)]));
    const overrides = Object.fromEntries(Object.entries(stats).filter(([key]) => !blank(row[key])).map(([key,stat]) => [stat,Number(row[key])]));
    return {...row, overrides, elementOverrides, imageSrc: characterImagePath(row.image_id), once: row.once_per_battle === true || row.once_per_battle === "TRUE", persist: row.persist_on_switch === true || row.persist_on_switch === "TRUE"};
  }
  function issues(rows, characters = new Map(), elements = new Map(), imageExists, skills) {
    const errors=[],seen=new Set(),images=new Set();
    const add=(row,field,value=row[field])=>errors.push({id:row.form_id,field,value});
    for(const row of rows){
      if(!row.form_id||seen.has(row.form_id))add(row,"form_id");seen.add(row.form_id);
      if(!row.name)add(row,"name");
      if(!characters.has(row.character_id))add(row,"character_id");
      if(!["passive","element_change"].includes(row.trigger_type))add(row,"trigger_type");
      if(row.trigger_type==="passive"&&!blank(row.trigger_value))add(row,"trigger_value");
      if(row.trigger_type==="element_change"){
        if(!elements.has(row.trigger_value))add(row,"trigger_value");
        const key=row.character_id+"/"+row.trigger_value;
        if(images.has(key))add(row,"trigger_value","属性別画像の重複");images.add(key);
        for(const key of Object.keys(stats))if(!blank(row[key]))add(row,key,"属性連動フォルムは画像のみ");
      }
      for(const key of elementColumns)if(!blank(row[key])){
        const value=String(row[key]).trim(),id=canonicalElement(value,elements);
        if(row.trigger_type==='element_change')add(row,key,'属性連動フォルムは画像のみ');
        else if(!(key==='element_2'&&value==='clear')&&!elements.has(id))add(row,key,value);
      }
      for (const key of skillColumns) if (!blank(row[key])) {
        const id = String(row[key]).trim();
        if (row.trigger_type === "element_change") add(row,key,"属性連動フォルムは画像のみ");
        else if (skills && (!skills.has(id) || !skills.get(id).name)) add(row,key,id);
      }
      for(const key of Object.keys(stats))if(!blank(row[key])){const n=Number(row[key]);if(!Number.isSafeInteger(n)||n<(["regen_value","evasion_percent","cost_charge"].includes(key)?0:1)||(key==="evasion_percent"&&n>100))add(row,key);}
      for(const key of ["once_per_battle","persist_on_switch","transform_allowed"])if(!blank(row[key])&&!["TRUE","FALSE",true,false].includes(row[key]))add(row,key);
      if(!blank(row.hp_change_mode)&&!["add_max_hp_difference","preserve_current_hp"].includes(row.hp_change_mode))add(row,"hp_change_mode");
      const path=characterImagePath(row.image_id);if(!path||(imageExists&&!imageExists(path)))add(row,"image_id");
    }
    return errors;
  }
  return {columns, stats, skillColumns, elementColumns, elementsForForm, skillsForForm, normalize, issues};
})();

function validateGeneOrderData(tables, imageExists) {
  const diagnostics = [];
  const add = (level, table, id, field, value = "") => diagnostics.push({ level, table, id, field, value });
  const ids = {};
  for (const [table, rows] of Object.entries(tables)) {
    if (table === "effectiveness") continue;
    ids[table] = new Map();
    for (const row of rows) {
      const field = GO_DATA_IDS[table];
      const id = row[field];
      if (!id) add("ID未設定", table, "(IDなし)", field);
      else if (ids[table].has(id)) add("重複ID", table, id, field);
      else ids[table].set(id, row);
    }
  }

  const placeholders = {
    characters: (row) => !row.name,
    skills: (row) => !row.name && !row.category,
    passives: (row) => !row.name && !row.text,
  };
  const isSet = (value) => Boolean(value && value !== "none");
  const known = (rows, key) => new Set(rows.map((row) => row[key]).filter(Boolean));
  const elements = known(tables.elements, "element_id");
  const elementNames = masterIdLookup(tables.elements, "element_id");
  const speciesNames = masterIdLookup(tables.species, "species_id");
  const powerGroups = known(tables.powerRules, "power_rule_group");

  const numeric = (table, id, row, fields) => {
    for (const field of fields) {
      if (row[field] !== "" && row[field] !== undefined && !Number.isFinite(Number(row[field]))) {
        add("数値異常", table, id, field, row[field]);
      }
    }
  };
  const range = (table, id, row, fields, min, max, integer = false) => {
    for (const field of fields) {
      const raw = row[field];
      if (!String(raw ?? "").trim()) continue;
      const value = Number(raw);
      if (Number.isFinite(value) && (value < min || value > max || (integer && !Number.isSafeInteger(value)))) {
        add("数値異常", table, id, field, raw);
      }
    }
  };
  const reference = (table, id, row, field, target) => {
    const value = row[field];
    if (!isSet(value)) return;
    const targetRow = ids[target].get(value);
    if (!targetRow) add("参照不一致", table, id, field, value);
    else if (placeholders[target]?.(targetRow)) add("参照先未設定", table, id, field, value);
  };
  const masterReference = (table, id, row, field, master, required = false) => {
    const value = row[field];
    if (!value && required) add("項目未設定", table, id, field);
    if (value && !master.has(value)) add("参照不一致", table, id, field, value);
  };

  for (const row of tables.characters) {
    const id = row.character_id;
    numeric("characters", id, row, ["hp", "phy_atk", "phy_def", "sp_atk", "sp_def", "speed",
      "evasion_percent", "regen_value", "cost_charge", "slot", "display_order", "tolerance",
      "render_offset_x", "render_offset_y", "battle_anchor_x", "battle_anchor_y"]);
    if (placeholders.characters(row)) {
      add("予約行", "characters", id, "name");
      continue;
    }
    for (const field of ["hp", "phy_atk", "phy_def", "sp_atk", "sp_def", "speed", "cost_charge"]) {
      if (!String(row[field] ?? "").trim()) add("項目未設定", "characters", id, field);
    }
    range("characters", id, row, ["hp", "phy_atk", "phy_def", "sp_atk", "sp_def", "speed"], 1, Infinity, true);
    range("characters", id, row, ["regen_value", "cost_charge"], 0, Infinity, true);
    masterReference("characters", id, row, "element_1", elementNames, true);
    masterReference("characters", id, row, "element_2", elementNames);
    masterReference("characters", id, row, "species_id", speciesNames, true);
    for (const field of ["skill_1", "skill_2", "skill_3", "skill_4", "skill_5", "ai_setup_skill", "ai_main_skill"]) {
      reference("characters", id, row, field, "skills");
    }
    if (row.ai_type && !geneOrderAI.knownType(row.ai_type)) add("AIタイプ未対応", "characters", id, "ai_type", row.ai_type);
    const learned = [1, 2, 3, 4, 5].map((slot) => row[`skill_${slot}`]);
    for (const field of ["ai_setup_skill", "ai_main_skill"]) {
      if (isSet(row[field]) && ids.skills.has(row[field]) && !learned.includes(row[field])) {
        add("AI指定技未習得", "characters", id, field, row[field]);
      }
    }
    if (![1, 2, 3, 4, 5].some((slot) => isSet(row[`skill_${slot}`]))) add("項目未設定", "characters", id, "skills");
    reference("characters", id, row, "passive_id", "passives");
    if (!row.evasion_percent) add("項目未設定", "characters", id, "evasion_percent");
    else if (Number(row.evasion_percent) < 0 || Number(row.evasion_percent) > 100) {
      add("数値異常", "characters", id, "evasion_percent", row.evasion_percent);
    }
    const imagePath = characterImagePath(row.image);
    if (!row.image || row.image === "none") add("項目未設定", "characters", id, "image");
    else if (!imagePath || !imageExists(imagePath)) add("画像欠落", "characters", id, "image", row.image);
  }

  for (const raw of tables.skills) {
    const row = canonicalizeGeneOrderSkill(raw);
    const id = row.skill_id;
    numeric("skills", id, row, ["power", "priority", "cost", "power_cap", "animation_duration_ms", "repeat_count",
      "effect_chance1", "effect_chance2", "effect_chance3", "battle_effect_chance1", "battle_effect_chance2"]);
    if (placeholders.skills(row)) {
      add("予約行", "skills", id, "name");
      continue;
    }
    for (const field of ["name", "category"]) {
      if (!row[field]) add("項目未設定", "skills", id, field);
    }
    for (const field of ["cost", "priority", "power"]) {
      if (!String(row[field] ?? "").trim()) add("項目未設定", "skills", id, field);
    }
    range("skills", id, row, ["cost"], 0, geneOrderBattle.MAX_ENERGY, true);
    range("skills", id, row, ["priority"], -Infinity, Infinity, true);
    range("skills", id, row, ["power"], row.category === "attack" ? 1 : 0, Infinity);
    range("skills", id, row, ["power_cap"], 1, Infinity);
    range("skills", id, row, ["animation_duration_ms", "repeat_count"], 0, Infinity, true);
    if (ids.animations) reference("skills", id, row, "animation_id", "animations");
    for (const issue of geneOrderDamageReferences.issues(row)) add("効果未対応", "skills", id, issue.field, issue.value);
    range("skills", id, row, ["effect_chance1", "effect_chance2", "effect_chance3",
      "battle_effect_chance1", "battle_effect_chance2"], 0, 100);
    masterReference("skills", id, row, "element", elementNames, true);
    masterReference("skills", id, row, "element2", elementNames);
    for (const field of ["effect1", "effect2", "effect3"]) reference("skills", id, row, field, "effects");
    for(const slot of [1,2,3])if(isSet(row['effect'+slot])){
      const effect=tables.effects.find(e=>e.effect_id===row['effect'+slot]);
      for(const issue of [...geneOrderTeamSupport.issues(effect,row['effect_target'+slot]),...geneOrderForceSwitch.issues(effect,row['effect_target'+slot]||'enemy')])add('効果未対応','skills',id,'effect_target'+slot,issue.message);
    }
    for (const field of ["battle_effect1", "battle_effect2"]) reference("skills", id, row, field, "battleEffects");
    if (isSet(row.power_rule) && !powerGroups.has(row.power_rule)) add("参照不一致", "skills", id, "power_rule", row.power_rule);
  }

  for (const row of tables.animations ?? []) {
    if (!normalizeGoMoveAnimation(row)) add("演出定義不正", "animations", row.animation_id, "animation_id");
  }

  const statusIds = geneOrderStatusIds(tables.effects);
  for (const issue of geneOrderElementStatuses.issues(tables.elements, statusIds)) add("参照不一致", "elements", issue.id, issue.field, issue.value);
  for (const issue of geneOrderElementStatuses.issues(tables.species, statusIds, "species_id")) add("参照不一致", "species", issue.id, issue.field, issue.value);
  for (const issue of geneOrderHazards.fieldIssues(tables.battleEffects)) add("効果設定不正", "battleEffects", issue.id, issue.field, issue.value);
  for (const issue of geneOrderHazards.issues(tables.elements, tables.battleEffects)) add("参照不一致", "elements", issue.id, issue.field, issue.value);
  const passiveTypes = geneOrderPassives.readTypes(tables.passiveTypes);
  for (const issue of passiveTypes.issues) add("種別定義不正", "passiveTypes", issue.id, issue.field, issue.value);
  const passiveFields = new Map([...tables.battleEffects.map(d => [d.battle_effect_id, d]), ...(tables.forms ?? []).map(d => [d.form_id,d])]);
  for (const issue of geneOrderFormData.issues(tables.forms ?? [], ids.characters, elementNames, imageExists, ids.skills)) add("フォルム定義不正", "forms", issue.id, issue.field, issue.value);
  for (const row of tables.passives) {
    const id = row.passive_id;
    numeric("passives", id, row, ["value1", "value2", "value3"]);
    if (placeholders.passives(row)) {
      add("予約行", "passives", id, "name");
      continue;
    }
    const passive = geneOrderPassives.normalize(row, elements, statusIds, passiveTypes, passiveFields);
    for (const effect of passive.effects) if (effect.handler === "form_change" && !ids.forms?.has(effect.formId)) add("参照不一致", "passives", id, "target_id" + effect.slot, effect.formId);
    if (passive.status === "pending" && !passive.issues.length) {
      add("効果未設定", "passives", id, "passive_type", row.name);
    }
    if (passive.status === "partial") {
      for (const { slot } of passive.unconfigured) add("効果未設定", "passives", id, "passive_type" + slot, row.name);
    }
    for (const { field, value } of passive.issues) add("効果未対応", "passives", id, field, value);
  }

  for (const table of ["effects", "battleEffects", "powerRules"]) {
    const fields = table === "powerRules" ? ["min_ratio", "max_ratio", "power_multiplier"] : ["damage_value", "turn", "damage_cut", "modifier", "start_delay", "max_uses", "zero_multiplier", "max_multiplier", "breakthrough_multiplier"];
    for (const row of tables[table]) {
      const id = row[GO_DATA_IDS[table]];
      numeric(table, id, row, fields);
      if (table === "powerRules") {
        range(table, id, row, ["min_ratio", "max_ratio"], 0, Infinity);
        if (row.power_multiplier === "" || Number(row.power_multiplier) <= 0) {
          add("数値異常", table, id, "power_multiplier", row.power_multiplier);
        }
        if (row.max_ratio && Number(row.max_ratio) < Number(row.min_ratio)) {
          add("数値異常", table, id, "max_ratio", row.max_ratio);
        }
      } else {
        range(table, id, row, ["turn"], table === "battleEffects" ? 1 : 0, Infinity, true);
        range(table, id, row, ["damage_cut"], 0, 100);
        range(table, id, row, ["start_delay"], 0, Infinity, true);
        range(table, id, row, ["max_uses"], 1, Infinity, true);
      }
      if (table === "effects") {
        numeric(table, id, row, ["stat_modifier_multiplier", "action_failure_chance"]);
        range(table, id, row, ["action_failure_chance"], 0, 100);
        const target = String(row.stat_modifier_target ?? "").trim();
        if (target && target !== "none" && !["phy_atk", "phy_def", "sp_atk", "sp_def", "speed"].includes(target)) {
          add("参照不一致", table, id, "stat_modifier_target", target);
        }
        if (String(row.stat_modifier_multiplier ?? "").trim() && Number(row.stat_modifier_multiplier) <= 0) {
          add("数値異常", table, id, "stat_modifier_multiplier", row.stat_modifier_multiplier);
        }
        if (!target || target === "none") {
          if (String(row.stat_modifier_multiplier ?? "").trim() && Number(row.stat_modifier_multiplier) !== 1) {
            add("項目未設定", table, id, "stat_modifier_target");
          }
        }
        if (["status", "control", "damage", "en_charge_modifier", "en_cost_modifier"].includes(row.effect_group)) range(table, id, row, ["turn"], 1, Infinity, true);
      }
      if (table === "effects") for (const issue of geneOrderInstantEffects.issues(row, tables.effects)) {
        add("効果未対応", table, id, issue.field, issue.message);
      }
      if (table === "effects") for (const issue of geneOrderProtectionEffects.issues(row, tables.effects)) {
        add("効果未対応", table, id, issue.field, issue.message);
      }
      if (table === "effects") for (const issue of geneOrderRecoveryEffects.issues(row, tables.effects)) {
        add("効果未対応", table, id, issue.field, issue.message);
      }
      if (table === "effects") for (const issue of geneOrderForceSwitch.issues(row)) add("効果設定不正",table,id,issue.field,issue.message);
      if (table === "effects") for (const issue of geneOrderSkillSeals.issues(row)) {
        add("効果未対応", table, id, issue.field, issue.message);
      }
      if (table === "effects" && !geneOrderBattle.effectKind(row)) {
        add("効果未対応", table, id, "damage_type", row.damage_type);
      }
      if (table === "effects" && row.effect_group === "element_resistance_down") {
        masterReference(table, id, row, "element", elements, true);
        range(table, id, row, ["turn"], 1, Infinity, true);
      }
      if (table === "battleEffects" && geneOrderBattle.isFieldKind(geneOrderBattle.battleEffectKind(row))) {
        if (row.field_target && !["self", "enemy", "both"].includes(row.field_target)) add("参照不一致", table, id, "field_target", row.field_target);
        if (String(row.field_clearable ?? "").trim() && !/^(true|false)$/i.test(row.field_clearable)) add("参照不一致", table, id, "field_clearable", row.field_clearable);
      }
      if (table === 'battleEffects') for (const issue of geneOrderReverseSpeedField.issues(row)) {
        add('効果未対応',table,id,issue.field,issue.message);
      }
      if (table === 'battleEffects') for (const issue of geneOrderEntryFields.issues(row,tables.effects)) {
        add('効果未対応',table,id,issue.field,issue.message);
      }
      if (table === "battleEffects" && row.battle_effect_group === "field_element_power") masterReference(table, id, row, "breakthrough_element", elements, true);
      if (table === "battleEffects" && ["next_element_power", "field_element_power"].includes(row.battle_effect_group)) {
        masterReference(table, id, row, "element", elements, true);
        if (!String(row.modifier ?? "").trim() || Number(row.modifier) <= 0) {
          add("数値異常", table, id, "modifier", row.modifier);
        }
      }
      if (table === "battleEffects" && !geneOrderBattle.battleEffectKind(row)) {
        add("効果未対応", table, id, "battle_effect_group", row.battle_effect_group);
      }
      if (table === "powerRules" && !geneOrderPowerRules.reference(row.power_rule_group)) {
        add("効果未対応", table, id, "power_rule_group", row.power_rule_group);
      }
    }
  }

  for (const issue of geneOrderPowerRules.issues(tables.powerRules, { complete: true })) add('効果未対応', 'powerRules', issue.id, issue.field, issue.message);

  const pairs = new Set();
  for (const row of tables.effectiveness) {
    const id = `${row.attack_element}/${row.defense_element}`;
    if (pairs.has(id)) add("相性重複", "effectiveness", id, "pair");
    pairs.add(id);
    for (const field of ["attack_element", "defense_element"]) {
      if (!elements.has(row[field])) add("参照不一致", "effectiveness", id, field, row[field]);
    }
    if (!row.multiplier || !Number.isFinite(Number(row.multiplier)) || Number(row.multiplier) < 0) {
      add("数値異常", "effectiveness", id, "multiplier", row.multiplier);
    }
  }
  for (const attack of elements) {
    for (const defense of elements) {
      const id = `${attack}/${defense}`;
      if (!pairs.has(id)) add("相性欠落", "effectiveness", id, "pair");
    }
  }
  return diagnostics;
}

const GO_STAT_RANKS = [
  { max: 19, letter: "G", color: "#A855F7" },
  { max: 39, letter: "F", color: "#35CFFF" },
  { max: 59, letter: "E", color: "#9ACD32" },
  { max: 79, letter: "D", color: "#FFFF00" },
  { max: 99, letter: "C", color: "#FFA500" },
  { max: 119, letter: "B", color: "#FF0000" },
  { max: 139, letter: "A", color: "#FF69B4" },
  { max: 204, letter: "S", color: "#F7B9D4" },
  { max: 379, letter: "SS", color: "#FFD700" },
  { max: 579, letter: "SSS", color: "#7DF9FF" },
  { max: Infinity, letter: "EX", color: "#FFFFFF" },
];
const GO_STAT_RANK_OFFSETS = { hp: 75, phy_atk: 20, phy_def: 20, sp_atk: 20, sp_def: 20, speed: 20 };

function goStatRank(stat, currentValue) {
  if (!Object.hasOwn(GO_STAT_RANK_OFFSETS, stat) || !Number.isFinite(currentValue)) return null;
  const score = currentValue - GO_STAT_RANK_OFFSETS[stat];
  return GO_STAT_RANKS.find(({ max }) => score <= max);
}

// Presentation geometry only. Values are supplied by the existing training/battle engine.
const geneOrderStatBars = globalThis.geneOrderStatBars = (() => {
  const percent = (stat, value) => Math.round(Math.max(0, Math.min(1, (Number(value) - (GO_STAT_RANK_OFFSETS[stat] ?? 0)) / (stat === 'regen_value' ? 50 : 200))) * 100) || 0;
  function segments(stat, base, current) {
    const b=percent(stat,base), c=percent(stat,current);
    return {base:Math.min(b,c),bonus:Math.max(0,c-b),penalty:Math.max(0,b-c),current:c};
  }
  function markup(bar) {
    if (!bar || !['base','bonus','penalty','current'].every(k=>Number.isInteger(bar[k])&&bar[k]>=0&&bar[k]<=100) || bar.base+bar.bonus>100 || bar.current+bar.penalty>100) return '';
    return '<div class="detail-stat-track go-stat-comparison" aria-hidden="true" style="--base-bar-width:'+bar.base+'%;--bonus-bar-width:'+bar.bonus+'%;--penalty-bar-left:'+bar.current+'%;--penalty-bar-width:'+bar.penalty+'%"><span class="detail-stat-fill"></span>'+(bar.bonus?'<span class="detail-stat-bonus-fill"></span>':'')+(bar.penalty?'<span class="detail-stat-penalty-fill"></span>':'')+'</div>';
  }
  function baseProfile(fighter, original, forms=[]) {
    if(fighter.transform){const copied=forms.find(form=>form.character_id===fighter.transform.targetId&&form.image_id===fighter.transform.appearance?.image);return original?{...original,...copied?.overrides}:fighter.transform.base;}
    return {...(original??fighter.base),...fighter.form?.definition?.overrides};
  }
  return Object.freeze({percent,segments,markup,baseProfile});
})();
