import { describe, expect, it } from "vitest";
import { generateSupportFiles } from "../file-generator.server";
import { ERROR_CODES } from "../../types/constants";

describe("generateSupportFiles", () => {
  it("サポートファイルを正しく生成すること", () => {
    const { files, errors } = generateSupportFiles(
      "skills/my-skill",
      [
        { filename: "template.md", content: "# Template\n" },
        { filename: "reference.md", content: "# Reference\n" },
      ],
      "my-skill",
    );

    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("skills/my-skill/template.md");
    expect(files[0].content).toBe("# Template\n");
    expect(files[0].skillName).toBe("my-skill");
    expect(files[1].path).toBe("skills/my-skill/reference.md");
    expect(errors).toEqual([]);
  });

  it("空配列の場合に空配列を返すこと", () => {
    const result = generateSupportFiles("skills/empty", [], "empty-skill");

    expect(result).toEqual({ files: [], errors: [] });
  });

  it("安全でないファイル名は出力せず、スキル名とファイル名を含むエラーを返すこと", () => {
    const { files, errors } = generateSupportFiles(
      "skills/test",
      [
        { filename: "../escape.md", content: "bad\n" },
        { filename: "/absolute.md", content: "bad\n" },
        { filename: "safe.md", content: "good\n" },
      ],
      "test-skill",
    );

    expect(files.map((f) => f.path)).toEqual(["skills/test/safe.md"]);
    expect(errors).toHaveLength(2);
    for (const error of errors) {
      expect(error.severity).toBe("error");
      expect(error.code).toBe(ERROR_CODES.UNSAFE_SUPPORT_FILENAME);
      expect(error.skillName).toBe("test-skill");
    }
    expect(errors[0].message).toContain("test-skill");
    expect(errors[0].message).toContain("../escape.md");
    expect(errors[1].message).toContain("/absolute.md");
  });

  it("末尾改行がないコンテンツに改行を自動付与すること", () => {
    const { files } = generateSupportFiles(
      "skills/test",
      [{ filename: "no-newline.md", content: "no newline" }],
      "test-skill",
    );

    expect(files[0].content).toBe("no newline\n");
  });

  it("末尾改行があるコンテンツには改行を重複付与しないこと", () => {
    const { files } = generateSupportFiles(
      "skills/test",
      [{ filename: "has-newline.md", content: "has newline\n" }],
      "test-skill",
    );

    expect(files[0].content).toBe("has newline\n");
  });
});
