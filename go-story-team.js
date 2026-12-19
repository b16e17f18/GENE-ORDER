// Story-only owned roster validation. Regular and online teams keep their own limits.
const geneOrderStoryTeam = (() => {
  function slotCost(owner, characterMap) {
    const slot = characterMap.get(owner?.characterId)?.slot;
    return Number.isSafeInteger(slot) && slot > 0 ? slot : null;
  }

  function cost(ids, owners, characterMap) {
    return ids.reduce((sum, id) => {
      const owner = owners.get(id);
      const value = owner && slotCost(owner, characterMap);
      return value === null || value === undefined ? NaN : sum + value;
    }, 0);
  }

  function validateSelection(ids, owners, characterMap, slotLimit) {
    if (!Number.isSafeInteger(slotLimit) || slotLimit <= 0) return { ok: false, error: "総SLOT上限の設定が不正です。" };
    if (!Array.isArray(ids) || !ids.length) return { ok: false, error: "所有GENEを1体以上選択してください。" };
    if (new Set(ids).size !== ids.length) return { ok: false, error: "同じ個体は重複して選択できません。" };
    if (ids.some(id => typeof id !== "string" || !owners.has(id))) return { ok: false, error: "未所有または不明な個体が選択されています。" };
    if (ids.some(id => slotCost(owners.get(id), characterMap) === null)) return { ok: false, error: "SLOTが未設定または不正な個体は編成できません。" };
    const used = cost(ids, owners, characterMap);
    if (used > slotLimit) return { ok: false, error: "総SLOT上限を超えています。" };
    return { ok: true, used, remaining: slotLimit - used, count: ids.length };
  }

  function initialSelection(previousIds, ownerList, characterMap, slotLimit) {
    const owners = new Map(ownerList.map(owner => [owner.individualId, owner]));
    const selected = [];
    let used = 0;
    for (const id of Array.isArray(previousIds) ? previousIds : []) {
      const owner = owners.get(id), value = owner && slotCost(owner, characterMap);
      if (!owner || value === null || selected.includes(id) || used + value > slotLimit) continue;
      selected.push(id); used += value;
    }
    if (!selected.length) {
      for (const owner of ownerList) {
        const value = slotCost(owner, characterMap);
        if (value === null || used + value > slotLimit) continue;
        selected.push(owner.individualId); used += value;
      }
    }
    return selected;
  }

  function toggle(ids, individualId, owners, characterMap, slotLimit) {
    if (ids.includes(individualId)) return { ok: true, ids: ids.filter(id => id !== individualId) };
    const next = [...ids, individualId];
    const result = validateSelection(next, owners, characterMap, slotLimit);
    return result.ok ? { ok: true, ids: next } : { ...result, ids };
  }

  return Object.freeze({ slotCost, cost, validateSelection, initialSelection, toggle });
})();

if (typeof module !== "undefined" && module.exports) module.exports = geneOrderStoryTeam;
