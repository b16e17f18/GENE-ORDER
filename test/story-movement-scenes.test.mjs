import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const json = path => JSON.parse(readFileSync(root + path, "utf8"));
const dev = json("data/story/dev/s9d-integration.json");
const map = json("data/story/institute-map.json");

test("development movement scenes use existing backgrounds and connect all six visitable rooms", () => {
  const scenes = new Map(dev.scenes.map(scene => [scene.id, scene]));
  const connected = [];
  for (const [buildingId, building] of Object.entries(map.buildings)) for (const room of building.rooms) {
    if (!room.visitable) continue;
    connected.push(room.sceneId);
    assert.ok(scenes.has(room.sceneId), `${buildingId}/${room.id} -> ${room.sceneId}`);
    assert.ok(existsSync(root + scenes.get(room.sceneId).background), scenes.get(room.sceneId).background);
  }
  assert.deepEqual(connected.sort(), ["break_room", "materials_section", "records_room", "reagent_room", "special_office", "special_research_lab"].sort());
  for (const buildingId of ["E", "F", "G"]) assert.ok(map.buildings[buildingId].rooms.every(room => room.visitable === false));
});

test("desk and smoking scenes remain separate from institute room navigation", () => {
  const scenes = new Map(dev.scenes.map(scene => [scene.id, scene]));
  const office = scenes.get("special_office"), desk = scenes.get("player_desk"), smoking = scenes.get("smoking_area");
  assert.ok(office.hotspots.some(spot => spot.to === "player_desk"));
  assert.ok(desk.hotspots.some(spot => spot.to === "special_office"));
  assert.equal(desk.background, "./asset/story/background/modern_save_point_01.webp");
  assert.equal(smoking.background, "./asset/story/background/modern_smoking_area_01.webp");
  assert.ok(!Object.values(map.buildings).some(building => building.rooms.some(room => room.sceneId === "smoking_area")));
  assert.equal(dev.start, "s9d_office");
});

test("main story JSON stays unchanged and other main-only scenes remain valid map entries", () => {
  const main = json("data/story/story.json");
  assert.equal(main.scenes.some(scene => scene.id === "special_office"), true);
  assert.equal(main.scenes.some(scene => scene.id === "records_room"), false);
  assert.equal(map.buildings.D.rooms.find(room => room.id === "special_office").sceneId, "special_office");
});
