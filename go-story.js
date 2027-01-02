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

  function validate(data, characterMap, skillMap, learnsetRows = [], equipmentMap = new Map(), mapData = null) {
    if (!Array.isArray(data?.scenes)) throw new Error("場所一覧がありません。");
    const growth = geneOrderStoryGrowth.compile(data.growth);
    const scenes = new Map();
    for (const scene of data.scenes) {
      if (!nonempty(scene?.id) || scenes.has(scene.id) || !nonempty(scene.name) ||
          !nonempty(scene.background) || !Array.isArray(scene.hotspots)) {
        throw new Error("場所の定義またはIDが不正です：" + (scene?.id ?? "未設定"));
      }
      scenes.set(scene.id, scene);
    }
    const canLearnSkill = (characterId, skillId) => characterMap.get(characterId)?.skillIds?.includes(skillId) === true ||
      geneOrderTraining.learnedSkills(learnsetRows, characterId).some(row => row.skill_id === skillId && skillMap?.has(skillId));
    if (!scenes.has(data.start)) throw new Error("開始地点が存在しません。");
    for (const scene of scenes.values()) {
      if (scene.back !== undefined && !scenes.has(scene.back)) throw new Error(scene.id + " の戻り先が不正です。");
      if (scene.facilities !== undefined && (!scene.facilities || typeof scene.facilities !== "object" || Array.isArray(scene.facilities) ||
          Object.keys(scene.facilities).some(key => !["geneOrder", "skillChange", "geneAssist", "equipmentChange"].includes(key)) ||
          Object.values(scene.facilities).some(value => typeof value !== "boolean"))) throw new Error(scene.id + " の育成設備定義が不正です。");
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
        const actionCount = [spot?.to !== undefined, spot?.event !== undefined, spot?.map !== undefined].filter(Boolean).length;
        if (!nonempty(spot?.id) || ids.has(spot.id) || !nonempty(spot.label) || actionCount !== 1 ||
            spot.to !== undefined && !scenes.has(spot.to) || spot.map !== undefined && spot.map !== "floor" ||
            spot.display !== undefined && !["transparent", "button"].includes(spot.display) ||
            spot.text !== undefined && (typeof spot.text !== "string" || spot.text.length > 80) ||
            spot.display === "button" && !spot.text?.trim()) {
          throw new Error(scene.id + " の範囲ID、名称または移動先が不正です。");
        }
        if (spot.event !== undefined && !data.events?.some(event => event.id === spot.event && event.scene === scene.id)) throw new Error(scene.id + " のホットスポットイベントは同じシーンに所属する既存イベントを指定してください。");
        if (spot.map === "floor" && mapData && !Object.values(mapData.buildings ?? {}).some(building => building.rooms.some(room => room.sceneId === scene.id))) throw new Error(scene.id + " は棟フロアMAPに登録されていません。");
        ids.add(spot.id);
        const { x, y, width, height } = spot;
        if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 ||
            width <= 0 || height <= 0 || x + width > 1 || y + height > 1) {
          throw new Error(scene.id + " / " + spot.id + " の座標が不正です。");
        }
      }
    }
    for (const battle of data.battles ?? []) {
      const teams = battle?.teams;
      const playerSelection = battle?.playerSelection;
      const ownedSource = playerSelection?.source === "owned";
      if (!nonempty(battle?.id) || !nonempty(battle.npcName) || typeof battle.mustWin !== "boolean" ||
          !teams || !Array.isArray(teams.enemy) || !teams.enemy.length || teams.enemy.length > 4 ||
          ownedSource && (teams.player !== undefined && (!Array.isArray(teams.player) || teams.player.length > 0) ||
            !Number.isSafeInteger(playerSelection.slotLimit) || playerSelection.slotLimit <= 0 ||
            typeof playerSelection.revealEnemyRoster !== "boolean" || typeof playerSelection.allowCancel !== "boolean" ||
            Object.keys(playerSelection).some(key => !["source", "slotLimit", "revealEnemyRoster", "allowCancel"].includes(key))) ||
          !ownedSource && (!Array.isArray(teams.player) || !teams.player.length || teams.player.length > 4 || playerSelection !== undefined) ||
          !scenes.has(battle.scene) || !battle.resultEvents || typeof battle.resultEvents !== "object") {
        throw new Error("NPC戦闘の定義が不正です：" + (battle?.id ?? "未設定"));
      }
      const battleRosters = ownedSource ? [teams.enemy] : [teams.player, teams.enemy];
      for (const roster of battleRosters) {
        const ids = roster.map(member => typeof member === "string" ? member : member?.characterId);
        const identities = roster.map((member, index) => typeof member === "string" ? ids[index] : member?.individualId ?? ids[index]);
        if (new Set(identities).size !== roster.length || roster.some((member, index) => {
          const skills = typeof member === "string" ? undefined : member?.skills;
          return !characterMap?.has(ids[index]) || (typeof member !== "string" &&
            (!member || typeof member !== "object" || Object.keys(member).some(key => !["characterId", "skills", "individualId"].includes(key)) ||
              member.individualId !== undefined && (typeof member.individualId !== "string" || !member.individualId.trim()))) ||
            (skills !== undefined && (!Array.isArray(skills) || !skills.length || skills.length > 4 ||
              new Set(skills).size !== skills.length || skills.some(id => !skillMap?.has(id))));
        })) {
          throw new Error("NPC戦闘の編成が不正です：" + battle.id);
        }
      }
      const reward = battle.licenseReward;
      if (reward !== undefined) {
        if (!reward || typeof reward !== "object" || Array.isArray(reward) ||
            !["none", "opponent-lineup", "specific"].includes(reward.mode) ||
            Object.keys(reward).some(key => !["mode", "include", "exclude"].includes(key)) ||
            reward.include !== undefined && (!Array.isArray(reward.include) || new Set(reward.include).size !== reward.include.length || reward.include.some(id => !characterMap?.has(id))) ||
            reward.exclude !== undefined && (!Array.isArray(reward.exclude) || new Set(reward.exclude).size !== reward.exclude.length || reward.exclude.some(id => !characterMap?.has(id))) ||
            reward.mode === "specific" && (!Array.isArray(reward.include) || !reward.include.length) ||
            reward.mode === "none" && ((reward.include?.length ?? 0) > 0 || (reward.exclude?.length ?? 0) > 0)) {
          throw new Error("ライセンス報酬の定義が不正です：" + battle.id);
        }
      }
      if (battle.rewards !== undefined && (!battle.rewards || typeof battle.rewards !== "object" || Array.isArray(battle.rewards) ||
          Object.keys(battle.rewards).some(key => !["research", "individualOrder"].includes(key)) ||
          battle.rewards.research !== undefined && (!Number.isSafeInteger(battle.rewards.research) || battle.rewards.research <= 0) ||
          battle.rewards.individualOrder !== undefined && (!Number.isSafeInteger(battle.rewards.individualOrder) || battle.rewards.individualOrder < 1 || battle.rewards.individualOrder > 5))) {
        throw new Error("戦闘成長報酬の定義が不正です：" + battle.id);
      }
      if (battle.rewardRoster !== undefined && (!Array.isArray(battle.rewardRoster) || battle.rewardRoster.length < 1 || battle.rewardRoster.length > 6 ||
          battle.rewardRoster.some(member => !member || typeof member !== "object" || !nonempty(member.individualId)) ||
          new Set(battle.rewardRoster.map(member => member.individualId)).size !== battle.rewardRoster.length)) {
        throw new Error("個体別ポイントの対象編成が不正です：" + battle.id);
      }
    }
    const compiled = geneOrderStoryEvents.compile({ events: [], dialogues: [], flags: [], ...data }, scenes,
      (object, changes) => validateObject({ ...defaults, ...object, ...changes }, characterMap), characterMap, skillMap, canLearnSkill, equipmentMap);
    if (!Number.isSafeInteger(compiled.initialDay) || compiled.initialDay < 1 || compiled.initialDay > 1000000) throw new Error("開始日数が不正です。");
    const validateMapCondition = expr => {
      if (expr === undefined) return true;
      if (!expr || typeof expr !== "object" || Array.isArray(expr) || Object.keys(expr).length !== 1) return false;
      const [key, value] = Object.entries(expr)[0];
      if (key === "all" || key === "any") return Array.isArray(value) && value.length > 0 && value.every(validateMapCondition);
      if (key === "not") return validateMapCondition(value);
      if (["day", "dayAtLeast", "dayAtMost"].includes(key)) return Number.isSafeInteger(value) && value >= 1;
      if (key === "flag") return compiled.flags.has(value);
      if (key === "done") return compiled.events.has(value);
      if (key === "scene") return scenes.has(value);
      return false;
    };
    if (!mapData || !Array.isArray(mapData.campus?.buildings) || !mapData.buildings || typeof mapData.buildings !== "object") throw new Error("研究所マップ定義が不正です。");
    const buildingIds = new Set();
    const roomIds = new Map();
    const validPoints = points => Array.isArray(points) && points.length >= 3 && points.every(point => Array.isArray(point) && point.length === 2 && point.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
    for (const building of mapData.campus.buildings) {
      if (!nonempty(building?.id) || buildingIds.has(building.id) || !validPoints(building.points) || !mapData.buildings[building.id]) throw new Error("研究所棟の定義が不正です。");
      buildingIds.add(building.id);
      const floor = mapData.buildings[building.id];
      if (!Array.isArray(floor.rooms) || !validateMapCondition(building.enabledIf) || !validateMapCondition(floor.enabledIf)) throw new Error(building.id + "棟のフロア定義が不正です。");
      const ids = new Set();
      for (const room of floor.rooms) {
        if (!nonempty(room.id) || ids.has(room.id) || !validPoints(room.points) || typeof room.visitable !== "boolean" || !validateMapCondition(room.enabledIf) || room.sceneId !== null && room.sceneId !== undefined && !nonempty(room.sceneId)) throw new Error(building.id + "棟の部屋定義が不正です。");
        ids.add(room.id);
        if (room.sceneId) roomIds.set(room.sceneId, { buildingId: building.id, roomId: room.id });
      }
    }
    for (const event of compiled.events.values()) for (const action of event.actions) if (action.type === "setMapTarget") {
      const floor = mapData.buildings[action.buildingId];
      if (!floor || action.roomId !== undefined && action.roomId !== null && !floor.rooms.some(room => room.id === action.roomId)) throw new Error(event.id + " のMAP目標が存在しません。");
    }
    if (mapData.routes !== undefined && (!Array.isArray(mapData.routes) || mapData.routes.some(route => !scenes.has(route?.from) || !scenes.has(route?.to) || route.from === route.to || !compiled.events.has(route.eventId) || !validateMapCondition(route.when)))) throw new Error("MAP途中イベントの定義が不正です。");
    compiled.roomLocations = roomIds;
    compiled.growth = growth;
    return compiled;
  }

  function create(characterMap, skillMap, startBattle, saveStore = geneOrderStorySave.create(), options = {}) {
    const dataUrl = typeof options.dataUrl === "string" && options.dataUrl.startsWith("./data/story/")
      ? options.dataUrl : "./data/story/story.json";
    const view = document.createElement("section");
    view.className = "go-story is-hidden";
    view.dataset.goTheme = "sf";
    view.dataset.goAtmosphere = "research";
    view.setAttribute("aria-label", "ストーリーモード");
    view.innerHTML = `
      <header>
        <button type="button" class="go-theme-button" data-back><span>戻る</span></button>
        <h1 tabindex="-1" aria-live="polite"></h1>
        <button type="button" class="go-theme-button" data-owned>所有GENE</button>
        <button type="button" class="go-theme-button" data-institute-map>研究所MAP</button>
        <button type="button" class="go-theme-button" data-room-map hidden>所属棟MAP</button>
        <button type="button" class="go-theme-button" data-go-page="title"><span>タイトルへ</span></button>
      </header>
      <div class="go-story-viewport"><div class="go-story-stage"></div><img class="go-story-portrait" alt="" hidden></div>
      <button type="button" class="go-story-talk" hidden>
        <strong></strong><span aria-live="polite"></span><small aria-hidden="true">▷</small>
      </button>
      <footer>
        <p role="status"></p>
        <label><input type="checkbox">開発用・判定表示</label>
      </footer>
      <dialog class="go-story-owned" data-owned-dialog aria-labelledby="go-story-owned-title">
        <h2 id="go-story-owned-title">所有GENE</h2><p data-owned-summary></p>
        <div data-owned-list></div><section data-owned-detail hidden></section>
        <button type="button" class="go-theme-button" data-owned-close>閉じる</button>
      </dialog>
      <dialog class="go-story-license" data-license-dialog aria-labelledby="go-story-license-title">
        <h2 id="go-story-license-title" data-license-title>戦闘報酬</h2>
        <p data-license-prompt></p><div data-license-list></div>
        <p data-license-reward></p>
        <p data-license-status role="status"></p><button type="button" class="go-theme-button" data-license-confirm disabled>選択を確定</button>
      </dialog>
      <dialog class="go-story-team-select" data-team-dialog aria-labelledby="go-story-team-title">
        <h2 id="go-story-team-title">戦闘編成</h2>
        <p data-team-summary></p><p data-team-message role="status"></p><section data-team-enemy hidden><h3>相手の編成</h3><div data-team-enemy-list></div></section><div data-team-list></div>
        <section class="go-story-team-detail" data-team-detail hidden aria-live="polite"></section>
        <div class="go-story-team-actions"><button type="button" class="go-theme-button" data-team-cancel>キャンセル</button>
          <button type="button" class="go-theme-button" data-team-confirm>編成を確定</button></div>
      </dialog>`;
    const stage = view.querySelector(".go-story-stage");
    const portrait = view.querySelector(".go-story-portrait");
    const title = view.querySelector("h1");
    const back = view.querySelector("[data-back]");
    const instituteMapButton = view.querySelector("[data-institute-map]");
    const roomMapButton = view.querySelector("[data-room-map]");
    const debug = view.querySelector("input");
    const status = view.querySelector("p");
    const talk = view.querySelector(".go-story-talk");
    const ownedDialog = view.querySelector("[data-owned-dialog]");
    const licenseDialog = view.querySelector("[data-license-dialog]");
    const teamDialog = view.querySelector("[data-team-dialog]");
    let ownership = geneOrderStoryOwnership.create(characterMap);
    let growth;
    let training;
    let equipment;
    let equipmentMap = new Map();
    let trainingTablesPromise;
    let licenseChoice = null;
    let environment;
    const spots = new Map();
    const saved = new Map();
    const environments = new Map();
    let current, engine, session, selectedIndividualId = null, notice = "", dialogueAdvanceKey = null;
    let suspended = false;
    let instituteMap = null;
    let sceneMap = null;
    let mapMode = null;
    let teamSelection = null;

    function saveState(engineState) {
      if (current && environment) environments.set(current.id, environment.snapshot());
      const objectStates = Object.fromEntries([...saved].map(([sceneId, values]) => [sceneId, Object.fromEntries(values)]));
      const environmentStates = Object.fromEntries([...environments].map(([sceneId, value]) => [sceneId, value]));
      const result = saveStore.write({ engine: engineState, objects: objectStates, environments: environmentStates,
        ownership: ownership.snapshot(), growth: growth?.snapshot() ?? geneOrderStoryGrowth.blank(),
        training: training?.snapshot() ?? geneOrderStoryTraining.blank(),
        equipment: equipment?.snapshot() ?? geneOrderStoryEquipment.blank() });
      if (!result.ok) {
        notice = result.error;
        if (engine) refresh(engine.busy, 0, 0);
      } else if (notice === "オートセーブに失敗しました。") notice = "";
      return result.ok;
    }

    function validateSaveState(state, story, mapData = instituteMap) {
      if (!state || typeof state !== "object" || Array.isArray(state) ||
          !state.engine || typeof state.engine !== "object" || !state.objects || typeof state.objects !== "object" ||
          Array.isArray(state.objects) || !state.environments || typeof state.environments !== "object" || Array.isArray(state.environments)) {
        throw new Error("ストーリーの保存内容が不正です。");
      }
      const canLearnSkill = (characterId, skillId) => characterMap.get(characterId)?.skillIds?.includes(skillId) === true ||
        geneOrderTraining.learnedSkills(trainingTables?.learnsetRows ?? [], characterId).some(row => row.skill_id === skillId && skillMap.has(skillId));
      const ownerCheck = geneOrderStoryOwnership.create(characterMap, state.ownership ?? geneOrderStoryOwnership.blank(), { canLearnSkill });
      const growthState = state.growth ?? geneOrderStoryGrowth.blank();
      const growthCheck = geneOrderStoryGrowth.create(story.growth, ownerCheck, growthState);
      const trainingCheck = geneOrderStoryTraining.create({ characterMap, skillMap, learnsetRows: trainingTables?.learnsetRows ?? [],
        assists: trainingTables?.assists ?? new Map(), ownership: ownerCheck, growth: growthCheck,
        initial: state.training ?? geneOrderStoryTraining.blank() });
      const equipmentCheck = geneOrderStoryEquipment.create(equipmentMap, ownerCheck, state.equipment ?? geneOrderStoryEquipment.blank());
      const checkEngine = geneOrderStoryEvents.create(story, {}, new AbortController().signal);
      checkEngine.restore(state.engine);
      const owners = ownerCheck.snapshot(), growthSnapshot = growthCheck.snapshot();
      const ownerMap = new Map(owners.individuals.map(owner => [owner.individualId, owner]));
      if (state.engine.lastOwnedTeamIds !== undefined && (!Array.isArray(state.engine.lastOwnedTeamIds) ||
          new Set(state.engine.lastOwnedTeamIds).size !== state.engine.lastOwnedTeamIds.length ||
          state.engine.lastOwnedTeamIds.some(id => !ownerMap.has(id)))) {
        throw new Error("前回のストーリー編成が所有個体データと一致しません。");
      }
      const savedSelection = state.engine.battle?.selectedIndividualIds;
      if (savedSelection && savedSelection.some(id => !ownerMap.has(id))) {
        throw new Error("保存された戦闘編成に未所有の個体があります。");
      }
      if (savedSelection) {
        const battle = story.battles.get(state.engine.battle.battleId);
        const selection = battle?.playerSelection;
        if (selection?.source !== "owned" || geneOrderStoryTeam.validateSelection(savedSelection, ownerMap, characterMap, selection.slotLimit).ok !== true) {
          throw new Error("保存された戦闘編成がSLOT上限に適合しません。");
        }
      }
      const engineGrants = state.engine.processedGrants ?? [], engineGrowthGrants = state.engine.processedGrowthGrants ?? [];
      const engineEquipmentGrants = state.engine.processedEquipmentGrants ?? [];
      if (owners.processedGrants.some(id => !engineGrants.includes(id)) || engineGrants.some(id => !owners.processedGrants.includes(id)) ||
          growthSnapshot.processedGrants.some(id => !engineGrowthGrants.includes(id)) || engineGrowthGrants.some(id => !growthSnapshot.processedGrants.includes(id)) ||
          equipmentCheck.snapshot().processedGrants.some(id => !engineEquipmentGrants.includes(id)) ||
          engineEquipmentGrants.some(id => !equipmentCheck.snapshot().processedGrants.includes(id)) ||
          owners.claimedBattles.some(id => !story.battles.has(id)) ||
          state.engine.battle?.reward?.status === "pending" && owners.claimedBattles.includes(state.engine.battle.battleId)) {
        throw new Error("報酬処理と所有個体データが一致しません。");
      }
      if (growthSnapshot.claimedBattleRewards.some(id => !story.battles.has(id)) ||
          state.engine.battle?.reward?.status === "claimed" && !growthSnapshot.claimedBattleRewards.includes(state.engine.battle.battleId)) {
        throw new Error("戦闘報酬と成長データが一致しません。");
      }
      if (state.engine.battle?.reward?.status === "claimed" && state.engine.battle.reward.candidates.length > 0 &&
          !owners.claimedBattles.includes(state.engine.battle.battleId)) {
        throw new Error("ライセンス報酬と所有個体データが一致しません。");
      }
      if (state.engine.battle?.reward?.status === "pending" && growthSnapshot.claimedBattleRewards.includes(state.engine.battle.battleId)) {
        throw new Error("未確定の戦闘報酬が既に適用されています。");
      }
      if (state.engine.battle?.reward?.status === "none" && growthSnapshot.claimedBattleRewards.includes(state.engine.battle.battleId)) {
        throw new Error("報酬のない戦闘に成長報酬が適用されています。");
      }
      for (const individual of owners.individuals) {
        growthCheck.summary(individual.individualId);
      }
      trainingCheck.validateOwners();
      const target = state.engine.mapTarget;
      if (target && (!mapData?.buildings?.[target.buildingId] || target.roomId !== null && !mapData.buildings[target.buildingId].rooms.some(room => room.id === target.roomId))) throw new Error("保存されたMAP目標が存在しません。");
      for (const [sceneId, objectStates] of Object.entries(state.objects)) {
        const scene = story.scenes.get(sceneId);
        if (!scene || !objectStates || typeof objectStates !== "object" || Array.isArray(objectStates)) {
          throw new Error("保存された場所またはオブジェクト状態が不正です。");
        }
        const definitions = new Map((scene.objects ?? []).map(object => [object.id, object]));
        for (const [id, value] of Object.entries(objectStates)) {
          if (!definitions.has(id) || !value || typeof value !== "object" || Array.isArray(value)) {
            throw new Error("保存されたオブジェクトが存在しません：" + id);
          }
          validateObject({ ...defaults, ...definitions.get(id), ...value, id }, characterMap);
        }
      }
      for (const [sceneId, values] of Object.entries(state.environments)) {
        if (!story.scenes.has(sceneId) || !values || typeof values !== "object" || Array.isArray(values)) {
          throw new Error("保存された環境状態が不正です。");
        }
        for (const [effect, value] of Object.entries(values)) {
          if (!geneOrderStoryEnvironment.names.has(effect) || ["flash", "shake"].includes(effect) ||
              !value || typeof value !== "object" || typeof value.active !== "boolean" ||
              !Number.isFinite(value.intensity) || value.intensity < 0 || value.intensity > 1 ||
              !Number.isFinite(value.durationMs) || value.durationMs < 0 || value.durationMs > 10000 ||
              !Number.isFinite(value.fadeMs) || value.fadeMs < 0 || value.fadeMs > 5000) {
            throw new Error("保存された環境演出が不正です：" + effect);
          }
        }
      }
    }

    function prepareSavedState(state, story) {
      const prepared = structuredClone(state);
      prepared.engine.processedGrowthGrants ??= [];
      prepared.engine.processedEquipmentGrants ??= [];
      prepared.training ??= geneOrderStoryTraining.blank();
      if (!prepared.equipment) {
        const owned = new Map();
        for (const individual of prepared.ownership?.individuals ?? []) {
          if (typeof individual.equipmentId === "string" && individual.equipmentId) {
            owned.set(individual.equipmentId, (owned.get(individual.equipmentId) ?? 0) + 1);
          }
        }
        prepared.equipment = { ...geneOrderStoryEquipment.blank(), owned: [...owned].map(([equipmentId, quantity]) => ({ equipmentId, quantity })) };
      }
      if (prepared.growth) return prepared;
      const claimed = new Set(prepared.ownership?.claimedBattles ?? []);
      for (const eventId of prepared.engine.completedEvents ?? []) {
        for (const action of story.events.get(eventId)?.actions ?? []) {
          if (action.type === "battle") claimed.add(action.id);
        }
      }
      const currentBattle = prepared.engine.battle;
      if (currentBattle && ["result-pending", "complete"].includes(currentBattle.status)) claimed.add(currentBattle.battleId);
      const growthState = geneOrderStoryGrowth.blank();
      growthState.claimedBattleRewards = [...claimed];
      prepared.growth = growthState;
      return prepared;
    }

    async function inspectSave(state) {
      try {
        const response = await fetch(dataUrl);
        if (!response.ok) throw new Error("ストーリーデータを読み込めません。");
        const tables = await getTrainingTables();
        trainingTables = tables;
        equipmentMap = await geneOrderStoryEquipment.load();
        const mapResponse = await fetch(mapDataUrl);
        if (!mapResponse.ok) throw new Error("研究所マップを読み込めません。");
        const mapData = await mapResponse.json();
        const story = validate(await response.json(), characterMap, skillMap, tables.learnsetRows, equipmentMap, mapData);
        validateSaveState(prepareSavedState(state, story), story, mapData);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error.message || "セーブデータを読み込めません。" };
      }
    }

    async function getTrainingTables() {
      trainingTablesPromise ??= geneOrderStoryTraining.load();
      try { return await trainingTablesPromise; }
      catch (error) { trainingTablesPromise = null; throw error; }
    }

    function renderOwned() {
      const rows = ownership.list();
      const rank = growth?.rankInfo();
      view.querySelector("[data-owned-summary]").textContent =
        `総個体数 ${rows.length}　種類数 ${new Set(rows.map(row => row.characterId)).size}` +
        (rank ? `\n研究実績 ${rank.researchPoints}　主人公ランク ${rank.label ?? rank.id}　全個体共通ポイント ${rank.orderPoints}/40\nジーンオーダー ${rank.geneOrderUnlocked ? "解禁済み" : "未解禁"}` : "");
      const list = view.querySelector("[data-owned-list]"); list.replaceChildren();
      list.hidden = false;
      const detail = view.querySelector("[data-owned-detail]"); detail.hidden = true; detail.replaceChildren();
      if (!rows.length) { list.textContent = "所有GENEはまだいません。"; return; }
      for (const row of rows) {
        const card = document.createElement("button"), image = new Image(), summary = document.createElement("span");
        card.type = "button"; card.className = "go-story-owner-card"; card.dataset.ownerId = row.individualId;
        image.alt = ""; image.src = row.character?.imageSrc ?? "";
        const skills = row.skillIds.map(id => `${id}${skillMap?.get(id)?.name ? " " + skillMap.get(id).name : ""}`).join("、");
        const order = growth.summary(row.individualId);
        const equipmentName = row.equipmentId ? equipmentMap.get(row.equipmentId)?.name ?? row.equipmentId : "装備なし";
        appendCharacterDescriptor(summary, row.character, `\n個体 ${row.individualId}　同種 ${ownership.count(row.characterId)}体　${equipmentName}\n技 ${skills}　ジーンオーダー ${order.allocated}/${order.available}`);
        card.append(image, summary); list.append(card);
      }
    }

    function selectOwnedTeam(battle, previousIds = [], signal = session?.signal) {
      const selection = battle?.playerSelection;
      if (selection?.source !== "owned" || !Number.isSafeInteger(selection.slotLimit) || selection.slotLimit <= 0) {
        return Promise.reject(new Error("所有個体編成の定義が不正です。"));
      }
      const ownerRows = ownership.list();
      const owners = new Map(ownerRows.map(owner => [owner.individualId, owner]));
      let selected = geneOrderStoryTeam.initialSelection(previousIds, ownerRows, characterMap, selection.slotLimit);
      return new Promise((resolve, reject) => {
        const list = view.querySelector("[data-team-list]"), summary = view.querySelector("[data-team-summary]");
        const message = view.querySelector("[data-team-message]"), cancelButton = view.querySelector("[data-team-cancel]");
        const enemySection = view.querySelector("[data-team-enemy]"), enemyList = view.querySelector("[data-team-enemy-list]");
        const detail = view.querySelector("[data-team-detail]");
        detail.hidden = true; detail.replaceChildren();
        let settled = false;
        const finish = result => {
          if (settled) return;
          settled = true;
          teamSelection = null;
          teamDialog.close();
          teamDialog.removeEventListener("cancel", onCancel);
          signal?.removeEventListener("abort", onAbort);
          result instanceof Error ? reject(result) : resolve(result);
        };
        const onCancel = event => {
          event.preventDefault();
          if (selection.allowCancel === true || !ownerRows.some(owner => geneOrderStoryTeam.slotCost(owner, characterMap) !== null)) finish(null);
        };
        const onAbort = () => finish(signal.reason ?? new DOMException("探索を終了しました。", "AbortError"));
        teamSelection = { finish };
        teamDialog.addEventListener("cancel", onCancel);
        signal?.addEventListener("abort", onAbort, { once: true });
        const hasEligibleOwner = ownerRows.some(owner => {
          const slot = geneOrderStoryTeam.slotCost(owner, characterMap);
          return slot !== null && slot <= selection.slotLimit;
        });
        cancelButton.hidden = selection.allowCancel !== true && hasEligibleOwner;
        cancelButton.onclick = () => finish(null);
        const render = () => {
          const metrics = geneOrderStoryTeam.validateSelection(selected, owners, characterMap, selection.slotLimit);
          const used = metrics.ok ? metrics.used : selected.reduce((sum, id) => sum + (geneOrderStoryTeam.slotCost(owners.get(id), characterMap) ?? 0), 0);
          summary.textContent = `選択個体 ${selected.length}体　使用SLOT ${used}　残りSLOT ${Math.max(0, selection.slotLimit - used)} / 上限 ${selection.slotLimit}`;
          view.querySelector("[data-team-confirm]").disabled = !metrics.ok;
          message.textContent = !hasEligibleOwner ? "上限内で編成できる所有GENEがいません。戦闘を開始できません。" :
            "編成は1体以上です。選択順で先発・控えを決定します。";
          list.replaceChildren();
          enemySection.hidden = selection.revealEnemyRoster !== true;
          enemyList.replaceChildren();
          if (selection.revealEnemyRoster === true) for (const member of battle.teams?.enemy ?? []) {
            const character = characterMap.get(typeof member === "string" ? member : member?.characterId);
            if (!character) continue;
            const card = document.createElement("article"), image = new Image(), text = document.createElement("span");
            card.className = "go-story-team-card go-story-team-enemy"; image.alt = ""; image.src = character.imageSrc ?? "";
            appendCharacterDescriptor(text, character);
            card.append(image, text); enemyList.append(card);
          }
          for (const owner of ownerRows) {
            const character = owner.character, slot = geneOrderStoryTeam.slotCost(owner, characterMap);
            const usedIds = selected.includes(owner.individualId);
            const nextCost = usedIds ? null : geneOrderStoryTeam.validateSelection([...selected, owner.individualId], owners, characterMap, selection.slotLimit);
            const option = document.createElement("article"), row = document.createElement("button"), image = new Image(), text = document.createElement("span");
            option.className = "go-story-team-option";
            row.type = "button"; row.className = "go-story-team-card" + (usedIds ? " is-selected" : "");
            row.dataset.teamIndividual = owner.individualId; row.setAttribute("aria-pressed", String(usedIds));
            image.alt = ""; image.src = character?.imageSrc ?? "";
            const order = usedIds ? `　選択順 ${selected.indexOf(owner.individualId) + 1}` : "";
            const reason = slot === null ? "SLOT未設定または不正" : !usedIds && !nextCost.ok ? "上限を超えるため選択不可" : "";
            const equipmentName = owner.equipmentId ? equipmentMap.get(owner.equipmentId)?.name ?? owner.equipmentId : "装備なし";
            appendCharacterDescriptor(text, character, `\n個体 ${owner.individualId}${order}　${equipmentName}\n消費SLOT ${slot ?? "—"}${reason ? "　" + reason : ""}`);
            row.append(image, text);
            row.disabled = slot === null || !usedIds && !nextCost.ok;
            const inspect = makeNode("button", "個体詳細", "small-button go-story-team-detail-button");
            inspect.type = "button"; inspect.dataset.teamDetail = owner.individualId;
            option.append(row, inspect); list.append(option);
          }
        };
        list.onclick = event => {
          const inspect = event.target.closest("[data-team-detail]");
          if (inspect && list.contains(inspect)) {
            const info = training.profile(inspect.dataset.teamDetail), image = new Image();
            detail.replaceChildren(); detail.hidden = false;
            const heading = makeNode("h3"); appendCharacterDescriptor(heading, info.character, `　${info.owner.individualId}`);
            image.className = "go-story-team-detail-image"; image.alt = `${info.character.name}の画像`; image.src = info.character.imageSrc ?? "";
            const stats = makeNode("div", "", "go-story-stat-graphs"); appendStats(stats, info.baseStats, info.trainedStats);
            const skills = makeNode("p", `使用技　${info.owner.skillIds.map(id => skillMap.get(id)?.name ?? id).join("、")}`);
            const assist = makeNode("p", `ジーンアシスト　${assistIdLabel(info.assist, info.assistPair)}`);
            const currentEquipment = info.owner.equipmentId ? equipmentMap.get(info.owner.equipmentId) : null;
            const equipmentCounts = currentEquipment ? equipment.counts(currentEquipment.equipment_id) : { owned: 0, equipped: 0, available: 0 };
            const allocation = makeNode("p", `ジーンオーダー　${info.order.allocated}/${info.order.available}P`);
            const close = makeNode("button", "編成へ戻る", "go-theme-button"); close.type = "button";
            close.addEventListener("click", () => { detail.hidden = true; detail.replaceChildren(); });
            detail.append(heading, image, stats, allocation, skills, assist, makeNode("h4", "装備品"),
              equipmentDetailsNode(currentEquipment, equipmentCounts, Boolean(currentEquipment)), close);
            return;
          }
          const button = event.target.closest("[data-team-individual]");
          if (!button || !list.contains(button)) return;
          const changed = geneOrderStoryTeam.toggle(selected, button.dataset.teamIndividual, owners, characterMap, selection.slotLimit);
          if (!changed.ok) { message.textContent = changed.error; return; }
          selected = changed.ids; render();
        };
        view.querySelector("[data-team-confirm]").onclick = () => {
          const checked = geneOrderStoryTeam.validateSelection(selected, owners, characterMap, selection.slotLimit);
          if (!checked.ok) { message.textContent = checked.error; return; }
          try {
            const members = selected.map(individualId => {
              const info = training.profile(individualId);
              return { characterId: info.owner.characterId, individualId, skills: [...info.owner.skillIds], combatProfile: info.combat };
            });
            finish({ individualIds: [...selected], members });
          } catch (error) { message.textContent = error.message; }
        };
        render();
        if (!signal?.aborted) teamDialog.showModal();
        else onAbort();
      });
    }

    function makeNode(tag, text = "", className = "") {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    }

    function appendCharacterDescriptor(container, character, suffix = "") {
      container.replaceChildren();
      container.append(makeNode("span", character?.name ?? "名称未設定"), document.createTextNode("　"));
      const elementIds = [character?.element_1, character?.element_2].filter(id => id !== null && id !== undefined && id !== "");
      if (elementIds.length) {
        const icons = makeNode("span", "", "go-story-attribute-icons");
        for (const id of elementIds) {
          const label = state.elements.get(id)?.name ?? "未定義";
          icons.insertAdjacentHTML("beforeend", goAttributeIcon(id, label));
        }
        container.append(icons, document.createTextNode("　"));
      } else {
        container.append(makeNode("span", "属性未設定"), document.createTextNode("　"));
      }
      const speciesId = character?.species_id;
      container.append(makeNode("span", speciesId ? speciesLabel(speciesId) : "種族未設定", "go-story-species-label"));
      if (suffix) container.append(document.createTextNode(suffix));
    }

    function equipmentDetailsNode(item, stock = { owned: 0, equipped: 0, available: 0 }, compatible = true, reason = "") {
      const box = makeNode("div", "", "go-story-equipment-details");
      if (!item) { box.append(makeNode("strong", "装備なし")); return box; }
      const imagePath = item.image_id ? geneOrderEquipment.imagePath(item.image_id) : "";
      if (imagePath) {
        const image = new Image(); image.className = "go-story-equipment-image"; image.alt = ""; image.src = imagePath; box.append(image);
      }
      box.append(makeNode("strong", item.name), makeNode("p", item.description || "説明なし"),
        makeNode("p", `装備可能種族 ${item.speciesIds.map(speciesLabel).join("・")}`),
        makeNode("p", `所有 ${stock.owned}　装備中 ${stock.equipped}　未装備 ${stock.available}`),
        makeNode("p", reason || (compatible ? "この個体に装備できます。" : "この個体は装備できません。"), "go-story-equipment-status"));
      return box;
    }

    function appendStats(container, before, after) {
      for (const [key] of Object.entries(geneOrderStoryTraining.statLabels)) {
        const field = geneOrderTraining.statFields[key];
        const baseValue = before[field], currentValue = after[field];
        const row = makeNode("section", "", "go-story-stat-row");
        row.insertAdjacentHTML("afterbegin", goCharacterStat(field, currentValue, { baseValue, showPenalty: true }));
        container.append(row);
      }
    }

    function renderIndividual(individualId) {
      selectedIndividualId = individualId;
      const info = training.profile(individualId), { owner, character, order, assist, assistPair } = info;
      const list = view.querySelector("[data-owned-list]"), detail = view.querySelector("[data-owned-detail]");
      list.hidden = true; detail.hidden = false; detail.replaceChildren();
      const back = makeNode("button", "一覧へ戻る", "go-theme-button"); back.type = "button"; back.dataset.ownerList = "";
      const heading = makeNode("h3"); appendCharacterDescriptor(heading, character);
      const image = new Image(); image.className = "go-story-individual-image"; image.alt = `${character.name}の画像`; image.src = character.imageSrc ?? "";
      const identity = makeNode("p", `個体ID ${owner.individualId}　同種所有 ${ownership.count(owner.characterId)}体`);
      const currentEquipment = owner.equipmentId ? equipmentMap.get(owner.equipmentId) : null;
      const currentEquipmentCounts = currentEquipment ? equipment.counts(currentEquipment.equipment_id) : { owned: 0, equipped: 0, available: 0 };
      detail.append(back, heading, image, identity, makeNode("h4", "能力値"));
      const statGraphs = makeNode("div", "", "go-story-stat-graphs");
      appendStats(statGraphs, info.baseStats, info.trainedStats);
      detail.append(statGraphs, makeNode("h4", "ジーンオーダー"),
        makeNode("p", `${order.allocated}/${order.available}P配分　未配分 ${order.unallocated}P　ランク由来 ${order.rankPoints}P　個体獲得 ${order.individualPoints}/25P`),
        makeNode("h4", "使用技"));
      const skillList = makeNode("ul", "", "go-story-skill-list");
      for (const id of owner.skillIds) {
        const skill = skillMap.get(id);
        skillList.append(makeNode("li", `${skill?.name ?? id}　${skill?.element ?? "属性未設定"}　${skill?.category ?? ""}　威力 ${skill?.power ?? 0}　EN ${skill?.cost ?? 0}`));
      }
      detail.append(skillList, makeNode("h4", "ジーンアシスト"),
        makeNode("p", assistIdLabel(assist, assistPair)), makeNode("h4", "装備品"),
        equipmentDetailsNode(currentEquipment, currentEquipmentCounts, Boolean(currentEquipment)));

      const facilities = current?.facilities ?? {};
      const busy = !!engine?.busy;
      const actions = makeNode("div", "", "go-story-training-actions");
      const controls = [
        ["geneOrder", "ジーンオーダー設定", facilities.geneOrder === true && order.geneOrderUnlocked, "設備または技術が未解禁です。"],
        ["skillChange", "使用技設定", facilities.skillChange === true, "この場所では変更できません。"],
        ["geneAssist", "ジーンアシスト設定", facilities.geneAssist === true && training.geneAssistUnlocked, "設備または技術が未解禁です。"],
        ["equipmentChange", "装備品設定", facilities.equipmentChange === true && equipment.equipmentChangeUnlocked, "設備または技術が未解禁です。"]
      ];
      for (const [type, label, allowed, reason] of controls) {
        const button = makeNode("button", label, "go-theme-button");
        button.type = "button"; button.dataset.trainingEdit = type;
        button.disabled = busy || !allowed;
        button.title = busy ? "イベント終了後に変更できます。" : allowed ? "" : reason;
        actions.append(button);
      }
      const message = makeNode("p", busy ? "イベント実行中は育成内容を変更できません。" :
        `ジーンオーダー技術 ${order.geneOrderUnlocked ? "解禁済み" : "未解禁"}　／　ジーンアシスト技術 ${training.geneAssistUnlocked ? "解禁済み" : "未解禁"}　／　装備品変更技術 ${equipment.equipmentChangeUnlocked ? "解禁済み" : "未解禁"}　／　施設 ${current?.name ?? "不明"}`);
      detail.append(actions, message);
    }

    function assistIdLabel(assist, pair) {
      if (!assist.assist_id) return "補助なし";
      const up = pair?.up ? geneOrderStoryTraining.statLabels[pair.up] : "";
      const down = pair?.down ? geneOrderStoryTraining.statLabels[pair.down] : "";
      return `${assist.name}（上昇 ${up || "なし"}／下降 ${down || "なし"}）`;
    }

    function applyTrainingChange(individualId, change) {
      const previous = ownership.snapshot();
      try {
        change();
      } catch (error) {
        ownership.restore(previous);
        throw error;
      }
      if (!saveState(engine?.snapshot())) {
        ownership.restore(previous);
        throw new Error(notice || "育成内容を保存できませんでした。");
      }
      notice = "";
      renderOwned(); renderIndividual(individualId);
      return true;
    }

    function renderTrainingEditor(individualId, kind) {
      if (!current || engine?.busy) throw new Error("イベント中は育成内容を編集できません。");
      const info = training.profile(individualId), detail = view.querySelector("[data-owned-detail]");
      detail.replaceChildren();
      const title = { geneOrder: "ジーンオーダー", skillChange: "使用技の設定", geneAssist: "ジーンアシスト",
        equipmentChange: "装備品の設定" }[kind];
      detail.append(makeNode("h3", `${info.character.name}　${title}`));
      const panel = makeNode("div", "", "go-story-editor-panel"); detail.append(panel);
      let commit;
      if (kind === "geneOrder") {
        const draft = { ...info.owner.geneOrder };
        const summary = makeNode("p");
        panel.append(makeNode("p", `ランク由来 ${info.order.rankPoints}P　個体獲得 ${info.order.individualPoints}P　配分可能 ${info.order.available}P`), summary);
        const fields = makeNode("div", "", "go-story-order-fields"); panel.append(fields);
        const startingAllocation = Object.values(draft).reduce((sum, value) => sum + value, 0);
        function updatePreview() {
          const allocated = Object.values(draft).reduce((sum, value) => sum + value, 0);
          summary.textContent = `配分済み ${allocated}P　未配分 ${info.order.available - allocated}P`;
          fields.querySelectorAll("[data-order-value]").forEach(output => {
            output.textContent = String(draft[output.dataset.orderValue]);
            const row = output.parentElement;
            row.children[1].disabled = draft[output.dataset.orderValue] <= 0;
            row.children[3].disabled = draft[output.dataset.orderValue] >= 32 || allocated >= info.order.available;
          });
          try { preview.replaceChildren(); appendStats(preview, info.baseStats, training.previewAllocation(individualId, draft)); error.textContent = ""; }
          catch (issue) { preview.replaceChildren(); error.textContent = issue.message; }
        }
        const preview = makeNode("div", "", "go-story-training-preview");
        const error = makeNode("p", "", "go-story-training-error");
        for (const key of geneOrderTraining.stats) {
          const row = makeNode("div", "", "go-story-order-row"), label = makeNode("strong", geneOrderStoryTraining.statLabels[key]);
          const dec = makeNode("button", "−", "go-theme-button"), value = makeNode("output", String(draft[key]));
          const inc = makeNode("button", "+", "go-theme-button"); dec.type = inc.type = "button";
          dec.setAttribute("aria-label", `${geneOrderStoryTraining.statLabels[key]}を1減らす`);
          inc.setAttribute("aria-label", `${geneOrderStoryTraining.statLabels[key]}を1増やす`);
          value.dataset.orderValue = key;
          dec.disabled = draft[key] <= 0; inc.disabled = draft[key] >= 32 || startingAllocation >= info.order.available;
          dec.addEventListener("click", () => { if (draft[key] > 0) draft[key]--; value.textContent = String(draft[key]); dec.disabled = draft[key] <= 0; inc.disabled = draft[key] >= 32; updatePreview(); });
          inc.addEventListener("click", () => {
            const total = Object.values(draft).reduce((sum, item) => sum + item, 0);
            if (draft[key] < 32 && total < info.order.available) draft[key]++;
            value.textContent = String(draft[key]); dec.disabled = draft[key] <= 0; inc.disabled = draft[key] >= 32; updatePreview();
          });
          row.append(label, dec, value, inc); fields.append(row);
        }
        const reset = makeNode("button", "全配分をリセット", "go-theme-button"); reset.type = "button";
        reset.addEventListener("click", () => {
          if (!window.confirm("この個体のジーンオーダー配分をすべて0にしますか？")) return;
          for (const key of geneOrderTraining.stats) draft[key] = 0;
          fields.querySelectorAll("output").forEach((output, i) => { output.textContent = "0"; const row = output.parentElement; row.children[1].disabled = true; row.children[3].disabled = false; });
          updatePreview();
        });
        panel.append(reset, makeNode("h4", "能力値プレビュー"), preview, error); updatePreview();
        commit = () => applyTrainingChange(individualId, () => training.setOrder(individualId, draft, current.facilities));
      } else if (kind === "skillChange") {
        const draft = [...info.owner.skillIds], selects = [];
        const options = training.usableSkills(info.owner.characterId);
        const list = makeNode("div", "", "go-story-skill-editor"); panel.append(makeNode("p", "初期技と研究解禁済み技から最大4つを設定します。"), list);
        function updateDescription() {
          const selected = selects.map(select => select.value).filter(Boolean);
          const description = makeNode("div", "", "go-story-skill-description");
          for (const id of selected) {
            const skill = skillMap.get(id);
            if (!skill) continue;
            description.append(makeNode("strong", `${skill.name}　解禁済み　${skill.element ?? "属性未設定"}　${skill.category}　威力 ${skill.power}　消費EN ${skill.cost}`),
              makeNode("p", skill.text || "説明なし"));
          }
          const old = list.querySelector("[data-skill-descriptions]");
          if (old) old.replaceWith(description); else { description.dataset.skillDescriptions = ""; list.append(description); }
          description.dataset.skillDescriptions = "";
        }
        for (let i = 0; i < 4; i++) {
          const row = makeNode("label", `技 ${i + 1}`), select = document.createElement("select");
          select.setAttribute("aria-label", `技 ${i + 1}`);
          const blankOption = new Option("未設定", ""); select.add(blankOption);
          for (const id of options) { const skill = skillMap.get(id); select.add(new Option(`${skill.name}　解禁済み　${skill.element ?? ""}　${skill.category}　EN ${skill.cost}`, id)); }
          select.value = draft[i] ?? ""; select.addEventListener("change", updateDescription);
          selects.push(select); row.append(select); list.append(row);
        }
        updateDescription();
        commit = () => {
          const selected = selects.map(select => select.value).filter(Boolean);
          if (!selected.length) throw new Error("少なくとも1つの使用技を選んでください。");
          return applyTrainingChange(individualId, () => training.setSkills(individualId, selected, current.facilities));
        };
      } else if (kind === "geneAssist") {
        const select = document.createElement("select"); select.setAttribute("aria-label", "ジーンアシスト");
        select.add(new Option("補助なし", ""));
        for (const [id, assist] of training.assists) {
          const pair = geneOrderTraining.assistPair(assist);
          const upKey = pair.up;
          const downKey = pair.down;
          const label = pair.up ? `${assist.name}　${geneOrderStoryTraining.statLabels[upKey]}↑ ${geneOrderStoryTraining.statLabels[downKey]}↓` : `${assist.name}　全能力×1`;
          select.add(new Option(label, id));
        }
        select.value = info.owner.assistId ?? "";
        const preview = makeNode("div", "", "go-story-training-preview");
          const pairText = makeNode("p"), stats = makeNode("div", "", "go-story-stat-graphs");
        function updateAssistPreview() {
          const id = select.value || null;
          const assist = id === null ? null : training.assists.get(id);
          const pair = assist ? geneOrderTraining.assistPair(assist) : { up: "", down: "" };
          pairText.textContent = assist ? assistIdLabel(assist, pair) : "補助なし。元の能力値を使用します。";
          const neutral = assist ?? { pa: "1", pd: "1", sa: "1", sd: "1", sp: "1" };
          const calculated = geneOrderTraining.calculateStats(info.character, { ...info.owner.geneOrder }, neutral);
          stats.replaceChildren();
          appendStats(stats, info.baseStats, calculated);
        }
        select.addEventListener("change", updateAssistPreview); panel.append(makeNode("p", "変更費用はかかりません。"), select, pairText, makeNode("h4", "能力値プレビュー"), preview);
        preview.append(stats); updateAssistPreview();
        commit = () => applyTrainingChange(individualId, () => training.setAssist(individualId, select.value || null, current.facilities));
      } else {
        const info = equipment.getInfo(individualId);
        const select = document.createElement("select"); select.setAttribute("aria-label", "装備品");
        select.add(new Option("装備なし", ""));
        for (const row of info.items) {
          const reason = !row.compatible ? "種族条件に不適合" : !row.selectable ? "未装備品なし" : "装備可能";
          const option = new Option(`${row.item.name}　所有 ${row.owned}／装備中 ${row.equipped}／未装備 ${row.available}　${reason}`, row.item.equipment_id);
          option.disabled = !row.selectable;
          select.add(option);
        }
        select.value = info.owner.equipmentId ?? "";
        const details = makeNode("div", "", "go-story-training-preview");
        function updateEquipmentPreview() {
          const row = info.items.find(item => item.item.equipment_id === select.value);
          details.replaceChildren(equipmentDetailsNode(row?.item ?? null, row ?? { owned: 0, equipped: 0, available: 0 }, row?.compatible ?? true,
            row ? !row.compatible ? "この個体の種族は装備条件を満たしていません。" : !row.selectable ? "未装備品がありません。" : "装備できます。" : ""));
        }
        select.addEventListener("change", updateEquipmentPreview);
        panel.append(makeNode("p", "装備変更に費用はかかりません。"), select, makeNode("h4", "装備品情報"), details);
        updateEquipmentPreview();
        commit = () => applyTrainingChange(individualId,
          () => equipment.setEquipment(individualId, select.value || null, current.facilities));
      }
      const actions = makeNode("div", "", "go-story-training-actions");
      const cancel = makeNode("button", "キャンセル", "go-theme-button"); cancel.type = "button"; cancel.dataset.ownerCancel = "";
      const confirm = makeNode("button", "変更を確定", "go-theme-button"); confirm.type = "button";
      confirm.addEventListener("click", () => {
        try { commit(); }
        catch (error) { const message = makeNode("p", error.message, "go-story-training-error"); panel.append(message); }
      });
      actions.append(cancel, confirm); detail.append(actions);
    }

    ownedDialog.addEventListener("click", event => {
      const ownerButton = event.target.closest("[data-owner-id]");
      if (ownerButton) { renderIndividual(ownerButton.dataset.ownerId); return; }
      if (event.target.closest("[data-owner-list]")) { renderOwned(); return; }
      if (event.target.closest("[data-owner-cancel]")) { renderIndividual(selectedIndividualId); return; }
      const edit = event.target.closest("[data-training-edit]");
      if (edit && !edit.disabled) {
        try { renderTrainingEditor(selectedIndividualId, edit.dataset.trainingEdit); }
        catch (error) { notice = error.message; renderIndividual(selectedIndividualId); }
      }
    });

    function chooseLicense({ battleId, candidates, reward, confirm }) {
      return new Promise((resolve, reject) => {
        licenseChoice = { battleId, candidates, reward, confirm, resolve, reject, selected: null };
        const list = view.querySelector("[data-license-list]"); list.replaceChildren();
        for (const id of candidates) {
          const character = characterMap.get(id), label = document.createElement("label"), radio = document.createElement("input"), image = new Image(), text = document.createElement("span");
          radio.type = "radio"; radio.name = "story-license-choice"; radio.value = id;
          image.alt = ""; image.src = character.imageSrc ?? "";
          appendCharacterDescriptor(text, character, `　同種所有 ${ownership.count(id)}体`);
          label.append(radio, image, text); list.append(label);
          radio.addEventListener("change", () => {
            licenseChoice.selected = id;
            view.querySelector("[data-license-confirm]").disabled = false;
            view.querySelector("[data-license-status]").textContent = `選択中　${character.name}`;
          });
        }
        const button = view.querySelector("[data-license-confirm]");
        button.disabled = candidates.length > 0;
        button.textContent = candidates.length ? "選択を確定" : "報酬を確定";
        view.querySelector("[data-license-title]").textContent = candidates.length ? "戦闘報酬の確定" : "戦闘報酬";
        view.querySelector("[data-license-prompt]").textContent = candidates.length
          ? "取得するGENEの使用ライセンスを選んでください。" : "勝利報酬を確認してください。";
        const growthPreview = growth.previewBattle({ research: reward.research, individualOrder: reward.individualOrder, individualIds: reward.individualIds });
        const parts = [];
        if (reward.research) parts.push(`研究実績 +${reward.research}（${growthPreview.rankAfter.label ?? growthPreview.rankAfter.id}）`);
        for (const individual of growthPreview.individuals) {
          if (individual.gained) parts.push(`${individual.characterName} 個体 ${individual.individualId} ジーンオーダーポイント +${individual.gained}`);
        }
        view.querySelector("[data-license-reward]").textContent = parts.join("\n") || "この戦闘の成長報酬はありません。";
        view.querySelector("[data-license-status]").textContent = candidates.length ? "" : "確認してストーリーへ戻ってください。";
        licenseDialog.showModal();
      });
    }

    view.querySelector("[data-owned]").addEventListener("click", () => { renderOwned(); ownedDialog.showModal(); });
    view.querySelector("[data-owned-close]").addEventListener("click", () => ownedDialog.close());
    licenseDialog.addEventListener("cancel", event => event.preventDefault());
    view.querySelector("[data-license-confirm]").addEventListener("click", async () => {
      const choice = licenseChoice;
      if (!choice || choice.candidates.length && !choice.selected) return;
      const button = view.querySelector("[data-license-confirm]"); button.disabled = true;
      try {
        if (!await choice.confirm(choice.selected)) {
          button.disabled = choice.candidates.length > 0;
          view.querySelector("[data-license-status]").textContent = notice || "保存できません。もう一度お試しください。";
          return;
        }
        licenseChoice = null; licenseDialog.close(); renderOwned(); choice.resolve();
      } catch (error) {
        button.disabled = false; view.querySelector("[data-license-status]").textContent = error.message;
      }
    });

    function mapPolygon(points) {
      return points.map(([x, y]) => (x * 1000) + "," + (y * 1000)).join(" ");
    }
    function renderMapCampus() {
      if (!instituteMap || !current || engine?.busy) return;
      mapMode = "campus";
      title.textContent = "研究所全体マップ";
      const image = new Image(); image.alt = "研究所全体マップ"; image.draggable = false;
      image.src = instituteMap.campus.images?.[instituteMap.campus.timeOfDay] ?? instituteMap.campus.image;
      const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      overlay.setAttribute("viewBox", "0 0 1000 1000"); overlay.setAttribute("preserveAspectRatio", "none");
      overlay.classList.add("go-story-map-overlay"); overlay.setAttribute("aria-label", "棟を選択");
      for (const building of instituteMap.campus.buildings) {
        const polygon = document.createElementNS(overlay.namespaceURI, "polygon");
        polygon.setAttribute("points", mapPolygon(building.points)); polygon.setAttribute("tabindex", "0");
        polygon.setAttribute("role", "button"); polygon.setAttribute("aria-label", building.id + "棟 " + building.name);
        polygon.classList.add("go-story-map-target");
        const floor = instituteMap.buildings[building.id];
        const allowed = floor?.visitable !== false && building.visitable !== false && engine.matches(floor?.enabledIf) && engine.matches(building.enabledIf);
        polygon.classList.add(allowed ? "is-available" : "is-locked");
        polygon.setAttribute("aria-disabled", String(!allowed)); polygon.setAttribute("tabindex", allowed ? "0" : "-1");
        if (engine.mapTarget?.buildingId === building.id) polygon.classList.add("is-goal");
        if (currentBuildingId() === building.id) polygon.classList.add("is-current");
        polygon.addEventListener("click", () => { if (allowed && !engine.busy) renderMapBuilding(building.id); });
        polygon.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); polygon.click(); } });
        overlay.append(polygon);
      }
      const marker = Object.values(instituteMap.buildings).flatMap(building => building.rooms)
        .find(room => room.sceneId === current.id && room.marker);
      if (marker) {
        const building = Object.entries(instituteMap.buildings).find(([, value]) => value.rooms.includes(marker))?.[0];
        const location = instituteMap.campus.buildings.find(item => item.id === building);
        if (location) addMapMarker(overlay, polygonCenter(location.points), "current");
      }
      const targetBuilding = instituteMap.buildings[engine.mapTarget?.buildingId];
      const targetOutline = instituteMap.campus.buildings.find(item => item.id === engine.mapTarget?.buildingId);
      const targetRoom = targetBuilding?.rooms.find(room => room.id === engine.mapTarget?.roomId);
      if (targetOutline) addMapMarker(overlay, distinctGoalPoint(targetRoom?.marker ?? polygonCenter(targetOutline.points), currentBuildingId() === targetOutline.id), "goal");
      stage.replaceChildren(image, overlay);
      stage.classList.add("is-map-view");
      status.textContent = "研究所全体マップ：棟を選択してください。";
    }
    function polygonCenter(points) { return points.reduce((sum, [x,y]) => [sum[0] + x / points.length, sum[1] + y / points.length], [0,0]); }
    function distinctGoalPoint(point, overlapsCurrent) { return overlapsCurrent ? [Math.min(.97, point[0] + .035), Math.max(.03, point[1] - .035)] : point; }
    function currentBuildingId() { return Object.entries(instituteMap?.buildings ?? {}).find(([, building]) => building.rooms.some(room => room.sceneId === current?.id))?.[0] ?? null; }
    function addMapMarker(overlay, point, kind) {
      const marker = document.createElementNS(overlay.namespaceURI, "g"); marker.classList.add("go-story-map-marker", "is-" + kind);
      const circle = document.createElementNS(overlay.namespaceURI, "circle");
      circle.setAttribute("cx", String(point[0] * 1000)); circle.setAttribute("cy", String(point[1] * 1000));
      circle.setAttribute("r", kind === "goal" ? "18" : "15"); marker.append(circle);
      if (kind === "goal") { const icon = document.createElementNS(overlay.namespaceURI, "text"); icon.setAttribute("x", String(point[0] * 1000)); icon.setAttribute("y", String(point[1] * 1000 + 9)); icon.textContent = "！"; marker.append(icon); }
      marker.setAttribute("aria-label", kind === "goal" ? "目標地点" : "現在地"); overlay.append(marker);
    }
    function renderMapBuilding(buildingId) {
      const building = instituteMap?.buildings[buildingId];
      if (!building || engine?.busy) return;
      mapMode = "building";
      title.textContent = building.name + "フロアマップ";
      const image = new Image(); image.alt = building.name + "フロアマップ"; image.draggable = false; image.src = building.image;
      const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      overlay.setAttribute("viewBox", "0 0 1000 1000"); overlay.setAttribute("preserveAspectRatio", "none");
      overlay.classList.add("go-story-map-overlay"); overlay.setAttribute("aria-label", building.name + "の訪問可能な部屋");
      const target = engine.mapTarget;
      for (const room of building.rooms) {
        const polygon = document.createElementNS(overlay.namespaceURI, "polygon");
        polygon.setAttribute("points", mapPolygon(room.points)); polygon.setAttribute("tabindex", "0");
        polygon.setAttribute("role", "button"); polygon.setAttribute("aria-label", room.floor + " " + room.name);
        polygon.classList.add("go-story-map-target");
        const allowed = room.visitable === true && building.visitable !== false && engine.matches(building.enabledIf) && engine.matches(room.enabledIf) && !!room.sceneId && sceneMap?.has(room.sceneId);
        polygon.classList.add(allowed ? "is-available" : "is-locked");
        polygon.setAttribute("aria-disabled", String(!allowed)); polygon.setAttribute("tabindex", allowed ? "0" : "-1");
        if (room.sceneId === current?.id) polygon.classList.add("is-current");
        if (target?.buildingId === buildingId && target.roomId === room.id) polygon.classList.add("is-goal");
        polygon.addEventListener("click", () => {
          if (!allowed || engine?.busy) return;
          if (room.sceneId && sceneMap?.has(room.sceneId)) {
            mapMode = null; stage.classList.remove("is-map-view");
            const route = (instituteMap.routes ?? []).find(item => item.from === current?.id && item.to === room.sceneId && engine.matches(item.when));
            if (route) void engine.travelViaEvent(room.sceneId, route.eventId);
            else void engine.travel(room.sceneId);
          } else status.textContent = room.name + "：ストーリーシーン未実装です。";
        });
        polygon.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); polygon.click(); } });
        overlay.append(polygon);
        if (room.sceneId === current?.id) addMapMarker(overlay, room.marker ?? polygonCenter(room.points), "current");
        if (target?.buildingId === buildingId && target.roomId === room.id) addMapMarker(overlay, distinctGoalPoint(room.marker ?? polygonCenter(room.points), room.sceneId === current?.id), "goal");
      }
      const returnArea = document.createElementNS(overlay.namespaceURI, "polygon");
      returnArea.setAttribute("points", "775,8 989,8 989,91 775,91"); returnArea.setAttribute("tabindex", "0");
      returnArea.setAttribute("role", "button"); returnArea.setAttribute("aria-label", "研究所全体マップへ戻る");
      returnArea.classList.add("go-story-map-return");
      returnArea.addEventListener("click", renderMapCampus);
      returnArea.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); returnArea.click(); } });
      overlay.append(returnArea); stage.replaceChildren(image, overlay); stage.classList.add("is-map-view");
      status.textContent = building.name + "：訪問可能な部屋を選択してください。";
    }
    function openInstituteMap() { if (engine && !engine.busy) renderMapCampus(); }
    instituteMapButton.addEventListener("click", openInstituteMap);
    function openRoomMap() {
      if (engine?.busy) return;
      const entry = Object.entries(instituteMap?.buildings ?? {}).flatMap(([buildingId, building]) =>
        building.rooms.filter(room => room.sceneId === current?.id).map(room => ({ buildingId, room }))).at(0);
      if (entry) renderMapBuilding(entry.buildingId);
    }
    roomMapButton.addEventListener("click", openRoomMap);
    const mapDataUrl = "./data/story/institute-map.json";

    function refresh(busy, count, total) {
      stage.inert = busy;
      instituteMapButton.disabled = busy;
      roomMapButton.disabled = busy;
      const currentRoom = Object.values(instituteMap?.buildings ?? {}).flatMap(building => building.rooms).find(room => room.sceneId === current?.id);
      roomMapButton.hidden = !currentRoom;
      instituteMapButton.hidden = !!currentRoom;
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
      if (action?.map === "floor") { openRoomMap(); return; }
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
      if (current && environment) environments.set(current.id, environment.snapshot());
      environment?.dispose();
      objects.clear();
      spots.clear();
      current = scene;
      mapMode = null; stage.classList.remove("is-map-view");
      if (!saved.has(scene.id)) saved.set(scene.id, new Map());
      title.textContent = current.name;
      title.focus({ preventScroll: true });
      stage.replaceChildren(image);
      environment = geneOrderStoryEnvironment.create(stage);
      environment.restore(environments.get(scene.id) ?? {});
      stage.style.setProperty("--scene-ratio", image.naturalWidth / image.naturalHeight);
      for (const spot of current.hotspots) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "go-story-hotspot" + (spot.display === "button" ? " is-button" : "");
        button.setAttribute("aria-label", spot.display === "button" ? spot.text : spot.label);
        if (spot.display === "button") button.textContent = spot.text;
        else if (spot.marker) button.textContent = spot.marker;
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
        let typingTimer = null;
        let currentCharacters = [];
        let currentCharacterIndex = 0;
        let typing = false;
        const textInterval = () => globalThis.geneOrderBattleTextTiming?.characterIntervalMs ?? 40;
        const finishTyping = () => {
          if (!typing) return;
          typing = false;
          if (typingTimer !== null) window.clearTimeout(typingTimer);
          typingTimer = null;
          talk.querySelector("span").textContent = currentCharacters.join("");
          currentCharacterIndex = currentCharacters.length;
        };
        const background = stage.querySelector(":scope > img");
        const previousBackground = background?.getAttribute("src") ?? "";
        const previousBackgroundStyle = background ? { width: background.style.width, height: background.style.height, objectFit: background.style.objectFit } : null;
        const overlayNodes = [];
        const talkParent = talk.parentNode;
        const talkNextSibling = talk.nextSibling;
        const portraitParent = portrait.parentNode;
        const portraitNextSibling = portrait.nextSibling;
        stage.append(portrait);
        stage.append(talk);
        talk.classList.add("is-dialogue-overlay");
        const clearPage = () => { for (const node of overlayNodes.splice(0)) node.remove(); };
        function close() {
          if (typingTimer !== null) window.clearTimeout(typingTimer);
          typingTimer = null;
          typing = false;
          clearPage();
          stage.onclick = null;
          dialogueAdvanceKey = null;
          if (background) background.src = previousBackground;
          if (background && previousBackgroundStyle) Object.assign(background.style, previousBackgroundStyle);
          talk.hidden = true;
          portrait.hidden = true;
          portrait.removeAttribute("src");
          talk.classList.remove("is-dialogue-overlay");
          talk.removeAttribute("style");
          if (talkParent?.isConnected) talkParent.insertBefore(talk, talkNextSibling?.parentNode === talkParent ? talkNextSibling : null);
          if (portraitParent?.isConnected) portraitParent.insertBefore(portrait, portraitNextSibling?.parentNode === portraitParent ? portraitNextSibling : null);
          talk.onclick = null;
          signal.removeEventListener("abort", cancel);
          title.focus({ preventScroll: true });
        }
        function cancel() {
          close();
          reject(signal.reason);
        }
        function advance() {
          if (typing) {
            finishTyping();
            return;
          }
          if (index === lines.length) {
            close();
            resolve();
            return;
          }
          clearPage();
          const line = lines[index++];
          if (background && typeof line.background === "string" && line.background.startsWith("./asset/") && !line.background.includes("..")) {
            background.src = line.background; background.style.width = "100%"; background.style.height = "100%"; background.style.objectFit = "cover";
          } else if (background) { background.src = previousBackground; if (previousBackgroundStyle) Object.assign(background.style, previousBackgroundStyle); }
          const speaker = talk.querySelector("strong");
          speaker.textContent = line.speakerVisible === false ? "" : line.speaker;
          speaker.hidden = line.speakerVisible === false || !line.speaker;
          const dialogueText = talk.querySelector("span");
          currentCharacters = Array.from(String(line.text ?? ""));
          currentCharacterIndex = 0;
          dialogueText.textContent = "";
          typing = currentCharacters.length > 0;
          talk.querySelector("small").textContent = "▷";
          talk.hidden = line.textbox?.visible === false;
          talk.onclick = line.textbox?.visible === false ? null : advance;
          stage.onclick = line.textbox?.visible === false ? advance : null;
          dialogueAdvanceKey = advance;
          const revealNext = () => {
            if (!typing || signal.aborted) return;
            currentCharacterIndex += 1;
            dialogueText.textContent = currentCharacters.slice(0, currentCharacterIndex).join("");
            if (currentCharacterIndex < currentCharacters.length) {
              typingTimer = window.setTimeout(revealNext, textInterval());
            } else {
              typing = false;
              typingTimer = null;
            }
          };
          if (typing) revealNext();
          const box = line.textbox && typeof line.textbox === "object" ? line.textbox : {};
          talk.style.left = `${Math.max(0, Math.min(1, Number.isFinite(box.x) ? box.x : 0.03)) * 100}%`;
          talk.style.top = `${Math.max(0, Math.min(1, Number.isFinite(box.y) ? box.y : 0.72)) * 100}%`;
          talk.style.width = `${Math.max(0.1, Math.min(1, Number.isFinite(box.width) ? box.width : 0.94)) * 100}%`;
          if (Number.isFinite(box.height)) talk.style.height = `${Math.max(0.08, Math.min(1, box.height)) * 100}%`;
          else talk.style.removeProperty("height");
          if (typeof line.portrait === "string" && line.portrait.startsWith("./asset/") && !line.portrait.includes("..")) {
            portrait.src = line.portrait;
            portrait.alt = line.speaker ? `${line.speaker}の立ち絵` : "立ち絵";
            portrait.hidden = false;
            portrait.onerror = () => { portrait.hidden = true; };
          } else { portrait.hidden = true; portrait.removeAttribute("src"); }
          const pageObjects = [...(Array.isArray(line.objects) ? line.objects : [])];
          pageObjects.filter(item => item?.visible !== false && typeof item.image === "string" && item.image.startsWith("./asset/") && !item.image.includes("..")).forEach((item, order) => {
            const node = document.createElement("img");
            node.className = "go-story-dialogue-object";
            node.src = item.image; node.alt = item.label || "";
            node.style.left = `${Math.max(0, Math.min(1, Number(item.x ?? 0.5))) * 100}%`;
            node.style.top = `${Math.max(0, Math.min(1, Number(item.y ?? 1))) * 100}%`;
            node.style.width = `${Math.max(0.01, Math.min(1, Number(item.width ?? 0.25))) * 100}%`;
            node.style.zIndex = String(Math.max(1, Math.min(999, Number(item.layer ?? order + 1))));
            node.style.opacity = String(Math.max(0, Math.min(1, Number(item.opacity ?? 1))));
            if (item.anchor === "bottom-center") node.style.transform = "translate(-50%, -100%)";
            else if (item.anchor === "center") node.style.transform = "translate(-50%, -50%)";
            if (item.flipX) node.style.scale = "-1 1";
            stage.append(node); overlayNodes.push(node);
          });
        }
        signal.addEventListener("abort", cancel, { once: true });
        talk.hidden = false;
        talk.onclick = advance;
        advance();
        talk.focus({ preventScroll: true });
      });
    }
    view.addEventListener("keydown", event => {
      if (!dialogueAdvanceKey || event.key !== "Enter" || event.target.closest("[data-go-page]")) return;
      event.preventDefault();
      if (!event.repeat) dialogueAdvanceKey();
    });
    back.addEventListener("click", () => {
      if (!back.disabled) trigger({ to: current.back });
    });
    debug.addEventListener("change", () => stage.classList.toggle("show-areas", debug.checked));

    function stop() {
      session?.abort();
      if (current && environment) environments.set(current.id, environment.snapshot());
      environment?.dispose();
      environment = null;
      session = engine = current = null;
      objects.clear();
      spots.clear();
      saved.clear();
      environments.clear();
      ownership = geneOrderStoryOwnership.create(characterMap);
      growth = undefined;
      training = undefined;
      equipment = undefined;
      equipmentMap = new Map();
      if (licenseChoice) {
        const choice = licenseChoice; licenseChoice = null;
        if (licenseDialog.open) licenseDialog.close();
        choice.reject(new DOMException("探索を終了しました。", "AbortError"));
      }
      stage.replaceChildren();
      stage.classList.remove("is-map-view"); mapMode = null; instituteMap = null;
      suspended = false;
      notice = "";
    }

    function suspend() {
      if (!current || suspended) return;
      environment?.pause();
      suspended = true;
    }

    function resume() {
      if (!suspended || !environment) return;
      environment.resume();
      suspended = false;
      refresh(engine?.busy ?? false, 0, 0);
    }

    async function start(savedState = null) {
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
        const response = await fetch(dataUrl, { signal });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        const mapResponse = await fetch(mapDataUrl, { signal });
        if (!mapResponse.ok) throw new Error("研究所マップを読み込めません：" + mapResponse.status);
        instituteMap = await mapResponse.json();
        signal.throwIfAborted();
        trainingTables = await getTrainingTables();
        signal.throwIfAborted();
        equipmentMap = await geneOrderStoryEquipment.load();
        signal.throwIfAborted();
        const story = validate(data, characterMap, skillMap, trainingTables.learnsetRows, equipmentMap, instituteMap);
        sceneMap = story.scenes;
        if (savedState) savedState = prepareSavedState(savedState, story);
        const canLearnSkill = (characterId, skillId) => characterMap.get(characterId)?.skillIds?.includes(skillId) === true ||
          geneOrderTraining.learnedSkills(trainingTables.learnsetRows, characterId).some(row => row.skill_id === skillId && skillMap.has(skillId));
        ownership = geneOrderStoryOwnership.create(characterMap, savedState?.ownership ?? geneOrderStoryOwnership.blank(), { canLearnSkill });
        growth = geneOrderStoryGrowth.create(story.growth, ownership, savedState?.growth ?? null);
        training = geneOrderStoryTraining.create({ characterMap, skillMap, learnsetRows: trainingTables.learnsetRows,
          assists: trainingTables.assists, ownership, growth, initial: savedState?.training ?? null });
        equipment = geneOrderStoryEquipment.create(equipmentMap, ownership, savedState?.equipment ?? geneOrderStoryEquipment.blank());
        if (savedState) {
          validateSaveState(savedState, story);
          for (const [sceneId, objectStates] of Object.entries(savedState.objects)) {
            saved.set(sceneId, new Map(Object.entries(objectStates)));
          }
          for (const [sceneId, values] of Object.entries(savedState.environments)) environments.set(sceneId, values);
        }
        engine = geneOrderStoryEvents.create(story, {
          refresh, error,
          enter: scene => enter(scene, signal),
          dialogue: lines => dialogue(lines, signal),
          object: (...args) => applyObject(...args, signal),
          environment: (action, abortSignal) => environment.set(action.effect, action, abortSignal),
          rewardTargets: async (battle, roster) => {
            const ids = roster.map(member => typeof member === "string" ? null : member?.individualId).filter(Boolean);
            if (new Set(ids).size !== ids.length || ids.some(id => !ownership.getIndividual(id))) {
              throw new Error("戦闘報酬対象に未所有の個体が指定されています。");
            }
            return ids;
          },
          selectPlayerTeam: (battle, previousIds) => selectOwnedTeam(battle, previousIds, signal),
          battle: spec => {
            if (typeof startBattle !== "function") throw new Error("NPC戦闘を開始できません。");
            return startBattle(spec, signal);
          },
          chooseLicense,
          confirmBattleReward: (battleId, characterId, engineState) => {
            const previousOwnership = ownership.snapshot(), previousGrowth = growth.snapshot();
            try {
              if (characterId !== null) {
                const issued = ownership.claimBattle(battleId, characterId);
                if (!issued.ok) return false;
              }
              const reward = engineState.battle?.reward;
              if (!reward || reward.status !== "claimed") throw new Error("戦闘報酬の状態が不正です。");
              const applied = growth.applyBattleReward(battleId, reward);
              if (!applied.ok) return false;
              if (!saveState(engineState)) {
                ownership.restore(previousOwnership); growth.restore(previousGrowth); return false;
              }
              notice = ""; return true;
            } catch (error) {
              ownership.restore(previousOwnership); growth.restore(previousGrowth); notice = error.message; return false;
            }
          },
          grantGrowth: (action, engineState) => {
            const previousOwnership = ownership.snapshot(), previousGrowth = growth.snapshot();
            try {
              const issued = action.type === "grantResearch"
                ? growth.applyResearch(action.amount, action.grantId)
                : growth.applyIndividualOrder(action.individualIds, action.amount, action.grantId);
              if (!issued.ok && !issued.duplicate) return false;
              if (issued.duplicate) return true;
              if (!saveState(engineState)) {
                ownership.restore(previousOwnership); growth.restore(previousGrowth); return false;
              }
              notice = ""; return true;
            } catch (error) {
              ownership.restore(previousOwnership); growth.restore(previousGrowth); notice = error.message; return false;
            }
          },
          unlockTraining: (action, engineState) => {
            const previous = training.snapshot();
            try {
              if (action.type === "unlockSkill") training.unlockSkill(action.characterId, action.skillId);
              else training.unlockGeneAssist();
              if (!saveState(engineState)) { training.restore(previous); return false; }
              notice = ""; return true;
            } catch (error) { training.restore(previous); notice = error.message; return false; }
          },
          unlockEquipmentChange: engineState => {
            const previous = equipment.snapshot();
            try {
              equipment.unlockChange();
              if (!saveState(engineState)) { equipment.restore(previous); return false; }
              notice = ""; return true;
            } catch (error) { equipment.restore(previous); notice = error.message; return false; }
          },
          claimLicense: (battleId, characterId, engineState) => {
            const previous = ownership.snapshot();
            try {
              const issued = ownership.claimBattle(battleId, characterId);
              if (!issued.ok) return false;
              if (!saveState(engineState)) { ownership.restore(previous); return false; }
              notice = "";
              return true;
            } catch (error) {
              ownership.restore(previous); notice = error.message; return false;
            }
          },
          grantGene: (characterId, grantId, engineState) => {
            const previous = ownership.snapshot();
            try {
              const issued = ownership.grantDirect(grantId, characterId);
              if (!issued.ok && !issued.duplicate) return false;
              if (issued.duplicate) return true;
              if (!saveState(engineState)) { ownership.restore(previous); return false; }
              notice = ""; return true;
            } catch (error) { ownership.restore(previous); notice = error.message; return false; }
          },
          grantEquipment: (action, engineState) => {
            const previous = equipment.snapshot();
            try {
              const result = equipment.grant(action.grantId, action.equipmentId, action.quantity);
              if (!result.ok && !result.duplicate) return false;
              if (result.duplicate) return true;
              if (!saveState(engineState)) { equipment.restore(previous); return false; }
              notice = ""; return true;
            } catch (error) { equipment.restore(previous); notice = error.message; return false; }
          },
          checkpoint: state => saveState(state),
          wait: ms => new Promise((resolve, reject) => {
            const cancel = () => { clearTimeout(timer); reject(signal.reason); };
            const timer = setTimeout(() => {
              signal.removeEventListener("abort", cancel);
              resolve();
            }, ms);
            signal.addEventListener("abort", cancel, { once: true });
          })
        }, signal);
        if (savedState) {
          engine.restore(savedState.engine);
          await engine.run({ resume: true });
        } else await trigger({ to: data.start });
      } catch (err) {
        if (!signal.aborted) error(err);
      }
    }
    async function reselectBattleTeam(battle, previousIds) {
      const selected = await selectOwnedTeam(battle, previousIds, session?.signal);
      if (!selected) return null;
      if (!await engine?.updateBattleSelection(selected.individualIds)) throw new Error("戦闘編成を保存できませんでした。");
      return selected;
    }
    return { view, start, stop, suspend, resume, updateObject, inspectSave, reselectBattleTeam };
  }

  return { create, validate };
})();

