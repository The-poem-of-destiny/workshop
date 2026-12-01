import type { InteractionStateItem } from "@workshop/contracts";
import { Bookmark, ExternalLink, Heart, MessageSquarePlus, RefreshCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, api, formatUserError, type MeResponse, type ProjectSummary } from "../../api";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";

type Interaction = InteractionStateItem;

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
    if (!remove && !interaction.recommendationEligible) return;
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
    <section className="rail-section" aria-label="社区互动">
      <div className="actions">
        {discordThreadUrl ? (
          <a
            className="secondary-link"
            href={discordThreadUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              if (!onDiscordPrompt) return;
              event.preventDefault();
              onDiscordPrompt({ projectTitle: project.title, threadUrl: discordThreadUrl });
            }}
          >
            <ExternalLink aria-hidden="true" />
            Discord 讨论
          </a>
        ) : null}
        <button
          type="button"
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
                    ? { ...value, subscribed: next, recommendationEligible: !isAuthor && (isStaff || next) }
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
          <span>{recommendationOpen ? "收起推荐" : interaction?.recommendation ? "编辑推荐语" : "写推荐语"}</span>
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
          {!interaction?.recommendationEligible ? (
            <p className="hint">{isAuthor ? "不能推荐自己的项目。" : "订阅作品后即可推荐当前版本。"}</p>
          ) : null}
          {isStaff &&
          (!interaction?.recommendation || !interaction.recommendation.expiresAt) &&
          interaction?.recommendationEligible ? (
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
              disabled={!interaction?.recommendationEligible || recommendationSaving}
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
                !interaction?.recommendationEligible ||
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
