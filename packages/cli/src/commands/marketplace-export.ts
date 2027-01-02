import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { registerCommand } from "../router";
import { createOutput } from "../output";
import { parseCommandArgs } from "../command-utils";
import {
  loadPluginDefinition,
  loadMarketplaceDefinition,
} from "@warabi1062/skillsmith-core/loader";
import { exportPlugin } from "@warabi1062/skillsmith-core/exporter";
import {
  generateMarketplaceJson,
  generatePlugin,
} from "@warabi1062/skillsmith-core/generator";
import type { GenerationValidationError } from "@warabi1062/skillsmith-core/generator";

// exporter の formatValidationError と同じ形式で、書き出し前の検証エラーを整形する
function formatValidationError(error: GenerationValidationError): string {
  const location = error.field ?? error.skillName;
  const prefix = location ? `${location}: ` : "";
  return `${prefix}${error.message} [${error.code}]`;
}

export function registerMarketplaceExportCommand(): void {
  registerCommand({
    entity: "marketplace",
    action: "export",
    description:
      "marketplace内の全プラグインを一括エクスポート（marketplace.json含む）",
    handler: async (ctx) => {
      const output = createOutput(ctx.options);

      const { values, positionals } = parseCommandArgs(ctx.args, {
        output: { type: "string" },
      });

      // --output は必須
      const outputDir = values.output as string | undefined;
      if (!outputDir) {
        output.error({
          type: "validation",
          message: "--output オプションは必須です",
        });
        return 1;
      }

      // positional 引数で marketplace ディレクトリのパスを取得
      const marketplaceDir = positionals[0];
      if (!marketplaceDir) {
        output.error({
          type: "validation",
          message: "marketplaceディレクトリのパスを指定してください",
        });
        return 1;
      }

      const resolvedMarketplaceDir = path.resolve(marketplaceDir);
      const pluginsDir = path.join(resolvedMarketplaceDir, "plugins");

      // marketplace.ts を読み込み
      let marketplaceDef;
      try {
        marketplaceDef = await loadMarketplaceDefinition(
          resolvedMarketplaceDir,
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "予期しないエラーが発生しました";
        output.error({ type: "execution", message });
        return 1;
      }

      // marketplace.json を先に生成する。name や owner.name の欠落は marketplaceDef だけで
      // 判定できるので、出力先に何か書く前に止める
      const { file: marketplaceFile, errors: marketplaceErrors } =
        generateMarketplaceJson(marketplaceDef);

      const fatalErrors = marketplaceErrors.filter(
        (e) => e.severity === "error",
      );
      if (fatalErrors.length > 0) {
        output.error(
          fatalErrors.map((e) => ({
            type: "validation" as const,
            message: e.message,
            context: "marketplace.json",
          })),
        );
        return 1;
      }

      // warning（プラグイン0件など）は書き出しを止めないが、成功出力で見せる
      const marketplaceWarnings = marketplaceErrors
        .filter((e) => e.severity === "warning")
        .map((e) => `marketplace.json: ${e.message}`);

      // 書き出す前に全プラグインを読み込んで検証する。1つでも失敗したら何も書かずに止め、
      // 出力先を「一部のプラグインだけ新しく、marketplace.json は古い」状態にしない
      const loadedPlugins: {
        name: string;
        plugin: Awaited<ReturnType<typeof loadPluginDefinition>>;
      }[] = [];
      const preflightFailures: { name: string; error: string }[] = [];

      for (const pluginDef of marketplaceDef.plugins) {
        const pluginDirPath = path.join(pluginsDir, pluginDef.name);
        try {
          const plugin = await loadPluginDefinition(pluginDirPath);
          // exportPlugin と同じく、severity が error のバリデーション結果があれば書き出せない
          const fatalValidationErrors = generatePlugin(
            plugin,
          ).plugin.validationErrors.filter((e) => e.severity === "error");
          if (fatalValidationErrors.length > 0) {
            preflightFailures.push({
              name: pluginDef.name,
              error: fatalValidationErrors
                .map(formatValidationError)
                .join("; "),
            });
            continue;
          }
          loadedPlugins.push({ name: pluginDef.name, plugin });
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : "予期しないエラーが発生しました";
          preflightFailures.push({ name: pluginDef.name, error: message });
        }
      }

      if (preflightFailures.length > 0) {
        output.error(
          preflightFailures.map((f) => ({
            type: "execution" as const,
            message: f.error,
            context: f.name,
          })),
        );
        return 1;
      }

      // marketplace.plugins の順序で各プラグインをエクスポート
      const results: {
        name: string;
        success: boolean;
        error?: string;
        warnings?: string[];
      }[] = [];

      for (const { name, plugin } of loadedPlugins) {
        try {
          // プラグインごとに plugins/{name}/ 配下に出力
          const pluginOutputDir = path.join(outputDir, "plugins", name);
          const result = await exportPlugin(plugin, {
            targetDir: pluginOutputDir,
            overwrite: true,
          });

          if (!result.success) {
            results.push({
              name,
              success: false,
              error: result.errors.join("; "),
            });
          } else {
            // severity が warning のバリデーション結果は書き出しを止めないが、ユーザーに見せる
            const warnings = result.validationErrors
              .filter((e) => e.severity === "warning")
              .map((e) => (e.field ? `${e.field}: ${e.message}` : e.message));
            results.push({
              name,
              success: true,
              ...(warnings.length > 0 ? { warnings } : {}),
            });
          }
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : "予期しないエラーが発生しました";
          results.push({
            name,
            success: false,
            error: message,
          });
        }
      }

      const failed = results.filter((r) => !r.success);
      if (failed.length > 0) {
        output.error(
          failed.map((f) => ({
            type: "execution" as const,
            message: f.error ?? "不明なエラー",
            context: f.name,
          })),
        );
        return 1;
      }

      // marketplace.json をファイルに書き出し
      const resolvedOutputDir = path.resolve(outputDir);
      const marketplaceJsonPath = path.join(
        resolvedOutputDir,
        marketplaceFile.path,
      );
      const marketplaceJsonDir = path.dirname(marketplaceJsonPath);
      try {
        await mkdir(marketplaceJsonDir, { recursive: true });
        await writeFile(marketplaceJsonPath, marketplaceFile.content, "utf-8");
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "予期しないエラーが発生しました";
        output.error({
          type: "io",
          message: `marketplace.json の書き出しに失敗しました: ${message}`,
          context: marketplaceJsonPath,
        });
        return 1;
      }

      // marketplace.json の warning に続けて、プラグイン名を接頭辞にしたプラグインの warning を並べる
      const warnings = [
        ...marketplaceWarnings,
        ...results.flatMap((r) =>
          (r.warnings ?? []).map((w) => `${r.name}: ${w}`),
        ),
      ];

      output.success({
        marketplace: resolvedMarketplaceDir,
        exportedPlugins: results.map((r) => r.name),
        marketplaceJson: marketplaceJsonPath,
        outputDir,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
      return 0;
    },
  });
}
