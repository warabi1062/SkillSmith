import { describe, expect, it } from "vitest";
import { serializeFrontmatter } from "../frontmatter.server";

describe("serializeFrontmatter", () => {
  it("returns empty frontmatter when all values are null/undefined", () => {
    const result = serializeFrontmatter({ a: null, b: undefined });
    expect(result).toBe("---\n---");
  });

  it("serializes simple string values", () => {
    const result = serializeFrontmatter({ name: "my-skill" });
    expect(result).toBe("---\nname: my-skill\n---");
  });

  it("serializes boolean values", () => {
    const result = serializeFrontmatter({
      enabled: true,
      disabled: false,
    });
    expect(result).toBe("---\nenabled: true\ndisabled: false\n---");
  });

  it("serializes number values", () => {
    const result = serializeFrontmatter({ count: 42 });
    expect(result).toBe("---\ncount: 42\n---");
  });

  it("serializes array values as YAML lists", () => {
    const result = serializeFrontmatter({ tools: ["Read", "Write"] });
    expect(result).toBe("---\ntools:\n  - Read\n  - Write\n---");
  });

  it("quotes array items that start with YAML indicators", () => {
    const result = serializeFrontmatter({
      paths: ["**/*.ts", "*.md", "{src,lib}/**"],
    });
    expect(result).toBe(
      '---\npaths:\n  - "**/*.ts"\n  - "*.md"\n  - "{src,lib}/**"\n---',
    );
  });

  it("quotes array items containing colon+space or space+hash", () => {
    const result = serializeFrontmatter({
      tools: ["Bash(echo a: b)", "a #b"],
    });
    expect(result).toBe('---\ntools:\n  - "Bash(echo a: b)"\n  - "a #b"\n---');
  });

  it("quotes array items that YAML would read as non-strings", () => {
    const result = serializeFrontmatter({
      items: ["true", "null", "123", "", " x"],
    });
    expect(result).toBe(
      '---\nitems:\n  - "true"\n  - "null"\n  - "123"\n  - ""\n  - " x"\n---',
    );
  });

  it("escapes quotes and backslashes in quoted array items", () => {
    const result = serializeFrontmatter({ items: ['"a"\\b'] });
    expect(result).toBe('---\nitems:\n  - "\\"a\\"\\\\b"\n---');
  });

  it("leaves array items unquoted when plain YAML reads them correctly", () => {
    const result = serializeFrontmatter({
      paths: ["src/**/*.ts", "Bash(git:*)", "docs/{a,b}.md", "a#b"],
    });
    expect(result).toBe(
      "---\npaths:\n  - src/**/*.ts\n  - Bash(git:*)\n  - docs/{a,b}.md\n  - a#b\n---",
    );
  });

  it("omits empty arrays", () => {
    const result = serializeFrontmatter({ tools: [] });
    expect(result).toBe("---\n---");
  });

  it("quotes strings containing colon", () => {
    const result = serializeFrontmatter({ desc: "key: value" });
    expect(result).toContain('"key: value"');
  });

  it("quotes strings containing hash", () => {
    const result = serializeFrontmatter({ desc: "foo # comment" });
    expect(result).toContain('"foo # comment"');
  });

  it("quotes strings with leading whitespace", () => {
    const result = serializeFrontmatter({ desc: " leading" });
    expect(result).toContain('" leading"');
  });

  it("quotes strings with trailing whitespace", () => {
    const result = serializeFrontmatter({ desc: "trailing " });
    expect(result).toContain('"trailing "');
  });

  it("quotes empty strings", () => {
    const result = serializeFrontmatter({ desc: "" });
    expect(result).toContain('desc: ""');
  });

  it("quotes strings containing pipe character", () => {
    const result = serializeFrontmatter({ desc: "foo | bar" });
    expect(result).toContain('"foo | bar"');
  });

  it("quotes strings containing ampersand", () => {
    const result = serializeFrontmatter({ desc: "foo & bar" });
    expect(result).toContain('"foo & bar"');
  });

  it("quotes strings containing asterisk", () => {
    const result = serializeFrontmatter({ desc: "*bold*" });
    expect(result).toContain('"*bold*"');
  });

  it("quotes strings containing exclamation mark", () => {
    const result = serializeFrontmatter({ desc: "!tag" });
    expect(result).toContain('"!tag"');
  });

  it("quotes strings containing greater-than", () => {
    const result = serializeFrontmatter({ desc: "> folded" });
    expect(result).toContain('"> folded"');
  });

  it("escapes double quotes inside quoted strings", () => {
    const result = serializeFrontmatter({ desc: 'say "hello"' });
    expect(result).toContain('"say \\"hello\\""');
  });

  it("escapes newlines inside quoted strings", () => {
    const result = serializeFrontmatter({ desc: "line1\nline2" });
    expect(result).toContain('"line1\\nline2"');
  });

  it("escapes backslashes inside quoted strings", () => {
    // backslash + colon forces quoting, then backslash must be escaped
    const result = serializeFrontmatter({ desc: "path\\to: here" });
    expect(result).toContain('"path\\\\to: here"');
  });

  it("quotes string values that YAML would not read as the original string", () => {
    const result = serializeFrontmatter({
      a: "- 下書きを直す",
      b: "true",
      c: "123",
      d: "null",
    });
    expect(result).toBe(
      '---\na: "- 下書きを直す"\nb: "true"\nc: "123"\nd: "null"\n---',
    );
  });

  it("leaves string values unquoted when plain YAML reads them correctly", () => {
    const result = serializeFrontmatter({
      description: "ふつうの説明",
      model: "opus",
    });
    expect(result).toBe("---\ndescription: ふつうの説明\nmodel: opus\n---");
  });

  it("does not quote plain alphanumeric strings", () => {
    const result = serializeFrontmatter({ name: "my-skill-123" });
    expect(result).toBe("---\nname: my-skill-123\n---");
  });
});
