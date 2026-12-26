import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const editor = require("../goe-story-editor.js");

test("story editor preserves unknown fields and JSON round-trips", async () => {
  const raw = await readFile(new URL("../data/story/story.json", import.meta.url), "utf8");
  const data = editor.parse(raw);
  const roundTrip = editor.parse(editor.serialize(data));
  assert.deepEqual(roundTrip, data);
  assert.equal(roundTrip.scenes[0].facilities.geneOrder, true);
  assert.equal(roundTrip.events[0].actions[0].type, "dialogue");
});

test("development scenario remains a distinct dataset", async () => {
  const main = editor.parse(await readFile(new URL("../data/story/story.json", import.meta.url), "utf8"));
  const dev = editor.parse(await readFile(new URL("../data/story/dev/s9d-integration.json", import.meta.url), "utf8"));
  assert.notEqual(main.start, dev.start);
  assert.notDeepEqual(main.scenes.map(scene => scene.id), dev.scenes.map(scene => scene.id));
  assert.equal(editor.parse(editor.serialize(dev)).scenes[0].id, dev.scenes[0].id);
});

test("story editor recognizes, classifies, and filters WebP assets", () => {
  assert.equal(editor.isSupportedAssetFile("modern_office.webp"), true);
  assert.equal(editor.isSupportedAssetFile("modern_office.WEBP"), true);
  assert.equal(editor.isSupportedAssetFile("modern_office.jpg"), false);
  assert.equal(editor.storyAssetType("modern_office.webp"), "webp");
  const background = { name: "modern_office.webp", path: "./asset/story/background/modern_office.webp", type: "webp" };
  assert.equal(editor.matchesAssetKind(background, "all"), true);
  assert.equal(editor.matchesAssetKind(background, "webp"), true);
  assert.equal(editor.matchesAssetKind(background, "background"), true);
  assert.equal(editor.matchesAssetKind(background, "person"), false);
  const data = { start: "office", scenes: [{ id: "office", background: background.path, hotspots: [], objects: [] }] };
  assert.deepEqual(editor.validate(data, new Set([background.path])).warnings, []);
  assert.ok(editor.validate(data, new Set()).warnings.some(message => message.includes(background.path)));
});

test("malformed or wrong-shaped data is rejected without mutation", () => {
  const original = { start: "a", scenes: [{ id: "a", name: "A", background: "./asset/a.png", hotspots: [] }], futureField: { keep: true } };
  const before = JSON.stringify(original);
  assert.throws(() => editor.parse("{"));
  assert.throws(() => editor.parse(JSON.stringify({ scenes: "bad" })), /scenes/);
  assert.equal(JSON.stringify(original), before);
  assert.deepEqual(editor.parse(editor.serialize(original)), original);
});

test("scene summary counts destinations and related event references", () => {
  const data = { events: [{ id: "enter", scene: "a" }, { id: "other", scene: "b" }] };
  const scene = {
    id: "a", name: "A", background: "./asset/a.png", back: "b", onEnter: "enter",
    hotspots: [{ to: "b" }, { event: "inspect" }], objects: [{ event: "inspect" }]
  };
  assert.deepEqual(editor.summarizeScene(data, scene), {
    id: "a", name: "A", background: "./asset/a.png", objectCount: 1, destinationCount: 2, eventCount: 2
  });
});

test("new and cloned scene IDs are unique and copies do not mutate the source", () => {
  const data = { start: "office", scenes: [{ id: "office", name: "Office", objects: [{ id: "gene_1", x: .2 }], hotspots: [{ id: "door", to: "forest" }] }, { id: "forest" }], events: [] };
  const copy = editor.clone(data.scenes[0]);
  copy.id = editor.uniqueId("office_copy", new Set(data.scenes.map(scene => scene.id)));
  copy.objects[0].x = .8;
  assert.equal(copy.id, "office_copy");
  assert.equal(data.scenes[0].objects[0].x, .2);
  assert.equal(editor.uniqueId("office", new Set(data.scenes.map(scene => scene.id))), "office_2");
});

test("scene and object deletion reference checks identify incoming references", () => {
  const data = { start: "office", scenes: [{ id: "office", name: "Office", hotspots: [{ id: "door", label: "Door", to: "forest" }], objects: [] }, { id: "forest", name: "Forest", back: "office", hotspots: [], objects: [{ id: "gene", event: "inspect" }] }], events: [{ id: "inspect", actions: [{ type: "hideObject", target: "gene" }, { type: "changeScene", to: "forest" }] }] };
  assert.deepEqual(editor.sceneReferences(data, "office"), ["開始シーン", "Forest の戻り先"]);
  assert.deepEqual(editor.sceneReferences(data, "forest"), ["Office / Door の移動先", "イベント inspect 命令 2"]);
  assert.deepEqual(editor.objectReferences(data, "forest", "gene"), ["イベント inspect 命令 1", "クリックイベント inspect"]);
});

test("relative coordinates are measured against the displayed image rectangle", () => {
  assert.deepEqual(editor.relativePoint(300, 250, { left: 100, top: 50, width: 400, height: 400 }), { x: .5, y: .5 });
  assert.deepEqual(editor.relativePoint(220, 140, { left: 20, top: 40, width: 400, height: 200 }), { x: .5, y: .5 });
});

test("visual data validation catches duplicate IDs, invalid geometry, and missing destinations", () => {
  const data = { start: "office", scenes: [{ id: "office", background: "./asset/a.png", hotspots: [
    { id: "door", label: "Door", x: 1.2, y: 0, width: 0, height: .2, to: "missing" },
    { id: "door", label: "Duplicate", x: 0, y: 0, width: .2, height: .2, to: "missing" }
  ], objects: [{ id: "gene", type: "gene", characterId: "character_001", image: "C:/outside.png", x: .5, y: .5, width: .2, opacity: 2, layer: -1 }] }] };
  const result = editor.validate(data, new Set());
  assert.ok(result.errors.some(message => message.includes("重複")));
  assert.ok(result.errors.some(message => message.includes("移動先")));
  assert.ok(result.errors.some(message => message.includes("透明度")));
  assert.ok(result.errors.some(message => message.includes("レイヤー")));
  assert.ok(result.warnings.some(message => message.includes("画像の存在")));
});

test("scene and object edits serialize without dropping unknown event or future fields", () => {
  const original = { start: "a", future: { keep: [1, 2] }, scenes: [{ id: "a", name: "A", background: "./asset/a.svg", custom: true, hotspots: [], objects: [{ id: "gene_a", type: "gene", characterId: "character_001", x: .4, y: .7, width: .15, anchor: "bottom-center", layer: 2, visible: true, flipX: false, opacity: .9, clickable: true, image: "./asset/story/gene/rest.png", imageMode: "static", event: "inspect", futureObjectField: 7 }] }], events: [{ id: "inspect", scene: "a", actions: [{ type: "dialogue", id: "line" }], futureEventField: "keep" }], dialogues: [{ id: "line", lines: [{ speaker: "A", text: "Hello" }] }] };
  const roundTrip = editor.parse(editor.serialize(original));
  assert.deepEqual(roundTrip, original);
  assert.equal(roundTrip.scenes[0].objects[0].image, "./asset/story/gene/rest.png");
  assert.equal(roundTrip.events[0].futureEventField, "keep");
});

test("gene image modes switch between custom PNG/GIF and inherited battle PNG/GIF without changing placement", () => {
  const original = { id: "gene_one", type: "gene", characterId: "character_001", x: .2, y: .7, width: .18, anchor: "center", layer: 4, opacity: .8, flipX: true, visible: false, clickable: true, event: "inspect", extra: "kept" };
  const gene = editor.clone(original);
  for (const [mode, imageMode] of [["custom-png", "static"], ["custom-gif", "gif"]]) {
    editor.setGeneImageMode(gene, mode, `./asset/story/gene/${mode}.png`);
    assert.equal(gene.imageMode, imageMode);
    assert.match(gene.image, /^\.\/asset\//);
    assert.equal(editor.parse(editor.serialize({ start: "office", scenes: [{ id: "office", background: "./asset/bg.png", objects: [gene], hotspots: [] }], events: [{ id: "inspect", actions: [] }] })).scenes[0].objects[0].image, gene.image);
  }
  for (const [mode, imageMode] of [["battle-png", "static"], ["battle-gif", "gif"]]) {
    editor.setGeneImageMode(gene, mode);
    assert.equal(Object.hasOwn(gene, "image"), false);
    assert.equal(gene.imageMode, imageMode);
    for (const key of ["id", "characterId", "x", "y", "width", "anchor", "layer", "opacity", "flipX", "visible", "clickable", "event", "extra"]) assert.deepEqual(gene[key], original[key]);
  }
});

test("hotspot scene IDs stay strings and scene list changes preserve event data", () => {
  const data = { start: "special_office", scenes: [{ id: "special_office", name: "特命調査室", background: "./asset/office.png", hotspots: [{ id: "door", label: "出口", x: .1, y: .2, width: .3, height: .4, to: "forest_deep" }], objects: [] }, { id: "forest_deep", name: "森林奥地", background: "./asset/forest.png", hotspots: [], objects: [] }], events: [{ id: "inspect", scene: "special_office", condition: { flag: "ready" }, actions: [{ type: "setFlag", flag: "ready", value: true }] }] };
  const destinationIds = () => new Set(data.scenes.map(scene => scene.id));
  assert.equal(typeof data.scenes[0].hotspots[0].to, "string");
  assert.ok(destinationIds().has(data.scenes[0].hotspots[0].to));
  data.scenes.push({ id: "forest_entrance", name: "森林地帯", background: "./asset/forest_entrance.png", hotspots: [], objects: [] });
  data.scenes[0].hotspots[0].to = "forest_entrance";
  assert.equal(editor.validate(data).errors.length, 0);
  assert.deepEqual(data.events[0].actions[0], { type: "setFlag", flag: "ready", value: true });
  assert.equal(editor.validate({ ...data, scenes: data.scenes.filter(scene => scene.id !== "forest_entrance") }).errors.some(message => message.includes("移動先がありません")), true);
});

test("hotspots support visible buttons and floor-map actions while preserving legacy transparent areas", () => {
  const data = { start: "special_office", scenes: [
    { id: "special_office", name: "特命調査室", background: "./asset/office.png", hotspots: [
      { id: "old_door", label: "出口", x: .1, y: .2, width: .3, height: .4, to: "forest" },
      { id: "floor_map", label: "所属棟MAP", display: "button", text: "フロアマップへ", x: .7, y: .05, width: .2, height: .1, map: "floor", visibleIf: { flag: "ready" }, enabledIf: { dayAtLeast: 1 } },
      { id: "inspect", label: "調査", display: "button", text: "調査する", x: .1, y: .7, width: .25, height: .1, event: "inspect" }
    ], objects: [] },
    { id: "forest", name: "森林", background: "./asset/forest.png", hotspots: [], objects: [] }
  ], events: [{ id: "inspect", scene: "special_office", actions: [{ type: "setFlag", flag: "ready", value: true }] }] };
  assert.deepEqual(editor.validate(data).errors, []);
  const roundTrip = editor.parse(editor.serialize(data));
  assert.equal(roundTrip.scenes[0].hotspots[0].display, undefined);
  assert.equal(roundTrip.scenes[0].hotspots[1].map, "floor");
  assert.equal(roundTrip.scenes[0].hotspots[1].text, "フロアマップへ");
  assert.deepEqual(roundTrip.scenes[0].hotspots[1].visibleIf, { flag: "ready" });
  assert.deepEqual(roundTrip.scenes[0].hotspots[1].enabledIf, { dayAtLeast: 1 });
});

test("hotspot button text and action must be unambiguous", () => {
  const base = { start: "office", scenes: [{ id: "office", name: "事務室", background: "./asset/office.png", hotspots: [], objects: [] }], events: [] };
  const button = { id: "bad", label: "ボタン", display: "button", text: "", x: 0, y: 0, width: .2, height: .1, map: "floor" };
  const missingText = editor.validate({ ...base, scenes: [{ ...base.scenes[0], hotspots: [button] }] });
  assert.ok(missingText.errors.some(message => message.includes("ボタン表示テキスト")));
  const ambiguous = editor.validate({ ...base, scenes: [{ ...base.scenes[0], hotspots: [{ ...button, text: "開く", to: "office" }] }] });
  assert.ok(ambiguous.errors.some(message => message.includes("いずれか1つ")));
});

test("dialogue portrait edits preserve script data and round-trip through the story JSON", () => {
  const data = { start: "office", scenes: [{ id: "office", name: "Office", background: "./asset/bg.png", hotspots: [], objects: [] }],
    dialogues: [{ id: "intro", lines: [{ speaker: "デイビッド", text: "調査を始めよう。", customLine: true }], customDialogue: "keep" }],
    events: [{ id: "start", actions: [{ type: "dialogue", id: "intro" }] }] };
  editor.setDialoguePortrait(data.dialogues[0], 0, "./asset/story/person/david.webp");
  assert.equal(data.dialogues[0].lines[0].portrait, "./asset/story/person/david.webp");
  assert.equal(data.dialogues[0].lines[0].customLine, true);
  assert.equal(data.dialogues[0].customDialogue, "keep");
  assert.deepEqual(editor.dialogueReferences(data, "intro"), ["イベント start 命令 1"]);
  const roundTrip = editor.parse(editor.serialize(data));
  assert.equal(roundTrip.dialogues[0].lines[0].portrait, "./asset/story/person/david.webp");
  assert.equal(editor.attachDialogue(roundTrip, "start", "intro"), false);
  assert.equal(roundTrip.events[0].actions.length, 1);
  editor.setDialoguePortrait(roundTrip.dialogues[0], 0, "");
  assert.equal(Object.hasOwn(roundTrip.dialogues[0].lines[0], "portrait"), false);
  assert.throws(() => editor.setDialoguePortrait(roundTrip.dialogues[0], 0, "C:/outside.webp"), /asset/);
});

test("a new dialogue can be connected to an existing event once", () => {
  const data = { dialogues: [{ id: "briefing", lines: [{ speaker: "デイビッド", text: "行こう。" }] }], events: [{ id: "mission", actions: [{ type: "setFlag", flag: "started", value: true }] }] };
  assert.equal(editor.attachDialogue(data, "mission", "briefing"), true);
  assert.deepEqual(data.events[0].actions.at(-1), { type: "dialogue", id: "briefing" });
  assert.equal(editor.attachDialogue(data, "mission", "briefing"), false);
  assert.throws(() => editor.attachDialogue(data, "missing", "briefing"), /ありません/);
});

test("dialogue validation detects duplicate IDs, missing references, and bad portrait paths", () => {
  const data = { start: "office", scenes: [{ id: "office", background: "./asset/bg.png", hotspots: [], objects: [] }],
    dialogues: [{ id: "intro", lines: [{ speaker: "A", text: "Hello", portrait: "../outside.png" }] }, { id: "intro", lines: [{ speaker: "B", text: "Again" }] }],
    events: [{ id: "start", actions: [{ type: "dialogue", id: "missing" }] }] };
  const result = editor.validate(data);
  assert.ok(result.errors.some(message => message.includes("会話IDが不正または重複")));
  assert.ok(result.errors.some(message => message.includes("立ち絵パスが不正")));
  assert.ok(result.errors.some(message => message.includes("存在しない会話")));
});

test("scene reorder changes display order only and preserves stable scene IDs and references", () => {
  const scenes = [{ id: "office", name: "Office" }, { id: "forest", name: "Forest" }, { id: "deep", name: "Deep" }];
  const reordered = editor.reorderScenes(scenes, "deep", "office");
  assert.deepEqual(reordered.map(scene => scene.id), ["deep", "office", "forest"]);
  assert.deepEqual(scenes.map(scene => scene.id), ["office", "forest", "deep"]);
  const data = { start: "office", scenes: reordered, events: [{ id: "go", actions: [{ type: "changeScene", to: "forest" }] }] };
  assert.equal(data.start, "office");
  assert.equal(data.events[0].actions[0].to, "forest");
});

test("group movement preserves spacing, clamps as a group, and duplicate IDs are renewed while fields survive", () => {
  const moved = editor.translateGroup([{ id: "a", x: .2, y: .3 }, { id: "b", x: .8, y: .7 }], .4, -.5);
  assert.ok(Math.abs(moved[0].x - .4) < 1e-9);
  assert.equal(moved[0].y, 0);
  assert.equal(moved[1].x, 1);
  assert.ok(Math.abs(moved[1].y - .4) < 1e-9);
  const copies = editor.clonePlacedItems([
    { kind: "object", item: { id: "gene_1", type: "gene", characterId: "char_1", x: .2, y: .4, future: { keep: true }, event: "inspect" } },
    { kind: "hotspot", item: { id: "door", x: .5, y: .5, to: "forest" } }
  ], ["gene_char_1", "hotspot"]);
  assert.deepEqual(copies.map(({ copy }) => copy.id), ["gene_char_1_2", "hotspot_2"]);
  assert.deepEqual(copies[0].copy.future, { keep: true });
  assert.equal(copies[0].copy.event, "inspect");
  assert.equal(copies[1].copy.to, "forest");
});

test("layer actions support front, back, forward, and backward while preserving item data", () => {
  const items = [{ id: "a", layer: 1, future: "a" }, { id: "b", layer: 2 }, { id: "c", layer: 3 }, { id: "d", layer: 4 }];
  assert.deepEqual(editor.reorderLayers(items, ["b"], "front").map(item => item.id), ["a", "c", "d", "b"]);
  assert.deepEqual(editor.reorderLayers(items, ["c"], "back").map(item => item.id), ["c", "a", "b", "d"]);
  assert.deepEqual(editor.reorderLayers(items, ["b"], "forward").map(item => item.id), ["a", "c", "b", "d"]);
  assert.deepEqual(editor.reorderLayers(items, ["c"], "backward").map(item => item.id), ["a", "c", "b", "d"]);
  assert.equal(editor.reorderLayers(items, ["a"], "front").at(-1).future, "a");
});

test("scene folders migrate old data, preserve stable scene links, and round-trip through shared JSON", () => {
  const data = { start: "office", future: { retained: true }, scenes: [
    { id: "office", name: "Office", background: "./asset/office.png", hotspots: [{ id: "door", label: "Door", x: .1, y: .1, width: .2, height: .2, to: "forest" }], objects: [] }, { id: "forest", name: "Forest", background: "./asset/forest.png", hotspots: [], objects: [] }
  ], events: [{ id: "leave", scene: "office", actions: [{ type: "changeScene", to: "forest" }] }] };
  const metadata = editor.ensureEditorMetadata(data);
  const institute = editor.createSceneFolder(data, "Institute");
  const dWing = editor.createSceneFolder(data, "D Wing", institute);
  editor.moveSceneToFolder(data, "office", dWing);
  editor.moveSceneToFolder(data, "forest", institute);
  editor.renameSceneFolder(data, dWing, "D棟");
  assert.equal(editor.sceneFolderId(data, "office"), dWing);
  assert.equal(editor.sceneFolderId(data, "forest"), institute);
  assert.equal(data.start, "office");
  assert.equal(data.scenes[0].hotspots[0].to, "forest");
  assert.equal(data.events[0].actions[0].to, "forest");
  const restored = editor.parse(editor.serialize(data));
  assert.deepEqual(restored._goe, metadata);
  assert.equal(editor.editorFolder(restored, dWing).name, "D棟");
  assert.deepEqual(editor.validate(restored).errors, []);
});

test("scene folder reorder and move preserve folder IDs and reject parent cycles", () => {
  const data = { start: "a", scenes: [{ id: "a", name: "A", background: "./asset/a.png", hotspots: [], objects: [] }], events: [] };
  const root = editor.createSceneFolder(data, "Root");
  const first = editor.createSceneFolder(data, "First", root);
  const second = editor.createSceneFolder(data, "Second", root);
  const nested = editor.createSceneFolder(data, "Nested", first);
  assert.equal(editor.reorderSceneFolder(data, second, first), true);
  assert.deepEqual(data._goe.sceneFolders.filter(folder => folder.parentId === root).sort((a, b) => a.order - b.order).map(folder => folder.id), [second, first]);
  assert.throws(() => editor.moveSceneFolder(data, root, nested), /子フォルダー/);
  assert.equal(editor.moveSceneFolder(data, nested, second), true);
  assert.equal(editor.editorFolder(data, nested).parentId, second);
  assert.equal(editor.moveSceneFolderToRoot(data, nested), true);
  assert.equal(editor.editorFolder(data, nested).parentId, null);
  assert.deepEqual(editor.validate(data).errors, []);
});

test("scene drag ordering can move a scene between folders without changing start or links", () => {
  const data = { start: "office", scenes: [
    { id: "office", name: "Office", background: "./asset/office.png", hotspots: [{ id: "door", label: "Door", x: .1, y: .1, width: .2, height: .2, to: "forest" }], objects: [] },
    { id: "forest", name: "Forest", background: "./asset/forest.png", hotspots: [], objects: [] }
  ], events: [{ id: "leave", scene: "office", actions: [{ type: "changeScene", to: "forest" }] }] };
  const office = editor.createSceneFolder(data, "Office"), forest = editor.createSceneFolder(data, "Forest");
  editor.moveSceneToFolder(data, "office", office); editor.moveSceneToFolder(data, "forest", forest);
  editor.moveSceneBefore(data, "forest", "office");
  assert.deepEqual(data.scenes.map(scene => scene.id), ["forest", "office"]);
  assert.equal(editor.sceneFolderId(data, "forest"), office);
  assert.equal(data.start, "office");
  assert.equal(data.scenes[1].hotspots[0].to, "forest");
  assert.equal(data.events[0].actions[0].to, "forest");
  assert.deepEqual(editor.validate(data).errors, []);
});

test("deleting a folder keeps its scenes and subfolders by promoting them to the parent", () => {
  const data = { start: "a", scenes: [{ id: "a", name: "A", background: "./asset/a.png", hotspots: [], objects: [] }], events: [] };
  const parent = editor.createSceneFolder(data, "Parent");
  const child = editor.createSceneFolder(data, "Child", parent);
  const grandchild = editor.createSceneFolder(data, "Grandchild", child);
  editor.moveSceneToFolder(data, "a", child);
  const result = editor.deleteSceneFolder(data, child);
  assert.deepEqual(result, { folderId: child, movedScenes: 1, parentId: parent });
  assert.equal(data.scenes.length, 1);
  assert.equal(editor.sceneFolderId(data, "a"), parent);
  assert.equal(editor.editorFolder(data, grandchild).parentId, parent);
  assert.equal(editor.editorFolder(data, child), null);
  assert.deepEqual(editor.validate(data).errors, []);
});

test("deleting a root folder unfiles scenes and promotes child folders without deleting content", () => {
  const data = { start: "a", scenes: [{ id: "a", name: "A", background: "./asset/a.png", hotspots: [], objects: [] }], events: [] };
  const root = editor.createSceneFolder(data, "Root"), child = editor.createSceneFolder(data, "Child", root);
  editor.moveSceneToFolder(data, "a", root);
  editor.deleteSceneFolder(data, root);
  assert.equal(data.scenes.length, 1);
  assert.equal(editor.sceneFolderId(data, "a"), null);
  assert.equal(editor.editorFolder(data, child).parentId, null);
  assert.deepEqual(editor.validate(data).errors, []);
});

test("folder metadata validator detects missing scene and parent references", () => {
  const data = { start: "a", scenes: [{ id: "a", name: "A", background: "./asset/a.png", hotspots: [], objects: [] }],
    _goe: { schemaVersion: 1, sceneFolders: [{ id: "folder_a", name: "A", parentId: "missing", order: 0 }], sceneFolderById: { missing_scene: "folder_a", a: "missing_folder" } } };
  const errors = editor.validate(data).errors.join(" ");
  assert.match(errors, /親フォルダーがありません/);
  assert.match(errors, /存在しないシーン/);
  assert.match(errors, /格納先フォルダーがありません/);
});
