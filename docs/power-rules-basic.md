# 技システム拡張 第2-A工程：基本威力補正

main上で第1-A〜Cの既存変更を保持する。既存技・キャラクター・パッシブの性能と既存威力表は変更しない。
正式な新技は追加しない。power_rule.csvは従来の5列のまま使用する。

## 参照条件

| power_rule_group | 参照値 | 単位・範囲 |
|---|---|---|
| bf_hp_exact_1（既存） | 自分のHPがちょうど1 | 0 / 1 |
| target_status（既存） | 相手に状態異常がある | 0 / 1 |
| en_value（既存） | 自分の現在EN | 0〜7 |
| speed_advantage（既存） | 自分の実効SP÷相手の実効SP | 百分率 |
| self_status | 自分に状態異常がある | 0 / 1 |
| self_status_poison / target_status_poison | 自分／相手の毒 | 0 / 1 |
| self_status_burn / target_status_burn | 自分／相手の火やられ | 0 / 1 |
| self_status_paralysis / target_status_paralysis | 自分／相手の麻痺 | 0 / 1 |
| self_status_frostbite / target_status_frostbite | 自分／相手の氷やられ | 0 / 1 |
| self_status_sleep / target_status_sleep | 自分／相手の睡眠 | 0 / 1 |
| self_hp_percent / target_hp_percent | 現在HP÷現在最大HP×100 | 0〜100、端数を維持 |
| target_en_value | 相手の現在EN | 0〜7 |
| target_speed_advantage | 相手の実効SP÷自分の実効SP | 百分率 |
| self_positive_stages / target_positive_stages | 正の能力ランク合計 | 0〜30 |
| self_negative_stages / target_negative_stages | 負の能力ランクの絶対値合計 | 0〜30 |

既存4種類＋新規19種類で計23種類。
対象能力はPA・PD・SA・SD・SP。正負のランクを相殺しない。
状態異常は現在有効なものを判定し、締め付け・EN補正・フィールドは含めない。
HPはフォルム変更後の現在最大HP、SPは既存speed_advantageと同じ能力ランク・状態異常・パッシブ・フィールド補正を使う。

## 5列CSVと独立した倍率表

```
power_rule_id,power_rule_group,min_ratio,max_ratio,power_multiplier
example_self_status_0,self_status,0,0,1
example_self_status_1,self_status,1,1,1.5
example_low_hp,self_hp_percent__my_curve,0,50,2
example_other_hp,self_hp_percent__my_curve,50,,1
```

同じ条件で複数の倍率表を作る場合、`参照条件ID__任意名`を使用する。任意名は小文字英数字・snake_case。
例のmy_curveは自分HP50%未満で2倍、50%以上で通常。技のpower_ruleにはself_hp_percent__my_curveを設定する。
power_rule_idは条件行のID、power_rule_groupは技が参照する倍率表のIDであり、別の役割を持つ。
既存グループ名はそのまま有効。追加列・補助CSV・特定skill_idへの依存はない。

新規19グループに2行ずつ、合計38行の設定例を追加した。状態異常では0=1倍／1=1.5倍、HPでは50%未満=1.5倍／以上=1倍、相手ENでは4未満=1倍／以上=1.5倍、逆SPでは100%未満=1倍／以上=1.5倍、ランク合計では0=1倍／1以上=1.5倍。いずれも既存技に割り当てない。

## 計算と検証

参照値取得はbattle-core.jsのpowerReferenceValue、範囲選択・検証・丸めはdata-validation.jsのgeneOrderPowerRulesに分離する。
通常実行は技発動時、EN消費直前に現在状態を参照する。先行行動でHP・EN・状態異常・ランクが変わればその値を使う。
溜め技は従来の開始時威力確定・解放時の予約威力利用を維持する。
下限を含み上限を含まない。上下限が同じなら完全一致。上限空欄は無限大。
既存と同じMath.roundによる威力丸めとpower_capを維持し、フィールド・パッシブ・次回威力補正の適用順序は変えない。
該当する行がない場合は従来どおり例外とし、技の使用可否検査では条件の網羅不足を検出する。
負の下限、逆転範囲、不正数値、0以下の倍率、未知参照、区間の重複、区間内の完全一致点の重複などを拒否する。
連続値は境界と各区間、離散値は全候補を検査する。SP比率は0から無限大、HPは0〜100を網羅する。

## GOE

1. power_rule.csvとskill.csvを読み込み、power_rule編集タブを選択する。
2. 新規行を作り、参照条件を選び、グループID・下限・上限・倍率を入力する。条件行は追加・複製・編集・削除できる。
3. 別の倍率表を作るときは「グループ全体を複製」。全区間と新しい一意IDを作り、技の設定は変更しない。
4. 使用中グループのID変更は「グループID変更・技参照を更新」を使用する。全条件行とskill.power_ruleを更新するため両CSVを出力する。
5. 使用中グループの全削除・最後の条件行の削除は禁止する。skill.csv未読込時も保護する。条件行IDは技から直接参照されないため、重複のないIDへ変更できる。
6. 行登録時は値・重複を検査し、範囲編集中の不足は許容する。整合性チェックとCSV出力時には全参照値の網羅を検査し、不正な表の出力を止める。
7. 技編集のpower_ruleからグループを選択する。保存・CSV出力・再読み込みで全5列と空欄上限を保持する。
8. 「条件倍率の威力プレビュー」で基本威力・参照値・任意の威力上限を入力する。範囲選択・丸め・上限は実戦と同じ共通処理。対戦相手・属性・フィールド・パッシブ等の戦闘補正はこの単体プレビューの対象外。

## AIと非公開情報

サーバーは正式状態を使い、通常戦闘と同じエンジンで確定する。通信に新しい秘密情報は追加しない。
AIの公開観測には相手のEN実数をコピーせず、0〜7の可能範囲を保持する。数値energyの代理値7は脅威上限であり実数ではない。
相手HPは公開ゲージから分かる区間で扱い、同じゲージ表示内の実HPの違いで新しい威力予測を変えない。
不明値の候補と表の境界から威力・ダメージの上下限を求め、自分の攻撃は下限、相手からの脅威は上限として保守的に評価する（ユーザー承認済み）。
公開情報だけでは一点の正確な予測はできないため、これは実戦計算の不一致ではなく、情報不足を表す範囲予測となる。
実数を使える正式状態での予測は実戦と一致し、AI予測で実戦状態・戦闘乱数を変更しない。
powerReferenceOverrideや観測用knowledge、予測範囲を通信クライアントへ送信しない。再接続も既存の公開情報フィルターを使う。
CSV・エンジンのハッシュは従来どおり比較し、公開時にはクライアントと通信サーバーの版をそろえる。

## 変更ファイル・検証

- battle-core.js、data-validation.js：参照値・範囲選択・共通プレビュー・設定検証。
- battle-ai.js：公開情報による不明値の範囲予測・保守的評価。
- data/power_rule.csv：既存行を維持して設定例38行を追加。
- GO_Editor.html：編集・複製・参照保護・プレビュー。
- test/power-rules.test.mjs、test/editor.test.mjs：新規検証。
- docs/power-rules-basic.md：本仕様書。

全回帰ログ：`.cache/power-rules/full-regression.log`。
第2-B以降の履歴・経過ターン・戦闘不能数・交代履歴・参照能力変更・補正無視には着手しない。
main上の未コミット状態で保持し、Commit・Push・マージ・公開サーバーの更新は行わない。

2026-12-06の検証結果：

- 新規44件（威力条件・AI・通信37件、GOE7件）はすべて成功。
- 大規模対戦を除いた関連440件成功。その後、GOE描画の追加確認も成功。
- 最終`node --test`：1,697件中1,692件成功・5件失敗・スキップ0。
- 正式CSVの1,024戦とAI等1,481戦を含む既存自動対戦は成功。
- 失敗は既知のアニメーション参照2件、育成／装備CSV関連3件と一致し、新規失敗は0。
- 既存power_rule.csvの全行を維持して38行のみ追加し、既存skill等への割り当て・性能値は変更しない。
- GOEの編集・参照保護・プレビューは自動検証。実ブラウザ・スマートフォン実機の手動操作は未実施。
- 作業開始後、別操作でmagic_smoke02.png／magic_smoke03.pngとanimation.csvの2定義が追加されたことを検出。こちらでは変更せず保持した。更新時刻はいずれも最終全回帰の開始前で、上記検証結果に含まれる。第2-Aの変更ファイルとは区別する。
