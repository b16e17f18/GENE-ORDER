# 技システム拡張 第1-B工程：状態異常予防・能力変化防止

## CSV定義

既存のeffect.csv末尾に任意列`change_source`を追加する。旧16列CSVもエンジンで読める。
GOEは旧16列を読み込むと末尾に空欄列を補い、既存16列の値を維持して17列で出力する。
空欄の`change_source`は`both`として扱う。新しい正式技・キャラクターへの割り当ては行わない。

| effect_id | effect_group | target_stat | damage_value | turn | change_source |
|---|---|---|---|---|---|
| status_prevent_all | status_prevention | all | 0 | 3 | 空欄 |
| status_prevent_poison | status_prevention | poison | 0 | 3 | 空欄 |
| status_prevent_burn | status_prevention | burn | 0 | 3 | 空欄 |
| status_prevent_paralysis | status_prevention | paralysis | 0 | 3 | 空欄 |
| status_prevent_frostbite | status_prevention | frostbite | 0 | 3 | 空欄 |
| status_prevent_sleep | status_prevention | sleep | 0 | 3 | 空欄 |
| stat_protect_down | stat_stage_protection | all | -1 | 3 | both |
| stat_protect_up | stat_stage_protection | all | 1 | 3 | both |
| stat_protect_all | stat_stage_protection | all | 0 | 3 | both |

共通：`damage_type=none`、`can_move=TRUE`、`start_delay=0`。持続は`turn`で1以上の整数を指定する。
初期定義の3ターンは編集可能であり、コードに固定しない。

能力防止は`target_stat=all`または`phy_atk`（PA）、`phy_def`（PD）、`sp_atk`（SA）、`sp_def`（SD）、`speed`（SP）。
`damage_value=-1`は低下のみ、`1`は上昇のみ、`0`は両方を防ぐ。
`change_source=self`は自分由来、`enemy`は相手由来、`both`／空欄は両方。
たとえば「相手由来のPD低下を5ターン防ぐ」は、stat_stage_protection / phy_def / -1 / turn=5 / change_source=enemy。
個別設定の効果を追加する場合は既存行を複製して異なるeffect_idを付ける。

## 戦闘仕様

- 個体の`timedEffects`で保持し、状態異常とは別枠。付与時から有効で、付与ターンを持続に含める。
- 同じeffect_idの再付与は残り期間をCSVのturnに更新し、重複しない。異なるIDは共存できる。
- 通常・特殊交代で解除し、パワーリレーにも引き継がない。既存の交代時一時効果クリア処理を利用する。
- 状態異常予防は、既存の状態異常無効パッシブの判定後、同じ状態異常付与入口で判定する。技／被弾時パッシブなど付与元を問わない。
- 既存の状態異常は解除しない。能力補正、行動不能、継続ダメージ、残りターン消費は維持する。既存の免疫判定と同様に、再付与による期間更新も予防する。
- 締め付け・EN妨害・耐性DOWN等は状態異常予防の対象外。状態異常全解除やフィールド解除で予防・防止は消えない。
- 能力変動は「反転パッシブ→既存の能力低下無効→一時防止→上下限」の順で判定する。由来は能力変化の発生元と対象を区別して判定する。
- 既存の能力ランクはそのまま保持する。第1-A工程の正／負／全ランク解除、直接設定、直接反転は防止しない。
- パッシブによる倍率、状態異常のPA等の倍率は能力ランク変動ではないため防止しない。
- 追加効果の命中・回避・デコイ・変化技無効・確率等の入口は既存仕様を維持し、新しい乱数抽選は追加しない。

## GOE

1. effect.csvを読み込み、新規作成または予防／防止の行を複製する。
2. `effect_group`でstatus_preventionまたはstat_stage_protectionを選ぶ。
3. `target_stat`の候補で状態異常／能力／allを設定し、`turn`に持続期間を入力する。
4. 能力防止は`damage_value`の候補で方向、`change_source`の候補で由来を選ぶ。
5. 種類に応じた説明を表示する。damage_typeと開始遅延は固定入力とし、状態異常予防の方向・由来は編集対象外とする。
6. skill.csvのeffect1〜3にID、effect_target1〜3にself／enemy、effect_chance1〜3に確率を指定する。
7. effect／skillを保存・CSV出力し、再読み込みする。旧CSVの由来空欄も維持できる。

不明な状態異常ID、HP等の能力対象、不正な方向・由来、0／小数の持続、開始遅延は検証で拒否する。

## AI・画面・通信

予防／防止の設置予測、状態異常付与判定、能力変動の予測は正式エンジンの共通処理を利用する。
AIは同じ技の先行効果で設置される防止も後続の能力変化評価に反映する。予測で実戦状態・乱数を変更しない。
オフラインでは既存の個体効果一覧、通信では自分／相手の詳細に効果名と残りターンを表示する。
サーバーの公開状態には必要なid／name／turnsのみ追加し、相手HP実数・EN実数・控えの詳細・シードを追加送信しない。
演出フレーム・再接続復元は同じ公開情報フィルターを通す。公開時にはクライアントと通信サーバーを同じCSV・エンジン版にそろえる。

## 検証

変更ファイル：

- battle-core.js、battle-ai.js、data-validation.js：予防・防止の共通処理、予測、検証。
- app.js、data/effect.csv：任意列の読み込み、ログ、新規9効果。
- GO_Editor.html：設定候補、説明、入力制御、旧16列移行。
- server/battle-adapter.mjs、server/public-event.mjs、online-battle-markup.mjs：公開状態・ログ・詳細表示。
- test/protection-effects.test.mjs、test/editor.test.mjs、test/instant-effects.test.mjs：新規検証、17列への期待値追従。
- docs/protection-effects.md、docs/instant-effects.md：仕様と互換性の記録。

関連テスト：test/protection-effects.test.mjs、test/editor.test.mjs、test/instant-effects.test.mjs、test/stage-inversion.test.mjs、test/status.test.mjs、通信関連テスト。
GOEの作成・複製・編集・出力／再読み込み、旧16列移行、サーバー確定ターン・停止／復元・表示・秘匿情報も自動検証する。
全回帰結果は完了報告と下記ログに記録する。既知の無関係な失敗は修正しない。

全回帰ログ：`.cache/protection-effects/full-regression.log`。

2026-12-06検証結果：関連366件成功。追加102件（予防・防止97件、GOE5件）はすべて成功。
`node --test`を自動対戦込みで1回実行し、1,598件中1,593件成功・5件失敗・スキップ0。
正式CSVの1,024戦、AI等の1,481戦を含む既存自動対戦は成功。
失敗は既知のアニメーション参照関連2件、育成／装備CSV関連3件と一致し、新規失敗は0。
既存テストの列数期待は17列へ追従し、別途旧16列の全値保持・保存／再読み込みを検証するテストを追加した。
GOE・通信表示は自動テストで検証し、実ブラウザ・スマートフォン実機の手動操作は未実施。
main上の未コミット状態で保持。Commit・Push・マージ・公開サーバーの更新は行わない。
