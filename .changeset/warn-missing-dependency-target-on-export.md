---
"@warabi1062/skillsmith-core": patch
---

オーケストレーターの `steps` で参照したスキルが同じプラグインの `skills` に入っていなくても、警告なしでエクスポートが成功していた問題を修正。`generatePlugin` で参照先を確かめ、`Skill "A" depends on "B" which is not in the same plugin` という `MISSING_DEPENDENCY_TARGET` の warning を返すようにした。severity は `warning` のままなので、エクスポートは止まらず、CLI の成功出力の warnings に表示される。
