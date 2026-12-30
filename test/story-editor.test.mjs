import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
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

test("Somewhere Today prologue uses existing assets, hides logo text boxes, and hands off to the main opening", async () => {
  const data = editor.parse(await readFile(new URL("../data/story/story.json", import.meta.url), "utf8"));
  const dialogue = data.dialogues.find(entry => entry.id === "somewhere_today_prologue");
  const question = data.dialogues.find(entry => entry.id === "somewhere_today_prologue_cut06");
  const interview = data.dialogues.find(entry => entry.id === "somewhere_today_prologue_cut07");
  const feature = data.dialogues.find(entry => entry.id === "somewhere_today_prologue_feature");
  assert.equal(data.start, "somewhere_today_prologue");
  assert.equal(dialogue.lines[0].textbox.visible, false);
  assert.equal(question.lines[0].background, "./asset/story/somewhere_today/broadcast_interview_cut06.jpg");
  assert.equal(interview.lines[0].speaker, "動植物研究所幹部");
  assert.equal(feature.lines.at(-1).textbox.visible, false);
  assert.equal([...dialogue.lines, ...question.lines, ...interview.lines, ...feature.lines].some(line => line.speaker === "ラサール"), false);
  const backgrounds = [...new Set([...dialogue.lines, ...question.lines, ...interview.lines, ...feature.lines].map(line => line.background).filter(Boolean))];
  for (const background of backgrounds) {
    assert.match(background, /^\.\/asset\/story\/somewhere_today\/broadcast_.*\.(?:webp|jpg)$/);
    await readFile(new URL(`../${background.slice(2)}`, import.meta.url));
  }
  assert.equal(editor.validate(data).errors.length, 0);

  const [environmentSource, source] = await Promise.all([
    readFile(new URL("../go-story-env.js", import.meta.url), "utf8"),
    readFile(new URL("../go-story-events.js", import.meta.url), "utf8")
  ]), context = {};
  vm.runInNewContext(`${environmentSource}\n${source}\nglobalThis.storyEventsApi = geneOrderStoryEvents;`, context);
  const api = context.storyEventsApi;
  const scenes = new Map(data.scenes.map(scene => [scene.id, scene]));
  const compiled = api.compile(data, scenes, () => {});
  const entered = [], shown = [];
  const engine = api.create(compiled, {
    enter: async target => entered.push(target.id),
    dialogue: async lines => shown.push(lines),
    environment: async () => {}, wait: async () => {}, refresh() {}, checkpoint: async () => true
  }, new AbortController().signal);
  await engine.run({ to: data.start });
  assert.equal(entered[0], "somewhere_today_prologue");
  assert.ok(entered.includes("special_office"));
  assert.deepEqual(shown[0], dialogue.lines);
  assert.deepEqual(shown[1], question.lines);
  assert.deepEqual(shown[2], interview.lines);
  assert.deepEqual(shown[3], feature.lines);
  assert.equal(shown[4][0].text, data.dialogues.find(entry => entry.id === "mission").lines[0].text);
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

test("creating a character dialogue adds one page, its event, and the image link", () => {
  const data = { start: "office", scenes: [{ id: "office", background: "./asset/story/background/office.webp", objects: [{ id: "person_1", type: "object", image: "./asset/story/person/alex.webp", x: .5, y: .8, width: .2 }] }], events: [], dialogues: [] };
  const created = editor.createCharacterDialogue(data, "office", "person_1", "アレックス");
  assert.equal(data.dialogues.length, 1);
  assert.equal(data.dialogues[0].name, "アレックス");
  assert.deepEqual(data.dialogues[0].lines, [{ speaker: "アレックス", text: "", portrait: "./asset/story/person/alex.webp" }]);
  assert.deepEqual(data.events[0].actions, [{ type: "dialogue", id: created.dialogueId }]);
  assert.equal(data.scenes[0].objects[0].event, created.eventId);
  assert.deepEqual(editor.validate(data).errors, []);
});

test("creating a character dialogue refuses to replace an existing connected event", () => {
  const data = { scenes: [{ id: "office", objects: [{ id: "person_1", characterId: "character_001", event: "existing" }] }], events: [{ id: "existing", scene: "office", actions: [{ type: "wait", ms: 0 }] }] };
  const before = structuredClone(data);
  assert.throws(() => editor.createCharacterDialogue(data, "office", "person_1", "話者"), /既にイベント/);
  assert.deepEqual(data, before);
});

test("character dialogue uses the selected GENE image mode", () => {
  const data = { scenes: [{ id: "office", objects: [{ id: "gene_1", characterId: "character_001", imageMode: "gif" }] }] };
  editor.createCharacterDialogue(data, "office", "gene_1", "話者");
  assert.equal(data.dialogues[0].lines[0].portrait, "./asset/characterGIF/character_001.gif");
});

test("investigation dialogue creates a silent text page and connects a hotspot event", () => {
  const data = { start: "office", scenes: [{ id: "office", name: "Office", background: "./asset/story/background/office.webp", hotspots: [{ id: "inspect", label: "調べる", display: "button", text: "調べる", x: .3, y: .4, width: .2, height: .1 }], objects: [] }], events: [] };
  const created = editor.createInvestigationDialogue(data, "office", "hotspot", "inspect", "書類には古い日付が記されている。");
  assert.deepEqual(data.dialogues[0].lines, [{ speaker: "", text: "書類には古い日付が記されている。" }]);
  assert.deepEqual(data.events[0].actions, [{ type: "dialogue", id: created.dialogueId }]);
  assert.equal(data.scenes[0].hotspots[0].event, created.eventId);
  assert.equal(data.events[0].scene, "office");
  assert.equal(data.events[0].actions.some(action => action.type === "changeScene"), false);
  assert.deepEqual(editor.validate(data).errors, []);
});

test("investigation dialogue connects a generic image and refuses an existing event", () => {
  const data = { scenes: [{ id: "office", objects: [{ id: "cabinet", image: "./asset/story/object/cabinet.webp", clickable: false, x: .5, y: .7, width: .2 }] }], events: [] };
  const created = editor.createInvestigationDialogue(data, "office", "object", "cabinet", "引き出しには鍵がかかっている。");
  assert.equal(data.scenes[0].objects[0].event, created.eventId);
  assert.equal(data.scenes[0].objects[0].clickable, true);
  const before = structuredClone(data);
  assert.throws(() => editor.createInvestigationDialogue(data, "office", "object", "cabinet", "上書きしない"), /既にイベント/);
  assert.deepEqual(data, before);
});

test("an empty investigation description is rejected without changing story data", () => {
  const data = { scenes: [{ id: "office", hotspots: [{ id: "inspect" }] }], events: [] };
  const before = structuredClone(data);
  assert.throws(() => editor.createInvestigationDialogue(data, "office", "hotspot", "inspect", "  "), /説明文を入力/);
  assert.deepEqual(data, before);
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

test("dialogue pages inherit settings without sharing nested objects and support independent duplicate, delete, and reorder", () => {
  const dialogue = { id: "intro", lines: [{ speaker: "A", text: "first", background: "./asset/story/background/a.webp", objects: [{ id: "person", image: "./asset/story/person/a.webp", x: .4, y: .8, width: .3 }], textbox: { x: .03, y: .72, visible: true }, bgm: "keep", futurePageField: { keep: true } }] };
  const inherited = editor.createDialoguePage(dialogue, 0);
  assert.equal(inherited.text, "");
  assert.equal(inherited.speaker, "A");
  assert.equal(inherited.background, "./asset/story/background/a.webp");
  assert.deepEqual(inherited.textbox, { x: .03, y: .72, visible: true });
  assert.deepEqual(inherited.futurePageField, { keep: true });
  inherited.objects[0].x = .7;
  assert.equal(dialogue.lines[0].objects[0].x, .4);
  const copy = editor.duplicateDialoguePage(dialogue, 1);
  assert.equal(copy.text, "");
  copy.text = "copy keeps this";
  assert.equal(dialogue.lines[1].text, "");
  editor.reorderDialoguePages(dialogue, 2, 0);
  assert.equal(dialogue.lines[0].text, "copy keeps this");
  editor.deleteDialoguePage(dialogue, 0);
  assert.equal(dialogue.lines.length, 2);
  assert.throws(() => editor.deleteDialoguePage({ lines: [{ text: "only" }] }, 0), /少なくとも1ページ/);
});

test("dialogue folder metadata round-trips without changing dialogue or event references", () => {
  const data = { start: "office", scenes: [{ id: "office", background: "./asset/bg.webp", hotspots: [], objects: [] }],
    dialogues: [{ id: "intro", name: "導入", lines: [{ speaker: "", text: "ナレーション" }], future: true }],
    events: [{ id: "begin", actions: [{ type: "dialogue", id: "intro" }] }] };
  const folder = editor.createDialogueFolder(data, "プロローグ");
  editor.moveDialogueToFolder(data, "intro", folder);
  const roundTrip = editor.parse(editor.serialize(data));
  assert.equal(roundTrip._goe.dialogueFolderById.intro, folder);
  assert.equal(roundTrip.dialogues[0].future, true);
  assert.deepEqual(roundTrip.events[0].actions, [{ type: "dialogue", id: "intro" }]);
  editor.deleteDialogueFolder(roundTrip, folder);
  assert.equal(roundTrip.dialogues.length, 1);
  assert.equal(roundTrip.events[0].actions[0].id, "intro");
  assert.equal(roundTrip._goe.dialogueFolderById.intro, undefined);
});

test("dialogue page settings validate and preserve per-page background, multiple images, and hidden textbox state", () => {
  const good = { start: "office", scenes: [{ id: "office", background: "./asset/bg.webp", hotspots: [], objects: [] }], dialogues: [{ id: "intro", lines: [
    { speaker: "", text: "narration", speakerVisible: false, background: "./asset/story/background/night.webp", objects: [{ id: "a", image: "./asset/story/person/a.webp", x: .2, y: .7, width: .3 }, { id: "b", image: "./asset/story/gene/b.webp", x: .8, y: .9, width: .2 }], textbox: { visible: false, x: .03, y: .72, width: .94, height: .25 } }
  ] }], events: [] };
  assert.deepEqual(editor.validate(good).errors, []);
  const bad = structuredClone(good); bad.dialogues[0].lines[0].objects[1].x = 1.2;
  assert.ok(editor.validate(bad).errors.some(message => message.includes("配置画像が不正")));
});

test("GOE includes a large modal asset picker and page editing controls", async () => {
  const source = await readFile(new URL("../goe-story-editor.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../goe-story-editor.css", import.meta.url), "utf8");
  assert.match(source, /assetPickerDialog\.showModal\(\)/);
  assert.match(source, /data-story-modal-assets/);
  assert.match(source, /createDialoguePage/);
  assert.match(source, /通し再生/);
  assert.match(source, /フラグ管理を開く/);
  assert.match(source, /visibleIf/);
  assert.match(source, /initialFlags/);
  assert.match(css, /\.goe-story-asset-picker\{width:min\(1180px,94vw\)/);
});

test("story runtime accepts legacy dialogue lines and new narration and per-page visual settings", async () => {
  const source = await readFile(new URL("../go-story-events.js", import.meta.url), "utf8");
  const context = {};
  vm.runInNewContext(`${source}\nglobalThis.storyEventsApi = geneOrderStoryEvents;`, context);
  const compile = context.storyEventsApi.compile;
  const scenes = new Map([["office", { id: "office", hotspots: [], objects: [] }]]);
  assert.doesNotThrow(() => compile({ events: [], flags: [], battles: [], dialogues: [
    { id: "legacy", lines: [{ speaker: "デイビッド", text: "旧形式" }] },
    { id: "pages", lines: [{ speaker: "", text: "ナレーション", speakerVisible: false, background: "./asset/story/background/night.webp", objects: [{ id: "person", image: "./asset/story/person/david.webp", x: .5, y: .9, width: .3 }], textbox: { visible: false } }] }
  ] }, scenes, () => {}));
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

test("event library metadata folders and event clones round-trip without changing runtime references", () => {
  const data = { start: "office", scenes: [{ id: "office", name: "特命調査室", hotspots: [{ id: "door", event: "mission" }], objects: [] }], events: [{ id: "mission", name: "調査説明", scene: "office", once: true, actions: [{ type: "dialogue", id: "intro", extra: "keep" }], future: 7 }], dialogues: [{ id: "intro", lines: [{ speaker: "", text: "開始" }] }] };
  const folder = editor.createEventFolder(data, "プロローグ");
  editor.moveEventToFolder(data, "mission", folder);
  const copy = editor.cloneEditorEvent(data, "mission");
  assert.notEqual(copy.id, "mission");
  assert.deepEqual(copy.actions, data.events[0].actions);
  assert.equal(copy.future, 7);
  assert.equal(data._goe.eventFolderById[copy.id], folder);
  assert.deepEqual(editor.eventReferences(data, "mission"), ["特命調査室 / door"]);
  assert.equal(editor.eventReferences(data, copy.id).length, 0);
  const roundTrip = editor.parse(editor.serialize(data));
  assert.equal(roundTrip._goe.eventFolderById.mission, folder);
  assert.equal(roundTrip.events[0].actions[0].extra, "keep");
});

test("new events receive a unique internal ID and the engine-required ordered action list", () => {
  const data = { scenes: [{ id: "office" }], events: [{ id: "event", scene: "office", actions: [{ type: "wait", ms: 1 }] }] };
  const created = editor.createEditorEvent(data, "office", "案内イベント");
  assert.equal(created.id, "event_2");
  assert.equal(created.name, "案内イベント");
  assert.deepEqual(created.actions, [{ type: "wait", ms: 0 }]);
  assert.throws(() => editor.createEditorEvent(data, "missing"), /所属シーン/);
});

test("event deletion refuses referenced events, and folder deletion promotes content", () => {
  const data = { start: "office", scenes: [{ id: "office", hotspots: [{ id: "button", event: "used" }], objects: [] }], events: [{ id: "used", scene: "office", actions: [{ type: "wait", ms: 0 }] }, { id: "free", scene: "office", actions: [{ type: "wait", ms: 0 }] }] };
  assert.throws(() => editor.deleteEditorEvent(data, "used"), /参照中/);
  const parent = editor.createEventFolder(data, "親"), child = editor.createEventFolder(data, "子", parent);
  editor.moveEventToFolder(data, "free", child);
  editor.deleteEventFolder(data, child);
  assert.equal(data._goe.eventFolderById.free, parent);
  editor.deleteEventFolder(data, parent);
  assert.equal(data._goe.eventFolderById.free, undefined);
  assert.equal(editor.deleteEditorEvent(data, "free").id, "free");
});

test("event actions preserve order and expose only commands supported by the current runtime", async () => {
  const runtime = await readFile(new URL("../go-story-events.js", import.meta.url), "utf8");
  for (const type of ["dialogue", "changeScene", "setFlag", "battle", "grantGene", "grantResearch", "grantOrderPoints", "grantEquipment", "unlockSkill", "unlockGeneAssist", "unlockEquipmentChange", "environment", "wait", "setMapTarget", "clearMapTarget", "setDay", "advanceDay", "moveObject", "changeImage", "updateObject", "showObject", "hideObject", "resetObject"]) {
    assert.ok(runtime.includes(`${type}:`), `runtime supports ${type}`);
    assert.ok(editor.eventActionTypes.includes(type), `editor exposes ${type}`);
  }
  const event = { id: "sequence", actions: [{ type: "wait", ms: 1 }, { type: "setFlag", flag: "ready", value: true }] };
  editor.reorderEventActions(event, 1, 0);
  assert.deepEqual(event.actions.map(action => action.type), ["setFlag", "wait"]);
  assert.throws(() => editor.reorderEventActions(event, 2, 0), /不正/);
});

test("event references include scene entry, dialogue end, event end, object links, and battle result links", () => {
  const data = {
    start: "office", scenes: [{ id: "office", name: "Office", onEnter: "entry", hotspots: [{ id: "button", event: "entry" }], objects: [{ id: "gene", event: "entry" }] }],
    dialogues: [{ id: "intro", name: "Intro", onEnd: "entry", lines: [{ speaker: "", text: "" }] }],
    events: [{ id: "caller", name: "Caller", scene: "office", onEnd: "entry", actions: [{ type: "battle", id: "trial" }] }, { id: "entry", scene: "office", actions: [{ type: "wait", ms: 0 }] }],
    battles: [{ id: "trial", scene: "office", resultEvents: { win: "entry", loss: "entry" } }]
  };
  assert.deepEqual(editor.eventReferences(data, "entry"), ["Office / 場所進入", "Office / button", "Office / gene", "会話 Intro / 終了時", "イベント Caller / 終了時", "イベント Caller / 戦闘1 win", "イベント Caller / 戦闘1 loss"]);
});

test("event folder validation detects missing event and parent references", () => {
  const data = { start: "office", scenes: [{ id: "office", background: "./asset/bg.png", hotspots: [], objects: [] }], events: [{ id: "intro", scene: "office", actions: [{ type: "wait", ms: 0 }] }], _goe: { schemaVersion: 1, sceneFolders: [], sceneFolderById: {}, eventFolders: [{ id: "child", name: "Child", parentId: "missing", order: 0 }], eventFolderById: { absent: "child", intro: "missing" } } };
  const result = editor.validate(data);
  assert.ok(result.errors.some(message => message.includes("親フォルダー")));
  assert.ok(result.errors.some(message => message.includes("存在しないイベント")));
  assert.ok(result.errors.some(message => message.includes("格納先フォルダー")));
});

test("story flags receive stable internal IDs, labels, descriptions, folders, and optional initial ON state", () => {
  const data = { start: "office", flags: ["ready"], initialFlags: [], scenes: [{ id: "office", hotspots: [], objects: [] }], events: [] };
  const folder = editor.createFlagFolder(data, "プロローグ");
  const flagId = editor.createStoryFlag(data, "初回調査完了", { description: "調査説明後にON", initialValue: true, folderId: folder });
  assert.equal(flagId, "flag_1");
  assert.deepEqual(data.initialFlags, [flagId]);
  editor.renameStoryFlag(data, flagId, "調査説明済み", "主人公が説明を聞いた状態");
  editor.setStoryFlagInitial(data, flagId, false);
  assert.equal(editor.flagDisplayName(data, flagId), "調査説明済み");
  assert.deepEqual(data._goe.flagMetadata[flagId], { name: "調査説明済み", description: "主人公が説明を聞いた状態" });
  assert.equal(data._goe.flagFolderById[flagId], folder);
  assert.deepEqual(editor.parse(editor.serialize(data))._goe.flagMetadata, data._goe.flagMetadata);
});

test("flag usage scans action and nested conditions and prevents deletion until every reference is removed", () => {
  const data = { start: "office", flags: ["ready"], scenes: [{ id: "office", name: "特命調査室", hotspots: [{ id: "door", enabledIf: { not: { flag: "ready" } } }], objects: [{ id: "gene", visibleIf: { flag: "ready" } }] }], events: [{ id: "meeting", name: "説明", scene: "office", when: { all: [{ flag: "ready" }, { dayAtLeast: 1 }] }, actions: [{ type: "setFlag", flag: "ready", value: true }] }] };
  const refs = editor.flagReferences(data, "ready");
  assert.equal(refs.length, 4);
  assert.throws(() => editor.deleteStoryFlag(data, "ready"), /使用中/);
  delete data.events[0].when; delete data.events[0].actions[0].flag; delete data.scenes[0].hotspots[0].enabledIf; delete data.scenes[0].objects[0].visibleIf;
  assert.equal(editor.deleteStoryFlag(data, "ready"), "ready");
  assert.deepEqual(data.flags, []);
});

test("editor validates supported nested conditions and initial flag references", () => {
  const base = { start: "office", flags: ["ready"], initialFlags: ["ready"], scenes: [{ id: "office", background: "./asset/bg.png", hotspots: [{ id: "door", x: .1, y: .1, width: .2, height: .2, to: "office", enabledIf: { any: [{ flag: "ready" }, { not: { dayAtMost: 3 } }] } }], objects: [] }], events: [{ id: "intro", scene: "office", when: { all: [{ done: "intro" }, { scene: "office" }] }, actions: [{ type: "wait", ms: 0 }] }] };
  assert.deepEqual(editor.validate(base).errors, []);
  const bad = structuredClone(base); bad.initialFlags = ["missing"]; bad.scenes[0].hotspots[0].visibleIf = { unknown: true };
  assert.ok(editor.validate(bad).errors.some(message => message.includes("初期ONフラグ")));
  assert.ok(editor.validate(bad).warnings.some(message => message.includes("visibleIf") && message.includes("内容は保持")));
  const unknownCondition = structuredClone(base); unknownCondition.scenes[0].hotspots[0].visibleIf = { futureRule: { nested: [1, "keep"] } };
  assert.deepEqual(editor.validate(unknownCondition).errors, []);
  assert.deepEqual(editor.parse(editor.serialize(unknownCondition)).scenes[0].hotspots[0].visibleIf, { futureRule: { nested: [1, "keep"] } });
});

test("flag preview condition evaluator handles AND, OR, NOT, completion, scene, and day without mutation", () => {
  const flags = new Set(["ready"]), completed = new Set(["briefing"]), state = { flags, completed, sceneId: "office", day: 4 };
  assert.equal(editor.evaluateStoryCondition({ all: [{ flag: "ready" }, { not: { dayAtMost: 3 } }] }, state), true);
  assert.equal(editor.evaluateStoryCondition({ any: [{ flag: "missing" }, { done: "briefing" }] }, state), true);
  assert.equal(editor.evaluateStoryCondition({ not: { scene: "forest" } }, state), true);
  assert.equal(editor.evaluateStoryCondition({ day: 4 }, state), true);
  assert.equal(editor.evaluateStoryCondition({ flag: "missing" }, state), false);
  assert.deepEqual([...flags], ["ready"]);
});

test("story runtime starts only declared initial flags ON and validates their references", async () => {
  const source = await readFile(new URL("../go-story-events.js", import.meta.url), "utf8"), context = {};
  vm.runInNewContext(`${source}\nglobalThis.storyEventsApi = geneOrderStoryEvents;`, context);
  const eventsApi = context.storyEventsApi, scenes = new Map([["office", { id: "office", hotspots: [], objects: [] }]]);
  const definition = { events: [], dialogues: [], battles: [], flags: ["ready", "finished"], initialFlags: ["ready"] };
  const compiled = eventsApi.compile(definition, scenes, () => {});
  const engine = eventsApi.create(compiled, { refresh() {} }, new AbortController().signal);
  assert.equal(engine.matches({ flag: "ready" }), true);
  assert.equal(engine.matches({ flag: "finished" }), false);
  engine.setFlag("finished", true);
  assert.equal(engine.matches({ flag: "finished" }), true);
  assert.throws(() => engine.setFlag("missing", true), /missing/);
  assert.throws(() => eventsApi.compile({ ...definition, initialFlags: ["missing"] }, scenes, () => {}), /initialFlags/);
});

test("GOE preview runtime can run an entry event, wait for dialogue, and update isolated flags", async () => {
  const source = await readFile(new URL("../go-story-events.js", import.meta.url), "utf8"), context = {};
  vm.runInNewContext(`${source}\nglobalThis.storyEventsApi = geneOrderStoryEvents;`, context);
  const api = context.storyEventsApi;
  const scene = { id: "office", name: "Office", onEnter: "briefing", hotspots: [], objects: [] };
  const definition = {
    events: [{ id: "briefing", scene: "office", once: true, actions: [{ type: "dialogue", id: "briefing_text" }, { type: "setFlag", flag: "ready", value: true }] }],
    dialogues: [{ id: "briefing_text", lines: [{ speaker: "Staff", text: "One page." }, { speaker: "Staff", text: "Second page." }] }],
    battles: [], flags: ["ready"], initialFlags: []
  };
  const compiled = api.compile(definition, new Map([[scene.id, scene]]), () => {});
  const shown = [], entered = [];
  const engine = api.create(compiled, { dialogue: async lines => shown.push(lines), enter: async target => entered.push(target.id), refresh() {} }, new AbortController().signal);
  await engine.run({ to: "office" });
  assert.deepEqual(entered, ["office"]);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].length, 2);
  assert.equal(engine.matches({ flag: "ready" }), true);
  assert.equal(engine.snapshot().completedEvents.includes("briefing"), true);
});

test("GOE work drafts are source-scoped, versioned, and reject damaged recovery data without changing source", () => {
  const data = { start: "office", scenes: [{ id: "office" }], future: { keep: true } };
  const firstKey = editor.storyDraftKey("開発検証用");
  assert.equal(firstKey.startsWith("gene-order-goe-story-draft-v1:"), true);
  assert.notEqual(firstKey, editor.storyDraftKey("別のJSON"));
  assert.notEqual(editor.storyDraftKey("file:同名.json", "base-a"), editor.storyDraftKey("file:同名.json", "base-b"));
  const draft = { version: 1, source: "開発検証用", baseFingerprint: editor.storyFingerprint(data), savedAt: 12345, data };
  assert.deepEqual(editor.parseStoryDraft(JSON.stringify(draft)), draft);
  assert.throws(() => editor.parseStoryDraft("{"));
  assert.throws(() => editor.parseStoryDraft(JSON.stringify({ ...draft, version: 99 })), /形式が不正/);
  assert.deepEqual(data.future, { keep: true });
});
