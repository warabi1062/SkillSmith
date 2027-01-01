import {
  mkdir,
  writeFile,
  access,
  copyFile,
  chmod,
  rm,
  mkdtemp,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import type { LoadedPluginDefinition } from "../types/loaded";
import type { GenerationValidationError } from "../generator/types";
import { generatePlugin } from "../generator/index";
import { isWithinDirectory } from "../core/path-validation.server";

// 書き出すファイルのパーミッション
const REGULAR_FILE_MODE = 0o644;
const EXECUTABLE_FILE_MODE = 0o755; // hook スクリプト用（exec form で直接 spawn されるため実行権限が必要）

export interface ExportOptions {
  targetDir: string;
  overwrite: boolean;
}

export interface ExportResult {
  success: boolean;
  exportedDir: string;
  writtenFiles: string[];
  skippedFiles: string[];
  errors: string[];
  // 生成時のバリデーション結果（warning を含む）。severity が error のものがあれば書き出しは行わない
  validationErrors: GenerationValidationError[];
}

// バリデーションエラーを人間向けの1行メッセージにする
function formatValidationError(error: GenerationValidationError): string {
  const location = error.field ?? error.skillName;
  const prefix = location ? `${location}: ` : "";
  return `${prefix}${error.message} [${error.code}]`;
}

// Phase 2 で書き込もうとしたファイル。backup があれば上書き前から存在していたファイル
interface TouchedFile {
  filePath: string;
  dest: string;
  backup?: { path: string; mode: number };
}

// 書き込もうとしたファイルを書き出す前の状態に戻し、戻せなかったファイルのエラーを返す
async function rollbackTouchedFiles(
  touchedFiles: TouchedFile[],
): Promise<string[]> {
  const errors: string[] = [];
  for (const touched of touchedFiles.toReversed()) {
    try {
      if (touched.backup) {
        await copyFile(touched.backup.path, touched.dest);
        await chmod(touched.dest, touched.backup.mode);
      } else {
        await rm(touched.dest, { force: true });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unknown error restoring file";
      const backupNote = touched.backup
        ? ` (original content is kept at ${touched.backup.path})`
        : "";
      errors.push(
        `${touched.filePath}: Failed to restore after copy failure: ${message}${backupNote}`,
      );
    }
  }
  return errors;
}

export async function exportPlugin(
  plugin: LoadedPluginDefinition,
  options: ExportOptions,
): Promise<ExportResult> {
  const result: ExportResult = {
    success: false,
    exportedDir: "",
    writtenFiles: [],
    skippedFiles: [],
    errors: [],
    validationErrors: [],
  };

  // generatePlugin は同期関数
  const generateResult = generatePlugin(plugin);

  const { plugin: generatedPlugin } = generateResult;
  result.validationErrors = generatedPlugin.validationErrors;

  // severity が error のバリデーション結果があれば、生成物が仕様違反なので書き出さずに中断する
  // （warning は書き出しを止めず、呼び出し側が validationErrors から表示する）
  const fatalValidationErrors = generatedPlugin.validationErrors.filter(
    (e) => e.severity === "error",
  );
  if (fatalValidationErrors.length > 0) {
    result.errors.push(...fatalValidationErrors.map(formatValidationError));
    return result;
  }

  const resolvedTargetDir = path.resolve(options.targetDir);

  // Create a temporary directory to stage all writes
  const tempDir = await mkdtemp(path.join(tmpdir(), "skillsmith-export-"));

  try {
    // 実行権限付きで書き出すファイル（Phase 2 で上書きコピーした後に権限を再適用する）
    const executableFiles = new Set<string>();

    // Phase 1: Write all files to the temporary directory
    for (const file of generatedPlugin.files) {
      const targetFilePath = path.resolve(resolvedTargetDir, file.path);

      // Path traversal check
      if (!isWithinDirectory(targetFilePath, resolvedTargetDir)) {
        result.errors.push(
          `${file.path}: Path traversal detected - file path escapes target directory`,
        );
        continue;
      }

      const tempFilePath = path.join(tempDir, file.path);
      const tempFileDir = path.dirname(tempFilePath);

      // Check overwrite against the actual target directory
      if (!options.overwrite) {
        try {
          await access(targetFilePath);
          result.skippedFiles.push(file.path);
          continue;
        } catch {
          // File does not exist in target, proceed to write
        }
      }

      try {
        await mkdir(tempFileDir, { recursive: true });
        await writeFile(tempFilePath, file.content, {
          encoding: "utf-8",
          mode: file.executable ? EXECUTABLE_FILE_MODE : REGULAR_FILE_MODE,
        });
        result.writtenFiles.push(file.path);
        if (file.executable) {
          executableFiles.add(file.path);
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unknown error writing file";
        result.errors.push(`${file.path}: ${message}`);
      }
    }

    // If any errors occurred during staging, abort without modifying target
    if (result.errors.length > 0) {
      result.writtenFiles = [];
      return result;
    }

    // Phase 2: Copy staged files from temp to target directory
    // 上書きする前の既存ファイルは控えを取っておき、途中で失敗したら書き出す前の状態に戻す
    const touchedFiles: TouchedFile[] = [];
    let backupDir: string | undefined;
    try {
      for (const filePath of result.writtenFiles) {
        const src = path.join(tempDir, filePath);
        const dest = path.join(resolvedTargetDir, filePath);
        const destDir = path.dirname(dest);

        const existing = await stat(dest).catch(() => undefined);
        if (existing?.isFile()) {
          backupDir ??= await mkdtemp(
            path.join(tmpdir(), "skillsmith-export-backup-"),
          );
          const backupPath = path.join(backupDir, filePath);
          await mkdir(path.dirname(backupPath), { recursive: true });
          await copyFile(dest, backupPath);
          touchedFiles.push({
            filePath,
            dest,
            backup: { path: backupPath, mode: existing.mode & 0o7777 },
          });
        } else if (!existing) {
          touchedFiles.push({ filePath, dest });
        }
        // ファイル以外（フォルダなど）が既にある場合は copyFile が失敗し、元の物には手を付けない

        await mkdir(destDir, { recursive: true });
        await copyFile(src, dest);
        // copyFile は既存ファイルを上書きしてもモードを引き継がないため、明示的に付与する
        if (executableFiles.has(filePath)) {
          await chmod(dest, EXECUTABLE_FILE_MODE);
        }
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unknown error copying file";
      result.errors.push(
        `Failed to copy files to target directory: ${message}`,
      );
      // Rollback: 途中まで書かれた可能性のある失敗したファイルも含め、後ろから順に戻す
      const restoreErrors = await rollbackTouchedFiles(touchedFiles);
      result.errors.push(...restoreErrors);
      if (backupDir && restoreErrors.length === 0) {
        await rm(backupDir, { recursive: true, force: true }).catch(() => {
          // Best-effort cleanup; ignore errors
        });
      }
      result.writtenFiles = [];
      return result;
    }

    if (backupDir) {
      await rm(backupDir, { recursive: true, force: true }).catch(() => {
        // Best-effort cleanup; ignore errors
      });
    }

    result.exportedDir = resolvedTargetDir;
    result.success = true;
  } finally {
    // Clean up temporary directory
    await rm(tempDir, { recursive: true, force: true }).catch(() => {
      // Best-effort cleanup; ignore errors
    });
  }

  return result;
}
