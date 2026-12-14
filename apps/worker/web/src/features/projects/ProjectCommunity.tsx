import type { InteractionStateItem } from "@workshop/contracts";
import { Bookmark, ExternalLink, Heart, MessageSquarePlus, RefreshCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, api, formatUserError, type MeResponse, type ProjectSummary } from "../../api";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";

type Interaction = InteractionStateItem;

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
    return <p className="hint">有效期至 {expiresAt.slice(0, 10)}（改评语不延长期限）</p>;
  }
  return isStaff ? (
    <p className="hint">此编辑推荐已过期，仅保留为历史推荐语（修改评语不会重新进入编辑推荐池）。</p>
  ) : null;
}

export function ProjectCommunity({
  project,
  discordThreadUrl,
  loggedIn,
  currentUser,
  onLogin,
  onError,
  onSubscriptionChange,
  onDiscordPrompt,
}: {
  project: ProjectSummary;
  discordThreadUrl: string | null | undefined;
  loggedIn: boolean;
  currentUser?: MeResponse["user"] | null;
  onLogin: () => void;
  onError: (message: string) => void;
  onSubscriptionChange: (projectId: string, subscribed: boolean) => void;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
}) {
  const isAuthor = Boolean(currentUser && currentUser.id === project.author.id);
  const isStaff = currentUser?.role === "reviewer" || currentUser?.role === "owner";
  const [interaction, setInteraction] = useState<Interaction | null>(null);
  const { isArchived, canRecommend, label, hint } = recommendationControls(project, interaction, isAuthor);
  const [settledStatus, setInteractionStatus] = useState<"loading" | "ready" | "error" | "unavailable">("loading");
  const [interactionReload, setInteractionReload] = useState(0);
  const [completedReload, setCompletedReload] = useState(-1);
  const interactionStatus = completedReload === interactionReload ? settledStatus : "loading";
  const likePending = useRef(false);
  const subscriptionPending = useRef(false);
  const [likeSaving, setLikeSaving] = useState(false);
  const [subscriptionSaving, setSubscriptionSaving] = useState(false);
  const recommendationPending = useRef(false);
  const [recommendationComment, setRecommendationComment] = useState("");
  const [durationDays, setDurationDays] = useState<14 | 30>(30);
  const [recommendationSaving, setRecommendationSaving] = useState(false);
  const [recommendationStatus, setRecommendationStatus] = useState<string | null>(null);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [recommendationOpen, setRecommendationOpen] = useState(false);
  useEffect(() => {
    setRecommendationComment("");
    setDurationDays(30);
    setRecommendationStatus(null);
    setRecommendationError(null);
    setRecommendationOpen(false);
    if (!loggedIn) {
      setInteraction(null);
      return;
    }
    let active = true;
    setInteraction(null);
    setInteractionStatus("loading");
    api
      .meState([project.id])
      .then((result) => {
        if (!active) return;
        const item = result.items.find((value) => value.projectId === project.id);
        const recommendation =
          item?.recommendation?.projectVersionId === project.publishedVersionId ? (item?.recommendation ?? null) : null;
        setInteraction(item ? { ...item, recommendation } : null);
        setInteractionStatus(item ? "ready" : "unavailable");
        setRecommendationComment(recommendation?.comment ?? "");
      })
      .catch(() => {
        if (active) setInteractionStatus("error");
      })
      .finally(() => {
        if (active) setCompletedReload(interactionReload);
      });
    return () => {
      active = false;
    };
  }, [loggedIn, project.id, project.publishedVersionId, interactionReload]);
  const saveRecommendation = (remove: boolean): void => {
    const projectVersionId = remove ? interaction?.recommendation?.projectVersionId : project.publishedVersionId;
    if (!loggedIn || !interaction || !projectVersionId || recommendationPending.current) return;
    if (!remove && !canRecommend) return;
    const comment = recommendationComment.trim();
    if (!remove && isStaff && !comment) {
      setRecommendationError("编辑推荐必须填写推荐语。");
      return;
    }
    recommendationPending.current = true;
    setRecommendationSaving(true);
    setRecommendationStatus(null);
    setRecommendationError(null);
    const needsDuration = isStaff && (!interaction.recommendation || !interaction.recommendation.expiresAt);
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
        setInteraction((value) =>
          value
            ? {
                ...value,
                recommendation: remove
                  ? null
                  : {
                      projectVersionId,
                      comment,
                      expiresAt: res.expiresAt ?? value.recommendation?.expiresAt ?? null,
                    },
              }
            : value,
        );
        setRecommendationComment(remove ? "" : comment);
        setRecommendationStatus(remove ? "当前版本推荐已撤回。" : "当前版本推荐已保存。");
      })
      .catch((reason) => {
        if (reason instanceof ApiError) {
          const detailReason = (reason.details as { reason?: string } | undefined)?.reason;
          if (reason.status === 403 && detailReason === "subscription_required") {
            setInteraction((value) => (value ? { ...value, subscribed: false, recommendationEligible: false } : value));
            setRecommendationError("订阅作品后即可撰写或更新本版推荐。");
            return;
          }
          if (reason.status === 400 || reason.status === 403 || reason.status === 409) {
            setRecommendationError(reason.message);
            return;
          }
        }
        setRecommendationError(`保存失败：${formatUserError(reason)}`);
      })
      .finally(() => {
        recommendationPending.current = false;
        setRecommendationSaving(false);
      });
  };
  return (
    <section
      className="rail-section"
      aria-label="社区互动"
      data-detail-saving={recommendationSaving || undefined}
      data-detail-dirty={recommendationComment !== (interaction?.recommendation?.comment ?? "") || undefined}
    >
      {discordThreadUrl ? (
        <a
          className="detail-discord-community"
          href={discordThreadUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            if (!onDiscordPrompt) return;
            event.preventDefault();
            onDiscordPrompt({ projectTitle: project.title, threadUrl: discordThreadUrl });
          }}
        >
          <span className="detail-discord-community-icon" aria-hidden="true">
            <DiscordMark />
          </span>
          <span className="detail-discord-community-copy">
            <strong>Discord 讨论帖</strong>
            <small>联系作者 · 提问 · 建议 · 反馈问题</small>
          </span>
          <ExternalLink className="detail-discord-community-arrow" aria-hidden="true" />
        </a>
      ) : null}
      <div className="actions community-actions">
        <button
          type="button"
          className={interaction?.liked ? "community-action-like is-active" : "community-action-like"}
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
              .then(() => setInteraction((value) => (value ? { ...value, liked: next } : value)))
              .catch((reason) => onError(formatUserError(reason)))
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
          className={interaction?.subscribed ? "community-action-subscribe is-active" : "community-action-subscribe"}
          disabled={loggedIn && (interaction === null || subscriptionSaving)}
          aria-pressed={loggedIn ? Boolean(interaction?.subscribed) : undefined}
          onClick={() => {
            if (!loggedIn) {
              onLogin();
              return;
            }
            if (subscriptionPending.current) return;
            subscriptionPending.current = true;
            setSubscriptionSaving(true);
            const next = !interaction?.subscribed;
            void api
              .setSubscription(project.id, next)
              .then(() => {
                setInteraction((value) =>
                  value
                    ? {
                        ...value,
                        subscribed: next,
                        recommendationEligible: !isArchived && !isAuthor && (isStaff || next),
                      }
                    : value,
                );
                onSubscriptionChange(project.id, next);
              })
              .catch((reason) => onError(formatUserError(reason)))
              .finally(() => {
                subscriptionPending.current = false;
                setSubscriptionSaving(false);
              });
          }}
        >
          <Bookmark aria-hidden="true" fill={interaction?.subscribed ? "currentColor" : "none"} />
          <span>{interaction?.subscribed ? "已订阅" : "订阅"}</span>
        </button>
        <button
          type="button"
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
        <p className="hint" role="status">
          正在加载互动状态…
        </p>
      ) : null}
      {loggedIn && interactionStatus === "error" ? (
        <div className="detail-state detail-state-error" role="alert">
          <p>互动状态加载失败。</p>
          <button type="button" onClick={() => setInteractionReload((value) => value + 1)}>
            <RefreshCcw aria-hidden="true" />
            重试
          </button>
        </div>
      ) : null}
      {loggedIn && interactionStatus === "unavailable" ? <p className="hint">此项目当前不可互动。</p> : null}
      {loggedIn && interactionStatus === "ready" && !recommendationOpen && interaction?.recommendation ? (
        <p className="rail-rec-preview">{interaction.recommendation.comment || "已推荐当前版本（未填写说明）"}</p>
      ) : null}
      {loggedIn && interactionStatus === "ready" && recommendationOpen ? (
        <section className="rating-block" aria-label="版本推荐">
          <h4>{isStaff ? "编辑推荐" : "推荐当前版本"}</h4>
          {hint ? <p className="hint">{hint}</p> : null}
          {isStaff && (!interaction?.recommendation || !interaction.recommendation.expiresAt) && canRecommend ? (
            <label className="rating-comment">
              <span>有效期</span>
              <select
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
          <label className="rating-comment">
            <span>{isStaff ? "推荐语（必填）" : "公开推荐说明（可选）"}</span>
            <textarea
              rows={2}
              maxLength={2000}
              placeholder="写一句游玩感受或推荐理由（公开展示）"
              value={recommendationComment}
              disabled={!canRecommend || recommendationSaving}
              onChange={(event) => {
                setRecommendationComment(event.target.value);
                setRecommendationStatus(null);
                setRecommendationError(null);
              }}
            />
          </label>
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={
                !canRecommend ||
                recommendationSaving ||
                !project.publishedVersionId ||
                (isStaff && !recommendationComment.trim())
              }
              onClick={() => saveRecommendation(false)}
            >
              {recommendationSaving ? "处理中…" : interaction?.recommendation ? "更新当前版本推荐" : "推荐当前版本"}
            </button>
            {interaction?.recommendation ? (
              <button type="button" disabled={recommendationSaving} onClick={() => saveRecommendation(true)}>
                撤回当前版本推荐
              </button>
            ) : null}
          </div>
          {recommendationStatus ? <p role="status">{recommendationStatus}</p> : null}
          {recommendationError ? <p role="alert">{recommendationError}</p> : null}
        </section>
      ) : null}
    </section>
  );
}
