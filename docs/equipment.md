# 装備品データと戦闘実装の設計条件

## CSV と GOE

equipment.csv は1装備品につき1行。2行目は日本語の項目説明。species は species.csv の正式IDを使い、複数種族は `beast|bird_beast` のように `|` で区切る。GOE は character.csv にある種族名またはIDを正式IDに解決して、戦闘前の装備可否を判定する。

individual.csv の末尾の equipment_id は1個体につき1枠で、空欄は装備なし。GOE は旧13列を装備なしとして読み込み、出力では日本語説明を含む14列に変換する。チームにおける装備の参照経路はチーム → 個体 → 装備品となる。

画像を使う場合は asset/equipment に PNG、WebP、GIF、JPEG を置く。image_id にはそのファイル名を指定する。拡張子を省くと PNG を参照する。画像欄は空欄にできる。

| 装備品 | trigger | effect | value | condition | consumable |
|---|---|---|---:|---|---|
| ハートイコライザー | `battle-start` | `en_add` | 1 | 空欄 | `FALSE` |
| 反応活性剤 | `stat-multiplier` | `sp_multiplier` | 1.5 | `self_hp_lte:1/2` | `FALSE` |
| バリアチャーム | `incoming-damage` | `conditional_damage_multiplier` | 0.75 | `attack_type:physical` | `TRUE` |
| 変温補助デバイス | `incoming-damage` | `element_damage_multiplier` | 0.5 | `element:ice` | `FALSE` |
| ムーングロウパワー | `continuous` | `regen_multiplier` | 2 | 空欄 | `FALSE` |

装備品の効果定義は geneOrderEquipment に置く。共通の発動段階と被ダメージ倍率の識別子は passive_type.csv の用語を使う。装備品の condition に分類または属性の対象を格納し、HP条件は既存のパッシブと同じ `statCondition()` で検証する。SP倍率はパッシブの `conditional_stat_multiplier` に相当し、現行10列では `sp_multiplier` で対象のSPを表す。ENの加算には `en_add` を使う。既存の `starting_en` は初期値指定であり意味が異なる。回復力倍率には `regen_multiplier` を用いる。

## 将来の戦闘状態と装備品の奪取

- 戦闘前の個体データから、各戦闘用の装備状態を初期化する。奪取・消費・発動履歴は戦闘側の状態に保持し、正式な個体データに書き戻さない。戦闘終了後は戦闘前の設定に戻る。交代やフォルムチェンジで消費済み装備は復活しない。
- 奪取する側の装備枠が空き、相手が装備を持つ場合にだけ移動できる。戦闘中の奪取では種族制限を適用しない。装備と一緒に発動履歴を移し、判定条件を初期化し直さない。
- ハートイコライザーのEN加算は戦闘開始時だけ。開始後に奪っても加算しない。
- バリアチャームは他の軽減効果と重複し、物理ダメージを一度だけ3/4に軽減する。発動で消滅した装備は奪取できない。消費して枠が空いた側は、新しい装備を奪取できる。
- 装備とパッシブの状態・使用回数を分離しつつ、能力・ダメージ・条件式など同じ計算上の接点を利用する。装備の戦闘効果は育成済みの基本能力値へ反映しない。

## 拡張の設計条件

戦闘での使用時は、1装備品に属する効果を配列で扱えるようにする。現行CSVの4項目（trigger、effect、value、condition）は1件の効果定義に対応する。複数効果が確定した段階で、装備IDをキーにした効果テーブルを追加し、既存の1効果行も同じ形式に読み込める。

将来の候補は、能力値倍率、与ダメージ・被ダメージ倍率、HP・ENの増減、状態異常・能力ランク低下の解除、能力強化と使用技固定の組み合わせ。各候補の発動順、計算順、消費の判定時点は戦闘への実装時に定義する。
