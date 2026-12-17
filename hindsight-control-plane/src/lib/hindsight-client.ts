/**
 * Hindsight API clients for the control plane.
 *
 * The dataplane API key is resolved PER REQUEST, never baked in at module scope. With
 * tenant auth on (HINDSIGHT_CP_TENANT_AUTH=true) it is the signed-in person's own key,
 * read from their session, so one control plane serves many users and the API — which
 * resolves a key to its own tenant schema — enforces the boundary. Hence:
 * getDataplaneHeaders() is async, lowLevelClient sets the key in a request interceptor,
 * and the high-level client is built per request by getHindsightClient().
 */

import { cookies } from "next/headers";
import {
  HindsightClient,
  HindsightError,
  createClient,
  createConfig,
  sdk,
} from "@vectorize-io/hindsight-client";
import { version } from "../../package.json";

import {
  ACCESS_KEY_COOKIE,
  getSessionSecret,
  isTenantAuthEnabled,
  readTenantSessionKey,
} from "@/lib/auth/session";

export const DATAPLANE_URL = process.env.HINDSIGHT_CP_DATAPLANE_API_URL || "http://localhost:8888";
const DATAPLANE_API_KEY = process.env.HINDSIGHT_CP_DATAPLANE_API_KEY || "";

/** Sent on every dataplane request so the API can tell control-plane traffic apart. */
export const USER_AGENT = `hindsight-control-plane/${version}`;

/**
 * The dataplane API key for the current request.
 *
 * In tenant mode this is the caller's own key, taken from their session, and there is
 * deliberately NO fallback to HINDSIGHT_CP_DATAPLANE_API_KEY: falling back would quietly
 * serve a request with no valid session using a shared key, the one failure that would
 * defeat the whole point. Middleware already rejects those requests; this is the second lock.
 */
export async function getDataplaneApiKey(): Promise<string | undefined> {
  if (!isTenantAuthEnabled()) {
    return DATAPLANE_API_KEY || undefined;
  }
  const token = (await cookies()).get(ACCESS_KEY_COOKIE)?.value;
  return (await readTenantSessionKey(token, getSessionSecret())) ?? undefined;
}

/**
 * Auth headers for direct fetch calls to the dataplane API.
 */
export async function getDataplaneHeaders(
  extra?: Record<string, string>
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "User-Agent": USER_AGENT, ...extra };
  const apiKey = await getDataplaneApiKey();
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }
  return headers;
}

/**
 * Build a dataplane URL for a bank-scoped endpoint with the bank id properly encoded.
 * Bank ids may contain `:`, `/`, `%`, etc. (e.g. openclaw `agent::channel::user`),
 * which must be percent-encoded before being interpolated into a URL path.
 */
export function dataplaneBankUrl(bankId: string, suffix = ""): string {
  return `${DATAPLANE_URL}/v1/default/banks/${encodeURIComponent(bankId)}${suffix}`;
}

/**
 * Dataplane URL that streams a stored file (an export archive) by its storage key.
 *
 * Built from the operation's `result_metadata.storage_key`, never its `download_url`:
 * that one is a dataplane path only on native storage, and a presigned object-store
 * URL on S3/GCS/Azure. Each segment is encoded so the key's own `%` escapes survive
 * the dataplane decoding the path once. Returns null for a key with `.`/`..` segments,
 * which URL parsing would resolve out of the download endpoint.
 */
export function dataplaneFileDownloadUrl(storageKey: string): string | null {
  const segments = storageKey.split("/");
  if (!storageKey || segments.some((s) => s === "" || s === "." || s === "..")) return null;
  return `${DATAPLANE_URL}/v1/default/files/download/${segments.map(encodeURIComponent).join("/")}`;
}

/**
 * High-level client with convenience methods, for the current request's key.
 */
export async function getHindsightClient(): Promise<HindsightClient> {
  return new HindsightClient({
    baseUrl: DATAPLANE_URL,
    apiKey: await getDataplaneApiKey(),
    userAgent: USER_AGENT,
  });
}

/**
 * Low-level client for direct SDK access. One module-scope instance serves every user:
 * the interceptor sets the current request's key on each call (it runs inside the route
 * handler's request scope, so cookies() resolves to that request).
 */
export const lowLevelClient = createClient(
  createConfig({
    baseUrl: DATAPLANE_URL,
    headers: { "User-Agent": USER_AGENT },
  })
);
lowLevelClient.interceptors.request.use(async (request) => {
  const apiKey = await getDataplaneApiKey();
  if (apiKey) {
    request.headers.set("Authorization", `Bearer ${apiKey}`);
  }
  return request;
});

/**
 * Export SDK functions for direct API access
 */
export { sdk };

/**
 * Export HindsightError for error handling
 */
export { HindsightError };
