---
"@warabi1062/skillsmith-core": patch
---

スキルのサポートファイル（`files`）に `../shared/ref.md` や絶対パスのような安全でないファイル名があると、そのファイルを黙って除いたままエクスポートを成功にしていた問題を修正。スキル名とファイル名を示す `UNSAFE_SUPPORT_FILENAME` のエラー（severity: `error`）を返し、エクスポートは何も書き出さずに失敗するようにした。
