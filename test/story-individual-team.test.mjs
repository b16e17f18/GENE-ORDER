import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));

test("story match keeps same-character owned fighters separate while regular roster rules stay unchanged", () => {
  const battle = {
    moveAvailability: () => ({ issues: [] }),
    createBattle: teams => ({ teams: Object.fromEntries(["player", "enemy"].map(side => [side,
      teams[side].map(base => ({ base, hp: base.hp, energy: 0 }))])), startEvents: [], active: {}, fields: {} })
  };
  const context = vm.createContext({ Map, Set, Array, Object, Number, String, Math, geneOrderBattle: battle });
  vm.runInContext(readFileSync(root + "go-ui.js", "utf8"), context);
  const ui = vm.runInContext("geneOrderUI", context);
  const character = { character_id: "character_019", name: "アルカトリオ", hp: 243, phy_atk: 120, phy_def: 107,
    sp_atk: 74, sp_def: 84, speed: 72, energy_charge: 1, element_1: "無", species_id: "爬虫類族",
    skillIds: ["skill_024", "skill_052", "skill_053", "skill_088"] };
  const data = { characterMap: new Map([[character.character_id, character]]), elements: new Map([["無", {}]]),
    skills: new Map([...character.skillIds, "skill_001"].map(id => [id, {}])) };
  const settings = { mode: "enemy", team: { player: ["character_019", "character_019"], enemy: ["character_019"] },
    lead: { player: "character_019", enemy: "character_019" }, storyMembers: {
      player: [{ characterId: "character_019", individualId: "individual-a", skills: ["skill_024", "skill_052"] },
        { characterId: "character_019", individualId: "individual-b", skills: ["skill_053", "skill_088"] }],
      enemy: [{ characterId: "character_019", individualId: "npc-individual" }]
    } };
  const match = ui.createMatch(data, settings);
  const [first, second] = match.battle.teams.player;
  assert.equal(first.base.story_individual_id, "individual-a");
  assert.equal(second.base.story_individual_id, "individual-b");
  assert.notEqual(first, second);
  assert.deepEqual(Array.from(first.base.skillIds), ["skill_024", "skill_052"]);
  assert.deepEqual(Array.from(second.base.skillIds), ["skill_053", "skill_088"]);
  first.hp = 1; first.energy = 6;
  assert.equal(second.hp, 243);
  assert.equal(second.energy, 0);
  assert.throws(() => ui.createMatch(data, { ...settings, storyMembers: undefined }), /各チームは1〜/);
});
