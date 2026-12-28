(() => {
  const canvas = document.querySelector('#picture');
  const ctx = canvas.getContext('2d');
  const seek = document.querySelector('#seek');
  const timeLabel = document.querySelector('#time');
  const playButton = document.querySelector('#play');
  const loading = document.querySelector('#loading');
  const state = { config: null, images: new Map(), time: 0, playing: false, last: 0, raf: 0 };

  const mix = (a, b, p) => a + (b - a) * p;
  function valueAt(keys, time) {
    if (!keys?.length) return {};
    if (time <= keys[0].t) return keys[0];
    for (let i = 1; i < keys.length; i++) if (time <= keys[i].t) {
      const a = keys[i - 1], b = keys[i], p = (time - a.t) / (b.t - a.t), result = { t: time };
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (key !== 't') result[key] = mix(a[key] ?? b[key], b[key] ?? a[key], p);
      return result;
    }
    return keys[keys.length - 1];
  }
  function imageFor(layer) {
    if (!state.images.has(layer.src)) {
      const img = new Image(); img.src = layer.src; state.images.set(layer.src, img);
    }
    return state.images.get(layer.src);
  }
  function frame(layer, time) {
    const meta = layer.definition;
    const elapsed = Math.max(0, time - layer.start);
    const run = elapsed * meta.fps;
    const total = meta.order.length;
    const index = layer.loop ? Math.floor(run) % total : Math.min(total - 1, Math.floor(run));
    return meta.order[index];
  }
  function render(time) {
    const { config } = state;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const camera = valueAt(config.camera, time);
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(camera.zoom, camera.zoom); ctx.translate(-w / 2 - camera.x, -h / 2 - camera.y);
    for (const layer of [...config.layers].sort((a, b) => a.z - b.z)) {
      if (time < layer.start || time >= layer.end) continue;
      const motion = valueAt(layer.motion, time);
      const x = motion.x ?? layer.x ?? 0, y = motion.y ?? layer.y ?? 0, scale = motion.scale ?? layer.scale ?? 1;
      const alpha = layer.alpha ?? 1;
      ctx.globalAlpha = alpha;
      if (layer.type === 'rect') { ctx.fillStyle = layer.color; ctx.fillRect(x, y, layer.width, layer.height); continue; }
      const img = imageFor(layer);
      if (!img.complete || !img.naturalWidth) continue;
      if (layer.fit === 'cover') {
        const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
        ctx.drawImage(img, (w - dw) / 2 + x, (h - dh) / 2 + y, dw, dh);
      } else if (layer.type === 'spritesheet') {
        const d = layer.definition, f = frame(layer, time), sx = (f % d.columns) * d.width, sy = Math.floor(f / d.columns) * d.height;
        ctx.drawImage(img, sx, sy, d.width, d.height, x, y, d.width * scale, d.height * scale);
      } else ctx.drawImage(img, x, y, img.naturalWidth * scale, img.naturalHeight * scale);
    }
    ctx.restore();
    const transition = config.transitions?.find(t => time >= t.start && time <= t.end);
    if (transition) { const p = (time - transition.start) / (transition.end - transition.start); ctx.fillStyle = `rgba(0,0,0,${mix(transition.from, transition.to, p)})`; ctx.fillRect(0, 0, w, h); }
    seek.value = time; timeLabel.value = `${time.toFixed(2)} / ${config.duration.toFixed(2)} 秒`;
  }
  function tick(now) {
    if (!state.playing) return;
    if (state.last) state.time = Math.min(state.config.duration, state.time + (now - state.last) / 1000);
    state.last = now; render(state.time);
    if (state.time >= state.config.duration) { state.playing = false; playButton.textContent = '再生'; state.last = 0; return; }
    state.raf = requestAnimationFrame(tick);
  }
  playButton.addEventListener('click', () => {
    state.playing = !state.playing; playButton.textContent = state.playing ? '停止' : '再生';
    if (state.playing && state.time >= state.config.duration) state.time = 0;
    state.last = 0; if (state.playing) state.raf = requestAnimationFrame(tick); else cancelAnimationFrame(state.raf);
  });
  document.querySelector('#restart').addEventListener('click', () => { state.playing = true; state.time = 0; state.last = 0; playButton.textContent = '停止'; cancelAnimationFrame(state.raf); state.raf = requestAnimationFrame(tick); });
  seek.addEventListener('input', () => { state.time = Number(seek.value); render(state.time); });

  fetch('./sequence.json').then(r => { if (!r.ok) throw new Error(`sequence.json: ${r.status}`); return r.json(); }).then(async config => {
    state.config = config; seek.max = config.duration;
    const response = await fetch('../data/animation.csv');
    if (!response.ok) throw new Error(`animation.csv: ${response.status}`);
    const csv = await response.text(), [header, ...rows] = csv.trim().split(/\r?\n/), names = header.split(',');
    const definitions = new Map(rows.map(line => { const c = line.split(','); return [c[0], Object.fromEntries(names.map((n, i) => [n, c[i]]))]; }));
    for (const layer of config.layers.filter(l => l.type === 'spritesheet')) {
      const row = definitions.get(layer.animationId);
      if (!row) throw new Error(`animation.csv に ${layer.animationId} がありません`);
      const [width, height, columns, rowsCount, fps, repeatCount] = ['frame_width', 'frame_height', 'columns', 'rows', 'fps', 'repeat_count'].map(k => Number(row[k]));
      const order = row.frame_order.split('-').map(Number);
      layer.definition = { width, height, columns, rows: rowsCount, fps, repeatCount, order };
      layer.loop = Boolean(layer.loop);
    }
    await Promise.all(config.layers.filter(l => l.type !== 'rect').map(layer => {
      const img = imageFor(layer);
      const failure = () => new Error(`画像を読み込めません: ${layer.src}`);
      if (img.complete) return img.naturalWidth ? Promise.resolve() : Promise.reject(failure());
      return new Promise((resolve, reject) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', () => reject(failure()), { once: true });
        if (img.complete) img.naturalWidth ? resolve() : reject(failure());
      });
    }));
    loading.hidden = true; render(0);
  }).catch(error => {
    if (location.protocol === 'file:') { document.querySelector('#file-warning').hidden = false; loading.hidden = true; }
    else loading.textContent = `読み込みエラー: ${error.message}`;
    console.error(error);
  });
})();



