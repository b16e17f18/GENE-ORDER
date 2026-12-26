# 次のチャットへの申し送り：GOEストーリー編集

以下を新しいチャットへそのまま貼り付けてください。

```text
GENE ORDERリポジトリのGOEストーリー編集機能を継続してください。

最初に docs/goe-story-editor-manual.md を読み、現行仕様と操作方法を把握してください。実装の前に main ブランチと git status --short --branch を確認し、ユーザーの未コミット変更を保護してください。

現行の実装は GO_Editor.html、goe-story-editor.js、goe-story-editor.css、go-story.js、go-story.css にあります。シーン・背景・GENE/画像配置・ホットスポットと、会話一覧/セリフ/立ち絵/プレビューの編集を、既存のストーリーJSON形式へ行います。会話は dialogues[].lines[]、任意の立ち絵は line.portrait、イベント接続は {"type":"dialogue","id":"..."} です。

未コミット変更を絶対に巻き戻さないでください。特に背景素材のPNG 67枚削除はユーザーが依頼した変更として保持し、同じ場所のWebP 67枚を維持してください。GENE静止画像のWebP化や他の既存コード・画像変更もユーザー作業として保持してください。git restore/reset/checkout等で一括復元・破棄しないでください。コミット・プッシュ・マージはしないでください。

今あるドキュメント：
- docs/goe-story-editor-manual.md：仕様・操作手順・制約
- docs/goe-story-editor-handoff.md：この申し送り

直近の検証は node --check goe-story-editor.js、node --check go-story.js、node --test test/story-editor.test.mjs（15件成功）、git diff --check です。ブラウザーでの新しい会話画面の実操作確認は未実施です。テスト済み項目を不要に再実行せず、次の修正に関連する専用検証を選んでください。

ストーリーJSONと素材を勝手に編集せず、正式なシナリオ設定を確定しないでください。イベント条件/全命令の視覚編集、立ち絵の複数レイヤーや表情差分などは未実装です。作業前に現行コードを確認し、未実装を実装済みと扱わないでください。
```
