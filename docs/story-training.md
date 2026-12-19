# Story owner training

Story training is stored under the independent `gene-order.story.autosave` key. Save schema 4 adds protagonist training technology data while preserving schema 1, 2, and 3 saves. Rank research remains in the S9-A growth state. Owner records keep their own six-point allocation, selected skill IDs, and nullable `assistId`.

## Facility settings

Each story scene may specify which changes are available. Missing facilities default to read-only. Runtime checks repeat the gate when a user commits a change.

```json
{
  "id": "special_office",
  "facilities": {"geneOrder": true, "skillChange": true, "geneAssist": false}
}
```

The trial story enables Gene Order and skill changes at the special office. Gene Assist stays unavailable there. No later facility or formal Gene Assist unlock scene is added in S9-B.

## Protagonist technology and skill unlocks

`training.unlockedSkills` holds species-wide unlocks. It does not duplicate these unlocks into every owner. An owner's `skillIds` remains its own selected moves. Character initial skills are usable immediately. Other choices must exist in `learnset.csv` for that species and have been unlocked by the protagonist.

```json
{"type": "unlockSkill", "characterId": "character_004", "skillId": "skill_016"}
{"type": "unlockGeneAssist"}
```

The first example is intentionally idempotent because `skill_016` is already an initial skill for character 004. S9-B does not add a formal unlock event. The current learnset table contains four phase-1 entries per species, matching its four initial skills. Additional story unlocks therefore need future learnset candidates. Tests use an in-memory candidate row and do not edit CSV.

## Calculation and editing

Point allocation limits and formulas use `training-data.js`. Allocation is stored per owner, can be reduced back into that owner's unallocated capacity, and never reduces rank points or earned individual points. Battle-profile preview uses `geneOrderTraining.battleProfile` with the selected skills, existing character forms, and the current assist multipliers. It is prepared for later integration and does not modify regular or online battle teams in this phase.

Gene Assist is disabled until the protagonist unlocks it. It additionally requires a scene with `facilities.geneAssist: true`. `null` means no assist. The neutral profile is passed through the existing calculation to preserve the established rounding behavior. Assignment and removal are free.

All owner edits are drafts until confirmed. Cancel discards the draft. A failed local save restores the in-memory owner or protagonist state and leaves the old values in the detail view.
