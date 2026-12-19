# ストーリーモードのライセンスと所有個体

ストーリーの所有情報と進行成長は通常対戦・育成・通信対戦のデータから独立し、`gene-order.story.autosave` にのみ保存します。ストーリー専用の保存形式はスキーマ3です。スキーマ1・2は所有状態を保持し、成長状態を安全な初期値として読み込みます。旧スキーマの所有個体には個体別ポイント0を補い、次回の安定保存時にスキーマ3へ書き換えます。

## データ

`ownership` はライセンスと個体を1対1で対応させます。

```json
{
  "schemaVersion": 1,
  "nextId": 2,
  "licenses": [
    {
      "licenseId": "story-license-000001",
      "characterId": "character_019",
      "acquisitionSource": "battle:forest_report_trial",
      "acquiredAt": "2026-12-19T00:00:00.000Z"
    }
  ],
  "individuals": [
    {
      "individualId": "story-individual-000001",
      "characterId": "character_019",
      "licenseId": "story-license-000001",
      "acquisitionSource": "battle:forest_report_trial",
      "acquiredAt": "2026-12-19T00:00:00.000Z",
      "skillIds": ["skill_024", "skill_052", "skill_053", "skill_088"],
      "geneOrder": {"hp": 0, "pa": 0, "pd": 0, "sa": 0, "sd": 0, "sp": 0},
      "individualOrderPoints": 0,
      "assistId": null,
      "equipmentId": null
    }
  ],
  "claimedBattles": ["forest_report_trial"],
  "processedGrants": []
}
```

`characterId` identifies the species. Multiple individuals can share it while each `individualId` and `licenseId` remains unique. Battle fighters created for story teams carry `story_individual_id`. Their combat state remains in separate fighter objects. Normal team selection still rejects repeated character IDs.

The initial skill list comes from the character's existing `skill_1` through `skill_4` setup in `character.csv`, resolved by the normal data loader into `skillIds`. Inherited training, Gene Order allocation, Gene Assist, equipment, and battle HP/EN are not copied into a new story individual. An entry with no initial skills cannot be issued.

## NPC battle rewards

Reward configuration is optional, preserving older battles without a reward.

```json
{"licenseReward": {"mode": "opponent-lineup"}}
```

`opponent-lineup` offers each distinct character in the enemy definition. Optional `include` narrows that set and `exclude` removes entries. `specific` uses its `include` list directly. `none` disables licenses. Candidate lists are validated against the battle definition when loading a save. A license is offered only for a player victory.

成長報酬はライセンス報酬とは別に設定します。個体別ポイントの対象は、戦闘開始時に既に所有している個体IDだけです。`rewardRoster` を使う場合は最大6個体を列挙でき、所有個体の存在をチェックしてから戦闘前チェックポイントへ保存します。新たに同じ戦闘で取得したライセンス個体は報酬対象に追加されません。

```json
{
  "rewards": {"research": 5, "individualOrder": 2},
  "rewardRoster": [
    {"individualId": "story-individual-000001"},
    {"individualId": "story-individual-000002"}
  ]
}
```

研究実績により主人公ランクが決まり、ランク由来ポイントは全所有個体に共通して使える枠になります。個体別獲得ポイントは個体ごとに最大25、ランク由来ポイントは最大40、合計の配分可能枠は最大65です。各能力の配分上限32は既存 `training-data.js` の検証規則を利用します。現在工程では配分UIや能力計算への組み込みを行わず、ポイント獲得と表示だけを実装しています。獲得時に配分値を自動変更しません。

`data/story/story.json` の `growth.ranks` が研究実績のしきい値、ランク由来ポイント、ジーンオーダー解禁条件を定義します。現在のしきい値と「試作段階」名称は動作確認用の仮設定です。

## Event grants

An event can issue a GENE using a stable, globally unique grant ID.

```json
{"type": "grantGene", "characterId": "character_002", "grantId": "david-reception-mayjery"}
```

Replaying the same grant ID is idempotent. A different grant ID can issue another individual of the same character type.

研究実績と個体別ポイントも安定した一意IDを持つイベント命令で付与できます。

```json
{"type": "grantResearch", "amount": 3, "grantId": "forest-report-research"}
{"type": "grantOrderPoints", "individualIds": ["story-individual-000001"], "amount": 1, "grantId": "field-study-order"}
```

## Save safety

Before a story battle starts, the event engine saves an `awaiting-result` checkpoint, including its eligible individual IDs. A victory with any configured reward is saved as `result-pending` with the reward details and advanced event cursor before opening the confirmation dialog. Confirming a license and/or growth reward updates ownership, growth, the claimed reward, and engine state in one localStorage write. The dialog remains open if the write fails. Direct grants save their idempotency marker, awarded points, and advanced event cursor together. Interrupted battles reload from the pre-battle checkpoint and begin a fresh battle.
