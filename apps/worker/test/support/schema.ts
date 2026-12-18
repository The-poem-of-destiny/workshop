import initial from "../../migrations/0001_initial.sql?raw";
import periodPopularityAndIndexes from "../../migrations/0002_d1_period_popularity_and_indexes.sql?raw";
import periodPopularityLiveTriggers from "../../migrations/0003_period_popularity_live_triggers.sql?raw";
import { splitSql } from "./sql";

const migrations = [initial, periodPopularityAndIndexes, periodPopularityLiveTriggers];

export async function applySchema(db: D1Database): Promise<void> {
  for (const raw of migrations) {
    const sql = raw.replace(/^\s*--.*$/gm, "").replace(/^\s*PRAGMA\b.*$/gm, "");
    for (const statement of splitSql(sql)) await db.prepare(statement).run();
  }
}
