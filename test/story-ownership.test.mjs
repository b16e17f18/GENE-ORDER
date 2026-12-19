import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = readFileSync(root + "go-story-ownership.js", "utf8");
function api() {
  const context = vm.createContext({ structuredClone });
  vm.runInContext(source, context);
  return vm.runInContext("geneOrderStoryOwnership", context);
}
const characters = new Map([["character_019", { character_id: "character_019", name: "アルカトリオ", hp: 100, skillIds: ["skill_024", "skill_052", "skill_053", "skill_088"] }]]);

test("same character can have distinct licenses and clean default individuals", () => {
  const owners = api().create(characters);
  const first = owners.grant("character_019", "event:first", "2026-01-01T00:00:00.000Z");
  const second = owners.grant("character_019", "event:second", "2026-01-02T00:00:00.000Z");
  assert.notEqual(first.license.licenseId, second.license.licenseId);
  assert.notEqual(first.individual.individualId, second.individual.individualId);
  assert.equal(first.individual.characterId, second.individual.characterId);
  assert.deepEqual(JSON.parse(JSON.stringify(first.individual.geneOrder)), {
    hp: 0, pa: 0, pd: 0, sa: 0, sd: 0, sp: 0
  });
  assert.deepEqual(Array.from(first.individual.skillIds), characters.get("character_019").skillIds);
  assert.equal(first.individual.assistId, null);
  assert.equal(first.individual.equipmentId, null);
  assert.equal(owners.count("character_019"), 2);
});

test("legacy schema 2 allocation keys normalize without changing the allocation", () => {
  const owners = api().create(characters);
  const issued = owners.grant("character_019", "event:legacy");
  const state = owners.snapshot();
  state.individuals[0].geneOrder = { hp: 2, phy_atk: 3, phy_def: 4, sp_atk: 5, sp_def: 6, speed: 7 };
  const restored = api().create(characters, state).getIndividual(issued.individual.individualId);
  assert.deepEqual(JSON.parse(JSON.stringify(restored.geneOrder)), { hp: 2, pa: 3, pd: 4, sa: 5, sd: 6, sp: 7 });
  assert.equal(restored.individualOrderPoints, 0);
});

test("one battle reward creates exactly one license and is idempotent", () => {
  const owners = api().create(characters);
  assert.equal(owners.claimBattle("forest_report_trial", "character_019").ok, true);
  assert.equal(owners.claimBattle("forest_report_trial", "character_019").duplicate, true);
  assert.equal(owners.count("character_019"), 1);
  const loaded = api().create(characters, owners.snapshot());
  assert.equal(loaded.claimBattle("forest_report_trial", "character_019").duplicate, true);
  assert.equal(loaded.count("character_019"), 1);
});

test("direct event grant identifiers prevent replay while allowing another event reward", () => {
  const owners = api().create(characters);
  assert.equal(owners.grantDirect("david-reception", "character_019").ok, true);
  assert.equal(owners.grantDirect("david-reception", "character_019").duplicate, true);
  assert.equal(owners.grantDirect("research-reward", "character_019").ok, true);
  assert.equal(owners.count("character_019"), 2);
});

test("invalid owner save data is rejected", () => {
  const owners = api().create(characters);
  const state = owners.snapshot(); state.individuals.push({ individualId: "broken", characterId: "character_019", licenseId: "missing" });
  assert.throws(() => api().create(characters, state), /所有個体情報が不正/);
});
