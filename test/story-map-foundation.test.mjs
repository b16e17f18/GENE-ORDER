import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = readFileSync(root + "go-story-events.js", "utf8");
function api() {
  const context = vm.createContext({ AbortController, Set, Map, Object, Array, Error });
  vm.runInContext(source, context);
  return vm.runInContext("geneOrderStoryEvents", context);
}
function fixture() {
  const scenes = new Map([
    ["reagent", { id: "reagent" }],
    ["hall", { id: "hall", onEnter: "hall_auto" }],
    ["office", { id: "office", onEnter: "office_auto" }]
  ]);
  const events = new Map([
    ["hall_auto", { id: "hall_auto", scene: "hall", auto: true, once: true, actions: [{ type: "setFlag", flag: "auto_ran", value: true }] }],
    ["office_auto", { id: "office_auto", scene: "office", auto: true, once: true, actions: [{ type: "setFlag", flag: "auto_ran", value: true }] }],
    ["corridor_chat", { id: "corridor_chat", scene: "hall", once: true, actions: [{ type: "setFlag", flag: "interruption_ran", value: true }] }],
    ["set_goal", { id: "set_goal", scene: "reagent", once: true, actions: [
      { type: "setMapTarget", buildingId: "D", roomId: "office" }, { type: "advanceDay", amount: 1 }
    ] }]
  ]);
  return { scenes, events, dialogues: new Map(), battles: new Map(), flags: new Set(["auto_ran", "interruption_ran"]) };
}
function ui(entered = []) {
  return { refresh() {}, enter: async scene => entered.push(scene.id), checkpoint() {}, error(error) { throw error; } };
}

test("day and map goal commands persist and condition matching follows the day", async () => {
  const story = fixture(), engine = api().create({ ...story, initialDay: 1 }, ui(), new AbortController().signal);
  await engine.run({ to: "reagent" });
  assert.equal(engine.matches({ dayAtLeast: 2 }), false);
  await engine.run({ event: "set_goal" });
  assert.equal(engine.day, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(engine.mapTarget)), { buildingId: "D", roomId: "office" });
  assert.equal(engine.matches({ dayAtLeast: 2 }), true);
  const saved = engine.snapshot();
  const restored = api().create(story, ui(), new AbortController().signal);
  restored.restore(saved);
  assert.equal(restored.day, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(restored.mapTarget)), { buildingId: "D", roomId: "office" });
  assert.ok(restored.snapshot().completedEvents.includes("set_goal"));
});

test("explicit interruption runs once and resumes the requested destination without onEnter autos", async () => {
  const story = fixture(), entered = [], engine = api().create(story, ui(entered), new AbortController().signal);
  await engine.run({ to: "reagent" });
  await engine.travelViaEvent("office", "corridor_chat");
  assert.deepEqual(entered, ["reagent", "hall", "office"]);
  assert.equal(engine.matches({ flag: "interruption_ran" }), true);
  assert.equal(engine.matches({ flag: "auto_ran" }), false);
  assert.equal(engine.snapshot().travelDestination, null);
  assert.ok(engine.snapshot().completedEvents.includes("corridor_chat"));
});

test("a save made on the interruption scene resumes its explicit event and destination", async () => {
  const story = fixture(), entered = [], controller = new AbortController();
  let parkedState;
  const first = api().create(story, { ...ui(entered), checkpoint: state => {
    if (state.sceneId === "hall" && state.travelDestination === "office") {
      parkedState = state;
      controller.abort(new Error("simulated save boundary"));
    }
  }, error() {} }, controller.signal);
  await first.run({ to: "reagent" });
  await first.travelViaEvent("office", "corridor_chat");
  assert.ok(parkedState);
  assert.deepEqual(JSON.parse(JSON.stringify(parkedState.pendingEvents)), ["corridor_chat"]);

  const resumedEntered = [], resumed = api().create(story, ui(resumedEntered), new AbortController().signal);
  resumed.restore(parkedState);
  await resumed.run({ resume: true });
  assert.deepEqual(resumedEntered, ["hall", "office"]);
  assert.equal(resumed.matches({ flag: "interruption_ran" }), true);
  assert.equal(resumed.matches({ flag: "auto_ran" }), false);
});
