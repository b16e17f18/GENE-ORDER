import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(root + path, "utf8");
function api() {
  const context = vm.createContext({ structuredClone, Map, Set, Object, Array, Number, String, Math, BigInt });
  vm.runInContext(read("training-data.js"), context);
  vm.runInContext(read("go-story-ownership.js"), context);
  vm.runInContext(read("go-story-growth.js"), context);
  return vm.runInContext("({ ownership: geneOrderStoryOwnership, growth: geneOrderStoryGrowth })", context);
}
const config = { maxRankPoints: 40, maxIndividualPoints: 25, maxTotalPoints: 65, maxPerStat: 32,
  ranks: [
    { id: "new", researchRequired: 0, orderPoints: 0, geneOrderUnlocked: false },
    { id: "field", researchRequired: 5, orderPoints: 20, geneOrderUnlocked: true },
    { id: "senior", researchRequired: 10, orderPoints: 40, geneOrderUnlocked: true }
  ] };
const characters = new Map([["character_019", { name: "アルカトリオ", skillIds: ["skill_024"] }]]);

test("research rank points apply to every owner while individual points remain distinct and unallocated", () => {
  const { ownership, growth } = api(), owners = ownership.create(characters);
  const first = owners.grant("character_019", "event:first").individual;
  const second = owners.grant("character_019", "event:second").individual;
  const progress = growth.create(config, owners);
  assert.equal(progress.applyResearch(10, "report-1").rankPointIncrease, 40);
  assert.equal(progress.applyResearch(10, "report-1").duplicate, true);
  assert.equal(progress.summary(first.individualId).available, 40);
  assert.equal(progress.summary(second.individualId).available, 40);
  assert.deepEqual(JSON.parse(JSON.stringify(progress.applyIndividualOrder([first.individualId], 30, "fight-1").individuals)), [
    { individualId: first.individualId, before: 0, gained: 25, after: 25 }
  ]);
  assert.equal(progress.summary(first.individualId).available, 65);
  assert.equal(progress.summary(first.individualId).unallocated, 65);
  assert.equal(progress.summary(second.individualId).available, 40);
  assert.equal(owners.getIndividual(first.individualId).geneOrder.pa, 0);
});

test("battle rewards are idempotent and never create individual owners", () => {
  const { ownership, growth } = api(), owners = ownership.create(characters);
  const individual = owners.grant("character_019", "license").individual;
  const progress = growth.create(config, owners);
  const reward = { research: 5, individualOrder: 5, individualIds: [individual.individualId] };
  assert.equal(progress.applyBattleReward("battle-1", reward).ok, true);
  assert.equal(progress.applyBattleReward("battle-1", reward).duplicate, true);
  assert.equal(owners.list().length, 1);
  assert.equal(progress.rankInfo().orderPoints, 20);
  assert.equal(progress.summary(individual.individualId).individualPoints, 5);
  const loaded = growth.create(config, owners, progress.snapshot());
  assert.equal(loaded.applyBattleReward("battle-1", reward).duplicate, true);
});

test("rank data rejects impossible order-point progressions", () => {
  const { growth } = api();
  assert.throws(() => growth.compile({ ...config, ranks: config.ranks.map((rank, index) => index ? { ...rank, orderPoints: 41 } : rank) }), /ランク段階/);
});
