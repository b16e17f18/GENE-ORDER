# 技システム拡張 第1-A工程：即時個体効果

第1-B工程で任意列`change_source`が末尾に追加された。以下の第1-A効果は変更せず、旧16列CSVも読み込める。
現行GOEは旧16列を読み込む際に空欄列を補って17列で出力する。詳細は[予防・防止](protection-effects.md)を参照。

`effect.csv`の既存16列を使用する。正式技・キャラクターへの割り当ては行わない。
通常・ランダム・通信対戦は同じ戦闘エンジンを使用し、通信対戦ではサーバーを正本とする。

## 定義と設定例

| effect_id | effect_group | target_stat | damage_value | 用途 |
|---|---|---|---|---|
| status_cure_all | status_cure | all | 0 | 全状態異常を解除 |
| status_cure_poison | status_cure | poison | 0 | 毒だけ解除 |
| status_cure_burn | status_cure | burn | 0 | 火やられだけ解除 |
| status_cure_paralysis | status_cure | paralysis | 0 | 麻痺だけ解除 |
| status_cure_frostbite | status_cure | frostbite | 0 | 氷やられだけ解除 |
| status_cure_sleep | status_cure | sleep | 0 | 睡眠だけ解除 |
| clear_buff（既存） | clear_buff | none / all / 能力ID | 0 | 正のランクだけ0にする |
| clear_debuff | clear_debuff | all / 能力ID | 0 | 負のランクだけ0にする |
| clear_stat_stages | clear_stat_stages | all / 能力ID | 0 | 正負両方を0にする |
| en_set | en_set | en | 0〜7の整数 | 現在ENを指定値に設定。登録済みの初期値は0 |

上記の新規効果は`damage_type=none`、`turn=0`、`can_move=TRUE`。
能力IDは`phy_atk`（PA）、`phy_def`（PD）、`sp_atk`（SA）、`sp_def`（SD）、`speed`（SP）。
旧`clear_buff`の`target_stat=none`／空欄は従来どおり全能力の正ランクを解除する。
個別能力を解除する効果は、既存行を複製して新しいIDと対象能力を指定して作成する。
新しい状態異常が定義された場合も、その状態異常IDを解除対象に指定できる。

## GOE

1. `effect.csv`と`skill.csv`を読み込み、effectタブで新規作成または複製する。
2. 効果種類を`effect_group`で指定する。選択時に即時効果用の値と対象の初期値が入る。
3. `target_stat`の候補から状態異常ID／能力ID／allを指定する。EN固定ではenを使用し、`damage_value`に設定後のENを指定する。
4. 効果種類に応じた説明を表示する。即時効果の`damage_type`と`turn`、EN固定以外の`damage_value`は固定入力とする。
5. 保存後、技の`effect1`〜`effect3`にID、対応する`effect_target1`〜`effect_target3`にself／enemy、`effect_chance1`〜`effect_chance3`に0〜100を設定する。
6. 変更したeffect／skill CSVを書き出す。再読み込みで対象・値・確率が維持される。

存在しない状態異常ID、能力以外のランク解除対象、範囲外・小数のEN、0以外の持続時間は検証エラーにする。
既存CSVの列追加・列順変更は不要。

## 戦闘・予測

- 状態異常は`statuses`から指定IDを除去する。全解除も締め付け、フィールド、EN補正、耐性DOWN、能力ランクには触れない。
- 解除対象がなければ状態を変更せず、解除イベントも出さない。状態異常の能力補正・行動不能判定は現在のstatusesを読むため、解除後は適用されない。
- 治療技そのものを使用できるかは既存の行動不能判定に従う。睡眠中の個体が無条件に自己治療できる機能ではない。
- 能力ランク解除は`setStage(..., 0)`による直接設定。変動反転・能力低下無効・能力変動時パッシブを発動させない。基礎能力・状態異常・倍率補正は維持する。
- EN固定はEN増減・吸収とは異なるイベントで通知する。技のEN支払い後に設定し、その後の自然回復は既存のターン終了順序に従う。
- 相手のENが固定によって減った場合も、予約済みの技を実行する直前の既存EN再検査を利用する。
- 対象・発動確率・デコイ・回避・属性無効・変化技無効・溜め技の開始／解放は既存の追加効果ルールに従う。新しい乱数抽選は追加しない。
- 実戦・プレビュー・AIは`previewInstantEffect`の純粋な状態投影を共通利用する。プレビュー・AI評価で実戦状態や乱数を変更しない。
- 通信イベントは既存の公開情報フィルターを通し、EN固定の内部イベントにある実数や差分を相手向けログへ追加しない。状態変化は既存の公開状態・演出フレーム・再接続復元に反映する。

## 検証

関連テスト：`test/instant-effects.test.mjs`、`test/editor.test.mjs`。
状態異常・睡眠・能力反転・EN・通信関連の既存テストも回帰対象とする。
2026-12-05検証結果：

- 追加した68テスト（即時効果62、GOE6）はすべて成功。
- `node --test`を自動対戦込みで1回実行：1,496件中1,491件成功、5件失敗、スキップ0。
- 正式CSVの1,024戦とAI等の1,481戦を含む既存自動対戦テストは成功。
- 失敗5件だけを、作業ツリーを変更せずHEAD版のソース・effect.csvを読み込ませて再検証し、同じ失敗を確認。今回の変更による新規失敗は0。
- 既存失敗：`attack_spear01_large`のアニメーション定義参照に関連するデータテスト2件、育成／装備のCSV列移行・期待値に関するテスト3件。本工程では修正しない。
- サーバー共通エンジンでの効果実行、公開イベント・フレーム、再接続復元、秘匿値の除外を新規テストで確認。既存再接続テスト17件も成功。
- GOEの入力候補・固定入力・説明・作成・複製・編集・CSV保存と再読み込みを自動検証。実ブラウザでの手動操作は未実施。
- 既存のeffect行・空欄・値は維持し、新規9行のみ追加。技・キャラクター・個別パッシブ・画像は変更しない。

全回帰ログ：`.cache/instant-effects/full-regression.log`。
既存失敗のHEAD比較ログ：`.cache/instant-effects/head-baseline.log`。
main上の未コミット状態で保持し、コミット・Push・マージは行わない。
