---
"@warabi1062/skillsmith-core": patch
---

frontmatter の文字列の値（description など）も、`- ` で始まる値や `true`、`123`、`null` のように plain scalar のままでは元の文字列として読めない場合に二重引用符で囲むようにした。これらの値で SKILL.md の frontmatter が YAML の構文エラーになる、または真偽値・数値・null として読まれる問題を修正。`ふつうの説明` や `opus` のように引用符なしで正しく読める値の出力は変わらない。
