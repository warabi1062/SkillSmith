---
"@warabi1062/skillsmith-core": patch
---

frontmatter の配列の要素を、plain scalar のままでは元の文字列として読めない場合に二重引用符で囲むようにした。`paths: ["**/*.ts"]` や `["{src,lib}/**"]` で SKILL.md の frontmatter が YAML の構文エラーになる、`"Bash(echo a: b)"` がマップに、`"a #b"` が `"a"` に読まれる問題を修正。`src/**/*.ts` のように引用符なしで正しく読める要素の出力は変わらない。
