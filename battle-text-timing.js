// Shared text playback timing for offline and online battles.
globalThis.geneOrderBattleTextTiming = Object.freeze({
  speedScale: 2,
  characterIntervalMs: 40,
  messageDurationMs: 2400,
  online: Object.freeze({
    moveNameMs: 250,
    damageMs: 500,
    stageMs: 500,
    statusMs: 500,
    passiveMs: 500,
    switchMs: 500,
    energyMs: 375,
    messageMs: 750,
    lungeMs: 350,
  }),
});
