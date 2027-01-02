// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchPlugin } from "../../src/api-client";
import Root, { ErrorBoundary } from "../root";

// jsdom には EventSource がないため、サーバーからの SSE 通知を手で発火できる偽物に差し替える
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  private listeners = new Map<string, Set<() => void>>();

  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)?.add(listener);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    this.closed = true;
  }

  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

// 開いている /api/events の購読すべてに marketplaces-changed を通知する
function emitMarketplacesChanged() {
  for (const es of FakeEventSource.instances) {
    if (!es.closed && es.url === "/api/events") es.emit("marketplaces-changed");
  }
}

describe("Root / ErrorBoundary のライブリロード", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("子ルートの loader が失敗してエラー画面になっても、marketplaces-changed で再読み込みされて元の画面に戻る", async () => {
    // 1 回目は plugin.ts の構文エラーで 500、直した後は成功する loader
    let broken = true;
    const loader = vi.fn(async () => {
      if (broken) {
        throw new Response("Internal Server Error", {
          status: 500,
          statusText: "Internal Server Error",
        });
      }
      return { name: "my-plugin" };
    });

    const router = createMemoryRouter(
      [
        {
          path: "/",
          Component: Root,
          ErrorBoundary,
          children: [
            {
              path: "plugins/:id",
              loader,
              Component: () => <p>plugin detail</p>,
            },
          ],
        },
      ],
      { initialEntries: ["/plugins/my-plugin"] },
    );

    render(<RouterProvider router={router} />);

    expect(await screen.findByText("500 Error")).toBeTruthy();

    // plugin.ts を直して保存した通知
    broken = false;
    await act(async () => {
      emitMarketplacesChanged();
    });

    expect(await screen.findByText("plugin detail")).toBeTruthy();
    expect(screen.queryByText("500 Error")).toBeNull();
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

describe("ErrorBoundary の原因表示", () => {
  beforeEach(() => {
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("プラグインの読み込みに失敗したとき、API が返した原因のメッセージを表示する", async () => {
    // サーバーがサポートファイルの欠落で返す 500 応答
    const message =
      "サポートファイルが見つかりません: /mp/plugins/bad/skills/greet/nope.md";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: message }), {
            status: 500,
            statusText: "Internal Server Error",
            headers: { "content-type": "application/json" },
          }),
      ),
    );

    const router = createMemoryRouter(
      [
        {
          path: "/",
          Component: Root,
          ErrorBoundary,
          children: [
            {
              path: "marketplaces/:id/plugins/:name",
              loader: ({ params }) =>
                fetchPlugin(params.id as string, params.name as string),
              Component: () => <p>plugin detail</p>,
            },
          ],
        },
      ],
      { initialEntries: ["/marketplaces/mp/plugins/bad"] },
    );

    render(<RouterProvider router={router} />);

    expect(await screen.findByText("500 Error")).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
  });
});
