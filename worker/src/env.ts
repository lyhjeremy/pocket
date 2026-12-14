export interface Env {
  DB: D1Database;
  AI: Ai;
  BURST?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  ALLOWED_ORIGINS: string;
  MODEL_PARSE: string;
  MODEL_NAME: string;
  MODEL_EXPLAIN: string;
  GEMINI_MODEL: string;
  GEMINI_API_KEY?: string;
  IP_SALT_SEED?: string;
  AI_MODE: 'live' | 'mock' | 'down';
  DEV_ROUTES: string;
  TEST_NO_LIMITS?: string;
  BUILD_ID?: string;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message ?? code);
  }
}
