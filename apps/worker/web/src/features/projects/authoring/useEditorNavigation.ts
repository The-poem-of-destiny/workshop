import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { MetadataIssue, RequirementIssue, TokenEstimateIssue } from "../projectMetadata";
import type { EditorTabId } from "./editorState";
import { fieldToEditorTab } from "./editorState";
import type { BeforeLocateResult, MetadataField } from "./useMetadataFeedback";
export function beforeLocateEditorField(
  field: MetadataField | null,
  activeTab: EditorTabId,
  metadataIssue: MetadataIssue | null,
  setActiveTab: Dispatch<SetStateAction<EditorTabId>>,
  jumpToMetadataIssue: (issue: MetadataIssue | null) => void,
): BeforeLocateResult {
  if (
    metadataIssue &&
    ((field === "authorTokenEstimate" && metadataIssue.tab === "advanced" && metadataIssue.kind === "tokenEstimate") ||
      (field === "requirements" && metadataIssue.tab === "advanced" && metadataIssue.kind === "requirements"))
  ) {
    jumpToMetadataIssue(metadataIssue);
    return "handled";
  }
  const targetTab = fieldToEditorTab(field);
  if (targetTab !== activeTab) {
    setActiveTab(targetTab);
    return "switched";
  }
  return undefined;
}

export function useEditorNavigation(request: { tab: EditorTabId } | null) {
  const [activeTab, setActiveTab] = useState<EditorTabId>(request?.tab ?? "profile");
  useEffect(() => {
    if (request) setActiveTab(request.tab);
  }, [request]);
  function selectTab(id: EditorTabId) {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const focus = useIssueFocus();
  const issueFocus = {
    ...focus,
    jumpToMetadataIssue(issue: MetadataIssue | null) {
      if (!issue) return selectTab("profile");
      setActiveTab(
        issue.tab === "advanced" && issue.kind === "tokenEstimate" && issue.tokenIssue.scope === "project"
          ? "release"
          : issue.tab,
      );
      focus.request(issue);
    },
    focusTabField(tab: EditorTabId, fieldId: string) {
      setActiveTab(tab);
      focus.request({ fieldId });
    },
  };
  return { activeTab, setActiveTab, selectTab, issueFocus };
}

export function useIssueFocus() {
  const focusNonceRef = useRef(0);
  const handledFieldFocusNonce = useRef(0);
  const [fieldFocusRequest, setFieldFocusRequest] = useState<{ nonce: number; fieldId: string } | null>(null);
  const [tokenFocusRequest, setTokenFocusRequest] = useState<{ nonce: number; issue: TokenEstimateIssue } | null>(null);
  const [requirementFocusRequest, setRequirementFocusRequest] = useState<{
    nonce: number;
    issue: RequirementIssue;
  } | null>(null);

  const clearFieldFocus = useCallback((nonce: number) => {
    setFieldFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  const clearTokenFocus = useCallback((nonce: number) => {
    setTokenFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  const clearRequirementFocus = useCallback((nonce: number) => {
    setRequirementFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  useEffect(() => {
    if (!fieldFocusRequest || fieldFocusRequest.nonce === handledFieldFocusNonce.current) return;
    const target = document.getElementById(fieldFocusRequest.fieldId);
    handledFieldFocusNonce.current = fieldFocusRequest.nonce;
    clearFieldFocus(fieldFocusRequest.nonce);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.focus();
  }, [fieldFocusRequest, clearFieldFocus]);

  function request(
    target: { fieldId: string } | { tokenIssue: TokenEstimateIssue } | { requirementIssue: RequirementIssue },
  ) {
    const nonce = ++focusNonceRef.current;
    if ("tokenIssue" in target) setTokenFocusRequest({ nonce, issue: target.tokenIssue });
    else if ("requirementIssue" in target) setRequirementFocusRequest({ nonce, issue: target.requirementIssue });
    else setFieldFocusRequest({ nonce, fieldId: target.fieldId });
  }
  return { tokenFocusRequest, requirementFocusRequest, clearTokenFocus, clearRequirementFocus, request };
}
