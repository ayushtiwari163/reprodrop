import type { Database } from "@reprodrop/database";
import type { FetchLike, JiraApi } from "@reprodrop/jira";
import type { AppConfig } from "./config";
import type { TokenCipher } from "./lib/crypto";
import type { Storage } from "./storage";

/** Everything route handlers need. Built once in main.ts (or per test). */
export interface AppContext {
  config: AppConfig;
  db: Database;
  storage: Storage;
  cipher: TokenCipher;
  jira: {
    /** Returns a Jira client for live mode, given a way to obtain an access token. */
    createClient: (getAccessToken: () => Promise<string>) => JiraApi;
    /** Shared in-memory Jira used when JIRA_MODE=mock. */
    mock: JiraApi | null;
    fetch: FetchLike;
  };
}
