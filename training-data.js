// Shared training rules. This file can be loaded without the editor or battle UI.
const geneOrderTraining = (() => {
  const statFields = Object.freeze({ hp: 'hp', pa: 'phy_atk', pd: 'phy_def', sa: 'sp_atk', sd: 'sp_def', sp: 'speed' });
  const stats = Object.freeze(Object.keys(statFields));
  const boostedStats = Object.freeze(stats.slice(1));
  const skillSlots = Object.freeze(['skill1', 'skill2', 'skill3', 'skill4']);
  const teamSlots = Object.freeze(['individual1', 'individual2', 'individual3', 'individual4', 'individual5', 'individual6']);
  const pointLimit = 32;
  const totalLimit = 65;
  const tenths = new Map([['0.9', 9], ['1', 10], ['1.0', 10], ['1.1', 11]]);

  function integer(value, min, max = Number.MAX_SAFE_INTEGER) {
    if (!/^\d+$/.test(String(value))) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
  }

  // Import only. IDs are opaque, including historical order_### values.
  function normalizeAssistHeader(key, headers) {
    if (!headers || !['gene_assist', 'individual'].includes(key)) return false;
    const index = headers.indexOf('order_id');
    if (index < 0) return false;
    if (headers.includes('assist_id')) throw Error('遺伝子補助IDの列が重複しています');
    headers[index] = 'assist_id';
    return true;
  }

  function assistPair(assist) {
    if (!assist) return null;
    const values = boostedStats.map(stat => tenths.get(String(assist[stat])));
    if (values.some(value => value === undefined)) return null;
    const up = values.flatMap((value, i) => value === 11 ? [boostedStats[i]] : []);
    const down = values.flatMap((value, i) => value === 9 ? [boostedStats[i]] : []);
    if (up.length === 0 && down.length === 0) return { up: '', down: '' };
    if (up.length === 1 && down.length === 1) return { up: up[0], down: down[0] };
    return null;
  }

  function assistMultipliers(up, down) {
    const neutral = up === '' && down === '';
    if (!neutral && (!boostedStats.includes(up) || !boostedStats.includes(down) || up === down)) return null;
    return Object.fromEntries(boostedStats.map(stat => [stat, stat === up ? '1.1' : stat === down ? '0.9' : '1']));
  }

  // Gene Order: additive points before the Gene Assist multiplier.
  function pointAllocation(row) {
    const points = stats.map(stat => integer(row[stat], 0, pointLimit));
    const total = points.every(point => point !== null) ? points.reduce((sum, point) => sum + point, 0) : null;
    return { points, total, valid: total !== null && total <= totalLimit };
  }

  // The result uses the existing character stat keys and can be passed to GO's rank function.
  function calculateStats(character, individual, assist) {
    if (!character || !assistPair(assist)) return null;
    const { points, valid } = pointAllocation(individual);
    if (!valid) return null;
    const values = stats.map(stat => integer(character[statFields[stat]], 0));
    if (values.some(value => value === null)) return null;
    const result = {};
    for (const [i, stat] of stats.entries()) {
      const base = BigInt(values[i]) + BigInt(points[i]);
      const trained = stat === 'hp' ? base : base * BigInt(tenths.get(String(assist[stat]))) / 10n;
      if (trained > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      result[statFields[stat]] = Number(trained);
    }
    return result;
  }

  function battleProfile(character, individual, assist, forms = []) {
    const calculated = calculateStats(character, individual, assist);
    if (!calculated) return null;
    const formStatOverrides = {};
    for (const form of forms) if (form.character_id === character.character_id && form.trigger_type === 'passive') {
      const values = calculateStats({ ...character, ...form.overrides }, individual, assist);
      if (!values) return null;
      formStatOverrides[form.form_id] = values;
    }
    return { ...character, ...calculated, individual_id: individual.individual_id,
      skillIds: skillSlots.map(slot => individual[slot]).filter(Boolean), formStatOverrides };
  }

  function learnedSkills(rows, characterId, currentPhase = Infinity) {
    return rows.filter(row => {
      const phase = integer(row.phase, 1);
      return row.character_id === characterId && phase !== null && phase <= currentPhase;
    });
  }

  return Object.freeze({
    statFields, stats, boostedStats, skillSlots, teamSlots, pointLimit, totalLimit,
    integer, normalizeAssistHeader, assistPair, assistMultipliers, pointAllocation, calculateStats, battleProfile, learnedSkills,
  });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = geneOrderTraining;
