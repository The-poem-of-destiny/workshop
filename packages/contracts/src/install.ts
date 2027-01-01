import type { AuthorTokenEstimateContract, Requirements, WorldbookTokenEstimateContract } from "./catalog.js";

// Negotiated independently of the published build token. Read-only requests stay compatible.
export const INSTALL_WRITE_PROTOCOL = "workshop-release-v1";

export type InstallWriteOutcome = "content_not_written" | "partial_write" | "worldbook_written_binding_unconfirmed";
export type InstallFileSet = { worldbook?: string; regex?: string; start?: string };
export type InstallConflictDeclaration = Requirements["conflicts"][number];
export type InstallConflictEntryKind = "worldbook" | "regex";
export type InstallConflictTargetRef =
  | { entryKind?: "worldbook"; location: string; uid: number; entryName: string }
  | { entryKind: "regex"; location: string; regexId: string; entryName: string };
export type InstallConflictCandidate = InstallConflictTargetRef;
export type InstallConflictPlanStatus = "will_disable" | "already_disabled" | "unmatched" | "unsupported";
export type InstallConflictPlanItem = {
  ruleIndex: number;
  mode: "conflict" | "override";
  targetKind: "original-entry" | "project" | "external";
  entryKind?: InstallConflictEntryKind;
  label: string;
  status: InstallConflictPlanStatus;
  matches?: InstallConflictTargetRef[];
  reason?: string;
};
export type InstallConflictSelection =
  | { entryKind?: "worldbook"; location: string; uid: number; ruleIndex?: number }
  | { entryKind: "regex"; location: string; regexId: string; ruleIndex?: number };
export type InstallConfirmOptions = {
  disableConflictTargets?: InstallConflictSelection[];
  overwriteDuplicateTokens?: string[];
};
export type InstallConflictReportStatus = "disabled" | "already_disabled" | "not_disabled";
export type InstallConflictReportItem = {
  label: string;
  mode: "conflict" | "override";
  entryKind?: InstallConflictEntryKind;
  status: InstallConflictReportStatus;
  location?: string;
  entryName?: string;
  reason?: string;
};
export type InstallProject = {
  regexKeys?: string[];
  entries?: Record<keyof InstallFileSet, number>;
  id: string;
  title?: string;
  projectType?: string;
  description?: string | null;
  author?: { id: string; name: string } | null;
  version: string;
  versionLabel?: string | null;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
  aiTokenEstimate?: AuthorTokenEstimateContract | null;
  conflicts?: InstallConflictDeclaration[];
};
export type InstallLocation = { worldbook: string | null; character: string | null };
export type InstallTokenSummary = {
  total: WorldbookTokenEstimateContract;
  installed: WorldbookTokenEstimateContract;
  other: WorldbookTokenEstimateContract;
};
export type InstallInstance = {
  instanceId: string;
  projectId: string;
  version: string;
  location: InstallLocation;
  source: "native" | "legacy";
  state: "clean" | "localChanged" | "baselineUnknown";
  entryCount: number;
  regexCount: number;
  startCount: number;
  enabledRegexCount?: number;
  tokenEstimate?: WorldbookTokenEstimateContract;
  worldbookUnchanged?: boolean;
  /** Live scan only. Match against the installed version's baseline without sharing entry bodies. */
  tokenEntries?: Array<{
    entryKey: string;
    enabled: boolean;
    staticTokens: number;
    isPureDynamic: boolean;
    contentMatches: boolean;
    contentHash: string;
  }>;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
  aiTokenEstimate?: AuthorTokenEstimateContract | null;
};
export type InstallAmbiguousRepairKind =
  | "rebuild-index"
  | "remove-book-entry"
  | "remove-book-group"
  | "remove-regex"
  | "recover-record"
  | "clear-pending"
  | "prune-records"
  | "remove-start-pack"
  | "reset-start-container";
export type InstallAmbiguousRepair = {
  id: string;
  kind: InstallAmbiguousRepairKind;
  label: string;
  summary: string;
  warning?: string;
  worldbook?: string;
  character?: string;
  entryName?: string;
  regexId?: string;
  instanceId?: string;
};
export type InstallAmbiguousItem = {
  location: string;
  reason: string;
  guidance: string;
  projectId?: string;
  targetName?: string;
  repair?: InstallAmbiguousRepair;
};
export type InstallUnmanagedGroup = {
  id: string;
  kind: "worldbook" | "regex";
  location: InstallLocation;
  groupName: string | null;
  entryCount: number;
  enabledCount: number;
  entryNames: string[];
  tokenEstimate?: WorldbookTokenEstimateContract;
};
export type InstallScan = {
  instances: InstallInstance[];
  scope: {
    worldbooks: string[];
    character: string | null;
    regex: "current-character-only";
    otherCharacters: "not-scanned";
  };
  failures: { location: string; reason: string }[];
  ambiguous: InstallAmbiguousItem[];
  unmanaged?: InstallUnmanagedGroup[];
  tokenSummary?: InstallTokenSummary;
};
export type InstallIntent = {
  action: "install" | "update" | "uninstall" | "migrate";
  instanceId?: string;
  project?: InstallProject;
  files?: InstallFileSet;
  targetWorldbook?: string;
  createWorldbook?: boolean;
  bindWorldbook?: boolean;
};
export type InstallDiff = {
  kind: "worldbook" | "regex" | "start";
  key: string;
  before: string | null;
  after: string | null;
};
export type InstallAnomalyKind =
  | "existing_copy"
  | "duplicate_entries"
  | "duplicate_name_overwrite"
  | "legacy_format"
  | "interrupted_record"
  | "corrupted_artifact"
  | "local_modified"
  | "baseline_unknown"
  | "shared_card_component";
export type InstallDuplicateCollision = {
  token: string;
  kind: "worldbook" | "regex";
  location: string;
  entryName: string;
  ownerProjectId: string;
  count: number;
};
export type InstallPreviewAnomaly = {
  kind: InstallAnomalyKind;
  scope: "worldbook" | "regex" | "start" | "record";
  summary: string;
  count?: number;
  location?: string;
};
export type InstallPreviewNoticeKind = "unknown_ownership" | "host_write_risk" | "shared_scope";
export type InstallPreviewNotice = {
  kind: InstallPreviewNoticeKind;
  message: string;
};
export type InstallPreview = {
  previewId: string;
  instanceId: string;
  action: InstallIntent["action"];
  instance: InstallInstance | null;
  target: InstallLocation;
  bindingCharacter?: string;
  playerChanges: InstallDiff[];
  changes: InstallDiff[];
  anomalies?: InstallPreviewAnomaly[];
  duplicateCollisions?: InstallDuplicateCollision[];
  notices?: InstallPreviewNotice[];
  warnings?: string[];
  conflictPlan?: InstallConflictPlanItem[];
  conflictCandidates?: InstallConflictCandidate[];
};
export type InstallCompletion = {
  instanceId: string;
  action: InstallIntent["action"];
  scan: InstallScan;
  conflictReport?: InstallConflictReportItem[];
};

/** Experimental, separate from the content-write installation protocol. */
export const MANUAL_ASSOCIATION_PROTOCOL = "workshop-manual-association-v1";

export type ManualContentScope = { kind: "worldbook"; name: string } | { kind: "regex"; name: string };
export type ManualAssociation = {
  id: string;
  projectId: string;
  title: string;
  scope: ManualContentScope;
  count: number;
};
export type ManualCandidate = {
  token: string;
  label: string;
  locator: string;
  group?: string;
  suggested: boolean;
  selected: boolean;
};
export type ManualCandidatePage = {
  scanId: string;
  candidates: ManualCandidate[];
  total: number;
  offset: number;
  association: ManualAssociation | null;
  needsReview: number;
  selectedTokens: string[];
};
