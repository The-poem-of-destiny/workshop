import initial from "../../migrations/0001_initial.sql?raw";
import periodPopularityAndIndexes from "../../migrations/0002_d1_period_popularity_and_indexes.sql?raw";
import userNotifications from "../../migrations/0003_user_notifications.sql?raw";
import authorSubmissionTokens from "../../migrations/0004_author_submission_tokens.sql?raw";
import projectRegexKeys from "../../migrations/0005_project_regex_keys.sql?raw";
import recommendationEligibilityKeepOnUpdate from "../../migrations/0006_recommendation_eligibility_keep_on_update.sql?raw";
import startupBlockDaily from "../../migrations/0007_startup_block_daily.sql?raw";
import publicUpdatedCatalog from "../../migrations/0008_public_updated_catalog.sql?raw";
import { splitSql } from "./sql";

const migrations = [
  initial,
  periodPopularityAndIndexes,
  userNotifications,
  authorSubmissionTokens,
  projectRegexKeys,
  recommendationEligibilityKeepOnUpdate,
  startupBlockDaily,
  publicUpdatedCatalog,
];

export async function applySchema(db: D1Database): Promise<void> {
  for (const raw of migrations) {
    const sql = raw.replace(/^\s*--.*$/gm, "").replace(/^\s*PRAGMA\b.*$/gm, "");
    for (const statement of splitSql(sql)) await db.prepare(statement).run();
  }
}
