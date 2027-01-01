---
"@warabi1062/skillsmith-core": patch
---

サポートファイル名が `./SKILL.md` のように書き方だけ違う場合に、同じパスの重複チェック（`DUPLICATE_FILE_PATH`）をすり抜けて SKILL.md が上書きされていた問題を修正。重複チェックはパスを正規化してから数えるようにした。また、フックのスクリプト名（`hooks.scripts[].filename`）に `../.claude-plugin/plugin.json` のような安全でない名前があると plugin.json などが上書きされていたため、そのスクリプトは出力せず `UNSAFE_HOOK_SCRIPT_FILENAME` のエラー（severity: `error`）を返すようにした。
