import { isSafeFilename } from "../core/path-validation.server";
import { ERROR_CODES } from "../types/constants";
import type { GeneratedFile, GenerationValidationError } from "./types";

// サポートファイルの入力データ
interface SupportFileInput {
  filename: string;
  content: string;
}

export interface SupportFilesResult {
  files: GeneratedFile[];
  errors: GenerationValidationError[];
}

/**
 * コンポーネントのサポートファイル（template.md, reference.md等）を生成する。
 * ".." を含む名前や絶対パスなど安全でないファイル名のファイルは出力せず、
 * 書き出されないことに気づけるよう severity: "error" のエラーを返す。
 *
 * @param componentDir - コンポーネントのディレクトリパス（例: "skills/my-skill"）
 * @param files - サポートファイルデータ
 * @param skillName - トレーサビリティ用スキル名
 */
export function generateSupportFiles(
  componentDir: string,
  files: SupportFileInput[],
  skillName: string,
): SupportFilesResult {
  const result: SupportFilesResult = { files: [], errors: [] };
  for (const f of files) {
    if (!isSafeFilename(f.filename)) {
      result.errors.push({
        severity: "error",
        code: ERROR_CODES.UNSAFE_SUPPORT_FILENAME,
        message: `Unsafe support file name in skill "${skillName}": ${JSON.stringify(f.filename)} (must be a non-empty relative path inside the skill directory, without ".." segments)`,
        skillName,
        field: "files",
      });
      continue;
    }
    result.files.push({
      path: `${componentDir}/${f.filename}`,
      content: f.content.endsWith("\n") ? f.content : f.content + "\n",
      skillName,
    });
  }
  return result;
}
