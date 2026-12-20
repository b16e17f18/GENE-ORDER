import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(root + path, "utf8");

async function fixture() {
  const csv = read("data/equipment.csv");
  const context = vm.createContext({ structuredClone, Map, Set, Object, Array, Number, String, Error,
    geneOrderStoryEnvironment: { names: new Set(["rain", "fog"]) },
    fetch: async () => ({ ok: true, text: async () => csv }) });
  for (const file of ["equipment-data.js", "go-story-ownership.js", "go-story-training.js", "go-story-equipment.js", "go-story-events.js"])
    vm.runInContext(read(file), context, { filename: file });
  const api = vm.runInContext("({ equipment: geneOrderStoryEquipment, owners: geneOrderStoryOwnership, training: geneOrderStoryTraining, events: geneOrderStoryEvents })", context);
  const equipmentMap = await api.equipment.load();
  const characters = new Map([
    ["beast-a", { character_id: "beast-a", name: "獣族A", species_id: "beast", skillIds: ["skill-a"] }],
    ["beast-b", { character_id: "beast-b", name: "獣族B", species_id: "beast", skillIds: ["skill-a"] }],
    ["bird", { character_id: "bird", name: "鳥獣族", species_id: "bird_beast", skillIds: ["skill-a"] }],
    ["reptile", { character_id: "reptile", name: "爬虫類族", species_id: "reptile", skillIds: ["skill-a"] }]
  ]);
  const owners = api.owners.create(characters);
  const first = owners.grant("beast-a", "test:first").individual.individualId;
  const second = owners.grant("beast-b", "test:second").individual.individualId;
  const bird = owners.grant("bird", "test:bird").individual.individualId;
  const reptile = owners.grant("reptile", "test:reptile").individual.individualId;
  const equipment = api.equipment.create(equipmentMap, owners);
  return { api, equipmentMap, owners, equipment, first, second, bird, reptile };
}

test("existing equipment.csv is the source and exposes all five definitions unchanged", async () => {
  const { equipmentMap } = await fixture();
  assert.equal(equipmentMap.size, 5);
  assert.equal(equipmentMap.get("equipment_001").name, "ハートイコライザー");
  assert.deepEqual(Array.from(equipmentMap.get("equipment_001").speciesIds), ["beast"]);
  assert.equal(equipmentMap.get("equipment_003").consumable, "TRUE");
  assert.equal(equipmentMap.get("equipment_001").image_id, "");
});

test("story event compiler accepts equipment grants and unlocks while rejecting invalid items and quantities", async () => {
  const { api, equipmentMap } = await fixture();
  const scenes = new Map([["office", { id: "office", hotspots: [] }]]);
  const compile = actions => api.events.compile({ scenes: [], flags: [], dialogues: [], battles: [], events: [
    { id: "equipment-setup", scene: "office", actions }
  ] }, scenes, () => {}, null, null, null, equipmentMap);
  const compiled = compile([
    { type: "grantEquipment", grantId: "grant-heart", equipmentId: "equipment_001", quantity: 2 },
    { type: "grantEquipment", grantId: "grant-bird", equipmentId: "equipment_003", quantity: 1 },
    { type: "unlockEquipmentChange" }
  ]);
  assert.deepEqual(Array.from(compiled.equipmentGrantIds), ["grant-heart", "grant-bird"]);
  assert.throws(() => compile([{ type: "grantEquipment", grantId: "unknown-item", equipmentId: "missing", quantity: 1 }]), /不正/);
  assert.throws(() => compile([{ type: "grantEquipment", grantId: "invalid-quantity", equipmentId: "equipment_001", quantity: 0 }]), /不正/);
});

test("equipment grants are quantity based, additive, and idempotent", async () => {
  const { equipment } = await fixture();
  assert.deepEqual(JSON.parse(JSON.stringify(equipment.grant("reward-a", "equipment_001", 2))), { ok: true, quantity: 2 });
  assert.equal(equipment.grant("reward-a", "equipment_001", 2).duplicate, true);
  assert.equal(equipment.grant("reward-b", "equipment_001", 1).quantity, 3);
  assert.throws(() => equipment.grant("bad-id", "missing", 1), /不正/);
  assert.throws(() => equipment.grant("bad-count", "equipment_001", 0), /不正/);
  assert.throws(() => equipment.grant("bad-count-2", "equipment_001", 1.5), /不正/);
  assert.equal(equipment.counts("equipment_001").owned, 3);
});

test("equipment assignment enforces unlock, facility, stock and species without transferring gear", async () => {
  const { equipment, owners, first, second, bird, reptile } = await fixture();
  equipment.grant("beast-gear", "equipment_001", 2);
  equipment.grant("bird-gear", "equipment_003", 1);
  equipment.grant("rep-gear", "equipment_004", 1);
  const allowed = { equipmentChange: true };
  assert.throws(() => equipment.setEquipment(first, "equipment_001", allowed), /未解禁/);
  equipment.unlockChange();
  assert.throws(() => equipment.setEquipment(first, "equipment_001", { equipmentChange: false }), /この場所/);
  equipment.setEquipment(first, "equipment_001", allowed);
  equipment.setEquipment(second, "equipment_001", allowed);
  equipment.setEquipment(bird, "equipment_003", allowed);
  equipment.setEquipment(reptile, "equipment_004", allowed);
  assert.deepEqual(JSON.parse(JSON.stringify(equipment.counts("equipment_001"))), { owned: 2, equipped: 2, available: 0 });
  assert.equal(owners.getIndividual(first).equipmentId, "equipment_001");
  assert.throws(() => equipment.setEquipment(first, "equipment_002", allowed), /未装備品/);
  assert.throws(() => equipment.setEquipment(reptile, "equipment_001", allowed), /種族/);
  equipment.setEquipment(first, null, allowed);
  assert.deepEqual(JSON.parse(JSON.stringify(equipment.counts("equipment_001"))), { owned: 2, equipped: 1, available: 1 });
  equipment.setEquipment(first, "equipment_001", allowed);
  assert.equal(equipment.getInfo(first).current.name, "ハートイコライザー");
});

test("equipment change is one owner update and a prior snapshot restores a failed save", async () => {
  const { equipment, owners, first } = await fixture();
  equipment.grant("beast-a", "equipment_001", 1);
  equipment.grant("beast-b", "equipment_002", 1);
  equipment.unlockChange();
  equipment.setEquipment(first, "equipment_001", { equipmentChange: true });
  const before = owners.snapshot();
  equipment.setEquipment(first, "equipment_002", { equipmentChange: true });
  assert.equal(owners.getIndividual(first).equipmentId, "equipment_002");
  owners.restore(before);
  assert.equal(owners.getIndividual(first).equipmentId, "equipment_001");
  equipment.restore(equipment.snapshot());
  assert.deepEqual(JSON.parse(JSON.stringify(equipment.counts("equipment_001"))), { owned: 1, equipped: 1, available: 0 });
});
