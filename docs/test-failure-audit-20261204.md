# 既存テスト34件の失敗調査（2026-12-04）

## 調査条件

main（HEAD 0cca42c）と共通UI第4工程完了時の未コミット状態を確認した。根拠ログは .cache/ui-theme-stage4-regression.txt（1,415件中1,381件成功・34件失敗）。第3工程と失敗名が全件一致している。今回の調査では全体・関連テストの再実行、テストの仮修正による再試験、実装・CSV・画像の修正を行っていない。直近ログ、対象4テストファイル、直接関係する定義・検証・描画処理を照合した。

承認済みの共通テーマを今後のゲーム本体画面で原則使用する方針のみAGENTS.mdに追記した。以前のUI変更とユーザー編集は保持し、コミット・Pushは行わない。

## 分類・修正の必要性・優先度

| 主因 | 件数 | 対象 | 判断・修正方針 | 優先度・影響範囲 |
|---|---:|---|---|---|
| テスト用データの旧仕様／正式CSVとの混在 | 31 | forms.test.mjs 30件、stat-ranks.test.mjs 1件 | 必要。テスト用skillsとformの参照を整合させ、固定フィクスチャと正式CSV統合テストを分ける。現行の参照バリデーションを弱めない。 | 高。フォーム・交代・変身・PD/SD交換・AI／プレビュー・評価ランクの検証を再び実行可能にする。テスト側修正なら製品性能への直接影響はない。 |
| 古い画像件数・欠落期待 | 1 | data.test.mjs:338 | 必要。正式データの検証と、意図的に画像を欠落させるテスト用データを分離する。単に欠落／代替表示の検証を削除しない。 | 中。画像読込・診断・代替表示テストのみ。正式画像を削除して旧期待に戻す必要はない。 |
| 古い「能力反転の割当なし」期待 | 1 | stage-inversion.test.mjs:51 | 必要。正式技への割当を許容し、機能・形式・副作用なしの検証は維持する。 | 中。反転エフェクトの定義・正式データ整合テストのみ。技やパッシブの性能を変更する必要はない。 |
| CSVと演出画像の寸法不一致 | 1 | data.test.mjs:253 | 解消が必要だが、素材とメタデータのどちらを正にするか確認後に対応する。 | 中。演出定義・PNG・将来そのIDを使う技。現行技からの直接参照0件のため、現在の戦闘への直接影響は確認されていない。CSV変更時は通信側のCSV版も一致させる。 |
| 実装上の不具合と特定できたもの | 0 | — | 34件の直接原因として独立した実装不具合は特定していない。未到達テストの後段の正しさを保証する意味ではない。 | 31件の初期化問題を解消して本来の検証へ到達後、改めて切り分ける。 |
| その他の独立した原因 | 0 | — | 31件に共通する検証環境の不整合は上記へ分類。 | — |

33件はテストの期待・フィクスチャと現行データの関係、1件は素材とCSVの実不整合に分類できる。ただし、初期化停止中の31件を修正した後にすべて成功すると断定しない。

## 31件の共通原因と後段に残る旧期待

- test/forms.test.mjs:25〜27とtest/stat-ranks.test.mjs:25〜27のmakeは、基本的に検証用attack等だけを戦闘へ渡す。一方でcopen_trueは正式form.csvを使用し、skill1=skill_122、skill2=skill_121を持つ。
- battle-core.js:1233〜1236はフォームで使う技IDがその戦闘のskillsに存在するか検証する。正式skill.csvにはskill_122（ダークエクスプロード）、skill_121（陰陽反転）が存在するため、正式データ側の参照切れではない。
- 直近ログでは全31件が同じ例外で、各テストの本来のassertへ到達する前に停止している。
- 同じ直近ログにおいて、全技データを渡すtest/form-skills.test.mjsのformal form skills override only populated slots and inherit the original individual skillsは成功している。戦闘UI工程の実ブラウザでもコペンの現在フォームに応じた表示を確認済み。ただし、これだけで未到達31件を検証済みとは扱わない。

| 項目 | 古いテストの主な期待 | 現在の正式CSV |
|---|---|---|
| 通常HP | 152 | 173 |
| HP1/2境界 | 76以下 | 整数HPなら86以下（87は対象外） |
| 最大HP増分 | 77 | 56（229−173） |
| 通常PA | 77の参照が残る | 66 |
| 真の姿PA | 143 | 146 |
| 真の姿PD | 88 | 108 |
| 真の姿SA | 88 | 66 |
| 真の姿SD | 138 | 137 |
| 真の姿回避率 | 50 | 25 |
| フォーム後の技 | 変化前の技を維持する期待が残る | 指定2枠は122・121へ上書き、空欄枠は継承 |
| 通常HPの評価 | D | C（HP173） |

真の姿HP229、SP89、回復力25、EN自然回復2、1/2条件自体、交代後のフォーム維持は現在も定義されている。上記をテストへ単純置換するだけで全件解決するとは限らない。多くのdamage(b,76)は現在HP97に留まるためフォームを発動させず、技上書き後に検証用attackが使用できなくなるケースもある。状態保存・コピーの独立性・AI／実戦一致等の不変条件は残し、固定された機能テスト用フォームと現在CSVの統合確認を区別する方針が適切。

## 画像件数1件

test/data.test.mjs:341〜343は画像45件・欠落1件・代替画像文言を期待する。コミット0cca42cはcharacter_064.pngと戦闘用GIFを追加している。現在、名称設定済みキャラクター46体すべての指定PNGが実在し、旧「欠落1件」も解消している。現在のアセットを削除せず、正式データ確認と画像欠落の異常系を別テストにする必要がある。

## 能力反転1件

失敗はtest/stage-inversion.test.mjs:51の「stat_stage_invertを使用する正式技が存在しない」という最後のassert。現在はskill_121のeffect1=self、effect2=enemyに100%で設定されている。stat_stage_change_invertの個別passive割当は現在0件であり、今回の直接原因は個別パッシブの割当ではない。No.003・No.007の多くの動作テストは直近ログで成功している。

## 演出画像1件

animation.csvで正規化される34定義とPNGヘッダーの寸法を読み取り専用で比較した。寸法不一致はattack_slash02だけで、残り33定義は一致していた。

- CSV：1コマ120×120、4列×1行、再生順0-1-2-3。必要なシート寸法は480×120。
- PNG：asset/battle-animation/attack_slash02.png、実寸360×120。
- 現在のskill.csvからの直接参照は0件。コードからの影響見込みとして、通常戦闘側は実画像のままコマ位置を使うため第4コマの参照範囲が画像幅の外になる。通信側はbackground-sizeを定義上の480×120へ設定するため、画像の伸縮・コマの切れ方が通常側と異なるリスクがある。今回この未使用演出を技へ割り当てて再生する検証は行っていない。
- 画像の意図が未確定なため、列数・コマ幅・再生順を推測で変えない。画像またはCSVの仕様を確定して整合させる。CSVを変更する場合、server/battle-adapter.mjsがCSV全体のハッシュを版として使うため、通信サーバー側との同期も必要。

## 推奨する次の手順（今回は未実施）

1. テスト用フォームと技一覧を整合させ、現在の性能へ依存する古い期待と機能の不変条件を分ける（31件の検証を再開）。
2. 画像件数・能力反転割当の期待を現行データに対応させ、元の異常系・副作用検証を維持する。
3. attack_slash02の素材仕様を確定し、画像／CSVの整合を修正する。
4. 関連テストを優先し、修正後に新たに露出した失敗は改めて分類する。最後に全体回帰を実行する。

## 34件の個別一覧

| No. | テストの場所 | テスト名 | 直接原因 | 優先度 |
|---:|---|---|---|---|
| 1 | test/data.test.mjs:253:1 | configured animation IDs resolve to matching PNG sheets and CSV blanks stay reported | CSV・画像の不整合 | 中（素材仕様確認待ち） |
| 2 | test/data.test.mjs:338:1 | uses the local image path, reports missing files, and renders a placeholder | 古いテスト期待値 | 中 |
| 3 | test/forms.test.mjs:48:32 | Copen exact HP threshold and max-HP difference: 77 | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 4 | test/forms.test.mjs:48:32 | Copen exact HP threshold and max-HP difference: 76 | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 5 | test/forms.test.mjs:48:32 | Copen exact HP threshold and max-HP difference: 50 | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 6 | test/forms.test.mjs:48:32 | Copen exact HP threshold and max-HP difference: 1 | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 7 | test/forms.test.mjs:48:32 | Copen exact HP threshold and max-HP difference: 0 | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 8 | test/forms.test.mjs:49:1 | Copen true base stats, evasion and EN charge match the formal CSV | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 9 | test/forms.test.mjs:50:1 | HP restoration never reverts form and repeated low HP cannot reactivate | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 10 | test/forms.test.mjs:51:1 | stages, statuses, EN, elements, skills, passive and field state survive change | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 11 | test/forms.test.mjs:52:1 | normal and special switching preserve a persistent form | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 12 | test/forms.test.mjs:53:1 | forms are independent on opposing instances of the same character | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 13 | test/forms.test.mjs:54:1 | passive CSV is the only source of the HP condition | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 14 | test/forms.test.mjs:57:1 | blank overrides inherit while configured zeros remain actual zero | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 15 | test/forms.test.mjs:60:1 | transform suspends native forms and refuses copied foreign form triggers | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 16 | test/forms.test.mjs:61:1 | existing persistent form returns after transform is removed on switch | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 17 | test/forms.test.mjs:62:1 | battle end clears true form without reviving defeated fighters; new battle starts normal | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 18 | test/forms.test.mjs:63:1 | actual hit preview includes HP gain, new abilities and recovery without mutation or RNG draws | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 19 | test/forms.test.mjs:64:1 | residual preview handles max-HP change between sequential status damage and recovery | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 20 | test/forms.test.mjs:65:1 | HP costs trigger before attack damage calculation and preserve EN | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 21 | test/forms.test.mjs:67:61 | all HP loss paths activate form immediately: recoil | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 22 | test/forms.test.mjs:67:61 | all HP loss paths activate form immediately: reflection | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 23 | test/forms.test.mjs:67:61 | all HP loss paths activate form immediately: field | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 24 | test/forms.test.mjs:67:61 | all HP loss paths activate form immediately: decoy | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 25 | test/forms.test.mjs:68:1 | repeat-count damage is aggregated once before form change, matching existing multihit model | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 26 | test/forms.test.mjs:69:1 | AI observes the active form and predicts the same defense and recovery without using battle RNG | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 27 | test/forms.test.mjs:75:1 | AI form prediction inherits blank HP and resets nonpersistent forms to the original HP cap | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 28 | test/forms.test.mjs:77:1 | mirror Copen forecast distinguishes the recipient side even when both have the same name | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 29 | test/forms.test.mjs:82:1 | integration: a defense exchange remains dynamic when Copen changes form | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 30 | test/forms.test.mjs:93:1 | integration: exchanging a true form clears on switch while the form persists | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 31 | test/forms.test.mjs:101:1 | integration: AI and damage preview retain both form and exchange without changing live state or RNG | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 32 | test/forms.test.mjs:113:1 | integration: cloned form and exchange snapshots do not share mutable exchange entries | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
| 33 | test/stage-inversion.test.mjs:51:1 | new definitions load without changing formal individual passives or skills | 古いテスト期待値 | 中 |
| 34 | test/stat-ranks.test.mjs:48:1 | a real Copen form change updates HP and PA grades through the same helper | テスト用データの旧仕様／正式CSVとの混在 | 高（検証カバレッジ回復） |
