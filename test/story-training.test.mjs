import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(root + path, "utf8");
function modules() {
  const context = vm.createContext({ structuredClone, Map, Set, Object, Array, Number, String, Math, BigInt, AbortController });
  for (const file of ["training-data.js", "go-story-ownership.js", "go-story-growth.js", "go-story-training.js", "go-story-events.js"])
    vm.runInContext(read(file), context, { filename: file });
  return vm.runInContext("({ rules: geneOrderTraining, owners: geneOrderStoryOwnership, growth: geneOrderStoryGrowth, training: geneOrderStoryTraining, events: geneOrderStoryEvents })", context);
}
const characters = new Map([
  ["character_004", { character_id: "character_004", name: "燕型", hp: 140, phy_atk: 110, phy_def: 98, sp_atk: 120, sp_def: 85, speed: 117,
    skillIds: ["skill_initial"], forms: [] }],
  ["character_005", { character_id: "character_005", name: "別種", hp: 100, phy_atk: 80, phy_def: 70, sp_atk: 60, sp_def: 50, speed: 40,
    skillIds: ["skill_018"], forms: [] }]
]);
const skills = new Map([
  ["skill_initial", { skill_id: "skill_initial", name: "初期技", category: "attack", power: 10, cost: 1, text: "初期技の説明", element: "風" }],
  ["skill_017", { skill_id: "skill_017", name: "研究技", category: "attack", power: 30, cost: 3, text: "研究技の説明", element: "水" }],
  ["skill_018", { skill_id: "skill_018", name: "別種技", category: "attack", power: 20, cost: 2, text: "別種技", element: "火" }]
]);
const learnset = [
  { character_id: "character_004", phase: "1", skill_id: "skill_initial" },
  { character_id: "character_004", phase: "2", skill_id: "skill_017" },
  { character_id: "character_005", phase: "1", skill_id: "skill_018" }
];
const assists = new Map([
  ["order_000", { assist_id: "order_000", name: "調和", pa: "1", pd: "1", sa: "1", sd: "1", sp: "1" }],
  ["order_001", { assist_id: "order_001", name: "狂戦", pa: "1.1", pd: "0.9", sa: "1", sd: "1", sp: "1" }]
]);
const growthConfig = { maxRankPoints: 40, maxIndividualPoints: 25, maxTotalPoints: 65, maxPerStat: 32,
  ranks: [{ id: "new", researchRequired: 0, orderPoints: 0, geneOrderUnlocked: false },
    { id: "trained", researchRequired: 1, orderPoints: 40, geneOrderUnlocked: true }] };
const learned = (characterId, skillId) => characters.get(characterId)?.skillIds.includes(skillId) || learnset.some(row => row.character_id === characterId && row.skill_id === skillId);
function setup() {
  const api = modules(), owner = api.owners.create(characters, null, { canLearnSkill: learned });
  const first = owner.grant("character_004", "test:first").individual;
  const second = owner.grant("character_004", "test:second").individual;
  const other = owner.grant("character_005", "test:other").individual;
  const growth = api.growth.create(growthConfig, owner);
  const training = api.training.create({ characterMap: characters, skillMap: skills, learnsetRows: learnset, assists, ownership: owner, growth });
  return { ...api, owner, first, second, other, growth, training };
}

test("order allocation respects the individual pool, stat caps, facility gate, and shared existing calculation", () => {
  const { rules, owner, first, growth, training } = setup();
  const office = { geneOrder: true, skillChange: true, geneAssist: false };
  assert.throws(() => training.setOrder(first.individualId, { hp: 1, pa: 0, pd: 0, sa: 0, sd: 0, sp: 0 }, office), /未解禁/);
  assert.throws(() => training.setOrder(first.individualId, { hp: 0, pa: 0, pd: 0, sa: 0, sd: 0, sp: 0 }, { ...office, geneOrder: false }), /この場所/);
  growth.applyResearch(1, "order-tech");
  growth.applyIndividualOrder([first.individualId], 25, "personal-cap");
  const allocated = { hp: 0, pa: 32, pd: 0, sa: 0, sd: 0, sp: 32 };
  const actual = training.setOrder(first.individualId, allocated, office).combat;
  const expected = rules.battleProfile(characters.get("character_004"), {
    individual_id: first.individualId, ...allocated, skill1: "skill_initial", skill2: "", skill3: "", skill4: ""
  }, { assist_id: null, pa: "1", pd: "1", sa: "1", sd: "1", sp: "1" }, []).
    skillIds;
  assert.deepEqual(Array.from(actual.skillIds), Array.from(expected));
  assert.deepEqual([actual.phy_atk, actual.speed], [142, 149]);
  assert.equal(training.profile(first.individualId).order.unallocated, 1);
  assert.equal(owner.getIndividual(first.individualId).geneOrder.pa, 32);
  assert.equal(owner.getIndividual(first.individualId).individualOrderPoints, 25);
  assert.throws(() => training.setOrder(first.individualId, { ...allocated, hp: 2 }, office), /上限/);
  assert.throws(() => training.setOrder(first.individualId, { ...allocated, hp: 0, pd: 2 }, office), /上限/);
  training.setOrder(first.individualId, { hp: 0, pa: 0, pd: 0, sa: 0, sd: 0, sp: 0 }, office);
  assert.equal(training.profile(first.individualId).order.unallocated, 65);
});

test("species-wide unlocks reach old and future owners while each individual keeps its own four skills", () => {
  const { owner, first, second, growth, training } = setup();
  const facility = { geneOrder: true, skillChange: true, geneAssist: false };
  assert.deepEqual(Array.from(training.usableSkills("character_004")), ["skill_initial"]);
  assert.throws(() => training.unlockSkill("character_005", "skill_017"), /習得候補/);
  training.unlockSkill("character_004", "skill_017");
  assert.equal(training.unlockSkill("character_004", "skill_017").duplicate, true);
  assert.deepEqual(Array.from(training.usableSkills("character_004")), ["skill_initial", "skill_017"]);
  assert.deepEqual(Array.from(training.usableSkills("character_005")), ["skill_018"]);
  training.setSkills(first.individualId, ["skill_017", "skill_initial"], facility);
  assert.deepEqual(Array.from(owner.getIndividual(second.individualId).skillIds), ["skill_initial"]);
  const future = owner.grant("character_004", "test:future").individual;
  assert.deepEqual(Array.from(future.skillIds), ["skill_initial"]);
  assert.ok(training.usableSkills(future.characterId).includes("skill_017"));
  assert.throws(() => training.setSkills(second.individualId, ["skill_018"], facility), /未解禁/);
  assert.throws(() => training.setSkills(first.individualId, ["skill_017"], { ...facility, skillChange: false }), /この場所/);
  assert.throws(() => training.setSkills(first.individualId, ["skill_017", "skill_017", "skill_017", "skill_017", "skill_017"], facility), /未解禁/);
  assert.equal(growth.summary(first.individualId).available, 0);
});

test("Gene Assist has an independent research gate, respects facility scope, and uses existing multiplier rounding", () => {
  const { owner, first, growth, training, rules } = setup();
  const office = { geneOrder: true, skillChange: true, geneAssist: false };
  const lab = { geneOrder: true, skillChange: true, geneAssist: true };
  assert.throws(() => training.setAssist(first.individualId, "order_001", lab), /未解禁/);
  training.unlockGeneAssist();
  assert.equal(training.geneAssistUnlocked, true);
  assert.throws(() => training.setAssist(first.individualId, "order_001", office), /この場所/);
  growth.applyResearch(1, "order-tech");
  training.setOrder(first.individualId, { hp: 0, pa: 1, pd: 0, sa: 0, sd: 0, sp: 0 }, lab);
  const expected = rules.calculateStats(characters.get("character_004"), { hp: 0, pa: 1, pd: 0, sa: 0, sd: 0, sp: 0 }, assists.get("order_001"));
  training.setAssist(first.individualId, "order_001", lab);
  assert.equal(owner.getIndividual(first.individualId).assistId, "order_001");
  assert.deepEqual(JSON.parse(JSON.stringify(training.profile(first.individualId).trainedStats)), JSON.parse(JSON.stringify(expected)));
  training.setAssist(first.individualId, null, lab);
  assert.equal(owner.getIndividual(first.individualId).assistId, null);
});

test("event commands unlock a selected species skill and Gene Assist repeatedly without duplication", async () => {
  const { events } = modules();
  const scenes = new Map([["office", { id: "office" }]]);
  const story = { scenes, events: new Map([["unlock", { id: "unlock", scene: "office", once: true, actions: [
    { type: "unlockSkill", characterId: "character_004", skillId: "skill_017" }, { type: "unlockGeneAssist" }
  ] }]]), dialogues: new Map(), battles: new Map(), flags: new Set() };
  let unlocks = 0;
  const engine = events.create(story, { refresh() {}, enter: async () => {}, checkpoint() {},
    unlockTraining: async (action, state) => { unlocks++; assert.equal(state.execution.nextAction, unlocks); return true; },
    error(error) { throw error; } }, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "unlock" });
  await engine.run({ event: "unlock" });
  assert.equal(unlocks, 2);
  assert.deepEqual(Array.from(engine.snapshot().completedEvents), ["unlock"]);
});

test("unlockSkill definitions reject unknown or species-ineligible identifiers", () => {
  const { events } = modules(), scenes = new Map([["office", { id: "office", hotspots: [] }]]);
  const compile = action => events.compile({ scenes: [], battles: [], events: [{ id: "unlock", scene: "office", actions: [action] }], dialogues: [], flags: [] },
    scenes, () => {}, characters, skills, learned);
  assert.doesNotThrow(() => compile({ type: "unlockSkill", characterId: "character_004", skillId: "skill_017" }));
  assert.throws(() => compile({ type: "unlockSkill", characterId: "character_004", skillId: "skill_missing" }), /定義が不正/);
  assert.throws(() => compile({ type: "unlockSkill", characterId: "character_missing", skillId: "skill_017" }), /定義が不正/);
  assert.throws(() => compile({ type: "unlockSkill", characterId: "character_005", skillId: "skill_017" }), /定義が不正/);
});

test("story training reads existing learnset and Gene Assist tables without editing them", async () => {
  const api = modules();
  const tables = await api.training.load(async path => ({ ok: true, text: async () => read(path.replace(/^\.\//, "")) }));
  const realSkills = new Map(tables.learnsetRows.filter(row => row.character_id === "character_004").map(row =>
    [row.skill_id, { skill_id: row.skill_id, name: row.skill_id }]));
  const realCharacters = new Map([["character_004", { ...characters.get("character_004"), skillIds: [...realSkills.keys()] }]]);
  const realOwner = api.owners.create(realCharacters), realGrowth = api.growth.create(growthConfig, realOwner);
  const available = api.training.create({ characterMap: realCharacters, skillMap: realSkills, learnsetRows: tables.learnsetRows,
    assists: tables.assists, ownership: realOwner, growth: realGrowth });
  assert.equal(available.candidateSkills("character_004").length, 4);
  assert.ok(tables.assists.has("order_000"));
  assert.ok([...tables.assists.values()].every(row => api.rules.assistPair(row)));
});
