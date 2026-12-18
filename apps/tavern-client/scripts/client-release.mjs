import { createHash } from "node:crypto";

export const releaseMarker = "d1-pointer-v1";
export const artifactFormat = "sha256-v1";
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hashPattern = /^[a-f0-9]{64}$/;
const versionPattern = /^[0-9A-Za-z._+-]+$/;

export function isBuild(build) {
  return (
    build &&
    typeof build.revision === "string" &&
    hashPattern.test(build.revision) &&
    typeof build.version === "string" &&
    versionPattern.test(build.version) &&
    typeof build.buildTokenHash === "string" &&
    hashPattern.test(build.buildTokenHash)
  );
}

export function artifactKey(revision) {
  if (!hashPattern.test(revision)) throw new Error("Invalid client artifact revision");
  return "client/v/" + revision + "/index.js";
}

const sqlString = (value) => "'" + value.replaceAll("'", "''") + "'";

export function channelSourceSql(channel) {
  if (!["stable", "staging", "compatibility"].includes(channel)) throw new Error("Invalid channel");
  return "SELECT json_extract(value, '$." + channel + "') AS entry FROM site_settings WHERE key = 'client_channels'";
}

// Compare the same channel record staged by this operation. Sibling releases
// can proceed independently; interrupted/stale publishers cannot overwrite it.
export function channelSwitchSql(channel, before, next) {
  channelSourceSql(channel);
  const path = sqlString("$." + channel);
  const expected = before === null ? "NULL" : sqlString(before);
  const entry = sqlString(JSON.stringify(next));
  return [
    "INSERT INTO site_settings (key, value, updated_at)",
    "SELECT 'client_channels', json_object(" + sqlString(channel) + ", json(" + entry + ")), CURRENT_TIMESTAMP",
    "WHERE " + expected + " IS NULL OR EXISTS (SELECT 1 FROM site_settings WHERE key = 'client_channels')",
    "ON CONFLICT(key) DO UPDATE SET value = json_set(site_settings.value, " + path + ", json(" + entry + ")),",
    "updated_at = CURRENT_TIMESTAMP WHERE json_extract(site_settings.value, " + path + ") IS " + expected,
  ].join(" ");
}

function withArtifact(build) {
  const { revision, version, buildTokenHash, size, publishedAt } = build;
  return { revision, version, buildTokenHash, ...(size === undefined ? {} : { size }), publishedAt, artifactFormat };
}

export async function changeChannelRelease({
  build,
  bytes,
  rollback,
  expectedRevision,
  readCurrent,
  checkAliases,
  ensureArtifact,
  compareAndSwap,
  now,
}) {
  const before = await readCurrent();
  const active = before === null ? null : JSON.parse(before);
  if (
    before !== null &&
    (!isBuild(active) || (active.artifactFormat !== undefined && active.artifactFormat !== artifactFormat))
  ) {
    throw new Error("Existing client channel record is not a recognized build; reconcile it before publishing");
  }
  const live = await checkAliases();
  if (!rollback && active && (live === null || digest(live) !== active.revision)) {
    throw new Error("Currently served alias does not match its D1 revision; reconcile it before publishing");
  }
  let next;
  if (rollback) {
    if (active?.revision !== expectedRevision) {
      throw new Error("Selected revision does not match the rollback request; verify it before retrying");
    }
    if (
      active?.artifactFormat !== artifactFormat ||
      !isBuild(active.previous) ||
      active.previous.artifactFormat !== artifactFormat
    ) {
      throw new Error("No retained immutable previous client build to roll back to");
    }
    await ensureArtifact(active.previous.revision);
    next = withArtifact(active.previous);
  } else {
    if (!isBuild(build) || digest(bytes) !== build.revision)
      throw new Error("Client bytes do not match a valid build record");
    if (active?.revision === build.revision && active.artifactFormat === artifactFormat) {
      if (active.version !== build.version || active.buildTokenHash !== build.buildTokenHash) {
        throw new Error("The published client revision is already bound to different build metadata");
      }
      return active;
    }
    await ensureArtifact(build.revision, bytes);
    next = withArtifact({
      ...build,
      publishedAt: active?.revision === build.revision ? active.publishedAt : now(),
    });
  }
  if (active?.revision !== next.revision && active) {
    // Capture a hash-verified old artifact before promoting the first immutable build.
    if (active.artifactFormat === undefined) await ensureArtifact(active.revision, live);
    if (!rollback || (live !== null && digest(live) === active.revision)) next.previous = withArtifact(active);
  }
  if (!(await compareAndSwap(before, next))) {
    throw new Error("Client channel changed during publication; verify its state before retrying");
  }
  return next;
}
