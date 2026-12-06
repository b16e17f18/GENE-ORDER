# 技システム拡張 第3-A工程：ダメージの参照能力

## CSV設定

skill.csvの既存attack_statを維持し、attack_stat_sourceとdefense_statの任意列に対応する。
正式技の割り当て・性能変更は行わない。現在のユーザー編集中CSVは既存の列形式を保持し、GOEで編集すると不足している任意列を空欄で追加する。
3項目とも任意列であり、列自体がない旧CSVも読み込める。

| 項目 | 設定値 | 空欄・列なしの既定値 |
|---|---|---|
| attack_stat | phy_atk / phy_def / sp_atk / sp_def / speed | 物理=phy_atk、特殊=sp_atk |
| attack_stat_source | self / enemy | self（技の使用者） |
| defense_stat | phy_atk / phy_def / sp_atk / sp_def / speed | 物理=相手phy_def、特殊=相手sp_def |

defense_statは常に攻撃対象の能力を参照する。防御参照元の自由化、HP参照、能力ランク・状態異常補正の無視は今回の対象外。
任意能力の指定は攻撃技で使用する。変化技にattack_statやdefense_stat、enemy参照を設定すると検証エラーにする。
変化技のattack_stat_source=selfは既定値として許容するが、ダメージ計算は行わない。
未定義のID、短縮名pa/sa等、noneは能力指定として受け付けない。

設定例（skill.csvの関連列の抜粋。既存技には自動で割り当てない）：

```csv
attack_type,attack_stat,attack_stat_source,defense_stat
physical,,,
physical,phy_def,self,
physical,phy_atk,enemy,
special,sp_atk,self,phy_def
special,speed,enemy,phy_atk
```

## 補正の適用仕様

承認済み仕様に従い、選んだ能力の所有者に適用される実効値を使う。

- self参照なら自分、enemy参照なら相手の該当能力の基礎値・能力ランク・状態異常・能力倍率パッシブを参照する。条件付きパッシブの対戦相手も、その所有者から見た相手とする。
- 火やられは参照するPA、氷やられはSA、麻痺はSPに作用する。物理攻撃だから一律に火やられを適用する方式にはしない。例えばPD参照の物理攻撃に、使用者のPA低下補正は掛からない。
- 防御値も指定した相手の能力の実効値。フォルム、へんしん、戦闘中の既存能力交換補正を既存effectiveStatで再計算する。能力値を書き換えて計算しない。
- 既存attack_stat=speedとの互換性を維持し、追い風の行動順専用のSP倍率は攻撃・防御の参照能力へ追加しない。SP比率power_ruleと行動順の追い風処理は変更しない。
- attack_typeは参照能力と独立。物理・特殊の壁、分類別被ダメージ倍率、その他の分類判定は引き続きattack_typeに従う。
- 属性一致、技の属性、属性威力パッシブ、威力ルールは技の使用者を基準にする。enemyの能力を借りても、相手の属性一致や属性威力パッシブを借りない。
- 属性相性、属性無効、フィールド、デコイ、吸収・反射、端数処理とダメージ計算順序を維持する。
- 借りた能力倍率パッシブの発動ログ・使用履歴は所有者に記録する。同じ相手の同一パッシブが攻撃・防御参照の両方に使われるとき、実効値は両方で計算するがログ・発動記録を二重にしない。
- 溜め技は既存の威力予約を維持する。参照能力自体は従来どおり解放時の現在値を使う。

既定値と検証はdata-validation.jsのgeneOrderDamageReferences、実効能力とダメージ計算はbattle-core.jsを共用する。
既存modifiers.attackStat入力にも対応する。能力ランク補正倍率そのものは変更しない。

## GOE

1. skill.csvを読み込み、技の編集画面を開く。
2. attack_statで攻撃能力、attack_stat_sourceで自分／相手、defense_statで防御能力を選ぶ。空欄の候補に既定動作を表示する。
3. 入力欄の説明で既定値と補正の所有者を確認する。
4. 保存・CSV出力・再読み込みする。旧CSVを編集すると不足している任意列だけを空欄で追加する。未編集CSVのそのままの入出力も維持する。
5. 不正な能力ID・参照元・変化技への能力指定は保存前の検証エラーにする。

GOEのデザイン、戦闘画面の配置や操作は変更しない。

## AI・通信

AI、実戦、プレビュー、Node.jsサーバーは同じダメージ計算を使う。
AIは既存の公開情報による観測を利用し、今回のために相手の非公開情報を追加取得しない。
通信対戦の判定権限はサーバーに保持する。参照値や相手の能力実数を公開パケットに追加しない。
再接続は既存のサーバー状態・受信者別公開フィルターを再利用する。
クライアントが行動送信に能力値や参照設定を混入させても拒否する。

CSV・エンジンのハッシュは既存の仕組みで変わるため、公開利用時はクライアントと通信サーバーを同じ版へ更新する必要がある。今回、デプロイやGitHubへの反映は行わない。

## 既存テストの整理と残るデータ課題

第1-C効果と第2-A条件の「正式技では未使用」という2テストを更新した。検証中の正式技追加で同じ前提不一致が出た第1-A・第1-Bの2テストも同じ方針で更新した。
定義・既存5列・範囲・倍率計算を維持して確認し、正式技の参照先・確率・対象を検証する。
未定義曲線の技が使用不可になることも検証し、単純に検証を削除しない。
列末尾を前提とした旧attack_stat異常値テストは、カラム名で値を書き換える方式にした。同じ診断・使用不可の確認を維持する。

ユーザー編集中の未定義曲線は登録しない：self_status__double、target_speed_advantage__heavy、target_positive_stages__punish、target_en_value__overload、turns_since_entry__late、self_fainted_count__revenge、turns_since_entry__first、consecutive_uses__slash。
既知の画像パス・育成・装備データに関する失敗は今回修正しない。
skill_150のeffect2=self_damage_25 / effect_target2=enemyは、自分専用の割合自傷効果の契約と一致しない。説明文は相手への割合ダメージを意図しているため、対象をselfへ変えて性能を変更することも、新たな敵対象ダメージ機能を追加することも行わない。現在は使用不可と診断される。

## 検証

test/damage-references.test.mjsで全能力・両参照元・両攻撃分類、補正、フォルム・へんしん、AI、通信公開フィルターと復元を検証する。
test/editor.test.mjsで入力項目・既定値・不正値・旧列互換・CSV往復を、test/data.test.mjsでロード・診断・旧CSVの正規化結果一致を検証する。

2026-12-06の検証結果：

- 新規74件はすべて成功。参照能力・AI・通信66件、GOE5件、CSVロード・診断3件。
- 全テスト`node --test`を一度実行し、新規テスト内にあった新列の存在前提を検出した。BOM付き旧CSVから検証データを作り、新列をGOE編集時に追加する実際の手順をテストにも適用して修正した。戦闘コードの修正は不要だった。
- テスト修正後は大規模対戦3件を省いた回帰を実行：1,812件中1,806成功・6失敗。省いた3件は同じ戦闘コード・データで全実行時に成功済み。両実行を合わせて1,815件を確認し、1,809成功・6失敗。
- 6失敗は既知5テスト（画像URLのローカル読込、正式CSV参照、旧育成・装備列／件数の3テスト）と、skill_150の対象不整合を検出する回復効果の参照検証1件。今回の実装による新規回帰失敗は確認されていない。旧「未使用」条件を復活させたり、不正対象の検証を外して成功扱いにしたりしない。
- 正式CSVの未定義曲線8種類による11参照エラーは、今回のコード変更前に現在CSVを組み合わせても完全に同じ診断となることを確認した。
- 既存2,505戦は例外・不正操作0、2,440戦完了・65戦は既存ターン上限で打ち切り。フォルム検証2,000戦も例外・不正操作0、1,998戦完了・2戦上限打ち切り。全戦勝敗確定と誤認しないこと。
- GOEの操作・ヘルプ表示・CSV往復は自動検証。実ブラウザ・スマートフォン実機の手動検証は未実施。
- ログ：`.cache/damage-references/full-regression.log`、`.cache/damage-references/final-regression.log`。

## 変更ファイル・保持状況

- battle-core.js：参照元・能力の選択、既存実効能力計算の再利用、パッシブ所有者のログ・二重記録防止。
- data-validation.js：共通の既定値・参照条件・入力検証。
- app.js：任意列の正規化。
- GO_Editor.html：任意列の追加・入力候補・説明・検証・旧CSV互換。作業中のユーザー操作により、この部分はコミット9dd3c13に含まれている。
- test/damage-references.test.mjs、test/data.test.mjs、test/editor.test.mjs：新規機能・旧CSV・公開フィルターの検証。
- test/power-rules.test.mjs、test/recovery-effects.test.mjs、test/instant-effects.test.mjs、test/protection-effects.test.mjs：旧未使用前提を参照・倍率・設定の検証へ更新。
- docs/damage-references.md：本仕様書。

main上で作業し、こちらからCommit・Push・マージは行わない。
ユーザーによるGOE・素材・animation.csv・skill.csvの更新とコミットを保持した。現在のskill.csvの未コミット3行の性能・説明・効果設定変更はユーザー編集であり、今回こちらが書き換えたものではない。
