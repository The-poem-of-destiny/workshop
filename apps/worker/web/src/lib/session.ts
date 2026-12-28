const TOKEN_KEY = "cw_session_token";
let sessionGeneration = 0;
let ignoreRevokedSession = false;
type SessionChangeSource = "local" | "storage";
type SessionListener = (source: SessionChangeSource) => void;
const sessionListeners = new Set<SessionListener>();
let storageSyncWindow: Window | null = null;

function notifySessionChange(source: SessionChangeSource): void {
  sessionGeneration += 1;
  for (const listener of sessionListeners) listener(source);
}

function handleStorageEvent(event: StorageEvent): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (event.storageArea != null && event.storageArea !== localStorage) return;
  } catch {
    return;
  }
  if (event.key !== TOKEN_KEY && event.key !== null) return;
  removeLegacySessionToken();
  ignoreRevokedSession = false;
  notifySessionChange("storage");
}

function ensureStorageSync(): void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  if (storageSyncWindow === window) return;
  storageSyncWindow = window;
  window.addEventListener("storage", handleStorageEvent);
}

ensureStorageSync();

export function getSessionGeneration(): number {
  ensureStorageSync();
  return sessionGeneration;
}

export function subscribeSessionChange(listener: SessionListener): () => void {
  ensureStorageSync();
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

function readLegacySessionToken(): string | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    return sessionStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

function removeLegacySessionToken(): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* best-effort cleanup */
  }
}

function token(): string | null {
  if (ignoreRevokedSession) return null;
  try {
    const current = localStorage.getItem(TOKEN_KEY);
    if (current) {
      removeLegacySessionToken();
      return current;
    }
  } catch {
    return null;
  }
  const legacy = readLegacySessionToken();
  if (!legacy) return null;
  try {
    localStorage.setItem(TOKEN_KEY, legacy);
    if (localStorage.getItem(TOKEN_KEY) === legacy) {
      removeLegacySessionToken();
    }
  } catch {
    /* best-effort migration */
  }
  return legacy;
}

export function hasSessionToken(expected?: string): boolean {
  const current = token();
  return Boolean(current) && (expected === undefined || expected === current);
}

export function setSessionToken(value: string | null): boolean {
  ensureStorageSync();
  const previous = token();
  try {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    if (!value) removeLegacySessionToken();
    return false;
  }
  removeLegacySessionToken();
  ignoreRevokedSession = false;
  const current = token();
  if (previous !== current) {
    notifySessionChange("local");
  }
  return current === value;
}

export function authHeaders(): Record<string, string> {
  const value = token();
  return value ? { authorization: `Bearer ${value}` } : {};
}

export type LogoutResult = "cleared" | "superseded" | "storage-unverified";

export function finishRevokedSession(authorization: string): LogoutResult {
  const current = authHeaders().authorization;
  if (current && current !== authorization) return "superseded";
  if (current && setSessionToken(null)) return "cleared";

  // The server revoked this session. Invalidate private views and late responses even
  // if storage is blocked. Never delete a credential we could not compare.
  ignoreRevokedSession = true;
  notifySessionChange("local");
  return "storage-unverified";
}

// The storage event can arrive after another tab changed the credential.
export function captureSession(generation = getSessionGeneration(), authorization = authHeaders().authorization) {
  return () => generation === getSessionGeneration() && authorization === authHeaders().authorization;
}
