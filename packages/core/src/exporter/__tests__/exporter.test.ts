import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { exportPlugin } from "../exporter.server";
import { ERROR_CODES, FILE_PATHS, SKILL_TYPES } from "../../types/constants";
import type { LoadedPluginDefinition } from "../../types/loaded";

describe("exportPlugin", () => {
  let targetDir: string;

  beforeEach(async () => {
    targetDir = await mkdtemp(path.join(tmpdir(), "skillsmith-exporter-test-"));
  });

  afterEach(async () => {
    await rm(targetDir, { recursive: true, force: true });
  });

  it("severity が error のバリデーション結果があればファイルを書き出さずに失敗すること", async () => {
    const plugin: LoadedPluginDefinition = {
      name: "bad-hooks",
      skills: [],
      hooks: {
        hooks: {
          // Stop はツール系イベントではないので if は使えない
          Stop: [
            { hooks: [{ type: "command", command: "echo", if: "Bash(*)" }] },
          ],
        },
      },
    };

    const result = await exportPlugin(plugin, { targetDir, overwrite: true });

    expect(result.success).toBe(false);
    expect(result.writtenFiles).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(ERROR_CODES.HOOK_IF_NOT_ALLOWED);
    expect(result.errors[0]).toContain("hooks.Stop[0].hooks[0].if");
    expect(result.validationErrors.map((e) => e.code)).toEqual([
      ERROR_CODES.HOOK_IF_NOT_ALLOWED,
    ]);
    // 出力先には何も書かれていない
    expect(existsSync(path.join(targetDir, FILE_PATHS.PLUGIN_JSON))).toBe(
      false,
    );
    expect(await readdir(targetDir)).toHaveLength(0);
  });

  it("severity が warning のみなら書き出しを行い、validationErrors に warning を含めること", async () => {
    const plugin: LoadedPluginDefinition = {
      name: "warn-hooks",
      skills: [],
      hooks: {
        hooks: {
          // 未知のイベント名は warning
          BrandNewEvent: [{ hooks: [{ type: "command", command: "echo" }] }],
        },
      },
    };

    const result = await exportPlugin(plugin, { targetDir, overwrite: true });

    expect(result.success).toBe(true);
    expect(result.errors).toHaveLength(0);
    expect(result.writtenFiles).toContain(FILE_PATHS.HOOKS_JSON);
    expect(existsSync(path.join(targetDir, FILE_PATHS.HOOKS_JSON))).toBe(true);
    expect(result.validationErrors).toHaveLength(1);
    expect(result.validationErrors[0].severity).toBe("warning");
    expect(result.validationErrors[0].code).toBe(
      ERROR_CODES.HOOK_UNKNOWN_EVENT,
    );
  });

  it("hook スクリプトを実行権限付き（0o755）で書き出し、それ以外は 0o644 で書き出すこと", async () => {
    const plugin: LoadedPluginDefinition = {
      name: "exec-scripts",
      skills: [],
      hooks: {
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: "command",
                  command: "${CLAUDE_PLUGIN_ROOT}/scripts/notify.sh",
                  args: ["done"],
                },
              ],
            },
          ],
        },
        scripts: [{ filename: "notify.sh", content: "#!/bin/bash\necho ok\n" }],
      },
    };

    const result = await exportPlugin(plugin, { targetDir, overwrite: true });

    expect(result.success).toBe(true);
    const scriptMode =
      (await stat(path.join(targetDir, "scripts/notify.sh"))).mode & 0o777;
    expect(scriptMode).toBe(0o755);
    const hooksJsonMode =
      (await stat(path.join(targetDir, FILE_PATHS.HOOKS_JSON))).mode & 0o777;
    expect(hooksJsonMode).toBe(0o644);
  });

  it("既存の非実行ファイルを上書きしても hook スクリプトは実行権限付きになること", async () => {
    const plugin: LoadedPluginDefinition = {
      name: "exec-scripts-overwrite",
      skills: [],
      hooks: {
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: "command",
                  command: "${CLAUDE_PLUGIN_ROOT}/scripts/notify.sh",
                  args: ["done"],
                },
              ],
            },
          ],
        },
        scripts: [{ filename: "notify.sh", content: "#!/bin/bash\necho ok\n" }],
      },
    };
    await mkdir(path.join(targetDir, "scripts"), { recursive: true });
    await writeFile(path.join(targetDir, "scripts/notify.sh"), "old", {
      mode: 0o644,
    });

    const result = await exportPlugin(plugin, { targetDir, overwrite: true });

    expect(result.success).toBe(true);
    const scriptMode =
      (await stat(path.join(targetDir, "scripts/notify.sh"))).mode & 0o777;
    expect(scriptMode).toBe(0o755);
  });

  it("バリデーション結果がなければ validationErrors が空配列であること", async () => {
    const plugin: LoadedPluginDefinition = {
      name: "clean",
      skills: [],
    };

    const result = await exportPlugin(plugin, { targetDir, overwrite: true });

    expect(result.success).toBe(true);
    expect(result.validationErrors).toEqual([]);
  });

  describe("同じパスのファイルが2つ生成されるとき", () => {
    it("同じ name のスキルが2つあれば、何も書き出さずに DUPLICATE_FILE_PATH で失敗すること", async () => {
      const plugin: LoadedPluginDefinition = {
        name: "dup-skills",
        skills: [
          {
            name: "my-worker",
            skillType: SKILL_TYPES.WORKER,
            description: "1つ目",
            workerSteps: [{ id: "1", title: "実行", body: "実行する" }],
            files: [],
          },
          {
            name: "my-worker",
            skillType: SKILL_TYPES.WORKER,
            description: "2つ目",
            workerSteps: [{ id: "1", title: "実行", body: "実行する" }],
            files: [],
          },
        ],
      };

      const result = await exportPlugin(plugin, { targetDir, overwrite: true });

      expect(result.success).toBe(false);
      expect(result.writtenFiles).toHaveLength(0);
      expect(result.validationErrors.map((e) => e.code)).toEqual([
        ERROR_CODES.DUPLICATE_FILE_PATH,
      ]);
      expect(result.errors).toContainEqual(
        expect.stringContaining(
          "Duplicate file path: skills/my-worker/SKILL.md",
        ),
      );
      expect(await readdir(targetDir)).toHaveLength(0);
    });

    it("サポートファイルの filename が SKILL.md なら、何も書き出さずに DUPLICATE_FILE_PATH で失敗すること", async () => {
      const plugin: LoadedPluginDefinition = {
        name: "support-skill-md",
        skills: [
          {
            name: "my-worker",
            skillType: SKILL_TYPES.WORKER,
            description: "worker",
            workerSteps: [{ id: "1", title: "実行", body: "実行する" }],
            files: [{ filename: "SKILL.md", content: "上書きする中身" }],
          },
        ],
      };

      const result = await exportPlugin(plugin, { targetDir, overwrite: true });

      expect(result.success).toBe(false);
      expect(result.writtenFiles).toHaveLength(0);
      expect(result.validationErrors.map((e) => e.code)).toEqual([
        ERROR_CODES.DUPLICATE_FILE_PATH,
      ]);
      expect(result.errors).toContainEqual(
        expect.stringContaining(
          "Duplicate file path: skills/my-worker/SKILL.md",
        ),
      );
      expect(await readdir(targetDir)).toHaveLength(0);
    });
    it("サポートファイルの filename が ./SKILL.md でも、何も書き出さずに DUPLICATE_FILE_PATH で失敗すること", async () => {
      const plugin: LoadedPluginDefinition = {
        name: "support-dot-skill-md",
        skills: [
          {
            name: "my-worker",
            skillType: SKILL_TYPES.WORKER,
            description: "worker",
            workerSteps: [{ id: "1", title: "実行", body: "実行する" }],
            files: [{ filename: "./SKILL.md", content: "上書きする中身" }],
          },
        ],
      };

      const result = await exportPlugin(plugin, { targetDir, overwrite: true });

      expect(result.success).toBe(false);
      expect(result.writtenFiles).toHaveLength(0);
      expect(result.validationErrors.map((e) => e.code)).toEqual([
        ERROR_CODES.DUPLICATE_FILE_PATH,
      ]);
      expect(result.errors).toContainEqual(
        expect.stringContaining(
          "Duplicate file path: skills/my-worker/SKILL.md (2 files)",
        ),
      );
      expect(await readdir(targetDir)).toHaveLength(0);
    });
  });

  it("フックスクリプトの filename が plugin.json を指していれば、何も書き出さずに UNSAFE_HOOK_SCRIPT_FILENAME で失敗すること", async () => {
    const plugin: LoadedPluginDefinition = {
      name: "hook-script-escape",
      skills: [],
      hooks: {
        hooks: {},
        scripts: [
          {
            filename: "../.claude-plugin/plugin.json",
            content: "#!/bin/bash\necho overwritten\n",
          },
        ],
      },
    };

    const result = await exportPlugin(plugin, { targetDir, overwrite: true });

    expect(result.success).toBe(false);
    expect(result.writtenFiles).toHaveLength(0);
    expect(result.validationErrors.map((e) => e.code)).toEqual([
      ERROR_CODES.UNSAFE_HOOK_SCRIPT_FILENAME,
    ]);
    expect(result.errors).toContainEqual(
      expect.stringContaining('"../.claude-plugin/plugin.json"'),
    );
    expect(existsSync(path.join(targetDir, FILE_PATHS.PLUGIN_JSON))).toBe(
      false,
    );
    expect(await readdir(targetDir)).toHaveLength(0);
  });

  it("サポートファイルの filename が安全でなければ、何も書き出さずに UNSAFE_SUPPORT_FILENAME で失敗すること", async () => {
    const plugin: LoadedPluginDefinition = {
      name: "unsafe-support",
      skills: [
        {
          name: "my-worker",
          skillType: SKILL_TYPES.WORKER,
          description: "worker",
          workerSteps: [{ id: "1", title: "実行", body: "実行する" }],
          files: [
            { filename: "ref.md", content: "安全" },
            { filename: "../escape.md", content: "外に出る" },
          ],
        },
      ],
    };

    const result = await exportPlugin(plugin, { targetDir, overwrite: true });

    expect(result.success).toBe(false);
    expect(result.writtenFiles).toHaveLength(0);
    expect(result.validationErrors.map((e) => e.code)).toEqual([
      ERROR_CODES.UNSAFE_SUPPORT_FILENAME,
    ]);
    expect(result.errors).toContainEqual(
      expect.stringMatching(/my-worker.*\.\.\/escape\.md/),
    );
    expect(await readdir(targetDir)).toHaveLength(0);
  });

  describe("上書きコピーが途中で失敗したとき", () => {
    // plugin.json → hooks/hooks.json → scripts/first.sh → scripts/last.sh の順にコピーされる
    const plugin: LoadedPluginDefinition = {
      name: "rollback",
      skills: [],
      hooks: {
        hooks: {
          Stop: [{ hooks: [{ type: "command", command: "echo" }] }],
        },
        scripts: [
          { filename: "first.sh", content: "#!/bin/bash\necho first\n" },
          { filename: "last.sh", content: "#!/bin/bash\necho last\n" },
        ],
      },
    };

    beforeEach(async () => {
      await mkdir(path.join(targetDir, ".claude-plugin"), { recursive: true });
      await writeFile(
        path.join(targetDir, FILE_PATHS.PLUGIN_JSON),
        "old plugin.json",
        { mode: 0o600 },
      );
      await mkdir(path.join(targetDir, "hooks"), { recursive: true });
      await writeFile(
        path.join(targetDir, FILE_PATHS.HOOKS_JSON),
        "old hooks.json",
        { mode: 0o755 },
      );
      // 最後にコピーされるファイルの場所にフォルダを置いて copyFile を失敗させる
      await mkdir(path.join(targetDir, "scripts/last.sh"), { recursive: true });
    });

    it("前からあったファイルの中身とパーミッションを書き出す前に戻すこと", async () => {
      const result = await exportPlugin(plugin, { targetDir, overwrite: true });

      expect(result.success).toBe(false);
      expect(result.writtenFiles).toEqual([]);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain(
        "Failed to copy files to target directory",
      );

      const pluginJsonPath = path.join(targetDir, FILE_PATHS.PLUGIN_JSON);
      expect(await readFile(pluginJsonPath, "utf-8")).toBe("old plugin.json");
      expect((await stat(pluginJsonPath)).mode & 0o777).toBe(0o600);
      const hooksJsonPath = path.join(targetDir, FILE_PATHS.HOOKS_JSON);
      expect(await readFile(hooksJsonPath, "utf-8")).toBe("old hooks.json");
      expect((await stat(hooksJsonPath)).mode & 0o777).toBe(0o755);
      // 失敗の原因になったフォルダもそのまま残る
      expect(
        (await stat(path.join(targetDir, "scripts/last.sh"))).isDirectory(),
      ).toBe(true);
    });

    it("前はなかったファイルを残さないこと", async () => {
      const result = await exportPlugin(plugin, { targetDir, overwrite: true });

      expect(result.success).toBe(false);
      expect(existsSync(path.join(targetDir, "scripts/first.sh"))).toBe(false);
    });
  });
});
