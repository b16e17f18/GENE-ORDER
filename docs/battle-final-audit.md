# 戦闘システム最終総点検（2026-12-12）

対象：main（開始時4f256ce）。コミット・Push・マージ・VS6実装は行わない。正式CSV・素材・戦闘／通信／AIコードは変更しない。

## 既存失敗の処置

| 対象 | 原因と修正 |
|---|---|
| PD低下無効 | passive_010は現在は風無効。PD低下無効を明示した独立fixtureで元の検証を維持 |
| 正式技の旧ダメージ式 | skill_157が相手PA参照へ設定済み。所有者・防御参照を正式設定から検証。P-1の既存失敗1件はこのケースで、従来14件に含まれる |
| アニメーション | URLエンコードされたパス、PNG限定判定、完全一致寸法、skill_038の旧repeat_count前提を修正。PNG／WebPを実形式で読み、全フレームの境界と既存の余白許容仕様を検証 |
| 旧K-12未設定前提：技一覧 | 正式CSVの技枠を保持することを検証 |
| CSV診断 | 未定義power_ruleが0件という旧前提を修正。欠けた参照の診断と使用不可、異常値注入の検出を維持 |
| 攻撃能力CSVの再読み込み | attack_statが行末という旧正規表現を列名指定へ変更 |
| 旧K-12未設定前提：UI | 未設定の独立fixtureで選択拒否を検証 |
| 旧仮キャラクター前提：ランダム選出 | 現在は設定済みのcharacter_045を未設定fixtureへ置換。抽選前の拒否を維持 |
| 旧K-12未設定前提：編成 | 現在の正式枠と一致すること、明示的未設定fixtureは除外されることを検証 |
| 旧技CSV互換性 | 特殊参照を設定済みの正式データと列削除後を同一視せず、既定値の対照データと旧形式を比較。正式な明示参照も別に保持確認 |
| 旧13列個体CSV | 変動する正式ヘッダーから再度列を削除する誤りを固定した旧形式fixtureへ変更 |
| 育成CSV保存 | 13→14列への既存移行を認識し、元の全セル・説明・改行・空のデータの保持を検証 |
| 習得技 | 独立編集済みlearnsetを通常技枠の初期シードと同一視しない。参照・正の段階・重複・段階別取得・フォーム技の非混入を維持 |
| 個体・チーム編集 | 実CSVが空という旧前提を除き、編集fixtureだけ空で開始して登録・参照保護を検証 |

別途、P-1後に残っていた「タイプ数41固定」4件（data／priority／stage-inversion／super-adaptation）を発見。正式に登録されたID一覧との完全一致で検証する形に修正した。

GOEの実装不具合：旧power_rule名hp_exact_1を正常な参照として扱わず、canonicalなbf_hp_exact_1への削除・変更保護にも漏れがあった。共通のcanonicalizeGeneOrderSkillを検証と参照検索に使用する2箇所を修正。元のCSV文字列は変えず、明示的グループ改名時は参照を更新する。修正前に失敗する再現テスト2件を追加した。

テストの削除・skip追加はない。正式な性能値でテストを合わせる変更はない。

## データ監査：設定の決定が必要な残存項目

power_rule.csvにない8グループへの11参照。倍率を推測して登録しない。各該当技は既存の使用可否検証で使用不可になることを確認した。

| 未定義グループ | skill_id |
|---|---|
| self_status__double | skill_128、129、139、140 |
| target_speed_advantage__heavy | skill_130 |
| target_positive_stages__punish | skill_132 |
| target_en_value__overload | skill_133 |
| turns_since_entry__late | skill_143 |
| self_fainted_count__revenge | skill_144 |
| turns_since_entry__first | skill_145 |
| consecutive_uses__slash | skill_154 |

ほかに、character.csvのID未入力10行、参照先が未設定のpassive_052〜056・064、効果未設定のpassive_046・048・051がある。予約行／入力途中データは無断で削除・補完しない。数値異常・既存定義IDの重複・相性表欠落は検出されていない。育成4CSVのGOE検証は成功。通常技枠とlearnsetは独立しており、character_045以降の通常技26枠が現learnsetにないため、育成への採用は別途判断する。

アニメーション75定義の必要領域は実画像内に収まる。Ice_Water.pngの下1px、magic_gene_dna01.pngの右2px・下1pxは既存の余白許容仕様内で、素材は変更しない。magic_energy02_large.pngとattack_spear01_x2.pngは実体がWebPで、WebP自体は既存ブラウザの対応形式だが実画面は今回未確認。GOEの新規アップロードは拡張子一致を要求する。将来の整理・再アップロード前に名称と参照の扱いを確認する。skill_103のanimation_idは未設定のまま保持。

GOE全表検証では、ID未入力に由来するcharacterの19表示（未入力10＋空IDの重複9）と上記11参照が残る。実在する別名hp_exact_1の誤検出は修正済み。

## 検証結果・手動確認

関連269件成功。全回帰の初回実行は2,324件中2,321件成功、旧タイプ数期待値3件が残っていることを検出した。修正後、対戦検証2件を除く通常回帰を全件再実行し、2,322件全成功・失敗0件を確認した。

既存2,505戦を含む対戦検証2件は初回の全回帰内で成功済み。以降の変更は上記3テストのタイプID照合だけで、戦闘コード・CSV・対戦fixtureのハッシュが同一のため再実行しない。合わせて全2,324件を確認済み。2,505戦は2,472戦が勝敗確定、33戦が既存の検証用ターン上限（正式CSV2、AI対AI30、再現1）に到達。例外・不正行動は0件。全戦の勝敗確定完走とは扱わない。

実行ログ：.cache/final-audit/initial-14.log、full-regression.log、final-regression.log、csv-diagnostics.json、goe-validation-final.json。通常回帰の再実行コマンドは `node --test --test-skip-pattern="1,024 seeded battles|GO AI seeded tournaments"`。テスト内にskipは追加していない。

変更：GO_Editor.html、test/battle.test.mjs、test/damage-references.test.mjs、test/data.test.mjs、test/editor.test.mjs、test/equipment.test.mjs、test/training.test.mjs、test/priority.test.mjs、test/stage-inversion.test.mjs、test/super-adaptation.test.mjs、test/image-geometry.test.mjs、test-support/image-geometry.mjs、本書。

未実施：Edge／Chromeでの実フォルダ保存・CSV再取り込み、PC／スマートフォンの実画面、公開サーバーを使う通信対戦。今回の修正は表示配置・戦闘計算・通信仕様を変更しない。
