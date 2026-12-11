// Wires the account API to a store chosen from the environment.
//
//   DATABASE_URL   Postgres connection string; when set, accounts live there
//   DATABASE_SSL   disable | require | verify (default: TLS unless the host is local)
//   HEIST_DATA     directory for the JSON-file store otherwise (default data/accounts)
//   TRUST_PROXY    number of reverse proxies in front (X-Forwarded-For); on Render defaults to 1

import { join } from "node:path";
import { createAccountApi, type AccountApi } from "./routes";
import { FileStore, type AccountStore } from "./store";
import { PgStore, poolConfig } from "./pg-store";

export type { AccountApi } from "./routes";
export { createAccountApi } from "./routes";
export { FileStore, MemoryStore, type AccountStore } from "./store";

export interface AccountEnv {
  dataDir: string;
  origins: string[];
  databaseUrl?: string;
  databaseSsl?: string;
  trustProxy?: string;
  onRender?: boolean;
  log: (...args: unknown[]) => void;
}

export function openAccounts(env: AccountEnv): AccountApi {
  let store: AccountStore;
  if (env.databaseUrl) {
    store = new PgStore(() => poolConfig(env.databaseUrl!, env.databaseSsl), (m) => env.log(m));
    env.log("accounts: using Postgres");
  } else {
    store = new FileStore(join(env.dataDir, "accounts"));
    env.log(`accounts: using JSON files in ${join(env.dataDir, "accounts")}`);
  }
  const trust = env.trustProxy !== undefined && env.trustProxy !== "" ? Math.max(0, Math.floor(Number(env.trustProxy)) || 0) : env.onRender ? 1 : 0;
  return createAccountApi({ store, origins: env.origins, trustProxy: trust, log: env.log });
}
