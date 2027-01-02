---
"@warabi1062/skillsmith-core": patch
"@warabi1062/skillsmith": patch
---

同じ出力先に `overwrite: true` で書き出し直したとき、plugin.ts から消したスキル・エージェント・hooks のファイルが出力先に残り、Claude Code に読み込まれ続けていた問題を修正。SkillSmith が管理するパス（`.claude-plugin/plugin.json`、`skills/`、`agents/`、`hooks/`）にあって今回生成しなかったファイルを消し、空になったフォルダも消すようにした。管理パスの外のファイル（README など）には手を付けない。消したファイルは `ExportResult.removedFiles` と `plugin export` の成功出力の `removedFiles` に入る。書き出しが途中で失敗したときは、消したファイルも元に戻す。
