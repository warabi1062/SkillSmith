type FrontmatterValue = string | number | boolean | string[] | null | undefined;

function serializeYamlValue(value: FrontmatterValue): string | null {
  if (value == null) {
    return null;
  }

  if (typeof value === "boolean") {
    return String(value);
  }

  if (typeof value === "number") {
    return String(value);
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return null;
    }
    return (
      "\n" +
      value
        .map((item) =>
          needsYamlQuotingInSequence(item)
            ? `  - "${escapeYamlDoubleQuoted(item)}"`
            : `  - ${item}`,
        )
        .join("\n")
    );
  }

  // 特殊文字を含む場合に加え、「- 」で始まる値や true・123・null など、
  // plain scalar のままでは元の文字列として読めない場合も引用符で囲む
  if (needsYamlQuoting(value) || needsYamlQuotingInSequence(value)) {
    return `"${escapeYamlDoubleQuoted(value)}"`;
  }
  return value;
}

/**
 * Check if a string value needs to be quoted in YAML.
 * Values containing special characters must be double-quoted to avoid
 * YAML parsing ambiguity.
 */
function needsYamlQuoting(value: string): boolean {
  if (value === "") {
    return true;
  }
  // Characters that require quoting: colon+space, hash, braces, brackets,
  // quotes, newlines, leading/trailing whitespace, pipe, ampersand, asterisk,
  // exclamation, at, backtick, greater-than (YAML block/flow indicators)
  return /[:#{[}"'\n\r|&*!@`>]|^\s|\s$/.test(value);
}

/**
 * ブロックシーケンスの要素（`  - item`）が plain scalar のままでは
 * 元の文字列として読めない場合に true を返す。
 * 既存の出力（`docs/{a,b}.md` や `Bash(git:*)` など）を変えないよう、
 * needsYamlQuoting より狭く、実際に解釈が変わる場合だけを判定する。
 */
function needsYamlQuotingInSequence(value: string): boolean {
  if (value === "") {
    return true;
  }
  // 先頭の indicator 文字（alias の *、flow の { [、tag の !、コメントの # など）
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(value)) {
    return true;
  }
  // 前後の空白、改行などの制御文字
  if (/^\s|\s$|[\n\r\t]/.test(value)) {
    return true;
  }
  // 「: 」はマップ、「 #」はコメントとして解釈される。末尾の「:」もマップになる
  if (/: | #|:$/.test(value)) {
    return true;
  }
  // 真偽値・null・数値として解釈される文字列
  return /^(?:true|false|yes|no|on|off|y|n|null|~|[-+]?(?:\.inf|\.nan)|[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?|0x[\da-f_]+|0o[0-7_]+)$/i.test(
    value,
  );
}

/**
 * Escape special characters inside a YAML double-quoted string.
 */
function escapeYamlDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
}

/**
 * Serialize a record of key-value pairs into YAML frontmatter format.
 * Fields with null/undefined values are omitted.
 */
export function serializeFrontmatter(
  fields: Record<string, FrontmatterValue>,
): string {
  const lines: string[] = [];

  for (const [key, value] of Object.entries(fields)) {
    const serialized = serializeYamlValue(value);
    if (serialized == null) {
      continue;
    }
    // 配列値は改行で始まるため、コロン直後に連結する
    if (serialized.startsWith("\n")) {
      lines.push(`${key}:${serialized}`);
    } else {
      lines.push(`${key}: ${serialized}`);
    }
  }

  if (lines.length === 0) {
    return "---\n---";
  }

  return `---\n${lines.join("\n")}\n---`;
}
