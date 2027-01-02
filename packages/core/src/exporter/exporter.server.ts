import {
  mkdir,
  writeFile,
  access,
  copyFile,
  chmod,
  rm,
  rmdir,
  mkdtemp,
  readdir,
  lstat,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import type { LoadedPluginDefinition } from "../types/loaded";
import type { GenerationValidationError } from "../generator/types";
import { generatePlugin } from "../generator/index";
import { isWithinDirectory } from "../core/path-validation.server";
import { FILE_PATHS } from "../types/constants";

// 書き出すファイルのパーミッション
const REGULAR_FILE_MODE = 0o644;
const EXECUTABLE_FILE_MODE = 0o755; // hook スクリプト用（exec form で直接 spawn されるため実行権限が必要）

// SkillSmith が中身を管理する出力先のパス。ここにあって今回生成しなかったファイルは、
// 定義から消されたものなので overwrite: true の書き出しで出力先から消す
// （Claude Code はこれらのフォルダからスキル・エージェント・フックを見つけて読み込むため、残すと消したはずのものが動いてしまう）
const MANAGED_FILES = [FILE_PATHS.PLUGIN_JSON];
const MANAGED_DIRS = ["skills", "agents", "hooks"];

export interface ExportOptions {
  targetDir: string;
  overwrite: boolean;
}

export interface ExportResult {
  success: boolean;
  exportedDir: string;
  writtenFiles: string[];
  // 前回の書き出しで作られ、今回の定義では生成されなくなったため出力先から消したファイル
  removedFiles: string[];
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

// Phase 2 で書き込もうとした（または消した）ファイル。backup があれば書き出し前から存在していたファイル
interface TouchedFile {
  filePath: string;
  dest: string;
  backup?: { path: string; mode: number };
}

// 出力先の管理パスにある通常ファイルを、出力先からの相対パス（区切りは /）で返す
async function listManagedFiles(targetDir: string): Promise<string[]> {
  const files: string[] = [];
  for (const file of MANAGED_FILES) {
    const existing = await stat(path.join(targetDir, file)).catch(
      () => undefined,
    );
    if (existing?.isFile()) {
      files.push(file);
    }
  }
  for (const dir of MANAGED_DIRS) {
    // 管理フォルダ自体がシンボリックリンクなら、たどると出力先の外のファイルを消しかねないので飛ばす
    const dirStat = await lstat(path.join(targetDir, dir)).catch(
      () => undefined,
    );
    if (!dirStat?.isDirectory()) continue;
    const entries = await readdir(path.join(targetDir, dir), {
      recursive: true,
      withFileTypes: true,
    }).catch(() => []);
    for (const entry of entries) {
      // シンボリックリンクなど通常ファイル以外は利用者が置いたものとみなし、手を付けない
      if (!entry.isFile()) continue;
      const relative = path.relative(
        targetDir,
        path.join(entry.parentPath, entry.name),
      );
      files.push(relative.split(path.sep).join("/"));
    }
  }
  return files.toSorted();
}

// 消したファイルのフォルダが空になったら、出力先の直下までさかのぼって消す
async function removeEmptyParentDirs(
  dest: string,
  targetDir: string,
): Promise<void> {
  let dir = path.dirname(dest);
  while (dir !== targetDir && isWithinDirectory(dir, targetDir)) {
    try {
      // 空でなければ失敗するので、ほかのファイルが残っているフォルダは消えない
      await rmdir(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

// 書き込もうとしたファイルを書き出す前の状態に戻し、戻せなかったファイルのエラーを返す
async function rollbackTouchedFiles(
  touchedFiles: TouchedFile[],
): Promise<string[]> {
  const errors: string[] = [];
  for (const touched of touchedFiles.toReversed()) {
    try {
      if (touched.backup) {
        // 消したファイルはフォルダごと消えていることがあるので作り直す
        await mkdir(path.dirname(touched.dest), { recursive: true });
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
    removedFiles: [],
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
    // 今回生成したファイルの出力先からの相対パス（overwrite: false で飛ばしたものも含む）
    const generatedPaths = new Set<string>();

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

      generatedPaths.add(
        path
          .relative(resolvedTargetDir, targetFilePath)
          .split(path.sep)
          .join("/"),
      );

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

    // 管理パスにあって今回生成しなかったファイルは、定義から消されたものとして出力先から消す
    // （overwrite: false のときは既存ファイルに手を付けない）
    const staleFiles = options.overwrite
      ? (await listManagedFiles(resolvedTargetDir)).filter(
          (filePath) => !generatedPaths.has(filePath),
        )
      : [];

    // Phase 2: Remove stale files and copy staged files from temp to target directory
    // 消すファイルと上書きする前の既存ファイルは控えを取っておき、途中で失敗したら書き出す前の状態に戻す
    const touchedFiles: TouchedFile[] = [];
    let backupDir: string | undefined;
    const backupFile = async (
      filePath: string,
      dest: string,
      mode: number,
    ): Promise<TouchedFile> => {
      backupDir ??= await mkdtemp(
        path.join(tmpdir(), "skillsmith-export-backup-"),
      );
      const backupPath = path.join(backupDir, filePath);
      await mkdir(path.dirname(backupPath), { recursive: true });
      await copyFile(dest, backupPath);
      return {
        filePath,
        dest,
        backup: { path: backupPath, mode: mode & 0o7777 },
      };
    };
    try {
      for (const filePath of staleFiles) {
        const dest = path.join(resolvedTargetDir, filePath);
        const existing = await stat(dest);
        touchedFiles.push(await backupFile(filePath, dest, existing.mode));
        await rm(dest);
        await removeEmptyParentDirs(dest, resolvedTargetDir);
        result.removedFiles.push(filePath);
      }

      for (const filePath of result.writtenFiles) {
        const src = path.join(tempDir, filePath);
        const dest = path.join(resolvedTargetDir, filePath);
        const destDir = path.dirname(dest);

        const existing = await stat(dest).catch(() => undefined);
        if (existing?.isFile()) {
          touchedFiles.push(await backupFile(filePath, dest, existing.mode));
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
      result.removedFiles = [];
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
