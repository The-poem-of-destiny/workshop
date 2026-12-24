import type { InteractionStateItem } from "@workshop/contracts";
import { clsx } from "clsx";
import { Bookmark, ExternalLink, Heart, MessageSquarePlus, RefreshCcw } from "lucide-react";
import { useRef, useState } from "react";
import {
  ApiError,
  api,
  formatUserErrorDetail,
  type MeResponse,
  type ProjectSummary,
  type ReportRequiredError,
  type UserFacingError,
  withErrorPrefix,
} from "../../api";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { RequestIdBadge } from "../../components/ui/error-state";
import { WorkshopLink } from "../../lib/WorkshopLink";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import {
  DETAIL_ACTION_BTN_CLASS,
  DETAIL_HINT_CLASS,
  DETAIL_PRIMARY_BTN_CLASS,
  DETAIL_SELECT_CLASS,
  DETAIL_STATE_ERROR_CLASS,
  DETAIL_SUBTLE_BTN_CLASS,
  DETAIL_TEXTAREA_CLASS,
  RAIL_SECTION_CLASS,
} from "./detailStyles";
import type { SubscriptionMutations } from "./subscriptionUpdates";
import { type ReportDetailExitState, useReportDetailExitState } from "./useDetailExitState";
import type { ProjectInteractions } from "./useProjectInteractions";

type Interaction = InteractionStateItem;

const COMMUNITY_BTN_CLASS =
  "inline-flex min-h-8.5 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border-strong bg-surface-interactive px-1.5 py-1.5 text-center text-compact text-ink transition-colors hover:enabled:border-accent-border hover:enabled:bg-accent-soft disabled:opacity-50 max-sm:min-h-10 max-sm:gap-1 max-sm:px-1 [&_span]:truncate [&_svg]:size-3.5 [&_svg]:flex-none";

function DiscordMark() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
    </svg>
  );
}

function recommendationControls(project: ProjectSummary, interaction: Interaction | null, isAuthor: boolean) {
  // Public details can be cached, so also honor the archive reported by the private interaction state.
  if (project.archivedAt != null || interaction?.archivedAt != null) {
    return { isArchived: true, canRecommend: false, label: "版本推荐", hint: "作品已归档，无法新增或修改推荐。" };
  }
  const canRecommend = Boolean(interaction?.recommendationEligible);
  return {
    isArchived: false,
    canRecommend,
    label: interaction?.recommendation ? "编辑推荐语" : "写推荐语",
    hint: canRecommend ? null : isAuthor ? "不能推荐自己的项目。" : "订阅作品后即可推荐当前版本。",
  };
}

function RecommendationExpiryHint({ expiresAt, isStaff }: { expiresAt?: string | null; isStaff: boolean }) {
  if (!expiresAt) return null;
  if (Date.parse(expiresAt) > Date.now()) {
    return <p className={DETAIL_HINT_CLASS}>有效期至 {expiresAt.slice(0, 10)}（改评语不延长期限）</p>;
  }
  return isStaff ? (
    <p className={DETAIL_HINT_CLASS}>此编辑推荐已过期，仅保留为历史推荐语（修改评语不会重新进入编辑推荐池）。</p>
  ) : null;
}

export function ProjectCommunity({
  project,
  discordThreadUrl,
  loggedIn,
  currentUser,
  onLogin,
  onError,
  subscriptionMutations,
  interactions,
  onDiscordPrompt,
  reportDetailExitState,
}: {
  project: ProjectSummary;
  discordThreadUrl: string | null | undefined;
  loggedIn: boolean;
  currentUser?: MeResponse["user"] | null;
  onLogin: () => void;
  onError: ReportRequiredError;
  subscriptionMutations: SubscriptionMutations;
  interactions: ProjectInteractions;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
  reportDetailExitState: ReportDetailExitState;
}) {
  const isAuthor = Boolean(currentUser && currentUser.id === project.author.id);
  const isStaff = currentUser?.role === "reviewer" || currentUser?.role === "owner";
  const {
    interaction,
    setInteraction,
    status: interactionStatus,
    error: interactionError,
    reload,
    refresh,
  } = interactions;
  const { isArchived, canRecommend, label, hint } = recommendationControls(project, interaction, isAuthor);
  const likePending = useRef(false);
  const [likeSaving, setLikeSaving] = useState(false);
  const subscriptionSaving = subscriptionMutations.pendingWrites.has(project.id);
  const recommendationPending = useRef(false);
  const [editedComment, setEditedComment] = useState<string | null>(null);
  const recommendationComment = editedComment ?? interaction?.recommendation?.comment ?? "";
  const defaultDurationDays = 30;
  const [durationDays, setDurationDays] = useState<14 | 30>(defaultDurationDays);
  const [recommendationSaving, setRecommendationSaving] = useState(false);
  const [recommendationStatus, setRecommendationStatus] = useState<string | null>(null);
  const [recommendationError, setRecommendationError] = useState<UserFacingError | null>(null);
  const [recommendationOpen, setRecommendationOpen] = useState(false);
  const needsDuration = isStaff && canRecommend && !interaction?.recommendation?.expiresAt;
  const recommendationDirty =
    recommendationComment !== (interaction?.recommendation?.comment ?? "") ||
    (needsDuration && durationDays !== defaultDurationDays);
  useReportDetailExitState(reportDetailExitState, "recommendation", recommendationDirty, recommendationSaving);
  const saveRecommendation = (remove: boolean): void => {
    const projectVersionId = remove ? interaction?.recommendation?.projectVersionId : project.publishedVersionId;
    if (!loggedIn || !interaction || !projectVersionId || recommendationPending.current) return;
    if (!remove && !canRecommend) return;
    const comment = recommendationComment.trim();
    if (!remove && !comment) {
      setRecommendationError({ message: "请填写推荐语后再提交。", detail: null });
      return;
    }
    recommendationPending.current = true;
    setRecommendationSaving(true);
    setRecommendationStatus(null);
    setRecommendationError(null);
    void api
      .playerRecommendation(
        project.id,
        {
          projectVersionId,
          ...(remove ? {} : { comment, ...(needsDuration ? { durationDays } : {}) }),
        },
        remove,
      )
      .then((res) => {
        setInteraction((value) => ({
          ...value,
          recommendation: remove
            ? null
            : {
                projectVersionId,
                comment,
                expiresAt: res.expiresAt ?? value.recommendation?.expiresAt ?? null,
              },
        }));
        setEditedComment(remove ? "" : comment);
        setDurationDays(defaultDurationDays);
        setRecommendationStatus(remove ? "当前版本推荐已撤回。" : "当前版本推荐已保存。");
      })
      .catch((reason) => {
        if (reason instanceof ApiError) {
          const detailReason = (reason.details as { reason?: string } | undefined)?.reason;
          if (reason.status === 403 && detailReason === "subscription_required") {
            setInteraction((value) => ({ ...value, subscribed: false, recommendationEligible: false }));
            setRecommendationError({
              message: "订阅作品后即可撰写或更新本版推荐。",
              detail: null,
              ...(reason.requestId ? { requestId: reason.requestId } : {}),
            });
            return;
          }
          if (reason.status === 400 || reason.status === 403 || reason.status === 409) {
            setRecommendationError(formatUserErrorDetail(reason));
            return;
          }
        }
        setRecommendationError(withErrorPrefix("保存失败：", reason));
      })
      .finally(() => {
        recommendationPending.current = false;
        setRecommendationSaving(false);
      });
  };
  return (
    <section className={RAIL_SECTION_CLASS} aria-label="社区互动">
      {discordThreadUrl ? (
        <WorkshopLink
          className="flex min-h-13 items-center gap-2.5 rounded-lg border border-indigo-400/40 bg-[#181b2a] px-3 py-2 text-indigo-50 no-underline transition-colors hover:border-indigo-400/70 hover:bg-[#202541]"
          href={discordThreadUrl}
          onClick={(event) => {
            if (!onDiscordPrompt) return;
            event.preventDefault();
            onDiscordPrompt({ projectTitle: project.title, threadUrl: discordThreadUrl });
          }}
        >
          <span
            className="grid size-8.5 flex-none place-items-center rounded-lg bg-[#5865f2] text-white [&_svg]:size-4.5"
            aria-hidden="true"
          >
            <DiscordMark />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block text-sm font-semibold leading-tight text-indigo-50">Discord 讨论帖</strong>
            <small className="mt-0.5 block text-xs leading-tight text-indigo-200/80">
              联系作者 · 提问 · 建议 · 反馈问题
            </small>
          </span>
          <ExternalLink className="size-3.5 flex-none text-indigo-200" aria-hidden="true" />
        </WorkshopLink>
      ) : null}
      <div className="grid grid-cols-3 gap-2 max-sm:gap-1.5">
        <button
          type="button"
          className={clsx(
            COMMUNITY_BTN_CLASS,
            interaction?.liked &&
              "border-rose-400/45 bg-rose-500/15 text-rose-200 [&_svg]:fill-rose-400 [&_svg]:text-rose-400",
          )}
          disabled={loggedIn && (interaction === null || likeSaving)}
          aria-pressed={loggedIn ? Boolean(interaction?.liked) : undefined}
          onClick={() => {
            if (!loggedIn) {
              onLogin();
              return;
            }
            if (likePending.current) return;
            likePending.current = true;
            setLikeSaving(true);
            const next = !interaction?.liked;
            void api
              .setLike(project.id, next)
              .then(() => {
                setInteraction((value) => ({ ...value, liked: next }));
                void refresh(project.id);
              })
              .catch((reason) => onError(formatUserErrorDetail(reason)))
              .finally(() => {
                likePending.current = false;
                setLikeSaving(false);
              });
          }}
        >
          <Heart aria-hidden="true" fill={interaction?.liked ? "currentColor" : "none"} />
          <span>{interaction?.liked ? "已点赞" : "点赞"}</span>
        </button>
        <button
          type="button"
          className={clsx(
            COMMUNITY_BTN_CLASS,
            interaction?.subscribed &&
              "border-amber-400/50 bg-amber-400/15 text-amber-200 [&_svg]:fill-amber-400 [&_svg]:text-amber-400",
          )}
          disabled={loggedIn && (interaction === null || subscriptionSaving)}
          aria-pressed={loggedIn ? Boolean(interaction?.subscribed) : undefined}
          onClick={() => {
            if (!loggedIn) {
              onLogin();
              return;
            }
            const next = !interaction?.subscribed;
            void subscriptionMutations
              .writeSubscription(project, next)
              .then((applied) => {
                if (!applied) return;
                // Show the confirmed subscription promptly; refresh supplies the server's interaction state.
                setInteraction((value) => ({
                  ...value,
                  subscribed: next,
                  recommendationEligible: !isArchived && !isAuthor && (isStaff || next),
                }));
              })
              .catch((reason) => onError(formatUserErrorDetail(reason)));
          }}
        >
          <Bookmark aria-hidden="true" fill={interaction?.subscribed ? "currentColor" : "none"} />
          <span>{interaction?.subscribed ? "已订阅" : "订阅"}</span>
        </button>
        <button
          type="button"
          className={COMMUNITY_BTN_CLASS}
          disabled={loggedIn && interactionStatus !== "ready"}
          aria-expanded={loggedIn ? recommendationOpen : undefined}
          onClick={() => {
            if (!loggedIn) {
              onLogin();
              return;
            }
            setRecommendationOpen((value) => !value);
          }}
        >
          <MessageSquarePlus aria-hidden="true" />
          <span>{recommendationOpen ? "收起推荐" : label}</span>
        </button>
      </div>
      {loggedIn && interactionStatus === "loading" ? (
        <p className={DETAIL_HINT_CLASS} role="status">
          正在加载互动状态…
        </p>
      ) : null}
      {loggedIn && interactionStatus === "error" ? (
        <div className={DETAIL_STATE_ERROR_CLASS} role="alert">
          <div className="min-w-0 flex-1">
            <p className="m-0 [overflow-wrap:anywhere]">
              {interactionError ? `互动状态加载失败：${interactionError.message}` : "互动状态加载失败。"}
            </p>
            <RequestIdBadge requestId={interactionError?.requestId} tone="danger" />
            <DiagnosticDetails detail={interactionError?.detail} tone="danger" />
          </div>
          <button type="button" className={DETAIL_SUBTLE_BTN_CLASS} onClick={reload}>
            <RefreshCcw aria-hidden="true" />
            重试
          </button>
        </div>
      ) : null}
      {loggedIn && interactionStatus === "unavailable" ? (
        <p className={DETAIL_HINT_CLASS}>此项目当前不可互动。</p>
      ) : null}
      {loggedIn && interactionStatus === "ready" && !recommendationOpen && interaction?.recommendation ? (
        <p className="m-0 whitespace-pre-wrap rounded border-l-2 border-l-accent bg-accent-soft px-2.5 py-2 text-compact leading-normal text-ink [overflow-wrap:anywhere]">
          {interaction.recommendation.comment || "已推荐当前版本（未填写说明）"}
        </p>
      ) : null}
      {loggedIn && interactionStatus === "ready" && recommendationOpen ? (
        <section className="flex flex-col gap-2.5 border-t border-dashed border-border pt-2.5" aria-label="版本推荐">
          <h4 className="m-0 text-compact font-semibold text-ink">{isStaff ? "编辑推荐" : "推荐当前版本"}</h4>
          {hint ? <p className={DETAIL_HINT_CLASS}>{hint}</p> : null}
          {needsDuration ? (
            <label className="m-0 flex flex-col gap-1.5">
              <span className="text-compact leading-snug text-muted">有效期</span>
              <select
                className={DETAIL_SELECT_CLASS}
                value={durationDays}
                disabled={recommendationSaving}
                onChange={(event) => setDurationDays(Number(event.target.value) === 14 ? 14 : 30)}
              >
                <option value={14}>14 天</option>
                <option value={30}>30 天</option>
              </select>
            </label>
          ) : null}
          <RecommendationExpiryHint expiresAt={interaction?.recommendation?.expiresAt} isStaff={isStaff} />
          <label className="m-0 flex flex-col gap-1.5">
            <span className="text-compact leading-snug text-muted">推荐语（必填）</span>
            <textarea
              className={DETAIL_TEXTAREA_CLASS}
              rows={2}
              maxLength={2000}
              placeholder="写一句游玩感受或推荐理由（公开展示）"
              value={recommendationComment}
              disabled={!canRecommend || recommendationSaving}
              onChange={(event) => {
                setEditedComment(event.target.value);
                setRecommendationStatus(null);
                setRecommendationError(null);
              }}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={DETAIL_PRIMARY_BTN_CLASS}
              disabled={
                !canRecommend || recommendationSaving || !project.publishedVersionId || !recommendationComment.trim()
              }
              onClick={() => saveRecommendation(false)}
            >
              {recommendationSaving ? "处理中…" : interaction?.recommendation ? "更新当前版本推荐" : "推荐当前版本"}
            </button>
            {interaction?.recommendation ? (
              <button
                type="button"
                className={DETAIL_ACTION_BTN_CLASS}
                disabled={recommendationSaving}
                onClick={() => saveRecommendation(true)}
              >
                撤回当前版本推荐
              </button>
            ) : null}
          </div>
          {recommendationStatus ? (
            <p className="m-0 text-compact text-muted" role="status">
              {recommendationStatus}
            </p>
          ) : null}
          {recommendationError ? (
            <div className="flex flex-col gap-1 text-compact text-danger" role="alert">
              <p className="m-0 [overflow-wrap:anywhere]">{recommendationError.message}</p>
              <RequestIdBadge requestId={recommendationError.requestId} tone="danger" className="mt-0 self-start" />
              <DiagnosticDetails detail={recommendationError.detail} tone="danger" />
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
