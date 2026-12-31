export interface Env {
  CONTENT_SERVICE: WorkerBindings["CONTENT_SERVICE"];
  MAINTENANCE_TOKEN?: string;
  ASSETS?: WorkerBindings["ASSETS"];
  APP_VERSION?: string;
  ALLOWED_ORIGINS?: string;
  PUBLIC_ORIGIN?: string;
  PUBLIC_ASSETS_BASE_URL?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  DISCORD_ALLOWED_GUILD_IDS?: string;
  DISCORD_AUTHOR_GUILD_ID?: string;
  DISCORD_GUILD_ROLE_IDS?: string;
  DISCORD_FEATURED_CREATOR_ROLE?: string;
  SESSION_HASH_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  LOG_SAMPLE_RATE?: string;
  RECOMMENDATION_POLICY?: string;
  VERSION_METADATA?: { id: string };
  CACHE_TTL_PUBLIC_SECONDS?: string;
  CACHE_TTL_REFERENCE_SECONDS?: string;
  CACHE_TTL_IMMUTABLE_SECONDS?: string;
  CACHE_TTL_INTERNAL_SECONDS?: string;
  REMOTE_CHECKER_URL?: string;
  REMOTE_CHECKER_TOKEN?: string;
}

export interface DataEnv extends Env {
  DB: WorkerBindings["DB"];
  R2: WorkerBindings["R2"];
  PUBLIC_COVERS?: R2Bucket;
}
