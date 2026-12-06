# 技システム拡張 第1-C工程

既存17列のeffect.csvを使用する。新規カラム・正式技・既存技への割り当ては追加しない。
第1-A・第1-Bの未コミット変更を保持し、main上で作業する。

## 追加した効果

| effect_id | effect_group | damage_type | damage_value | target_stat | turn |
|---|---|---|---|---|---|
| hp_recovery_50 | hp_recovery_modifier | multiplier | 0.5 | hp | 3 |
| hp_recovery_0 | hp_recovery_modifier | multiplier | 0 | hp | 3 |
| hp_recovery_150 | hp_recovery_modifier | multiplier | 1.5 | hp | 3 |
| hp_recovery_200 | hp_recovery_modifier | multiplier | 2 | hp | 3 |
| status_transfer_all | status_transfer | none | 0 | all | 0 |
| status_transfer_poison | status_transfer | none | 0 | poison | 0 |
| status_transfer_burn | status_transfer | none | 0 | burn | 0 |
| status_transfer_paralysis | status_transfer | none | 0 | paralysis | 0 |
| status_transfer_frostbite | status_transfer | none | 0 | frostbite | 0 |
| status_transfer_sleep | status_transfer | none | 0 | sleep | 0 |
| self_damage_25 | self_damage | percent_maxhp | 25 | hp | 0 |

共通：can_move=TRUE、start_delay=0。初期倍率・割合・期間はCSVから変更できる。
回復倍率・自傷割合は0以上の有限数。自傷割合が100%以上でも現在HPが下限0を超えて減ることはない。
移し替え対象はallまたは正式な状態異常ID。締め付け・能力ランク・EN補正・フィールドは移さない。

## HP回復量補正

`hpRecoveryAmount`を、通常の技回復、HP吸収、ダメージ吸収防御、ダメージ吸収パッシブ、通常交代時回復パッシブ、自然回復の共通計算とする。
元の回復源で従来どおり端数処理した量に倍率を掛け、その段階で切り捨て、最後に最大HPで制限する。倍率1では従来の量を維持する。
倍率0でもダメージは発生せず、戦闘不能個体も回復しない。EN、フォルム変更の最大HP差分加算、へんしんのHP維持には適用しない。
heal_blockは従来どおり直接HP回復する変化技を封印し、回復量補正そのものを回復技として封印しない。

個体のtimedEffectsに保持する。同一IDは期間を更新し、異なるIDも古いHP回復量補正を除去して後の効果に置き換える。
付与ターンを持続に含め、最後のターンの自然回復にも適用してから終了する。通常・特殊交代で解除し、パワーリレーには引き継がない。
既存の交代順序に従い、控えに戻る本人の回復パッシブは、補正解除前に回復する。
将来のフィールド補正は共通計算のexternalMultiplierに渡せる。今回、フィールド定義やフィールドの回復補正自体は追加しない。

## 状態異常移し替え

技のeffect_targetはenemyにする。状態異常ごとに残りターンを保持して相手へ付与し、成功したものだけ自分から解除する。
付与は既存の状態異常予防・無効パッシブ・付与時パッシブの経路、解除は第1-Aの解除処理を利用する。
相手が同じ状態異常なら期間更新せず失敗。免疫・予防でも自分の状態を維持する。複数状態は個別判定する。
既存のターン終了時の残りターン消費を維持するため、移動直後は元と同じ残りターン、ターン終了後は通常どおり1減る。
技の使用自体には既存の行動不能判定を適用する。睡眠中でも無条件に技を使える機能ではない。

## 最大HP割合自傷

技のeffect_targetはselfにする。技の追加効果スロットの順序で、発生時点の自分の最大HP×割合を切り捨ててHPを減らす。
属性相性・PD・SD・防御や軽減フィールド・HP回復倍率を通さず、既存のHP減少処理によりフォルム判定と戦闘不能判定を行う。
既存の実ダメージ依存の反動とは別の効果・イベントで扱う。

既存の自己対象追加効果と同様、技を実行できた場合は回避・属性無効・デコイでも発生する。
技自体がEN不足・行動不能・有効な攻撃対象なし等で実行されなければ発生しない。発動確率0でも発生しない。
先に反射等で自分が戦闘不能なら追加効果を実行しない。自傷で戦闘不能になった後のスロットも実行しない。
溜め技の自己対象効果は既存仕様に従い開始時に処理し、解放時に重複適用しない。

## GOEの設定

1. effect.csvを読み込み、該当する行を複製または新規作成する。
2. effect_groupを選び、回復補正はdamage_valueに倍率とturnに期間、移し替えはtarget_statにall／状態異常、自傷はdamage_valueに割合を設定する。
3. 種類に応じた説明・入力候補を表示し、固定のdamage_type、開始遅延、即時効果のturnなどは編集対象外とする。
4. 技のeffect1〜3にID、effect_target1〜3に対象、effect_chance1〜3に確率を指定する。回復補正はself／enemy、移し替えはenemy、自傷はself。
5. effectとskillを保存・CSV出力し、再読み込みする。倍率0・小数・期間・対象を保持する。

不正な倍率・期間・対象ID・技側の対象指定は共通CSV検証とGOEで拒否する。

## AI・通信・表示

HP回復予測は実戦と共通の倍率・上限・端数処理を使い、AIの技回復・吸収・自然回復評価にも反映する。
状態移し替えは同じ付与／解除処理を複製状態へ適用し、AIとプレビューで本番状態・乱数を変更しない。
割合自傷は予測のHP効果へ含め、戦闘不能・フォルム変化も評価する。
追加効果の予測は各スロット実行前のHPを参照し、移し替え後の致死自傷と、致死自傷後の未実行効果を区別する。
オフラインの個体効果一覧と通信の詳細に、回復補正の名前・残りターンを表示する。
通信では既存のサーバー正本・公開イベント・演出フレーム・再接続復元を利用し、相手のHP実数・EN実数・控え詳細・シードを追加送信しない。
特に自傷イベントの実ダメージ量は通信向け公開イベントから除外する。

## 変更ファイル・検証

- battle-core.js、battle-ai.js、data-validation.js：共通回復、移し替え、自傷、予測、設定検証。
- data/effect.csv、GO_Editor.html：11効果と編集・保存対応。
- app.js、go-ui.js：ログ・演出待機の分類。
- server/battle-adapter.mjs、server/public-event.mjs、online-battle-markup.mjs：公開状態・ログ・詳細表示。
- test/recovery-effects.test.mjs、test/editor.test.mjs：新規検証。
- docs/recovery-transfer-self-damage.md：本仕様書。

全回帰ログ：`.cache/recovery-effects/full-regression.log`。
GOEと通信表示・状態復元は自動テストで確認し、実ブラウザやスマートフォン実機の手動操作は別途。
既知の無関係な回帰失敗5件は修正せず、今回の新規失敗と区別する。

2026-12-06の最終検証結果：

- 追加55件（回復・移し替え・自傷50件、GOE5件）はすべて成功。
- 最終`node --test`：1,653件中1,648件成功、5件失敗、スキップ0。
- 既存の正式CSV 1,024戦、AI等1,481戦を含む自動対戦は成功。
- 失敗は既知のアニメーション参照2件、育成／装備CSV関連3件と一致し、新規失敗は0。
- 初回全回帰の後、追加境界確認で致死自傷と移し替えの予測順序不一致を発見・修正したため、最終コードで全回帰を再実行した。件数は最終実行のみを記載する。
- 第1-B完了時点のeffect.csvの全既存行を保持し、17列のまま11行のみ追加。第1-A・第1-Bの既存テスト・仕様書も保持。
- 実ブラウザ・スマートフォン実機の手動操作は未実施。公開サーバーの更新は実施しない。
- main上の未コミット状態で保持。Commit・Push・マージは行わない。
