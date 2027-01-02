import type { LoadedPluginDefinition } from "@warabi1062/skillsmith-core/types";
import type {
  MarketplaceMeta,
  PluginMeta,
} from "@warabi1062/skillsmith-core/loader";

// API がエラー本文として返す JSON（{ error: message }）から原因のメッセージを取り出す
async function readErrorMessage(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: unknown } | null;
    return typeof body?.error === "string" ? body.error : undefined;
  } catch {
    // JSON でない本文（Express 標準の HTML など）は原因として扱わない
    return undefined;
  }
}

// fetch ラッパー: 非 200 の場合 Response を throw することで React Router v7 の
// ErrorBoundary / isRouteErrorResponse 経由で 404/500 を表現する。
// API が返した原因のメッセージは JSON 本文 { error } として載せ、error.data から読めるようにする
async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const message = await readErrorMessage(res);
    throw new Response(JSON.stringify({ error: message }), {
      status: res.status,
      statusText: res.statusText,
      headers: { "content-type": "application/json" },
    });
  }
  return (await res.json()) as T;
}

export const fetchMarketplaces = (): Promise<MarketplaceMeta[]> =>
  getJson<MarketplaceMeta[]>("/api/marketplaces");

export const fetchMarketplace = (
  id: string,
): Promise<{ marketplaceId: string; plugins: PluginMeta[] }> =>
  getJson<{ marketplaceId: string; plugins: PluginMeta[] }>(
    `/api/marketplaces/${encodeURIComponent(id)}`,
  );

export const fetchPlugin = (
  id: string,
  name: string,
): Promise<{
  plugin: LoadedPluginDefinition;
  pluginId: string;
  marketplaceId: string;
}> =>
  getJson<{
    plugin: LoadedPluginDefinition;
    pluginId: string;
    marketplaceId: string;
  }>(
    `/api/marketplaces/${encodeURIComponent(id)}/plugins/${encodeURIComponent(name)}`,
  );
