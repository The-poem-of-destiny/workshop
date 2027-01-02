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

export function useEditorNavigation(initialTab: EditorTabId = "profile", initialTabNonce?: number) {
  const [activeTab, setActiveTab] = useState<EditorTabId>(initialTab);
  const lastNonceRef = useRef(initialTabNonce);
  useEffect(() => {
    if (initialTabNonce !== undefined && initialTabNonce !== lastNonceRef.current) {
      lastNonceRef.current = initialTabNonce;
      setActiveTab(initialTab);
    }
  }, [initialTab, initialTabNonce]);
  function selectTab(id: EditorTabId) {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const issueFocus = useEditorIssueFocus(setActiveTab, selectTab);
  return { activeTab, setActiveTab, selectTab, issueFocus };
}

function useEditorIssueFocus(
  setActiveTab: Dispatch<SetStateAction<EditorTabId>>,
  selectTab: (id: EditorTabId) => void,
) {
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

  function jumpToMetadataIssue(issue: MetadataIssue | null): void {
    if (!issue) {
      selectTab("profile");
      return;
    }
    focusNonceRef.current += 1;
    const nonce = focusNonceRef.current;
    setActiveTab(
      issue.tab === "advanced" && issue.kind === "requirements"
        ? "requirements"
        : issue.tab === "profile" && issue.fieldId === "project-project-type"
          ? "classification"
          : issue.tab,
    );
    if (issue.tab === "advanced") {
      if (issue.kind === "tokenEstimate") {
        setTokenFocusRequest({ nonce, issue: issue.tokenIssue });
      } else {
        setRequirementFocusRequest({ nonce, issue: issue.requirementIssue });
      }
      return;
    }
    setFieldFocusRequest({ nonce, fieldId: issue.fieldId });
  }

  function focusTabField(tab: EditorTabId, fieldId: string): void {
    focusNonceRef.current += 1;
    const nonce = focusNonceRef.current;
    setActiveTab(tab);
    setFieldFocusRequest({ nonce, fieldId });
  }

  return {
    tokenFocusRequest,
    requirementFocusRequest,
    clearTokenFocus,
    clearRequirementFocus,
    focusTabField,
    jumpToMetadataIssue,
  };
}
