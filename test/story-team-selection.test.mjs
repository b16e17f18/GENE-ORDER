import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(root + path, "utf8");

function teamApi() {
  const context = vm.createContext({ Map, Set, Array, Object, Number, String, Math });
  vm.runInContext(read("go-story-team.js"), context);
  return vm.runInContext("geneOrderStoryTeam", context);
}

function fixture(slots = [1, 1, 1, 1, 1, 1]) {
  const owners = slots.map((slot, index) => ({ individualId: `owner-${index + 1}`, characterId: `gene-${index + 1}` }));
  const ownerMap = new Map(owners.map(owner => [owner.individualId, owner]));
  const characterMap = new Map(owners.map((owner, index) => [owner.characterId, { slot: slots[index] }]));
  return { owners, ownerMap, characterMap };
}

test("owned roster uses total SLOT and allows more than four individuals", () => {
  const api = teamApi(), { owners, ownerMap, characterMap } = fixture();
  const ids = owners.map(owner => owner.individualId);
  assert.deepEqual(JSON.parse(JSON.stringify(api.validateSelection(ids, ownerMap, characterMap, 6))),
    { ok: true, used: 6, remaining: 0, count: 6 });
  assert.equal(api.validateSelection(ids, ownerMap, characterMap, 5).ok, false);
  assert.equal(api.validateSelection([], ownerMap, characterMap, 6).ok, false);
  assert.equal(api.validateSelection([ids[0], ids[0]], ownerMap, characterMap, 6).ok, false);
  assert.equal(api.validateSelection(["unowned"], ownerMap, characterMap, 6).ok, false);
  const eight = fixture(Array(8).fill(1));
  assert.equal(api.validateSelection(eight.owners.map(owner => owner.individualId), eight.ownerMap, eight.characterMap, 8).ok, true);
});

test("different individuals of the same species are separate roster entries", () => {
  const api = teamApi();
  const owners = [{ individualId: "same-a", characterId: "gene" }, { individualId: "same-b", characterId: "gene" }];
  const ownerMap = new Map(owners.map(owner => [owner.individualId, owner]));
  const characterMap = new Map([["gene", { slot: 3 }]]);
  assert.equal(api.validateSelection(["same-a", "same-b"], ownerMap, characterMap, 6).used, 6);
});

test("prior roster is restored in order, trims to the slot limit, and can add after removal", () => {
  const api = teamApi(), { owners, ownerMap, characterMap } = fixture([2, 3, 3, 3, 1, 1]);
  const selected = api.initialSelection(["owner-2", "missing", "owner-3", "owner-4"], owners, characterMap, 6);
  assert.deepEqual(Array.from(selected), ["owner-2", "owner-3"]);
  const removed = api.toggle(selected, "owner-2", ownerMap, characterMap, 6);
  assert.deepEqual(Array.from(removed.ids), ["owner-3"]);
  const added = api.toggle(removed.ids, "owner-4", ownerMap, characterMap, 6);
  assert.deepEqual(Array.from(added.ids), ["owner-3", "owner-4"]);
  assert.equal(api.validateSelection(["owner-1", "owner-2"], ownerMap, characterMap, 4).ok, false);
});

test("unset and zero SLOT values are rejected, and previous entries are skipped safely", () => {
  const api = teamApi(), { owners, ownerMap, characterMap } = fixture([null, 0, 2]);
  assert.equal(api.slotCost(owners[0], characterMap), null);
  assert.equal(api.slotCost(owners[1], characterMap), null);
  assert.equal(api.validateSelection(["owner-1"], ownerMap, characterMap, 6).ok, false);
  assert.deepEqual(Array.from(api.initialSelection(["owner-1", "owner-2"], owners, characterMap, 6)), ["owner-3"]);
});

test("owned selection is saved before battle, rewards every selected owner, and resumes with its saved roster", async () => {
  const context = vm.createContext({ AbortController, Set, Map, Object, Array, Error, JSON });
  vm.runInContext(read("go-story-events.js"), context);
  const api = vm.runInContext("geneOrderStoryEvents", context);
  const scenes = new Map([["office", { id: "office" }]]);
  const events = new Map([
    ["fight", { id: "fight", scene: "office", once: true, actions: [{ type: "battle", id: "owned" }] }],
    ["result", { id: "result", scene: "office", once: true, actions: [{ type: "setFlag", flag: "finished", value: true }] }]
  ]);
  const battle = { id: "owned", scene: "office", npcName: "仮NPC", mustWin: false,
    playerSelection: { source: "owned", slotLimit: 6, revealEnemyRoster: true, allowCancel: true },
    teams: { enemy: ["npc"] }, resultEvents: { player: "result", enemy: "result", draw: "result" },
    rewards: { individualOrder: 1 }, licenseReward: { mode: "none" } };
  const story = { scenes, events, dialogues: new Map(), battles: new Map([["owned", battle]]), flags: new Set(["finished"]) };
  const ids = ["a", "b", "c", "d", "e", "f"];
  const checkpoints = [];
  let received;
  const engine = api.create(story, {
    refresh() {}, enter: async () => {}, selectPlayerTeam: async () => ({ individualIds: ids,
      members: ids.map((individualId, index) => ({ characterId: `gene-${index}`, individualId })) }),
    checkpoint: state => { checkpoints.push(JSON.parse(JSON.stringify(state))); return true; },
    battle: async spec => { received = spec; return "player"; },
    chooseLicense: ({ confirm }) => confirm(null), confirmBattleReward: () => true,
    error(error) { throw error; }
  }, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "fight" });
  assert.equal(received.teams.player.length, 6);
  assert.deepEqual(Array.from(engine.snapshot().battle.rewardTargets), ids);
  assert.deepEqual(Array.from(engine.snapshot().lastOwnedTeamIds), ids);
  assert.ok(checkpoints.some(state => state.battle?.status === "awaiting-result" && state.battle.rewardTargets.length === 6));
  assert.equal(engine.snapshot().battle.status, "complete");
  assert.ok(engine.snapshot().completedEvents.includes("fight"));
});

test("cancelling owned selection does not complete or save the battle event", async () => {
  const context = vm.createContext({ AbortController, Set, Map, Object, Array, Error, JSON });
  vm.runInContext(read("go-story-events.js"), context);
  const api = vm.runInContext("geneOrderStoryEvents", context);
  const scenes = new Map([["office", { id: "office" }]]);
  const events = new Map([["fight", { id: "fight", scene: "office", once: true, actions: [{ type: "battle", id: "owned" }] }]]);
  const battle = { id: "owned", scene: "office", npcName: "仮NPC", mustWin: false,
    playerSelection: { source: "owned", slotLimit: 6, revealEnemyRoster: false, allowCancel: true },
    teams: { enemy: ["npc"] }, resultEvents: { player: "result", enemy: "result", draw: "result" } };
  const story = { scenes, events, dialogues: new Map(), battles: new Map([["owned", battle]]), flags: new Set() };
  let errors = 0, battles = 0;
  const engine = api.create(story, { refresh() {}, enter: async () => {}, selectPlayerTeam: async () => null,
    battle: async () => { battles++; return "player"; }, error() { errors++; } }, new AbortController().signal);
  await engine.run({ to: "office" });
  await engine.run({ event: "fight" });
  assert.equal(battles, 0);
  assert.equal(errors, 0);
  assert.equal(engine.available("fight"), true);
  assert.equal(engine.snapshot().battle, null);
});

test("story battle path can create a trained owned team over the regular four-member limit", () => {
  const battle = {
    moveAvailability: () => ({ issues: [] }),
    createBattle: teams => ({ teams: Object.fromEntries(["player", "enemy"].map(side => [side,
      teams[side].map(base => ({ base, hp: base.hp, energy: 1 }))])), startEvents: [], active: {}, fields: {} })
  };
  const context = vm.createContext({ Map, Set, Array, Object, Number, String, Math, geneOrderBattle: battle });
  vm.runInContext(read("go-ui.js"), context);
  const ui = vm.runInContext("geneOrderUI", context);
  const character = { character_id: "gene", name: "試験GENE", hp: 200, phy_atk: 100, phy_def: 100,
    sp_atk: 100, sp_def: 100, speed: 100, energy_charge: 1, element_1: "無", skillIds: ["hit"] };
  const data = { characterMap: new Map([["gene", character], ["npc", { ...character, character_id: "npc" }]]),
    elements: new Map([["無", {}]]), skills: new Map([["hit", {}]]) };
  const members = Array.from({ length: 5 }, (_, index) => ({ characterId: "gene", individualId: `owned-${index}`,
    skills: ["hit"], combatProfile: { ...character, character_id: "gene", individual_id: `owned-${index}`, hp: 200 + index } }));
  const settings = { mode: "enemy", team: { player: members.map(() => "gene"), enemy: ["npc"] }, lead: { player: "gene", enemy: "npc" },
    storyOwnedSlotSelection: true, storyMembers: { player: members, enemy: [{ characterId: "npc" }] } };
  assert.equal(ui.createMatch(data, settings, { storyPlayerLimit: null }).battle.teams.player.length, 5);
  assert.throws(() => ui.createMatch(data, settings), /各チームは1〜4体/);
  assert.equal(ui.createMatch(data, settings, { storyPlayerLimit: null }).battle.teams.player[4].base.hp, 204);
});

test("existing battle core accepts larger story rosters and exposes every reserve for switches", () => {
  const context = vm.createContext({ document: { addEventListener() {} } });
  for (const file of ["data-validation.js", "passive.js", "battle-core.js", "battle-ai.js", "bgm.js", "dialogue-manager.js", "app.js"]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const go = vm.runInContext("geneOrderBattle", context);
  const strike = { skill_id: "strike", name: "攻撃", category: "attack", attack_type: "physical",
    element: "fire", element2: null, power: 40, priority: 0, cost: 1 };
  const fighter = (index, side) => ({ character_id: `${side}-${index}`, name: `${side}-${index}`, hp: 100,
    phy_atk: 100, phy_def: 100, sp_atk: 100, sp_def: 100, speed: 100, energy_charge: 1,
    element_1: "fire", skillIds: ["strike"] });
  for (const [playerCount, enemyCount] of [[1, 1], [2, 2], [3, 1], [3, 3], [6, 1]]) {
    const battle = go.createBattle({ player: Array.from({ length: playerCount }, (_, i) => fighter(i, "p")),
      enemy: Array.from({ length: enemyCount }, (_, i) => fighter(i, "e")), skills: new Map([[strike.skill_id, strike]]),
      effectiveness: new Map([["fire", new Map([["fire", 1]])]]), manualSwitches: true });
    assert.equal(battle.teams.player.length, playerCount);
    assert.equal(battle.teams.enemy.length, enemyCount);
    assert.equal(go.switchTargets(battle, "player").length, playerCount - 1);
    const resolved = go.resolveTurn(battle, { player: { type: "move", moveId: "strike" }, enemy: { type: "move", moveId: "strike" } });
    assert.ok(Array.isArray(resolved.events));
    assert.equal(battle.turn, 2);
  }
});
