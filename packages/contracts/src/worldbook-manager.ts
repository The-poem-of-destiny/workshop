import type { DestinedMeta, EffectiveWorldbookRole, WorldbookEntryStrategyType } from "@workshop/domain";

// Negotiated independently of INSTALL_WRITE_PROTOCOL (`workshop-release-v1`).
export const WORLDBOOK_MANAGER_PROTOCOL = "workshop-wb-manager-v1";

export type WorldbookManagerBindingRole = EffectiveWorldbookRole | "available";

export interface WorldbookManagerBindings {
  primary: string | null;
  additional: string[];
  chat: string | null;
  global: string[];
  available: string[];
}

export interface WorldbookManagerFailure {
  location: string;
  reason: string;
}

export interface WorldbookManagerBookSummary {
  name: string;
  entryCount: number;
  enabledCount: number;
  constantTokens: number;
  conditionalTokens: number;
  disabledTokens: number;
  boundRoles: WorldbookManagerBindingRole[];
}

/**
 * Lightweight worldbook entry summary transferred in `cw:wb-snapshot`.
 * Intentionally excludes long entry `content`.
 */
export interface WorldbookManagerEntrySummary {
  bookName: string;
  uid: number;
  name: string;
  enabled: boolean;
  strategyType: WorldbookEntryStrategyType;
  keys: string[];
  secondaryKeys: string[];
  secondaryLogic?: string | number | null;
  positionType: string;
  role?: string | number | null;
  depth?: number | null;
  order: number;
  probability?: number | null;
  sticky?: number | null;
  cooldown?: number | null;
  delay?: number | null;
  tokenEstimate: number;
  isPureDynamic?: boolean;
  contentHash?: string;
  workshopProjectId?: string | null;
  workshopVersionId?: string | null;
  workshopEntryKey?: string | null;
  destinedMeta?: DestinedMeta | null;
  destinedMetaError?: string | null;
  isInternal?: boolean;
  indentLevel?: number;
}

export interface WorldbookManagerEntryRecursion {
  preventIncoming: boolean;
  preventOutgoing: boolean;
  delayUntil?: number | null;
}

/**
 * Full read-only worldbook entry detail returned on demand by `cw:wb-read-entry`.
 */
export interface WorldbookManagerEntryDetail extends WorldbookManagerEntrySummary {
  content: string;
  outletName?: string | null;
  recursion: WorldbookManagerEntryRecursion;
  caseSensitive?: boolean | null;
  matchWholeWords?: boolean | null;
  useGroupScoring?: boolean | null;
  useProbability?: boolean | null;
  ignoreBudget?: boolean | null;
  scanDepth?: number | null;
  group?: string | null;
  groupWeight?: number | null;
  automationId?: string | null;
}

export interface WorldbookSnapshotRequest {
  worldbookManagerProtocol?: typeof WORLDBOOK_MANAGER_PROTOCOL;
  worldbooks?: string[];
}

export interface WorldbookManagerSnapshot {
  books: WorldbookManagerBookSummary[];
  entries: WorldbookManagerEntrySummary[];
  failures: WorldbookManagerFailure[];
  worldbooks: WorldbookManagerBindings;
}

export interface WorldbookReadEntryRequest {
  worldbookManagerProtocol?: typeof WORLDBOOK_MANAGER_PROTOCOL;
  bookName: string;
  uid: number;
}

export interface WorldbookToggleChange {
  bookName: string;
  uid: number;
  expectedName: string;
  enabled: boolean;
}

export interface WorldbookToggleRequest {
  worldbookManagerProtocol?: typeof WORLDBOOK_MANAGER_PROTOCOL;
  changes: WorldbookToggleChange[];
}

export interface WorldbookToggleUpdatedItem {
  bookName: string;
  uid: number;
  name: string;
  enabled: boolean;
}

export interface WorldbookToggleSkippedItem {
  bookName: string;
  uid: number;
  expectedName: string;
  reason: string;
}

export interface WorldbookToggleFailureItem {
  bookName: string;
  uid?: number;
  reason: string;
}

export interface WorldbookToggleResult {
  updated: WorldbookToggleUpdatedItem[];
  skipped: WorldbookToggleSkippedItem[];
  failures: WorldbookToggleFailureItem[];
  booksSaved: string[];
}

export type RegexManagerScope = "character" | "global";

export interface RegexManagerSummary {
  id: string;
  scriptName: string;
  enabled: boolean;
  scope: RegexManagerScope;
  findRegex: string;
  replaceStringPreview?: string;
  replacementLength?: number;
  source: string[];
  destination: string[];
  minDepth?: number | null;
  maxDepth?: number | null;
  runOnEdit?: boolean;
  workshopProjectId?: string | null;
  workshopVersionId?: string | null;
}

export interface RegexSnapshotRequest {
  worldbookManagerProtocol?: typeof WORLDBOOK_MANAGER_PROTOCOL;
}

export interface RegexManagerSnapshot {
  character: string | null;
  characterRegexEnabled: boolean | null;
  characterRegexes: RegexManagerSummary[];
  globalRegexes: RegexManagerSummary[];
  rewriteWarning: string | null;
}

export interface RegexToggleChange {
  id: string;
  expectedName: string;
  enabled: boolean;
}

export interface RegexToggleRequest {
  worldbookManagerProtocol?: typeof WORLDBOOK_MANAGER_PROTOCOL;
  expectedCharacter: string;
  changes: RegexToggleChange[];
}

export interface RegexToggleUpdatedItem {
  id: string;
  scriptName: string;
  enabled: boolean;
}

export interface RegexToggleSkippedItem {
  id: string;
  expectedName: string;
  reason: string;
}

export interface RegexToggleFailureItem {
  id?: string;
  reason: string;
}

export interface RegexToggleResult {
  character: string;
  updated: RegexToggleUpdatedItem[];
  skipped: RegexToggleSkippedItem[];
  failures: RegexToggleFailureItem[];
}
