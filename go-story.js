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
        if (!nonempty(spot?.id) || ids.has(spot.id) || !nonempty(spot.label) ||
            (spot.event === undefined ? !scenes.has(spot.to) : spot.to !== undefined)) {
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
    return geneOrderStoryEvents.compile({ events: [], dialogues: [], flags: [], ...data }, scenes,
      (object, changes) => validateObject({ ...defaults, ...object, ...changes }, characterMap));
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
      <button type="button" class="go-story-talk" hidden>
        <strong></strong><span aria-live="polite"></span><small>次へ ▼</small>
      </button>
      <footer>
        <p role="status"></p>
        <label><input type="checkbox">開発用・判定表示</label>
      </footer>`;
    const stage = view.querySelector(".go-story-stage");
    const title = view.querySelector("h1");
    const back = view.querySelector("[data-back]");
    const debug = view.querySelector("input");
    const status = view.querySelector("p");
    const talk = view.querySelector(".go-story-talk");
    const spots = new Map();
    const saved = new Map();
    let current, engine, session, notice = "";

    function refresh(busy, count, total) {
      stage.inert = busy;
      back.disabled = busy || !current?.back || !engine.matches(current.backIf);
      if (!current) return;
      for (const [spot, node] of spots) {
        node.hidden = !engine.matches(spot.visibleIf);
        node.disabled = !engine.matches(spot.enabledIf) || !!spot.event && !engine.available(spot.event);
      }
      for (const { state, node } of objects.values()) {
        node.hidden = !state.visible || !engine.matches(state.visibleIf);
        node.disabled = !state.clickable || state.opacity === 0 || !engine.matches(state.enabledIf) ||
          !!state.event && !engine.available(state.event);
      }
      const finished = current.completeIf && engine.matches(current.completeIf);
      const hint = finished ? current.completeHint : current.hint;
      status.textContent = notice || (total && !finished ? "必須調査 " + count + "/" + total + "　" : "") + (hint ?? "");
    }

    function trigger(action) {
      if (!engine || engine.busy) return;
      notice = "";
      return engine.run(action);
    }

    // Keep only plain state across visits, never detached DOM nodes.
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
      saved.get(current.id).set(id, obj);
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
        if (engine.busy) return;
        if (object.event) trigger({ event: object.event });
        else status.textContent = node.getAttribute("aria-label");
      });
      objects.set(object.id, { node, image, initial: object, state: saved.get(current.id).get(object.id) ?? { ...defaults, ...object } });
      try {
        updateObject(object.id, {});
        stage.append(node);
      } catch (error) {
        objects.delete(object.id);
        status.textContent = error.message;
      }
    }

async function enter(scene, signal) {
      const image = new Image();
      image.alt = scene.name;
      image.draggable = false;
      image.src = scene.background;
      try { await image.decode(); }
      catch { throw new Error("背景を表示できません：" + scene.background); }
      signal.throwIfAborted();
      objects.clear();
      spots.clear();
      current = scene;
      if (!saved.has(scene.id)) saved.set(scene.id, new Map());
      title.textContent = current.name;
      title.focus({ preventScroll: true });
      stage.replaceChildren(image);
      stage.style.setProperty("--scene-ratio", image.naturalWidth / image.naturalHeight);
      for (const spot of current.hotspots) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "go-story-hotspot";
        button.setAttribute("aria-label", spot.label);
        if (spot.marker) button.textContent = spot.marker;
        Object.assign(button.style, {
          left: spot.x * 100 + "%", top: spot.y * 100 + "%",
          width: spot.width * 100 + "%", height: spot.height * 100 + "%"
        });
        button.addEventListener("click", () => trigger(spot));
        spots.set(spot, button);
        stage.append(button);
      }
      for (const object of current.objects ?? []) placeObject(object);
    }

    async function applyObject(id, changes, duration, reset, signal) {
      const entry = objects.get(id);
      if (!entry) throw new Error("配置がありません：" + id);
      const previous = entry.state;
      if (reset) entry.state = { ...defaults, ...entry.initial };
      try {
        updateObject(id, changes, duration);
        await Promise.all([entry.image.decode(), ...entry.node.getAnimations().map(a => a.finished)]);
      } catch {
        signal.throwIfAborted();
        entry.state = previous;
        updateObject(id, {});
        throw new Error("配置を更新できません：" + id);
      }
    }

    function dialogue(lines, signal) {
      return new Promise((resolve, reject) => {
        let index = 0;
        function close() {
          talk.hidden = true;
          talk.onclick = null;
          signal.removeEventListener("abort", cancel);
          title.focus({ preventScroll: true });
        }
        function cancel() {
          close();
          reject(signal.reason);
        }
        function advance() {
          if (index === lines.length) {
            close();
            resolve();
            return;
          }
          const line = lines[index++];
          talk.querySelector("strong").textContent = line.speaker;
          talk.querySelector("span").textContent = line.text;
          talk.querySelector("small").textContent = index + " / " + lines.length + " ▼";
        }
        signal.addEventListener("abort", cancel, { once: true });
        talk.hidden = false;
        talk.onclick = advance;
        advance();
        talk.focus({ preventScroll: true });
      });
    }
    view.addEventListener("keydown", event => {
      if (talk.hidden || event.key !== "Enter" || event.target.closest("[data-go-page]")) return;
      event.preventDefault();
      if (!event.repeat) talk.click();
    });
    back.addEventListener("click", () => {
      if (!back.disabled) trigger({ to: current.back });
    });
    debug.addEventListener("change", () => stage.classList.toggle("show-areas", debug.checked));

    function stop() {
      session?.abort();
      session = engine = current = null;
      objects.clear();
      spots.clear();
      saved.clear();
      stage.replaceChildren();
      notice = "";
    }

    async function start() {
      stop();
      session = new AbortController();
      const { signal } = session;
      debug.checked = false;
      stage.classList.remove("show-areas");
      back.disabled = true;
      title.textContent = "探索";
      status.textContent = "読み込み中…";
      const error = err => { status.textContent = notice = "探索エラー：" + err.message; };
      try {
        const response = await fetch("./data/story/story.json", { signal });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        signal.throwIfAborted();
        const story = validate(data, characterMap);
        scenes = story.scenes;
        engine = geneOrderStoryEvents.create(story, {
          refresh, error,
          enter: scene => enter(scene, signal),
          dialogue: lines => dialogue(lines, signal),
          object: (...args) => applyObject(...args, signal),
          wait: ms => new Promise((resolve, reject) => {
            const cancel = () => { clearTimeout(timer); reject(signal.reason); };
            const timer = setTimeout(() => {
              signal.removeEventListener("abort", cancel);
              resolve();
            }, ms);
            signal.addEventListener("abort", cancel, { once: true });
          })
        }, signal);
        await trigger({ to: data.start });
      } catch (err) {
        if (!signal.aborted) error(err);
      }
    }
    return { view, start, stop, updateObject };
  }

  return { create, validate };
})();

