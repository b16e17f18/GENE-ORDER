// Story saves use a single, versioned key that is independent of battle saves.
const geneOrderStorySave = (() => {
  const KEY = "gene-order.story.autosave";
  const SCHEMA_VERSION = 6;
  const blankOwnership = () => ({ schemaVersion: 1, nextId: 1, licenses: [], individuals: [], claimedBattles: [], processedGrants: [] });
  const blankTraining = () => ({ schemaVersion: 1, unlockedSkills: [], geneAssistUnlocked: false });
  function blankEquipment(ownership = null) {
    const counts = new Map();
    for (const individual of ownership?.individuals ?? []) {
      if (typeof individual.equipmentId === "string" && individual.equipmentId) {
        counts.set(individual.equipmentId, (counts.get(individual.equipmentId) ?? 0) + 1);
      }
    }
    return { schemaVersion: 1, owned: [...counts].map(([equipmentId, quantity]) => ({ equipmentId, quantity })),
      processedGrants: [], equipmentChangeUnlocked: false };
  }
  const record = value => !!value && typeof value === "object" && !Array.isArray(value);

  function create(storage = null, key = KEY) {
    if (typeof key !== "string" || !key.trim()) throw new Error("ストーリーセーブキーが不正です。");
    function getStorage() { return storage ?? window.localStorage; }
    function read() {
      try {
        const raw = getStorage().getItem(key);
        if (raw === null) return { status: "empty", exists: false, state: null };
        let envelope;
        try { envelope = JSON.parse(raw); }
        catch { return { status: "invalid", exists: true, state: null, error: "セーブデータのJSONが破損しています。" }; }
        if (!record(envelope) || !Number.isInteger(envelope.schemaVersion) || !record(envelope.state)) {
          return { status: "invalid", exists: true, state: null, error: "セーブデータの形式が不正です。" };
        }
        if ([1, 2, 3, 4, 5].includes(envelope.schemaVersion) && envelope.state.engine && envelope.state.objects && envelope.state.environments) {
          return { status: "valid", exists: true, migrated: true,
            state: { ...envelope.state,
              engine: { ...envelope.state.engine, lastOwnedTeamIds: envelope.state.engine.lastOwnedTeamIds ?? [] },
              ownership: envelope.schemaVersion === 1 ? blankOwnership() : envelope.state.ownership ?? blankOwnership(),
              training: envelope.state.training ?? blankTraining(),
              equipment: envelope.state.equipment ?? blankEquipment(envelope.state.ownership),
              ...(envelope.state.growth ? { growth: envelope.state.growth } : {}) }, savedAt: envelope.savedAt };
        }
        if (envelope.schemaVersion !== SCHEMA_VERSION) {
          return { status: "unsupported", exists: true, state: null, error: "このセーブデータの形式には対応していません。" };
        }
        return { status: "valid", exists: true, state: envelope.state, savedAt: envelope.savedAt };
      } catch (error) {
        return { status: "unavailable", exists: false, state: null, error: "セーブデータを読み込めません。" };
      }
    }

    function write(state) {
      try {
        if (!record(state)) throw new Error("保存するストーリー状態が不正です。");
        const envelope = { schemaVersion: SCHEMA_VERSION, savedAt: new Date().toISOString(), state };
        getStorage().setItem(key, JSON.stringify(envelope));
        return { ok: true };
      } catch (error) {
        return { ok: false, error: "オートセーブに失敗しました。" };
      }
    }

    return { key, schemaVersion: SCHEMA_VERSION, read, write };
  }

  return { KEY, SCHEMA_VERSION, blankEquipment, create };
})();
