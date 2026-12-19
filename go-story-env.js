// Lightweight exploration effects, isolated from combat fields and controls.
const geneOrderStoryEnvironment = (() => {
  const names = new Set(["rain", "fog", "light", "fade", "flash", "shake"]);
  function create(stage) {
    const layer = document.createElement("div");
    layer.className = "go-story-environment";
    layer.setAttribute("aria-hidden", "true");
    layer.innerHTML = '<canvas></canvas><div data-effect="fog"></div><div data-effect="light"></div><div data-effect="fade"></div><div data-effect="flash"></div>';
    stage.append(layer);
    const canvas = layer.querySelector("canvas"), context = canvas.getContext("2d");
    const effects = new Map(), timers = new Map();
    let frame = 0, particles = [], width = 0, height = 0, disposed = false, paused = false;
    function resize() {
      const rect = stage.getBoundingClientRect(), ratio = Math.min(devicePixelRatio || 1, 1.5);
      width = rect.width; height = rect.height;
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      canvas.style.width = width + "px"; canvas.style.height = height + "px";
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      particles = [];
      const rain = effects.get("rain");
      if (rain?.active) seedRain(rain.intensity);
    }
    function seedRain(intensity) {
      const count = Math.round(Math.min(180, width * height / 9500) * intensity);
      particles = Array.from({length: count}, () => ({x:Math.random()*width,y:Math.random()*height,length:8+Math.random()*16,speed:5+Math.random()*8}));
    }
    function draw() {
      frame = 0;
      if (disposed || paused) return;
      const rain = effects.get("rain");
      context.clearRect(0,0,width,height);
      if (rain?.active && rain.intensity > 0) {
        context.strokeStyle = "rgba(198,222,255," + (.3 + .5*rain.intensity) + ")";
        context.lineWidth = 1;
        context.beginPath();
        for (const p of particles) {
          context.moveTo(p.x,p.y); context.lineTo(p.x-3,p.y+p.length);
          p.x-=.45; p.y+=p.speed;
          if (p.y>height) {p.y=-p.length;p.x=Math.random()*width}
          if (p.x<0) p.x=width;
        }
        context.stroke();
      }
      if (rain?.active) frame = requestAnimationFrame(draw);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(stage); resize();
    function apply(effect, state) {
      if (!names.has(effect)) throw new Error("環境演出が不明です：" + effect);
      effects.set(effect,state);
      const node = layer.querySelector('[data-effect="'+effect+'"]');
      const intensity = state.active ? state.intensity : 0;
      if (effect === "rain") {
        canvas.style.transitionDuration=(state.fadeMs||0)+"ms";
        canvas.style.opacity=String(intensity);
        if (state.active) seedRain(state.intensity);
        if (!frame && state.active && !paused) frame=requestAnimationFrame(draw);
        if (!state.active && frame) {cancelAnimationFrame(frame);frame=0;context.clearRect(0,0,width,height)}
      } else if (effect === "shake") {
        if (state.active) {
          stage.animate([{transform:"translate(0,0)"},{transform:"translate(-3px,1px)"},{transform:"translate(3px,-1px)"},{transform:"translate(0,0)"}],
            {duration:Math.min(900,state.durationMs||450),iterations:Math.max(1,Math.round(intensity*3))});
        }
      } else if (node) {
        node.style.transitionDuration=(state.fadeMs||0)+"ms";
        node.style.opacity=String(intensity);
        if (effect==="fog") node.style.background="radial-gradient(ellipse at 55% 55%, rgba(220,235,240,"+(.45*intensity)+"), rgba(205,220,230,"+(.18*intensity)+"))";
        if (effect==="light") node.style.background="rgba(0,0,0,"+(.72*intensity)+")";
        if (effect==="fade") node.style.background="rgba(0,0,0,"+intensity+")";
        if (effect==="flash") node.style.background="rgba(255,255,245,"+intensity+")";
      }
    }
    function set(effect, options={}, signal) {
      if (!names.has(effect)) throw new Error("環境演出が不明です：" + effect);
      const state={active:options.active!==false,intensity:options.intensity??.6,
        durationMs:options.durationMs??0,fadeMs:options.fadeMs??400};
      if (![state.intensity,state.durationMs,state.fadeMs].every(Number.isFinite)||
          state.intensity<0||state.intensity>1||state.durationMs<0||state.durationMs>10000||
          state.fadeMs<0||state.fadeMs>5000) throw new Error("環境演出の値が不正です：" + effect);
      if (effect==="flash"||effect==="shake") {
        state.durationMs=Math.min(900,state.durationMs||450);
        state.active=true;
      }
      apply(effect,state);
      clearTimeout(timers.get(effect));
      const wait=options.wait===true||effect==="flash"||effect==="shake";
      if (!state.durationMs) return Promise.resolve();
      let resolveWait, rejectWait;
      const completion=wait?new Promise((resolve,reject)=>{resolveWait=resolve;rejectWait=reject}):null;
      const timer=setTimeout(()=>{
        timers.delete(effect);
        if (state.active) apply(effect,{...state,active:false,intensity:0});
        signal?.removeEventListener("abort",cancel);
        resolveWait?.();
      },state.durationMs);
      timers.set(effect,timer);
      function cancel(){
        clearTimeout(timer);timers.delete(effect);
        signal?.removeEventListener("abort",cancel);
        rejectWait?.(signal.reason);
      }
      if (wait) signal?.addEventListener("abort",cancel,{once:true});
      return completion ?? Promise.resolve();
    }
    function restore(snapshot) { for(const [name,state] of Object.entries(snapshot||{}))apply(name,state) }
    function snapshot() { return Object.fromEntries([...effects].filter(([name,s])=>s.active&&!["flash","shake"].includes(name)).map(([n,s])=>[n,{...s}])) }
    function pause() { if(disposed||paused)return;paused=true;observer.disconnect();if(frame)cancelAnimationFrame(frame);frame=0 }
    function resume() { if(disposed||!paused)return;paused=false;observer.observe(stage);resize();if(effects.get("rain")?.active&&!frame)frame=requestAnimationFrame(draw) }
    function dispose() { disposed=true;observer.disconnect();if(frame)cancelAnimationFrame(frame);frame=0;for(const timer of timers.values())clearTimeout(timer);timers.clear();stage.getAnimations().forEach(a=>a.cancel());layer.remove();effects.clear() }
    return {set,restore,snapshot,pause,resume,dispose};
  }
  return {create,names};
})();
