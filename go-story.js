// Only the exploration screen loads story content.
const geneOrderStory = (() => {
  const nonempty = value => typeof value === "string" && value.trim().length > 0;

  const anchors = { "bottom-center": "-50%, -100%", center: "-50%, -50%", "top-left": "0, 0" };
  const defaults = {
    anchor: "bottom-center", imageMode: "static", layer: 1,
    visible: true, flipX: false, opacity: 1, clickable: false
  };
  const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;

  function validateObject(obj, characterMap) {
    if (!nonempty(obj.id) || !nonempty(obj.type) || !Object.hasOwn(anchors, obj.anchor) ||
        !unit(obj.x) || !unit(obj.y) || !unit(obj.width) || obj.width === 0 || !unit(obj.opacity) ||
        !Number.isSafeInteger(obj.layer) || obj.layer < 0 || !["static", "gif"].includes(obj.imageMode) ||
        ![obj.visible, obj.flipX, obj.clickable].every(value => typeof value === "boolean")) {
      throw new Error("オブジェクトの設定が不正です：" + obj.id);
    }
    if (obj.type === "gene" && (!nonempty(obj.characterId) || (characterMap && !characterMap.has(obj.characterId)))) {
      throw new Error("GENEが存在しません：" + obj.characterId);
    }
    if ((obj.type !== "gene" || obj.image != null) &&
        (!nonempty(obj.image) || !obj.image.startsWith("./asset/") || obj.image.includes(".."))) {
      throw new Error("画像パスが不正です：" + obj.id);
    }
  }

  function validate(data, characterMap) {
    if (!Array.isArray(data?.scenes)) throw new Error("場所一覧がありません。");
    const scenes = new Map();
    for (const scene of data.scenes) {
      if (!nonempty(scene?.id) || scenes.has(scene.id) || !nonempty(scene.name) ||
          !nonempty(scene.background) || !Array.isArray(scene.hotspots)) {
        throw new Error("場所の定義またはIDが不正です：" + (scene?.id ?? "未設定"));
      }
      scenes.set(scene.id, scene);
    }
    if (!scenes.has(data.start)) throw new Error("開始地点が存在しません。");
    for (const scene of scenes.values()) {
      if (scene.back !== undefined && !scenes.has(scene.back)) throw new Error(scene.id + " の戻り先が不正です。");
      const ids = new Set();
      if (scene.objects !== undefined && !Array.isArray(scene.objects)) {
        throw new Error(scene.id + " の配置一覧が不正です。");
      }
      for (const object of scene.objects ?? []) {
        validateObject({ ...defaults, ...object }, characterMap);
        if (ids.has(object.id)) throw new Error("オブジェクトIDが重複しています：" + object.id);
        ids.add(object.id);
      }
      for (const spot of scene.hotspots) {
        if (!nonempty(spot?.id) || ids.has(spot.id) || !nonempty(spot.label) || !scenes.has(spot.to)) {
          throw new Error(scene.id + " の範囲ID、名称または移動先が不正です。");
        }
        ids.add(spot.id);
        const { x, y, width, height } = spot;
        if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 ||
            width <= 0 || height <= 0 || x + width > 1 || y + height > 1) {
          throw new Error(scene.id + " / " + spot.id + " の座標が不正です。");
        }
      }
    }
    return scenes;
  }

  function create(characterMap) {
    const view = document.createElement("section");
    view.className = "go-story is-hidden";
    view.dataset.goTheme = "sf";
    view.dataset.goAtmosphere = "research";
    view.setAttribute("aria-label", "ストーリーモード");
    view.innerHTML = `
      <header>
        <button type="button" class="go-theme-button" data-back><span>戻る</span></button>
        <h1 tabindex="-1" aria-live="polite"></h1>
        <button type="button" class="go-theme-button" data-go-page="title"><span>タイトルへ</span></button>
      </header>
      <div class="go-story-viewport"><div class="go-story-stage"></div></div>
      <footer>
        <p role="status"></p>
        <label><input type="checkbox">開発用・判定表示</label>
      </footer>`;
    const stage = view.querySelector(".go-story-stage");
    const title = view.querySelector("h1");
    const back = view.querySelector("[data-back]");
    const debug = view.querySelector("input");
    const status = view.querySelector("p");
    let scenes, current, revision = 0;

    // Local to this scene. A null image restores the character's resolved artwork.
    const objects = new Map();
    function updateObject(id, changes, duration = 0) {
      const entry = objects.get(id);
      if (!entry || !Number.isFinite(duration) || duration < 0) throw new Error("操作対象または移動時間が不正です：" + id);
      const { node, image } = entry;
      const obj = { ...entry.state, ...changes, id };
      validateObject(obj, characterMap);
      const character = characterMap.get(obj.characterId);
      const src = obj.image ?? (obj.imageMode === "gif" && character?.battleImageSrc || character?.imageSrc);
      if (!src) throw new Error("画像がありません：" + id);
      entry.state = obj;
      node.setAttribute("aria-label", obj.label || character?.name || id);
      // Establish the previous position before a simultaneous reveal and move.
      if (duration && obj.visible && node.hidden) {
        node.hidden = false;
        node.getBoundingClientRect();
      }
      node.hidden = !obj.visible;
      node.disabled = !obj.clickable || obj.opacity === 0;
      Object.assign(node.style, {
        left: obj.x * 100 + "%", top: obj.y * 100 + "%", width: obj.width * 100 + "%",
        transform: "translate(" + anchors[obj.anchor] + ")", zIndex: obj.layer,
        transitionDuration: duration + "ms"
      });
      image.style.transform = obj.flipX ? "scaleX(-1)" : "";
      image.style.opacity = obj.opacity;
      if (image.getAttribute("src") !== src) image.src = src;
    }

    function placeObject(object) {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "go-story-object";
      node.dataset.objectId = object.id;
      const image = new Image();
      image.alt = "";
      image.draggable = false;
      image.onerror = () => {
        if (stage.contains(node)) status.textContent = "画像を表示できません：" + object.id;
      };
      node.append(image);
      node.addEventListener("click", () => {
        status.textContent = node.getAttribute("aria-label");
      });
      objects.set(object.id, { node, image, state: { ...defaults, ...object } });
      try {
        updateObject(object.id, {});
        stage.append(node);
      } catch (error) {
        objects.delete(object.id);
        status.textContent = error.message;
      }
    }

    function move(id) {
      objects.clear();
      current = scenes.get(id);
      title.textContent = current.name;
      title.focus({ preventScroll: true });
      back.disabled = !current.back;
      status.textContent = "読み込み中…";
      const image = new Image();
      image.alt = current.name;
      image.draggable = false;
      stage.replaceChildren(image);
      image.onerror = () => {
        if (stage.contains(image)) status.textContent = "背景を表示できません：" + current.background;
      };
      image.onload = () => {
        if (!stage.contains(image)) return;
        stage.style.setProperty("--scene-ratio", image.naturalWidth / image.naturalHeight);
        status.textContent = current.hint ?? "";
        for (const spot of current.hotspots) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "go-story-hotspot";
          button.setAttribute("aria-label", spot.label);
          Object.assign(button.style, {
            left: spot.x * 100 + "%", top: spot.y * 100 + "%",
            width: spot.width * 100 + "%", height: spot.height * 100 + "%"
          });
          button.addEventListener("click", () => move(spot.to));
          stage.append(button);
        }
        for (const object of current.objects ?? []) placeObject(object);
      };
      image.src = current.background;
    }

    back.addEventListener("click", () => move(current.back));
    debug.addEventListener("change", () => stage.classList.toggle("show-areas", debug.checked));

    async function start() {
      objects.clear();
      const request = ++revision;
      stage.replaceChildren();
      debug.checked = false;
      stage.classList.remove("show-areas");
      back.disabled = true;
      title.textContent = "探索";
      status.textContent = "読み込み中…";
      try {
        const response = await fetch("./data/story/story.json");
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        if (request !== revision || view.classList.contains("is-hidden")) return;
        scenes = validate(data, characterMap);
        move(data.start);
      } catch (error) {
        if (request === revision) status.textContent = "探索データを読み込めません：" + error.message;
      }
    }
    return { view, start, updateObject };
  }

  return { create, validate };
})();
