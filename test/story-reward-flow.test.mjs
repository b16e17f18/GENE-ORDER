import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const context = vm.createContext({ AbortController, Set, Map, Object, Array, Error });
vm.runInContext(readFileSync(root + "go-story-events.js", "utf8"), context);
const api = vm.runInContext("geneOrderStoryEvents", context);

function story() {
  const scenes = new Map([["office", { id: "office" }]]);
  const events = new Map([
    ["trial", { id: "trial", scene: "office", once: true, actions: [{ type: "battle", id: "npc" }] }],
    ["won", { id: "won", scene: "office", once: true, actions: [{ type: "setFlag", flag: "rewarded", value: true }] }],
    ["lost", { id: "lost", scene: "office", once: true, actions: [{ type: "setFlag", flag: "lost", value: true }] }],
    ["draw", { id: "draw", scene: "office", once: true, actions: [{ type: "setFlag", flag: "drawn", value: true }] }]
  ]);
  const battles = new Map([["npc", { id: "npc", scene: "office", teams: { enemy: [{ characterId: "character_019" }, { characterId: "character_019" }] },
    licenseReward: { mode: "opponent-lineup" }, resultEvents: { player: "won", enemy: "lost", draw: "draw" } }]]);
  return { scenes, events, battles, dialogues: new Map(), flags: new Set(["rewarded", "lost", "drawn"]) };
}

test("victory deduplicates reward candidates and saves the claimed result before its result event", async () => {
  const checkpoints = [], claims = [], storyData = story(); let battles = 0;
  const engine = api.create(storyData, {
    refresh() {}, enter: async () => {}, checkpoint: state => checkpoints.push(JSON.parse(JSON.stringify(state))),
    battle: async () => { battles++; return "player"; },
    chooseLicense: async request => {
      assert.deepEqual(Array.from(request.candidates), ["character_019"]);
      assert.equal(await request.confirm("character_019"), true);
    },
    claimLicense: async (battleId, characterId, state) => { claims.push({ battleId, characterId, state }); return true; }, error(error) { throw error; }
  }, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "trial" });
  assert.equal(battles, 1);
  assert.equal(claims.length, 1);
  assert.equal(claims[0].state.battle.reward.status, "claimed");
  assert.ok(claims[0].state.pendingEvents.includes("won"));
  assert.ok(engine.snapshot().completedEvents.includes("won"));
  assert.ok(checkpoints.some(state => state.battle?.reward?.status === "pending"));
});

test("reload in license selection resumes the saved result and does not replay battle", async () => {
  const storyData = story(), checkpoints = [], firstController = new AbortController();
  const first = api.create(storyData, {
    refresh() {}, enter: async () => {}, checkpoint: state => checkpoints.push(JSON.parse(JSON.stringify(state))),
    battle: async () => "player",
    chooseLicense: request => new Promise((resolve, reject) => firstController.signal.addEventListener("abort", () => reject(firstController.signal.reason), { once: true })),
    claimLicense: async () => true, error() {}
  }, firstController.signal);
  await first.run({ to: "office" });
  const running = first.run({ event: "trial" });
  while (!checkpoints.some(state => state.battle?.reward?.status === "pending")) await new Promise(resolve => setTimeout(resolve, 0));
  const pending = checkpoints.find(state => state.battle?.reward?.status === "pending");
  firstController.abort(new Error("reload")); await running;

  let battleAttempts = 0, claims = 0;
  const second = api.create(storyData, {
    refresh() {}, enter: async () => {}, checkpoint() {},
    battle: async () => { battleAttempts++; return "player"; },
    chooseLicense: async request => { assert.equal(await request.confirm("character_019"), true); },
    claimLicense: async () => { claims++; return true; }, error(error) { throw error; }
  }, new AbortController().signal);
  second.restore(pending);
  await second.run({ resume: true });
  assert.equal(battleAttempts, 0);
  assert.equal(claims, 1);
  assert.ok(second.snapshot().completedEvents.includes("won"));
});

test("direct grant persists its idempotency marker with the in-progress event cursor", async () => {
  const storyData = story(), events = new Map(storyData.events);
  events.set("gift", { id: "gift", scene: "office", once: true, actions: [{ type: "grantGene", characterId: "character_019", grantId: "david-reception" }] });
  storyData.events = events;
  const checkpoints = [], issued = [];
  const engine = api.create(storyData, {
    refresh() {}, enter: async () => {}, checkpoint: state => checkpoints.push(JSON.parse(JSON.stringify(state))),
    grantGene: async (characterId, grantId, state) => {
      issued.push({ characterId, grantId });
      assert.ok(state.processedGrants.includes(grantId));
      assert.equal(state.execution.nextAction, 1);
      return true;
    }, error(error) { throw error; }
  }, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "gift" });
  assert.equal(issued.length, 1);
  assert.ok(engine.snapshot().processedGrants.includes("david-reception"));
  assert.ok(engine.snapshot().completedEvents.includes("gift"));
});

test("growth-only victory can be confirmed without a license choice", async () => {
  const storyData = story(), battles = new Map(storyData.battles);
  battles.set("npc", { ...battles.get("npc"), licenseReward: undefined, rewards: { research: 5 } });
  storyData.battles = battles;
  let applied = 0, selected = "unset";
  const engine = api.create(storyData, {
    refresh() {}, enter: async () => {}, checkpoint() {}, battle: async () => "player",
    chooseLicense: async request => {
      assert.deepEqual(Array.from(request.candidates), []);
      assert.equal(request.reward.research, 5);
      assert.equal(await request.confirm(null), true);
    },
    confirmBattleReward: async (battleId, characterId, state) => {
      applied++;
      selected = characterId;
      assert.equal(battleId, "npc");
      assert.equal(state.battle.reward.status, "claimed");
      return true;
    },
    error(error) { throw error; }
  }, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "trial" });
  assert.equal(applied, 1);
  assert.equal(selected, null);
  assert.equal(engine.snapshot().battle.reward.status, "claimed");
  assert.ok(engine.snapshot().completedEvents.includes("won"));
});

test("research and point grant commands persist their unique IDs once", async () => {
  const storyData = story(), events = new Map(storyData.events);
  events.set("growth", { id: "growth", scene: "office", once: true, actions: [
    { type: "grantResearch", amount: 2, grantId: "research-2" },
    { type: "grantOrderPoints", individualIds: ["owner-a", "owner-b"], amount: 1, grantId: "order-1" }
  ] });
  storyData.events = events;
  storyData.growthGrantIds = new Set(["research-2", "order-1"]);
  let calls = 0;
  const engine = api.create(storyData, {
    refresh() {}, enter: async () => {}, checkpoint() {},
    grantGrowth: async (action, state) => {
      calls++;
      assert.ok(state.processedGrowthGrants.includes(action.grantId));
      assert.equal(state.execution.nextAction, calls);
      return true;
    }, error(error) { throw error; }
  }, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "growth" });
  await engine.run({ event: "growth" });
  assert.equal(calls, 2);
  assert.deepEqual(Array.from(engine.snapshot().processedGrowthGrants).sort(), ["order-1", "research-2"]);
});
