// Only the exploration screen loads story content.
const geneOrderStory = (() => {
  const nonempty = value => typeof value === "string" && value.trim().length > 0;

  function validate(data) {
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

  function create() {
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

    function move(id) {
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
      };
      image.src = current.background;
    }

    back.addEventListener("click", () => move(current.back));
    debug.addEventListener("change", () => stage.classList.toggle("show-areas", debug.checked));

    async function start() {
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
        scenes = validate(data);
        move(data.start);
      } catch (error) {
        if (request === revision) status.textContent = "探索データを読み込めません：" + error.message;
      }
    }
    return { view, start };
  }

  return { create, validate };
})();
