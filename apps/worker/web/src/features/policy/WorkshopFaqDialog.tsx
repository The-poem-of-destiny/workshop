import { clsx } from "clsx";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { WorkshopLink } from "../../lib/WorkshopLink";
import { AuthorGuide } from "./AuthorGuide";
import { SITE_CHANGELOG, SITE_CHANGELOG_KIND_LABELS, type SiteChangelogItemKind } from "./siteChangelog";

type HelpTab = "faq" | "author" | "changelog";

const KIND_BADGE_CLASSES: Record<SiteChangelogItemKind, string> = {
  feature: "border-accent/35 bg-accent/12 text-accent",
  fix: "border-emerald-400/35 bg-emerald-400/12 text-emerald-300",
  improve: "border-sky-400/35 bg-sky-400/12 text-sky-300",
};

export const FAQ_DIALOG_BODY_CLASS =
  "grid min-h-0 flex-1 gap-3.5 max-h-[min(78dvh,720px)] overflow-y-auto px-5 pt-4 pb-4.5 max-sheet:max-h-none";
export const FAQ_ITEM_CLASS = "rounded-lg border border-border bg-white/[0.02] px-3.5 py-2.5";
export const FAQ_SUMMARY_CLASS = "cursor-pointer text-sm font-[560] text-ink";
export const FAQ_ANSWER_CLASS =
  "mt-2 space-y-1.5 text-compact leading-[1.65] text-muted [&_p]:m-0 [&_a]:font-semibold [&_a]:text-accent-strong [&_a]:underline [&_a]:underline-offset-[3px] [&_code]:rounded [&_code]:bg-white/[0.07] [&_code]:px-[5px] [&_code]:py-px [&_code]:text-[0.92em] [&_code]:text-accent-strong";

export function WorkshopFaqDialogContent({
  onClose,
  communityInviteUrl,
  onOpenPolicy,
  hasUnreadChangelog,
  onReadChangelog,
}: {
  onClose: () => void;
  communityInviteUrl: string;
  onOpenPolicy: (opener: HTMLButtonElement) => void;
  hasUnreadChangelog: boolean;
  onReadChangelog: () => void;
}) {
  const [activeTab, setActiveTab] = useState<HelpTab>("faq");

  useEffect(() => {
    if (activeTab === "changelog" && hasUnreadChangelog) {
      onReadChangelog();
    }
  }, [activeTab, hasUnreadChangelog, onReadChangelog]);

  return (
    <>
      <DialogHeader>
        <DialogTitle>帮助与更新日志</DialogTitle>
        <DialogDescription>查看常见问题、作者投稿指南，以及工坊近期的线上更新记录</DialogDescription>
      </DialogHeader>

      <div className="flex min-h-0 flex-col">
        <div
          role="tablist"
          aria-label="帮助与更新日志分类"
          className="flex shrink-0 items-center gap-1.5 border-b border-white/[0.1] px-5 py-2.5"
        >
          <button
            type="button"
            role="tab"
            id="help-tab-faq"
            aria-selected={activeTab === "faq"}
            aria-controls="help-panel-faq"
            onClick={() => setActiveTab("faq")}
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors",
              activeTab === "faq"
                ? "!border-accent/45 !bg-accent/14 !text-ink"
                : "!border-transparent !bg-transparent !text-muted hover:!bg-white/[0.05] hover:!text-ink",
            )}
          >
            常见问题
          </button>
          <button
            type="button"
            role="tab"
            id="help-tab-author"
            aria-selected={activeTab === "author"}
            aria-controls="help-panel-author"
            onClick={() => setActiveTab("author")}
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors",
              activeTab === "author"
                ? "!border-accent/45 !bg-accent/14 !text-ink"
                : "!border-transparent !bg-transparent !text-muted hover:!bg-white/[0.05] hover:!text-ink",
            )}
          >
            作者指南
          </button>
          <button
            type="button"
            role="tab"
            id="help-tab-changelog"
            aria-selected={activeTab === "changelog"}
            aria-controls="help-panel-changelog"
            onClick={() => setActiveTab("changelog")}
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors",
              activeTab === "changelog"
                ? "!border-accent/45 !bg-accent/14 !text-ink"
                : "!border-transparent !bg-transparent !text-muted hover:!bg-white/[0.05] hover:!text-ink",
            )}
          >
            <span>更新日志</span>
            {hasUnreadChangelog ? (
              <>
                <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                <span className="sr-only">（有未读更新）</span>
              </>
            ) : null}
          </button>
        </div>

        <div
          id="help-panel-faq"
          role="tabpanel"
          aria-labelledby="help-tab-faq"
          hidden={activeTab !== "faq"}
          className={clsx(FAQ_DIALOG_BODY_CLASS, activeTab !== "faq" && "hidden")}
        >
          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>为什么 Discord 登录提示不在允许的服务器或缺少身份组？</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                创意工坊面向社区成员开放互动与下载功能。登录时会校验你的 Discord
                账号是否已加入社区服务器并完成基础验证。
              </p>
              <p>
                若尚未加入，可通过 <WorkshopLink href={communityInviteUrl}>Discord 社区邀请入口</WorkshopLink>{" "}
                加入服务器并按指引领取身份组后再回到工坊重试登录。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>点击作品的 Discord 讨论链接提示无访问权限怎么办？</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                作品讨论帖位于社区服务器内部频道。请先确认当前浏览器或客户端登录的 Discord 账号已加入{" "}
                <WorkshopLink href={communityInviteUrl}>社区服务器</WorkshopLink> 并拥有对应频道浏览权限。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>在 SillyTavern 中安装、更新、卸载模组会修改哪些本地内容？</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                安装模组时，客户端会向你选择的目标世界书或当前角色卡<strong>追加</strong>
                该模组拥有的世界书、正则或开局设定内容，不会清空原有的其他条目与个人自建开局。
              </p>
              <p>
                更新已安装的模组时，会整体替换该模组拥有的条目（你对该模组条目做过的本地修改不会保留）；卸载则移除该模组拥有的条目。为避免误操作造成存档损失，
                <strong>操作前请务必自行备份角色卡与世界书</strong>。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>使用某个模组时遇到报错、设定冲突或质量问题应该找谁？</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                工坊中的模组均由创作者独立制作并负责，官方不对第三方模组的内容、兼容性或使用后果承担担保责任。遇到问题时，请先阅读作品详情说明并联系该模组作者反馈，或先在「已安装」中卸载该模组排查。
              </p>
            </div>
          </details>

        </div>

        {activeTab === "author" ? (
          <div
            id="help-panel-author"
            role="tabpanel"
            aria-labelledby="help-tab-author"
            className={FAQ_DIALOG_BODY_CLASS}
          >
            <AuthorGuide />
          </div>
        ) : null}

        <div
          id="help-panel-changelog"
          role="tabpanel"
          aria-labelledby="help-tab-changelog"
          hidden={activeTab !== "changelog"}
          className={clsx(FAQ_DIALOG_BODY_CLASS, activeTab !== "changelog" && "hidden")}
        >
          <ol className="m-0 flex list-none flex-col gap-3 p-0">
            {SITE_CHANGELOG.map((entry, index) => (
              <li key={entry.id} className="rounded-lg border border-white/[0.09] bg-white/[0.025] px-3.5 py-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <time dateTime={entry.date} className="text-[13px] font-semibold tabular-nums text-ink">
                    {entry.date}
                  </time>
                  <span className="rounded border border-white/[0.12] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] text-muted">
                    {entry.version}
                  </span>
                  {index === 0 ? (
                    <span className="rounded border border-accent/35 bg-accent/12 px-1.5 py-0.5 text-[11px] font-medium text-accent">
                      最新
                    </span>
                  ) : null}
                </div>
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {entry.items.map((item) => (
                    <li
                      key={`${entry.id}-${item.title}`}
                      className="flex items-start gap-2 text-[13px] leading-[1.6] text-muted"
                    >
                      <span
                        className={clsx(
                          "mt-0.5 inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none",
                          KIND_BADGE_CLASSES[item.kind],
                        )}
                      >
                        {SITE_CHANGELOG_KIND_LABELS[item.kind]}
                      </span>
                      <span className="min-w-0">
                        <strong className="font-semibold text-ink">{item.title}：</strong>
                        {item.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border px-5 py-3">
        <button
          type="button"
          className="border-0 bg-transparent p-0 text-compact text-muted underline underline-offset-3 hover:text-ink"
          onClick={(event) => onOpenPolicy(event.currentTarget)}
        >
          查看《创意工坊使用政策》全文
        </button>
        <Button type="button" variant="secondary" onClick={onClose}>
          关闭
        </Button>
      </div>
    </>
  );
}
