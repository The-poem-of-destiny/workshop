import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestJson } from "../web/src/lib/api-client";
import {
  ApiError,
  formatApiErrorMessage,
  formatEmbeddedApiError,
  formatUserErrorDetail,
  type UserFacingError,
} from "../web/src/lib/api-errors";

// Dynamic path indirection keeps apps/worker/tsconfig.json (non-JSX) clean while web/tsconfig.json typechecks .tsx.
const errorStatePath = "../web/src/components/ui/error-state.tsx";
const confirmDialogPath = "../web/src/components/ui/confirm-dialog.tsx";
const dialogPath = "../web/src/components/ui/dialog.tsx";
const collectionsManagerPath = "../web/src/features/collections/CollectionsManager.tsx";
const projectCollectionsPath = "../web/src/features/collections/ProjectCollectionsField.tsx";
const inboxDialogPath = "../web/src/features/notifications/InboxDialog.tsx";
const submissionHistoryPath = "../web/src/features/projects/authoring/SubmissionHistory.tsx";
const reviewQueuePath = "../web/src/features/review/ReviewQueue.tsx";
const bannerPath = "../web/src/features/catalogue/CatalogueScope.tsx";

const { LoadErrorPanel, InlineErrorBanner, RequestIdBadge } = (await import(errorStatePath)) as {
  LoadErrorPanel: ComponentType<Record<string, unknown>>;
  InlineErrorBanner: ComponentType<Record<string, unknown>>;
  RequestIdBadge: ComponentType<Record<string, unknown>>;
};
const { ConfirmProvider } = (await import(confirmDialogPath)) as {
  ConfirmProvider: ComponentType<{ children: unknown }>;
};
const { Dialog } = (await import(dialogPath)) as {
  Dialog: ComponentType<{ open?: boolean; children?: unknown }>;
};
const { CollectionsManager, CollectionProjectsFieldset } = (await import(collectionsManagerPath)) as {
  CollectionsManager: ComponentType<Record<string, unknown>>;
  CollectionProjectsFieldset: ComponentType<Record<string, unknown>>;
};
const { ProjectCollectionsField } = (await import(projectCollectionsPath)) as {
  ProjectCollectionsField: ComponentType<Record<string, unknown>>;
};
const { InboxDialogContent } = (await import(inboxDialogPath)) as {
  InboxDialogContent: ComponentType<Record<string, unknown>>;
};
const { SubmissionHistory } = (await import(submissionHistoryPath)) as {
  SubmissionHistory: ComponentType<Record<string, unknown>>;
};
const { ReviewQueue } = (await import(reviewQueuePath)) as {
  ReviewQueue: ComponentType<Record<string, unknown>>;
};
const { CollectionAuthorBanner } = (await import(bannerPath)) as {
  CollectionAuthorBanner: ComponentType<Record<string, unknown>>;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

async function expectApiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (reason) {
    expect(reason).toBeInstanceOf(ApiError);
    return reason as ApiError;
  }
  throw new Error("Expected promise to reject with ApiError");
}

describe("API error requestId capture and 5xx wording", () => {
  it("captures requestId from body.error.requestId first, then x-request-id, then cf-ray", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "internal_error",
              message: "D1_ERROR: no such table: projects",
              requestId: "req-from-body",
            },
          }),
          {
            status: 500,
            headers: {
              "content-type": "application/json",
              "x-request-id": "req-from-header",
              "cf-ray": "ray-from-cf",
            },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: "internal_error", message: "boom" } }), {
          status: 503,
          headers: {
            "content-type": "application/json",
            "x-request-id": "req-from-header",
            "cf-ray": "ray-from-cf",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response("<html><body>502 Bad Gateway</body></html>", {
          status: 502,
          headers: {
            "content-type": "text/html",
            "cf-ray": "8f1234abcd-SJC",
          },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const err1 = await expectApiError(requestJson("/api/v1/test"));
    expect(err1.requestId).toBe("req-from-body");
    expect(err1.message).toBe("服务器处理请求时出错，请稍后重试。");
    expect(err1.message).not.toContain("D1_ERROR");
    expect(err1.message).not.toContain("projects");
    const detail1 = formatUserErrorDetail(err1);
    expect(detail1.requestId).toBe("req-from-body");
    expect(detail1.detail).toContain("HTTP 500 (internal_error) · req-from-body");

    const err2 = await expectApiError(requestJson("/api/v1/test"));
    expect(err2.requestId).toBe("req-from-header");
    expect(err2.message).toBe("服务暂时繁忙或正在恢复，请稍后重试。");

    const err3 = await expectApiError(requestJson("/api/v1/test"));
    expect(err3.requestId).toBe("8f1234abcd-SJC");
    expect(err3.message).toBe("服务暂时繁忙或正在恢复，请稍后重试。");
  });

  it("distinguishes 500 vs 502/503/504 while preserving maintenance and quota messages", () => {
    expect(formatApiErrorMessage(500, "internal_error", "Internal Server Error")).toBe(
      "服务器处理请求时出错，请稍后重试。",
    );
    expect(formatApiErrorMessage(502, null, "")).toBe("服务暂时繁忙或正在恢复，请稍后重试。");
    expect(formatApiErrorMessage(503, null, "Service Unavailable")).toBe("服务暂时繁忙或正在恢复，请稍后重试。");
    expect(formatApiErrorMessage(504, null, "Gateway Timeout")).toBe("服务暂时繁忙或正在恢复，请稍后重试。");
    expect(formatApiErrorMessage(503, "maintenance", "Maintenance")).toBe("工坊正在维护中，请稍后刷新页面再试。");
    expect(formatApiErrorMessage(503, "quota_exceeded", "Daily limit exceeded")).toBe(
      "今日云端服务额度已用完，请稍后再试。",
    );

    // Reject control/whitespace characters in requestId.
    const badReqId = new ApiError(500, "Error", "internal_error", "boom", null, "bad\nheader");
    expect(badReqId.requestId).toBeNull();
  });

  it("formats /api/v1/home embedded section errors with requestId and status mapping", () => {
    const embedded500 = formatEmbeddedApiError({
      code: "internal_error",
      message: "SQLITE_BUSY",
      requestId: "home-req-1",
    });
    expect(embedded500.message).toBe("服务器处理请求时出错，请稍后重试。");
    expect(embedded500.requestId).toBe("home-req-1");
    expect(embedded500.detail).toBe("HTTP 500 (internal_error) · home-req-1");

    const embeddedQuota = formatEmbeddedApiError({
      code: "quota_exceeded",
      message: "今日额度已达上限",
      details: "Reset at 00:00 UTC",
      requestId: "home-req-2",
    });
    expect(embeddedQuota.message).toBe("今日额度已达上限");
    expect(embeddedQuota.requestId).toBe("home-req-2");
    expect(embeddedQuota.detail).toContain("HTTP 503 (quota_exceeded) · home-req-2");
    expect(embeddedQuota.detail).toContain("Reset at 00:00 UTC");
  });
});

describe("Shared error primitives and false-empty-state guards", () => {
  const sampleError: UserFacingError = {
    message: "服务器处理请求时出错，请稍后重试。",
    detail: "HTTP 500 (internal_error) · req-ui-99",
    requestId: "req-ui-99",
  };

  it("renders RequestIdBadge, InlineErrorBanner, and LoadErrorPanel with diagnostic info and retry affordance", () => {
    const emptyBadge = renderToStaticMarkup(createElement(RequestIdBadge, { requestId: null }));
    expect(emptyBadge).toBe("");

    const panel = renderToStaticMarkup(
      createElement(LoadErrorPanel, {
        title: "无法加载我的项目",
        description: "这只是暂时读取失败，您已创建的作品与草稿不会因此丢失。",
        error: sampleError,
        onRetry: () => {},
      }),
    );
    expect(panel).toContain('role="alert"');
    expect(panel).toContain("无法加载我的项目");
    expect(panel).toContain("错误编号：");
    expect(panel).toContain("req-ui-99");
    expect(panel).toContain("重新加载");
    expect(panel).toContain("<details");

    const banner = renderToStaticMarkup(
      createElement(InlineErrorBanner, {
        title: "刷新失败",
        error: sampleError,
        onRetry: () => {},
      }),
    );
    expect(banner).toContain('role="alert"');
    expect(banner).toContain("req-ui-99");
    expect(banner).toContain("重试");
  });

  it("prevents false empty state and disables create in CollectionsManager and ProjectCollectionsField on load error", () => {
    const managerMarkup = renderToStaticMarkup(
      createElement(
        ConfirmProvider,
        null,
        createElement(CollectionsManager, {
          canAuthor: true,
          projects: [],
          collections: [],
          collectionsError: sampleError,
          loading: false,
          stale: false,
          onReload: async () => {},
          onDirtyChange: () => {},
          onNotice: () => {},
          onError: () => {},
        }),
      ),
    );
    expect(managerMarkup).toContain("无法加载作品合集");
    expect(managerMarkup).toContain("req-ui-99");
    expect(managerMarkup).not.toContain("还没有合集");
    const createButtons = [...managerMarkup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].filter(([, , body]) =>
      Boolean(body?.includes("新建合集")),
    );
    expect(createButtons).toHaveLength(1);
    expect(createButtons[0]![1]).toMatch(/\bdisabled(?:=""|\b)/);

    const pickerErrorMarkup = renderToStaticMarkup(
      createElement(CollectionProjectsFieldset, {
        projects: [],
        projectsError: sampleError,
        loading: false,
        selectedIds: [],
        saving: false,
        projectsFull: false,
        onToggleProject: () => {},
        onReload: () => {},
      }),
    );
    expect(pickerErrorMarkup).toContain("无法加载本人作品列表");
    expect(pickerErrorMarkup).toContain("req-ui-99");
    expect(pickerErrorMarkup).not.toContain("你还没有创建任何项目");

    const pickerLoadingMarkup = renderToStaticMarkup(
      createElement(CollectionProjectsFieldset, {
        projects: [],
        projectsError: null,
        loading: true,
        selectedIds: [],
        saving: false,
        projectsFull: false,
        onToggleProject: () => {},
        onReload: () => {},
      }),
    );
    expect(pickerLoadingMarkup).toContain("正在加载作品列表");
    expect(pickerLoadingMarkup).not.toContain("你还没有创建任何项目");

    const fieldMarkup = renderToStaticMarkup(
      createElement(ProjectCollectionsField, {
        canAuthor: true,
        projectId: "proj-1",
        initialCollectionIds: [],
        collections: [],
        collectionsError: sampleError,
        collectionsLoading: false,
        busy: false,
        setBusy: () => {},
        onSaved: async () => {},
        onReloadMemberships: async () => {},
        onDirtyChange: () => {},
        onNotice: () => {},
        onError: () => {},
      }),
    );
    expect(fieldMarkup).toContain("无法加载作品合集");
    expect(fieldMarkup).toContain("req-ui-99");
    expect(fieldMarkup).not.toContain("暂无合集");
  });

  it("prevents rendering empty inbox state alongside an error in InboxDialogContent", () => {
    const markup = renderToStaticMarkup(
      createElement(
        Dialog,
        { open: true },
        createElement(InboxDialogContent, {
          dialog: {
            items: [],
            unreadCount: 0,
            mutedDotCategories: [],
            filter: "all",
            category: "all",
            onFilterChange: () => {},
            onCategoryChange: () => {},
            onToggleMutedDotCategory: () => {},
            onResetMutedDotCategories: () => {},
            loading: false,
            loadingMore: false,
            markingAll: false,
            error: sampleError,
            hasMore: false,
            onReload: () => {},
            onLoadMore: () => {},
            onMarkRead: () => {},
            onMarkAllRead: () => {},
          },
          isReviewer: false,
          onNavigate: () => {},
          onClose: () => {},
        }),
      ),
    );
    expect(markup).toContain("无法加载站内消息");
    expect(markup).toContain("req-ui-99");
    expect(markup).not.toContain("暂无消息");
    expect(markup).not.toContain("暂无未读消息");
  });

  it("guards SubmissionHistory, ReviewQueue, and CollectionAuthorBanner against false empty or zero states", () => {
    const historyLoading = renderToStaticMarkup(
      createElement(SubmissionHistory, {
        items: [],
        loading: true,
        error: null,
        busy: false,
        onRetry: () => {},
        onWithdraw: () => {},
      }),
    );
    expect(historyLoading).toContain("正在加载提交记录");
    expect(historyLoading).not.toContain("还没有提交记录");

    const historyError = renderToStaticMarkup(
      createElement(SubmissionHistory, {
        items: [],
        loading: false,
        error: sampleError,
        busy: false,
        onRetry: () => {},
        onWithdraw: () => {},
      }),
    );
    expect(historyError).toContain("无法加载提交历史");
    expect(historyError).toContain("req-ui-99");
    expect(historyError).toContain("重新加载");
    expect(historyError).not.toContain("还没有提交记录");

    const queueErrorMarkup = renderToStaticMarkup(
      createElement(ReviewQueue, {
        decisionWarning: null,
        queue: {
          selectedId: null,
          items: [],
          counts: null,
          query: "",
          setQuery: () => {},
          loadingQueue: false,
          queueError: sampleError,
          refresh: async () => {},
          visibleItems: [],
          select: async () => {},
          moveSelection: () => {},
          prefetch: () => {},
          nextCursor: null,
          loadingMore: false,
          loadMore: async () => {},
        },
      }),
    );
    expect(queueErrorMarkup).toContain("队列加载失败");
    expect(queueErrorMarkup).toContain("req-ui-99");
    expect(queueErrorMarkup).not.toContain("当前页没有待处理提交");

    const bannerNullTotal = renderToStaticMarkup(
      createElement(CollectionAuthorBanner, {
        author: { id: "a1", name: "作者甲" },
        collection: null,
        total: null,
        onSelectAuthor: () => {},
        onSelectCollection: () => {},
        onClearScope: () => {},
      }),
    );
    expect(bannerNullTotal).toContain("作者甲");
    expect(bannerNullTotal).not.toContain("共 0 个");
  });
});
