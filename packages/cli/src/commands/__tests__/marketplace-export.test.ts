import { afterEach, describe, expect, it, vi } from "vitest";
import { clearCommands, route } from "../../router";

// モック設定
vi.mock("@warabi1062/skillsmith-core/loader", () => ({
  loadPluginDefinition: vi.fn(),
  loadMarketplaceDefinition: vi.fn(),
}));

vi.mock("@warabi1062/skillsmith-core/exporter", () => ({
  exportPlugin: vi.fn(),
}));

vi.mock("@warabi1062/skillsmith-core/generator", () => ({
  generateMarketplaceJson: vi.fn(),
  // 既定ではバリデーションエラーのないプラグインを生成したことにする
  generatePlugin: vi.fn(() => ({
    plugin: { pluginName: "", files: [], validationErrors: [] },
    skills: [],
  })),
}));

vi.mock("node:fs/promises", () => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
}));

import { registerMarketplaceExportCommand } from "../marketplace-export";
import {
  loadPluginDefinition,
  loadMarketplaceDefinition,
} from "@warabi1062/skillsmith-core/loader";
import { exportPlugin } from "@warabi1062/skillsmith-core/exporter";
import {
  generateMarketplaceJson,
  generatePlugin,
} from "@warabi1062/skillsmith-core/generator";
import { mkdir, writeFile } from "node:fs/promises";

// テスト用のprocess.stdout/stderr出力キャプチャヘルパー
function captureProcessOutput(): {
  stdoutData: string[];
  stderrData: string[];
  cleanup: () => void;
} {
  const stdoutData: string[] = [];
  const stderrData: string[] = [];
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);

  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdoutData.push(typeof chunk === "string" ? chunk : chunk.toString());
    return true;
  }) as typeof process.stdout.write;

  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderrData.push(typeof chunk === "string" ? chunk : chunk.toString());
    return true;
  }) as typeof process.stderr.write;

  return {
    stdoutData,
    stderrData,
    cleanup: () => {
      process.stdout.write = origStdoutWrite;
      process.stderr.write = origStderrWrite;
    },
  };
}

// route の write 引数用ダミー
const noop = () => {};

// テスト用のマーケットプレイス定義
function createMarketplaceDef(
  pluginNames: string[] = ["plugin-a", "plugin-b"],
) {
  return {
    name: "test-marketplace",
    description: "テスト用マーケットプレイス",
    owner: { name: "test-owner" },
    plugins: pluginNames.map((name) => ({
      name,
      skills: [],
    })),
  };
}

describe("marketplace export コマンド", () => {
  afterEach(() => {
    clearCommands();
    vi.restoreAllMocks();
  });

  it("全プラグインが正常にエクスポートされ、marketplace.json が生成される", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stdoutData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef();

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(loadPluginDefinition).mockResolvedValue({
      name: "plugin-a",
      skills: [],
    });
    vi.mocked(exportPlugin).mockResolvedValue({
      success: true,
      exportedDir: "/tmp/output/plugins/plugin-a",
      writtenFiles: ["skills/my-skill/SKILL.md"],
      removedFiles: [],
      skippedFiles: [],
      errors: [],
      validationErrors: [],
    });
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(mkdir).mockResolvedValue(undefined);
    vi.mocked(writeFile).mockResolvedValue(undefined);

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(0);
      const output = stdoutData.join("");
      expect(output).toContain("marketplace");
      expect(output).toContain("plugin-a");
      expect(output).toContain("plugin-b");
      expect(output).toContain("marketplace.json");
    } finally {
      cleanup();
    }
  });

  it("--json モードで JSON 出力する", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stdoutData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["plugin-a"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(loadPluginDefinition).mockResolvedValue({
      name: "plugin-a",
      skills: [],
    });
    vi.mocked(exportPlugin).mockResolvedValue({
      success: true,
      exportedDir: "/tmp/output/plugins/plugin-a",
      writtenFiles: ["skills/a/SKILL.md"],
      removedFiles: [],
      skippedFiles: [],
      errors: [],
      validationErrors: [],
    });
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(mkdir).mockResolvedValue(undefined);
    vi.mocked(writeFile).mockResolvedValue(undefined);

    try {
      // Act
      const exitCode = await route(
        [
          "marketplace",
          "export",
          "./marketplace",
          "--output",
          "/tmp/output",
          "--json",
        ],
        noop,
      );

      // Assert
      expect(exitCode).toBe(0);
      const parsed = JSON.parse(stdoutData.join(""));
      expect(parsed.ok).toBe(true);
      expect(parsed.data.exportedPlugins).toContain("plugin-a");
      expect(parsed.data.marketplaceJson).toContain("marketplace.json");
    } finally {
      cleanup();
    }
  });

  it("--output 未指定でバリデーションエラー", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[validation]");
      expect(errorOutput).toContain("--output");
    } finally {
      cleanup();
    }
  });

  it("marketplace ディレクトリ未指定でバリデーションエラー", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[validation]");
      expect(errorOutput).toContain("marketplace");
    } finally {
      cleanup();
    }
  });

  it("marketplace.ts が存在しない場合にエラーを返す", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();

    vi.mocked(loadMarketplaceDefinition).mockRejectedValue(
      new Error("marketplace.ts が見つかりません"),
    );

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[execution]");
      expect(errorOutput).toContain("marketplace.ts が見つかりません");
    } finally {
      cleanup();
    }
  });

  it("個別プラグインのエクスポート失敗時にエラーを返す", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["plugin-ok", "plugin-fail"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(loadPluginDefinition).mockResolvedValue({
      name: "plugin-fail",
      skills: [],
    });
    // 1つ目は成功、2つ目は失敗
    vi.mocked(exportPlugin)
      .mockResolvedValueOnce({
        success: true,
        exportedDir: "/tmp/output/plugins/plugin-ok",
        writtenFiles: [],
        removedFiles: [],
        skippedFiles: [],
        errors: [],
        validationErrors: [],
      })
      .mockResolvedValueOnce({
        success: false,
        exportedDir: "",
        writtenFiles: [],
        removedFiles: [],
        skippedFiles: [],
        errors: ["Write failed"],
        validationErrors: [],
      });

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[execution]");
      expect(errorOutput).toContain("plugin-fail");
    } finally {
      cleanup();
    }
  });

  it("2つ目のプラグインの読み込みに失敗したら、1つ目も含めて何も書き出さない", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["plugin-a", "plugin-b"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(loadPluginDefinition)
      .mockReset()
      .mockResolvedValueOnce({ name: "plugin-a", skills: [] })
      .mockRejectedValueOnce(new Error("plugin.ts が見つかりません"));
    vi.mocked(exportPlugin).mockClear();
    vi.mocked(mkdir).mockClear();
    vi.mocked(writeFile).mockClear();

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[execution]");
      expect(errorOutput).toContain("plugin-b");
      expect(errorOutput).toContain("plugin.ts が見つかりません");
      expect(exportPlugin).not.toHaveBeenCalled();
      expect(mkdir).not.toHaveBeenCalled();
      expect(writeFile).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it("severity error のバリデーションがあるプラグインがあれば、何も書き出さずにエラーを返す", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["plugin-a", "plugin-b"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(loadPluginDefinition)
      .mockReset()
      .mockResolvedValueOnce({ name: "plugin-a", skills: [] })
      .mockResolvedValueOnce({ name: "plugin-b", skills: [] });
    vi.mocked(generatePlugin)
      .mockReturnValueOnce({
        plugin: { pluginName: "plugin-a", files: [], validationErrors: [] },
        skills: [],
      })
      .mockReturnValueOnce({
        plugin: {
          pluginName: "plugin-b",
          files: [],
          validationErrors: [
            {
              severity: "error",
              code: "MISSING_DEPENDENCY_TARGET",
              message: "参照先のスキルがありません",
              field: "skills.orchestrator.steps",
            },
          ],
        },
        skills: [],
      });
    vi.mocked(exportPlugin).mockClear();
    vi.mocked(writeFile).mockClear();

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("plugin-b");
      expect(errorOutput).toContain(
        "skills.orchestrator.steps: 参照先のスキルがありません [MISSING_DEPENDENCY_TARGET]",
      );
      expect(exportPlugin).not.toHaveBeenCalled();
      expect(writeFile).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it("loadPluginDefinition が例外をスローした場合にエラーを返す", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["broken-plugin"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(loadPluginDefinition).mockRejectedValue(
      new Error("plugin.ts の読み込みに失敗しました"),
    );

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[execution]");
      expect(errorOutput).toContain("plugin.ts の読み込みに失敗しました");
    } finally {
      cleanup();
    }
  });

  it("marketplace.json 生成時に fatal error がある場合にエラーを返す", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["plugin-a"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(loadPluginDefinition).mockResolvedValue({
      name: "plugin-a",
      skills: [],
    });
    vi.mocked(exportPlugin).mockResolvedValue({
      success: true,
      exportedDir: "/tmp/output/plugins/plugin-a",
      writtenFiles: [],
      removedFiles: [],
      skippedFiles: [],
      errors: [],
      validationErrors: [],
    });
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: "" },
      errors: [
        {
          severity: "error",
          code: "MARKETPLACE_NAME_REQUIRED",
          message: "name は必須です",
        },
      ],
    });

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[validation]");
      expect(errorOutput).toContain("marketplace.json");
    } finally {
      cleanup();
    }
  });

  it("owner がない marketplace ではプラグインを書き出す前に owner.name のエラーで止まる", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();
    // jiti 経由の読み込みでは owner が欠けることがある
    const { owner: _owner, ...marketplaceDef } = createMarketplaceDef([
      "plugin-a",
    ]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(
      marketplaceDef as unknown as ReturnType<typeof createMarketplaceDef>,
    );
    vi.mocked(loadPluginDefinition).mockClear();
    vi.mocked(exportPlugin).mockClear();
    vi.mocked(mkdir).mockClear();
    vi.mocked(writeFile).mockClear();
    // バリデーションは本物の generateMarketplaceJson で行う
    const actualGenerator = await vi.importActual<
      typeof import("@warabi1062/skillsmith-core/generator")
    >("@warabi1062/skillsmith-core/generator");
    vi.mocked(generateMarketplaceJson).mockImplementation(
      actualGenerator.generateMarketplaceJson,
    );

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[validation]");
      expect(errorOutput).toContain("owner.name");
      expect(errorOutput).toContain("marketplace.json");
      // 出力先には何も書かない（plugins/ も作らない）
      expect(loadPluginDefinition).not.toHaveBeenCalled();
      expect(exportPlugin).not.toHaveBeenCalled();
      expect(mkdir).not.toHaveBeenCalled();
      expect(writeFile).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it("marketplace.json のファイル書き出し失敗時にエラーを返す", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stderrData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["plugin-a"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(loadPluginDefinition).mockResolvedValue({
      name: "plugin-a",
      skills: [],
    });
    vi.mocked(exportPlugin).mockResolvedValue({
      success: true,
      exportedDir: "/tmp/output/plugins/plugin-a",
      writtenFiles: [],
      removedFiles: [],
      skippedFiles: [],
      errors: [],
      validationErrors: [],
    });
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(mkdir).mockResolvedValue(undefined);
    vi.mocked(writeFile).mockRejectedValue(new Error("EACCES"));

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(1);
      const errorOutput = stderrData.join("");
      expect(errorOutput).toContain("[io]");
      expect(errorOutput).toContain("marketplace.json");
    } finally {
      cleanup();
    }
  });
  it("プラグインの warning をプラグイン名付きで成功出力の warnings に含める", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stdoutData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef(["plugin-a"]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(loadPluginDefinition).mockResolvedValue({
      name: "plugin-a",
      skills: [],
    });
    vi.mocked(exportPlugin).mockResolvedValue({
      success: true,
      exportedDir: "/tmp/output/plugins/plugin-a",
      writtenFiles: ["hooks/hooks.json"],
      removedFiles: [],
      skippedFiles: [],
      errors: [],
      validationErrors: [
        {
          severity: "warning",
          code: "HOOK_UNKNOWN_EVENT",
          message: "Unknown hook event Foo",
          field: "hooks.Foo",
        },
      ],
    });
    vi.mocked(generateMarketplaceJson).mockReturnValue({
      file: { path: "marketplace.json", content: '{"name":"test"}' },
      errors: [],
    });
    vi.mocked(mkdir).mockResolvedValue(undefined);
    vi.mocked(writeFile).mockResolvedValue(undefined);

    try {
      // Act
      const exitCode = await route(
        ["marketplace", "export", "./marketplace", "--output", "/tmp/output"],
        noop,
      );

      // Assert
      expect(exitCode).toBe(0);
      const output = stdoutData.join("");
      expect(output).toContain("warnings");
      expect(output).toContain("plugin-a: hooks.Foo: Unknown hook event Foo");
    } finally {
      cleanup();
    }
  });

  it("plugins が空の marketplace では成功し、marketplace.json の warning を warnings に含める", async () => {
    // Arrange
    registerMarketplaceExportCommand();
    const { stdoutData, cleanup } = captureProcessOutput();
    const marketplaceDef = createMarketplaceDef([]);

    vi.mocked(loadMarketplaceDefinition).mockResolvedValue(marketplaceDef);
    vi.mocked(mkdir).mockResolvedValue(undefined);
    vi.mocked(writeFile).mockResolvedValue(undefined);
    // warning の判定は本物の generateMarketplaceJson で行う
    const actualGenerator = await vi.importActual<
      typeof import("@warabi1062/skillsmith-core/generator")
    >("@warabi1062/skillsmith-core/generator");
    vi.mocked(generateMarketplaceJson).mockImplementation(
      actualGenerator.generateMarketplaceJson,
    );

    try {
      // Act
      const exitCode = await route(
        [
          "marketplace",
          "export",
          "./marketplace",
          "--output",
          "/tmp/output",
          "--json",
        ],
        noop,
      );

      // Assert
      expect(exitCode).toBe(0);
      const parsed = JSON.parse(stdoutData.join(""));
      expect(parsed.ok).toBe(true);
      expect(parsed.data.exportedPlugins).toEqual([]);
      expect(parsed.data.warnings).toEqual([
        "marketplace.json: marketplace にプラグインが含まれていません",
      ]);
      // warning なので marketplace.json は書き出す
      expect(writeFile).toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });
});
