# GOE Story JSON 制作仕様（Codex向け）

GOEとゲーム本編は `data/story/story.json` と同じストーリー形式を読み書きします。JSONを直接編集するときは、IDと参照の整合性を保ち、既知でないプロパティを削除しないでください。編集後はGOEの「整合性を検証」とプレビューを使います。

## ルート構造

```json
{
  "start": "office",
  "flags": ["briefing_done"],
  "initialFlags": [],
  "scenes": [],
  "dialogues": [],
  "events": [],
  "_goe": {}
}
```

- `start` は既存 `scenes[].id` のいずれか。
- `flags` はフラグID一覧。`initialFlags` は開始時にONにするID一覧。
- `scenes`、`dialogues`、`events` はIDを安定させる。参照先のIDを変える場合はすべての参照元を同時に更新する。
- `_goe` はエディター専用の分類・表示名などを保存する領域。実行エンジン用のフィールドをここへ移さない。

## シーン、配置、ホットスポット

```json
{
  "id": "office",
  "name": "特命調査室",
  "background": "./asset/story/background/office.webp",
  "onEnter": "briefing",
  "objects": [
    { "id": "david", "type": "object", "image": "./asset/story/person/david.webp", "x": 0.5, "y": 1, "width": 0.32, "anchor": "bottom-center", "layer": 2, "visible": true, "clickable": false, "opacity": 1, "flipX": false }
  ],
  "hotspots": [
    { "id": "door", "label": "森林へ", "display": "button", "text": "森林へ", "x": 0.74, "y": 0.2, "width": 0.18, "height": 0.15, "to": "forest" }
  ]
}
```

- 背景・画像パスは `./asset/` から始まるプロジェクト相対パスを指定します。絶対パスや `..` を使わないでください。
- `x`、`y`、`width`、ホットスポットの `height` は背景画像の幅・高さに対する0〜1の相対値です。
- GENE配置は `type: "gene"` と `characterId` を利用できます。既存画像は `imageMode`（例：`"gif"`）とキャラクター画像解決に従います。任意画像を指定する場合は `image` を利用します。
- ホットスポットの移動先は文字列IDの `to`、イベント参照は `event`、フロアMAP操作は `map: "floor"` のいずれか一つです。
- 条件は `visibleIf`（表示）、`enabledIf`（操作可能）に置きます。クリック時イベントの条件は `events[].when` です。

## 会話ページ

```json
{
  "id": "briefing_text",
  "name": "調査依頼",
  "lines": [
    { "speaker": "デイビッド", "text": "森林管理区画を調べてくれ。" },
    { "speaker": "主人公", "text": "了解しました。", "speakerVisible": true,
      "background": "./asset/story/background/office.webp",
      "objects": [{ "id": "david", "type": "object", "image": "./asset/story/person/david.webp", "x": 0.5, "y": 1, "width": 0.32, "anchor": "bottom-center", "layer": 2, "visible": true, "opacity": 1 }],
      "textbox": { "visible": true, "x": 0.03, "y": 0.72, "width": 0.94, "height": 0.25 } }
  ]
}
```

`lines[]` の各要素が1ページです。`speaker` と `text` は文字列。ページ設定の `background`、`objects`、`textbox`、`speakerVisible` は任意です。旧形式の `portrait` は維持してください。人物立ち絵のないナレーションは話者を空文字にする方法が利用できます。ページ順は配列順です。

## イベントと命令

```json
{
  "id": "briefing",
  "name": "調査依頼を伝える",
  "scene": "office",
  "once": true,
  "required": true,
  "when": { "flag": "briefing_done" },
  "actions": [
    { "type": "dialogue", "id": "briefing_text" },
    { "type": "setFlag", "flag": "briefing_done", "value": true }
  ]
}
```

`actions` は順番に実行します。現行エンジンが認識する主な命令と代表的な引数は以下です。既存データにある追加フィールドは消さないでください。

| type | 主な引数 |
| --- | --- |
| `dialogue` | `id` |
| `changeScene` | `to` |
| `setFlag` | `flag`, `value` |
| `battle` | `id` |
| `grantGene` | `characterId`, `grantId` |
| `grantResearch` | `amount`, `grantId` |
| `grantOrderPoints` | `individualIds`, `amount`, `grantId` |
| `grantEquipment` | `equipmentId`, `quantity`, `grantId` |
| `unlockSkill` | `characterId`, `skillId` |
| `unlockGeneAssist`, `unlockEquipmentChange` | 追加引数なし |
| `environment` | `effect`, `active`, `intensity`, `durationMs`, `fadeMs`, `wait` |
| `wait` | `ms` |
| `moveObject` | `target`, `x`, `y`, `ms` |
| `changeImage` | `target`, `image` または `imageMode` |
| `updateObject` | `target`, `changes` |
| `showObject`, `hideObject`, `resetObject` | `target` |
| `setMapTarget` | `buildingId`, 任意の `roomId` |
| `clearMapTarget` | 追加引数なし |
| `setDay` | `day` |
| `advanceDay` | `amount` |

追加した命令が現在のエンジンやGOEの対応範囲にあるか、ソースの `go-story-events.js` とGOEの命令選択肢で確認してください。未知命令を推測で作らないでください。

## フラグと条件

既存の条件式は1条件を1オブジェクトで表し、複合条件は `all`、`any`、`not` を使います。

```json
{ "all": [{ "flag": "briefing_done" }, { "not": { "done": "forest_complete" } }] }
```

対応条件は `flag`、`done`、`scene`、`day`、`dayAtLeast`、`dayAtMost`。未知の条件は実行可否を決めつけず、保持してください。フラグ表示名、説明、分類、フォルダーは `_goe` のエディター専用メタデータです。表示名を変えてもフラグIDと参照は変更しません。

## `_goe` メタデータ

`_goe` は編集上の情報です。現行形式ではシーン・会話・イベント・フラグの分類フォルダーと対応ID、表示名等を保存します（例：`sceneFolders` / `sceneFolderById`、`dialogueFolders` / `dialogueFolderById`、`eventFolders` / `eventFolderById`、`flagFolders` / `flagFolderById` / `flagMetadata`）。キーの詳細は読み込んだJSONと `goe-story-editor.js` の現行実装を基準にしてください。未知の `_goe` キーを削除・再生成しないでください。

## 参照管理と編集安全性

1. 変更前にJSONのコピーを別名で保管する。
2. 既存IDを不用意に変更・再利用しない。新規IDは既存と重複しない安定した文字列にする。
3. IDを変更する場合は、`start`、`to`、`onEnter`、`event`、`dialogue`命令、`when`条件、戦闘結果イベント等の参照を全て追跡する。
4. 配列要素に未知プロパティがあっても、対象フィールドだけを変更する。
5. GOEで整合性検証を行う。参照切れ・不正値はエラー、未対応の条件や命令は警告として扱われる場合があります。
6. 開発用の独立JSONでプレビューし、出力JSONを再読み込みして差分を確認してから本編データへ適用する。

## GOEプレビューと保存

GOEのプレビューは編集作業コピーの複製に対して実行し、正式なゲームセーブには書き込みません。開始シーン、任意シーン、フラグの一時切替、イベント実行、会話送り、シーン移動を確認できます。戦闘・報酬・フロアMAPなどのゲーム専用処理は完全再現されないことがあり、画面の制限表示を確認してください。

作業ドラフトはブラウザーのlocalStorageに元JSONの指紋と読み込み元ごとのキーで一時保存されます。別ファイルへJSONを出力するまで正式ファイルへ書き込みません。違うJSONを読み込む場合も、復元候補の指紋と読み込み元を確認してください。localStorageが消去・利用不可の場合はドラフトを復元できません。

## 最小サンプル

次のサンプルは構造確認用です。背景画像の存在、イベント接続、IDの重複をGOEで検証してください。

```json
{
  "start": "office",
  "flags": ["briefing_done"],
  "initialFlags": [],
  "scenes": [
    { "id": "office", "name": "特命調査室", "background": "./asset/story/background/office.webp", "onEnter": "briefing", "objects": [], "hotspots": [{ "id": "door", "label": "森林へ", "display": "button", "text": "森林へ", "x": 0.75, "y": 0.2, "width": 0.2, "height": 0.12, "to": "forest", "visibleIf": { "flag": "briefing_done" } }] },
    { "id": "forest", "name": "森林入口", "background": "./asset/story/background/forest.webp", "objects": [], "hotspots": [{ "id": "return", "label": "戻る", "display": "button", "text": "戻る", "x": 0.05, "y": 0.1, "width": 0.18, "height": 0.1, "to": "office" }] }
  ],
  "dialogues": [{ "id": "briefing_text", "name": "調査依頼", "lines": [{ "speaker": "デイビッド", "text": "森林を調査してくれ。" }] }],
  "events": [{ "id": "briefing", "name": "調査依頼", "scene": "office", "once": true, "actions": [{ "type": "dialogue", "id": "briefing_text" }, { "type": "setFlag", "flag": "briefing_done", "value": true }] }],
  "_goe": {}
}
```
