import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(root + path, "utf8");

function saveApi(storage) {
  const context = vm.createContext({ window: { localStorage: storage }, Date });
  vm.runInContext(read("go-story-save.js"), context);
  return vm.runInContext("geneOrderStorySave", context).create();
}

function storage(initial = new Map(), fail = "") {
  return {
    initial,
    getItem(key) { if (fail === "read") throw new Error("blocked"); return initial.has(key) ? initial.get(key) : null; },
    setItem(key, value) { if (fail === "write") throw new Error("quota"); initial.set(key, value); }
  };
}

test("story autosave uses an isolated key and round-trips versioned state", () => {
  const backing = storage(new Map([["mhb_save_1", "untouched"]]));
  const save = saveApi(backing);
  const state = { engine: { sceneId: "forest_deep", flags: ["checked_snake"] }, objects: {}, environments: {},
    ownership: { schemaVersion: 1, nextId: 2, licenses: [], individuals: [], claimedBattles: [], processedGrants: [] },
    growth: { schemaVersion: 1, researchPoints: 5, rankId: "rank_02", rankOrderPoints: 10, geneOrderUnlocked: false,
      processedGrants: [], claimedBattleRewards: ["trial"] },
    equipment: { schemaVersion: 1, owned: [{ equipmentId: "equipment_001", quantity: 2 }], processedGrants: ["grant-a"], equipmentChangeUnlocked: true } };
  assert.equal(save.key, "gene-order.story.autosave");
  assert.deepEqual(save.read().status, "empty");
  assert.equal(save.write(state).ok, true);
  assert.deepEqual(JSON.parse(backing.initial.get(save.key)).schemaVersion, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(save.read().state)), state);
  assert.equal(backing.initial.get("mhb_save_1"), "untouched");
});

test("version 1 through 5 saves migrate without overwriting their existing stored bytes", () => {
  const state = { engine: { sceneId: "forest_deep" }, objects: {}, environments: {} };
  for (const schemaVersion of [1, 2, 3, 4, 5]) {
    const priorOwnership = { schemaVersion: 1, nextId: 1, licenses: [], individuals: [], claimedBattles: [], processedGrants: [] };
    const priorGrowth = { schemaVersion: 1, researchPoints: 15, rankId: "rank_04", rankOrderPoints: 30,
      geneOrderUnlocked: true, processedGrants: ["forest-research"], claimedBattleRewards: ["forest_report_trial"] };
    const priorState = schemaVersion === 1 ? state : { ...state, ownership: priorOwnership,
      ...(schemaVersion >= 3 ? { growth: priorGrowth } : {}) };
    const raw = JSON.stringify({ schemaVersion, savedAt: "2026-01-01T00:00:00.000Z", state: priorState });
    const backing = storage(new Map([["gene-order.story.autosave", raw]]));
    const result = saveApi(backing).read();
    assert.equal(result.status, "valid");
    assert.equal(result.migrated, true);
    assert.deepEqual(JSON.parse(JSON.stringify(result.state.ownership)), priorOwnership);
    assert.deepEqual(JSON.parse(JSON.stringify(result.state.training)), { schemaVersion: 1, unlockedSkills: [], geneAssistUnlocked: false });
    assert.deepEqual(JSON.parse(JSON.stringify(result.state.equipment)), { schemaVersion: 1, owned: [], processedGrants: [], equipmentChangeUnlocked: false });
    assert.deepEqual(JSON.parse(JSON.stringify(result.state.engine.lastOwnedTeamIds)), []);
    if (schemaVersion >= 3) assert.deepEqual(JSON.parse(JSON.stringify(result.state.growth)), priorGrowth);
    assert.equal(backing.initial.get("gene-order.story.autosave"), raw);
  }
});

test("legacy individual equipment references become only the matching minimum inventory count", () => {
  const context = vm.createContext({ Date });
  vm.runInContext(read("go-story-save.js"), context);
  const state = vm.runInContext(`geneOrderStorySave.blankEquipment({ individuals: [
    { equipmentId: "equipment_001" }, { equipmentId: null }, { equipmentId: "equipment_001" },
    { equipmentId: "equipment_003" }
  ] })`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), { schemaVersion: 1,
    owned: [{ equipmentId: "equipment_001", quantity: 2 }, { equipmentId: "equipment_003", quantity: 1 }],
    processedGrants: [], equipmentChangeUnlocked: false });
});

test("broken and unsupported saves are reported without modifying their original bytes", () => {
  for (const [raw, status] of [["{broken", "invalid"], [JSON.stringify({ schemaVersion: 99, state: {} }), "unsupported"]]) {
    const backing = storage(new Map([["gene-order.story.autosave", raw]]));
    const save = saveApi(backing);
    assert.equal(save.read().status, status);
    assert.equal(backing.initial.get(save.key), raw);
  }
});

test("localStorage read and write failures are non-fatal", () => {
  assert.equal(saveApi(storage(new Map(), "read")).read().status, "unavailable");
  const save = saveApi(storage(new Map(), "write"));
  assert.equal(save.write({}) .ok, false);
});

function eventApi() {
  const context = vm.createContext({ AbortController, Set, Map, Object, Array, Error });
  vm.runInContext(read("go-story-events.js"), context);
  return vm.runInContext("geneOrderStoryEvents", context);
}

function eventStory() {
  const scenes = new Map([["office", { id: "office", onEnter: "briefing" }], ["forest", { id: "forest" }]]);
  const events = new Map([
    ["briefing", { id: "briefing", scene: "office", once: true, actions: [{ type: "setFlag", flag: "briefed", value: true }] }],
    ["battle", { id: "battle", scene: "office", once: true, actions: [{ type: "battle", id: "trial" }] }],
    ["result", { id: "result", scene: "office", once: true, actions: [{ type: "setFlag", flag: "result_applied", value: true }] }]
  ]);
  const battles = new Map([["trial", { id: "trial", resultEvents: { player: "result", enemy: "result", draw: "result" } }]]);
  return { scenes, events, battles, dialogues: new Map(), flags: new Set(["briefed", "result_applied"]) };
}

test("event snapshots resume a scene without replaying its completed entry event", async () => {
  const api = eventApi(), story = eventStory(), checkpoints = [];
  const ui = { refresh() {}, enter: async () => {}, checkpoint: state => checkpoints.push(state), error(error) { throw error; } };
  const first = api.create(story, ui, new AbortController().signal);
  await first.run({ to: "office" });
  const saved = first.snapshot();
  assert.equal(saved.sceneId, "office");
  assert.ok(saved.completedEvents.includes("briefing"));
  assert.deepEqual(Array.from(saved.flags), ["briefed"]);
  const second = api.create(story, ui, new AbortController().signal);
  second.restore(saved);
  await second.run({ resume: true });
  assert.equal(second.snapshot().completedEvents.filter(id => id === "briefing").length, 1);
});

test("resume scans for newly added eligible automatic events without replaying prior events", async () => {
  const api = eventApi(), priorStory = eventStory(), ui = { refresh() {}, enter: async () => {}, checkpoint() {}, error(error) { throw error; } };
  const prior = api.create(priorStory, ui, new AbortController().signal);
  await prior.run({ to: "office" });
  const saved = prior.snapshot();
  const updatedStory = eventStory();
  updatedStory.flags.add("equipment_ready");
  updatedStory.events.set("equipment_setup", { id: "equipment_setup", scene: "office", auto: true, once: true,
    when: { done: "briefing" }, actions: [{ type: "setFlag", flag: "equipment_ready", value: true }] });
  const resumed = api.create(updatedStory, ui, new AbortController().signal);
  resumed.restore(saved);
  await resumed.run({ resume: true });
  assert.equal(resumed.matches({ flag: "equipment_ready" }), true);
  assert.equal(resumed.snapshot().completedEvents.filter(id => id === "briefing").length, 1);
  assert.ok(resumed.snapshot().completedEvents.includes("equipment_setup"));
});

test("battle result is queued once and saved as applied only after the result event completes", async () => {
  const api = eventApi(), story = eventStory(), checkpoints = [];
  const ui = {
    refresh() {}, enter: async () => {}, checkpoint: state => checkpoints.push(state),
    battle: async () => "draw", error(error) { throw error; }
  };
  const engine = api.create(story, ui, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "battle" });
  const saved = engine.snapshot();
  assert.deepEqual(Array.from(saved.flags).sort(), ["briefed", "result_applied"]);
  assert.equal(saved.battle.status, "complete");
  assert.equal(saved.battle.result, "draw");
  assert.ok(saved.completedEvents.includes("result"));
  const results = checkpoints.filter(value => value.battle?.status === "result-pending");
  assert.equal(results.length, 1);
});

test("a pre-battle checkpoint resumes by starting a fresh battle", async () => {
  const api = eventApi(), story = eventStory(), checkpoints = [];
  const firstController = new AbortController();
  const first = api.create(story, {
    refresh() {}, enter: async () => {}, checkpoint: state => checkpoints.push(state),
    battle: () => new Promise((resolve, reject) => firstController.signal.addEventListener("abort", () => reject(firstController.signal.reason), { once: true })),
    error() {}
  }, firstController.signal);
  await first.run({ to: "office" });
  const interruptedRun = first.run({ event: "battle" });
  await new Promise(resolve => setImmediate(resolve));
  firstController.abort(new Error("simulated close"));
  await interruptedRun;

  const preBattle = checkpoints.find(state => state.battle?.status === "awaiting-result");
  assert.ok(preBattle);
  assert.equal(preBattle.execution.nextAction, 0);
  const secondController = new AbortController();
  let attempts = 0;
  const second = api.create(story, {
    refresh() {}, enter: async () => {}, checkpoint: state => checkpoints.push(state),
    battle: async () => { attempts++; return "player"; }, error(error) { throw error; }
  }, secondController.signal);
  second.restore(preBattle);
  await second.run({ resume: true });
  assert.equal(attempts, 1);
  assert.equal(second.snapshot().battle.status, "complete");
  assert.ok(second.snapshot().completedEvents.includes("result"));
});
