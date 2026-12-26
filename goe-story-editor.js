// Visual, lossless work-copy editor for the existing story JSON format.
const geneOrderStoryEditor = (() => {
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const clone = value => JSON.parse(JSON.stringify(value));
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
  function setDialoguePortrait(dialogue, lineIndex, portraitPath) {
    if (!object(dialogue) || !Array.isArray(dialogue.lines) || !object(dialogue.lines[lineIndex])) throw new Error("編集する会話行がありません。");
    if (portraitPath && (typeof portraitPath !== "string" || !/^\.\/asset\//.test(portraitPath) || portraitPath.includes(".."))) throw new Error("立ち絵は ./asset/ 以下のプロジェクト相対パスで指定してください。");
    if (portraitPath) dialogue.lines[lineIndex].portrait = portraitPath;
    else delete dialogue.lines[lineIndex].portrait;
    return dialogue.lines[lineIndex];
  }
  function validate(data, imagePaths = null) {
    const errors = [], warnings = [], ids = new Set(), scenes = new Set();
    if (!isId(data.start) || !data.scenes.some(scene => scene.id === data.start)) errors.push("開始シーンIDが存在しません。");
    const eventIds = new Set((data.events ?? []).map(event => event?.id).filter(isId));
    const dialogueIds = new Set();
    for (const dialogue of data.dialogues ?? []) {
      if (!isId(dialogue?.id) || dialogueIds.has(dialogue.id)) errors.push(`会話IDが不正または重複しています：${dialogue?.id ?? "未設定"}`);
      dialogueIds.add(dialogue?.id);
      if (!Array.isArray(dialogue?.lines) || !dialogue.lines.length) errors.push(`会話 ${dialogue?.id ?? "IDなし"} にセリフがありません。`);
      for (const [index, line] of (dialogue?.lines ?? []).entries()) {
        if (!object(line) || typeof line.speaker !== "string" || typeof line.text !== "string") errors.push(`会話 ${dialogue.id} の ${index + 1} 行目に話者名またはセリフがありません。`);
        if (line?.portrait && (typeof line.portrait !== "string" || !/^\.\/asset\//.test(line.portrait) || line.portrait.includes(".."))) errors.push(`会話 ${dialogue.id} の ${index + 1} 行目の立ち絵パスが不正です。`);
        else if (line?.portrait && imagePaths && !imagePaths.has(line.portrait)) warnings.push(`立ち絵画像の存在を確認できません：${line.portrait}`);
      }
      if (dialogue?.onEnd && !eventIds.has(dialogue.onEnd)) errors.push(`会話 ${dialogue.id} の終了イベントがありません：${dialogue.onEnd}`);
    }
    for (const event of data.events ?? []) for (const action of event?.actions ?? []) if (action?.type === "dialogue" && !dialogueIds.has(action.id)) errors.push(`イベント ${event.id} が存在しない会話を参照しています：${action.id}`);
    for (const scene of data.scenes) {
      if (!isId(scene.id) || scenes.has(scene.id)) errors.push(`シーンIDが不正または重複しています：${scene.id ?? "未設定"}`);
      scenes.add(scene.id);
      if (typeof scene.background !== "string" || !/^\.\/asset\//.test(scene.background) || scene.background.includes("..")) errors.push(`${scene.id} の背景パスは ./asset/ から始まる安全なプロジェクト相対パスにしてください。`);
      if (scene.background && imagePaths && !imagePaths.has(scene.background)) warnings.push(`背景画像の存在を確認できません：${scene.background}`);
      if (scene.back && !data.scenes.some(target => target.id === scene.back)) errors.push(`${scene.id} の戻り先がありません：${scene.back}`);
      if (scene.onEnter && !eventIds.has(scene.onEnter)) errors.push(`${scene.id} の進入イベントがありません：${scene.onEnter}`);
      if (!Array.isArray(scene.objects ?? [])) errors.push(`${scene.id} の objects が配列ではありません。`);
      if (!Array.isArray(scene.hotspots ?? [])) errors.push(`${scene.id} の hotspots が配列ではありません。`);
      for (const { entry, kind } of [...(scene.objects ?? []).map(entry => ({ entry, kind: "オブジェクト" })), ...(scene.hotspots ?? []).map(entry => ({ entry, kind: "領域" }))]) {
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
    let working = null, source = "", selectedId = "", selectedFolderId = null, folderFocused = false, collapsedFolderIds = new Set(), selectedItem = null, selectedItems = [], copiedItems = [], suppressNextClick = false, multiSelectMode = false, dirty = false, mode = "edit", editorTab = "scenes", selectedDialogueId = "", selectedLineIndex = 0, previewLineIndex = 0, previewSceneId = "", selectedEventId = "", assets = [], assetHandles = [], assetUrls = new Map(), undoStack = [], redoStack = [], drag = null, hotspotCreationArmed = false, hotspotDisplayPending = "transparent";
    const $ = selector => root.querySelector(selector);
    const canvasHost = $ ("[data-story-preview]");
    const sceneLayout = $(".goe-story-layout");
    const dialogueLayout = document.createElement("div"); dialogueLayout.className = "goe-story-dialogue-layout";
    dialogueLayout.hidden = true;
    dialogueLayout.innerHTML = '<aside class="goe-story-pane"><h2>会話一覧</h2><div class="goe-story-actions" data-story-dialogue-actions></div><div class="goe-story-dialogue-list" data-story-dialogue-list></div><h2>画像素材</h2><label class="goe-story-field">画像を適用する先<select data-story-dialogue-asset-target><option value="portrait">選択中の会話立ち絵</option><option value="background">プレビュー背景</option></select></label><div data-story-dialogue-assets></div></aside><section class="goe-story-pane"><h2>会話プレビュー</h2><p class="goe-story-help">ゲームと同じ一枚絵・立ち絵・共通の会話欄で表示します。「▷」で次のセリフを確認できます。</p><div class="goe-story-dialogue-preview" data-story-dialogue-preview></div></section><aside class="goe-story-pane"><div data-story-dialogue-details><p>会話を選択してください。</p></div></aside>';
    root.insertBefore(dialogueLayout, sceneLayout.nextSibling);
    const dialogueList = $ ("[data-story-dialogue-list]"), dialoguePreview = $ ("[data-story-dialogue-preview]"), dialogueDetails = $ ("[data-story-dialogue-details]");
    const editorTabs = document.createElement("div"); editorTabs.className = "goe-story-tabs";
    const sceneTabButton = document.createElement("button"); sceneTabButton.type = "button"; sceneTabButton.textContent = "シーン・配置"; sceneTabButton.addEventListener("click", () => setEditorTab("scenes"));
    const dialogueTabButton = document.createElement("button"); dialogueTabButton.type = "button"; dialogueTabButton.textContent = "会話・脚本"; dialogueTabButton.addEventListener("click", () => setEditorTab("dialogues"));
    sceneTabButton.classList.add("is-active");
    editorTabs.append(sceneTabButton, dialogueTabButton);
    $("[data-story-mode]").before(editorTabs);
    const assetTarget = $("[data-story-asset-target]");
    if (assetTarget && ![...assetTarget.options].some(option => option.value === "newObject")) assetTarget.add(new Option("新しい画像を追加", "newObject"));
    if (assetTarget && ![...assetTarget.options].some(option => option.value === "portrait")) assetTarget.add(new Option("選択中の会話立ち絵", "portrait"));
    const dialogueAssetTarget = $("[data-story-dialogue-asset-target]");
    dialogueAssetTarget?.addEventListener("change", () => { if (assetTarget) assetTarget.value = dialogueAssetTarget.value; });
    const fitStage = (stage, image) => {
      if (!image?.naturalWidth || !image?.naturalHeight) return;
      const ratio = image.naturalWidth / image.naturalHeight, maxWidth = Math.max(220, canvasHost.clientWidth - 18), maxHeight = Math.max(150, window.innerHeight * 0.68);
      const width = Math.min(maxWidth, maxHeight * ratio);
      stage.style.width = `${width}px`; stage.style.height = `${width / ratio}px`; stage.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
    };
    window.addEventListener("resize", () => { const stage = canvasHost.querySelector(".goe-story-stage"); fitStage(stage, stage?.querySelector(":scope > img")); });
    const setStatus = (message, error = false) => { status.textContent = message; status.classList.toggle("is-error", error); };
    const refreshSourceLabel = () => { sourceLabel.textContent = working ? `編集対象：${source}${dirty ? "（未保存の変更あり）" : ""}` : "編集対象：未読込"; };
    const scene = () => working?.scenes.find(entry => entry.id === selectedId) ?? null;
    const markDirty = () => { dirty = true; refreshSourceLabel(); };
    const replaceData = mutate => {
      if (!working) return;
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
      renderAssetPanel();
      if (assetTarget) assetTarget.value = target;
      if (target === "newObject") clearItemSelection();
      assetDetails.open = true;
      const usage = assetPane?.querySelector("[data-story-asset-kind]");
      if (usage) { usage.value = kind; usage.dispatchEvent(new Event("change")); }
      assetDetails.scrollIntoView({ block: "nearest" });
      if (!assets.length && window.showDirectoryPicker) { void chooseFolder(kind); return; }
      if (!assets.length) setStatus("素材ライブラリを一度選択すると、以後はこの一覧から選べます。");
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
    const multiSelectButton = button("複数選択", () => { multiSelectMode = !multiSelectMode; updateActionBar(); setStatus(multiSelectMode ? "複数選択中です。対象をタップして選択し、完了後にもう一度押して配置をまとめて動かします。" : "複数選択を終了しました。選択中の配置をまとめて動かせます。"); });
    const undoButton = button("元に戻す", undo), redoButton = button("やり直す", redoAction);
    actionBar.append(addSceneButton, backgroundButton, personButton, geneButton, imageButton, buttonAreaButton, clickAreaButton, multiSelectButton, undoButton, redoButton);
    editorTabs.before(actionBar);
    function updateActionBar() {
      buttonAreaButton.textContent = hotspotCreationArmed && hotspotDisplayPending === "button" ? "キャンバスをドラッグしてボタン" : "ボタン";
      clickAreaButton.textContent = hotspotCreationArmed && hotspotDisplayPending === "transparent" ? "キャンバスをドラッグして領域" : "クリック領域";
      multiSelectButton.classList.toggle("is-active", multiSelectMode); multiSelectButton.setAttribute("aria-pressed", String(multiSelectMode));
      for (const control of [backgroundButton, personButton, geneButton, imageButton, buttonAreaButton, clickAreaButton, multiSelectButton, undoButton, redoButton]) control.disabled = !working || (control === undoButton && !undoStack.length) || (control === redoButton && !redoStack.length) || ([buttonAreaButton, clickAreaButton, multiSelectButton].includes(control) && mode !== "edit");
      addSceneButton.disabled = !working;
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
        const b = button("", () => { selectedId = entry.id; selectedFolderId = folderId; folderFocused = false; clearItemSelection(); hotspotCreationArmed = false; render(); }, "goe-story-scene-card");
        b.style.marginInlineStart = `${Math.min(depth, 8) * 12}px`;
        addDragTarget(b, "scene", entry.id, source => {
          const [kind, id] = source.split(":", 2);
          if (kind === "scene" && id !== entry.id) { selectedFolderId = folderId; folderFocused = false; replaceData(() => moveSceneBefore(working, id, entry.id)); }
          else if (kind === "folder" && id !== folderId) setStatus("フォルダーは別のフォルダー行へドロップして移動してください。", true);
        });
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
      for (const item of current.objects ?? []) {
        const visual = el("div", undefined, `goe-story-placement ${item.type === "gene" ? "is-gene" : "is-object"}`); visual.dataset.itemId = item.id;
        visual.hidden = mode === "preview" && item.visible === false;
        Object.assign(visual.style, { left: `${Number(item.x) * 100}%`, top: `${Number(item.y) * 100}%`, width: `${Number(item.width ?? 0.12) * 100}%`, zIndex: String(item.layer ?? 1), opacity: String(item.opacity ?? 1), transform: `${item.anchor === "center" ? "translate(-50%,-50%)" : item.anchor === "top-left" ? "" : "translate(-50%,-100%)"}` });
        const assetPath = item.image ?? (item.characterId ? characterImage(item.characterId, item.imageMode === "gif") : "");
        const img = document.createElement("img"); img.alt = ""; img.draggable = false; img.src = assetUrls.get(assetPath) ?? assetPath; img.style.transform = item.flipX ? "scaleX(-1)" : ""; img.addEventListener("error", () => { if (item.type === "gene" && !item.image && item.characterId && img.src.endsWith(".webp")) { img.src = `./asset/character/${item.characterId}.png`; return; } if (assetPath) visual.classList.add("image-missing"); }); visual.append(img);
        const label = el("span", item.label || getCharacterRows().find(row => row.character_id === item.characterId)?.name || item.id, "goe-story-placement-label"); visual.append(label);
        if (mode === "edit") {
          visual.classList.toggle("is-selected", isSelected("object", item.id));
          const handle = el("i", undefined, "goe-story-resize"); visual.append(handle);
          visual.addEventListener("pointerdown", event => startDrag(event, "object", item, stage, handle));
          visual.addEventListener("click", event => { event.stopPropagation(); if (suppressNextClick) { suppressNextClick = false; render(); return; } selectItem({ kind: "object", id: item.id }); render(); });
        }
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
      else for (const spot of current.hotspots ?? []) if (spot.display === "button") {
        const previewButton = el("div", spot.text || "テキスト未設定", "goe-story-hotspot-preview");
        previewButton.setAttribute("role", "button"); previewButton.setAttribute("aria-label", spot.text || spot.label || spot.id);
        previewButton.title = spot.map === "floor" ? "所属棟フロアMAPを開く" : spot.event ? `イベント ${spot.event} を実行` : `シーン ${spot.to ?? "未設定"} へ移動`;
        Object.assign(previewButton.style, { left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${spot.width * 100}%`, height: `${spot.height * 100}%` }); stage.append(previewButton);
      }
      stage.addEventListener("pointerdown", event => { if (mode === "edit" && hotspotCreationArmed && (event.target === stage || event.target === image)) { drag = { creating: true, startX: event.clientX, startY: event.clientY, rect: stage.getBoundingClientRect() }; stage.setPointerCapture(event.pointerId); } });
      stage.addEventListener("pointermove", event => updateDrag(event, stage));
      stage.addEventListener("pointerup", event => finishDrag(event, stage));
      canvasHost.append(stage);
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
        if (actionType === "event") panel.append(selectField("実行イベント", item.event ?? "", (working.events ?? []).filter(event => event.scene === selectedId).map(event => [event.id, `${event.id} (${event.scene})`]), value => replaceData(() => { item.event = value; })));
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
        panel.append(selectField("クリックイベント", item.event ?? "", [["", "なし"], ...(working.events ?? []).map(event => [event.id, event.id])], value => replaceData(() => { if (value) item.event = value; else delete item.event; })));
        const assetButtons = el("div", undefined, "goe-story-actions"); assetButtons.append(button("探索画像を選ぶ", () => chooseAsset("object")), button("戦闘用PNGへ戻す", () => replaceData(() => setGeneImageMode(item, "battle-png"))), button("戦闘用GIFへ戻す", () => replaceData(() => setGeneImageMode(item, "battle-gif")))); panel.append(assetButtons);
      }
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
      if (assetTarget) assetTarget.value = tab === "dialogues" ? dialogueAssetTarget?.value ?? "portrait" : "background";
      sceneLayout.hidden = tab !== "scenes";
      dialogueLayout.hidden = tab !== "dialogues";
      sceneTabButton.classList.toggle("is-active", tab === "scenes");
      dialogueTabButton.classList.toggle("is-active", tab === "dialogues");
      if (working) render();
    }
    function createDialogue() {
      if (!working) return;
      const id = uniqueId("dialogue_new", new Set((working.dialogues ?? []).map(item => item.id)));
      replaceData(() => { working.dialogues ??= []; working.dialogues.push({ id, lines: [{ speaker: "話者", text: "セリフを入力してください。" }] }); });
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
      const actions = $(`[data-story-dialogue-actions]`); actions.replaceChildren(button("新しい会話", createDialogue), button("複製", duplicateDialogue), button("削除", deleteDialogue));
      for (const dialogue of working.dialogues ?? []) {
        const item = button(`${dialogue.id}　(${dialogue.lines?.length ?? 0}行)`, () => { selectedDialogueId = dialogue.id; selectedLineIndex = previewLineIndex = 0; render(); });
        item.classList.toggle("is-active", dialogue.id === selectedDialogueId); dialogueList.append(item);
      }
      if (!(working.dialogues ?? []).length) dialogueList.append(el("p", "会話がありません。「新しい会話」から作成してください。"));
    }
    function renderDialoguePreview() {
      dialoguePreview.replaceChildren();
      const dialogue = currentDialogue();
      if (!dialogue) { dialoguePreview.append(el("p", "会話を選択してください。")); return; }
      const sceneChoices = working.scenes ?? [];
      if (!sceneChoices.some(entry => entry.id === previewSceneId)) previewSceneId = scene()?.id ?? sceneChoices[0]?.id ?? "";
      const sceneSelect = selectField("プレビュー背景", previewSceneId, sceneChoices.map(entry => [entry.id, `${entry.name || entry.id} (${entry.id})`]), value => { previewSceneId = value; renderDialoguePreview(); });
      dialoguePreview.append(sceneSelect);
      const previewScene = sceneChoices.find(entry => entry.id === previewSceneId);
      const stage = el("div", undefined, "goe-story-dialogue-stage");
      if (previewScene?.background) { const bg = document.createElement("img"); bg.className = "goe-story-dialogue-background"; bg.src = previewScene.background; bg.alt = `背景：${previewScene.name || previewScene.id}`; stage.append(bg); }
      const line = previewLineIndex < (dialogue.lines?.length ?? 0) ? dialogue.lines[previewLineIndex] : null;
      if (line?.portrait) { const portrait = document.createElement("img"); portrait.className = "goe-story-dialogue-portrait"; portrait.src = assetUrls.get(line.portrait) ?? line.portrait; portrait.alt = line.speaker ? `${line.speaker}の立ち絵` : "立ち絵"; portrait.addEventListener("error", () => portrait.classList.add("is-missing")); stage.append(portrait); }
      const box = el("div", undefined, "goe-story-dialogue-box");
      if (line) { box.append(el("strong", line.speaker || ""), el("span", line.text || "")); }
      else box.append(el("span", "この会話は終了です。"));
      const next = button("▷", () => { previewLineIndex = previewLineIndex < (dialogue.lines?.length ?? 0) ? previewLineIndex + 1 : 0; renderDialoguePreview(); }, "goe-story-dialogue-next"); next.setAttribute("aria-label", previewLineIndex < (dialogue.lines?.length ?? 0) ? "次のセリフ" : "会話を最初から再生"); box.append(next); stage.append(box); dialoguePreview.append(stage);
    }
    function renderDialogueDetails() {
      dialogueDetails.replaceChildren(); const dialogue = currentDialogue();
      if (!dialogue) { dialogueDetails.append(el("p", "左側から会話を選ぶか、新しい会話を作成してください。")); return; }
      dialogueDetails.append(el("h2", `会話：${dialogue.id}`), inputField("会話ID", dialogue.id, () => {}, "text", { readonly: "readonly" }));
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
      const endOptions = [["", "なし"], ...(working.events ?? []).map(event => [event.id, `${event.id}${event.scene ? ` (${event.scene})` : ""}`])];
      dialogueDetails.append(selectField("会話終了時イベント", dialogue.onEnd ?? "", endOptions, value => replaceData(() => { if (value) dialogue.onEnd = value; else delete dialogue.onEnd; })));
      const heading = el("h3", "セリフ一覧"); dialogueDetails.append(heading);
      const lineActions = el("div", undefined, "goe-story-actions");
      lineActions.append(button("セリフを追加", () => { replaceData(() => dialogue.lines.push({ speaker: dialogue.lines.at(-1)?.speaker ?? "", text: "" })); selectedLineIndex = dialogue.lines.length - 1; previewLineIndex = selectedLineIndex; render(); }));
      const line = dialogue.lines?.[selectedLineIndex];
      if (line && dialogue.lines.length > 1) lineActions.append(button("このセリフを削除", () => { replaceData(() => dialogue.lines.splice(selectedLineIndex, 1)); selectedLineIndex = Math.min(selectedLineIndex, dialogue.lines.length - 1); previewLineIndex = selectedLineIndex; render(); }));
      dialogueDetails.append(lineActions);
      const lineList = el("div", undefined, "goe-story-dialogue-lines");
      for (const [index, entry] of (dialogue.lines ?? []).entries()) { const lineButton = button(`${index + 1}. ${entry.speaker || "（話者なし）"}｜${entry.text || "（セリフなし）"}`, () => { selectedLineIndex = index; previewLineIndex = index; render(); }); lineButton.classList.toggle("is-active", index === selectedLineIndex); lineList.append(lineButton); }
      dialogueDetails.append(lineList);
      if (!line) return;
      dialogueDetails.append(inputField("話者名", line.speaker ?? "", value => replaceData(() => { line.speaker = value; }), "text"), inputField("セリフ", line.text ?? "", value => replaceData(() => { line.text = value; }), "text"));
      dialogueDetails.append(inputField("立ち絵画像パス（任意）", line.portrait ?? "", value => replaceData(() => setDialoguePortrait(dialogue, selectedLineIndex, value)), "text", { placeholder: "./asset/story/person/person_x.webp" }));
      const portraitActions = el("div", undefined, "goe-story-actions");
      portraitActions.append(button("素材一覧から立ち絵を選ぶ", () => { const select = $(`[data-story-dialogue-asset-target]`); if (select) select.value = "portrait"; if (assetTarget) assetTarget.value = "portrait"; $(`[data-story-dialogue-assets]`)?.scrollIntoView({ block: "nearest" }); if (!assets.length) setStatus("先に素材フォルダーを選び、一覧から画像をクリックしてください。"); }), button("立ち絵を外す", () => { replaceData(() => setDialoguePortrait(dialogue, selectedLineIndex, "")); }));
      dialogueDetails.append(portraitActions);
    }
    function renderDialogues() { renderDialogueList(); renderDialoguePreview(); renderDialogueDetails(); }
    function undo() { if (!working || !undoStack.length) return; redoStack.push(serialize(working)); working = parse(undoStack.pop()); selectedId = working.scenes.some(item => item.id === selectedId) ? selectedId : working.scenes[0]?.id; dirty = true; refreshSourceLabel(); render(); }
    function redoAction() { if (!working || !redoStack.length) return; undoStack.push(serialize(working)); working = parse(redoStack.pop()); dirty = true; refreshSourceLabel(); render(); }
    function renderDetails() {
      details.replaceChildren(); const current = scene(); if (!current) { details.append(el("p", "シーン情報を表示します。")); return; }
      renderSceneControls(details, current); renderItemControls(details);
    }
    function render() {
      sceneLayout.hidden = editorTab !== "scenes";
      dialogueLayout.hidden = editorTab !== "dialogues";
      updateActionBar();
      if (editorTab === "dialogues") { renderDialogues(); return; }
      const sceneScroll = sceneList.scrollTop, itemScroll = $(".goe-story-item-list")?.scrollTop ?? 0;
      sceneActions.replaceChildren(); if (working) setupSceneActions(sceneActions);
      renderList(); renderCanvas(); renderDetails();
      sceneList.scrollTop = sceneScroll; const list = $(".goe-story-item-list"); if (list) list.scrollTop = itemScroll;
    }
    function installData(data, label) { hotspotCreationArmed = false; working = clone(data); ensureEditorMetadata(working); source = label; dirty = false; selectedId = working.scenes[0]?.id ?? ""; selectedFolderId = sceneFolderId(working, selectedId); folderFocused = false; collapsedFolderIds = new Set(); selectedDialogueId = working.dialogues?.[0]?.id ?? ""; selectedLineIndex = previewLineIndex = 0; previewSceneId = selectedId; selectedEventId = working.events?.[0]?.id ?? ""; clearItemSelection(); copiedItems = []; editorTab = "scenes"; undoStack = []; redoStack = []; refreshSourceLabel(); render(); setStatus(`読み込みました。シーン ${working.scenes.length} 件・会話 ${working.dialogues?.length ?? 0} 件。元ファイルは変更されません。`); }
    function mayReplace() { return !dirty || window.confirm("未保存の変更を破棄して別のストーリーデータを読み込みますか？"); }
    async function loadUrl(url, label) { if (!mayReplace()) return; try { const response = await fetch(url, { cache: "no-store" }); if (!response.ok) throw new Error(`HTTP ${response.status}`); installData(parse(await response.text()), label); } catch (error) { setStatus(`読み込みに失敗しました。編集中データは保持しました。${error.message}`, true); } }
    async function loadFile(file) { if (!file) return; try { const data = parse(await file.text()); if (mayReplace()) installData(data, `ファイル：${file.name}`); } catch (error) { setStatus(`読み込みに失敗しました。編集中データは保持しました。${error.message}`, true); } finally { fileInput.value = ""; } }
    function exportData() {
      if (!working) return setStatus("先にストーリーデータを読み込んでください。", true);
      const result = validate(working, assets.length ? new Set(assets.map(asset => asset.path).filter(Boolean)) : null);
      if (result.errors.length) return setStatus(`出力を中止しました。${result.errors.join(" / ")}`, true);
      if (result.warnings.length && !window.confirm(`確認できない画像があります。警告付きでJSONを出力しますか？\n${result.warnings.join("\n")}`)) return;
      const blob = new Blob([serialize(working)], { type: "application/json;charset=utf-8" }), link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = source.includes("開発検証") || source.includes("s9d") ? "story-dev-edited.json" : "story-edited.json"; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1200); setStatus(`JSONを出力しました。${result.warnings.length ? `画像確認警告 ${result.warnings.length} 件。` : ""}作業コピーは維持しています。`);
    }
    async function chooseFolder(preferredKind = "all") {
      if (!window.showDirectoryPicker) return setStatus("このブラウザーではフォルダー参照が使えません。画像パスを直接入力してください。", true);
      try {
        let handle = null;
        try {
          const remembered = await readRememberedAssetDirectory();
          if (remembered) {
            let permission = await remembered.queryPermission?.({ mode: "read" });
            if (permission !== "granted") permission = await remembered.requestPermission?.({ mode: "read" });
            if (permission === "granted") handle = remembered;
          }
        } catch { /* 利用不能なハンドルは通常のフォルダー選択へ */ }
        handle ??= await window.showDirectoryPicker({ mode: "read" });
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
      return name === "asset" ? "./asset" : ["character", "charactergif"].includes(name) ? `./asset/${handle.name}` : ["background", "gene", "object", "person", "event"].includes(name) ? `./asset/story/${handle.name}` : name === "story" ? "./asset/story" : null;
    }
    async function useAssetDirectory(handle, preferredKind = "all") {
      assetHandles = [handle]; assets = [];
      await enumerateDirectory(handle, "", assetDirectoryBase(handle));
      renderAssetPanel(); renderAssetPanel($("[data-story-dialogue-assets]"));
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
        for (const asset of matches) { const item = button("", () => { if (!asset.path) return setStatus("このフォルダーの場所をプロジェクト相対パスへ対応付けられません。画像を正式な asset フォルダーへ配置するか、画像パスを直接入力してください。", true); const target = $("[data-story-asset-target]")?.value || "background"; if (target === "background") replaceData(() => { scene().background = asset.path; }); else if (target === "portrait") { const dialogue = currentDialogue(); if (!dialogue?.lines?.[selectedLineIndex]) return setStatus("先に会話とセリフを選択してください。"); replaceData(() => setDialoguePortrait(dialogue, selectedLineIndex, asset.path)); } else if (selectedObject()) replaceData(() => { selectedObject().image = asset.path; selectedObject().imageMode = asset.type === "gif" ? "gif" : "static"; }); else if (target === "newObject") { const id = nextItemId("image"), label = asset.name.replace(/\.[^.]+$/, ""); replaceData(() => { const current = scene(); current.objects ??= []; current.objects.push({ id, type: "object", label, image: asset.path, imageMode: asset.type === "gif" ? "gif" : "static", x: 0.5, y: 0.75, width: 0.14, anchor: "bottom-center", layer: 2, visible: true, flipX: false, opacity: 1, clickable: true }); }); selectedItem = { kind: "object", id }; } else return setStatus("先に一覧または背景上でオブジェクトを選択してください。"); render(); }); const label = el("span", asset.name); if (asset.type === "gif") item.append(el("span", "GIF（選択後のプレビューで再生）", "goe-story-asset-gif")); else { const img = document.createElement("img"); img.loading = "lazy"; if (!assetUrls.has(asset)) { asset.handle.getFile().then(file => { const url = URL.createObjectURL(file); assetUrls.set(asset, url); if (img.isConnected) img.src = url; }).catch(() => {}); } img.src = assetUrls.get(asset) ?? ""; img.alt = ""; item.append(img); } item.append(label); grid.append(item); }
        if (!matches.length) grid.append(el("p", assets.length ? "条件に合う素材がありません。" : "フォルダー未選択。画像パスは直接入力できます。"));
      }; filter.addEventListener("input", render); usage.addEventListener("change", render); render();
    }
    function chooseAsset(target) { const select = $("[data-story-asset-target]"); if (select) select.value = target; $("[data-story-assets]")?.scrollIntoView({ block: "nearest" }); if (!assets.length) setStatus("素材フォルダーを選び、一覧から画像をクリックしてください。"); }
    const show = () => { openButton.style.display = "none"; root.hidden = false; for (const part of csvParts) { part.hidden = true; part.style.display = "none"; } root.scrollIntoView({ block: "start" }); setStatus(working ? "編集中の作業用コピーを表示しています。" : "本編または開発検証データを読み込んでください。"); };
    const hide = () => { if (dirty && !window.confirm("未保存の変更を保持したままCSV編集画面へ戻りますか？")) return; root.hidden = true; openButton.style.removeProperty("display"); for (const part of csvParts) { part.hidden = false; part.style.removeProperty("display"); } window.scrollTo({ top: 0, behavior: "instant" }); };
    openButton.addEventListener("click", show); $("[data-story-close]").addEventListener("click", hide);
    $("[data-story-main-load]").addEventListener("click", () => loadUrl("./data/story/story.json", "本編 data/story/story.json")); $("[data-story-dev-load]").addEventListener("click", () => loadUrl("./data/story/dev/s9d-integration.json", "開発検証 data/story/dev/s9d-integration.json"));
    $("[data-story-file-open]").addEventListener("click", () => fileInput.click()); $("[data-story-export]").addEventListener("click", exportData); fileInput.addEventListener("change", () => loadFile(fileInput.files?.[0])); search.addEventListener("input", renderList);
    $("[data-story-mode]").addEventListener("click", event => { mode = mode === "edit" ? "preview" : "edit"; hotspotCreationArmed = false; if (mode !== "edit") multiSelectMode = false; event.currentTarget.textContent = mode === "edit" ? "プレビュー" : "編集モード"; render(); });
    $("[data-story-assets]") && renderAssetPanel(); renderAssetPanel($("[data-story-dialogue-assets]")); void restoreAssetDirectory();
    window.addEventListener("keydown", event => {
      if (root.hidden || !working) return;
      if (event.target?.closest?.("input, textarea, select, [contenteditable='true'], [role='textbox']")) return;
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
  return { parse, serialize, summarizeScene, clone, uniqueId, reorderScenes, reorderLayers, translateGroup, clonePlacedItems, ensureEditorMetadata, editorFolder, sceneFolderId, createSceneFolder, renameSceneFolder, moveSceneToFolder, moveSceneBefore, moveSceneFolder, moveSceneFolderToRoot, reorderSceneFolder, deleteSceneFolder, sceneReferences, objectReferences, dialogueReferences, attachDialogue, setDialoguePortrait, relativePoint, setGeneImageMode, validate, isSupportedAssetFile, storyAssetType, matchesAssetKind, init };
})();
if (typeof module !== "undefined" && module.exports) module.exports = geneOrderStoryEditor;
if (typeof document !== "undefined") geneOrderStoryEditor.init();
