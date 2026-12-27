import { CURRENT_POLICY_VERSION, WORKSHOP_POLICY_CLAUSES, WORKSHOP_POLICY_QUESTIONS } from "@workshop/domain";
import { clsx } from "clsx";
import { ArrowLeft, CheckCircle2, ShieldAlert } from "lucide-react";
import { type Dispatch, type SetStateAction, useEffect, useLayoutEffect, useState } from "react";
import { ApiError, api, formatUserError, type MeResponse, type UserPolicyState } from "../../api";
import { Button } from "../../components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { LongcatScrollArea } from "../../components/ui/longcat-scrollbar";

export interface PolicyQuizDraft {
  agreed: boolean;
  answers: Record<string, string>;
  incorrectIds: string[];
  submitError: string | null;
}

export function PolicyGateDialogContent({
  onClose,
  onBack,
  submittingRef,
  draft,
  setDraft,
  pendingUser,
  policyState,
  onCompleted,
  onLogout,
}: {
  onClose: () => void;
  onBack?: () => void;
  submittingRef: { current: boolean };
  draft: PolicyQuizDraft;
  setDraft: Dispatch<SetStateAction<PolicyQuizDraft>>;
  pendingUser: MeResponse["user"] | null;
  policyState: UserPolicyState | null;
  onCompleted: (policy: UserPolicyState) => void;
  onLogout: () => void;
}) {
  const requiresQuiz = Boolean(pendingUser && !policyState?.accepted);
  const { agreed, answers, incorrectIds, submitError } = draft;
  const [submitting, setSubmitting] = useState(false);

  useLayoutEffect(() => {
    submittingRef.current = submitting;
  }, [submitting, submittingRef]);

  useEffect(() => {
    return () => {
      submittingRef.current = false;
    };
  }, [submittingRef]);

  const allAnswered = WORKSHOP_POLICY_QUESTIONS.every((question) => Boolean(answers[question.id]));

  function selectAnswer(questionId: string, optionId: string): void {
    setDraft((prev) => ({
      ...prev,
      answers: { ...prev.answers, [questionId]: optionId },
      incorrectIds: prev.incorrectIds.filter((id) => id !== questionId),
      submitError: null,
    }));
  }

  async function submitQuiz(): Promise<void> {
    if (!agreed || !allAnswered || submitting) return;
    setSubmitting(true);
    setDraft((prev) => ({ ...prev, submitError: null, incorrectIds: [] }));
    try {
      const response = await api.acceptPolicy({
        version: CURRENT_POLICY_VERSION,
        agreed: true,
        answers,
      });
      onCompleted(response.policy);
    } catch (reason) {
      if (reason instanceof ApiError) {
        const details = reason.details as { incorrectQuestionIds?: unknown } | undefined;
        const nextIncorrectIds =
          details && Array.isArray(details.incorrectQuestionIds)
            ? details.incorrectQuestionIds.filter((item): item is string => typeof item === "string")
            : [];
        const nextError = formatUserError(reason) || "提交未通过，请检查答案后重试。";
        setDraft((prev) => ({ ...prev, incorrectIds: nextIncorrectIds, submitError: nextError }));
      } else {
        const nextError = formatUserError(reason);
        setDraft((prev) => ({ ...prev, submitError: nextError }));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <DialogHeader className="flex flex-col gap-2 max-sheet:px-4 max-sheet:pt-3.5 max-sheet:pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            className="mobile-sheet-back hidden min-h-10 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-sm text-ink max-sheet:inline-flex [&_svg]:size-4"
            disabled={submitting}
            onClick={onBack ?? onClose}
          >
            <ArrowLeft aria-hidden="true" />
            <span>返回</span>
          </button>
          <DialogTitle>创意工坊使用政策与须知</DialogTitle>
        </div>
        <DialogDescription>
          {requiresQuiz
            ? `你好，${pendingUser?.globalName || pendingUser?.username}。启用互动、安装与创作功能前，请确认以下须知并完成 3 道问答。`
            : `当前政策版本：${CURRENT_POLICY_VERSION}`}
        </DialogDescription>
      </DialogHeader>

      <LongcatScrollArea
        className="min-h-0 max-h-[min(78dvh,720px)] max-sheet:max-h-none max-sheet:flex-1"
        viewportClassName={clsx(
          "grid gap-3.5 overscroll-contain px-5 pt-4 pb-4.5 max-sheet:p-3.5",
          requiresQuiz &&
            "min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] min-[900px]:items-start min-[900px]:gap-4.5",
        )}
        scrollbarLabel="使用政策滚动条"
      >
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className={clsx("grid gap-2", requiresQuiz && "min-[900px]:gap-1.75")}>
            {WORKSHOP_POLICY_CLAUSES.map((clause, index) => (
              <section
                key={clause.id}
                className={clsx(
                  "rounded-lg border border-border bg-white/[0.02] px-3 py-2.25",
                  requiresQuiz && "min-[900px]:px-2.75 min-[900px]:py-2",
                )}
              >
                <h4 className="mb-0.75 mt-0 text-sm font-semibold text-accent-strong">
                  {index + 1}. {clause.title}
                </h4>
                <p
                  className={clsx(
                    "m-0 text-compact leading-[1.58] text-muted",
                    requiresQuiz && "min-[900px]:leading-normal",
                  )}
                >
                  {clause.body}
                </p>
              </section>
            ))}
          </div>
          {requiresQuiz ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-2.25 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2.25 text-sm font-medium text-ink">
              <input
                type="checkbox"
                className="m-0 size-4 flex-none accent-[var(--accent)]"
                checked={agreed}
                disabled={submitting}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setDraft((prev) => ({ ...prev, agreed: checked, submitError: null }));
                }}
              />
              <span>我已阅读并同意上述《创意工坊使用政策》（{CURRENT_POLICY_VERSION}）</span>
            </label>
          ) : null}
        </div>

        {requiresQuiz ? (
          <div className="grid gap-3 border-t border-border pt-2.5 min-[900px]:border-t-0 min-[900px]:pt-0">
            <div className="grid gap-2">
              <p className="m-0 text-compact text-muted">确认问答（共 3 题，全部答对后启用账号）：</p>
              {WORKSHOP_POLICY_QUESTIONS.map((question, qIndex) => {
                const hasError = incorrectIds.includes(question.id);
                return (
                  <fieldset
                    key={question.id}
                    className={clsx(
                      "m-0 rounded-lg border px-3 py-2.5",
                      hasError ? "border-danger/55 bg-danger-soft" : "border-border bg-surface-muted",
                    )}
                  >
                    <legend className="float-left mb-1.5 w-full p-0 text-sm font-semibold leading-[1.45] text-ink">
                      {qIndex + 1}. {question.prompt}
                    </legend>
                    <div className="clear-both grid gap-1.25">
                      {question.options.map((option) => (
                        <label
                          key={option.id}
                          className={clsx(
                            "flex cursor-pointer items-start gap-2 rounded-md border px-2.25 py-1.75 text-compact leading-normal transition-colors max-sheet:min-h-11 max-sheet:items-center max-sheet:px-2.75 max-sheet:py-2.25",
                            answers[question.id] === option.id
                              ? "border-accent/45 bg-accent/11 text-ink"
                              : "border-transparent bg-white/[0.02] text-muted hover:bg-white/[0.045] hover:text-ink",
                          )}
                        >
                          <input
                            type="radio"
                            className="mt-0.5 size-3.75 flex-none accent-[var(--accent)]"
                            name={`policy-q-${question.id}`}
                            value={option.id}
                            checked={answers[question.id] === option.id}
                            disabled={submitting}
                            onChange={() => selectAnswer(question.id, option.id)}
                          />
                          <span>{option.label}</span>
                        </label>
                      ))}
                    </div>
                    {hasError ? (
                      <p className="mb-0 mt-2 flex items-center gap-1.5 text-compact text-danger">
                        此题与使用须知不符，请重新核对。
                      </p>
                    ) : null}
                  </fieldset>
                );
              })}
            </div>

            {submitError ? (
              <p className="mb-0 mt-2 flex items-center gap-1.5 text-compact text-danger" role="alert">
                <ShieldAlert className="size-4 flex-none" aria-hidden="true" />
                <span>{submitError}</span>
              </p>
            ) : null}
          </div>
        ) : policyState?.accepted ? (
          <p className="m-0 flex items-center gap-2 text-compact text-[#a5ddc4]">
            <CheckCircle2 className="size-4 flex-none" aria-hidden="true" />
            <span>
              你已确认当前版本政策（{policyState.acceptedVersion}
              {policyState.acceptedAt ? ` · ${policyState.acceptedAt.slice(0, 10)}` : ""}）。
            </span>
          </p>
        ) : null}
      </LongcatScrollArea>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border bg-surface px-5 py-3 max-sheet:px-3.5 max-sheet:pt-2.5 max-sheet:pb-[calc(10px_+_env(safe-area-inset-bottom))]">
        {requiresQuiz ? (
          <>
            <button
              type="button"
              className="border-0 bg-transparent p-0 text-compact text-muted underline underline-offset-3 hover:text-ink"
              disabled={submitting}
              onClick={() => {
                onClose();
                onLogout();
              }}
            >
              退出此账号
            </button>
            <div className="ml-auto flex gap-2 max-sheet:[&_button]:min-h-10.5">
              <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
                暂以游客身份浏览
              </Button>
              <Button type="button" disabled={!agreed || !allAnswered || submitting} onClick={() => void submitQuiz()}>
                {submitting ? "提交中…" : "提交并启用账号"}
              </Button>
            </div>
          </>
        ) : (
          <div className="ml-auto flex gap-2 max-sheet:[&_button]:min-h-10.5">
            <Button type="button" variant="secondary" onClick={onClose}>
              关闭
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
