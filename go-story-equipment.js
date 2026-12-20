// Story-owned equipment counts and per-individual assignments. Effects are not applied here.
const geneOrderStoryEquipment = (() => {
  const blank = () => ({ schemaVersion: 1, owned: [], processedGrants: [], equipmentChangeUnlocked: false });
  const record = value => !!value && typeof value === "object" && !Array.isArray(value);
  const text = value => typeof value === "string" && value.trim().length > 0;

  async function load() {
    const response = await fetch("./data/equipment.csv");
    if (!response.ok) throw new Error("./data/equipment.csv を読み込めません。");
    const rows = geneOrderStoryTraining.parseCsv((await response.text()).replace(/^\uFEFF/, ""));
    const required = ["equipment_id", "name", "species", "description", "trigger", "effect", "value", "condition", "consumable", "image_id"];
    if (!rows.length || !required.every(key => Object.hasOwn(rows[0], key))) throw new Error("equipment.csv の列定義が不正です。");
    const map = new Map();
    for (const row of rows) {
      if (row.equipment_id === "装備ID" && row.name === "装備品名") continue;
      if (!text(row.equipment_id) || !text(row.name) || !geneOrderEquipment.speciesIds(row).length || !geneOrderEquipment.effectOf(row.effect) ||
          !["TRUE", "FALSE"].includes(row.consumable) || map.has(row.equipment_id)) throw new Error("装備品データが不正です。");
      map.set(row.equipment_id, { ...row, speciesIds: geneOrderEquipment.speciesIds(row) });
    }
    if (!map.size) throw new Error("装備品がありません。");
    return map;
  }

  function create(equipmentMap, ownership, initial = null) {
    let state = initial ? structuredClone(initial) : blank();
    function validate(value) {
      if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.owned) ||
          !Array.isArray(value.processedGrants) || new Set(value.processedGrants).size !== value.processedGrants.length ||
          !value.processedGrants.every(text) || typeof value.equipmentChangeUnlocked !== "boolean") throw new Error("ストーリー装備品データが不正です。");
      const counts = new Map();
      for (const row of value.owned) {
        if (!record(row) || !equipmentMap.has(row.equipmentId) || !Number.isSafeInteger(row.quantity) || row.quantity < 1 || counts.has(row.equipmentId)) {
          throw new Error("装備品所持数が不正です。");
        }
        counts.set(row.equipmentId, row.quantity);
      }
      const equipped = new Map();
      for (const owner of ownership.list()) {
        if (owner.equipmentId === null) continue;
        const item = equipmentMap.get(owner.equipmentId);
        if (!item || !geneOrderEquipment.canEquip(item, owner.character.species_id)) throw new Error("所有個体の装備品または種族制限が不正です。");
        equipped.set(owner.equipmentId, (equipped.get(owner.equipmentId) ?? 0) + 1);
      }
      for (const [id, count] of equipped) if (count > (counts.get(id) ?? 0)) throw new Error("装備中の数が所有数を超えています。");
    }
    validate(state);

    function snapshot() { return structuredClone(state); }
    function restore(value) { const next = structuredClone(value); validate(next); state = next; }
    function total(id) { return state.owned.find(row => row.equipmentId === id)?.quantity ?? 0; }
    function equipped(id) { return ownership.list().filter(owner => owner.equipmentId === id).length; }
    function counts(id) { const owned = total(id), inUse = equipped(id); return { owned, equipped: inUse, available: owned - inUse }; }
    function grant(grantId, equipmentId, quantity) {
      if (!text(grantId) || !equipmentMap.has(equipmentId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 9999) {
        throw new Error("装備品付与の指定が不正です。");
      }
      if (state.processedGrants.includes(grantId)) return { ok: false, duplicate: true };
      const old = snapshot(), items = new Map(state.owned.map(row => [row.equipmentId, row.quantity]));
      const next = (items.get(equipmentId) ?? 0) + quantity;
      if (!Number.isSafeInteger(next)) throw new Error("装備品所持数が上限を超えます。");
      items.set(equipmentId, next);
      state = { ...state, owned: [...items].map(([id, amount]) => ({ equipmentId: id, quantity: amount })),
        processedGrants: [...state.processedGrants, grantId] };
      try { validate(state); return { ok: true, quantity: next }; }
      catch (error) { state = old; throw error; }
    }
    function unlockChange() { state.equipmentChangeUnlocked = true; }
    function getInfo(individualId) {
      const owner = ownership.getIndividual(individualId);
      if (!owner) throw new Error("所有個体が存在しません。");
      const current = owner.equipmentId === null ? null : equipmentMap.get(owner.equipmentId);
      const items = [...equipmentMap.values()].map(item => {
        const stock = counts(item.equipment_id), compatible = geneOrderEquipment.canEquip(item, owner.character.species_id);
        return { item, ...stock, compatible, selectable: compatible && (owner.equipmentId === item.equipment_id || stock.available > 0) };
      });
      return { owner, current, equipmentChangeUnlocked: state.equipmentChangeUnlocked, items };
    }
    function setEquipment(individualId, equipmentId, facilities) {
      if (facilities?.equipmentChange !== true) throw new Error("この場所では装備品を変更できません。");
      if (!state.equipmentChangeUnlocked) throw new Error("装備品変更技術が未解禁です。");
      const owner = ownership.getIndividual(individualId);
      if (!owner) throw new Error("所有個体が存在しません。");
      if (equipmentId === owner.equipmentId) return owner;
      if (equipmentId !== null) {
        const item = equipmentMap.get(equipmentId);
        if (!item) throw new Error("装備品が存在しません。");
        if (!geneOrderEquipment.canEquip(item, owner.character.species_id)) throw new Error("この個体の種族は装備条件を満たしていません。");
        if (counts(equipmentId).available < 1) throw new Error("装備できる未装備品がありません。");
      }
      return ownership.updateIndividual(individualId, { equipmentId });
    }
    return { snapshot, restore, total, equipped, counts, grant, unlockChange, getInfo, setEquipment,
      get equipmentChangeUnlocked() { return state.equipmentChangeUnlocked; } };
  }

  return { blank, load, create };
})();
if (typeof module !== "undefined" && module.exports) module.exports = geneOrderStoryEquipment;
