// Keep the complete formal catalog available for form references added via CSV.
// Fixture moves override definitions by ID, but do not grant moves to a fighter:
// its original/form skill slots still determine legal actions. A fresh Map keeps
// per-battle replacements from changing the shared catalog. Missing IDs remain
// missing and are still rejected by the production validator.
export function battleSkillCatalog(officialSkills, fixtureMoves = []) {
  return new Map([...officialSkills, ...fixtureMoves.map(move => [move.skill_id, move])]);
}
