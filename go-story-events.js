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

  function compile(data, scenes, validatePatch) {
    const events = index(data.events, "イベント");
    const dialogues = index(data.dialogues, "会話");
    const flags = new Set();
    check(Array.isArray(data.flags), "flags");
    for (const name of data.flags) {
      check(text(name) && !flags.has(name), "フラグ " + name);
      flags.add(name);
    }
    function condition(expr, where, depth = 0) {
      if (expr === undefined && !depth) return;
      check(depth < 16 && record(expr) && Object.keys(expr).length === 1, where);
      const [[key, value]] = Object.entries(expr);
      if (key === "all" || key === "any") {
        check(Array.isArray(value) && value.length, where);
        for (const child of value) condition(child, where, depth + 1);
      } else if (key === "not") condition(value, where, depth + 1);
      else check((key === "flag" && flags.has(value)) || (key === "done" && events.has(value)) ||
        (key === "scene" && scenes.has(value)), where + " 条件 " + key + " " + value);
    }
    function link(id, scene) {
      if (id !== undefined) check(events.has(id) && (!scene || events.get(id).scene === scene), "イベント参照 " + id);
    }
    for (const d of dialogues.values()) {
      check(Array.isArray(d.lines) && d.lines.length && d.lines.every(l => text(l?.speaker) && text(l.text)), d.id);
      link(d.onEnd);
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
      dialogue: ["id"], changeScene: ["to"], setFlag: ["flag", "value"], wait: ["ms"],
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
          case "changeScene": scene = scenes.get(a.to); check(scene, where + " " + a.to); break;
          case "setFlag": check(flags.has(a.flag) && typeof a.value === "boolean", where); break;
          case "wait": check(duration(a.ms), where); break;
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
    return { scenes, events, dialogues };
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

  function create({ scenes, events, dialogues }, ui, signal) {
    const flags = new Set(), completed = new Set(), active = new Set();
    let scene, busy = false;
    function matches(expr) {
      if (!expr) return true;
      if ("all" in expr) return expr.all.every(matches);
      if ("any" in expr) return expr.any.some(matches);
      if ("not" in expr) return !matches(expr.not);
      if ("flag" in expr) return flags.has(expr.flag);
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

    // One input owns the whole chain. Automatic events fire on a rising edge.
    async function run({ to, event }) {
      if (busy || signal.aborted || (event && !available(event))) return;
      busy = true;
      const visited = new Set(), pending = [];
      function schedule(id) {
        if (id && !visited.has(id) && !pending.includes(id)) pending.push(id);
      }
      function scan() {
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
        if (to) await enter(to);
        schedule(event);
        while (pending.length) {
          signal.throwIfAborted();
          const id = pending.shift();
          if (!available(id)) continue;
          visited.add(id);
          const e = events.get(id);
          for (const a of e.actions) {
            signal.throwIfAborted();
            switch (a.type) {
              case "dialogue": {
                const d = dialogues.get(a.id);
                await ui.dialogue(d.lines);
                schedule(d.onEnd);
                break;
              }
              case "setFlag":
                if (a.value) flags.add(a.flag);
                else flags.delete(a.flag);
                scan();
                break;
              case "changeScene": await enter(a.to); break;
              case "wait": await ui.wait(a.ms); break;
              default: await ui.object(a.target, patch(a), a.ms ?? 0, a.type === "resetObject");
            }
            signal.throwIfAborted();
            refresh();
          }
          completed.add(id);
          schedule(e.onEnd);
          scan();
        }
      } catch (error) {
        if (!signal.aborted) {
          for (const id of [...pending, ...visited]) if (!completed.has(id)) active.delete(id);
          ui.error(error);
        }
      } finally {
        busy = false;
        if (!signal.aborted) refresh();
      }
    }
    return { run, matches, available, get busy() { return busy; } };
  }
  return { compile, create };
})();
