// Scene content is declarative. No expressions or script strings are evaluated.
const geneOrderStoryEvents = (() => {
  const text = value => typeof value === "string" && value.trim().length > 0;
  const record = value => !!value && typeof value === "object" && !Array.isArray(value);
  function check(ok, where) {
    if (!ok) throw new Error("定義が不正です：" + where);
  }
  function index(rows, kind) {
    check(Array.isArray(rows), kind);
    const map = new Map();
    for (const row of rows) {
      check(text(row?.id) && !map.has(row.id), kind + " ID " + row?.id);
      map.set(row.id, row);
    }
    return map;
  }

  function compile(data, scenes, validatePatch, characterMap = null, skillMap = null, canLearnSkill = null, equipmentMap = null) {
    const events = index(data.events, "イベント");
    const dialogues = index(data.dialogues, "会話");
    const battles = index(data.battles ?? [], "戦闘");
    const flags = new Set();
    const grantIds = new Set();
    const growthGrantIds = new Set(), equipmentGrantIds = new Set();
    check(Array.isArray(data.flags), "flags");
    for (const name of data.flags) {
      check(text(name) && !flags.has(name), "フラグ " + name);
      flags.add(name);
    }
    const initialFlags = data.initialFlags ?? [];
    check(Array.isArray(initialFlags) && new Set(initialFlags).size === initialFlags.length && initialFlags.every(name => flags.has(name)), "initialFlags");
    function condition(expr, where, depth = 0) {
      if (expr === undefined && !depth) return;
      check(depth < 16 && record(expr) && Object.keys(expr).length === 1, where);
      const [[key, value]] = Object.entries(expr);
      if (key === "all" || key === "any") {
        check(Array.isArray(value) && value.length, where);
        for (const child of value) condition(child, where, depth + 1);
      } else if (key === "not") condition(value, where, depth + 1);
      else if (["day", "dayAtLeast", "dayAtMost"].includes(key)) check(Number.isSafeInteger(value) && value >= 1 && value <= 1000000, where + " 日数条件");
      else check((key === "flag" && flags.has(value)) || (key === "done" && events.has(value)) ||
        (key === "scene" && scenes.has(value)), where + " 条件 " + key + " " + value);
    }
    function link(id, scene) {
      if (id !== undefined) check(events.has(id) && (!scene || events.get(id).scene === scene), "イベント参照 " + id);
    }
    for (const d of dialogues.values()) {
      check(Array.isArray(d.lines) && d.lines.length && d.lines.every(l => typeof l?.speaker === "string" && typeof l.text === "string"), d.id);
      for (const line of d.lines) {
        if (line.background !== undefined) check(text(line.background) && line.background.startsWith("./asset/") && !line.background.includes(".."), d.id + " ページ背景");
        if (line.objects !== undefined) check(Array.isArray(line.objects) && line.objects.every(item => record(item) && text(item.image) && item.image.startsWith("./asset/") && !item.image.includes("..") && Number.isFinite(item.x) && item.x >= 0 && item.x <= 1 && Number.isFinite(item.y) && item.y >= 0 && item.y <= 1 && Number.isFinite(item.width) && item.width > 0 && item.width <= 1), d.id + " ページ画像");
        if (line.textbox !== undefined) check(record(line.textbox) && ["x", "y", "width", "height"].every(key => line.textbox[key] === undefined || Number.isFinite(line.textbox[key]) && line.textbox[key] >= 0 && line.textbox[key] <= 1) && (line.textbox.visible === undefined || typeof line.textbox.visible === "boolean"), d.id + " テキストボックス");
        if (line.speakerVisible !== undefined) check(typeof line.speakerVisible === "boolean", d.id + " 話者表示");
      }
      link(d.onEnd);
    }
    for (const battle of battles.values()) {
      check(scenes.has(battle.scene) && text(battle.npcName) && typeof battle.mustWin === "boolean" &&
        record(battle.resultEvents) && ["player", "enemy", "draw"].every(result => text(battle.resultEvents[result])), "戦闘 " + battle.id);
      if (battle.playerSelection !== undefined) check(record(battle.playerSelection) && battle.playerSelection.source === "owned" &&
        Number.isSafeInteger(battle.playerSelection.slotLimit) && battle.playerSelection.slotLimit > 0 &&
        typeof battle.playerSelection.revealEnemyRoster === "boolean" && typeof battle.playerSelection.allowCancel === "boolean" &&
        (!battle.teams || !battle.teams.player || Array.isArray(battle.teams.player) && battle.teams.player.length === 0), "戦闘編成 " + battle.id);
      for (const result of ["player", "enemy", "draw"]) link(battle.resultEvents[result], battle.scene);
    }
    for (const scene of scenes.values()) {
      link(scene.onEnter, scene.id);
      condition(scene.backIf, scene.id);
      condition(scene.completeIf, scene.id);
      for (const item of [...scene.hotspots, ...(scene.objects ?? [])]) {
        link(item.event, scene.id);
        condition(item.visibleIf, item.id);
        condition(item.enabledIf, item.id);
      }
    }

    const fields = {
      dialogue: ["id"], battle: ["id"], grantGene: ["characterId", "grantId"], grantResearch: ["amount", "grantId"],
      grantOrderPoints: ["individualIds", "amount", "grantId"], changeScene: ["to"], setFlag: ["flag", "value"], wait: ["ms"],
      unlockSkill: ["characterId", "skillId"], unlockGeneAssist: [], unlockEquipmentChange: [],
      grantEquipment: ["equipmentId", "quantity", "grantId"],
      environment: ["effect", "active", "intensity", "durationMs", "fadeMs", "wait"],
      setMapTarget: ["buildingId", "roomId"], clearMapTarget: [], setDay: ["day"], advanceDay: ["amount"],
      moveObject: ["target", "x", "y", "ms"], changeImage: ["target", "image", "imageMode"],
      updateObject: ["target", "changes"], showObject: ["target"], hideObject: ["target"], resetObject: ["target"]
    };
    const duration = ms => Number.isInteger(ms) && ms >= 0 && ms <= 2147483647;
    for (const e of events.values()) {
      check(scenes.has(e.scene) && Array.isArray(e.actions) && e.actions.length, e.id);
      for (const key of ["auto", "once", "required"]) check(e[key] === undefined || typeof e[key] === "boolean", e.id + " " + key);
      condition(e.when, e.id);
      link(e.onEnd);
      let scene = scenes.get(e.scene);
      for (const a of e.actions) {
        const where = e.id + " / " + a?.type;
        check(record(a) && text(a.type) && Object.hasOwn(fields, a.type) &&
          Object.keys(a).every(k => k === "type" || fields[a.type].includes(k)), where);
        switch (a.type) {
          case "dialogue": check(dialogues.has(a.id), where + " " + a.id); break;
          case "battle": check(battles.has(a.id) && battles.get(a.id).scene === e.scene, where + " " + a.id); break;
          case "grantGene":
            check(text(a.characterId) && text(a.grantId) && !grantIds.has(a.grantId) && (!characterMap || characterMap.has(a.characterId)), where);
            grantIds.add(a.grantId); break;
          case "grantEquipment":
            check(text(a.equipmentId) && equipmentMap?.has(a.equipmentId) && Number.isSafeInteger(a.quantity) && a.quantity > 0 &&
              a.quantity <= 9999 && text(a.grantId) && !grantIds.has(a.grantId), where);
            grantIds.add(a.grantId); equipmentGrantIds.add(a.grantId); break;
          case "grantResearch":
            check(Number.isSafeInteger(a.amount) && a.amount > 0 && text(a.grantId) && !grantIds.has(a.grantId), where);
            grantIds.add(a.grantId); growthGrantIds.add(a.grantId); break;
          case "grantOrderPoints":
            check(Array.isArray(a.individualIds) && a.individualIds.length > 0 && a.individualIds.length <= 6 &&
              new Set(a.individualIds).size === a.individualIds.length && a.individualIds.every(text) &&
              Number.isSafeInteger(a.amount) && a.amount > 0 && a.amount <= 5 && text(a.grantId) && !grantIds.has(a.grantId), where);
            grantIds.add(a.grantId); growthGrantIds.add(a.grantId); break;
          case "unlockSkill":
            check(text(a.characterId) && text(a.skillId) && characterMap?.has(a.characterId) && skillMap?.has(a.skillId) &&
              (!canLearnSkill || canLearnSkill(a.characterId, a.skillId)), where); break;
          case "unlockGeneAssist":
          case "unlockEquipmentChange": break;
          case "changeScene": scene = scenes.get(a.to); check(scene, where + " " + a.to); break;
          case "setFlag": check(flags.has(a.flag) && typeof a.value === "boolean", where); break;
          case "setMapTarget": check(text(a.buildingId) && (a.roomId === undefined || a.roomId === null || text(a.roomId)), where); break;
          case "clearMapTarget": break;
          case "setDay": check(Number.isSafeInteger(a.day) && a.day >= 1 && a.day <= 1000000, where); break;
          case "advanceDay": check(Number.isSafeInteger(a.amount) && a.amount > 0 && a.amount <= 1000000, where); break;
          case "wait": check(duration(a.ms), where); break;
          case "environment":
            check(geneOrderStoryEnvironment.names.has(a.effect) &&
              (a.active === undefined || typeof a.active === "boolean") &&
              (a.wait === undefined || typeof a.wait === "boolean") &&
              (a.intensity === undefined || Number.isFinite(a.intensity) && a.intensity >= 0 && a.intensity <= 1) &&
              (a.durationMs === undefined || duration(a.durationMs) && a.durationMs <= 10000) &&
              (a.fadeMs === undefined || duration(a.fadeMs) && a.fadeMs <= 5000), where); break;
          default: {
            const object = scene.objects?.find(o => o.id === a.target);
            check(object, where + " " + a.target);
            if (a.type === "moveObject") check(duration(a.ms) && Number.isFinite(a.x) && Number.isFinite(a.y), where);
            if (a.type === "changeImage") check(Object.hasOwn(a, "image") || a.imageMode !== undefined, where);
            if (a.type === "updateObject") check(record(a.changes) && Object.keys(a.changes).length &&
              Object.keys(a.changes).every(k => ["x","y","width","opacity","anchor","layer","flipX","visible","clickable","imageMode","image"].includes(k)), where);
            validatePatch(object, patch(a));
          }
        }
      }
    }
    return { scenes, events, dialogues, battles, flags, initialFlags: new Set(initialFlags), growthGrantIds, equipmentGrantIds, initialDay: data.initialDay ?? 1 };
  }

  function patch(a) {
    switch (a.type) {
      case "showObject": return { visible: true };
      case "hideObject": return { visible: false };
      case "moveObject": return { x: a.x, y: a.y };
      case "changeImage": return { image: a.image ?? null, ...(a.imageMode === undefined ? {} : { imageMode: a.imageMode }) };
      case "updateObject": return a.changes;
      default: return {};
    }
  }

  function create({ scenes, events, dialogues, battles, flags: knownFlags = new Set(), initialFlags = [], growthGrantIds = new Set(), equipmentGrantIds = new Set(), initialDay = 1 }, ui, signal) {
    const flags = new Set(initialFlags), completed = new Set(), active = new Set(), processedGrants = new Set();
    const processedGrowthGrants = new Set();
    const processedEquipmentGrants = new Set();
    const flagNames = new Set(knownFlags);
    const grantIds = new Set([...events.values()].flatMap(event => event.actions.filter(action => action.type === "grantGene").map(action => action.grantId)));
    let scene, busy = false, pendingQueue = [], execution = null, battleState = null, lastOwnedTeamIds = [];
    let day = initialDay, mapTarget = null, travelDestination = null;
    function matches(expr) {
      if (!expr) return true;
      if ("all" in expr) return expr.all.every(matches);
      if ("any" in expr) return expr.any.some(matches);
      if ("not" in expr) return !matches(expr.not);
      if ("flag" in expr) return flags.has(expr.flag);
      if ("day" in expr) return day === expr.day;
      if ("dayAtLeast" in expr) return day >= expr.dayAtLeast;
      if ("dayAtMost" in expr) return day <= expr.dayAtMost;
      if ("done" in expr) return completed.has(expr.done);
      return scene?.id === expr.scene;
    }
    function available(id) {
      const e = events.get(id);
      return e?.scene === scene?.id && !(e.once && completed.has(id)) && matches(e.when);
    }
    function refresh() {
      const goals = [...events.values()].filter(e => e.scene === scene?.id && e.required);
      ui.refresh(busy, goals.filter(e => completed.has(e.id)).length, goals.length);
    }

    function snapshot() {
      return {
        sceneId: scene?.id ?? null, day, mapTarget: mapTarget ? { ...mapTarget } : null, travelDestination,
        flags: [...flags],
        completedEvents: [...completed],
        activeAutoEvents: [...active],
        pendingEvents: [...pendingQueue],
        processedGrants: [...processedGrants],
        processedGrowthGrants: [...processedGrowthGrants],
        processedEquipmentGrants: [...processedEquipmentGrants],
        execution: execution ? { ...execution } : null,
        battle: battleState ? JSON.parse(JSON.stringify(battleState)) : null,
        lastOwnedTeamIds: [...lastOwnedTeamIds]
      };
    }

    function restore(state) {
      check(record(state) && scenes.has(state.sceneId), "保存場所");
      check(state.day === undefined || Number.isSafeInteger(state.day) && state.day >= 1 && state.day <= 1000000, "保存day");
      check(state.mapTarget === undefined || state.mapTarget === null || record(state.mapTarget) && text(state.mapTarget.buildingId) && (state.mapTarget.roomId === null || text(state.mapTarget.roomId)), "保存mapTarget");
      check(state.travelDestination === undefined || state.travelDestination === null || scenes.has(state.travelDestination), "保存travelDestination");
      for (const [name, values, known] of [
        ["flags", state.flags, flagNames],
        ["completedEvents", state.completedEvents, events],
        ["activeAutoEvents", state.activeAutoEvents, events],
        ["pendingEvents", state.pendingEvents, events]
      ]) {
        check(Array.isArray(values) && new Set(values).size === values.length && values.every(id => known.has(id)), "保存" + name);
      }
      check(state.processedGrants === undefined || Array.isArray(state.processedGrants) && new Set(state.processedGrants).size === state.processedGrants.length && state.processedGrants.every(id => grantIds.has(id)), "保存processedGrants");
      check(state.processedGrowthGrants === undefined || Array.isArray(state.processedGrowthGrants) &&
        new Set(state.processedGrowthGrants).size === state.processedGrowthGrants.length && state.processedGrowthGrants.every(id => growthGrantIds.has(id)), "保存processedGrowthGrants");
      check(state.processedEquipmentGrants === undefined || Array.isArray(state.processedEquipmentGrants) &&
        new Set(state.processedEquipmentGrants).size === state.processedEquipmentGrants.length && state.processedEquipmentGrants.every(id => equipmentGrantIds.has(id)), "保存processedEquipmentGrants");
      check(state.activeAutoEvents.every(id => events.get(id).auto), "保存activeAutoEvents");
      check(state.execution === null || record(state.execution) && events.has(state.execution.eventId) &&
        Number.isInteger(state.execution.nextAction) && state.execution.nextAction >= 0 &&
        state.execution.nextAction <= events.get(state.execution.eventId).actions.length, "保存execution");
      if (state.battle !== null) {
        check(record(state.battle) && battles.has(state.battle.battleId) &&
          ["awaiting-result", "result-pending", "complete"].includes(state.battle.status), "保存battle");
        const battle = battles.get(state.battle.battleId);
        if (state.battle.status === "awaiting-result") {
          const action = state.execution && events.get(state.execution.eventId).actions[state.execution.nextAction];
          check(action?.type === "battle" && action.id === battle.id &&
            state.battle.result === undefined && state.battle.resultEventId === undefined, "保存battle.awaiting-result");
          check(Array.isArray(state.battle.rewardTargets) && new Set(state.battle.rewardTargets).size === state.battle.rewardTargets.length &&
            state.battle.rewardTargets.every(id => typeof id === "string" && id), "保存battle.rewardTargets");
          if (battle.playerSelection?.source === "owned") {
            check(Array.isArray(state.battle.selectedIndividualIds) && state.battle.selectedIndividualIds.length > 0 &&
              new Set(state.battle.selectedIndividualIds).size === state.battle.selectedIndividualIds.length &&
              state.battle.selectedIndividualIds.every(id => typeof id === "string" && id) &&
              state.battle.rewardTargets.length === state.battle.selectedIndividualIds.length &&
              state.battle.rewardTargets.every((id, index) => id === state.battle.selectedIndividualIds[index]), "保存battle.ownedSelection");
          }
        } else {
          check(["player", "enemy", "draw"].includes(state.battle.result) &&
            state.battle.resultEventId === battle.resultEvents[state.battle.result] && events.has(state.battle.resultEventId), "保存battle.result");
          if (state.battle.reward !== undefined) {
            check(record(state.battle.reward) && ["none", "pending", "claimed"].includes(state.battle.reward.status) &&
              Array.isArray(state.battle.reward.candidates) && new Set(state.battle.reward.candidates).size === state.battle.reward.candidates.length &&
              state.battle.reward.candidates.every(id => typeof id === "string" && id) &&
              Array.isArray(state.battle.reward.individualIds) && new Set(state.battle.reward.individualIds).size === state.battle.reward.individualIds.length &&
              state.battle.reward.individualIds.every(id => state.battle.rewardTargets?.includes(id)) &&
              Number.isSafeInteger(state.battle.reward.research) && state.battle.reward.research >= 0 &&
              Number.isSafeInteger(state.battle.reward.individualOrder) && state.battle.reward.individualOrder >= 0 &&
              (state.battle.reward.status !== "none" || state.battle.reward.candidates.length === 0 && state.battle.reward.research === 0 && state.battle.reward.individualIds.length === 0), "保存battle.reward");
            const expected = rewardCandidates(battle);
            check(state.battle.reward.candidates.length === (state.battle.result === "player" ? expected.length : 0) &&
              state.battle.reward.candidates.every((id, index) => id === expected[index]), "保存battle.reward.candidates");
            check(!["pending", "claimed"].includes(state.battle.reward.status) || state.battle.result === "player" &&
              (state.battle.reward.candidates.length > 0 || state.battle.reward.research > 0 || state.battle.reward.individualIds.length > 0),
              "保存battle.reward.status");
            check(state.battle.reward.research === (state.battle.result === "player" ? battle.rewards?.research ?? 0 : 0) &&
              state.battle.reward.individualOrder === (state.battle.result === "player" ? battle.rewards?.individualOrder ?? 0 : 0) &&
              state.battle.reward.individualIds.length === (state.battle.result === "player" && state.battle.reward.individualOrder > 0 ? state.battle.rewardTargets.length : 0),
              "保存battle.growthReward");
            check(state.battle.reward.status !== "pending" || state.battle.reward.candidates.length > 0 || state.battle.reward.research > 0 ||
              state.battle.reward.individualIds.length > 0, "保存battle.pendingReward");
          }
          if (state.battle.status === "result-pending") {
            check(state.pendingEvents.includes(state.battle.resultEventId), "保存battle.result-pending");
          } else {
            check(state.completedEvents.includes(state.battle.resultEventId), "保存battle.complete");
          }
        }
      }
      scene = scenes.get(state.sceneId);
      flags.clear(); state.flags.forEach(value => flags.add(value));
      day = state.day ?? initialDay; mapTarget = state.mapTarget ? { ...state.mapTarget } : null; travelDestination = state.travelDestination ?? null;
      completed.clear(); state.completedEvents.forEach(value => completed.add(value));
      active.clear(); state.activeAutoEvents.forEach(value => active.add(value));
      processedGrants.clear(); (state.processedGrants ?? []).forEach(value => processedGrants.add(value));
      processedGrowthGrants.clear(); (state.processedGrowthGrants ?? []).forEach(value => processedGrowthGrants.add(value));
      processedEquipmentGrants.clear(); (state.processedEquipmentGrants ?? []).forEach(value => processedEquipmentGrants.add(value));
      pendingQueue = [...state.pendingEvents];
      execution = state.execution ? { ...state.execution } : null;
      battleState = state.battle ? { ...state.battle } : null;
      lastOwnedTeamIds = state.lastOwnedTeamIds === undefined ? [] : [...state.lastOwnedTeamIds];
      check(Array.isArray(lastOwnedTeamIds) && new Set(lastOwnedTeamIds).size === lastOwnedTeamIds.length &&
        lastOwnedTeamIds.every(id => typeof id === "string" && id), "保存lastOwnedTeamIds");
    }

    function rewardCandidates(battle) {
      const reward = battle.licenseReward;
      if (!reward || reward.mode === "none") return [];
      const lineup = battle.teams.enemy.map(member => typeof member === "string" ? member : member.characterId);
      const source = reward.mode === "specific" ? reward.include : lineup;
      return [...new Set(source)].filter(id => !reward.exclude?.includes(id) && (reward.mode !== "opponent-lineup" || !reward.include || reward.include.includes(id)));
    }

    async function offerPendingReward() {
      const reward = battleState?.reward;
      if (reward?.status !== "pending") return;
      const confirmReward = ui.confirmBattleReward ?? ui.claimLicense;
      if (typeof ui.chooseLicense !== "function" || typeof confirmReward !== "function") throw new Error("戦闘報酬を開けません。");
      await ui.chooseLicense({ battleId: battleState.battleId, candidates: [...reward.candidates], reward: { ...reward },
        confirm: async characterId => {
        if ((reward.candidates.length ? !reward.candidates.includes(characterId) : characterId !== null) || reward.status !== "pending") return false;
        reward.status = "claimed";
        const ok = await confirmReward(battleState.battleId, characterId, snapshot());
        if (!ok) reward.status = "pending";
        return ok;
      } });
    }

    // Map travel changes the active scene without starting GOE events or actions.
    async function travel(sceneId) {
      if (busy || signal.aborted || !scenes.has(sceneId)) return false;
      const next = scenes.get(sceneId);
      busy = true;
      try {
        refresh();
        await ui.enter(next);
        signal.throwIfAborted();
        scene = next;
        await ui.checkpoint?.(snapshot());
        return true;
      } catch (error) {
        if (!signal.aborted) ui.error(error);
        return false;
      } finally {
        busy = false;
        if (!signal.aborted) refresh();
      }
    }

    async function travelViaEvent(sceneId, eventId) {
      const event = events.get(eventId), destination = scenes.get(sceneId);
      if (busy || signal.aborted || !event || !destination) return false;
      const interruption = scenes.get(event.scene);
      if (!interruption) return false;
      if (event.once && completed.has(eventId)) return travel(sceneId);
      busy = true;
      try {
        travelDestination = sceneId;
        pendingQueue = [eventId];
        refresh();
        await ui.enter(interruption);
        signal.throwIfAborted();
        scene = interruption;
        await ui.checkpoint?.(snapshot());
      } catch (error) {
        travelDestination = null;
        if (!signal.aborted) ui.error(error);
        return false;
      } finally {
        busy = false;
        if (!signal.aborted) refresh();
      }
      if (!available(eventId)) {
        pendingQueue = [];
        travelDestination = null;
        return travel(sceneId);
      }
      await run({ event: eventId, suppressAuto: true });
      return scene?.id === sceneId;
    }

    // One input owns the whole chain. Automatic events fire on a rising edge.
    async function run({ to, event, resume = false, suppressAuto = false } = {}) {
      if (busy || signal.aborted || (event && !available(event))) return;
      if (resume && travelDestination) suppressAuto = true;
      busy = true;
      const visited = new Set();
      if (!resume) { pendingQueue = []; execution = null; }
      function schedule(id) {
        if (id && !visited.has(id) && !pendingQueue.includes(id)) pendingQueue.push(id);
      }
      function scan() {
        if (suppressAuto) return;
        for (const e of events.values()) {
          if (!e.auto) continue;
          if (!available(e.id)) active.delete(e.id);
          else if (!active.has(e.id)) {
            active.add(e.id);
            schedule(e.id);
          }
        }
      }
      async function enter(id) {
        const next = scenes.get(id);
        await ui.enter(next);
        signal.throwIfAborted();
        scene = next;
        schedule(scene.onEnter);
        scan();
      }
      try {
        refresh();
        if (resume) {
          if (!scene) throw new Error("再開地点がありません。");
          await ui.enter(scene);
          // Newly added automatic events can become eligible while loading a prior save.
          // Existing active events are already recorded and therefore do not rise twice.
          scan();
        } else if (to) await enter(to);
        schedule(event);
        if (to || resume) await ui.checkpoint?.(snapshot());
        if (resume) await offerPendingReward();
        while (execution || pendingQueue.length) {
          signal.throwIfAborted();
          if (!execution) {
            const id = pendingQueue.shift();
            if (!available(id)) continue;
            visited.add(id);
            execution = { eventId: id, nextAction: 0 };
          }
          const e = events.get(execution.eventId);
          while (execution.nextAction < e.actions.length) {
            signal.throwIfAborted();
            const a = e.actions[execution.nextAction];
            let actionAdvanced = false;
            switch (a.type) {
              case "dialogue": {
                const d = dialogues.get(a.id);
                await ui.dialogue(d.lines);
                schedule(d.onEnd);
                break;
              }
              case "battle": {
                const battle = battles.get(a.id);
                let battleSpec = battle;
                let rewardTargets = [];
                if (battle.playerSelection?.source === "owned") {
                  const savedIds = battleState?.battleId === battle.id && battleState.status === "awaiting-result"
                    ? battleState.selectedIndividualIds : lastOwnedTeamIds;
                  const selection = await ui.selectPlayerTeam?.(battle, savedIds ?? []);
                  if (selection === null) {
                    const cancelled = new Error("戦闘準備をキャンセルしました。");
                    cancelled.code = "STORY_BATTLE_SELECTION_CANCELLED";
                    throw cancelled;
                  }
                  check(record(selection) && Array.isArray(selection.individualIds) && Array.isArray(selection.members) &&
                    selection.individualIds.length > 0 && selection.individualIds.length === selection.members.length &&
                    new Set(selection.individualIds).size === selection.individualIds.length &&
                    selection.individualIds.every(id => typeof id === "string" && id), "戦闘編成選択");
                  rewardTargets = [...selection.individualIds];
                  battleSpec = { ...battle, teams: { ...(battle.teams ?? {}), player: selection.members } };
                  battleState = { battleId: battle.id, status: "awaiting-result", rewardTargets: [...rewardTargets],
                    selectedIndividualIds: [...selection.individualIds], deployedIndividualIds: [...selection.individualIds] };
                  const previousTeam = lastOwnedTeamIds;
                  lastOwnedTeamIds = [...selection.individualIds];
                  if (await ui.checkpoint?.(snapshot()) === false) {
                    battleState = null; lastOwnedTeamIds = previousTeam;
                    throw new Error("戦闘開始前のセーブに失敗しました。");
                  }
                } else {
                  const configuredRoster = battle.rewardRoster ?? battle.teams?.player ?? [];
                  rewardTargets = battle.rewards?.individualOrder
                    ? (ui.rewardTargets ? await ui.rewardTargets(battle, configuredRoster) : configuredRoster.map(member => typeof member === "string" ? null : member.individualId).filter(Boolean))
                    : [];
                  check(Array.isArray(rewardTargets) && new Set(rewardTargets).size === rewardTargets.length && rewardTargets.length <= 6 &&
                    rewardTargets.every(id => typeof id === "string" && id), "戦闘報酬対象個体");
                  battleState = { battleId: battle.id, status: "awaiting-result", rewardTargets: [...rewardTargets] };
                  if (await ui.checkpoint?.(snapshot()) === false) throw new Error("戦闘開始前のセーブに失敗しました。");
                }
                const result = await ui.battle(battleSpec);
                check(["player", "enemy", "draw"].includes(result), "戦闘結果 " + result);
                battleState = { ...battleState, battleId: battle.id, status: "result-pending", result,
                  resultEventId: battle.resultEvents[result], reward: {
                    status: result === "player" && (rewardCandidates(battle).length || battle.rewards?.research || battle.rewards?.individualOrder && battleState.rewardTargets.length) ? "pending" : "none",
                    candidates: result === "player" ? rewardCandidates(battle) : [],
                    research: result === "player" ? battle.rewards?.research ?? 0 : 0,
                    individualOrder: result === "player" ? battle.rewards?.individualOrder ?? 0 : 0,
                    individualIds: result === "player" && battle.rewards?.individualOrder ? [...battleState.rewardTargets] : []
                  } };
                execution.nextAction++;
                actionAdvanced = true;
                schedule(battle.resultEvents[result]);
                if (battleState.reward.status === "pending") {
                  if (await ui.checkpoint?.(snapshot()) === false) throw new Error("報酬選択前のセーブに失敗しました。");
                  await offerPendingReward();
                }
                break;
              }
              case "grantGene": {
                if (!processedGrants.has(a.grantId)) {
                  processedGrants.add(a.grantId);
                  execution.nextAction++;
                  actionAdvanced = true;
                  const committed = await ui.grantGene?.(a.characterId, a.grantId, snapshot());
                  if (!committed) {
                    processedGrants.delete(a.grantId);
                    execution.nextAction--;
                    throw new Error("GENEを保存できませんでした。");
                  }
                }
                break;
              }
              case "grantEquipment": {
                if (!processedEquipmentGrants.has(a.grantId)) {
                  processedEquipmentGrants.add(a.grantId);
                  execution.nextAction++;
                  actionAdvanced = true;
                  const committed = await ui.grantEquipment?.(a, snapshot());
                  if (!committed) {
                    processedEquipmentGrants.delete(a.grantId);
                    execution.nextAction--;
                    throw new Error("装備品を保存できませんでした。");
                  }
                }
                break;
              }
              case "grantResearch":
              case "grantOrderPoints": {
                if (!processedGrowthGrants.has(a.grantId)) {
                  processedGrowthGrants.add(a.grantId);
                  execution.nextAction++;
                  actionAdvanced = true;
                  const committed = await ui.grantGrowth?.(a, snapshot());
                  if (!committed) {
                    processedGrowthGrants.delete(a.grantId);
                    execution.nextAction--;
                    throw new Error("成長報酬を保存できませんでした。");
                  }
                }
                break;
              }
              case "unlockSkill":
              case "unlockGeneAssist": {
                execution.nextAction++;
                actionAdvanced = true;
                const committed = await ui.unlockTraining?.(a, snapshot());
                if (!committed) {
                  execution.nextAction--;
                  throw new Error("技術の解禁を保存できませんでした。");
                }
                break;
              }
              case "unlockEquipmentChange": {
                execution.nextAction++;
                actionAdvanced = true;
                const committed = await ui.unlockEquipmentChange?.(snapshot());
                if (!committed) {
                  execution.nextAction--;
                  throw new Error("装備品変更技術を保存できませんでした。");
                }
                break;
              }
              case "setFlag":
                if (a.value) flags.add(a.flag);
                else flags.delete(a.flag);
                scan();
                break;
              case "setMapTarget": mapTarget = { buildingId: a.buildingId, roomId: a.roomId ?? null }; break;
              case "clearMapTarget": mapTarget = null; break;
              case "setDay": day = a.day; scan(); break;
              case "advanceDay": day += a.amount; check(Number.isSafeInteger(day) && day <= 1000000, "日数上限"); scan(); break;
              case "changeScene": await enter(a.to); break;
              case "wait": await ui.wait(a.ms); break;
              case "environment": await ui.environment(a, signal); break;
              default: await ui.object(a.target, patch(a), a.ms ?? 0, a.type === "resetObject");
            }
            signal.throwIfAborted();
            if (!actionAdvanced) execution.nextAction++;
            refresh();
            if (a.type === "changeScene") await ui.checkpoint?.(snapshot());
          }
          const id = e.id;
          completed.add(id);
          execution = null;
          if (battleState?.status === "result-pending" && battleState.resultEventId === id) battleState.status = "complete";
          schedule(e.onEnd);
          scan();
          await ui.checkpoint?.(snapshot());
        }
        if (travelDestination && !execution && !pendingQueue.length) {
          const destination = scenes.get(travelDestination);
          travelDestination = null;
          await ui.enter(destination);
          signal.throwIfAborted();
          scene = destination;
          await ui.checkpoint?.(snapshot());
        }
      } catch (error) {
        if (!signal.aborted) {
          if (error?.code === "STORY_BATTLE_SELECTION_CANCELLED") {
            if (execution) active.delete(execution.eventId);
            battleState = null;
            pendingQueue = [];
          } else {
            for (const id of [...pendingQueue, ...visited]) if (!completed.has(id)) active.delete(id);
            pendingQueue = [];
            ui.error(error);
          }
          execution = null;
          travelDestination = null;
        }
      } finally {
        busy = false;
        if (!signal.aborted) refresh();
      }
    }
    async function updateBattleSelection(individualIds) {
      if (!busy || battleState?.status !== "awaiting-result" || !Array.isArray(individualIds) || !individualIds.length ||
          new Set(individualIds).size !== individualIds.length || individualIds.some(id => typeof id !== "string" || !id)) return false;
      const priorBattle = JSON.parse(JSON.stringify(battleState));
      const priorTeam = [...lastOwnedTeamIds];
      battleState.selectedIndividualIds = [...individualIds];
      battleState.deployedIndividualIds = [...individualIds];
      battleState.rewardTargets = [...individualIds];
      lastOwnedTeamIds = [...individualIds];
      if (await ui.checkpoint?.(snapshot()) === false) {
        battleState = priorBattle; lastOwnedTeamIds = priorTeam; return false;
      }
      return true;
    }
    function setFlag(name, value) {
      check(flagNames.has(name) && typeof value === "boolean", "フラグ変更 " + name);
      if (value) flags.add(name); else flags.delete(name);
      refresh(); return true;
    }
    return { run, travel, travelViaEvent, restore, snapshot, matches, available, setFlag, updateBattleSelection, get day() { return day; }, get mapTarget() { return mapTarget ? { ...mapTarget } : null; }, get busy() { return busy; } };
  }
  return { compile, create };
})();
