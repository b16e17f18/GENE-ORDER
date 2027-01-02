// Visual, lossless work-copy editor for the existing story JSON format.
const geneOrderStoryEditor = (() => {
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const clone = value => JSON.parse(JSON.stringify(value));
  function storyFingerprint(value) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 16777619); }
    return (hash >>> 0).toString(36);
  }
  const storyDraftKey = (source, baseFingerprint = "") => `gene-order-goe-story-draft-v1:${storyFingerprint(`${String(source || "untitled")}\u0000${baseFingerprint}`)}`;
  function parseStoryDraft(raw) {
    const draft = JSON.parse(raw);
    if (!object(draft) || draft.version !== 1 || typeof draft.source !== "string" || typeof draft.baseFingerprint !== "string" || !Number.isFinite(draft.savedAt) || !object(draft.data) || !Array.isArray(draft.data.scenes)) throw new Error("GOE作業復元データの形式が不正です。");
    return draft;
  }
  const idPattern = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
  const anchors = ["bottom-center", "center", "top-left"];
  const isId = value => typeof value === "string" && idPattern.test(value);
  const isSupportedAssetFile = name => /\.(png|gif|svg|webp)$/i.test(name);
  const storyAssetType = name => {
    const extension = name.toLowerCase().split(".").pop();
    return ["gif", "svg", "webp"].includes(extension) ? extension : "png";
  };
  function matchesAssetKind(asset, kind) {
    if (kind === "all" || ["png", "gif", "svg", "webp"].includes(kind)) return kind === "all" || asset.type === kind;
    const path = (asset.path ?? "").toLowerCase();
    if (kind === "character") return path.includes("/character/") && !path.includes("/charactergif/");
    if (kind === "characterGIF") return path.includes("/charactergif/");
    return path.includes(`/story/${kind}/`);
  }
  const relativePoint = (clientX, clientY, rect) => ({ x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height });
  function setGeneImageMode(item, mode, imagePath = "") {
    if (!object(item) || item.type !== "gene") throw new Error("GENE配置を指定してください。");
    if (mode === "battle-png" || mode === "battle-gif") {
      delete item.image;
      item.imageMode = mode === "battle-gif" ? "gif" : "static";
    } else if (mode === "custom-png" || mode === "custom-gif") {
      if (typeof imagePath !== "string" || !imagePath.trim()) throw new Error("探索画像のパスを指定してください。");
      item.image = imagePath.trim();
      item.imageMode = mode === "custom-gif" ? "gif" : "static";
    } else throw new Error("画像モードが不正です。");
    return item;
  }

  function parse(text) {
    const data = JSON.parse(text);
    if (!object(data) || !Array.isArray(data.scenes)) throw new Error("ストーリーデータの形式が不正です。scenes 配列が必要です。");
    return data;
  }
  function serialize(data) {
    if (!object(data) || !Array.isArray(data.scenes)) throw new Error("出力できるストーリーデータがありません。");
    return JSON.stringify(data, null, 2) + "\n";
  }
  function relatedEventIds(data, scene) {
    const ids = new Set();
    if (typeof scene.onEnter === "string") ids.add(scene.onEnter);
    for (const entry of [...(scene.hotspots ?? []), ...(scene.objects ?? [])]) if (typeof entry?.event === "string") ids.add(entry.event);
    for (const event of data.events ?? []) if (event?.scene === scene.id && typeof event.id === "string") ids.add(event.id);
    return ids;
  }
  function summarizeScene(data, scene) {
    return { id: scene.id ?? "", name: scene.name ?? "", background: scene.background ?? "", objectCount: Array.isArray(scene.objects) ? scene.objects.length : 0,
      destinationCount: (Array.isArray(scene.hotspots) ? scene.hotspots.filter(item => typeof item?.to === "string").length : 0) + (typeof scene.back === "string" ? 1 : 0), eventCount: relatedEventIds(data, scene).size };
  }
  function uniqueId(base, ids) {
    const stem = String(base || "scene").replace(/[^a-zA-Z0-9_-]/g, "_").replace(/^[^a-zA-Z]+/, "scene_").slice(0, 52) || "scene";
    if (!ids.has(stem)) return stem;
    let n = 2; while (ids.has(`${stem}_${n}`)) n++;
    return `${stem}_${n}`;
  }
  function reorderLayers(items, selectedIds, direction) {
    if (!Array.isArray(items) || !Array.isArray(selectedIds) || !["front", "back", "forward", "backward"].includes(direction)) throw new Error("レイヤー操作の指定が不正です。");
    const selected = new Set(selectedIds);
    const ordered = items.map((item, index) => ({ item, index, selected: selected.has(item.id) }))
      .sort((a, b) => (Number(a.item.layer ?? 0) - Number(b.item.layer ?? 0)) || a.index - b.index);
    if (direction === "front") {
      const moving = ordered.filter(entry => entry.selected), staying = ordered.filter(entry => !entry.selected);
      ordered.splice(0, ordered.length, ...staying, ...moving);
    } else if (direction === "back") {
      const moving = ordered.filter(entry => entry.selected), staying = ordered.filter(entry => !entry.selected);
      ordered.splice(0, ordered.length, ...moving, ...staying);
    } else if (direction === "forward") {
      for (let index = ordered.length - 2; index >= 0; index--) if (ordered[index].selected && !ordered[index + 1].selected) [ordered[index], ordered[index + 1]] = [ordered[index + 1], ordered[index]];
    } else {
      for (let index = 1; index < ordered.length; index++) if (ordered[index].selected && !ordered[index - 1].selected) [ordered[index], ordered[index - 1]] = [ordered[index - 1], ordered[index]];
    }
    return ordered.map(({ item }, index) => ({ ...item, layer: index + 1 }));
  }
  function reorderScenes(scenes, sourceId, targetId) {
    if (!Array.isArray(scenes)) throw new Error("シーン一覧が不正です。");
    const from = scenes.findIndex(entry => entry.id === sourceId), to = scenes.findIndex(entry => entry.id === targetId);
    if (from < 0 || to < 0 || from === to) return [...scenes];
    const ordered = [...scenes], [moved] = ordered.splice(from, 1); ordered.splice(to, 0, moved); return ordered;
  }
  function ensureEditorMetadata(data) {
    if (!object(data)) throw new Error("ストーリーデータが不正です。");
    // _goe is editor-only metadata. The runtime reads scenes/events but never uses this namespace.
    if (!Object.hasOwn(data, "_goe")) data._goe = { schemaVersion: 1, sceneFolders: [], sceneFolderById: {} };
    const metadata = data._goe;
    if (!object(metadata)) throw new Error("_goe 編集メタデータの形式が不正です。元データを保持しました。");
    metadata.schemaVersion ??= 1;
    metadata.sceneFolders ??= [];
    metadata.sceneFolderById ??= {};
    if (!Array.isArray(metadata.sceneFolders) || !object(metadata.sceneFolderById)) throw new Error("_goe フォルダー情報の形式が不正です。元データを保持しました。");
    return metadata;
  }
  function editorFolder(data, folderId) { return ensureEditorMetadata(data).sceneFolders.find(folder => folder.id === folderId) ?? null; }
  function sceneFolderId(data, sceneId) {
    const metadata = ensureEditorMetadata(data), folderId = metadata.sceneFolderById[sceneId];
    return folderId && metadata.sceneFolders.some(folder => folder.id === folderId) ? folderId : null;
  }
  function createSceneFolder(data, name, parentId = null) {
    const metadata = ensureEditorMetadata(data);
    if (parentId !== null && !editorFolder(data, parentId)) throw new Error("親フォルダーがありません。");
    const label = String(name ?? "").trim(); if (!label) throw new Error("フォルダー名を入力してください。");
    const base = `folder_${label}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48) || "folder_new";
    const id = uniqueId(base, new Set(metadata.sceneFolders.map(folder => folder.id)));
    const order = metadata.sceneFolders.filter(folder => (folder.parentId ?? null) === parentId).length;
    metadata.sceneFolders.push({ id, name: label, parentId, order }); return id;
  }
  function renameSceneFolder(data, folderId, name) {
    const folder = editorFolder(data, folderId), label = String(name ?? "").trim();
    if (!folder) throw new Error("フォルダーがありません。"); if (!label) throw new Error("フォルダー名を入力してください。");
    folder.name = label; return folder;
  }
  function moveSceneToFolder(data, sceneId, folderId = null) {
    const metadata = ensureEditorMetadata(data);
    if (!data.scenes.some(scene => scene.id === sceneId)) throw new Error("移動するシーンがありません。");
    if (folderId !== null && !metadata.sceneFolders.some(folder => folder.id === folderId)) throw new Error("移動先フォルダーがありません。");
    if (folderId === null) delete metadata.sceneFolderById[sceneId]; else metadata.sceneFolderById[sceneId] = folderId;
    return folderId;
  }
  function moveSceneBefore(data, sceneId, targetSceneId) {
    const source = data.scenes.find(scene => scene.id === sceneId), target = data.scenes.find(scene => scene.id === targetSceneId);
    if (!source || !target) throw new Error("並べ替えるシーンがありません。");
    moveSceneToFolder(data, sceneId, sceneFolderId(data, targetSceneId));
    data.scenes = reorderScenes(data.scenes, sceneId, targetSceneId); return data.scenes;
  }
  function moveSceneFolder(data, folderId, targetFolderId) {
    const metadata = ensureEditorMetadata(data), folder = editorFolder(data, folderId), target = editorFolder(data, targetFolderId);
    if (!folder || !target || folderId === targetFolderId) return false;
    for (let parent = target; parent; parent = parent.parentId ? editorFolder(data, parent.parentId) : null) if (parent.id === folderId) throw new Error("親フォルダーを子フォルダー内へ移動できません。");
    folder.parentId = targetFolderId;
    folder.order = metadata.sceneFolders.filter(entry => entry.id !== folderId && (entry.parentId ?? null) === targetFolderId).length;
    return true;
  }
  function moveSceneFolderToRoot(data, folderId) {
    const metadata = ensureEditorMetadata(data), folder = editorFolder(data, folderId);
    if (!folder) throw new Error("移動するフォルダーがありません。");
    folder.parentId = null;
    folder.order = metadata.sceneFolders.filter(entry => entry.id !== folderId && entry.parentId == null).length;
    return true;
  }
  function reorderSceneFolder(data, folderId, targetFolderId) {
    const metadata = ensureEditorMetadata(data), folder = editorFolder(data, folderId), target = editorFolder(data, targetFolderId);
    if (!folder || !target || folderId === targetFolderId || (folder.parentId ?? null) !== (target.parentId ?? null)) return false;
    const siblings = metadata.sceneFolders.filter(entry => (entry.parentId ?? null) === (folder.parentId ?? null)).sort((a, b) => a.order - b.order);
    const ordered = reorderScenes(siblings, folderId, targetFolderId);
    ordered.forEach((entry, index) => { entry.order = index; }); return true;
  }
  function deleteSceneFolder(data, folderId) {
    const metadata = ensureEditorMetadata(data), folder = editorFolder(data, folderId);
    if (!folder) throw new Error("削除するフォルダーがありません。");
    const parentId = folder.parentId ?? null, movedScenes = Object.values(metadata.sceneFolderById).filter(id => id === folderId).length;
    for (const child of metadata.sceneFolders) if (child.parentId === folderId) child.parentId = parentId;
    for (const [sceneId, assignedId] of Object.entries(metadata.sceneFolderById)) if (assignedId === folderId) {
      if (parentId === null) delete metadata.sceneFolderById[sceneId]; else metadata.sceneFolderById[sceneId] = parentId;
    }
    metadata.sceneFolders = metadata.sceneFolders.filter(entry => entry.id !== folderId);
    const siblings = metadata.sceneFolders.filter(entry => (entry.parentId ?? null) === parentId).sort((a, b) => a.order - b.order);
    siblings.forEach((entry, index) => { entry.order = index; });
    return { folderId, movedScenes, parentId };
  }
  function translateGroup(items, dx, dy) {
    if (!Array.isArray(items) || !items.length) return [];
    const minX = Math.min(...items.map(item => item.x)), maxX = Math.max(...items.map(item => item.x));
    const minY = Math.min(...items.map(item => item.y)), maxY = Math.max(...items.map(item => item.y));
    const moveX = Math.max(-minX, Math.min(1 - maxX, dx)), moveY = Math.max(-minY, Math.min(1 - maxY, dy));
    return items.map(item => ({ ...item, x: item.x + moveX, y: item.y + moveY }));
  }
  function clonePlacedItems(entries, existingIds, offset = 0.04) {
    const used = new Set(existingIds), copies = [];
    for (const { kind, item } of entries) {
      const copy = clone(item), prefix = kind === "hotspot" ? "hotspot" : item.type === "gene" ? `gene_${item.characterId}` : "object";
      copy.id = uniqueId(prefix, used); used.add(copy.id); copy.x = Math.max(0, Math.min(1, Number(copy.x ?? 0) + offset)); copy.y = Math.max(0, Math.min(1, Number(copy.y ?? 0) + offset)); copies.push({ kind, copy });
    }
    return copies;
  }
  function sceneReferences(data, id) {
    const refs = [];
    if (data.start === id) refs.push("開始シーン");
    for (const scene of data.scenes) {
      if (scene.back === id) refs.push(`${scene.name || scene.id} の戻り先`);
      for (const spot of scene.hotspots ?? []) if (spot.to === id) refs.push(`${scene.name || scene.id} / ${spot.label || spot.id} の移動先`);
    }
    for (const event of data.events ?? []) {
      if (event?.scene === id) refs.push(`イベント ${event.id} の所属シーン`);
      for (const [index, action] of (event.actions ?? []).entries()) if (action?.type === "changeScene" && action.to === id) refs.push(`イベント ${event.id} 命令 ${index + 1}`);
    }
    return refs;
  }
  function objectReferences(data, sceneId, objectId) {
    const refs = [];
    for (const event of data.events ?? []) for (const [index, action] of (event.actions ?? []).entries()) {
      if (action?.target === objectId || action?.objectId === objectId) refs.push(`イベント ${event.id} 命令 ${index + 1}`);
    }
    for (const entry of data.scenes.find(scene => scene.id === sceneId)?.objects ?? []) if (entry.id === objectId && entry.event) refs.push(`クリックイベント ${entry.event}`);
    return refs;
  }
  function dialogueReferences(data, dialogueId) {
    const refs = [];
    for (const event of data.events ?? []) for (const [index, action] of (event.actions ?? []).entries()) {
      if (action?.type === "dialogue" && action.id === dialogueId) refs.push(`イベント ${event.id} 命令 ${index + 1}`);
    }
    return refs;
  }
  function attachDialogue(data, eventId, dialogueId) {
    const event = (data.events ?? []).find(entry => entry.id === eventId);
    if (!event || !(data.dialogues ?? []).some(entry => entry.id === dialogueId)) throw new Error("追加先イベントまたは会話がありません。");
    event.actions ??= [];
    if (event.actions.some(action => action?.type === "dialogue" && action.id === dialogueId)) return false;
    event.actions.push({ type: "dialogue", id: dialogueId });
    return true;
  }
  const eventActionTypes = ["dialogue", "changeScene", "setFlag", "battle", "grantGene", "grantResearch", "grantOrderPoints", "grantEquipment", "unlockSkill", "unlockGeneAssist", "unlockEquipmentChange", "environment", "wait", "setMapTarget", "clearMapTarget", "setDay", "advanceDay", "moveObject", "changeImage", "updateObject", "showObject", "hideObject", "resetObject"];
  function eventReferences(data, eventId) {
    const refs = [];
    for (const scene of data.scenes ?? []) {
      if (scene.onEnter === eventId) refs.push(`${scene.name || scene.id} / 場所進入`);
      for (const item of [...(scene.hotspots ?? []), ...(scene.objects ?? [])]) if (item?.event === eventId) refs.push(`${scene.name || scene.id} / ${item.label || item.text || item.id}`);
    }
    for (const dialogue of data.dialogues ?? []) if (dialogue.onEnd === eventId) refs.push(`会話 ${dialogue.name || dialogue.id} / 終了時`);
    for (const event of data.events ?? []) {
      if (event.id !== eventId && event.onEnd === eventId) refs.push(`イベント ${event.name || event.id} / 終了時`);
      for (const [index, action] of (event.actions ?? []).entries()) if (action?.type === "battle") {
        const battle = (data.battles ?? []).find(entry => entry.id === action.id);
        for (const [outcome, target] of Object.entries(battle?.resultEvents ?? {})) if (target === eventId) refs.push(`イベント ${event.name || event.id} / 戦闘${index + 1} ${outcome}`);
      }
    }
    return refs;
  }
  function ensureEventFolders(data) {
    const metadata = ensureEditorMetadata(data); metadata.eventFolders ??= []; metadata.eventFolderById ??= {};
    if (!Array.isArray(metadata.eventFolders) || !object(metadata.eventFolderById)) throw new Error("_goe イベントフォルダー情報の形式が不正です。元データを保持しました。");
    return metadata;
  }
  function createEventFolder(data, name, parentId = null) {
    const metadata = ensureEventFolders(data), label = String(name ?? "").trim();
    if (!label) throw new Error("イベントフォルダー名を入力してください。");
    if (parentId !== null && !metadata.eventFolders.some(folder => folder.id === parentId)) throw new Error("親フォルダーがありません。");
    const id = uniqueId(`event_folder_${label}`, new Set(metadata.eventFolders.map(folder => folder.id)));
    metadata.eventFolders.push({ id, name: label, parentId, order: metadata.eventFolders.filter(folder => (folder.parentId ?? null) === parentId).length }); return id;
  }
  function moveEventToFolder(data, eventId, folderId = null) {
    const metadata = ensureEventFolders(data);
    if (!(data.events ?? []).some(event => event.id === eventId)) throw new Error("イベントがありません。");
    if (folderId !== null && !metadata.eventFolders.some(folder => folder.id === folderId)) throw new Error("移動先フォルダーがありません。");
    if (folderId === null) delete metadata.eventFolderById[eventId]; else metadata.eventFolderById[eventId] = folderId;
    return folderId;
  }
  function deleteEventFolder(data, folderId) {
    const metadata = ensureEventFolders(data), folder = metadata.eventFolders.find(entry => entry.id === folderId);
    if (!folder) throw new Error("イベントフォルダーがありません。");
    const parentId = folder.parentId ?? null;
    for (const child of metadata.eventFolders) if (child.parentId === folderId) child.parentId = parentId;
    for (const [eventId, assignedId] of Object.entries(metadata.eventFolderById)) if (assignedId === folderId) {
      if (parentId === null) delete metadata.eventFolderById[eventId]; else metadata.eventFolderById[eventId] = parentId;
    }
    metadata.eventFolders = metadata.eventFolders.filter(entry => entry.id !== folderId); return { folderId, parentId };
  }
  function createEditorEvent(data, sceneId, name = "新しいイベント") {
    if (!(data.scenes ?? []).some(scene => scene.id === sceneId)) throw new Error("イベントの所属シーンがありません。");
    data.events ??= []; const id = uniqueId("event", new Set(data.events.map(event => event.id)));
    const event = { id, name, scene: sceneId, actions: [{ type: "wait", ms: 0 }] }; data.events.push(event); return event;
  }
  function createLinkedDialogue(data, sceneId, item, { name, speaker = "", text = "", portrait = "", eventName } = {}) {
    const dialogueName = String(name ?? "").trim();
    if (item?.event) throw new Error(`このクリック対象には既にイベント「${item.event}」が接続されています。既存イベントを確認してください。`);
    if (!dialogueName || typeof text !== "string") throw new Error("会話名または説明文が不正です。");
    const dialogueId = uniqueId(`dialogue_${dialogueName}`, new Set((data.dialogues ?? []).map(entry => entry.id)));
    const line = { speaker: String(speaker ?? ""), text };
    if (portrait) line.portrait = portrait;
    data.dialogues ??= [];
    data.dialogues.push({ id: dialogueId, name: dialogueName, lines: [line] });
    const event = createEditorEvent(data, sceneId, eventName ?? `${dialogueName}イベント`);
    event.actions = [];
    attachDialogue(data, event.id, dialogueId);
    item.event = event.id;
    return { dialogueId, eventId: event.id };
  }
  function createCharacterDialogue(data, sceneId, objectId, speaker) {
    const currentScene = (data.scenes ?? []).find(entry => entry.id === sceneId);
    const item = currentScene?.objects?.find(entry => entry.id === objectId);
    const name = String(speaker ?? "").trim();
    if (!currentScene || !item || !(item.image || item.characterId)) throw new Error("会話を作成する人物画像がありません。");
    if (item.event) throw new Error(`この人物画像には既にイベント「${item.event}」が接続されています。既存イベントを確認してください。`);
    if (!name) throw new Error("話者名を入力してください。");
    const portrait = item.image ?? `./asset/${item.imageMode === "gif" ? "characterGIF" : "character"}/${item.characterId}.${item.imageMode === "gif" ? "gif" : "webp"}`;
    return createLinkedDialogue(data, sceneId, item, { name, speaker: name, portrait, eventName: `${name}との会話` });
  }
  function createInvestigationDialogue(data, sceneId, targetKind, targetId, text) {
    const currentScene = (data.scenes ?? []).find(entry => entry.id === sceneId);
    const collection = targetKind === "hotspot" ? currentScene?.hotspots : targetKind === "object" ? currentScene?.objects : null;
    const item = collection?.find(entry => entry.id === targetId);
    if (!currentScene || !item) throw new Error("調査・説明文を接続するクリック対象がありません。");
    if (!String(text ?? "").trim()) throw new Error("表示する調査・説明文を入力してください。");
    const created = createLinkedDialogue(data, sceneId, item, { name: "調査・説明文", text: String(text ?? "") });
    if (targetKind === "object") item.clickable = true;
    return created;
  }
  function cloneEditorEvent(data, eventId, name) {
    const original = (data.events ?? []).find(event => event.id === eventId); if (!original) throw new Error("複製するイベントがありません。");
    const copy = clone(original); copy.id = uniqueId(`${original.id}_copy`, new Set(data.events.map(event => event.id)));
    copy.name = String(name ?? `${original.name || original.id} のコピー`); data.events.splice(data.events.indexOf(original) + 1, 0, copy);
    const metadata = ensureEventFolders(data); if (metadata.eventFolderById[eventId]) metadata.eventFolderById[copy.id] = metadata.eventFolderById[eventId];
    return copy;
  }
  function deleteEditorEvent(data, eventId) {
    const refs = eventReferences(data, eventId); if (refs.length) throw new Error(`参照中のイベントは削除できません：${refs.join("、")}`);
    const index = (data.events ?? []).findIndex(event => event.id === eventId); if (index < 0) throw new Error("削除するイベントがありません。");
    const metadata = ensureEventFolders(data); delete metadata.eventFolderById[eventId]; return data.events.splice(index, 1)[0];
  }
  function reorderEventActions(event, sourceIndex, targetIndex) {
    if (!object(event) || !Array.isArray(event.actions) || !Number.isInteger(sourceIndex) || !Number.isInteger(targetIndex) || sourceIndex < 0 || targetIndex < 0 || sourceIndex >= event.actions.length || targetIndex >= event.actions.length) throw new Error("イベント命令の並べ替え指定が不正です。");
    const [action] = event.actions.splice(sourceIndex, 1); event.actions.splice(targetIndex, 0, action); return event.actions;
  }
  function ensureFlagMetadata(data) {
    const metadata = ensureEditorMetadata(data); metadata.flagMetadata ??= {}; metadata.flagFolders ??= []; metadata.flagFolderById ??= {};
    if (!object(metadata.flagMetadata) || !Array.isArray(metadata.flagFolders) || !object(metadata.flagFolderById)) throw new Error("_goe フラグ管理メタデータの形式が不正です。元データを保持しました。");
    return metadata;
  }
  function flagDisplayName(data, flagId) { return data?._goe?.flagMetadata?.[flagId]?.name?.trim() || flagId; }
  function flagReferences(data, flagId) {
    const refs = [];
    const scan = (value, path) => {
      if (Array.isArray(value)) { value.forEach((child, index) => scan(child, `${path}[${index + 1}]`)); return; }
      if (!object(value)) return;
      if (value.flag === flagId) refs.push(path);
      for (const [key, child] of Object.entries(value)) if (key !== "flag") scan(child, `${path} / ${key}`);
    };
    for (const scene of data.scenes ?? []) {
      for (const key of ["backIf", "completeIf"]) if (scene[key]) scan(scene[key], `${scene.name || scene.id} / ${key}`);
      for (const item of [...(scene.hotspots ?? []), ...(scene.objects ?? [])]) for (const key of ["visibleIf", "enabledIf"]) if (item[key]) scan(item[key], `${scene.name || scene.id} / ${item.label || item.text || item.id} / ${key}`);
    }
    for (const event of data.events ?? []) {
      if (event.when) scan(event.when, `イベント ${event.name || event.id} / 実行条件`);
      for (const [index, action] of (event.actions ?? []).entries()) if (action?.type === "setFlag" && action.flag === flagId) refs.push(`イベント ${event.name || event.id} / 命令 ${index + 1} / フラグ変更`);
    }
    return refs;
  }
  function createStoryFlag(data, name, { description = "", initialValue = false, folderId = null } = {}) {
    const label = String(name ?? "").trim(); if (!label) throw new Error("フラグの表示名を入力してください。");
    const metadata = ensureFlagMetadata(data); if (folderId !== null && !metadata.flagFolders.some(folder => folder.id === folderId)) throw new Error("分類フォルダーがありません。");
    const used = new Set(data.flags ?? []); let suffix = 1, id = `flag_${suffix}`; while (used.has(id)) id = `flag_${++suffix}`;
    data.flags ??= []; data.flags.push(id); metadata.flagMetadata[id] = { name: label, description: String(description ?? "") };
    if (folderId !== null) metadata.flagFolderById[id] = folderId;
    data.initialFlags ??= []; if (initialValue) data.initialFlags.push(id); return id;
  }
  function renameStoryFlag(data, flagId, name, description) {
    if (!(data.flags ?? []).includes(flagId)) throw new Error("変更するフラグがありません。");
    const label = String(name ?? "").trim(); if (!label) throw new Error("フラグの表示名を入力してください。");
    const metadata = ensureFlagMetadata(data), current = metadata.flagMetadata[flagId] ?? {};
    metadata.flagMetadata[flagId] = { ...current, name: label, ...(description === undefined ? {} : { description: String(description) }) }; return metadata.flagMetadata[flagId];
  }
  function setStoryFlagInitial(data, flagId, initialValue) {
    if (!(data.flags ?? []).includes(flagId) || typeof initialValue !== "boolean") throw new Error("フラグ初期値の指定が不正です。");
    data.initialFlags ??= []; data.initialFlags = data.initialFlags.filter(id => id !== flagId); if (initialValue) data.initialFlags.push(flagId); return initialValue;
  }
  function deleteStoryFlag(data, flagId) {
    const refs = flagReferences(data, flagId); if (refs.length) throw new Error(`使用中のフラグは削除できません：${refs.join("、")}`);
    const index = (data.flags ?? []).indexOf(flagId); if (index < 0) throw new Error("削除するフラグがありません。");
    const metadata = ensureFlagMetadata(data); data.flags.splice(index, 1); data.initialFlags = (data.initialFlags ?? []).filter(id => id !== flagId); delete metadata.flagMetadata[flagId]; delete metadata.flagFolderById[flagId]; return flagId;
  }
  function createFlagFolder(data, name, parentId = null) {
    const metadata = ensureFlagMetadata(data), label = String(name ?? "").trim(); if (!label) throw new Error("フラグフォルダー名を入力してください。");
    if (parentId !== null && !metadata.flagFolders.some(folder => folder.id === parentId)) throw new Error("親フォルダーがありません。");
    const id = uniqueId(`flag_folder_${label}`, new Set(metadata.flagFolders.map(folder => folder.id)));
    metadata.flagFolders.push({ id, name: label, parentId, order: metadata.flagFolders.filter(folder => (folder.parentId ?? null) === parentId).length }); return id;
  }
  function moveFlagToFolder(data, flagId, folderId = null) {
    const metadata = ensureFlagMetadata(data); if (!(data.flags ?? []).includes(flagId)) throw new Error("フラグがありません。");
    if (folderId !== null && !metadata.flagFolders.some(folder => folder.id === folderId)) throw new Error("移動先フォルダーがありません。");
    if (folderId === null) delete metadata.flagFolderById[flagId]; else metadata.flagFolderById[flagId] = folderId; return folderId;
  }
  function deleteFlagFolder(data, folderId) {
    const metadata = ensureFlagMetadata(data), folder = metadata.flagFolders.find(entry => entry.id === folderId); if (!folder) throw new Error("フラグフォルダーがありません。");
    const parentId = folder.parentId ?? null;
    for (const child of metadata.flagFolders) if (child.parentId === folderId) child.parentId = parentId;
    for (const [flagId, assignedId] of Object.entries(metadata.flagFolderById)) if (assignedId === folderId) { if (parentId === null) delete metadata.flagFolderById[flagId]; else metadata.flagFolderById[flagId] = parentId; }
    metadata.flagFolders = metadata.flagFolders.filter(entry => entry.id !== folderId); return { folderId, parentId };
  }
  function conditionFlagRefs(expr, data) {
    if (!object(expr)) return [];
    if (expr.flag !== undefined) return [{ id: expr.flag, name: flagDisplayName(data, expr.flag) }];
    return [...(expr.all ?? expr.any ?? []).flatMap(child => conditionFlagRefs(child, data)), ...conditionFlagRefs(expr.not, data)];
  }
  function evaluateStoryCondition(expr, { flags = new Set(), completed = new Set(), sceneId = "", day = 1 } = {}) {
    if (expr === undefined) return true;
    if (!object(expr) || Object.keys(expr).length !== 1) return false;
    const [[key, value]] = Object.entries(expr);
    if (key === "all") return Array.isArray(value) && value.every(child => evaluateStoryCondition(child, { flags, completed, sceneId, day }));
    if (key === "any") return Array.isArray(value) && value.some(child => evaluateStoryCondition(child, { flags, completed, sceneId, day }));
    if (key === "not") return !evaluateStoryCondition(value, { flags, completed, sceneId, day });
    if (key === "flag") return flags.has(value);
    if (key === "done") return completed.has(value);
    if (key === "scene") return sceneId === value;
    if (key === "day") return day === value;
    if (key === "dayAtLeast") return day >= value;
    if (key === "dayAtMost") return day <= value;
    return false;
  }
  function setDialoguePortrait(dialogue, lineIndex, portraitPath) {
    if (!object(dialogue) || !Array.isArray(dialogue.lines) || !object(dialogue.lines[lineIndex])) throw new Error("編集する会話行がありません。");
    if (portraitPath && (typeof portraitPath !== "string" || !/^\.\/asset\//.test(portraitPath) || portraitPath.includes(".."))) throw new Error("立ち絵は ./asset/ 以下のプロジェクト相対パスで指定してください。");
    if (portraitPath) dialogue.lines[lineIndex].portrait = portraitPath;
    else delete dialogue.lines[lineIndex].portrait;
    return dialogue.lines[lineIndex];
  }
  function createDialoguePage(dialogue, afterIndex = (dialogue?.lines?.length ?? 1) - 1) {
    if (!object(dialogue) || !Array.isArray(dialogue.lines) || !dialogue.lines.length) throw new Error("ページを追加する会話がありません。");
    const source = dialogue.lines[Math.max(0, Math.min(dialogue.lines.length - 1, afterIndex))];
    const page = clone(source);
    page.text = "";
    dialogue.lines.splice(Math.max(0, Math.min(dialogue.lines.length, afterIndex + 1)), 0, page);
    return page;
  }
  function duplicateDialoguePage(dialogue, index) {
    if (!object(dialogue) || !Array.isArray(dialogue.lines) || !object(dialogue.lines[index])) throw new Error("複製するページがありません。");
    const page = clone(dialogue.lines[index]);
    dialogue.lines.splice(index + 1, 0, page);
    return page;
  }
  function deleteDialoguePage(dialogue, index) {
    if (!object(dialogue) || !Array.isArray(dialogue.lines) || dialogue.lines.length <= 1 || !object(dialogue.lines[index])) throw new Error("会話には少なくとも1ページ必要です。");
    return dialogue.lines.splice(index, 1)[0];
  }
  function reorderDialoguePages(dialogue, sourceIndex, targetIndex) {
    if (!object(dialogue) || !Array.isArray(dialogue.lines) || !Number.isInteger(sourceIndex) || !Number.isInteger(targetIndex) || sourceIndex < 0 || targetIndex < 0 || sourceIndex >= dialogue.lines.length || targetIndex >= dialogue.lines.length) throw new Error("ページの並べ替え指定が不正です。");
    const [page] = dialogue.lines.splice(sourceIndex, 1);
    dialogue.lines.splice(targetIndex, 0, page);
    return dialogue.lines;
  }
  function ensureDialogueFolders(data) {
    const metadata = ensureEditorMetadata(data);
    metadata.dialogueFolders ??= [];
    metadata.dialogueFolderById ??= {};
    if (!Array.isArray(metadata.dialogueFolders) || !object(metadata.dialogueFolderById)) throw new Error("_goe 会話フォルダー情報の形式が不正です。元データを保持しました。");
    return metadata;
  }
  function createDialogueFolder(data, name, parentId = null) {
    const metadata = ensureDialogueFolders(data), label = String(name ?? "").trim();
    if (!label) throw new Error("会話フォルダー名を入力してください。");
    if (parentId !== null && !metadata.dialogueFolders.some(folder => folder.id === parentId)) throw new Error("親フォルダーがありません。");
    const id = uniqueId(`dialogue_folder_${label}`, new Set(metadata.dialogueFolders.map(folder => folder.id)));
    metadata.dialogueFolders.push({ id, name: label, parentId, order: metadata.dialogueFolders.filter(folder => (folder.parentId ?? null) === parentId).length });
    return id;
  }
  function moveDialogueToFolder(data, dialogueId, folderId = null) {
    const metadata = ensureDialogueFolders(data);
    if (!(data.dialogues ?? []).some(dialogue => dialogue.id === dialogueId)) throw new Error("会話がありません。");
    if (folderId !== null && !metadata.dialogueFolders.some(folder => folder.id === folderId)) throw new Error("移動先フォルダーがありません。");
    if (folderId === null) delete metadata.dialogueFolderById[dialogueId]; else metadata.dialogueFolderById[dialogueId] = folderId;
    return folderId;
  }
  function deleteDialogueFolder(data, folderId) {
    const metadata = ensureDialogueFolders(data), folder = metadata.dialogueFolders.find(entry => entry.id === folderId);
    if (!folder) throw new Error("会話フォルダーがありません。");
    const parentId = folder.parentId ?? null;
    for (const child of metadata.dialogueFolders) if (child.parentId === folderId) child.parentId = parentId;
    for (const [dialogueId, assignedId] of Object.entries(metadata.dialogueFolderById)) if (assignedId === folderId) {
      if (parentId === null) delete metadata.dialogueFolderById[dialogueId]; else metadata.dialogueFolderById[dialogueId] = parentId;
    }
    metadata.dialogueFolders = metadata.dialogueFolders.filter(entry => entry.id !== folderId);
    return { folderId, parentId };
  }
  function validate(data, imagePaths = null) {
    const errors = [], warnings = [], ids = new Set(), scenes = new Set();
    if (!isId(data.start) || !data.scenes.some(scene => scene.id === data.start)) errors.push("開始シーンIDが存在しません。");
    const eventIds = new Set();
    for (const event of data.events ?? []) { if (!isId(event?.id) || eventIds.has(event.id)) errors.push(`イベントIDが不正または重複しています：${event?.id ?? "未設定"}`); eventIds.add(event?.id); }
    const rawFlags = Array.isArray(data.flags) ? data.flags : [], flagIds = new Set(rawFlags), knownSceneIds = new Set((data.scenes ?? []).map(scene => scene?.id));
      if (data.flags !== undefined && (!Array.isArray(data.flags) || flagIds.size !== rawFlags.length || [...flagIds].some(flag => typeof flag !== "string" || !flag.trim()))) errors.push("フラグID一覧が不正または重複しています。");
    if (data.initialFlags !== undefined && (!Array.isArray(data.initialFlags) || new Set(data.initialFlags).size !== data.initialFlags.length || data.initialFlags.some(flag => !flagIds.has(flag)))) errors.push("初期ONフラグ一覧が不正です。");
    const validCondition = (expr, depth = 0) => {
      if (expr === undefined) return true;
      if (depth >= 16 || !object(expr) || Object.keys(expr).length !== 1) return false;
      const [[key, value]] = Object.entries(expr);
      if (key === "all" || key === "any") return Array.isArray(value) && value.length > 0 && value.every(child => validCondition(child, depth + 1));
      if (key === "not") return validCondition(value, depth + 1);
      if (key === "flag") return data.flags === undefined || flagIds.has(value);
      if (key === "done") return eventIds.has(value);
      if (key === "scene") return knownSceneIds.has(value);
      if (["day", "dayAtLeast", "dayAtMost"].includes(key)) return Number.isSafeInteger(value) && value >= 1 && value <= 1000000;
      return true;
    };
    const supportedCondition = (expr, depth = 0) => {
      if (depth >= 16 || !object(expr) || Object.keys(expr).length !== 1) return false;
      const [[key, value]] = Object.entries(expr);
      if (key === "all" || key === "any") return Array.isArray(value) && value.every(child => supportedCondition(child, depth + 1));
      if (key === "not") return supportedCondition(value, depth + 1);
      return (key === "flag" && data.flags !== undefined) || ["done", "scene", "day", "dayAtLeast", "dayAtMost"].includes(key);
    };
    const checkCondition = (expr, label) => {
      if (expr === undefined) return;
      if (!validCondition(expr)) errors.push(`${label} 条件が不正です。`);
      else if (!supportedCondition(expr)) warnings.push(`${label} にエディター未対応の条件があります。内容は保持しますが、実行結果はストーリーエンジンの対応状況によります。`);
    };
    const dialogueIds = new Set();
    for (const dialogue of data.dialogues ?? []) {
      if (!isId(dialogue?.id) || dialogueIds.has(dialogue.id)) errors.push(`会話IDが不正または重複しています：${dialogue?.id ?? "未設定"}`);
      dialogueIds.add(dialogue?.id);
      if (!Array.isArray(dialogue?.lines) || !dialogue.lines.length) errors.push(`会話 ${dialogue?.id ?? "IDなし"} にセリフがありません。`);
      for (const [index, line] of (dialogue?.lines ?? []).entries()) {
        if (!object(line) || typeof line.speaker !== "string" || typeof line.text !== "string") errors.push(`会話 ${dialogue.id} の ${index + 1} 行目に話者名またはセリフがありません。`);
        if (line?.portrait && (typeof line.portrait !== "string" || !/^\.\/asset\//.test(line.portrait) || line.portrait.includes(".."))) errors.push(`会話 ${dialogue.id} の ${index + 1} 行目の立ち絵パスが不正です。`);
        else if (line?.portrait && imagePaths && !imagePaths.has(line.portrait)) warnings.push(`立ち絵画像の存在を確認できません：${line.portrait}`);
        if (line?.background !== undefined && (typeof line.background !== "string" || !/^\.\/asset\//.test(line.background) || line.background.includes(".."))) errors.push(`会話 ${dialogue.id} の ${index + 1} ページの背景パスが不正です。`);
        else if (line?.background && imagePaths && !imagePaths.has(line.background)) warnings.push(`会話ページ背景を確認できません：${line.background}`);
        if (line?.objects !== undefined && (!Array.isArray(line.objects) || line.objects.some(item => !object(item) || typeof item.image !== "string" || !/^\.\/asset\//.test(item.image) || item.image.includes("..") || !Number.isFinite(item.x) || !Number.isFinite(item.y) || !Number.isFinite(item.width) || item.x < 0 || item.x > 1 || item.y < 0 || item.y > 1 || item.width <= 0 || item.width > 1))) errors.push(`会話 ${dialogue.id} の ${index + 1} ページの配置画像が不正です。`);
        else if (imagePaths) for (const item of line?.objects ?? []) if (!imagePaths.has(item.image)) warnings.push(`会話ページ画像を確認できません：${item.image}`);
        if (line?.textbox !== undefined && (!object(line.textbox) || ["x", "y", "width", "height"].some(key => line.textbox[key] !== undefined && (!Number.isFinite(line.textbox[key]) || line.textbox[key] < 0 || line.textbox[key] > 1)))) errors.push(`会話 ${dialogue.id} の ${index + 1} ページのテキストボックス設定が不正です。`);
      }
      if (dialogue?.onEnd && !eventIds.has(dialogue.onEnd)) errors.push(`会話 ${dialogue.id} の終了イベントがありません：${dialogue.onEnd}`);
    }
    for (const event of data.events ?? []) {
      checkCondition(event?.when, `イベント ${event.id} の実行条件`);
      if (!knownSceneIds.has(event?.scene)) errors.push(`イベント ${event?.id ?? "IDなし"} の所属シーンがありません：${event?.scene ?? "未設定"}`);
      if (!Array.isArray(event?.actions) || !event.actions.length) errors.push(`イベント ${event?.id ?? "IDなし"} に実行命令がありません。`);
      let actionScene = data.scenes.find(entry => entry.id === event?.scene);
      for (const [index, action] of (event?.actions ?? []).entries()) {
        const label = `イベント ${event?.name || event?.id || "IDなし"} / 命令 ${index + 1}`;
        if (!object(action) || typeof action.type !== "string") { errors.push(`${label} の命令形式が不正です。`); continue; }
        if (!eventActionTypes.includes(action.type)) { warnings.push(`${label} にエディター未対応の命令 ${action.type} があります。内容は保持しますがプレビューできません。`); continue; }
        if (action.type === "dialogue" && !dialogueIds.has(action.id)) errors.push(`${label} が存在しない会話を参照しています：${action.id ?? "未設定"}`);
        else if (action.type === "changeScene") { if (!knownSceneIds.has(action.to)) errors.push(`${label} の移動先シーンがありません：${action.to ?? "未設定"}`); else actionScene = data.scenes.find(entry => entry.id === action.to); }
        else if (action.type === "setFlag" && typeof action.value !== "boolean") errors.push(`${label} のON/OFF指定が不正です。`);
        else if (action.type === "setFlag" && data.flags !== undefined && !flagIds.has(action.flag)) errors.push(`${label} が存在しないフラグを参照しています：${action.flag ?? "未設定"}`);
        else if (action.type === "setFlag" && data.flags === undefined) warnings.push(`${label} のフラグ一覧が未定義です。参照IDは保持します。`);
        else if (action.type === "battle" && !(data.battles ?? []).some(battle => battle.id === action.id)) errors.push(`${label} の戦闘定義がありません：${action.id ?? "未設定"}`);
        else if (action.type === "wait" && (!Number.isSafeInteger(action.ms) || action.ms < 0)) errors.push(`${label} の待機時間が不正です。`);
        else if (["showObject", "hideObject", "moveObject", "changeImage", "updateObject", "resetObject"].includes(action.type) && !(actionScene?.objects ?? []).some(item => item.id === action.target)) errors.push(`${label} の対象オブジェクトがありません：${action.target ?? "未設定"}`);
      }
    }
    for (const scene of data.scenes) {
      if (!isId(scene.id) || scenes.has(scene.id)) errors.push(`シーンIDが不正または重複しています：${scene.id ?? "未設定"}`);
      scenes.add(scene.id);
      for (const key of ["backIf", "completeIf"]) checkCondition(scene[key], `${scene.id} の ${key}`);
      if (typeof scene.background !== "string" || !/^\.\/asset\//.test(scene.background) || scene.background.includes("..")) errors.push(`${scene.id} の背景パスは ./asset/ から始まる安全なプロジェクト相対パスにしてください。`);
      if (scene.background && imagePaths && !imagePaths.has(scene.background)) warnings.push(`背景画像の存在を確認できません：${scene.background}`);
      if (scene.back && !data.scenes.some(target => target.id === scene.back)) errors.push(`${scene.id} の戻り先がありません：${scene.back}`);
      if (scene.onEnter && !eventIds.has(scene.onEnter)) errors.push(`${scene.id} の進入イベントがありません：${scene.onEnter}`);
      if (!Array.isArray(scene.objects ?? [])) errors.push(`${scene.id} の objects が配列ではありません。`);
      if (!Array.isArray(scene.hotspots ?? [])) errors.push(`${scene.id} の hotspots が配列ではありません。`);
      for (const { entry, kind } of [...(scene.objects ?? []).map(entry => ({ entry, kind: "オブジェクト" })), ...(scene.hotspots ?? []).map(entry => ({ entry, kind: "領域" }))]) {
        for (const key of ["visibleIf", "enabledIf"]) checkCondition(entry[key], `${scene.id}/${entry.id} の ${key}`);
        if (kind === "オブジェクト" && !["gene", "object"].includes(entry.type)) errors.push(`${scene.id}/${entry.id} のオブジェクト種類が不正です。`);
        if (!isId(entry.id) || ids.has(`${scene.id}:${entry.id}`)) errors.push(`${scene.id} のIDが不正または重複しています：${entry.id ?? "未設定"}`);
        ids.add(`${scene.id}:${entry.id}`);
        for (const key of ["x", "y", ...(kind === "領域" ? ["width", "height"] : ["width"])]) if (!Number.isFinite(entry[key]) || entry[key] < 0 || entry[key] > 1 || key.startsWith("width") && entry[key] === 0) errors.push(`${scene.id}/${entry.id} の ${key} は0〜1の範囲で指定してください。`);
        if (kind === "領域" && entry.to && !data.scenes.some(target => target.id === entry.to)) errors.push(`${scene.id}/${entry.id} の移動先がありません：${entry.to}`);
        if (entry.event && !eventIds.has(entry.event)) errors.push(`${scene.id}/${entry.id} のイベントがありません：${entry.event}`);
        if (kind === "領域") {
          const actions = [entry.to !== undefined, entry.event !== undefined, entry.map !== undefined].filter(Boolean).length;
          if (actions !== 1 || entry.map !== undefined && entry.map !== "floor") errors.push(`${scene.id}/${entry.id} は移動先・所属棟MAP・既存イベントのいずれか1つを指定してください。`);
          if (entry.event && !(data.events ?? []).some(event => event.id === entry.event && event.scene === scene.id)) errors.push(`${scene.id}/${entry.id} のイベントは同じシーンに所属する既存イベントを指定してください。`);
          if (entry.display !== undefined && !["transparent", "button"].includes(entry.display)) errors.push(`${scene.id}/${entry.id} の表示形式が不正です。`);
          if (entry.text !== undefined && (typeof entry.text !== "string" || entry.text.length > 80)) errors.push(`${scene.id}/${entry.id} の表示テキストが不正です。`);
          if (entry.display === "button" && !entry.text?.trim()) errors.push(`${scene.id}/${entry.id} のボタン表示テキストがありません。`);
        }
        if (kind === "領域" && Number.isFinite(entry.x) && Number.isFinite(entry.y) && Number.isFinite(entry.width) && Number.isFinite(entry.height) && (entry.x + entry.width > 1 || entry.y + entry.height > 1)) errors.push(`${scene.id}/${entry.id} の領域が背景画像の外にはみ出しています。`);
        if (kind === "オブジェクト" && entry.anchor && !anchors.includes(entry.anchor)) errors.push(`${scene.id}/${entry.id} のアンカーが未対応です。`);
        if (kind === "オブジェクト" && entry.layer !== undefined && (!Number.isSafeInteger(entry.layer) || entry.layer < 0)) errors.push(`${scene.id}/${entry.id} のレイヤーが不正です。`);
        if (kind === "オブジェクト" && entry.opacity !== undefined && (!Number.isFinite(entry.opacity) || entry.opacity < 0 || entry.opacity > 1)) errors.push(`${scene.id}/${entry.id} の透明度が不正です。`);
        if (kind === "オブジェクト" && entry.image && (/^(?:[a-zA-Z]:[\\/]|\\\\|blob:|data:|https?:)/i.test(entry.image) || !/^\.\/asset\//.test(entry.image) || entry.image.includes(".."))) errors.push(`${scene.id}/${entry.id} の画像パスは ./asset/ から始まる安全なプロジェクト相対パスにしてください。`);
        if (kind === "オブジェクト" && entry.imageMode !== undefined && !["static", "gif"].includes(entry.imageMode)) errors.push(`${scene.id}/${entry.id} の画像モードが不正です。`);
        if (kind === "オブジェクト" && entry.type === "gene" && !isId(entry.characterId)) errors.push(`${scene.id}/${entry.id} に有効なキャラクターIDがありません。`);
        if (kind === "オブジェクト" && entry.image && imagePaths && !imagePaths.has(entry.image)) warnings.push(`画像の存在を確認できません：${entry.image}`);
      }
    }
    for (const event of data.events ?? []) if (event?.scene && !scenes.has(event.scene)) errors.push(`イベント ${event.id ?? "IDなし"} の所属シーンがありません：${event.scene}`);
    for (const scene of data.scenes) for (const spot of scene.hotspots ?? []) if (spot.to && !scenes.has(spot.to)) errors.push(`${scene.id}/${spot.id} の移動先がありません：${spot.to}`);
    if (data._goe !== undefined) {
      const metadata = data._goe;
      if (!object(metadata) || !Array.isArray(metadata.sceneFolders) || !object(metadata.sceneFolderById)) errors.push("GOEフォルダーメタデータの形式が不正です。");
      else {
        const folderMap = new Map();
        for (const folder of metadata.sceneFolders) {
          if (!isId(folder?.id) || folderMap.has(folder.id) || typeof folder.name !== "string" || !folder.name.trim() || folder.parentId !== null && folder.parentId !== undefined && typeof folder.parentId !== "string" || !Number.isSafeInteger(folder.order) || folder.order < 0) errors.push(`GOEフォルダー定義が不正または重複しています：${folder?.id ?? "未設定"}`);
          else folderMap.set(folder.id, folder);
        }
        for (const folder of folderMap.values()) if (folder.parentId !== null && folder.parentId !== undefined && !folderMap.has(folder.parentId)) errors.push(`GOE親フォルダーがありません：${folder.id} → ${folder.parentId}`);
        for (const folder of folderMap.values()) {
          const visited = new Set([folder.id]); let parentId = folder.parentId;
          while (parentId && folderMap.has(parentId)) { if (visited.has(parentId)) { errors.push(`GOEフォルダーの親子関係が循環しています：${folder.id}`); break; } visited.add(parentId); parentId = folderMap.get(parentId).parentId; }
        }
        for (const [sceneId, folderId] of Object.entries(metadata.sceneFolderById)) {
          if (!scenes.has(sceneId)) errors.push(`GOEフォルダーが存在しないシーンを参照しています：${sceneId}`);
          if (typeof folderId !== "string" || !folderMap.has(folderId)) errors.push(`GOEシーンの格納先フォルダーがありません：${sceneId} → ${folderId}`);
        }
        if (metadata.dialogueFolders !== undefined || metadata.dialogueFolderById !== undefined) {
          if (!Array.isArray(metadata.dialogueFolders) || !object(metadata.dialogueFolderById)) errors.push("GOE会話フォルダーメタデータの形式が不正です。");
          else {
            const dialogueIds = new Set((data.dialogues ?? []).map(entry => entry.id)), dialogueFolderMap = new Map();
            for (const folder of metadata.dialogueFolders) {
              if (!isId(folder?.id) || dialogueFolderMap.has(folder.id) || typeof folder.name !== "string" || !folder.name.trim()) errors.push(`GOE会話フォルダーIDまたは名前が不正です：${folder?.id ?? "未設定"}`);
              dialogueFolderMap.set(folder?.id, folder);
            }
            for (const folder of metadata.dialogueFolders) if (folder.parentId && !dialogueFolderMap.has(folder.parentId)) errors.push(`GOE会話フォルダーの親がありません：${folder.id} → ${folder.parentId}`);
            for (const [dialogueId, folderId] of Object.entries(metadata.dialogueFolderById)) {
              if (!dialogueIds.has(dialogueId)) errors.push(`GOEフォルダーが存在しない会話を参照しています：${dialogueId}`);
              if (typeof folderId !== "string" || !dialogueFolderMap.has(folderId)) errors.push(`GOE会話の格納先フォルダーがありません：${dialogueId} → ${folderId}`);
            }
          }
        }
        if (metadata.eventFolders !== undefined || metadata.eventFolderById !== undefined) {
          if (!Array.isArray(metadata.eventFolders) || !object(metadata.eventFolderById)) errors.push("GOEイベントフォルダーメタデータの形式が不正です。");
          else {
            const eventFolderMap = new Map(), eventIds = new Set((data.events ?? []).map(entry => entry.id));
            for (const folder of metadata.eventFolders) {
              if (!isId(folder?.id) || eventFolderMap.has(folder.id) || typeof folder.name !== "string" || !folder.name.trim() || folder.parentId !== null && folder.parentId !== undefined && typeof folder.parentId !== "string" || !Number.isSafeInteger(folder.order) || folder.order < 0) errors.push(`GOEイベントフォルダー定義が不正または重複しています：${folder?.id ?? "未設定"}`);
              else eventFolderMap.set(folder.id, folder);
            }
            for (const folder of eventFolderMap.values()) if (folder.parentId && !eventFolderMap.has(folder.parentId)) errors.push(`GOEイベント親フォルダーがありません：${folder.id} → ${folder.parentId}`);
            for (const [eventId, folderId] of Object.entries(metadata.eventFolderById)) {
              if (!eventIds.has(eventId)) errors.push(`GOEフォルダーが存在しないイベントを参照しています：${eventId}`);
              if (typeof folderId !== "string" || !eventFolderMap.has(folderId)) errors.push(`GOEイベントの格納先フォルダーがありません：${eventId} → ${folderId}`);
            }
          }
        }
        if (metadata.flagMetadata !== undefined && !object(metadata.flagMetadata)) errors.push("GOEフラグ表示情報の形式が不正です。");
        else for (const [flagId, entry] of Object.entries(metadata.flagMetadata ?? {})) {
          if (!flagIds.has(flagId) || !object(entry) || entry.name !== undefined && (typeof entry.name !== "string" || !entry.name.trim()) || entry.description !== undefined && typeof entry.description !== "string") errors.push(`GOEフラグ表示情報が不正です：${flagId}`);
        }
        if (metadata.flagFolders !== undefined || metadata.flagFolderById !== undefined) {
          if (!Array.isArray(metadata.flagFolders) || !object(metadata.flagFolderById)) errors.push("GOEフラグフォルダーメタデータの形式が不正です。");
          else {
            const folderMap = new Map();
            for (const folder of metadata.flagFolders) {
              if (!isId(folder?.id) || folderMap.has(folder.id) || typeof folder.name !== "string" || !folder.name.trim() || folder.parentId !== null && folder.parentId !== undefined && typeof folder.parentId !== "string" || !Number.isSafeInteger(folder.order) || folder.order < 0) errors.push(`GOEフラグフォルダー定義が不正または重複しています：${folder?.id ?? "未設定"}`);
              else folderMap.set(folder.id, folder);
            }
            for (const folder of folderMap.values()) if (folder.parentId && !folderMap.has(folder.parentId)) errors.push(`GOEフラグ親フォルダーがありません：${folder.id} → ${folder.parentId}`);
            for (const [flagId, folderId] of Object.entries(metadata.flagFolderById)) {
              if (!flagIds.has(flagId)) errors.push(`GOEフォルダーが存在しないフラグを参照しています：${flagId}`);
              if (typeof folderId !== "string" || !folderMap.has(folderId)) errors.push(`GOEフラグの格納先フォルダーがありません：${flagId} → ${folderId}`);
            }
          }
        }
      }
    }
    return { errors, warnings };
  }

  function init() {
    const root = document.getElementById("story-editor-root"), openButton = document.getElementById("story-editor-open");
    if (!root || !openButton) return;
    const csvParts = ["csv-actions", "dropzone", "loaded", "msg", "tabs", "main"].map(id => document.getElementById(id)).filter(Boolean);
    const status = root.querySelector("[data-story-status]"), sourceLabel = root.querySelector("[data-story-source]");
    const editorHelp = root.querySelector(".goe-story-help");
    if (editorHelp) editorHelp.textContent = "配置はキャンバスでドラッグ、右下の丸で拡大縮小。Shift／Ctrl＋クリックで複数選択してまとめて移動できます。Ctrl+C／Vでコピー＆貼り付け、Ctrl+Dで複製、Deleteで削除、Ctrl+Z／Yで元に戻す・やり直し。シーン一覧もドラッグで並べ替えできます。";
    const sceneList = root.querySelector("[data-story-scenes]"), details = root.querySelector("[data-story-details]"), search = root.querySelector("[data-story-search]"), fileInput = root.querySelector("[data-story-file]");
    let working = null, source = "", sourceFingerprint = "", selectedId = "", selectedFolderId = null, folderFocused = false, collapsedFolderIds = new Set(), selectedItem = null, selectedItems = [], copiedItems = [], suppressNextClick = false, multiSelectMode = false, dirty = false, mode = "edit", editorTab = "scenes", selectedDialogueId = "", selectedLineIndex = 0, previewLineIndex = 0, previewSceneId = "", selectedEventId = "", selectedActionIndex = 0, eventSearchText = "", eventFolderFilter = "", eventReturnContext = null, selectedFlagId = "", flagSearchText = "", flagFolderFilter = "", flagReturnContext = null, previewFlags = new Set(), assets = [], assetHandles = [], assetUrls = new Map(), undoStack = [], redoStack = [], drag = null, hotspotCreationArmed = false, hotspotDisplayPending = "transparent", assetPickerTarget = null, dialogueSearchText = "", dialoguePreviewTimer = null;
    let previewEngine = null, previewController = null, previewSceneBeforeRun = "", previewStartScene = "", previewObjectStates = new Map(), previewEnvironmentStates = new Map(), previewEnvironmentTimers = new Map(), previewDebugVisible = false, previewEventHistory = [], previewFlagHistory = [], previewLastFlags = new Set(), previewLastExecution = "", previewDialogueCleanup = null, previewDialogueNavigate = null, previewAutoPlay = false, previewAdvanceTimer = null;
    const $ = selector => root.querySelector(selector);
    const canvasHost = $ ("[data-story-preview]");
    const sceneLayout = $(".goe-story-layout");
    const dialogueLayout = document.createElement("div"); dialogueLayout.className = "goe-story-dialogue-layout";
    dialogueLayout.hidden = true;
    dialogueLayout.innerHTML = '<aside class="goe-story-pane"><h2>会話一覧</h2><div class="goe-story-actions" data-story-dialogue-actions></div><input data-story-dialogue-search class="goe-story-search" type="search" placeholder="会話名・IDで検索" aria-label="会話検索"><div data-story-dialogue-folder-actions></div><div class="goe-story-dialogue-list" data-story-dialogue-list></div></aside><section class="goe-story-pane goe-story-dialogue-workspace"><header class="goe-story-dialogue-workspace-header"><div><h2>ページ編集</h2><p>台詞はプレビュー上でダブルクリック、画像は画像上の「交換」から編集できます。</p></div><button type="button" class="goe-story-dialogue-play-story" data-story-dialogue-play-story>▶ 開始シーンから再生</button></header><div class="goe-story-dialogue-preview" data-story-dialogue-preview></div><div class="goe-story-page-thumbnails" data-story-page-thumbnails aria-label="会話ページ一覧"></div><div class="goe-story-actions" data-story-page-actions></div></section><aside class="goe-story-pane"><div data-story-dialogue-details><p>会話を選択してください。</p></div></aside>';
    root.insertBefore(dialogueLayout, sceneLayout.nextSibling);
    const eventLayout = document.createElement("div"); eventLayout.className = "goe-story-event-layout"; eventLayout.hidden = true;
    eventLayout.innerHTML = '<aside class="goe-story-pane"><h2>イベント一覧</h2><div class="goe-story-actions" data-story-event-actions></div><input data-story-event-search class="goe-story-search" type="search" placeholder="イベント名・IDで検索" aria-label="イベント検索"><div data-story-event-folder-actions></div><div class="goe-story-event-list" data-story-event-list></div></aside><section class="goe-story-pane"><div data-story-event-details><p>イベントを選択してください。</p></div></section>';
    root.insertBefore(eventLayout, dialogueLayout.nextSibling);
    const flagLayout = document.createElement("div"); flagLayout.className = "goe-story-event-layout"; flagLayout.hidden = true;
    flagLayout.innerHTML = '<aside class="goe-story-pane"><h2>フラグ一覧</h2><div class="goe-story-actions" data-story-flag-actions></div><input data-story-flag-search class="goe-story-search" type="search" placeholder="表示名・IDで検索" aria-label="フラグ検索"><div data-story-flag-folder-actions></div><div class="goe-story-event-list" data-story-flag-list></div></aside><section class="goe-story-pane"><div data-story-flag-details><p>フラグを選択してください。</p></div></section>';
    root.insertBefore(flagLayout, eventLayout.nextSibling);
    const dialogueList = $ ("[data-story-dialogue-list]"), dialoguePreview = $ ("[data-story-dialogue-preview]"), dialogueDetails = $ ("[data-story-dialogue-details]");
    $(`[data-story-dialogue-play-story]`).addEventListener("click", () => { if (working?.start) void beginStoryPreview(working.start); });
    const assetPickerDialog = document.createElement("dialog"); assetPickerDialog.className = "goe-story-asset-picker"; assetPickerDialog.innerHTML = '<header><h2>画像素材を選択</h2><button type="button" data-story-asset-close aria-label="閉じる">閉じる</button></header><p data-story-asset-error role="status" hidden></p><div data-story-modal-assets></div>';
    root.append(assetPickerDialog);
    assetPickerDialog.querySelector("[data-story-asset-close]").addEventListener("click", () => { assetPickerTarget = null; assetPickerDialog.close(); });
    assetPickerDialog.addEventListener("close", () => { assetPickerTarget = null; });
    const editorTabs = document.createElement("div"); editorTabs.className = "goe-story-tabs";
    const sceneTabButton = document.createElement("button"); sceneTabButton.type = "button"; sceneTabButton.textContent = "シーン・配置"; sceneTabButton.addEventListener("click", () => setEditorTab("scenes"));
    const dialogueTabButton = document.createElement("button"); dialogueTabButton.type = "button"; dialogueTabButton.textContent = "会話・脚本"; dialogueTabButton.addEventListener("click", () => setEditorTab("dialogues"));
    const eventTabButton = document.createElement("button"); eventTabButton.type = "button"; eventTabButton.textContent = "イベント"; eventTabButton.addEventListener("click", () => setEditorTab("events"));
    const flagTabButton = document.createElement("button"); flagTabButton.type = "button"; flagTabButton.textContent = "フラグ"; flagTabButton.addEventListener("click", () => setEditorTab("flags"));
    sceneTabButton.classList.add("is-active");
    editorTabs.append(sceneTabButton, dialogueTabButton, eventTabButton, flagTabButton);
    $("[data-story-mode]").before(editorTabs);
    const validationButton = document.createElement("button"); validationButton.type = "button"; validationButton.textContent = "整合性チェック"; validationButton.className = "goe-story-validation-button"; validationButton.addEventListener("click", () => showValidation()); $("[data-story-export]").before(validationButton);
    const validationDialog = document.createElement("dialog"); validationDialog.className = "goe-story-validation-dialog";
    validationDialog.innerHTML = '<header><h2>ストーリーデータの検証</h2><button type="button" data-validation-close>閉じる</button></header><div data-validation-results></div>';
    root.append(validationDialog); validationDialog.querySelector("[data-validation-close]").addEventListener("click", () => validationDialog.close());
    validationDialog.querySelector("[data-validation-results]").addEventListener("click", event => { const target = event.target.closest("[data-validation-message]"); if (target) { validationDialog.close(); jumpToValidationIssue(target.dataset.validationMessage); } });
    const assetTarget = $("[data-story-asset-target]");
    if (assetTarget && ![...assetTarget.options].some(option => option.value === "newObject")) assetTarget.add(new Option("新しい画像を追加", "newObject"));
    if (assetTarget && ![...assetTarget.options].some(option => option.value === "portrait")) assetTarget.add(new Option("選択中の会話立ち絵", "portrait"));
    const fitStage = (stage, image) => {
      if (!image?.naturalWidth || !image?.naturalHeight) return;
      const ratio = image.naturalWidth / image.naturalHeight, maxWidth = Math.max(220, canvasHost.clientWidth - 18), maxHeight = Math.max(150, window.innerHeight * 0.68);
      const width = Math.min(maxWidth, maxHeight * ratio);
      stage.style.width = `${width}px`; stage.style.height = `${width / ratio}px`; stage.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
    };
    window.addEventListener("resize", () => { const stage = canvasHost.querySelector(".goe-story-stage"); fitStage(stage, stage?.querySelector(":scope > img")); });
    const setStatus = (message, error = false) => { status.textContent = message; status.classList.toggle("is-error", error); };
    const refreshSourceLabel = () => { sourceLabel.textContent = working ? `編集対象：${source}${dirty ? "（未保存の変更あり）" : ""}` : "編集対象：未読込"; };
    const autosaveStatus = document.createElement("span"); autosaveStatus.textContent = "自動保存：待機中"; autosaveStatus.className = "goe-story-autosave-status"; sourceLabel.after(autosaveStatus);
    const showAutosaveStatus = text => { autosaveStatus.textContent = `自動保存：${text}`; };
    function writeDraftNow() {
      if (!working || !dirty) return false;
      try {
        const savedAt = Date.now(), draft = { version: 1, source, baseFingerprint: sourceFingerprint, savedAt, data: clone(working) };
        window.localStorage.setItem(storyDraftKey(source, sourceFingerprint), JSON.stringify(draft));
        showAutosaveStatus(new Date(savedAt).toLocaleString()); return true;
      } catch (error) { showAutosaveStatus("失敗（容量またはブラウザー設定）"); setStatus(`自動保存できません。JSONを手動出力してください。${error.message}`, true); return false; }
    }
    let autosaveTimer = null;
    const scheduleDraftSave = () => { if (!working || !dirty) return; if (autosaveTimer) clearTimeout(autosaveTimer); showAutosaveStatus("保存中…"); autosaveTimer = setTimeout(() => { autosaveTimer = null; writeDraftNow(); }, 700); };
    window.setInterval(() => { if (working && dirty) writeDraftNow(); }, 10000);
    const scene = () => working?.scenes.find(entry => entry.id === selectedId) ?? null;
    const markDirty = () => { dirty = true; refreshSourceLabel(); scheduleDraftSave(); };
    const replaceData = mutate => {
      if (!working) return;
      if (dialoguePreviewTimer) clearInterval(dialoguePreviewTimer); dialoguePreviewTimer = null;
      undoStack.push(serialize(working)); if (undoStack.length > 40) undoStack.shift(); redoStack = [];
      mutate(); markDirty(); render();
    };
    const selectedObject = () => scene()?.objects?.find(item => item.id === selectedItem?.id) ?? null;
    const selectedHotspot = () => scene()?.hotspots?.find(item => item.id === selectedItem?.id) ?? null;
    const isSelected = (kind, id) => selectedItems.some(entry => entry.kind === kind && entry.id === id);
    const clearItemSelection = () => { selectedItem = null; selectedItems = []; };
    const selectItem = target => { selectedItem = target; selectedItems = target ? [{ ...target }] : []; };
    function toggleItemSelection(target) {
      const index = selectedItems.findIndex(entry => entry.kind === target.kind && entry.id === target.id);
      if (index >= 0) selectedItems.splice(index, 1); else selectedItems.push({ ...target });
      selectedItem = selectedItems.at(-1) ?? null;
    }
    const nextItemId = prefix => uniqueId(prefix, new Set([...(scene()?.objects ?? []), ...(scene()?.hotspots ?? [])].map(item => item.id)));
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const button = (text, fn, className = "") => { const node = el("button", text, className); node.type = "button"; node.addEventListener("click", fn); return node; };
    const inputField = (labelText, value, update, type = "text", attrs = {}) => {
      const label = el("label", labelText, "goe-story-field"), input = document.createElement("input"); input.type = type; input.value = value ?? "";
      for (const [key, val] of Object.entries(attrs)) input.setAttribute(key, String(val));
        input.addEventListener("change", () => update(type === "number" ? Number(input.value) : input.value, input)); label.append(input); return label;
    };
    const selectField = (labelText, value, options, update) => {
      const label = el("label", labelText, "goe-story-field"), select = document.createElement("select");
      for (const [key, text] of options) { const option = el("option", text); option.value = key; select.append(option); }
      select.value = value ?? ""; select.addEventListener("change", () => update(select.value)); label.append(select); return label;
    };
    const assetPane = $ ("[data-story-assets]");
    const assetTargetLabel = assetPane?.previousElementSibling;
    const assetHeading = assetTargetLabel?.previousElementSibling;
    const assetDetails = document.createElement("details"); assetDetails.className = "goe-story-asset-details";
    const assetSummary = el("summary", "素材ライブラリ（クリックして開く）");
    if (assetPane && assetHeading?.tagName === "H2") { assetHeading.replaceWith(assetDetails); assetDetails.append(assetSummary, assetTargetLabel, assetPane); }
    const sceneActions = el("div", undefined, "goe-story-actions goe-story-scene-actions");
    sceneList.before(sceneActions);
    function openAssets(target, kind = "all") {
      if (editorTab !== "scenes") setEditorTab("scenes");
      if (target === "newObject") clearItemSelection();
      openAssetPicker(target, kind);
    }
    function openAssetPicker(target, kind = "all", objectIndex = -1) {
      assetPickerTarget = { target, kind, dialogueId: currentDialogue()?.id ?? "", lineIndex: selectedLineIndex, objectIndex };
      const notice = assetPickerDialog.querySelector("[data-story-asset-error]"); if (notice) { notice.hidden = true; notice.textContent = ""; }
      renderAssetPanel($("[data-story-modal-assets]"));
      const usage = assetPickerDialog.querySelector("[data-story-asset-kind]");
      if (usage) { usage.value = kind; usage.dispatchEvent(new Event("change")); }
      if (!assetPickerDialog.open) assetPickerDialog.showModal();
      if (!assets.length) setStatus("素材一覧が空です。モーダル内の「素材フォルダーを選択・再読込」から一度選んでください。");
    }
    const actionBar = el("div", undefined, "goe-story-quick-toolbar");
    actionBar.setAttribute("aria-label", "シーン編集ツール");
    const addSceneButton = button("＋ シーン", createScene);
    const backgroundButton = button("背景", () => openAssets("background", "background"));
    const personButton = button("人物画像", () => openAssets("newObject", "person"));
    const geneButton = button("GENE", addGene);
    const imageButton = button("画像", () => openAssets("newObject", "all"));
    const buttonAreaButton = button("ボタン", () => createHotspot("button"));
    const clickAreaButton = button("クリック領域", () => createHotspot("transparent"));
    const shortcutButton = button("イベントショートカット", openEventShortcut);
    const multiSelectButton = button("複数選択", () => { multiSelectMode = !multiSelectMode; updateActionBar(); setStatus(multiSelectMode ? "複数選択中です。対象をタップして選択し、完了後にもう一度押して配置をまとめて動かします。" : "複数選択を終了しました。選択中の配置をまとめて動かせます。"); });
    const undoButton = button("元に戻す", undo), redoButton = button("やり直す", redoAction);
    actionBar.append(addSceneButton, backgroundButton, personButton, geneButton, imageButton, buttonAreaButton, clickAreaButton, shortcutButton, multiSelectButton, undoButton, redoButton);
    editorTabs.before(actionBar);
    function updateActionBar() {
      buttonAreaButton.textContent = hotspotCreationArmed && hotspotDisplayPending === "button" ? "キャンバスをドラッグしてボタン" : "ボタン";
      clickAreaButton.textContent = hotspotCreationArmed && hotspotDisplayPending === "transparent" ? "キャンバスをドラッグして領域" : "クリック領域";
      multiSelectButton.classList.toggle("is-active", multiSelectMode); multiSelectButton.setAttribute("aria-pressed", String(multiSelectMode));
      for (const control of [backgroundButton, personButton, geneButton, imageButton, buttonAreaButton, clickAreaButton, shortcutButton, multiSelectButton, undoButton, redoButton]) control.disabled = !working || (control === undoButton && !undoStack.length) || (control === redoButton && !redoStack.length) || ([buttonAreaButton, clickAreaButton, shortcutButton, multiSelectButton].includes(control) && mode !== "edit");
      addSceneButton.disabled = !working;
    }
    function openEventShortcut() {
      if (!working || !scene() || mode !== "edit") return;
      const choice = window.prompt("作成するショートカットを入力してください：\n1：MAP移動\n2：シーン移動\n3：調査・説明文", "2");
      if (choice === null) return;
      if (!["1", "2", "3"].includes(choice)) return setStatus("1、2、3のいずれかを選んでください。", true);
      const display = window.prompt("表示形式を入力してください：\nbutton：通常ボタン\ntransparent：透明領域", "button");
      if (display === null) return;
      if (display !== "button" && display !== "transparent") return setStatus("buttonまたはtransparentを入力してください。", true);
      let destination = "", text = "", description = "";
      if (choice === "1") {
        if (!scene().facilities?.map && !scene().map) return setStatus("このシーンには所属棟MAPへの接続設定がありません。", true);
        text = window.prompt("ボタンに表示する文字", "フロアMAP");
      } else if (choice === "2") {
        const query = window.prompt(`移動先シーン名またはIDを入力してください：\n${working.scenes.map(entry => `${entry.name || entry.id} (${entry.id})`).join("\n")}`, "");
        if (query === null) return;
        const target = working.scenes.find(entry => entry.id === query.trim() || (entry.name || "") === query.trim());
        if (!target) return setStatus("該当するシーンがありません。シーン名またはIDを確認してください。", true);
        destination = target.id; text = window.prompt("ボタンに表示する文字", target.name || "移動");
      } else {
        description = window.prompt("表示する調査・説明文を入力してください。", "");
        if (description === null) return;
        if (!description.trim()) return setStatus("表示する調査・説明文を入力してください。", true);
      }
      if (text === null) return;
      const id = nextItemId("hotspot");
      try { replaceData(() => {
        const current = scene(); current.hotspots ??= [];
        const item = { id, label: choice === "3" ? (display === "button" ? "調べる" : "調査") : text || "移動", display, ...(display === "button" ? { text: choice === "3" ? "調べる" : text || "移動" } : {}), x: .38, y: .42, width: .24, height: .12 };
        if (choice === "1") item.map = "floor";
        else if (choice === "2") item.to = destination;
        current.hotspots.push(item);
        if (choice === "3") createInvestigationDialogue(working, selectedId, "hotspot", id, description);
      }); } catch (error) { return setStatus(error.message, true); }
      selectItem({ kind: "hotspot", id }); render();
      setStatus(choice === "3" ? "調査・説明文とクリックイベントを作成しました。会話・脚本タブで文章やページを編集できます。Ctrl+Zでまとめて取り消せます。" : "ショートカットを作成しました。キャンバスで位置とサイズを調整できます。Ctrl+Zでまとめて取り消せます。");
    }
    updateActionBar();
    function renderList() {
      sceneList.replaceChildren(); if (!working) return;
      const metadata = ensureEditorMetadata(working), query = search.value.trim().toLocaleLowerCase();
      const folderMatches = folderId => working.scenes.some(item => sceneFolderId(working, item.id) === folderId && `${item.id} ${item.name ?? ""}`.toLocaleLowerCase().includes(query)) || metadata.sceneFolders.some(folder => folder.parentId === folderId && folderMatches(folder.id));
      const addDragTarget = (node, kind, id, onDrop) => {
        node.draggable = true;
        node.addEventListener("dragstart", event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", `${kind}:${id}`); node.classList.add("is-dragging"); });
        node.addEventListener("dragend", () => node.classList.remove("is-dragging"));
        node.addEventListener("dragover", event => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; node.classList.add("is-drop-target"); });
        node.addEventListener("dragleave", () => node.classList.remove("is-drop-target"));
        node.addEventListener("drop", event => { event.preventDefault(); event.stopPropagation(); node.classList.remove("is-drop-target"); onDrop(event.dataTransfer.getData("text/plain")); });
      };
      const renderScene = (entry, folderId, depth, host = sceneList) => {
        if (query && !`${entry.id} ${entry.name ?? ""}`.toLocaleLowerCase().includes(query)) return;
        const selectScene = () => { selectedId = entry.id; selectedFolderId = folderId; folderFocused = false; clearItemSelection(); hotspotCreationArmed = false; render(); };
        const b = button("", selectScene, "goe-story-scene-card");
        let pointerStart = null, dragged = false;
        b.addEventListener("pointerdown", event => { if (event.button === 0) { pointerStart = { x: event.clientX, y: event.clientY }; dragged = false; } });
        b.addEventListener("pointerup", event => {
          if (!pointerStart) return;
          const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 8;
          const shouldSelect = !dragged && !moved;
          pointerStart = null; dragged = false;
          if (shouldSelect) selectScene();
        });
        b.style.marginInlineStart = `${Math.min(depth, 8) * 12}px`;
        addDragTarget(b, "scene", entry.id, source => {
          const [kind, id] = source.split(":", 2);
          if (kind === "scene" && id !== entry.id) { selectedFolderId = folderId; folderFocused = false; replaceData(() => moveSceneBefore(working, id, entry.id)); }
          else if (kind === "folder" && id !== folderId) setStatus("フォルダーは別のフォルダー行へドロップして移動してください。", true);
        });
        b.addEventListener("dragstart", () => { dragged = true; });
        const thumb = el("span", undefined, "goe-story-scene-thumb");
        if (entry.background) { const image = document.createElement("img"); image.src = entry.background; image.alt = ""; image.loading = "lazy"; image.addEventListener("error", () => image.remove()); thumb.append(image); }
        else thumb.append(el("span", "背景未設定", "goe-story-scene-thumb-empty"));
        const labels = el("span", undefined, "goe-story-scene-labels"); labels.append(el("strong", entry.name || "名称未設定"), el("small", entry.id)); b.append(thumb, labels);
        b.classList.toggle("is-active", entry.id === selectedId && selectedFolderId === folderId); host.append(b);
      };
      const renderFolder = (folder, depth = 0, host = sceneList) => {
        if (query && !folderMatches(folder.id)) return;
        const row = el("div", undefined, "goe-story-folder-row"); row.style.marginInlineStart = `${Math.min(depth, 8) * 12}px`;
        const open = query ? true : !collapsedFolderIds.has(folder.id);
        const toggle = button(`${open ? "▾" : "▸"}　📁 ${folder.name}`, () => { selectedFolderId = folder.id; folderFocused = true; if (collapsedFolderIds.has(folder.id)) collapsedFolderIds.delete(folder.id); else collapsedFolderIds.add(folder.id); render(); }, "goe-story-folder-card");
        toggle.title = `フォルダー：${folder.name}`; toggle.classList.toggle("is-active", selectedFolderId === folder.id);
        addDragTarget(toggle, "folder", folder.id, source => {
          const [kind, id] = source.split(":", 2); if (kind === "scene") { selectedFolderId = folder.id; folderFocused = true; if (sceneFolderId(working, id) !== folder.id) replaceData(() => moveSceneToFolder(working, id, folder.id)); else render(); }
          else if (kind === "folder" && id !== folder.id) {
            const dragged = editorFolder(working, id);
            if (!dragged) return;
            try {
              selectedFolderId = id; folderFocused = true;
              if ((dragged.parentId ?? null) === (folder.parentId ?? null)) replaceData(() => reorderSceneFolder(working, id, folder.id));
              else replaceData(() => moveSceneFolder(working, id, folder.id));
              } catch (error) { undoStack.pop(); setStatus(error.message, true); }
          }
        });
        row.append(toggle);
        if (open) {
          const children = el("div", undefined, "goe-story-folder-children");
          for (const child of metadata.sceneFolders.filter(item => item.parentId === folder.id).sort((a, b) => a.order - b.order)) renderFolder(child, depth + 1, children);
          for (const entry of working.scenes.filter(item => sceneFolderId(working, item.id) === folder.id)) renderScene(entry, folder.id, depth + 1, children);
          row.append(children);
        }
        host.append(row);
      };
      for (const folder of metadata.sceneFolders.filter(item => item.parentId == null).sort((a, b) => a.order - b.order)) renderFolder(folder);
      const rootGroup = el("div", undefined, "goe-story-root-scenes");
      const rootLabel = el("strong", "📁 ルート（未分類）", "goe-story-root-label"); rootGroup.append(rootLabel);
      addDragTarget(rootLabel, "root", "root", source => {
        const [kind, id] = source.split(":", 2);
        if (kind === "scene" && sceneFolderId(working, id)) { selectedFolderId = null; folderFocused = false; replaceData(() => moveSceneToFolder(working, id, null)); }
        else if (kind === "folder") { try { selectedFolderId = id; folderFocused = true; replaceData(() => moveSceneFolderToRoot(working, id)); } catch (error) { undoStack.pop(); setStatus(error.message, true); } }
      });
      rootLabel.draggable = false;
      for (const entry of working.scenes.filter(item => !sceneFolderId(working, item.id))) renderScene(entry, null, 0, rootGroup);
      if (!query || rootGroup.children.length > 1) sceneList.append(rootGroup);
      if (query && !sceneList.children.length) sceneList.append(el("p", "一致するシーンがありません。"));
    }
    function reorderScene(sourceId, targetId) {
      if (!working || !sourceId || sourceId === targetId) return;
      if (!working.scenes.some(entry => entry.id === sourceId) || !working.scenes.some(entry => entry.id === targetId)) return;
      replaceData(() => { working.scenes = reorderScenes(working.scenes, sourceId, targetId); });
      setStatus("シーンの表示順を変更しました。開始シーンと参照先は変更していません。");
    }
    function getCharacterRows() { try { return typeof db !== "undefined" && Array.isArray(db.character?.rows) ? db.character.rows : []; } catch { return []; } }
    function getTableRows(name) { try { return typeof db !== "undefined" && Array.isArray(db[name]?.rows) ? db[name].rows : []; } catch { return []; } }
    function characterImage(id, gif = false) { return `./asset/${gif ? "characterGIF" : "character"}/${id}.${gif ? "gif" : "webp"}`; }
    function setupSceneActions(toolbar) {
      const folder = folderFocused && selectedFolderId ? editorFolder(working, selectedFolderId) : null;
      if (folder) toolbar.append(button("＋ ルートフォルダー", () => createFolder(null)), button("＋ サブフォルダー", () => createFolder(folder.id)), button("名前変更", () => renameFolder(folder.id)), button("フォルダー削除", () => removeFolder(folder.id)));
      else {
        toolbar.append(button("＋ フォルダー", () => createFolder(null)));
        if (scene()) toolbar.append(button("シーン複製", duplicateScene), button("シーン削除", deleteScene), button("開始シーンにする", () => replaceData(() => { working.start = selectedId; })));
      }
    }
    function createFolder(parentId = null) {
      if (!working) return;
      const name = window.prompt(parentId ? "サブフォルダー名" : "フォルダー名", "新しいフォルダー"); if (name === null) return;
      let id;
      replaceData(() => { id = createSceneFolder(working, name, parentId); });
      selectedFolderId = id; folderFocused = true; if (parentId) collapsedFolderIds.delete(parentId); collapsedFolderIds.delete(id); render();
    }
    function renameFolder(folderId) {
      const folder = editorFolder(working, folderId); if (!folder) return;
      const name = window.prompt("フォルダー名", folder.name); if (name === null) return;
      replaceData(() => renameSceneFolder(working, folderId, name)); selectedFolderId = folderId; folderFocused = true; render();
    }
    function removeFolder(folderId) {
      const folder = editorFolder(working, folderId); if (!folder) return;
      const allFolders = ensureEditorMetadata(working).sceneFolders, descendants = new Set([folderId]);
      let found = true; while (found) { found = false; for (const item of allFolders) if (item.parentId && descendants.has(item.parentId) && !descendants.has(item.id)) { descendants.add(item.id); found = true; } }
      const nestedCount = descendants.size - 1;
      const sceneCount = working.scenes.filter(item => descendants.has(sceneFolderId(working, item.id))).length;
      if (!window.confirm(`「${folder.name}」を削除しますか？中のシーン ${sceneCount} 件とサブフォルダー ${nestedCount} 件は親フォルダーへ移動します。シーン自体は削除されません。`)) return;
      const parentId = folder.parentId ?? null;
      replaceData(() => deleteSceneFolder(working, folderId)); for (const id of descendants) collapsedFolderIds.delete(id); selectedFolderId = parentId; folderFocused = parentId !== null; render();
      setStatus(`フォルダーを削除しました。シーン ${sceneCount} 件とサブフォルダー ${nestedCount} 件は保持して移動しました。`);
    }
    function createScene() {
      if (!working) return;
      const name = window.prompt("シーン名を入力してください。", "新しいシーン"); if (name === null) return;
      const id = uniqueId("scene_new", new Set(working.scenes.map(item => item.id)));
      const folderId = selectedFolderId && editorFolder(working, selectedFolderId) ? selectedFolderId : sceneFolderId(working, selectedId);
      replaceData(() => { working.scenes.push({ id, name: name || id, background: scene()?.background ?? "", hint: "", hotspots: [], objects: [] }); if (folderId) moveSceneToFolder(working, id, folderId); }); selectedId = id; selectedFolderId = folderId; folderFocused = false; if (folderId) collapsedFolderIds.delete(folderId); clearItemSelection(); render();
    }
    function duplicateScene() {
      const current = scene(); if (!current) return;
      const name = window.prompt("複製シーン名を入力してください。", `${current.name || current.id}（複製）`); if (name === null) return;
      const id = uniqueId(`${current.id}_copy`, new Set(working.scenes.map(item => item.id)));
      const copy = clone(current); copy.id = id; copy.name = name || id;
      const warnings = [];
      if (copy.onEnter) warnings.push(`進入イベント ${copy.onEnter}`);
      if ((copy.objects ?? []).some(item => item.event)) warnings.push("オブジェクトのクリックイベント");
      if ((copy.hotspots ?? []).some(item => item.event)) warnings.push("領域のイベント");
      if (copy.back || (copy.hotspots ?? []).some(item => item.to)) warnings.push("戻り先・移動先シーン");
      const folderId = sceneFolderId(working, current.id);
      replaceData(() => { working.scenes.splice(working.scenes.indexOf(current) + 1, 0, copy); if (folderId) moveSceneToFolder(working, id, folderId); }); selectedId = id; selectedFolderId = folderId; folderFocused = false; if (folderId) collapsedFolderIds.delete(folderId); clearItemSelection(); render();
      setStatus(warnings.length ? `シーンを複製しました。${warnings.join("、")}は元シーンと共有されています。参照を確認してください。` : "シーンを複製しました。参照設定は複製元の値を保っています。");
    }
    function deleteScene() {
      const current = scene(); if (!current) return;
      const refs = sceneReferences(working, current.id); if (refs.length) return setStatus(`削除できません。参照元：${refs.join("、")}`, true);
      if (!window.confirm(`シーン「${current.name || current.id}」を削除しますか？関連イベントは削除しません。`)) return;
      replaceData(() => { working.scenes.splice(working.scenes.indexOf(current), 1); delete ensureEditorMetadata(working).sceneFolderById[current.id]; }); selectedId = working.scenes[0]?.id ?? ""; selectedFolderId = sceneFolderId(working, selectedId); folderFocused = false; clearItemSelection(); render();
    }
    function renderSceneControls(panel, current) {
      panel.append(inputField("シーン名", current.name, value => replaceData(() => { current.name = value; })));
      const advanced = el("details", undefined, "goe-story-advanced"); advanced.append(el("summary", "詳細設定"));
      advanced.append(inputField("シーンID（自動生成・変更不可）", current.id, () => {}, "text", { readonly: "readonly" }),
        inputField("背景画像パス", current.background, value => replaceData(() => { current.background = value; }), "text", { placeholder: "素材ライブラリから選べます" }),
        inputField("ヒント", current.hint ?? "", value => replaceData(() => { current.hint = value; }), "text"));
      panel.append(advanced);
      const hint = el("p", `オブジェクト ${current.objects?.length ?? 0} 件 / 領域 ${current.hotspots?.length ?? 0} 件 / 関連イベント ${relatedEventIds(working, current).size} 件`); panel.append(hint);
    }
    function renderCanvas() {
      canvasHost.replaceChildren(); const current = scene(); if (!current) return;
      canvasHost.classList.toggle("is-preview", mode === "preview");
      const stage = el("div", undefined, "goe-story-stage"); stage.dataset.mode = mode;
      const image = document.createElement("img"); image.alt = `背景：${current.name || current.id}`; image.draggable = false; image.src = current.background || "";
      image.addEventListener("load", () => fitStage(stage, image));
      image.addEventListener("error", () => setStatus(`画像を表示できません。パスを確認してください：${current.background || "未設定"}`, true)); stage.append(image);
      if (mode === "preview") {
        const environment = el("div", undefined, "goe-story-preview-environment"); environment.setAttribute("aria-hidden", "true");
        const states = previewEnvironmentStates.get(current.id) ?? {};
        for (const effect of ["fog", "light", "fade", "flash"]) {
          const state = states[effect]; if (!state) continue;
          const layer = el("div", undefined, `goe-story-preview-effect is-${effect}`);
          layer.style.opacity = String(state.active ? state.intensity : 0); layer.style.transitionDuration = `${state.fadeMs ?? 0}ms`;
          if (effect === "fog") layer.style.background = `radial-gradient(ellipse at 55% 55%, rgba(220,235,240,${.45 * state.intensity}), rgba(205,220,230,${.18 * state.intensity}))`;
          else if (effect === "light") layer.style.background = `rgba(0,0,0,${.72 * state.intensity})`;
          else if (effect === "fade") layer.style.background = `rgba(0,0,0,${state.intensity})`;
          else layer.style.background = `rgba(255,255,245,${state.intensity})`;
          environment.append(layer);
        }
        stage.append(environment);
      }
      for (const item of current.objects ?? []) {
        const runtimeItem = mode === "preview" ? { ...item, ...(previewObjectStates.get(`${current.id}:${item.id}`) ?? {}) } : item;
        const visual = el("div", undefined, `goe-story-placement ${item.type === "gene" ? "is-gene" : "is-object"}`); visual.dataset.itemId = item.id;
        visual.hidden = mode === "preview" && (runtimeItem.visible === false || !matchesPreviewCondition(runtimeItem.visibleIf));
        visual.classList.toggle("is-condition-disabled", mode === "preview" && (!runtimeItem.clickable || runtimeItem.opacity === 0 || !matchesPreviewCondition(runtimeItem.enabledIf) || !runtimeItem.event));
        visual.classList.toggle("has-story-event", mode === "preview" && !!runtimeItem.clickable && !!runtimeItem.event);
        Object.assign(visual.style, { left: `${Number(runtimeItem.x) * 100}%`, top: `${Number(runtimeItem.y) * 100}%`, width: `${Number(runtimeItem.width ?? 0.12) * 100}%`, zIndex: String(runtimeItem.layer ?? 1), opacity: String(runtimeItem.opacity ?? 1), transform: `${runtimeItem.anchor === "center" ? "translate(-50%,-50%)" : runtimeItem.anchor === "top-left" ? "" : "translate(-50%,-100%)"}` });
        const assetPath = runtimeItem.image ?? (runtimeItem.characterId ? characterImage(runtimeItem.characterId, runtimeItem.imageMode === "gif") : "");
        const img = document.createElement("img"); img.alt = ""; img.draggable = false; img.src = assetUrls.get(assetPath) ?? assetPath; img.style.transform = runtimeItem.flipX ? "scaleX(-1)" : ""; img.addEventListener("error", () => { if (item.type === "gene" && !runtimeItem.image && runtimeItem.characterId && img.src.endsWith(".webp")) { img.src = `./asset/character/${runtimeItem.characterId}.png`; return; } if (assetPath) visual.classList.add("image-missing"); }); visual.append(img);
        const label = el("span", item.label || getCharacterRows().find(row => row.character_id === item.characterId)?.name || item.id, "goe-story-placement-label"); visual.append(label);
        if (mode === "edit") {
          visual.classList.toggle("is-selected", isSelected("object", item.id));
          const handle = el("i", undefined, "goe-story-resize"); visual.append(handle);
          visual.addEventListener("pointerdown", event => startDrag(event, "object", item, stage, handle));
          visual.addEventListener("click", event => { event.stopPropagation(); if (suppressNextClick) { suppressNextClick = false; render(); return; } selectItem({ kind: "object", id: item.id }); render(); });
        } else if (runtimeItem.clickable && runtimeItem.event) visual.addEventListener("click", () => {
          if (!matchesPreviewCondition(runtimeItem.enabledIf)) { notePreviewConditionFailure(runtimeItem); return; }
          void runPreviewEvent(runtimeItem.event);
        });
        stage.append(visual);
      }
      if (mode === "edit") for (const spot of current.hotspots ?? []) {
        const area = el("div", spot.display === "button" ? spot.text || "テキスト未設定" : spot.label || spot.id, "goe-story-hotspot-edit"); area.dataset.itemId = spot.id;
        area.classList.toggle("is-button", spot.display === "button");
        Object.assign(area.style, { left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${spot.width * 100}%`, height: `${spot.height * 100}%` });
        area.classList.toggle("is-selected", isSelected("hotspot", spot.id));
        const handle = el("i", undefined, "goe-story-resize"); area.append(handle); area.addEventListener("pointerdown", event => startDrag(event, "hotspot", spot, stage, handle));
        area.addEventListener("click", event => { event.stopPropagation(); if (suppressNextClick) { suppressNextClick = false; render(); return; } selectItem({ kind: "hotspot", id: spot.id }); render(); }); stage.append(area);
      }
      else for (const spot of current.hotspots ?? []) {
        if (!matchesPreviewCondition(spot.visibleIf)) continue;
        const isButton = spot.display === "button";
        const previewButton = el("div", isButton ? spot.text || "テキスト未設定" : "透明領域", `goe-story-hotspot-preview${isButton ? "" : " is-transparent-area"}`);
        previewButton.setAttribute("role", "button"); previewButton.setAttribute("aria-label", spot.text || spot.label || spot.id);
        const enabled = matchesPreviewCondition(spot.enabledIf); previewButton.classList.toggle("is-condition-disabled", !enabled);
        previewButton.title = spot.map === "floor" ? "所属棟フロアMAPを開く" : spot.event ? `イベント ${spot.event} を実行` : `シーン ${spot.to ?? "未設定"} へ移動`;
        Object.assign(previewButton.style, { left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${spot.width * 100}%`, height: `${spot.height * 100}%` });
        previewButton.addEventListener("click", () => { if (!enabled) { notePreviewConditionFailure(spot); return; } if (spot.map === "floor") return setStatus("フロアMAPはGOE内プレビューでは表示できません。", true); if (spot.event) void runPreviewEvent(spot.event); else if (spot.to && previewEngine) void previewEngine.run({ to: spot.to }); });
        stage.append(previewButton);
      }
      stage.addEventListener("pointerdown", event => { if (mode === "edit" && hotspotCreationArmed && (event.target === stage || event.target === image)) { drag = { creating: true, startX: event.clientX, startY: event.clientY, rect: stage.getBoundingClientRect() }; stage.setPointerCapture(event.pointerId); } });
      stage.addEventListener("pointermove", event => updateDrag(event, stage));
      stage.addEventListener("pointerup", event => finishDrag(event, stage));
      canvasHost.append(stage);
    }
    function previewSnapshot() { try { return previewEngine?.snapshot() ?? null; } catch { return null; } }
    function syncPreviewState() {
      const state = previewSnapshot(); if (!state) return;
      previewFlags = new Set(state.flags ?? []);
      if (state.sceneId && working?.scenes.some(entry => entry.id === state.sceneId)) selectedId = state.sceneId;
      renderCanvas(); renderDetails();
    }
    function addPreviewLog(text) { previewEventHistory.push(`${new Date().toLocaleTimeString()} ${text}`); if (previewEventHistory.length > 40) previewEventHistory.shift(); }
    function showRuntimeDialogue(lines) {
      const stage = canvasHost.querySelector(".goe-story-stage");
      if (!stage) return Promise.reject(new Error("プレビュー画面がありません。"));
      return new Promise((resolve, reject) => {
        let index = 0, settled = false, advanceTimer = null;
        const layer = el("div", undefined, "goe-story-runtime-dialogue"); layer.setAttribute("role", "dialog"); layer.setAttribute("aria-modal", "true");
        const finish = aborted => { if (settled) return; settled = true; clearTimeout(advanceTimer); layer.remove(); previewDialogueCleanup = null; previewDialogueNavigate = null; aborted ? reject(new DOMException("Preview stopped", "AbortError")) : resolve(); };
        const advance = direction => {
          if (settled) return;
          if (direction < 0) index = Math.max(0, index - 1);
          else if (index + 1 >= lines.length) return finish(false);
          else index++;
          paint();
        };
        const toggleAutoPlay = () => { previewAutoPlay = !previewAutoPlay; paint(); };
        const paint = () => {
          clearTimeout(advanceTimer);
          layer.replaceChildren();
          const line = lines[index] ?? { speaker: "", text: "" };
          if (line.background) { const background = document.createElement("img"); background.className = "goe-story-runtime-dialogue-background"; background.src = line.background; background.alt = ""; layer.append(background); }
          const pageObjects = [...(Array.isArray(line.objects) ? line.objects : [])];
          pageObjects.filter(item => item?.visible !== false && typeof item.image === "string").forEach((item, order) => {
            const image = document.createElement("img"); image.className = "goe-story-runtime-dialogue-object"; image.src = item.image; image.alt = item.label || "";
            Object.assign(image.style, { left: `${clamp(Number(item.x ?? 0.5), 0, 1) * 100}%`, top: `${clamp(Number(item.y ?? 1), 0, 1) * 100}%`, width: `${clamp(Number(item.width ?? 0.25), 0.01, 1) * 100}%`, zIndex: String(Math.max(1, Math.min(999, Number(item.layer ?? order + 1)))), opacity: String(clamp(Number(item.opacity ?? 1), 0, 1)) });
            if (item.anchor === "bottom-center") image.style.transform = "translate(-50%, -100%)"; else if (item.anchor === "center") image.style.transform = "translate(-50%, -50%)";
            if (item.flipX) image.style.scale = "-1 1";
            layer.append(image);
          });
          if (line.portrait && line.speakerVisible !== false) { const portrait = document.createElement("img"); portrait.className = "goe-story-runtime-dialogue-portrait"; portrait.src = line.portrait; portrait.alt = line.speaker || ""; layer.append(portrait); }
          const box = el("div", undefined, "goe-story-runtime-dialogue-box");
          if (line.speaker && line.speakerVisible !== false) box.append(el("strong", line.speaker));
          const textbox = line.textbox && typeof line.textbox === "object" ? line.textbox : {};
          const textboxVisible = textbox.visible !== false;
          box.hidden = !textboxVisible;
          Object.assign(box.style, { left: `${clamp(Number(textbox.x ?? 0.03), 0, 1) * 100}%`, top: `${clamp(Number(textbox.y ?? 0.72), 0, 1) * 100}%`, width: `${clamp(Number(textbox.width ?? 0.94), 0.1, 1) * 100}%`, ...(Number.isFinite(textbox.height) ? { height: `${clamp(textbox.height, 0.08, 1) * 100}%` } : {}) });
          if (textboxVisible) box.append(el("span", line.text || ""));
          const next = button("▷", () => advance(1), "goe-story-runtime-dialogue-next");
          next.setAttribute("aria-label", index + 1 >= lines.length ? "会話を閉じる" : "次のページ"); if (textboxVisible) box.append(next); layer.append(box);
          const controls = el("nav", undefined, "goe-story-runtime-preview-controls"); controls.setAttribute("aria-label", "プレビュー操作");
          controls.append(button("◀ 前へ", () => advance(-1)), el("span", `${index + 1} / ${lines.length}`, "goe-story-runtime-page-count"), button(previewAutoPlay ? "⏸ 一時停止" : "▶ 自動再生", toggleAutoPlay), button("次へ ▶", () => advance(1)), button("終了", stopStoryPreview));
          layer.append(controls); stage.append(layer);
          layer.onclick = event => { if (event.target.closest("button")) return; advance(1); };
          if (previewAutoPlay) advanceTimer = setTimeout(() => advance(1), 3200);
          if (textboxVisible) next.focus();
        };
        previewDialogueNavigate = advance; previewDialogueCleanup = () => finish(true); paint();
      });
    }
    function notePreviewConditionFailure(item) {
      const event = item.event && working.events?.find(entry => entry.id === item.event);
      const reason = item.enabledIf && !matchesPreviewCondition(item.enabledIf) ? "操作可能条件が不成立" : event?.when && previewEngine && !previewEngine.matches(event.when) ? "イベント実行条件が不成立" : "この領域は現在操作できません";
      addPreviewLog(`${item.label || item.text || item.id}: ${reason}`); renderDetails();
    }
    async function runPreviewEvent(eventId) {
      const event = working?.events?.find(entry => entry.id === eventId);
      if (!previewEngine || !event) return setStatus(`イベントをプレビューできません：${eventId}`, true);
      if (previewEngine.busy) { addPreviewLog(`入力を無視：${eventLabel(event)}（イベント実行中）`); renderDetails(); return; }
      if (!previewEngine.available(eventId)) {
        const why = event.when && !previewEngine.matches(event.when) ? "イベント実行条件が不成立" : "イベントは現在実行できません（別シーン所属、実行中、または一度だけ実行済み）";
        addPreviewLog(`${eventLabel(event)}: ${why}`); setStatus(why, true); renderDetails(); return;
      }
      addPreviewLog(`開始：${eventLabel(event)}`); renderDetails();
      await previewEngine.run({ event: eventId });
      const state = previewSnapshot(); if (state) addPreviewLog(`終了：${eventLabel(event)}${state.completedEvents?.includes(eventId) ? "（完了）" : "（未完了／エラーを確認）"}`);
      syncPreviewState();
    }
    function stopStoryPreview() {
      previewDialogueCleanup?.(); previewDialogueCleanup = null;
      previewAutoPlay = false; previewDialogueNavigate = null; clearTimeout(previewAdvanceTimer); previewAdvanceTimer = null;
      for (const timer of previewEnvironmentTimers.values()) clearTimeout(timer); previewEnvironmentTimers.clear(); previewEnvironmentStates = new Map();
      previewController?.abort(); previewController = null; previewEngine = null; previewObjectStates = new Map(); previewFlags = new Set(working?.initialFlags ?? []);
      if (previewSceneBeforeRun && working?.scenes.some(entry => entry.id === previewSceneBeforeRun)) selectedId = previewSceneBeforeRun;
      previewSceneBeforeRun = ""; mode = "edit"; $("[data-story-mode]").textContent = "プレビュー"; render();
    }
    function applyPreviewEnvironment(action) {
      const sceneId = selectedId, effect = action.effect, key = `${sceneId}:${effect}`;
      const states = { ...(previewEnvironmentStates.get(sceneId) ?? {}) };
      const state = { active: action.active !== false, intensity: Number(action.intensity ?? .6), fadeMs: Number(action.fadeMs ?? 400) };
      states[effect] = state; previewEnvironmentStates.set(sceneId, states); renderCanvas();
      clearTimeout(previewEnvironmentTimers.get(key)); previewEnvironmentTimers.delete(key);
      const durationMs = Number(action.durationMs ?? 0);
      if (state.active && durationMs > 0) {
        const timer = setTimeout(() => {
          const current = { ...(previewEnvironmentStates.get(sceneId) ?? {}) };
          if (current[effect] === state) { current[effect] = { ...state, active: false, intensity: 0 }; previewEnvironmentStates.set(sceneId, current); renderCanvas(); }
          previewEnvironmentTimers.delete(key);
        }, durationMs);
        previewEnvironmentTimers.set(key, timer);
      }
      if ((action.wait === true || effect === "flash" || effect === "shake") && durationMs > 0) return waitForPreview(durationMs, previewController?.signal);
    }
    async function beginStoryPreview(sceneId) {
      if (!working || !working.scenes.some(entry => entry.id === sceneId)) return setStatus("プレビュー開始シーンがありません。", true);
      const result = validate(working, assets.length ? new Set(assets.map(asset => asset.path).filter(Boolean)) : null);
      if (result.errors.length) { setStatus(`プレビューを開始できません。整合性エラーを修正してください：${result.errors[0]}`, true); return; }
      previewDialogueCleanup?.(); previewController?.abort(); previewController = new AbortController();
      if (mode !== "preview") previewSceneBeforeRun = selectedId;
      previewAutoPlay = false; previewDialogueNavigate = null; clearTimeout(previewAdvanceTimer); previewAdvanceTimer = null;
      for (const timer of previewEnvironmentTimers.values()) clearTimeout(timer); previewEnvironmentTimers.clear(); previewEnvironmentStates = new Map();
      previewStartScene = sceneId; previewObjectStates = new Map(); previewEventHistory = []; previewFlagHistory = []; previewLastFlags = new Set(working.initialFlags ?? []); previewLastExecution = "";
      previewFlags = new Set(working.initialFlags ?? []); mode = "preview"; editorTab = "scenes"; $("[data-story-mode]").textContent = "編集モード"; hotspotCreationArmed = false; multiSelectMode = false;
      const scenes = new Map((working.scenes ?? []).map(entry => [entry.id, clone(entry)]));
      const events = new Map((working.events ?? []).map(entry => [entry.id, clone(entry)]));
      const dialogues = new Map((working.dialogues ?? []).map(entry => [entry.id, clone(entry)]));
      const battles = new Map((working.battles ?? []).map(entry => [entry.id, clone(entry)]));
      previewEngine = geneOrderStoryEvents.create({ scenes, events, dialogues, battles, flags: new Set(working.flags ?? []), initialFlags: [...(working.initialFlags ?? [])], initialDay: working.initialDay ?? 1 }, {
        dialogue: lines => showRuntimeDialogue(lines),
        object: async (target, changes, ms, reset) => {
          if (reset) previewObjectStates.delete(`${selectedId}:${target}`);
          else previewObjectStates.set(`${selectedId}:${target}`, { ...(previewObjectStates.get(`${selectedId}:${target}`) ?? {}), ...clone(changes) });
          renderCanvas(); if (ms > 0) await waitForPreview(ms, previewController.signal);
        },
        grantGene: async () => { throw new Error("GENE獲得はGOE内プレビューでは適用しません。ゲーム本編の検証用セーブで確認してください。"); },
        grantEquipment: async () => { throw new Error("装備品獲得はGOE内プレビューでは適用しません。ゲーム本編の検証用セーブで確認してください。"); },
        grantGrowth: async () => { throw new Error("研究実績・個体ポイントはGOE内プレビューでは適用しません。ゲーム本編の検証用セーブで確認してください。"); },
        unlockTraining: async () => { throw new Error("育成技術の解禁はGOE内プレビューでは適用しません。"); },
        unlockEquipmentChange: async () => { throw new Error("装備変更技術の解禁はGOE内プレビューでは適用しません。"); },
        environment: async action => { addPreviewLog(`環境演出 ${action.effect}`); return applyPreviewEnvironment(action); },
        wait: ms => waitForPreview(ms, previewController.signal),
        battle: async () => { throw new Error("戦闘はGOE内プレビューの対象外です。ゲーム本編で確認してください。"); },
        enter: async target => { selectedId = target.id; renderCanvas(); renderDetails(); },
        refresh: () => { const state = previewSnapshot(); if (!state) return; const nextFlags = new Set(state.flags ?? []); for (const id of nextFlags) if (!previewLastFlags.has(id)) previewFlagHistory.push(`${new Date().toLocaleTimeString()} ${flagDisplayName(working, id)}: ON`); for (const id of previewLastFlags) if (!nextFlags.has(id)) previewFlagHistory.push(`${new Date().toLocaleTimeString()} ${flagDisplayName(working, id)}: OFF`); previewLastFlags = nextFlags; const execution = state.execution ? `${state.execution.eventId} / 命令 ${state.execution.nextAction + 1}` : ""; if (execution && execution !== previewLastExecution) addPreviewLog(`実行中：${execution}`); previewLastExecution = execution; previewFlags = nextFlags; renderCanvas(); renderDetails(); },
        error: error => { addPreviewLog(`エラー：${error?.message || error}`); setStatus(`プレビューエラー：${error?.message || error}`, true); renderDetails(); },
        checkpoint: async () => true
      }, previewController.signal);
      previewFlags = new Set(working.initialFlags ?? []); render();
      addPreviewLog(`プレビュー開始：${working.scenes.find(entry => entry.id === sceneId)?.name || sceneId}`);
      await previewEngine.run({ to: sceneId });
      syncPreviewState();
    }
    function waitForPreview(ms, signal) {
      if (!ms || signal.aborted) return Promise.resolve();
      return new Promise((resolve, reject) => { const timer = setTimeout(done, ms); function done() { signal.removeEventListener("abort", abort); resolve(); } function abort() { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(new DOMException("Preview stopped", "AbortError")); } signal.addEventListener("abort", abort, { once: true }); });
    }
    function matchesPreviewCondition(expr) {
      if (previewEngine) return previewEngine.matches(expr);
      return evaluateStoryCondition(expr, { flags: previewFlags, completed: new Set(), sceneId: scene()?.id ?? "", day: Number(working?.initialDay ?? 1) });
    }
    function startDrag(event, kind, item, stage, handle) {
      if (mode !== "edit" || event.button !== 0) return; event.preventDefault(); event.stopPropagation();
      const target = { kind, id: item.id }, resize = event.target === handle;
      if (multiSelectMode && !resize) { toggleItemSelection(target); suppressNextClick = true; setTimeout(() => { suppressNextClick = false; }, 750); return; }
      if (resize || !isSelected(kind, item.id)) selectItem(target);
      else selectedItem = target;
      if (event.ctrlKey || event.metaKey || event.shiftKey) { toggleItemSelection(target); suppressNextClick = true; setTimeout(() => { suppressNextClick = false; }, 750); return; }
      const rect = stage.getBoundingClientRect();
      const group = kind === "object" && !resize ? selectedItems.filter(entry => entry.kind === "object").map(entry => scene()?.objects?.find(candidate => candidate.id === entry.id)).filter(Boolean) : [item];
      drag = { kind, item, group, resizing: resize, startX: event.clientX, startY: event.clientY, rect, before: clone(item), beforeGroup: group.map(clone), beforeData: serialize(working), moved: false };
      stage.setPointerCapture(event.pointerId);
    }
    function updateDrag(event, stage) {
      if (!drag) return; const dx = (event.clientX - drag.startX) / drag.rect.width, dy = (event.clientY - drag.startY) / drag.rect.height;
      if (Math.abs(dx) + Math.abs(dy) > 0.002) drag.moved = true;
      if (drag.creating) {
        let preview = stage.querySelector(".goe-story-new-area"); if (!preview) { preview = el("div", "新規領域", "goe-story-hotspot-edit goe-story-new-area"); stage.append(preview); drag.preview = preview; }
        const x = Math.min(drag.startX, event.clientX), y = Math.min(drag.startY, event.clientY), rect = drag.rect;
        Object.assign(preview.style, { left: `${(x - rect.left) / rect.width * 100}%`, top: `${(y - rect.top) / rect.height * 100}%`, width: `${Math.abs(dx) * 100}%`, height: `${Math.abs(dy) * 100}%` }); return;
      }
      const item = drag.item;
      if (drag.resizing) {
        item.width = clamp(drag.before.width + dx * (drag.kind === "object" && drag.before.anchor !== "top-left" ? 2 : 1), 0.01, 1);
        if (drag.kind === "hotspot") item.height = clamp(drag.before.height + dy, 0.01, 1);
      } else {
        const movedGroup = translateGroup(drag.beforeGroup, dx, dy);
        for (const before of drag.beforeGroup) {
          const currentItem = drag.group.find(entry => entry.id === before.id), movedItem = movedGroup.find(entry => entry.id === before.id); currentItem.x = movedItem.x; currentItem.y = movedItem.y;
        }
      }
      for (const movedItem of drag.group) {
        const node = stage.querySelector(`[data-item-id="${CSS.escape(movedItem.id)}"]`);
        if (node) Object.assign(node.style, { left: `${movedItem.x * 100}%`, top: `${movedItem.y * 100}%`, width: `${movedItem.width * 100}%`, ...(drag.kind === "hotspot" ? { height: `${movedItem.height * 100}%` } : {}) });
      }
      updateSelectedInputs(item);
    }
    function finishDrag(event, stage) {
      if (!drag) return;
      if (!drag.creating) updateDrag(event, stage);
      if (drag.creating) {
        drag.preview?.remove(); const { startX, startY, rect } = drag, x = Math.min(startX, event.clientX), y = Math.min(startY, event.clientY), width = Math.abs(event.clientX - startX) / rect.width, height = Math.abs(event.clientY - startY) / rect.height;
        drag = null; hotspotCreationArmed = false; if (width < 0.015 || height < 0.015) { render(); return; }
        const point = relativePoint(x, y, rect);
        const id = nextItemId("hotspot"), target = working.scenes.find(entry => entry.id !== selectedId)?.id ?? selectedId, display = hotspotDisplayPending;
        replaceData(() => { const current = scene(); current.hotspots ??= []; current.hotspots.push({ id, label: display === "button" ? "ボタン" : "新しい領域", ...(display === "button" ? { display: "button", text: "ボタン" } : { display: "transparent" }), x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1), width: clamp(width, 0.01, 1), height: clamp(height, 0.01, 1), to: target }); }); selectItem({ kind: "hotspot", id }); render(); setStatus("領域を作成しました。右側で移動先などを設定してください。"); return;
      }
      const changed = drag.moved, beforeData = drag.beforeData; drag = null;
      if (changed) { undoStack.push(beforeData); if (undoStack.length > 40) undoStack.shift(); redoStack = []; markDirty(); suppressNextClick = true; setTimeout(() => { suppressNextClick = false; }, 750); }
      render();
    }
    function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
    function updateSelectedInputs(item) { const panel = $("[data-story-details]"); for (const input of panel.querySelectorAll("[data-prop]")) if (input.dataset.prop in item && document.activeElement !== input) input.value = ["x", "y", "width", "height"].includes(input.dataset.prop) ? Number(item[input.dataset.prop] * 100).toFixed(1) : item[input.dataset.prop]; }
    function removeSelected() {
      if (!selectedItems.length) return;
      const refs = selectedItems.flatMap(entry => entry.kind === "object" ? objectReferences(working, selectedId, entry.id) : []);
      if (refs.length) return setStatus(`参照中の配置は削除できません。参照元：${refs.join("、")}`, true);
      if (!window.confirm(`${selectedItems.length}件の選択を削除しますか？`)) return;
      const removals = selectedItems.map(entry => ({ ...entry }));
      replaceData(() => { const current = scene(); for (const entry of removals) { const key = entry.kind === "object" ? "objects" : "hotspots"; current[key] = (current[key] ?? []).filter(item => item.id !== entry.id); } }); clearItemSelection(); render();
    }
    function applyLayerAction(direction) {
      const ids = selectedItems.filter(entry => entry.kind === "object").map(entry => entry.id); if (!ids.length) return;
      replaceData(() => { const current = scene(); current.objects = reorderLayers(current.objects ?? [], ids, direction); });
    }
    function layerActions(panel) {
      const controls = el("div", undefined, "goe-story-actions goe-story-layer-actions");
      controls.append(button("最背面", () => applyLayerAction("back")), button("背面へ", () => applyLayerAction("backward")), button("前面へ", () => applyLayerAction("forward")), button("最前面", () => applyLayerAction("front")));
      panel.append(controls);
    }
    function renderItemControls(panel) {
      const current = scene(), obj = selectedObject(), spot = selectedHotspot(); if (!current) return;
      const list = el("div", undefined, "goe-story-item-list");
      for (const item of [...(current.objects ?? []).map(value => ({ ...value, kind: "object" })), ...(current.hotspots ?? []).map(value => ({ ...value, kind: "hotspot" }))]) {
        const b = button(`${item.kind === "object" ? "◆" : "▱"} ${item.label || item.id}　${item.id}`, event => { const target = { kind: item.kind, id: item.id }; if (event.ctrlKey || event.metaKey || event.shiftKey) toggleItemSelection(target); else if (!isSelected(target.kind, target.id) || selectedItems.length > 1) selectItem(target); render(); });
        b.textContent = `${item.kind === "object" ? item.type === "gene" ? "GENE" : "画像" : "領域"} ${item.label || item.id}｜${item.image || item.characterId || (item.to ? `移動先 ${item.to}` : item.map === "floor" ? "所属棟MAP" : item.event ? `イベント ${item.event}` : "調査範囲")}｜${item.kind === "object" ? `${item.visible === false ? "非表示" : "表示"}・L${item.layer ?? 1}` : item.display === "button" ? "テキストボタン" : "透明領域"}｜${item.id}`;
        b.classList.toggle("is-active", isSelected(item.kind, item.id)); list.append(b);
      }
      panel.append(el("h3", "配置一覧"), list);
      if (!selectedItems.length || !obj && !spot) { panel.append(el("p", "配置を選択すると、関連する設定がここに表示されます。")); return; }
      const actions = el("div", undefined, "goe-story-actions"); actions.append(button("選択を複製", () => duplicateItem(true)), button("選択を削除", removeSelected)); panel.append(actions);
      if (selectedItems.length > 1) {
        panel.append(el("h3", `${selectedItems.length}件を選択中`));
        if (selectedItems.every(entry => entry.kind === "object")) layerActions(panel);
        panel.append(el("p", "複数選択中は共通操作のみ表示されます。Shift／Ctrl＋クリックで選択を追加・解除できます。")); return;
      }
      const item = obj ?? spot; panel.append(el("h3", `${obj ? "配置オブジェクト" : "領域"}：${item.id}`));
      if (obj && item.image) panel.append(button("調査・説明文を作成", () => {
        if (item.event) return setStatus(`このクリック対象には既にイベント「${item.event}」が接続されています。既存イベントを確認してください。`, true);
        const description = window.prompt("表示する調査・説明文を入力してください。", "");
        if (description === null) return;
        if (!description.trim()) return setStatus("表示する調査・説明文を入力してください。", true);
        let created;
        try { replaceData(() => { created = createInvestigationDialogue(working, selectedId, "object", item.id, description); }); }
        catch (error) { return setStatus(error.message, true); }
        selectedDialogueId = created.dialogueId; selectedLineIndex = previewLineIndex = 0; setEditorTab("dialogues");
        setStatus("調査・説明文を作成し、配置画像へ接続しました。Ctrl+Zでまとめて取り消せます。");
      }));
      if (obj && (item.characterId || item.image && matchesAssetKind({ path: item.image }, "person"))) panel.append(button("この人物との会話を作成", () => {
        if (item.event) return setStatus(`この人物画像には既にイベント「${item.event}」が接続されています。既存イベントを確認してください。`, true);
        const speaker = window.prompt("話者名を入力してください。", item.label || (item.characterId ? getCharacterRows().find(row => row.character_id === item.characterId)?.name : "") || "");
        if (speaker === null) return;
        if (!speaker.trim()) return setStatus("話者名を入力してください。", true);
        let created;
        try { replaceData(() => { created = createCharacterDialogue(working, selectedId, item.id, speaker); }); }
        catch (error) { return setStatus(error.message, true); }
        selectedDialogueId = created.dialogueId; selectedLineIndex = previewLineIndex = 0; setEditorTab("dialogues");
        setStatus("人物との会話を作成し、イベントを接続しました。Ctrl+Zでまとめて取り消せます。");
      }));
      const edit = (key, labelText, type = "number", min = 0, max = 1, step = "0.01", container = panel) => {
        const field = inputField(labelText, item[key], value => { if (type === "number" && (!Number.isFinite(value) || value < min || value > max)) return; replaceData(() => { item[key] = value; }); }, type, type === "number" ? { min, max, step, "data-prop": key } : { "data-prop": key });
        if (type === "text") field.querySelector("input").dataset.prop = key; container.append(field);
      };
      const ratioEdit = (key, labelText, minimum = 0, container = panel) => {
        const field = inputField(labelText, Number(item[key] ?? 0) * 100, value => { if (!Number.isFinite(value) || value < minimum || value > 100) return; replaceData(() => { item[key] = value / 100; }); }, "number", { min: minimum, max: 100, step: 1, "data-prop": key, inputmode: "decimal" }); container.append(field);
      };
      const placementAdvanced = el("details", undefined, "goe-story-advanced"); placementAdvanced.append(el("summary", "位置・サイズなどの詳細設定")); panel.append(placementAdvanced);
      if (obj) layerActions(placementAdvanced);
      edit("label", "表示名", "text", 0, 1, "0.01", placementAdvanced); ratioEdit("x", "X位置（背景の左から％）", 0, placementAdvanced); ratioEdit("y", "Y位置（背景の上から％）", 0, placementAdvanced); ratioEdit("width", "表示幅（背景幅の％）", 1, placementAdvanced);
      if (spot) {
        const settingsStart = panel.childElementCount;
        ratioEdit("height", "領域の高さ（背景高さの％）", 1, placementAdvanced);
        panel.append(selectField("表示形式", item.display ?? "transparent", [["transparent", "透明なクリック領域"], ["button", "テキスト付きボタン"]], value => replaceData(() => { item.display = value; if (value === "button" && !item.text) item.text = item.label; })));
        if (item.display === "button") edit("text", "ボタンに表示するテキスト", "text");
        const actionType = item.map === "floor" ? "floorMap" : item.event ? "event" : "scene";
        panel.append(selectField("クリック時の処理", actionType, [["scene", "指定シーンへ移動"], ["floorMap", "所属棟フロアMAPを開く"], ["event", "指定イベントを実行"]], value => replaceData(() => {
          delete item.to; delete item.event; delete item.map;
          if (value === "floorMap") item.map = "floor";
          else if (value === "scene") item.to = working.scenes.find(entry => entry.id !== selectedId)?.id ?? selectedId;
          else item.event = working.events?.find(event => event.scene === selectedId)?.id ?? "";
        })));
        if (actionType === "scene") panel.append(selectField("移動先シーン", item.to ?? "", working.scenes.filter(entry => entry.id !== selectedId).map(entry => [entry.id, `${entry.name} (${entry.id})`]), value => replaceData(() => { item.to = value; })));
        if (actionType === "event") {
          const sameSceneEvents = (working.events ?? []).filter(event => event.scene === selectedId);
          panel.append(selectField("実行イベント", item.event ?? "", [["", "イベントを選択…"], ...sameSceneEvents.map(event => [event.id, `${eventLabel(event)} (${event.id})`])], value => replaceData(() => { if (value) item.event = value; else delete item.event; })));
          const linked = sameSceneEvents.find(event => event.id === item.event);
          if (!linked) panel.append(button("＋ この場でイベントを作成", () => { let created; replaceData(() => { created = createEditorEvent(working, selectedId); item.event = created.id; }); selectedEventId = created.id; selectedActionIndex = 0; render(); }));
          else { const eventPanel = el("section", undefined, "goe-story-linked-event"); renderEventControls(eventPanel, linked, "object"); panel.append(eventPanel); }
        }
        if (actionType === "floorMap") panel.append(el("p", "このシーンが現在の部屋としてMAPデータに登録されている場合、所属棟のフロアMAPを開きます。"));
        const settings = el("section", undefined, "goe-story-control-group");
        settings.append(el("h4", "表示とクリック動作"), el("p", "背景上のボタン表示と、押したときの処理をまとめて設定します。"));
        while (panel.children.length > settingsStart) settings.append(panel.children[settingsStart]);
        panel.append(settings);
      } else {
        placementAdvanced.append(selectField("アンカー", item.anchor ?? "bottom-center", anchors.map(value => [value, value]), value => replaceData(() => { item.anchor = value; })),
          inputField("レイヤー", item.layer ?? 1, value => replaceData(() => { if (Number.isSafeInteger(value) && value >= 0) item.layer = value; }), "number", { min: 0, step: 1, "data-prop": "layer" }),
          inputField("透明度", item.opacity ?? 1, value => replaceData(() => { if (value >= 0 && value <= 1) item.opacity = value; }), "number", { min: 0, max: 1, step: 0.05, "data-prop": "opacity" }));
        for (const [label, key] of [["左右反転", "flipX"], ["初期表示", "visible"], ["クリック可能", "clickable"]]) { const wrapper = el("label", undefined, "goe-story-check"); const input = document.createElement("input"); input.type = "checkbox"; input.checked = item[key] ?? (key === "visible"); input.addEventListener("change", () => replaceData(() => { item[key] = input.checked; })); wrapper.append(input, document.createTextNode(label)); placementAdvanced.append(wrapper); }
        placementAdvanced.append(inputField("キャラクターID（GENE）", item.characterId ?? "", value => replaceData(() => { if (value) { item.type = "gene"; item.characterId = value; } else delete item.characterId; }), "text"),
          inputField("画像パス（空欄で既存GENE画像へ復帰）", item.image ?? "", value => replaceData(() => { if (value) item.image = value; else delete item.image; }), "text"),
          selectField("静止画・GIF", item.imageMode ?? "static", [["static", "PNG / 静止画"], ["gif", "GIF"], ["", "画像指定を解除" ]], value => replaceData(() => { if (value) item.imageMode = value; else delete item.imageMode; })));
        const sameSceneEvents = (working.events ?? []).filter(event => event.scene === selectedId);
        panel.append(selectField("クリックイベント", item.event ?? "", [["", "なし"], ...sameSceneEvents.map(event => [event.id, `${eventLabel(event)} (${event.id})`])], value => replaceData(() => { if (value) item.event = value; else delete item.event; })));
        const linked = sameSceneEvents.find(event => event.id === item.event);
        if (!linked) panel.append(button("＋ この場でイベントを作成", () => { let created; replaceData(() => { created = createEditorEvent(working, selectedId); item.event = created.id; }); selectedEventId = created.id; selectedActionIndex = 0; render(); }));
        else { const eventPanel = el("section", undefined, "goe-story-linked-event"); renderEventControls(eventPanel, linked, "object"); panel.append(eventPanel); }
        const assetButtons = el("div", undefined, "goe-story-actions"); assetButtons.append(button("探索画像を選ぶ", () => chooseAsset("object")), button("戦闘用PNGへ戻す", () => replaceData(() => setGeneImageMode(item, "battle-png"))), button("戦闘用GIFへ戻す", () => replaceData(() => setGeneImageMode(item, "battle-gif")))); panel.append(assetButtons);
      }
      conditionEditor(panel, item, "visibleIf", "表示条件（visibleIf）");
      conditionEditor(panel, item, "enabledIf", "操作可能条件（enabledIf）");
    }
    function addGene() {
      const rows = getCharacterRows(); if (!rows.length) return setStatus("GENE一覧を読み込めません。GOEでcharacter.csvを読み込んでください。", true);
      assetDetails.open = true;
      const host = $("[data-story-assets]"); host.replaceChildren(el("h3", "配置するGENEを選択"));
      const filter = document.createElement("input"); filter.placeholder = "名前・ID検索"; filter.setAttribute("aria-label", "GENE検索"); host.append(filter);
      const list = el("div", undefined, "goe-story-gene-picker"); host.append(list, button("選択を閉じる", renderAssetPanel));
      const elements = new Map((typeof db !== "undefined" ? db.element?.rows ?? [] : []).map(row => [row.element_id, row.name]));
      const species = new Map((typeof db !== "undefined" ? db.species?.rows ?? [] : []).map(row => [row.species_id, row.name]));
      const render = () => { list.replaceChildren(); const query = filter.value.toLocaleLowerCase();
        for (const row of rows.filter(item => `${item.name} ${item.character_id}`.toLocaleLowerCase().includes(query)).slice(0, 100)) {
          const card = button("", () => {
            const id = nextItemId(`gene_${row.character_id}`), gene = { id, type: "gene", characterId: row.character_id, x: 0.5, y: 0.75, width: 0.14, anchor: "bottom-center", layer: 2, visible: true, flipX: false, opacity: 1, clickable: true, imageMode: "static" };
            replaceData(() => { const current = scene(); current.objects ??= []; current.objects.push(gene); }); selectedItem = { kind: "object", id }; render();
          });
          const img = document.createElement("img"); img.loading = "lazy"; img.src = characterImage(row.character_id); img.alt = ""; img.addEventListener("error", () => { if (!img.src.endsWith(".png")) img.src = `./asset/character/${row.character_id}.png`; });
          const info = el("span", `${row.name} (${row.character_id})\n${[row.element_1, row.element_2].filter(Boolean).map(id => elements.get(id) ?? id).join(" / ") || "属性未設定"}　${species.get(row.species_id) ?? row.species_id ?? "種族未設定"}`);
          card.append(img, info); list.append(card);
        }
        if (!list.children.length) list.append(el("p", "一致するGENEがありません。"));
      };
      filter.addEventListener("input", render); render(); host.scrollIntoView({ block: "nearest" });
    }
    function addObject() {
      openAssets("newObject", "all");
    }
    function createHotspot(display = "transparent") {
      if (mode !== "edit") { mode = "edit"; $("[data-story-mode]").textContent = "プレビュー"; }
      hotspotDisplayPending = display;
      hotspotCreationArmed = !hotspotCreationArmed;
      render();
      setStatus(hotspotCreationArmed ? "背景プレビュー上をドラッグして領域を作成してください。もう一度ボタンを押すとキャンセルします。" : "領域の作成をキャンセルしました。");
    }
    function duplicateItem(ask = false) {
      const sources = selectedItems.map(entry => ({ ...entry, item: entry.kind === "object" ? scene()?.objects?.find(item => item.id === entry.id) : scene()?.hotspots?.find(item => item.id === entry.id) })).filter(entry => entry.item);
      if (!sources.length) return;
      if (ask && sources.some(({ item }) => item.event || item.to) && !window.confirm("複製先もイベント・移動先の設定を引き継ぎます。続けますか？")) return;
      const usedIds = [...(scene()?.objects ?? []), ...(scene()?.hotspots ?? [])].map(item => item.id);
      const copies = clonePlacedItems(sources, usedIds);
      replaceData(() => { const current = scene(); for (const { kind, copy } of copies) { const key = kind === "object" ? "objects" : "hotspots"; current[key] ??= []; current[key].push(copy); } });
      selectedItems = copies.map(({ kind, copy }) => ({ kind, id: copy.id })); selectedItem = selectedItems.at(-1) ?? null; render();
    }
    function copySelection() {
      copiedItems = selectedItems.map(entry => ({ kind: entry.kind, item: clone(entry.kind === "object" ? scene()?.objects?.find(item => item.id === entry.id) : scene()?.hotspots?.find(item => item.id === entry.id)) })).filter(entry => entry.item);
      if (copiedItems.length) setStatus(`${copiedItems.length}件をコピーしました。Ctrl+Vでこのシーンに貼り付けます。`);
    }
    function pasteSelection() {
      if (!copiedItems.length || !scene()) return;
      const usedIds = [...(scene().objects ?? []), ...(scene().hotspots ?? [])].map(item => item.id);
      const copies = clonePlacedItems(copiedItems, usedIds);
      replaceData(() => { const current = scene(); for (const { kind, copy } of copies) { const key = kind === "object" ? "objects" : "hotspots"; current[key] ??= []; current[key].push(copy); } });
      selectedItems = copies.map(({ kind, copy }) => ({ kind, id: copy.id })); selectedItem = selectedItems.at(-1) ?? null; render();
    }
    const currentDialogue = () => (working?.dialogues ?? []).find(dialogue => dialogue.id === selectedDialogueId) ?? null;
    function setEditorTab(tab) {
      hotspotCreationArmed = false;
      editorTab = tab;
      if (assetTarget) assetTarget.value = tab === "dialogues" ? "dialoguePortrait" : "background";
      sceneLayout.hidden = tab !== "scenes";
      dialogueLayout.hidden = tab !== "dialogues";
      eventLayout.hidden = tab !== "events";
      flagLayout.hidden = tab !== "flags";
      sceneTabButton.classList.toggle("is-active", tab === "scenes");
      dialogueTabButton.classList.toggle("is-active", tab === "dialogues");
      eventTabButton.classList.toggle("is-active", tab === "events");
      flagTabButton.classList.toggle("is-active", tab === "flags");
      if (working) render();
    }
    function showValidation() {
      if (!working) return setStatus("先にストーリーデータを読み込んでください。", true);
      const result = validate(working, assets.length ? new Set(assets.map(asset => asset.path).filter(Boolean)) : null), host = validationDialog.querySelector("[data-validation-results]");
      host.replaceChildren();
      for (const [title, entries, kind] of [["エラー", result.errors, "error"], ["警告", result.warnings, "warning"]]) {
        const section = el("section", undefined, `goe-story-validation-${kind}`); section.append(el("h3", `${title}（${entries.length}）`));
        if (!entries.length) section.append(el("p", "ありません。"));
        for (const message of entries) { const row = button(message, () => {}, "goe-story-validation-item"); row.dataset.validationMessage = message; section.append(row); }
        host.append(section);
      }
      validationDialog.showModal();
    }
    function jumpToValidationIssue(message) {
      if (!working) return;
      const includesId = entries => entries.filter(entry => entry?.id && message.includes(entry.id)).sort((a, b) => b.id.length - a.id.length)[0];
      const dialogue = includesId(working.dialogues ?? []); if (dialogue) { selectedDialogueId = dialogue.id; selectedLineIndex = 0; setEditorTab("dialogues"); return; }
      const event = includesId(working.events ?? []); if (event) { selectedEventId = event.id; selectedActionIndex = 0; setEditorTab("events"); return; }
      const flag = (working.flags ?? []).filter(id => message.includes(id)).sort((a, b) => b.length - a.length)[0]; if (flag) { selectedFlagId = flag; setEditorTab("flags"); return; }
      for (const current of working.scenes ?? []) {
        const entry = [...(current.objects ?? []).map(item => ({ kind: "object", item })), ...(current.hotspots ?? []).map(item => ({ kind: "hotspot", item }))].filter(({ item }) => item.id && message.includes(item.id)).sort((a, b) => b.item.id.length - a.item.id.length)[0];
        if (entry || current.id && message.includes(current.id)) { selectedId = current.id; selectedFolderId = sceneFolderId(working, selectedId); if (entry) selectItem({ kind: entry.kind, id: entry.item.id }); else clearItemSelection(); setEditorTab("scenes"); return; }
      }
      setStatus(`該当画面を自動特定できませんでした。検証内容：${message}`, true);
    }
    function eventLabel(event) { return event?.name || event?.id || "名前未設定イベント"; }
    function defaultAction(type, event) {
      const sceneId = event?.scene || selectedId, sceneEntry = working.scenes.find(entry => entry.id === sceneId);
      const defaults = {
        dialogue: { type, id: working.dialogues?.[0]?.id ?? "" }, changeScene: { type, to: working.scenes.find(entry => entry.id !== sceneId)?.id ?? sceneId },
        setFlag: { type, flag: working.flags?.[0] ?? "", value: true }, battle: { type, id: working.battles?.[0]?.id ?? "" },
        grantGene: { type, characterId: "", grantId: uniqueId("gene_grant", new Set((working.events ?? []).flatMap(entry => (entry.actions ?? []).map(action => action.grantId).filter(Boolean)))) },
        grantResearch: { type, amount: 1, grantId: uniqueId("research_grant", new Set((working.events ?? []).flatMap(entry => (entry.actions ?? []).map(action => action.grantId).filter(Boolean)))) },
        grantOrderPoints: { type, individualIds: [], amount: 1, grantId: uniqueId("order_grant", new Set((working.events ?? []).flatMap(entry => (entry.actions ?? []).map(action => action.grantId).filter(Boolean)))) },
        grantEquipment: { type, equipmentId: "", quantity: 1, grantId: uniqueId("equipment_grant", new Set((working.events ?? []).flatMap(entry => (entry.actions ?? []).map(action => action.grantId).filter(Boolean)))) },
        unlockSkill: { type, characterId: "", skillId: "" }, unlockGeneAssist: { type }, unlockEquipmentChange: { type },
        environment: { type, effect: "rain", active: true, intensity: .5, durationMs: 0, fadeMs: 500, wait: false }, wait: { type, ms: 500 },
        setMapTarget: { type, buildingId: "", roomId: "" }, clearMapTarget: { type }, setDay: { type, day: 1 }, advanceDay: { type, amount: 1 },
        moveObject: { type, target: sceneEntry?.objects?.[0]?.id ?? "", x: .5, y: .5, ms: 500 }, changeImage: { type, target: sceneEntry?.objects?.[0]?.id ?? "", image: "" },
        updateObject: { type, target: sceneEntry?.objects?.[0]?.id ?? "", changes: { visible: true } }, showObject: { type, target: sceneEntry?.objects?.[0]?.id ?? "" }, hideObject: { type, target: sceneEntry?.objects?.[0]?.id ?? "" }, resetObject: { type, target: sceneEntry?.objects?.[0]?.id ?? "" }
      };
      return defaults[type] ? clone(defaults[type]) : null;
    }
    function conditionTemplate(type) {
      const firstFlag = working.flags?.[0] ?? "", firstEvent = working.events?.[0]?.id ?? "", firstScene = working.scenes?.[0]?.id ?? selectedId;
      if (type === "all" || type === "any") return { [type]: [{ flag: firstFlag }] };
      if (type === "not") return { not: { flag: firstFlag } };
      if (type === "flag") return { flag: firstFlag };
      if (type === "done") return { done: firstEvent };
      if (type === "scene") return { scene: firstScene };
      if (["day", "dayAtLeast", "dayAtMost"].includes(type)) return { [type]: Math.max(1, Number(working.initialDay ?? 1)) };
      return undefined;
    }
    function conditionFlagLeaf(expr) {
      if (expr?.flag) return { id: expr.flag, enabled: true };
      if (expr?.not?.flag) return { id: expr.not.flag, enabled: false };
      return null;
    }
    function renderConditionNode(host, expression, update, depth = 0) {
      const node = el("div", undefined, "goe-story-condition-node"); node.style.setProperty("--condition-depth", String(Math.min(depth, 8)));
      if (!object(expression) || depth > 16) { node.append(el("p", "この条件は編集できないため、そのまま保持します。", "goe-story-help")); host.append(node); return; }
      const flagLeaf = conditionFlagLeaf(expression), entries = Object.entries(expression), [kind, value] = entries[0] ?? ["", undefined];
      const visibleKind = flagLeaf ? "flag" : kind;
      const types = [["flag", "フラグ"], ["done", "イベント完了"], ["scene", "現在地"], ["day", "日数が一致"], ["dayAtLeast", "日数以上"], ["dayAtMost", "日数以下"], ["all", "すべて満たす（AND）"], ["any", "いずれかを満たす（OR）"], ["not", "条件を満たさない（NOT）"]];
      node.append(selectField("条件", visibleKind, types, next => { const template = conditionTemplate(next); if (template) replaceData(() => update(template)); }));
      if (visibleKind === "flag") {
        const id = flagLeaf?.id ?? "", flagOptions = (working.flags ?? []).map(flag => [flag, `${flagDisplayName(working, flag)} (${flag})`]);
        if (id && !flagOptions.some(([value]) => value === id)) flagOptions.unshift([id, `${id}（未登録）`]);
        node.append(selectField("フラグ", id, flagOptions, next => replaceData(() => update(flagLeaf?.enabled === false ? { not: { flag: next } } : { flag: next }))));
        const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.checked = flagLeaf?.enabled !== false; toggle.addEventListener("change", () => replaceData(() => update(toggle.checked ? { flag: id } : { not: { flag: id } }))); const row = el("label", "フラグがONのとき（OFFなら外す）", "goe-story-check"); row.prepend(toggle); node.append(row);
      } else if (visibleKind === "done") {
        const choices = (working.events ?? []).map(event => [event.id, `${eventLabel(event)} (${event.id})`]); node.append(selectField("完了イベント", value ?? "", choices, next => replaceData(() => update({ done: next }))));
      } else if (visibleKind === "scene") {
        node.append(selectField("シーン", value ?? "", working.scenes.map(item => [item.id, `${item.name || item.id} (${item.id})`]), next => replaceData(() => update({ scene: next }))));
      } else if (["day", "dayAtLeast", "dayAtMost"].includes(visibleKind)) {
        node.append(inputField("日数", value ?? 1, next => { if (Number.isSafeInteger(next) && next >= 1) replaceData(() => update({ [visibleKind]: next })); }, "number", { min: 1, step: 1 }));
      } else if (visibleKind === "not") renderConditionNode(node, value, next => update({ not: next }), depth + 1);
      else if (visibleKind === "all" || visibleKind === "any") {
        const children = Array.isArray(value) ? value : [];
        children.forEach((child, index) => {
          const childBox = el("div", undefined, "goe-story-condition-child"); renderConditionNode(childBox, child, next => { const copied = children.map(clone); copied[index] = next; update({ [visibleKind]: copied }); }, depth + 1);
          if (children.length > 1) childBox.append(button("この条件を削除", () => { const copied = children.filter((_, childIndex) => childIndex !== index); replaceData(() => update({ [visibleKind]: copied })); })); node.append(childBox);
        });
        node.append(button("＋ 条件を追加", () => replaceData(() => update({ [visibleKind]: [...children, conditionTemplate("flag")] }))));
      }
      host.append(node);
    }
    function conditionEditor(panel, owner, key, label) {
      const block = el("section", undefined, "goe-story-condition-editor"); block.append(el("h4", label));
      if (owner[key] === undefined) block.append(el("p", "条件なし（常に表示・操作可能）"), button("＋ 条件を設定", () => { if (!(working.flags ?? []).length) return setStatus("先にフラグを作成してください。", true); replaceData(() => { owner[key] = { flag: working.flags[0] }; }); }));
      else { renderConditionNode(block, owner[key], next => { owner[key] = next; }); block.append(button("条件を解除", () => replaceData(() => { delete owner[key]; }))); }
      panel.append(block);
    }
    function renderEventControls(panel, event, context = "library") {
      panel.replaceChildren(); if (!event) { panel.append(el("p", "イベントを選択してください。")); return; }
      const refs = eventReferences(working, event.id);
      panel.append(el("h2", `イベント：${eventLabel(event)}`), inputField("イベント名", event.name ?? event.id, value => replaceData(() => { event.name = value; }), "text"), inputField("イベントID（参照用）", event.id, () => {}, "text", { readonly: "readonly" }));
      panel.append(el("p", `所属シーン：${working.scenes.find(entry => entry.id === event.scene)?.name || event.scene || "未設定"}（${event.scene || "未設定"}）`, "goe-story-help"));
      panel.append(el("p", refs.length ? `参照 ${refs.length}箇所：${refs.join("、")}` : "参照箇所なし。未参照イベントです。", "goe-story-help"));
      const eventActions = el("div", undefined, "goe-story-actions");
      eventActions.append(button("イベントを複製", () => { let copy; replaceData(() => { copy = cloneEditorEvent(working, event.id); }); selectedEventId = copy.id; if (context === "object") replaceData(() => { const item = selectedObject() ?? selectedHotspot(); if (item) item.event = copy.id; }); render(); }));
      if (context === "object") eventActions.append(button("このイベントを解除", () => { const item = selectedObject() ?? selectedHotspot(); if (item) replaceData(() => { delete item.event; }); }));
      panel.append(eventActions);
      const metadata = ensureEventFolders(working), folderSelect = selectField("分類フォルダー", metadata.eventFolderById[event.id] ?? "", [["", "未分類"], ...metadata.eventFolders.map(folder => [folder.id, folder.name])], value => replaceData(() => moveEventToFolder(working, event.id, value || null))); panel.append(folderSelect);
      for (const [key, label] of [["once", "一度だけ実行"], ["required", "必須イベント"], ["auto", "自動実行"]]) {
        const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.checked = !!event[key]; toggle.addEventListener("change", () => replaceData(() => { if (toggle.checked) event[key] = true; else delete event[key]; })); const row = el("label", label, "goe-story-check"); row.prepend(toggle); panel.append(row);
      }
      conditionEditor(panel, event, "when", "イベント実行条件");
      const list = el("div", undefined, "goe-story-action-list");
      for (const [index, action] of (event.actions ?? []).entries()) {
        const row = button(`${index + 1}. ${action?.type || "不明な命令"}${action?.id ? `：${(working.dialogues ?? []).find(entry => entry.id === action.id)?.name || action.id}` : ""}`, () => { selectedActionIndex = index; render(); }, "goe-story-action-row");
        row.draggable = true; row.classList.toggle("is-active", selectedActionIndex === index); row.setAttribute("aria-pressed", String(selectedActionIndex === index));
        row.addEventListener("focus", () => {
          if (selectedActionIndex === index) return;
          selectedActionIndex = index;
          for (const [rowIndex, item] of [...list.querySelectorAll(".goe-story-action-row")].entries()) { const active = rowIndex === index; item.classList.toggle("is-active", active); item.setAttribute("aria-pressed", String(active)); }
          renderEventControls(panel, event, "library");
        });
        row.addEventListener("dragstart", dragEvent => { dragEvent.dataTransfer.setData("text/plain", String(index)); dragEvent.dataTransfer.effectAllowed = "move"; });
        row.addEventListener("dragover", dragEvent => dragEvent.preventDefault());
        row.addEventListener("drop", dragEvent => { dragEvent.preventDefault(); const from = Number(dragEvent.dataTransfer.getData("text/plain")); replaceData(() => reorderEventActions(event, from, index)); selectedActionIndex = index; }); list.append(row);
      }
      panel.append(el("h3", "実行命令（上から順に実行）"), list);
      const commandActions = el("div", undefined, "goe-story-actions");
      const actionType = document.createElement("select"); actionType.setAttribute("aria-label", "追加するイベント命令"); actionType.add(new Option("命令を追加…", ""));
      const labels = { dialogue: "会話開始", changeScene: "シーン移動", setFlag: "フラグ設定", battle: "戦闘開始", grantGene: "GENE獲得", grantResearch: "研究実績獲得", grantOrderPoints: "ジーンオーダーポイント付与", grantEquipment: "装備獲得", unlockSkill: "技解禁", unlockGeneAssist: "ジーンアシスト解禁", unlockEquipmentChange: "装備変更解禁", environment: "環境演出", wait: "待機", setMapTarget: "MAP目標指定", clearMapTarget: "MAP目標解除", setDay: "日付設定", advanceDay: "日付を進める", moveObject: "オブジェクト移動", changeImage: "画像切替", updateObject: "オブジェクト属性変更", showObject: "表示", hideObject: "非表示", resetObject: "初期状態へ戻す" };
      for (const type of eventActionTypes) actionType.add(new Option(labels[type] || type, type));
      actionType.addEventListener("change", () => { const action = defaultAction(actionType.value, event); if (!action) return; replaceData(() => { event.actions ??= []; event.actions.push(action); }); selectedActionIndex = event.actions.length - 1; });
      commandActions.append(actionType);
      if ((event.actions ?? []).length) {
        commandActions.append(button("複製", () => { const copy = clone(event.actions[selectedActionIndex] ?? event.actions.at(-1)); replaceData(() => event.actions.splice(selectedActionIndex + 1, 0, copy)); selectedActionIndex++; }), button("削除", () => { if (event.actions.length <= 1) return setStatus("イベントには最低1つの命令が必要です。別の命令を追加してから削除してください。", true); replaceData(() => event.actions.splice(selectedActionIndex, 1)); selectedActionIndex = Math.max(0, Math.min(selectedActionIndex, event.actions.length - 1)); }), button("↑", () => { if (selectedActionIndex > 0) { replaceData(() => reorderEventActions(event, selectedActionIndex, selectedActionIndex - 1)); selectedActionIndex--; } }), button("↓", () => { if (selectedActionIndex < event.actions.length - 1) { replaceData(() => reorderEventActions(event, selectedActionIndex, selectedActionIndex + 1)); selectedActionIndex++; } }));
      }
      panel.append(commandActions);
      const action = event.actions?.[selectedActionIndex]; if (!action) return;
      if (!eventActionTypes.includes(action.type)) { panel.append(el("p", `未対応の命令「${action.type}」です。元データは保持されます。`, "goe-story-help")); return; }
      panel.append(selectField("命令の種類", action.type, eventActionTypes.map(type => [type, labels[type] || type]), value => { const next = defaultAction(value, event); if (next) replaceData(() => { event.actions[selectedActionIndex] = next; }); }));
      const field = (key, label, type = "text", attrs = {}) => panel.append(inputField(label, action[key] ?? "", value => replaceData(() => { action[key] = value; }), type, attrs));
      const options = (key, label, values) => panel.append(selectField(label, action[key] ?? "", values, value => replaceData(() => { action[key] = value; })));
      const sceneOptions = (working.scenes ?? []).map(entry => [entry.id, `${entry.name || entry.id} (${entry.id})`]);
      const dialogueOptions = (working.dialogues ?? []).map(entry => [entry.id, `${entry.name || entry.id} (${entry.id})`]);
      const battleOptions = (working.battles ?? []).filter(entry => !event.scene || entry.scene === event.scene).map(entry => [entry.id, `${entry.name || entry.id} (${entry.id})`]);
      let actionSceneId = event.scene; for (const previous of (event.actions ?? []).slice(0, selectedActionIndex)) if (previous?.type === "changeScene") actionSceneId = previous.to;
      const objectOptions = (working.scenes.find(entry => entry.id === actionSceneId)?.objects ?? []).map(entry => [entry.id, `${entry.label || entry.id} (${entry.id})`]);
      switch (action.type) {
        case "dialogue": options("id", "会話", dialogueOptions); panel.append(button("この会話を編集…", () => { if (!working.dialogues?.some(entry => entry.id === action.id)) return setStatus("参照先の会話がありません。", true); eventReturnContext = { tab: context === "object" ? "scenes" : "events", eventId: event.id, selectedItem: selectedItem ? { ...selectedItem } : null }; selectedDialogueId = action.id; selectedLineIndex = previewLineIndex = 0; setEditorTab("dialogues"); render(); })); break;
        case "changeScene": options("to", "移動先シーン", sceneOptions); break;
        case "setFlag": {
          options("flag", "フラグ", (working.flags ?? []).map(flag => [flag, `${flagDisplayName(working, flag)} (${flag})`]));
          const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.checked = action.value === true; toggle.addEventListener("change", () => replaceData(() => { action.value = toggle.checked; })); const row = el("label", "フラグをONにする（OFFなら解除）", "goe-story-check"); row.prepend(toggle); panel.append(row);
          panel.append(button("＋ フラグをここで作成", () => { const name = window.prompt("フラグの表示名"); if (!name?.trim()) return; let id; replaceData(() => { id = createStoryFlag(working, name); action.flag = id; }); render(); }), button("フラグ管理を開く…", () => { flagReturnContext = { tab: context === "object" ? "scenes" : "events", eventId: event.id, selectedItem: selectedItem ? { ...selectedItem } : null, actionIndex: selectedActionIndex }; setEditorTab("flags"); }));
          break;
        }
        case "battle": options("id", "戦闘", battleOptions); break;
        case "grantGene": { const characters = getCharacterRows().map(row => [row.character_id, `${row.name || row.character_id} (${row.character_id})`]); if (action.characterId && !characters.some(([id]) => id === action.characterId)) characters.unshift([action.characterId, `${action.characterId}（未解決）`]); options("characterId", "獲得GENE", characters); field("grantId", "付与ID（重複不可）"); break; }
        case "grantResearch": field("amount", "研究実績", "number", { min: 1, step: 1 }); field("grantId", "付与ID"); break;
        case "grantOrderPoints": panel.append(inputField("対象個体ID（JSON配列）", JSON.stringify(action.individualIds ?? []), value => { try { const ids = JSON.parse(value); if (!Array.isArray(ids) || ids.some(id => typeof id !== "string")) throw new Error(); replaceData(() => { action.individualIds = ids; }); } catch { setStatus("個体IDは文字列のJSON配列で入力してください。", true); } }, "text")); field("amount", "ポイント", "number", { min: 1, max: 5, step: 1 }); field("grantId", "付与ID"); break;
        case "grantEquipment": { const equipment = getTableRows("equipment").map(row => [row.equipment_id, `${row.name || row.equipment_id} (${row.equipment_id})`]); if (action.equipmentId && !equipment.some(([id]) => id === action.equipmentId)) equipment.unshift([action.equipmentId, `${action.equipmentId}（未解決）`]); options("equipmentId", "装備品", equipment); field("quantity", "個数", "number", { min: 1, step: 1 }); field("grantId", "付与ID"); break; }
        case "unlockSkill": { const characters = getCharacterRows().map(row => [row.character_id, `${row.name || row.character_id} (${row.character_id})`]); if (action.characterId && !characters.some(([id]) => id === action.characterId)) characters.unshift([action.characterId, `${action.characterId}（未解決）`]); options("characterId", "GENE", characters); const skills = getTableRows("skill").map(row => [row.skill_id, `${row.name || row.skill_id} (${row.skill_id})`]); if (action.skillId && !skills.some(([id]) => id === action.skillId)) skills.unshift([action.skillId, `${action.skillId}（未解決）`]); options("skillId", "技", skills); break; }
        case "environment": options("effect", "演出", [["rain", "雨"], ["fog", "霧"], ["light", "明暗"], ["fade", "フェード"], ["flash", "閃光"], ["shake", "振動"]]); for (const [key, label] of [["intensity", "強度"], ["durationMs", "継続時間(ms)"], ["fadeMs", "開始・終了のフェード(ms)"]]) field(key, label, "number", { min: 0, step: 1 }); for (const key of ["active", "wait"]) { const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.checked = action[key] === true; toggle.addEventListener("change", () => replaceData(() => { action[key] = toggle.checked; })); const row = el("label", key === "active" ? "演出を有効にする" : "完了を待つ", "goe-story-check"); row.prepend(toggle); panel.append(row); } break;
        case "wait": field("ms", "待機時間(ms)", "number", { min: 0, step: 1 }); break;
        case "setMapTarget": field("buildingId", "棟ID"); field("roomId", "部屋ID（任意）"); panel.append(el("p", "MAP目標を設定します。MAP画面を開く命令ではありません。")); break;
        case "setDay": field("day", "日付", "number", { min: 1, step: 1 }); break;
        case "advanceDay": field("amount", "進める日数", "number", { min: 1, step: 1 }); break;
        case "moveObject": case "changeImage": case "updateObject": case "showObject": case "hideObject": case "resetObject": options("target", "対象オブジェクト", objectOptions); if (action.type === "moveObject") { field("x", "X", "number", { min: 0, max: 1, step: .01 }); field("y", "Y", "number", { min: 0, max: 1, step: .01 }); field("ms", "移動時間(ms)", "number", { min: 0, step: 1 }); } if (action.type === "changeImage") { field("image", "画像パス"); options("imageMode", "画像モード", [["", "指定なし"], ["static", "静止画"], ["gif", "GIF"]]); } if (action.type === "updateObject") panel.append(inputField("変更属性（JSONオブジェクト）", JSON.stringify(action.changes ?? {}), value => { try { const changes = JSON.parse(value); if (!object(changes)) throw new Error(); replaceData(() => { action.changes = changes; }); } catch { setStatus("変更属性はJSONオブジェクトで入力してください。", true); } }, "text")); break;
      }
    }
    function renderEventLibrary() {
      const list = $(`[data-story-event-list]`), actionBar = $(`[data-story-event-actions]`), folderActions = $(`[data-story-event-folder-actions]`), searchBox = $(`[data-story-event-search]`), panel = $(`[data-story-event-details]`);
      if (!working) return;
      const metadata = ensureEventFolders(working); actionBar.replaceChildren(button("＋ イベント", () => { let created; replaceData(() => { created = createEditorEvent(working, selectedId || working.scenes[0]?.id); }); selectedEventId = created.id; selectedActionIndex = 0; render(); }), button("複製", () => { const event = working.events?.find(entry => entry.id === selectedEventId); if (!event) return; let copy; replaceData(() => { copy = cloneEditorEvent(working, event.id); }); selectedEventId = copy.id; render(); }), button("削除", () => { const event = working.events?.find(entry => entry.id === selectedEventId); if (!event) return; const refs = eventReferences(working, event.id); if (refs.length) return setStatus(`参照中のため削除できません：${refs.join("、")}`, true); if (!window.confirm(`「${eventLabel(event)}」を削除しますか？`)) return; replaceData(() => deleteEditorEvent(working, event.id)); selectedEventId = working.events?.[0]?.id ?? ""; render(); }));
      folderActions.replaceChildren(); const folderSelect = document.createElement("select"); folderSelect.setAttribute("aria-label", "イベントフォルダー"); folderSelect.add(new Option("すべてのフォルダー", "")); const orderedFolders = [], visitedFolders = new Set(); const walkFolders = (parentId = null, depth = 0) => { for (const folder of metadata.eventFolders.filter(entry => (entry.parentId ?? null) === parentId).sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))) { if (visitedFolders.has(folder.id)) continue; visitedFolders.add(folder.id); orderedFolders.push({ folder, depth }); walkFolders(folder.id, depth + 1); } }; walkFolders(); for (const { folder, depth } of orderedFolders) folderSelect.add(new Option(`${"　".repeat(Math.min(depth, 6))}${folder.name}`, folder.id)); folderSelect.value = eventFolderFilter;
      folderSelect.addEventListener("change", () => { eventFolderFilter = folderSelect.value; renderEventLibrary(); });
      folderActions.append(folderSelect, button("＋ ルートフォルダー", () => { const name = window.prompt("フォルダー名"); if (!name?.trim()) return; replaceData(() => createEventFolder(working, name)); render(); }), button("＋ サブフォルダー", () => { if (!eventFolderFilter) return setStatus("親フォルダーを選択してください。"); const name = window.prompt("サブフォルダー名"); if (!name?.trim()) return; replaceData(() => createEventFolder(working, name, eventFolderFilter)); render(); }), button("名前変更", () => { const folder = metadata.eventFolders.find(entry => entry.id === eventFolderFilter); if (!folder) return setStatus("先にフォルダーを選択してください。"); const name = window.prompt("フォルダー名", folder.name); if (name?.trim()) replaceData(() => { folder.name = name.trim(); }); }), button("フォルダー削除", () => { const folder = metadata.eventFolders.find(entry => entry.id === eventFolderFilter); if (!folder) return setStatus("先にフォルダーを選択してください。"); if (window.confirm(`「${folder.name}」を削除しますか？中のイベントと子フォルダーは親へ移します。`)) { replaceData(() => deleteEventFolder(working, folder.id)); eventFolderFilter = folder.parentId ?? ""; render(); } }));
      list.replaceChildren(); const query = eventSearchText.trim().toLocaleLowerCase();
      for (const [index, event] of (working.events ?? []).entries()) {
        if (eventFolderFilter && metadata.eventFolderById[event.id] !== eventFolderFilter) continue;
        if (query && !`${eventLabel(event)} ${event.id}`.toLocaleLowerCase().includes(query)) continue;
        const refs = eventReferences(working, event.id), row = button(`${eventLabel(event)}｜${event.scene || "所属なし"}｜${refs.length}参照`, () => { selectedEventId = event.id; selectedActionIndex = 0; render(); }, "goe-story-event-row"); row.classList.toggle("is-active", event.id === selectedEventId); row.draggable = true;
        row.addEventListener("dragstart", dragEvent => { dragEvent.dataTransfer.setData("text/plain", String(index)); dragEvent.dataTransfer.effectAllowed = "move"; }); row.addEventListener("dragover", dragEvent => dragEvent.preventDefault()); row.addEventListener("drop", dragEvent => { dragEvent.preventDefault(); const from = Number(dragEvent.dataTransfer.getData("text/plain")); if (from !== index) { replaceData(() => { const [moved] = working.events.splice(from, 1); working.events.splice(index, 0, moved); }); } }); list.append(row);
      }
      searchBox.oninput = () => { eventSearchText = searchBox.value; renderEventLibrary(); };
      renderEventControls(panel, working.events?.find(entry => entry.id === selectedEventId), "library");
    }
    function renderFlagLibrary() {
      if (!working) return;
      const metadata = ensureFlagMetadata(working), list = $(`[data-story-flag-list]`), bar = $(`[data-story-flag-actions]`), folders = $(`[data-story-flag-folder-actions]`), searchBox = $(`[data-story-flag-search]`), panel = $(`[data-story-flag-details]`);
      bar.replaceChildren(button("＋ フラグ", () => { const name = window.prompt("表示名"); if (!name?.trim()) return; let id; replaceData(() => { id = createStoryFlag(working, name); }); selectedFlagId = id; render(); }), button("削除", () => { if (!selectedFlagId) return; const refs = flagReferences(working, selectedFlagId); if (refs.length) return setStatus(`使用中のため削除できません：${refs.join("、")}`, true); if (!window.confirm(`「${flagDisplayName(working, selectedFlagId)}」を削除しますか？`)) return; replaceData(() => deleteStoryFlag(working, selectedFlagId)); selectedFlagId = working.flags?.[0] ?? ""; render(); }));
      const folderSelect = document.createElement("select"); folderSelect.setAttribute("aria-label", "フラグフォルダー"); folderSelect.add(new Option("すべてのフラグ", ""));
      const ordered = [], visited = new Set(); const walk = (parentId = null, depth = 0) => { for (const folder of metadata.flagFolders.filter(entry => (entry.parentId ?? null) === parentId).sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))) { if (visited.has(folder.id)) continue; visited.add(folder.id); ordered.push({ folder, depth }); walk(folder.id, depth + 1); } }; walk();
      for (const { folder, depth } of ordered) folderSelect.add(new Option(`${"　".repeat(Math.min(depth, 6))}${folder.name}`, folder.id)); folderSelect.value = flagFolderFilter;
      folderSelect.onchange = () => { flagFolderFilter = folderSelect.value; renderFlagRows(); };
      folders.replaceChildren(folderSelect,
        button("＋ ルートフォルダー", () => { const name = window.prompt("フォルダー名"); if (!name?.trim()) return; replaceData(() => createFlagFolder(working, name)); render(); }),
        button("＋ サブフォルダー", () => { if (!flagFolderFilter) return setStatus("親フォルダーを選択してください。"); const name = window.prompt("サブフォルダー名"); if (!name?.trim()) return; replaceData(() => createFlagFolder(working, name, flagFolderFilter)); render(); }),
        button("名前変更", () => { const folder = metadata.flagFolders.find(item => item.id === flagFolderFilter); if (!folder) return setStatus("フォルダーを選んでください。"); const name = window.prompt("フォルダー名", folder.name); if (name?.trim()) replaceData(() => { folder.name = name.trim(); }); }),
        button("フォルダー削除", () => { const folder = metadata.flagFolders.find(item => item.id === flagFolderFilter); if (!folder) return setStatus("フォルダーを選んでください。"); if (window.confirm(`「${folder.name}」を削除しますか？フラグと子フォルダーは親へ移します。`)) { replaceData(() => deleteFlagFolder(working, folder.id)); flagFolderFilter = folder.parentId ?? ""; render(); } }));
      searchBox.value = flagSearchText; searchBox.oninput = () => { flagSearchText = searchBox.value; renderFlagRows(); };
      function renderFlagRows() {
        list.replaceChildren(); const query = flagSearchText.trim().toLocaleLowerCase();
        for (const id of working.flags ?? []) {
          if (flagFolderFilter && metadata.flagFolderById[id] !== flagFolderFilter) continue;
          const name = flagDisplayName(working, id); if (query && !`${name} ${id} ${metadata.flagMetadata[id]?.description ?? ""}`.toLocaleLowerCase().includes(query)) continue;
          const refs = flagReferences(working, id), row = button(`${name} (${id})｜${refs.length}箇所｜初期${(working.initialFlags ?? []).includes(id) ? "ON" : "OFF"}`, () => { selectedFlagId = id; renderFlagLibrary(); }, "goe-story-event-row"); row.classList.toggle("is-active", id === selectedFlagId); list.append(row);
        }
        if (!list.children.length) list.append(el("p", "フラグがありません。検索条件を変えるか新規作成してください。"));
      }
      renderFlagRows(); panel.replaceChildren();
      if (flagReturnContext) panel.append(button("イベント編集へ戻る", () => { const context = flagReturnContext; flagReturnContext = null; selectedEventId = context.eventId; selectedActionIndex = context.actionIndex ?? selectedActionIndex; const event = working.events?.find(entry => entry.id === context.eventId), action = event?.actions?.[context.actionIndex]; if (action?.type === "setFlag" && selectedFlagId) replaceData(() => { action.flag = selectedFlagId; }); if (context.selectedItem) { selectedItem = context.selectedItem; selectedItems = [{ ...context.selectedItem }]; } setEditorTab(context.tab); }));
      if (!working.flags?.includes(selectedFlagId)) { selectedFlagId = working.flags?.[0] ?? ""; }
      if (!selectedFlagId) { panel.append(el("p", "フラグを選択してください。")); return; }
      const refs = flagReferences(working, selectedFlagId), info = metadata.flagMetadata[selectedFlagId] ?? {};
      panel.append(el("h2", flagDisplayName(working, selectedFlagId)), inputField("表示名", info.name ?? selectedFlagId, value => replaceData(() => renameStoryFlag(working, selectedFlagId, value, info.description ?? "")), "text"), inputField("内部ID（変更不可）", selectedFlagId, () => {}, "text", { readonly: "readonly" }), inputField("説明・備考", info.description ?? "", value => replaceData(() => renameStoryFlag(working, selectedFlagId, info.name ?? selectedFlagId, value)), "text"));
      const initial = document.createElement("input"); initial.type = "checkbox"; initial.checked = (working.initialFlags ?? []).includes(selectedFlagId); initial.addEventListener("change", () => replaceData(() => setStoryFlagInitial(working, selectedFlagId, initial.checked))); const initialLabel = el("label", "新規開始時にON", "goe-story-check"); initialLabel.prepend(initial); panel.append(initialLabel);
      panel.append(selectField("分類フォルダー", metadata.flagFolderById[selectedFlagId] ?? "", [["", "未分類"], ...metadata.flagFolders.map(folder => [folder.id, folder.name])], value => replaceData(() => moveFlagToFolder(working, selectedFlagId, value || null))), el("h3", "使用箇所"), el("p", refs.length ? refs.join("\n") : "未使用。参照はありません。", "goe-story-help"));
    }
    function createDialogue() {
      if (!working) return;
      const id = uniqueId("dialogue_new", new Set((working.dialogues ?? []).map(item => item.id)));
      replaceData(() => { working.dialogues ??= []; working.dialogues.push({ id, name: "新しい会話", lines: [{ speaker: "", text: "" }] }); });
      selectedDialogueId = id; selectedLineIndex = previewLineIndex = 0; editorTab = "dialogues"; render();
    }
    function duplicateDialogue() {
      const original = currentDialogue(); if (!original) return;
      const copy = clone(original); copy.id = uniqueId(`${original.id}_copy`, new Set((working.dialogues ?? []).map(item => item.id)));
      replaceData(() => working.dialogues.splice(working.dialogues.indexOf(original) + 1, 0, copy)); selectedDialogueId = copy.id; selectedLineIndex = previewLineIndex = 0; render();
    }
    function deleteDialogue() {
      const current = currentDialogue(); if (!current) return;
      const refs = dialogueReferences(working, current.id);
      if (refs.length) return setStatus(`この会話は参照中のため削除できません：${refs.join("、")}`, true);
      if (!window.confirm(`会話「${current.id}」を削除しますか？`)) return;
      replaceData(() => { working.dialogues = working.dialogues.filter(item => item.id !== current.id); });
      selectedDialogueId = working.dialogues[0]?.id ?? ""; selectedLineIndex = previewLineIndex = 0; render();
    }
    function renderDialogueList() {
      dialogueList.replaceChildren();
      const actions = $(`[data-story-dialogue-actions]`); actions.replaceChildren(button("＋ 会話", createDialogue), button("複製", duplicateDialogue), button("削除", deleteDialogue));
      const folders = ensureDialogueFolders(working), folderActions = $(`[data-story-dialogue-folder-actions]`); folderActions.replaceChildren();
      const folderSelect = document.createElement("select"); folderSelect.setAttribute("aria-label", "会話フォルダー"); folderSelect.innerHTML = '<option value="">すべての会話</option>';
      const folderRows = [], visitedFolders = new Set(), walkFolder = (parentId = null, depth = 0) => { for (const folder of folders.dialogueFolders.filter(entry => (entry.parentId ?? null) === parentId).sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))) { if (visitedFolders.has(folder.id)) continue; visitedFolders.add(folder.id); folderRows.push({ folder, depth }); walkFolder(folder.id, depth + 1); } };
      walkFolder();
      for (const { folder, depth } of folderRows) folderSelect.add(new Option(`${"　".repeat(Math.min(depth, 6))}${folder.name}`, folder.id));
      folderSelect.value = dialogueSearchText.startsWith("folder:") ? dialogueSearchText.slice(7) : "";
      const folderQuery = folderSelect.value;
      const search = $(`[data-story-dialogue-search]`); search.value = dialogueSearchText.startsWith("folder:") ? "" : dialogueSearchText;
      const createFolder = button("＋ フォルダー", () => { const name = window.prompt("会話フォルダー名"); if (!name?.trim()) return; replaceData(() => { const id = createDialogueFolder(working, name); if (currentDialogue()) moveDialogueToFolder(working, currentDialogue().id, id); }); render(); });
      const createChildFolder = button("＋ サブフォルダー", () => { const parentId = folderSelect.value || null; if (!parentId) return setStatus("親フォルダーを選択してください。"); const name = window.prompt("サブフォルダー名"); if (!name?.trim()) return; replaceData(() => { const id = createDialogueFolder(working, name, parentId); if (currentDialogue()) moveDialogueToFolder(working, currentDialogue().id, id); }); render(); });
      const renameFolder = button("名前変更", () => { const folder = folders.dialogueFolders.find(entry => entry.id === folderSelect.value); if (!folder) return setStatus("変更するフォルダーを選んでください。"); const name = window.prompt("フォルダー名", folder.name); if (!name?.trim()) return; replaceData(() => { folder.name = name.trim(); }); });
      const removeFolder = button("フォルダー削除", () => { const folder = folders.dialogueFolders.find(entry => entry.id === folderSelect.value); if (!folder) return setStatus("削除するフォルダーを選んでください。"); if (!window.confirm(`「${folder.name}」を削除しますか？会話は親フォルダーへ移します。`)) return; replaceData(() => deleteDialogueFolder(working, folder.id)); dialogueSearchText = ""; render(); });
      folderActions.append(folderSelect, createFolder, createChildFolder, renameFolder, removeFolder);
      folderSelect.addEventListener("change", () => { dialogueSearchText = folderSelect.value ? `folder:${folderSelect.value}` : ""; renderDialogueList(); });
      search.oninput = () => { dialogueSearchText = search.value; renderDialogueList(); };
      const query = dialogueSearchText.startsWith("folder:") ? "" : dialogueSearchText.trim().toLocaleLowerCase();
      for (const dialogue of working.dialogues ?? []) {
        const assigned = folders.dialogueFolderById[dialogue.id] ?? "";
        if (folderQuery && assigned !== folderQuery) continue;
        if (query && !`${dialogue.name ?? ""} ${dialogue.id}`.toLocaleLowerCase().includes(query)) continue;
        const item = button(`${dialogue.name || dialogue.id}　(${dialogue.lines?.length ?? 0}ページ)`, () => { if (dialoguePreviewTimer) clearInterval(dialoguePreviewTimer); dialoguePreviewTimer = null; selectedDialogueId = dialogue.id; selectedLineIndex = previewLineIndex = 0; render(); });
        item.classList.toggle("is-active", dialogue.id === selectedDialogueId); dialogueList.append(item);
      }
      if (!(working.dialogues ?? []).length) dialogueList.append(el("p", "会話がありません。「新しい会話」から作成してください。"));
      else if (!dialogueList.children.length) dialogueList.append(el("p", "条件に合う会話がありません。"));
    }
    function renderDialoguePreview() {
      dialoguePreview.replaceChildren();
      const dialogue = currentDialogue();
      if (!dialogue) { dialoguePreview.append(el("p", "会話を選択してください。")); return; }
      const sceneChoices = working.scenes ?? [];
      if (!sceneChoices.some(entry => entry.id === previewSceneId)) previewSceneId = scene()?.id ?? sceneChoices[0]?.id ?? "";
      const sceneSelect = selectField("会話の初期背景", previewSceneId, sceneChoices.map(entry => [entry.id, `${entry.name || entry.id} (${entry.id})`]), value => { previewSceneId = value; renderDialoguePreview(); }); dialoguePreview.append(sceneSelect);
      const previewScene = sceneChoices.find(entry => entry.id === previewSceneId);
      const stage = el("div", undefined, "goe-story-dialogue-stage");
      const line = dialogue.lines?.[previewLineIndex] ?? null;
      const bgPath = line?.background || previewScene?.background;
      if (bgPath) { const bg = document.createElement("img"); bg.className = "goe-story-dialogue-background"; bg.src = bgPath; bg.alt = `背景：${line?.background ? "会話ページ" : previewScene?.name || previewScene?.id}`; stage.append(bg); }
      if (line) { const swapBackground = button("背景を交換", () => { selectedLineIndex = previewLineIndex; openAssetPicker("dialogueBackground", "background"); }, "goe-story-dialogue-background-swap"); swapBackground.setAttribute("aria-label", "ページ背景を交換"); stage.append(swapBackground); }
      const pageObjects = [...(line?.objects ?? [])];
      if (line?.portrait && !pageObjects.some(item => item.image === line.portrait)) pageObjects.push({ image: line.portrait, x: .5, y: 1, width: .42, anchor: "bottom-center", layer: 1, legacyPortrait: true });
      for (const entry of pageObjects) {
        if (!entry?.image) continue;
        const wrapper = el("div", undefined, "goe-story-page-object");
        wrapper.style.left = `${Math.max(0, Math.min(1, Number(entry.x ?? .5)) * 100)}%`; wrapper.style.top = `${Math.max(0, Math.min(1, Number(entry.y ?? 1)) * 100)}%`; wrapper.style.width = `${Math.max(.01, Math.min(1, Number(entry.width ?? .25)) * 100)}%`;
        wrapper.style.zIndex = String(Number(entry.layer ?? 1)); wrapper.style.opacity = String(Number(entry.opacity ?? 1));
        if (entry.anchor === "bottom-center") wrapper.style.transform = "translate(-50%, -100%)"; else if (entry.anchor === "center") wrapper.style.transform = "translate(-50%, -50%)";
        const img = document.createElement("img"); img.src = assetUrls.get(entry.image) ?? entry.image; img.alt = entry.label || "配置画像"; if (entry.flipX) img.style.transform = "scaleX(-1)"; wrapper.append(img);
        const swapImage = button("画像を交換", () => {
          selectedLineIndex = previewLineIndex;
          if (entry.legacyPortrait) openAssetPicker("dialoguePortrait", "person");
          else openAssetPicker("dialogueObjectReplace", "all", line.objects.findIndex(item => item.id === entry.id));
        }, "goe-story-page-object-swap");
        swapImage.setAttribute("aria-label", `${entry.label || "配置画像"}を交換`); wrapper.append(swapImage);
        if (!entry.legacyPortrait) {
          const resize = button("", () => {}, "goe-story-page-resize"); resize.setAttribute("aria-label", "画像サイズ変更"); wrapper.append(resize);
          let gesture = null;
          const begin = (event, resizing) => { if (event.button !== undefined && event.button !== 0) return; event.preventDefault(); event.stopPropagation(); wrapper.setPointerCapture(event.pointerId); gesture = { x: event.clientX, y: event.clientY, startX: Number(entry.x ?? .5), startY: Number(entry.y ?? 1), startWidth: Number(entry.width ?? .25), rect: stage.getBoundingClientRect(), resizing }; };
          wrapper.addEventListener("pointerdown", event => { if (event.target.closest("button")) return; begin(event, false); }); resize.addEventListener("pointerdown", event => begin(event, true));
          wrapper.addEventListener("pointermove", event => { if (!gesture) return; const dx = (event.clientX - gesture.x) / gesture.rect.width, dy = (event.clientY - gesture.y) / gesture.rect.height; if (gesture.resizing) wrapper.style.width = `${Math.max(4, Math.min(100, (gesture.startWidth + dx) * 100))}%`; else { wrapper.style.left = `${Math.max(0, Math.min(1, gesture.startX + dx)) * 100}%`; wrapper.style.top = `${Math.max(0, Math.min(1, gesture.startY + dy)) * 100}%`; } });
          wrapper.addEventListener("pointerup", event => { if (!gesture) return; const dx = (event.clientX - gesture.x) / gesture.rect.width, dy = (event.clientY - gesture.y) / gesture.rect.height; const updated = { ...entry, ...(gesture.resizing ? { width: Math.max(.04, Math.min(1, gesture.startWidth + dx)) } : { x: Math.max(0, Math.min(1, gesture.startX + dx)), y: Math.max(0, Math.min(1, gesture.startY + dy)) }) }; gesture = null; replaceData(() => { const index = line.objects.findIndex(item => item.id === entry.id); if (index >= 0) line.objects[index] = updated; }); });
        }
        stage.append(wrapper);
      }
      const box = el("div", undefined, "goe-story-dialogue-box");
      if (line) {
        const speaker = el("strong", line.speakerVisible === false ? "" : line.speaker || ""); speaker.hidden = line.speakerVisible === false || !line.speaker;
        const text = el("span", line.text || "（ダブルクリックして台詞を入力）"); text.classList.add("goe-story-inline-text"); text.title = "ダブルクリックして台詞を編集";
        const editText = event => {
          event?.preventDefault(); event?.stopPropagation();
          const editor = document.createElement("textarea"); editor.className = "goe-story-inline-text-editor"; editor.setAttribute("aria-label", "セリフを直接編集"); editor.value = line.text || ""; text.replaceWith(editor); editor.focus(); editor.select();
          let finished = false;
          const finish = save => {
            if (finished) return; finished = true;
            if (save && editor.value !== line.text) { const value = editor.value; selectedLineIndex = previewLineIndex; replaceData(() => { const page = currentDialogue()?.lines?.[previewLineIndex]; if (page) page.text = value; }); }
            else if (!save && editor.isConnected) editor.replaceWith(text);
            if (save) renderDialogues();
          };
          editor.addEventListener("blur", () => finish(true));
          editor.addEventListener("keydown", keyEvent => { if (keyEvent.key === "Escape") { keyEvent.preventDefault(); finish(false); } else if (keyEvent.key === "Enter" && !keyEvent.shiftKey && !keyEvent.isComposing) { keyEvent.preventDefault(); finish(true); } });
        };
        text.addEventListener("dblclick", editText);
        box.append(speaker, text);
        const editButton = button("台詞を編集", editText, "goe-story-dialogue-edit"); box.append(editButton);
      }
      else box.append(el("span", "この会話は終了です。"));
      const textbox = line?.textbox ?? {};
      box.hidden = textbox.visible === false;
      box.style.left = `${Number.isFinite(textbox.x) ? textbox.x * 100 : 3}%`; box.style.top = `${Number.isFinite(textbox.y) ? textbox.y * 100 : 72}%`; box.style.right = "auto"; box.style.bottom = "auto"; box.style.width = `${Number.isFinite(textbox.width) ? textbox.width * 100 : 94}%`; if (Number.isFinite(textbox.height)) box.style.height = `${textbox.height * 100}%`;
      const next = button("▷", () => { previewLineIndex = previewLineIndex < (dialogue.lines?.length ?? 0) ? previewLineIndex + 1 : 0; renderDialoguePreview(); }, "goe-story-dialogue-next"); next.setAttribute("aria-label", previewLineIndex < (dialogue.lines?.length ?? 0) ? "次のページ" : "最初のページへ"); box.append(next);
      if (line) {
        box.classList.add("is-editable");
        const resize = button("", () => {}, "goe-story-dialogue-box-resize"); resize.setAttribute("aria-label", "テキストボックスのサイズ変更"); box.append(resize);
        let gesture = null;
        const beginBoxGesture = (event, resizing) => {
          if (event.button !== undefined && event.button !== 0) return;
          event.preventDefault(); event.stopPropagation(); box.setPointerCapture(event.pointerId);
          gesture = { x: event.clientX, y: event.clientY, rect: stage.getBoundingClientRect(), resizing,
            left: Number(textbox.x ?? .03), top: Number(textbox.y ?? .72), width: Number(textbox.width ?? .94), height: Number(textbox.height ?? .25) };
        };
        box.addEventListener("pointerdown", event => { if (event.target.closest("button, textarea, .goe-story-inline-text")) return; beginBoxGesture(event, false); });
        resize.addEventListener("pointerdown", event => beginBoxGesture(event, true));
        box.addEventListener("pointermove", event => {
          if (!gesture) return;
          const dx = (event.clientX - gesture.x) / gesture.rect.width, dy = (event.clientY - gesture.y) / gesture.rect.height;
          if (gesture.resizing) {
            box.style.width = `${clamp(gesture.width + dx, .1, 1) * 100}%`;
            box.style.height = `${clamp(gesture.height + dy, .08, 1) * 100}%`;
          } else {
            box.style.left = `${clamp(gesture.left + dx, 0, 1 - gesture.width) * 100}%`;
            box.style.top = `${clamp(gesture.top + dy, 0, 1 - gesture.height) * 100}%`;
          }
        });
        const finishBoxGesture = event => {
          if (!gesture) return;
          const dx = (event.clientX - gesture.x) / gesture.rect.width, dy = (event.clientY - gesture.y) / gesture.rect.height;
          const updated = gesture.resizing
            ? { width: clamp(gesture.width + dx, .1, 1), height: clamp(gesture.height + dy, .08, 1) }
            : { x: clamp(gesture.left + dx, 0, 1 - gesture.width), y: clamp(gesture.top + dy, 0, 1 - gesture.height) };
          gesture = null;
          replaceData(() => { const page = currentDialogue()?.lines?.[selectedLineIndex]; if (page) page.textbox = { ...(page.textbox ?? {}), ...updated }; });
        };
        box.addEventListener("pointerup", finishBoxGesture); box.addEventListener("pointercancel", finishBoxGesture);
      }
      stage.append(box); dialoguePreview.append(stage);
      const thumbnails = $(`[data-story-page-thumbnails]`); thumbnails.replaceChildren();
      for (const [index, page] of (dialogue.lines ?? []).entries()) { const thumb = button("", () => { previewLineIndex = selectedLineIndex = index; renderDialogues(); }, "goe-story-page-thumb"); thumb.draggable = true; thumb.classList.toggle("is-active", index === selectedLineIndex); thumb.dataset.pageIndex = String(index); if (page.background || previewScene?.background) { const image = document.createElement("img"); image.src = page.background || previewScene.background; image.alt = ""; thumb.append(image); } thumb.append(el("span", `${index + 1}. ${page.speaker || "ナレーション"}\n${page.text || "（セリフなし）"}`)); thumb.addEventListener("dragstart", event => { event.dataTransfer.setData("text/plain", String(index)); event.dataTransfer.effectAllowed = "move"; }); thumb.addEventListener("dragover", event => event.preventDefault()); thumb.addEventListener("drop", event => { event.preventDefault(); const from = Number(event.dataTransfer.getData("text/plain")); if (from === index) return; replaceData(() => reorderDialoguePages(dialogue, from, index)); selectedLineIndex = previewLineIndex = index; render(); }); thumbnails.append(thumb); }
      const pageActions = $(`[data-story-page-actions]`); pageActions.replaceChildren();
      pageActions.append(button("◀ 前へ", () => { selectedLineIndex = previewLineIndex = Math.max(0, selectedLineIndex - 1); renderDialogues(); }), el("span", `ページ ${selectedLineIndex + 1} / ${dialogue.lines.length}`, "goe-story-page-counter"), button("次へ ▶", () => { selectedLineIndex = previewLineIndex = Math.min(dialogue.lines.length - 1, selectedLineIndex + 1); renderDialogues(); }), button(dialoguePreviewTimer ? "⏸ 自動送りを停止" : "▶ 自動送り", () => {
        if (dialoguePreviewTimer) { clearInterval(dialoguePreviewTimer); dialoguePreviewTimer = null; renderDialogues(); setStatus("自動送りを一時停止しました。"); return; }
        previewLineIndex = selectedLineIndex; renderDialoguePreview();
        dialoguePreviewTimer = setInterval(() => { previewLineIndex++; if (previewLineIndex >= dialogue.lines.length) { clearInterval(dialoguePreviewTimer); dialoguePreviewTimer = null; previewLineIndex = Math.max(0, dialogue.lines.length - 1); } selectedLineIndex = previewLineIndex; renderDialogues(); }, 3200);
        renderDialogues(); setStatus("自動送り中です。もう一度押すと停止します。");
      }));
    }
    function renderDialogueDetails() {
      dialogueDetails.replaceChildren(); const dialogue = currentDialogue();
      if (eventReturnContext) dialogueDetails.append(button("イベント編集へ戻る", () => { const context = eventReturnContext; eventReturnContext = null; selectedEventId = context.eventId; if (context.selectedItem) { selectedItem = context.selectedItem; selectedItems = [{ ...context.selectedItem }]; } setEditorTab(context.tab); }));
      if (!dialogue) { dialogueDetails.append(el("p", "左側から会話を選ぶか、新しい会話を作成してください。")); return; }
      dialogueDetails.append(el("h2", `会話：${dialogue.name || dialogue.id}`), inputField("会話名", dialogue.name ?? dialogue.id, value => replaceData(() => { dialogue.name = value; }), "text"), inputField("会話ID（参照用）", dialogue.id, () => {}, "text", { readonly: "readonly" }));
      const refs = dialogueReferences(working, dialogue.id);
      dialogueDetails.append(el("p", refs.length ? `参照元：${refs.join("、")}` : "イベントからまだ参照されていません。イベントの dialogue 命令でこのIDを指定してください。", "goe-story-help"));
      if (working.events?.length) {
        if (!working.events.some(event => event.id === selectedEventId)) selectedEventId = refs.length ? working.events.find(event => refs.some(ref => ref.startsWith(`イベント ${event.id} `)))?.id ?? working.events[0].id : working.events[0].id;
        dialogueDetails.append(selectField("会話を追加するイベント", selectedEventId, working.events.map(event => [event.id, `${event.id}${event.scene ? ` (${event.scene})` : ""}`]), value => { selectedEventId = value; }));
        dialogueDetails.append(button("選択イベントにこの会話を追加", () => {
          const event = working.events.find(entry => entry.id === selectedEventId); if (!event) return setStatus("追加先イベントが見つかりません。", true);
          if ((event.actions ?? []).some(action => action?.type === "dialogue" && action.id === dialogue.id)) return setStatus(`イベント ${event.id} はすでにこの会話を呼び出しています。`);
          replaceData(() => attachDialogue(working, event.id, dialogue.id));
        }));
      }
      const folderMetadata = ensureDialogueFolders(working), folderSelect = selectField("分類フォルダー", folderMetadata.dialogueFolderById[dialogue.id] ?? "", [["", "未分類"], ...folderMetadata.dialogueFolders.map(folder => [folder.id, folder.name])], value => replaceData(() => moveDialogueToFolder(working, dialogue.id, value || null)));
      dialogueDetails.append(folderSelect);
      const endOptions = [["", "なし"], ...(working.events ?? []).map(event => [event.id, `${event.id}${event.scene ? ` (${event.scene})` : ""}`])];
      dialogueDetails.append(selectField("会話終了時イベント", dialogue.onEnd ?? "", endOptions, value => replaceData(() => { if (value) dialogue.onEnd = value; else delete dialogue.onEnd; })));
      const heading = el("h3", "セリフ一覧"); dialogueDetails.append(heading);
      const lineActions = el("div", undefined, "goe-story-actions");
      lineActions.append(button("＋ 次のページ（設定を継承）", () => { replaceData(() => createDialoguePage(dialogue, selectedLineIndex)); selectedLineIndex++; previewLineIndex = selectedLineIndex; render(); }), button("ページを複製", () => { replaceData(() => duplicateDialoguePage(dialogue, selectedLineIndex)); selectedLineIndex++; previewLineIndex = selectedLineIndex; render(); }));
      const line = dialogue.lines?.[selectedLineIndex];
      if (line && dialogue.lines.length > 1) lineActions.append(button("ページを削除", () => { replaceData(() => deleteDialoguePage(dialogue, selectedLineIndex)); selectedLineIndex = Math.min(selectedLineIndex, dialogue.lines.length - 1); previewLineIndex = selectedLineIndex; render(); }));
      dialogueDetails.append(lineActions);
      const lineList = el("div", undefined, "goe-story-dialogue-lines");
      for (const [index, entry] of (dialogue.lines ?? []).entries()) { const lineButton = button(`${index + 1}. ${entry.speaker || "ナレーション"}｜${entry.text || "（セリフなし）"}`, () => { selectedLineIndex = index; previewLineIndex = index; render(); }); lineButton.classList.toggle("is-active", index === selectedLineIndex); lineList.append(lineButton); }
      dialogueDetails.append(lineList);
      if (!line) return;
      dialogueDetails.append(inputField("話者名（空欄で非表示）", line.speaker ?? "", value => replaceData(() => { line.speaker = value; }), "text"), inputField("セリフ・ナレーション", line.text ?? "", value => replaceData(() => { line.text = value; }), "text"));
      const pageImageActions = el("div", undefined, "goe-story-actions");
      pageImageActions.append(button("ページ背景を選ぶ…", () => openAssetPicker("dialogueBackground", "background")), button("人物・画像を追加…", () => openAssetPicker("dialogueObject", "person")), button("背景を会話の初期背景へ戻す", () => { replaceData(() => { delete line.background; }); }));
      if (line.portrait) pageImageActions.append(button("旧形式の立ち絵を差し替え…", () => openAssetPicker("dialoguePortrait", "person")));
      if (line.portrait) pageImageActions.append(button("旧形式の立ち絵を外す", () => replaceData(() => setDialoguePortrait(dialogue, selectedLineIndex, ""))));
      dialogueDetails.append(pageImageActions);
      dialogueDetails.append(button("テキスト位置を標準に戻す", () => replaceData(() => { line.textbox = { ...(line.textbox ?? {}), x: .03, y: .72 }; })));
      const selectedObjects = line.objects ?? [];
      for (const [index, entry] of selectedObjects.entries()) {
        const controls = el("div", undefined, "goe-story-page-object-controls"); controls.append(el("strong", entry.label || `配置画像 ${index + 1}`));
        controls.append(inputField("画像パス", entry.image ?? "", value => replaceData(() => { entry.image = value; }), "text", { placeholder: "./asset/…" }));
        controls.append(button("画像を差し替え…", () => openAssetPicker("dialogueObjectReplace", "all", index)));
        controls.append(inputField("X", entry.x ?? .5, value => replaceData(() => { entry.x = value; }), "number", { min: "0", max: "1", step: ".01" }), inputField("Y", entry.y ?? 1, value => replaceData(() => { entry.y = value; }), "number", { min: "0", max: "1", step: ".01" }), inputField("幅", entry.width ?? .25, value => replaceData(() => { entry.width = value; }), "number", { min: ".01", max: "1", step: ".01" }));
        controls.append(selectField("アンカー", entry.anchor ?? "bottom-center", [["bottom-center", "下中央"], ["center", "中央"], ["top-left", "左上"]], value => replaceData(() => { entry.anchor = value; })), inputField("レイヤー", entry.layer ?? index + 1, value => replaceData(() => { entry.layer = value; }), "number", { min: "0", max: "999", step: "1" }), inputField("透明度", entry.opacity ?? 1, value => replaceData(() => { entry.opacity = value; }), "number", { min: "0", max: "1", step: ".05" }));
        const flip = document.createElement("input"); flip.type = "checkbox"; flip.checked = !!entry.flipX; flip.addEventListener("change", () => replaceData(() => { entry.flipX = flip.checked; })); const flipLabel = el("label", "左右反転", "goe-story-check"); flipLabel.prepend(flip); controls.append(flipLabel);
        controls.append(button("この画像を削除", () => replaceData(() => { line.objects.splice(index, 1); }))); dialogueDetails.append(controls);
      }
      const advanced = document.createElement("details"); advanced.className = "goe-story-advanced"; const summary = el("summary", "ページの詳細設定"); advanced.append(summary);
      const speakerToggle = document.createElement("input"); speakerToggle.type = "checkbox"; speakerToggle.checked = line.speakerVisible !== false; speakerToggle.addEventListener("change", () => replaceData(() => { line.speakerVisible = speakerToggle.checked; })); const speakerLabel = el("label", "話者名を表示", "goe-story-check"); speakerLabel.prepend(speakerToggle); advanced.append(speakerLabel);
      const boxToggle = document.createElement("input"); boxToggle.type = "checkbox"; boxToggle.checked = line.textbox?.visible !== false; boxToggle.addEventListener("change", () => replaceData(() => { line.textbox ??= {}; line.textbox.visible = boxToggle.checked; })); const boxLabel = el("label", "テキストボックスを表示", "goe-story-check"); boxLabel.prepend(boxToggle); advanced.append(boxLabel);
      const textbox = line.textbox ?? {};
      for (const [key, label] of [["x", "位置 X"], ["y", "位置 Y"], ["width", "幅"], ["height", "高さ"]]) advanced.append(inputField(label, textbox[key] ?? ({ x: .03, y: .72, width: .94, height: .25 })[key], value => replaceData(() => { line.textbox ??= {}; line.textbox[key] = value; }), "number", { min: "0", max: "1", step: ".01" }));
      advanced.append(el("p", "BGM切替・ページ遷移演出は現行ストーリー再生エンジンに命令がないため、ここでは設定しません。"));
      dialogueDetails.append(advanced);
    }
    function renderDialogues() { renderDialogueList(); renderDialoguePreview(); renderDialogueDetails(); }
    function undo() { if (!working || !undoStack.length) return; redoStack.push(serialize(working)); working = parse(undoStack.pop()); selectedId = working.scenes.some(item => item.id === selectedId) ? selectedId : working.scenes[0]?.id; dirty = true; refreshSourceLabel(); scheduleDraftSave(); render(); }
    function redoAction() { if (!working || !redoStack.length) return; undoStack.push(serialize(working)); working = parse(redoStack.pop()); dirty = true; refreshSourceLabel(); scheduleDraftSave(); render(); }
    function renderPreviewControls(panel) {
      const block = el("section", undefined, "goe-story-condition-editor"); block.append(el("h3", "ゲーム動作プレビュー"));
      block.append(el("p", "作業用コピーだけを使います。本編セーブ・JSONには書き込みません。", "goe-story-help"));
      block.append(button("開始シーンから再生", () => void beginStoryPreview(working.start)), button("現在のシーンから再生", () => void beginStoryPreview(previewSceneBeforeRun || selectedId)));
      block.append(selectField("任意の開始シーン", previewStartScene || working.start || selectedId, working.scenes.map(item => [item.id, `${item.name || item.id} (${item.id})`]), value => { previewStartScene = value; }), button("選択シーンから再生", () => void beginStoryPreview(previewStartScene || selectedId)));
      block.append(button("プレビュー状態をリセット", () => void beginStoryPreview(previewStartScene || working.start || selectedId)));
      block.append(el("h3", "プレビューフラグ（作業用）"));
      for (const id of working.flags ?? []) {
        const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.checked = previewFlags.has(id); toggle.addEventListener("change", () => { if (previewEngine) { previewEngine.setFlag(id, toggle.checked); void previewEngine.run({}); } else { if (toggle.checked) previewFlags.add(id); else previewFlags.delete(id); renderCanvas(); } });
        const row = el("label", `${flagDisplayName(working, id)} (${id})`, "goe-story-check"); row.prepend(toggle); block.append(row);
      }
      block.append(button("フラグを初期値へ戻す", () => { previewFlags = new Set(working.initialFlags ?? []); if (previewEngine) { for (const id of working.flags ?? []) previewEngine.setFlag(id, previewFlags.has(id)); void previewEngine.run({}); } else renderCanvas(); }));
      const debugToggle = document.createElement("input"); debugToggle.type = "checkbox"; debugToggle.checked = previewDebugVisible; debugToggle.addEventListener("change", () => { previewDebugVisible = debugToggle.checked; renderDetails(); }); const debugLabel = el("label", "デバッグ情報を表示", "goe-story-check"); debugLabel.prepend(debugToggle); block.append(debugLabel);
      if (previewDebugVisible) {
        const state = previewSnapshot(), debug = el("section", undefined, "goe-story-preview-debug"); debug.append(el("h3", "プレビュー診断"));
        debug.append(el("p", `現在のシーン：${working.scenes.find(entry => entry.id === state?.sceneId)?.name || state?.sceneId || selectedId || "未開始"}`));
        debug.append(el("p", `実行中イベント：${state?.execution?.eventId || "なし"} / 命令：${state?.execution ? state.execution.nextAction + 1 : "—"}`));
        debug.append(el("p", `完了イベント：${(state?.completedEvents ?? []).join(", ") || "なし"}`));
        debug.append(el("p", `現在のフラグ：${(state?.flags ?? [...previewFlags]).map(id => `${flagDisplayName(working, id)} (${id})`).join("、") || "すべてOFF"}`));
        debug.append(el("h4", "イベント履歴")); debug.append(el("pre", previewEventHistory.join("\n") || "まだありません。"));
        debug.append(el("h4", "フラグ変更履歴")); debug.append(el("pre", previewFlagHistory.join("\n") || "まだありません。")); panel.append(debug);
      }
      panel.append(block);
    }
    function renderDetails() {
      details.replaceChildren(); const current = scene(); if (!current) { details.append(el("p", "シーン情報を表示します。")); return; }
      if (mode === "preview") { details.append(el("h2", `プレビュー：${current.name || current.id}`), el("p", "フラグを切り替えて条件付き表示を確認できます。ここでの変更はJSONに保存されません。", "goe-story-help")); renderPreviewControls(details); return; }
      renderSceneControls(details, current); renderItemControls(details);
    }
    function render() {
      sceneLayout.hidden = editorTab !== "scenes";
      dialogueLayout.hidden = editorTab !== "dialogues";
      eventLayout.hidden = editorTab !== "events";
      flagLayout.hidden = editorTab !== "flags";
      actionBar.hidden = editorTab !== "scenes";
      updateActionBar();
      if (editorTab === "dialogues") { renderDialogues(); return; }
      if (editorTab === "events") { renderEventLibrary(); return; }
      if (editorTab === "flags") { renderFlagLibrary(); return; }
      const sceneScroll = sceneList.scrollTop, itemScroll = $(".goe-story-item-list")?.scrollTop ?? 0;
      sceneActions.replaceChildren(); if (working) setupSceneActions(sceneActions);
      renderList(); renderCanvas(); renderDetails();
      sceneList.scrollTop = sceneScroll; const list = $(".goe-story-item-list"); if (list) list.scrollTop = itemScroll;
    }
    function installData(data, label) {
      if (dialoguePreviewTimer) clearInterval(dialoguePreviewTimer); dialoguePreviewTimer = null; if (autosaveTimer) clearTimeout(autosaveTimer); autosaveTimer = null; hotspotCreationArmed = false;
      source = label; sourceFingerprint = storyFingerprint(data); let selectedData = data, restoredDraft = null, recoveryNotice = "";
      try {
        const rawDraft = window.localStorage.getItem(storyDraftKey(source, sourceFingerprint));
        if (rawDraft) {
          const draft = parseStoryDraft(rawDraft), differs = draft.baseFingerprint !== sourceFingerprint || JSON.stringify(draft.data) !== JSON.stringify(data);
          if (draft.source === source && differs && window.confirm(`このデータの自動保存済み作業があります（${new Date(draft.savedAt).toLocaleString()}）。作業内容を復元しますか？\n「キャンセル」を選ぶと読み込んだJSONから開きます。自動保存データは削除しません。`)) { selectedData = draft.data; restoredDraft = draft; }
        }
      } catch (error) { recoveryNotice = `自動保存データを読み取れません。元データから開きます。保存データは変更していません。${error.message}`; }
      working = clone(selectedData); ensureEditorMetadata(working); ensureFlagMetadata(working); dirty = !!restoredDraft;
      selectedId = working.scenes[0]?.id ?? ""; selectedFolderId = sceneFolderId(working, selectedId); folderFocused = false; collapsedFolderIds = new Set();
      selectedDialogueId = working.dialogues?.[0]?.id ?? ""; selectedLineIndex = previewLineIndex = 0; previewSceneId = selectedId; selectedEventId = working.events?.[0]?.id ?? ""; selectedFlagId = working.flags?.[0] ?? "";
      previewFlags = new Set(working.initialFlags ?? []); clearItemSelection(); copiedItems = []; editorTab = "scenes"; undoStack = []; redoStack = [];
      refreshSourceLabel(); showAutosaveStatus(restoredDraft ? `復元済み ${new Date(restoredDraft.savedAt).toLocaleString()}` : "待機中"); render();
      setStatus(recoveryNotice || `読み込みました。シーン ${working.scenes.length} 件・会話 ${working.dialogues?.length ?? 0} 件。元ファイルは変更されません。${restoredDraft ? "自動保存した作業コピーを復元しました。" : ""}`, !!recoveryNotice);
    }
    function mayReplace() { return !dirty || window.confirm("未保存の変更を破棄して別のストーリーデータを読み込みますか？"); }
    async function loadUrl(url, label) { if (!mayReplace()) return; try { const response = await fetch(url, { cache: "no-store" }); if (!response.ok) throw new Error(`HTTP ${response.status}`); installData(parse(await response.text()), label); } catch (error) { setStatus(`読み込みに失敗しました。編集中データは保持しました。${error.message}`, true); } }
    async function loadFile(file) { if (!file) return; try { const data = parse(await file.text()); if (mayReplace()) installData(data, `ファイル：${file.name}`); } catch (error) { setStatus(`読み込みに失敗しました。編集中データは保持しました。${error.message}`, true); } finally { fileInput.value = ""; } }
    function exportData() {
      if (!working) return setStatus("先にストーリーデータを読み込んでください。", true);
      const result = validate(working, assets.length ? new Set(assets.map(asset => asset.path).filter(Boolean)) : null);
      if (result.errors.length) return setStatus(`出力を中止しました。${result.errors.join(" / ")}`, true);
      if (result.warnings.length && !window.confirm(`確認が必要な項目があります。警告付きでJSONを出力しますか？\n${result.warnings.join("\n")}`)) return;
      const blob = new Blob([serialize(working)], { type: "application/json;charset=utf-8" }), link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = source.includes("開発検証") || source.includes("s9d") ? "story-dev-edited.json" : "story-edited.json"; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1200); setStatus(`JSONを出力しました。${result.warnings.length ? `確認警告 ${result.warnings.length} 件。` : ""}作業コピーは維持しています。`);
    }
    async function chooseFolder(preferredKind = "all") {
      if (!window.showDirectoryPicker) return setStatus("このブラウザーではフォルダー参照が使えません。画像パスを直接入力してください。", true);
      try {
        const handle = await window.showDirectoryPicker({ mode: "read" });
        await useAssetDirectory(handle, preferredKind);
        try { await rememberAssetDirectory(handle); setStatus(`素材 ${assets.length} 件を一覧化しました。次回以降の再選択を簡略化できます。読み取り専用で参照しています。`); }
        catch { setStatus(`素材 ${assets.length} 件を一覧化しました。ブラウザーがフォルダー選択の保存を許可しないため、次回は再選択が必要です。`); }
      } catch (error) { if (error.name !== "AbortError") setStatus(`フォルダーを読み込めません。${error.message} 画像パスを直接入力できます。`, true); }
    }
    async function enumerateDirectory(handle, prefix, basePath) {
      for await (const [name, child] of handle.entries()) {
        if (child.kind === "directory") await enumerateDirectory(child, `${prefix}${name}/`, basePath);
        else if (isSupportedAssetFile(name)) {
          const rel = `${prefix}${name}`, path = basePath ? `${basePath}/${rel}`.replace(/\\/g, "/") : null;
          assets.push({ name, path, type: storyAssetType(name), handle: child });
        }
      }
    }
    function openAssetDirectoryDb() {
      return new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error("IndexedDBを利用できません。"));
        const request = window.indexedDB.open("gene-order-goe-assets", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("folders");
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
    }
    async function readRememberedAssetDirectory() {
      const dbHandle = await openAssetDirectoryDb();
      return new Promise((resolve, reject) => { const request = dbHandle.transaction("folders", "readonly").objectStore("folders").get("story-assets"); request.onsuccess = () => { dbHandle.close(); resolve(request.result ?? null); }; request.onerror = () => { dbHandle.close(); reject(request.error); }; });
    }
    async function rememberAssetDirectory(handle) {
      const dbHandle = await openAssetDirectoryDb();
      return new Promise((resolve, reject) => { const transaction = dbHandle.transaction("folders", "readwrite"); transaction.objectStore("folders").put(handle, "story-assets"); transaction.oncomplete = () => { dbHandle.close(); resolve(); }; transaction.onerror = () => { dbHandle.close(); reject(transaction.error); }; });
    }
    function assetDirectoryBase(handle) {
      const name = handle.name.toLowerCase();
      return name === "asset" ? "./asset" : ["character", "charactergif"].includes(name) ? `./asset/${handle.name}` : ["background", "gene", "object", "person", "event", "somewhere_today"].includes(name) ? `./asset/story/${handle.name}` : name === "story" ? "./asset/story" : null;
    }
    async function useAssetDirectory(handle, preferredKind = "all") {
      assetHandles = [handle]; assets = [];
      await enumerateDirectory(handle, "", assetDirectoryBase(handle));
      renderAssetPanel(); renderAssetPanel($("[data-story-modal-assets]"));
      const usage = assetPane?.querySelector("[data-story-asset-kind]"); if (usage) { usage.value = preferredKind; usage.dispatchEvent(new Event("change")); }
    }
    async function restoreAssetDirectory() {
      if (!window.showDirectoryPicker || !window.indexedDB) return;
      try { const handle = await readRememberedAssetDirectory(); if (handle && await handle.queryPermission?.({ mode: "read" }) === "granted") await useAssetDirectory(handle); }
      catch { /* 手動フォルダー選択を利用 */ }
    }
    function renderAssetPanel(panel = $("[data-story-assets]")) {
      if (!panel) return; panel.replaceChildren();
      panel.append(button("素材フォルダーを選択・再読込", () => chooseFolder()));
      const filter = document.createElement("input"); filter.placeholder = "ファイル名検索"; filter.setAttribute("aria-label", "素材検索"); panel.append(filter);
      const usage = document.createElement("select"); usage.dataset.storyAssetKind = ""; usage.setAttribute("aria-label", "素材の種類"); usage.innerHTML = '<option value="all">すべて</option><option value="background">背景素材</option><option value="gene">探索GENE素材</option><option value="object">小物素材</option><option value="person">人物素材</option><option value="event">イベントCG</option><option value="character">戦闘用PNG</option><option value="characterGIF">戦闘用GIF</option><option value="png">PNG形式</option><option value="gif">GIF形式</option><option value="svg">SVG形式</option><option value="webp">WebP形式'; panel.append(usage);
      const grid = el("div", undefined, "goe-story-assets-grid"); panel.append(grid);
      const render = () => { grid.replaceChildren(); const kind = usage.value; const matches = assets.filter(asset => {
          const name = asset.name.toLowerCase(), queryMatches = name.includes(filter.value.toLowerCase());
          return queryMatches && matchesAssetKind(asset, kind);
        }).slice(0, 120);
        for (const asset of matches) {
          const item = button("", () => {
            if (!asset.path) { const message = "この画像の保存先を特定できません。asset/story/somewhere_today フォルダーを選び直してください。"; const notice = assetPickerDialog.querySelector("[data-story-asset-error]"); if (notice) { notice.textContent = message; notice.hidden = false; } return setStatus(message, true); }
            const target = assetPickerTarget?.target ?? assetTarget?.value ?? "background";
            const dialogue = currentDialogue();
            if (target === "background") replaceData(() => { scene().background = asset.path; });
            else if (target === "dialogueBackground") {
              if (!dialogue?.lines?.[assetPickerTarget.lineIndex]) return setStatus("先に会話ページを選択してください。", true);
              replaceData(() => { dialogue.lines[assetPickerTarget.lineIndex].background = asset.path; });
            } else if (target === "dialoguePortrait" || target === "portrait") {
              if (!dialogue?.lines?.[assetPickerTarget?.lineIndex ?? selectedLineIndex]) return setStatus("先に会話ページを選択してください。", true);
              replaceData(() => setDialoguePortrait(dialogue, assetPickerTarget?.lineIndex ?? selectedLineIndex, asset.path));
            } else if (target === "dialogueObject") {
              if (!dialogue?.lines?.[assetPickerTarget.lineIndex]) return setStatus("先に会話ページを選択してください。", true);
              replaceData(() => { const line = dialogue.lines[assetPickerTarget.lineIndex]; line.objects ??= []; line.objects.push({ id: uniqueId("page_image", new Set(line.objects.map(entry => entry.id))), type: "object", label: asset.name.replace(/\.[^.]+$/, ""), image: asset.path, imageMode: asset.type === "gif" ? "gif" : "static", x: .5, y: .85, width: .2, anchor: "bottom-center", layer: line.objects.length + 1, visible: true, flipX: false, opacity: 1 }); });
            } else if (target === "dialogueObjectReplace") {
              const item = dialogue?.lines?.[assetPickerTarget.lineIndex]?.objects?.[assetPickerTarget.objectIndex];
              if (!item) return setStatus("差し替えるページ画像がありません。", true);
              replaceData(() => { item.image = asset.path; item.imageMode = asset.type === "gif" ? "gif" : "static"; });
            } else if (selectedObject()) replaceData(() => { selectedObject().image = asset.path; selectedObject().imageMode = asset.type === "gif" ? "gif" : "static"; });
            else if (target === "newObject") { const id = nextItemId("image"), label = asset.name.replace(/\.[^.]+$/, ""); replaceData(() => { const current = scene(); current.objects ??= []; current.objects.push({ id, type: "object", label, image: asset.path, imageMode: asset.type === "gif" ? "gif" : "static", x: 0.5, y: 0.75, width: 0.14, anchor: "bottom-center", layer: 2, visible: true, flipX: false, opacity: 1, clickable: true }); }); selectedItem = { kind: "object", id }; }
            else return setStatus("先に配置先を選んでください。", true);
            if (assetPickerDialog.open) assetPickerDialog.close(); assetPickerTarget = null; render();
          });
          const label = el("span", asset.name);
          if (asset.type === "gif") item.append(el("span", "GIF（プレビューで再生）", "goe-story-asset-gif"));
          else { const img = document.createElement("img"); img.loading = "lazy"; if (!assetUrls.has(asset)) { asset.handle.getFile().then(file => { const url = URL.createObjectURL(file); assetUrls.set(asset, url); if (img.isConnected) img.src = url; }).catch(() => {}); } img.src = assetUrls.get(asset) ?? ""; img.alt = asset.name; item.append(img); }
          item.append(label); grid.append(item);
        }
        if (!matches.length) grid.append(el("p", assets.length ? "条件に合う素材がありません。" : "フォルダー未選択。画像パスは直接入力できます。"));
      }; filter.addEventListener("input", render); usage.addEventListener("change", render); render();
    }
    function chooseAsset(target) { openAssetPicker(target === "object" ? "newObject" : target, target === "object" ? "all" : target); }
    const show = () => { openButton.style.display = "none"; root.hidden = false; for (const part of csvParts) { part.hidden = true; part.style.display = "none"; } root.scrollIntoView({ block: "start" }); setStatus(working ? "編集中の作業用コピーを表示しています。" : "本編または開発検証データを読み込んでください。"); };
    const hide = () => { if (dirty && !window.confirm("未保存の変更は自動保存されています。編集画面へ戻りますか？")) return; if (dirty) writeDraftNow(); if (mode === "preview") stopStoryPreview(); if (dialoguePreviewTimer) clearInterval(dialoguePreviewTimer); dialoguePreviewTimer = null; if (assetPickerDialog.open) assetPickerDialog.close(); if (validationDialog.open) validationDialog.close(); root.hidden = true; openButton.style.removeProperty("display"); for (const part of csvParts) { part.hidden = false; part.style.removeProperty("display"); } window.scrollTo({ top: 0, behavior: "instant" }); };
    openButton.addEventListener("click", show); $("[data-story-close]").addEventListener("click", hide);
    $("[data-story-main-load]").addEventListener("click", () => loadUrl("./data/story/story.json", "本編 data/story/story.json")); $("[data-story-dev-load]").addEventListener("click", () => loadUrl("./data/story/dev/s9d-integration.json", "開発検証 data/story/dev/s9d-integration.json"));
    $("[data-story-file-open]").addEventListener("click", () => fileInput.click()); $("[data-story-export]").addEventListener("click", exportData); fileInput.addEventListener("change", () => loadFile(fileInput.files?.[0])); search.addEventListener("input", renderList);
    $("[data-story-mode]").addEventListener("click", () => { if (mode === "edit") void beginStoryPreview(selectedId || working?.start); else stopStoryPreview(); });
    $("[data-story-assets]") && renderAssetPanel(); void restoreAssetDirectory();
    window.addEventListener("keydown", event => {
      if (root.hidden || !working) return;
      if (event.target?.closest?.("input, textarea, select, [contenteditable='true'], [role='textbox']")) return;
      if (mode === "preview" && previewDialogueNavigate) {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); previewDialogueNavigate(event.key === "ArrowLeft" ? -1 : 1); return; }
        if ((event.key === "Enter" || event.key === " ") && !event.target?.closest?.("button")) { event.preventDefault(); previewDialogueNavigate(1); return; }
      }
      const command = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
      if (command && key === "z") { event.preventDefault(); event.shiftKey ? redoAction() : undo(); return; }
      if (command && key === "y") { event.preventDefault(); redoAction(); return; }
      if (editorTab !== "scenes" || mode !== "edit") return;
      if (command && key === "c" && selectedItems.length) { event.preventDefault(); copySelection(); }
      else if (command && key === "v" && copiedItems.length) { event.preventDefault(); pasteSelection(); }
      else if (command && key === "d" && selectedItems.length) { event.preventDefault(); duplicateItem(false); }
      else if (!command && (key === "delete" || key === "backspace") && selectedItems.length) { event.preventDefault(); removeSelected(); }
    });
  }
  return { parse, serialize, storyFingerprint, storyDraftKey, parseStoryDraft, summarizeScene, clone, uniqueId, reorderScenes, reorderLayers, translateGroup, clonePlacedItems, ensureEditorMetadata, editorFolder, sceneFolderId, createSceneFolder, renameSceneFolder, moveSceneToFolder, moveSceneBefore, moveSceneFolder, moveSceneFolderToRoot, reorderSceneFolder, deleteSceneFolder, sceneReferences, objectReferences, dialogueReferences, attachDialogue, setDialoguePortrait, createDialoguePage, duplicateDialoguePage, deleteDialoguePage, reorderDialoguePages, ensureDialogueFolders, createDialogueFolder, moveDialogueToFolder, deleteDialogueFolder, eventActionTypes, eventReferences, ensureEventFolders, createEventFolder, moveEventToFolder, deleteEventFolder, createEditorEvent, createCharacterDialogue, createInvestigationDialogue, cloneEditorEvent, deleteEditorEvent, reorderEventActions, ensureFlagMetadata, flagDisplayName, flagReferences, createStoryFlag, renameStoryFlag, setStoryFlagInitial, deleteStoryFlag, createFlagFolder, moveFlagToFolder, deleteFlagFolder, evaluateStoryCondition, relativePoint, setGeneImageMode, validate, isSupportedAssetFile, storyAssetType, matchesAssetKind, init };
})();
if (typeof module !== "undefined" && module.exports) module.exports = geneOrderStoryEditor;
if (typeof document !== "undefined") geneOrderStoryEditor.init();
