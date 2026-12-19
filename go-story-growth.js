// Story-only protagonist research rank and individual Gene Order point progression.
const geneOrderStoryGrowth = (() => {
  const caps = Object.freeze({ rank: 40, individual: 25, total: 65, perStat: 32 });
  const record = value => !!value && typeof value === "object" && !Array.isArray(value);
  const fields = ["hp", "pa", "pd", "sa", "sd", "sp"];

  function compile(config) {
    if (!record(config) || config.maxRankPoints !== caps.rank || config.maxIndividualPoints !== caps.individual ||
        config.maxTotalPoints !== caps.total || config.maxPerStat !== caps.perStat ||
        !Array.isArray(config.ranks) || !config.ranks.length) throw new Error("成長設定が不正です。");
    const ids = new Set(); let previousThreshold = -1, previousPoints = -1, previouslyUnlocked = false;
    for (const rank of config.ranks) {
      if (!record(rank) || typeof rank.id !== "string" || !rank.id || ids.has(rank.id) ||
          !Number.isSafeInteger(rank.researchRequired) || rank.researchRequired < 0 || rank.researchRequired <= previousThreshold ||
          !Number.isSafeInteger(rank.orderPoints) || rank.orderPoints < 0 || rank.orderPoints > caps.rank || rank.orderPoints < previousPoints ||
          typeof rank.geneOrderUnlocked !== "boolean" || rank.label !== undefined && typeof rank.label !== "string") {
        throw new Error("ランク段階の設定が不正です。");
      }
      if (previouslyUnlocked && !rank.geneOrderUnlocked) throw new Error("ジーンオーダーの解禁状態を戻す設定はできません。");
      ids.add(rank.id); previousThreshold = rank.researchRequired; previousPoints = rank.orderPoints;
      previouslyUnlocked = rank.geneOrderUnlocked;
    }
    if (config.ranks[0].researchRequired !== 0 || config.ranks[0].orderPoints !== 0) throw new Error("初期ランクは実績0・0Pにしてください。");
    return config;
  }

  function blank() {
    return { schemaVersion: 1, researchPoints: 0, rankId: null, rankOrderPoints: 0, geneOrderUnlocked: false,
      processedGrants: [], claimedBattleRewards: [] };
  }

  function create(config, ownership, initial = null) {
    compile(config);
    let state = initial ? JSON.parse(JSON.stringify(initial)) : blank();
    if (!record(state) || state.schemaVersion !== 1 || !Number.isSafeInteger(state.researchPoints) || state.researchPoints < 0 ||
        !Array.isArray(state.processedGrants) || !Array.isArray(state.claimedBattleRewards) ||
        new Set(state.processedGrants).size !== state.processedGrants.length || new Set(state.claimedBattleRewards).size !== state.claimedBattleRewards.length ||
        !state.processedGrants.every(id => typeof id === "string" && id) || !state.claimedBattleRewards.every(id => typeof id === "string" && id)) {
      throw new Error("主人公の成長データが不正です。");
    }
    let rank = rankFor(state.researchPoints);
    state.rankId = rank.id;
    state.rankOrderPoints = rank.orderPoints;
    state.geneOrderUnlocked = rank.geneOrderUnlocked;

    function rankFor(points) {
      return config.ranks.filter(item => item.researchRequired <= points).at(-1);
    }
    function snapshot() { return JSON.parse(JSON.stringify(state)); }
    function rankInfo() {
      const index = config.ranks.findIndex(item => item.id === state.rankId);
      return { ...rank, index, researchPoints: state.researchPoints,
        next: config.ranks[index + 1] ? { ...config.ranks[index + 1], required: config.ranks[index + 1].researchRequired - state.researchPoints } : null };
    }
    function summary(individualId) {
      const individual = ownership.getIndividual(individualId);
      if (!individual) throw new Error("所有個体が存在しません：" + individualId);
      const allocation = typeof geneOrderTraining !== "undefined"
        ? geneOrderTraining.pointAllocation(individual.geneOrder)
        : { points: fields.map(key => individual.geneOrder[key]), total: fields.reduce((sum, key) => sum + individual.geneOrder[key], 0), valid: true };
      if (!allocation.valid || allocation.total > caps.total) throw new Error("配分済みポイントが上限を超えています。");
      const available = Math.min(caps.total, state.rankOrderPoints + individual.individualOrderPoints);
      if (allocation.total > available) throw new Error("配分済みポイントが配分可能ポイントを超えています。");
      return { individualId, characterId: individual.characterId, characterName: individual.character?.name ?? individual.characterId,
        individualPoints: individual.individualOrderPoints, rankPoints: state.rankOrderPoints, available,
        allocated: allocation.total, unallocated: available - allocation.total, geneOrderUnlocked: state.geneOrderUnlocked };
    }
    function previewBattle({ research = 0, individualOrder = 0, individualIds = [] }) {
      if (!Number.isSafeInteger(research) || research < 0 || state.researchPoints > Number.MAX_SAFE_INTEGER - research) {
        throw new Error("研究実績の報酬が不正です。");
      }
      const nextResearch = state.researchPoints + research;
      const nextRank = rankFor(nextResearch);
      return { research, rankBefore: rankInfo(), rankAfter: { ...nextRank, index: config.ranks.indexOf(nextRank) },
        rankChanged: nextRank.id !== state.rankId, rankPointIncrease: nextRank.orderPoints - state.rankOrderPoints,
        individuals: individualIds.map(id => {
          const before = summary(id), gained = Math.min(individualOrder, caps.individual - before.individualPoints);
          const availableAfter = Math.min(caps.total, nextRank.orderPoints + before.individualPoints + gained);
          return { ...before, gained, individualPointsAfter: before.individualPoints + gained,
            availableAfter, unallocatedAfter: availableAfter - before.allocated };
        }) };
    }
    function increaseResearch(amount) {
      const before = rankInfo();
      state.researchPoints += amount;
      rank = rankFor(state.researchPoints);
      state.rankId = rank.id; state.rankOrderPoints = rank.orderPoints; state.geneOrderUnlocked = rank.geneOrderUnlocked;
      return { research: amount, rankBefore: before, rankAfter: rankInfo(), rankChanged: before.id !== rank.id,
        rankPointIncrease: rank.orderPoints - before.orderPoints };
    }
    function applyResearch(amount, grantId) {
      if (state.processedGrants.includes(grantId)) return { ok: false, duplicate: true };
      if (!Number.isSafeInteger(amount) || amount <= 0 || typeof grantId !== "string" || !grantId || state.researchPoints > Number.MAX_SAFE_INTEGER - amount) {
        throw new Error("研究実績の報酬が不正です。");
      }
      const result = increaseResearch(amount);
      state.processedGrants.push(grantId);
      return { ok: true, ...result };
    }
    function applyIndividualOrder(individualIds, amount, grantId) {
      if (state.processedGrants.includes(grantId)) return { ok: false, duplicate: true };
      if (!Number.isSafeInteger(amount) || amount <= 0 || typeof grantId !== "string" || !grantId) throw new Error("個体別ポイント報酬が不正です。");
      const individuals = ownership.awardOrderPoints(individualIds, amount, caps.individual);
      state.processedGrants.push(grantId);
      return { ok: true, individuals };
    }
    function applyBattleReward(battleId, { research = 0, individualOrder = 0, individualIds = [] }) {
      if (state.claimedBattleRewards.includes(battleId)) return { ok: false, duplicate: true };
      if (typeof battleId !== "string" || !battleId || !Number.isSafeInteger(research) || research < 0 ||
          !Number.isSafeInteger(individualOrder) || individualOrder < 0 || !Array.isArray(individualIds) ||
          new Set(individualIds).size !== individualIds.length || state.researchPoints > Number.MAX_SAFE_INTEGER - research) {
        throw new Error("戦闘報酬が不正です。");
      }
      const before = snapshot(), ownerBefore = ownership.snapshot();
      try {
        const researchResult = research ? increaseResearch(research) : null;
        const individualResults = individualOrder && individualIds.length
          ? ownership.awardOrderPoints(individualIds, individualOrder, caps.individual) : [];
        state.claimedBattleRewards.push(battleId);
        return { ok: true, research: researchResult, individuals: individualResults };
      } catch (error) { state = before; ownership.restore(ownerBefore); throw error; }
    }
    function restore(value) {
      const restored = create(config, ownership, value);
      state = restored.snapshot(); rank = rankFor(state.researchPoints);
    }
    function listSummaries() { return ownership.list().map(individual => summary(individual.individualId)); }
    return { snapshot, rankInfo, summary, listSummaries, previewBattle, applyResearch, applyIndividualOrder, applyBattleReward, restore };
  }
  return { caps, compile, blank, create };
})();
if (typeof module !== "undefined" && module.exports) module.exports = geneOrderStoryGrowth;
