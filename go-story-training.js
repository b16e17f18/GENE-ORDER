// Story-only owner training. Shared calculations remain in training-data.js.
const geneOrderStoryTraining = (() => {
  const statLabels = Object.freeze({ hp: "体力", pa: "物理攻撃", pd: "物理防御", sa: "特殊攻撃", sd: "特殊防御", sp: "敏捷" });
  const neutralAssist = Object.freeze({ assist_id: null, name: "補助なし", pa: "1", pd: "1", sa: "1", sd: "1", sp: "1" });
  const record = value => !!value && typeof value === "object" && !Array.isArray(value);

  function parseCsv(text) {
    const rows = []; let row = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i], next = text[i + 1];
      if (ch === '"') {
        if (quoted && next === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (ch === "," && !quoted) { row.push(field); field = ""; }
      else if ((ch === "\n" || ch === "\r") && !quoted) {
        if (ch === "\r" && next === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += ch;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    if (!rows.length) return [];
    const headers = rows.shift().map(value => value.trim());
    return rows.filter(values => values.some(value => value.trim())).map(values =>
      Object.fromEntries(headers.map((header, i) => [header, (values[i] ?? "").trim()])));
  }

  async function load(fetcher = fetch) {
    async function read(path, required) {
      const response = await fetcher(path, { cache: "no-store" });
      if (!response.ok) throw new Error(`${path} を読み込めません（HTTP ${response.status}）。`);
      const rows = parseCsv(await response.text());
      if (!rows.length || !required.every(key => Object.hasOwn(rows[0], key))) throw new Error(`${path} の列定義が不正です。`);
      return rows;
    }
    const [learnsetRows, assistRows] = await Promise.all([
      read("./data/learnset.csv", ["character_id", "phase", "skill_id"]),
      read("./data/gene_assist.csv", ["assist_id", "name", "pa", "pd", "sa", "sd", "sp"])
    ]);
    const assists = new Map();
    for (const row of assistRows) {
      if (!row.assist_id || !row.name || !geneOrderTraining.assistPair(row)) continue;
      if (assists.has(row.assist_id)) throw new Error(`ジーンアシストIDが重複しています：${row.assist_id}`);
      assists.set(row.assist_id, row);
    }
    if (!assists.size) throw new Error("ジーンアシストがありません。");
    return { learnsetRows, assists };
  }

  function blank() { return { schemaVersion: 1, unlockedSkills: [], geneAssistUnlocked: false }; }

  function create({ characterMap, skillMap, learnsetRows, assists, ownership, growth, initial = null }) {
    const state = initial ? structuredClone(initial) : blank();
    if (!record(state) || state.schemaVersion !== 1 || typeof state.geneAssistUnlocked !== "boolean" ||
        !Array.isArray(state.unlockedSkills)) throw new Error("ストーリー育成技術データが不正です。");
    const unlockedSkills = new Map();
    for (const row of state.unlockedSkills) {
      if (!record(row) || !characterMap.has(row.characterId) || !Array.isArray(row.skillIds) ||
          !row.skillIds.length || new Set(row.skillIds).size !== row.skillIds.length || unlockedSkills.has(row.characterId) ||
          row.skillIds.some(id => typeof id !== "string" || !skillMap.has(id) || !candidateSkills(row.characterId).includes(id))) {
        throw new Error("技解禁データが不正です。");
      }
      unlockedSkills.set(row.characterId, new Set(row.skillIds));
    }

    function initialSkills(characterId) { return characterMap.get(characterId)?.skillIds ?? []; }
    function candidateSkills(characterId) {
      if (!characterMap.has(characterId)) return [];
      const candidates = geneOrderTraining.learnedSkills(learnsetRows, characterId)
        .map(row => row.skill_id).filter(id => skillMap.has(id));
      return [...new Set([...initialSkills(characterId), ...candidates])];
    }
    function hasUnlockedSkill(characterId, skillId) {
      return initialSkills(characterId).includes(skillId) || unlockedSkills.get(characterId)?.has(skillId) === true;
    }
    function usableSkills(characterId) {
      return candidateSkills(characterId).filter(id => hasUnlockedSkill(characterId, id));
    }
    function snapshot() {
      return { schemaVersion: 1, unlockedSkills: [...unlockedSkills].map(([characterId, ids]) => ({ characterId, skillIds: [...ids] })),
        geneAssistUnlocked: state.geneAssistUnlocked };
    }
    function restore(value) {
      const restored = create({ characterMap, skillMap, learnsetRows, assists, ownership, growth, initial: value }).snapshot();
      unlockedSkills.clear();
      for (const row of restored.unlockedSkills) unlockedSkills.set(row.characterId, new Set(row.skillIds));
      state.geneAssistUnlocked = restored.geneAssistUnlocked;
    }
    function unlockSkill(characterId, skillId) {
      if (!characterMap.has(characterId)) throw new Error("技解禁対象のGENEが存在しません。");
      if (!skillMap.has(skillId) || !candidateSkills(characterId).includes(skillId)) throw new Error("そのGENEの習得候補にない技です。");
      if (initialSkills(characterId).includes(skillId) || hasUnlockedSkill(characterId, skillId)) return { ok: true, duplicate: true };
      if (!unlockedSkills.has(characterId)) unlockedSkills.set(characterId, new Set());
      unlockedSkills.get(characterId).add(skillId);
      return { ok: true, duplicate: false };
    }
    function unlockGeneAssist() {
      if (state.geneAssistUnlocked) return { ok: true, duplicate: true };
      state.geneAssistUnlocked = true;
      return { ok: true, duplicate: false };
    }
    function allocatedIndividual(individual) {
      return { individual_id: individual.individualId, ...individual.geneOrder,
        skill1: individual.skillIds[0] ?? "", skill2: individual.skillIds[1] ?? "",
        skill3: individual.skillIds[2] ?? "", skill4: individual.skillIds[3] ?? "" };
    }
    function profile(individualId) {
      const owner = ownership.getIndividual(individualId);
      if (!owner) throw new Error("所有個体が存在しません。");
      if (owner.skillIds.some(id => !hasUnlockedSkill(owner.characterId, id))) throw new Error("未解禁の技が個体に設定されています。");
      const assist = owner.assistId === null ? neutralAssist : assists.get(owner.assistId);
      if (!assist) throw new Error("ジーンアシストが存在しません。");
      const character = owner.character;
      const combat = geneOrderTraining.battleProfile(character, allocatedIndividual(owner), assist, character.forms ?? []);
      if (!combat) throw new Error("育成済み能力を計算できません。");
      combat.equipment_id = owner.equipmentId;
      return { character, owner, combat, order: growth.summary(individualId), assist,
        assistPair: geneOrderTraining.assistPair(assist), baseStats: Object.fromEntries(
          Object.values(geneOrderTraining.statFields).map(key => [key, character[key]])),
        trainedStats: Object.fromEntries(Object.values(geneOrderTraining.statFields).map(key => [key, combat[key]])) };
    }
    function previewAllocation(individualId, geneOrder, assistId = undefined) {
      const owner = ownership.getIndividual(individualId);
      if (!owner) throw new Error("所有個体が存在しません。");
      const assistKey = assistId === undefined ? owner.assistId : assistId;
      const assist = assistKey === null ? neutralAssist : assists.get(assistKey);
      if (!assist) throw new Error("ジーンアシストが存在しません。");
      const profileRow = { ...allocatedIndividual(owner), ...geneOrder };
      const stats = geneOrderTraining.calculateStats(owner.character, profileRow, assist);
      if (!stats) throw new Error("育成後の能力値を計算できません。");
      return stats;
    }
    function requireFacility(facilities, name) {
      if (!record(facilities) || facilities[name] !== true) throw new Error("この場所では変更できません。");
    }
    function setOrder(individualId, allocation, facilities) {
      requireFacility(facilities, "geneOrder");
      if (!growth.rankInfo().geneOrderUnlocked) throw new Error("ジーンオーダー技術が未解禁です。");
      const current = ownership.getIndividual(individualId);
      if (!current) throw new Error("所有個体が存在しません。");
      const parsed = Object.fromEntries(geneOrderTraining.stats.map(stat => [stat,
        geneOrderTraining.integer(allocation?.[stat], 0, geneOrderTraining.pointLimit)]));
      const checked = geneOrderTraining.pointAllocation(parsed);
      const available = growth.summary(individualId).available;
      if (!checked.valid || checked.total > available) throw new Error("配分ポイントまたは能力ごとの上限を超えています。");
      previewAllocation(individualId, parsed);
      ownership.updateIndividual(individualId, { geneOrder: parsed });
      return profile(individualId);
    }
    function setSkills(individualId, skillIds, facilities) {
      requireFacility(facilities, "skillChange");
      const current = ownership.getIndividual(individualId);
      if (!current) throw new Error("所有個体が存在しません。");
      if (!Array.isArray(skillIds) || skillIds.length > 4 || !skillIds.length ||
          skillIds.some(id => typeof id !== "string" || !usableSkills(current.characterId).includes(id))) {
        throw new Error("未解禁または習得候補外の技です。");
      }
      ownership.updateIndividual(individualId, { skillIds: [...skillIds] });
      return profile(individualId);
    }
    function setAssist(individualId, assistId, facilities) {
      requireFacility(facilities, "geneAssist");
      if (!state.geneAssistUnlocked) throw new Error("ジーンアシスト技術が未解禁です。");
      if (assistId !== null && (!assists.has(assistId) || !geneOrderTraining.assistPair(assists.get(assistId)))) {
        throw new Error("ジーンアシストの指定が不正です。");
      }
      const current = ownership.getIndividual(individualId);
      if (!current) throw new Error("所有個体が存在しません。");
      previewAllocation(individualId, current.geneOrder, assistId);
      ownership.updateIndividual(individualId, { assistId });
      return profile(individualId);
    }
    function validateOwners() {
      for (const owner of ownership.list()) {
        if (!owner.skillIds.length || owner.skillIds.length > 4 || owner.skillIds.some(id => !usableSkills(owner.characterId).includes(id))) {
          throw new Error(`使用技が未解禁か習得候補外です：${owner.individualId}`);
        }
        if (owner.assistId !== null && (!state.geneAssistUnlocked || !assists.has(owner.assistId))) {
          throw new Error(`ジーンアシスト状態が不正です：${owner.individualId}`);
        }
        profile(owner.individualId);
      }
    }
    return { snapshot, restore, candidateSkills, usableSkills, hasUnlockedSkill, unlockSkill, unlockGeneAssist,
      profile, previewAllocation, setOrder, setSkills, setAssist, validateOwners, assists,
      get geneAssistUnlocked() { return state.geneAssistUnlocked; } };
  }

  return { parseCsv, load, blank, create, statLabels };
})();
if (typeof module !== "undefined" && module.exports) module.exports = geneOrderStoryTraining;
