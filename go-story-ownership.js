// Story-only GENE licenses and owned individuals. No regular/online roster is read or written.
const geneOrderStoryOwnership = (() => {
  // Match individual.csv's existing Gene Order allocation fields.
  const stats = ["hp", "pa", "pd", "sa", "sd", "sp"];
  const blank = () => ({ schemaVersion: 1, nextId: 1, licenses: [], individuals: [], claimedBattles: [], processedGrants: [] });
  const record = value => !!value && typeof value === "object" && !Array.isArray(value);
  const unique = values => Array.isArray(values) && new Set(values).size === values.length;
  function normalizeIndividual(individual) {
    if (!record(individual)) return individual;
    const order = individual.geneOrder;
    let geneOrder = order;
    if (record(order) && !stats.every(stat => Object.hasOwn(order, stat)) &&
        ["hp", "phy_atk", "phy_def", "sp_atk", "sp_def", "speed"].every(stat => Object.hasOwn(order, stat))) {
      geneOrder = { hp: order.hp, pa: order.phy_atk, pd: order.phy_def, sa: order.sp_atk, sd: order.sp_def, sp: order.speed };
    }
    return { ...individual, geneOrder, individualOrderPoints: individual.individualOrderPoints ?? 0, equipmentId: individual.equipmentId ?? null };
  }

  function create(characterMap, initial = null, { canLearnSkill = null } = {}) {
    let state = initial ? structuredClone(initial) : blank();
    if (Array.isArray(state.individuals)) state.individuals = state.individuals.map(normalizeIndividual);
    function validate(value) {
      if (!record(value) || value.schemaVersion !== 1 || !Number.isSafeInteger(value.nextId) || value.nextId < 1 ||
          !unique(value.claimedBattles) || !value.claimedBattles.every(id => typeof id === "string" && id) ||
          !unique(value.processedGrants) || !value.processedGrants.every(id => typeof id === "string" && id) ||
          !Array.isArray(value.licenses) || !Array.isArray(value.individuals)) throw new Error("所有GENEデータが不正です。");
      const licenses = new Map();
      for (const license of value.licenses) {
        if (!record(license) || typeof license.licenseId !== "string" || !license.licenseId || licenses.has(license.licenseId) ||
            !characterMap.has(license.characterId) || typeof license.acquisitionSource !== "string" || !license.acquisitionSource ||
            typeof license.acquiredAt !== "string") throw new Error("ライセンス情報が不正です。");
        licenses.set(license.licenseId, license);
      }
      const individuals = new Set();
      const usedLicenses = new Set();
      for (const individual of value.individuals) {
        if (!record(individual) || typeof individual.individualId !== "string" || !individual.individualId || individuals.has(individual.individualId) ||
            !characterMap.has(individual.characterId) || !licenses.has(individual.licenseId) ||
            usedLicenses.has(individual.licenseId) ||
            licenses.get(individual.licenseId).characterId !== individual.characterId ||
            individual.acquisitionSource !== licenses.get(individual.licenseId).acquisitionSource ||
            !Array.isArray(individual.skillIds) || !individual.skillIds.length || individual.skillIds.length > 4 ||
            individual.skillIds.some(id => typeof id !== "string" || !id || !(canLearnSkill
              ? canLearnSkill(individual.characterId, id)
              : (characterMap.get(individual.characterId).skillIds ?? []).includes(id))) ||
            !record(individual.geneOrder) || !stats.every(stat => Number.isSafeInteger(individual.geneOrder[stat]) && individual.geneOrder[stat] >= 0 && individual.geneOrder[stat] <= 32) ||
            (typeof geneOrderTraining !== "undefined" ? !geneOrderTraining.pointAllocation(individual.geneOrder).valid : stats.reduce((sum, stat) => sum + individual.geneOrder[stat], 0) > 65) ||
            !Number.isSafeInteger(individual.individualOrderPoints ?? 0) || (individual.individualOrderPoints ?? 0) < 0 || (individual.individualOrderPoints ?? 0) > 25 ||
            (individual.assistId !== null && (typeof individual.assistId !== "string" || !individual.assistId)) ||
            (individual.equipmentId !== null && (typeof individual.equipmentId !== "string" || !individual.equipmentId))) throw new Error("所有個体情報が不正です。");
        individuals.add(individual.individualId);
        usedLicenses.add(individual.licenseId);
      }
      if (individuals.size !== licenses.size || usedLicenses.size !== licenses.size) throw new Error("ライセンスと所有個体の対応が不正です。");
    }
    validate(state);

    function snapshot() { return structuredClone(state); }
    function count(characterId) { return state.individuals.filter(item => item.characterId === characterId).length; }
    function grant(characterId, acquisitionSource, acquiredAt = new Date().toISOString()) {
      const character = characterMap.get(characterId);
      if (!character || typeof acquisitionSource !== "string" || !acquisitionSource) throw new Error("GENE付与の指定が不正です。");
      const licenseId = "story-license-" + String(state.nextId).padStart(6, "0");
      const individualId = "story-individual-" + String(state.nextId).padStart(6, "0");
      const skills = [...new Set((character.skillIds ?? []).filter(Boolean))];
      if (!skills.length) throw new Error("初期技が設定されていないため、GENEを付与できません。");
      const license = { licenseId, characterId, acquisitionSource, acquiredAt };
      const individual = { individualId, characterId, licenseId, acquisitionSource, acquiredAt,
        skillIds: skills, geneOrder: Object.fromEntries(stats.map(stat => [stat, 0])), individualOrderPoints: 0, assistId: null, equipmentId: null };
      state = { ...state, nextId: state.nextId + 1, licenses: [...state.licenses, license], individuals: [...state.individuals, individual] };
      return { license, individual };
    }
    function claimBattle(battleId, characterId, acquiredAt) {
      if (state.claimedBattles.includes(battleId)) return { ok: false, duplicate: true };
      const previous = snapshot();
      try {
        const issued = grant(characterId, "battle:" + battleId, acquiredAt);
        state.claimedBattles.push(battleId);
        validate(state);
        return { ok: true, ...issued };
      } catch (error) { state = previous; throw error; }
    }
    function grantDirect(grantId, characterId, acquiredAt) {
      if (state.processedGrants.includes(grantId)) return { ok: false, duplicate: true };
      if (typeof grantId !== "string" || !grantId) throw new Error("付与IDが不正です。");
      const previous = snapshot();
      try {
        const issued = grant(characterId, "event:" + grantId, acquiredAt);
        state.processedGrants.push(grantId);
        validate(state);
        return { ok: true, ...issued };
      } catch (error) { state = previous; throw error; }
    }
    function restore(value) {
      const next = structuredClone(value);
      if (Array.isArray(next.individuals)) next.individuals = next.individuals.map(normalizeIndividual);
      validate(next); state = next;
    }
    function list() { return state.individuals.map(individual => ({ ...individual, skills: [...individual.skillIds], character: characterMap.get(individual.characterId) })); }
    function getIndividual(individualId) {
      const individual = state.individuals.find(item => item.individualId === individualId);
      return individual ? { ...individual, skillIds: [...individual.skillIds], geneOrder: { ...individual.geneOrder }, character: characterMap.get(individual.characterId) } : null;
    }
    function updateIndividual(individualId, changes) {
      if (!record(changes) || !Object.keys(changes).length ||
          Object.keys(changes).some(key => !["skillIds", "geneOrder", "assistId", "equipmentId"].includes(key))) {
        throw new Error("個体の育成変更が不正です。");
      }
      const previous = snapshot();
      const exists = state.individuals.some(item => item.individualId === individualId);
      if (!exists) throw new Error("所有個体が存在しません。");
      try {
        state = { ...state, individuals: state.individuals.map(item => item.individualId === individualId
          ? normalizeIndividual({ ...item, ...structuredClone(changes) }) : item) };
        validate(state);
        return getIndividual(individualId);
      } catch (error) { state = previous; throw error; }
    }
    function awardOrderPoints(individualIds, amount, maxPoints = 25) {
      if (!Array.isArray(individualIds) || new Set(individualIds).size !== individualIds.length ||
          !Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(maxPoints) || maxPoints < 0 || maxPoints > 25) {
        throw new Error("個体別ポイント報酬が不正です。");
      }
      const rows = individualIds.map(individualId => state.individuals.find(item => item.individualId === individualId));
      if (rows.some(row => !row)) throw new Error("報酬対象の所有個体が存在しません。");
      const rewards = rows.map(row => ({ individualId: row.individualId, before: row.individualOrderPoints ?? 0,
        gained: Math.min(amount, maxPoints - (row.individualOrderPoints ?? 0)), after: Math.min(maxPoints, (row.individualOrderPoints ?? 0) + amount) }));
      const gains = new Map(rewards.map(item => [item.individualId, item.after]));
      state = { ...state, individuals: state.individuals.map(row => gains.has(row.individualId)
        ? { ...row, individualOrderPoints: gains.get(row.individualId) } : row) };
      validate(state);
      return rewards;
    }
    return { snapshot, count, grant, claimBattle, grantDirect, restore, list, getIndividual, updateIndividual, awardOrderPoints };
  }
  return { create, blank };
})();
if (typeof module !== "undefined" && module.exports) module.exports = geneOrderStoryOwnership;
