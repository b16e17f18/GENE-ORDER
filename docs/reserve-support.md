# 第5-B工程：控えへの支援

## 対象とCSV設定

既存effectの対象範囲を拡張する。新しいeffect_group・正式技・個別効果ID・CSV列は追加しない。

| effect_targetN | 対象 |
|---|---|
| self | 従来どおり使用者 |
| enemy | 従来どおり相手の場の個体 |
| self_reserves | 使用者側の生存控え全員 |
| self_team | 場の使用者と生存控え全員 |

対象は現在HPが正で、戦闘不能ではない個体だけ。控えを選ぶ操作や復活、相手の控えへの妨害は追加しない。場の使用者を先に、控えはチーム内の順番で処理する。対象なしは安全な不発。

対応する既存効果：

| 種類 | effect_group等 | 既存effect_idの例 |
|---|---|---|
| 最大HP割合回復 | heal / percent_maxhp / hp | bf_heal_half |
| 固定HP回復 | heal / fixed_hp / hp | heal_hp1、heal_hp2、heal_hp3 |
| EN増減 | heal / none / en | bf_heal_en、en_down1、en_down2 |
| 現在EN固定 | en_set | en_set（既存定義は0） |
| 全状態異常解除 | status_cure / all | status_cure_all |
| 個別状態異常解除 | status_cure / 状態異常ID | status_cure_poison、status_cure_burn、status_cure_paralysis、status_cure_frostbite、status_cure_sleep |

吸収・反動・変身・状態移し替え・ランク操作・持続回復補正・自然EN回復量補正等には新対象を使用できない。未対応の組み合わせ、不明な対象名は共通検証でエラーにする。

例（effect1〜3のどの枠でも指定可能）：

```text
effect1=bf_heal_half
effect_target1=self_reserves
effect_chance1=100
effect2=bf_heal_en
effect_target2=self_team
effect_chance2=100
effect3=status_cure_all
effect_target3=self_team
effect_chance3=100
```

既存効果の性能値や正式な技の割り当ては変更しない。新しいEN固定値等を作る場合はGOEで既存効果を複製して別IDで設定できる。

## 処理・互換性

技の使用成立・コスト支払・追加効果の順番は既存どおり。各effect枠を順番に処理し、各対象のHP回復量・EN変化・解除した状態異常を別々に記録する。

HP回復は各個体の現在最大HP、既存の切り捨て、回復量補正・最大HP制限を使用する。ENは各個体の現在値を増減／固定し、既存の0〜上限に収める。状態異常は既存の即時解除処理を使用する。支援によって交代・登場パッシブ・設置効果は発動しない。

交代時にENは初期化されない。補給したENを保持して登場し、その後は登場時パッシブ、第5-Aの設置効果、既存のターン末自然回復を通常どおり処理する。

回復技を封じるheal_blockは既存の「直接HP回復を含む変化技」の判定を維持するため、該当する控え回復技も使用できない。攻撃技の友好的追加効果は既存のself向け効果と同じく、相手の回避・無効・撃破とは独立して適用する。使用者が反射等で倒れた場合は適用しない。溜め技ではself向け効果と同じく開始時に処理し、解放時は重複適用しない。

確率判定はeffectの1枠につき1回だけ行い、成功時に生存対象全員へ適用する。対象が存在しない場合は乱数を消費しない。HP上限・回復量補正・状態異常の有無などは対象ごとに判定する。控えへの支援では新規フォルム条件を判定せず、次回登場時の実際の状態から判定する。既存のへんしん・獲得済みフォルムの維持／解除仕様は変更しない。

## GOE・AI・情報公開

Skillタブのeffect_target1〜3へ2つの対象を追加。対応するeffect選択時だけ新しい候補を提示し、effectを変更すると候補を更新する。保存・CSV出力・再読み込みを維持し、旧self/enemyのCSVを変更しない。

AIは自分の控えのHP不足・EN不足・解除できる状態異常と、対象不在／効果なしを評価する。各枠の共通予測を使用し、実際のチーム・履歴・乱数を変更しない。相手の控えは新たに参照しない。

通信対戦はサーバーが正本。本人には各控えの支援結果ログとownTeamの確定状態を送信する。相手には控えの名前・人数・効果量・解除した状態異常を送らず、控えに対する個別イベントと対応するフレームを丸ごと除く。場の使用者への支援は既存の公開情報の範囲で通知する。オフラインのログも相手控えの個別情報を隠す。

再接続では既存の本人向け確定状態を復元し、控え支援を再実行しない。

## 開発範囲・検証

第1-A〜第5-Aの変更を保持し、main上の未コミット状態で作業する。コミット・Push・マージは行わない。今回の対象は第5-Bだけ。Skill拡張全体のゴールは第5-Cまでで、第6工程は保留。

変更対象：battle-core.js、battle-ai.js、data-validation.js、app.js、GO_Editor.html、server/battle-adapter.mjs、server/public-event.mjs、test/team-support.test.mjs、test/editor.test.mjs、test/online-reconnect.test.mjs、本書。正式CSV・画像・キャラクター性能は変更しない。

2026-12-11 最終検証：関連149件成功（控え支援45件＋GOE104件）。今回追加した48件（支援45件・GOE2件・通信再接続1件）は全て成功。全回帰 `node --test` は2,226件、成功2,212件、失敗14件、スキップ0件。14件は第5-B変更前のコードでも再現し、失敗名の集合が一致、新規回帰失敗は0件。

既存2,505戦を全回帰内で実施し、例外・不正行動は0件。合計33戦が既存の検証用ターン上限に到達（正式CSVの1,024戦中2戦、AI対AIの1,024戦中30戦、再現9戦中1戦）。残る2,472戦は勝敗確定まで終了。全戦の勝敗確定までの完走とは扱わない。

正式skill/effect/passive/battle_effect CSVは第5-B開始時のコピーとバイト単位で一致。GOEはDOM操作・CSV保存／再読み込みを自動検証。Edge／Chromeでの手動操作・画面確認は今回未実施（Playwright未導入）。既存14件のデータ・旧期待値等の課題は別工程とする。
