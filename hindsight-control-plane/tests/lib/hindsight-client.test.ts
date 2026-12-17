import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@vectorize-io/hindsight-client";
import { version } from "../../package.json";

const cookieJar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
  }),
}));

// The client module reads its env at import time, so each test imports it fresh.
async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return {
    client: await import("@/lib/hindsight-client"),
    session: await import("@/lib/auth/session"),
  };
}

// Run a request through the low-level client and capture what it would send.
async function sentAuthorization(lowLevelClient: Client): Promise<string | null> {
  let auth: string | null = null;
  await lowLevelClient.get({
    url: "/v1/default/banks",
    fetch: async (input: RequestInfo | URL) => {
      auth = (input as Request).headers.get("Authorization");
      return new Response("{}", { headers: { "Content-Type": "application/json" } });
    },
  });
  return auth;
}

afterEach(() => {
  vi.unstubAllEnvs();
  cookieJar.clear();
});

describe("dataplane User-Agent", () => {
  it("identifies the control plane and its version", async () => {
    const { client } = await load({});
    expect(client.USER_AGENT).toBe(`hindsight-control-plane/${version}`);
  });

  it("is sent on direct fetches and by the low-level client", async () => {
    const { client } = await load({});
    await expect(
      client.getDataplaneHeaders({ "Content-Type": "application/json" })
    ).resolves.toMatchObject({
      "User-Agent": client.USER_AGENT,
      "Content-Type": "application/json",
    });
    const headers = client.lowLevelClient.getConfig().headers as Headers;
    expect(headers.get("User-Agent")).toBe(client.USER_AGENT);
  });
});

describe("dataplane key", () => {
  it("uses the shared key when tenant auth is off", async () => {
    const { client } = await load({ HINDSIGHT_CP_DATAPLANE_API_KEY: "shared" });
    expect((await client.getDataplaneHeaders()).Authorization).toBe("Bearer shared");
    expect(await sentAuthorization(client.lowLevelClient)).toBe("Bearer shared");
  });

  it("uses the signed-in person's own key under tenant auth", async () => {
    const { client, session } = await load({
      HINDSIGHT_CP_TENANT_AUTH: "true",
      HINDSIGHT_CP_SESSION_SECRET: "secret",
      HINDSIGHT_CP_DATAPLANE_API_KEY: "shared",
    });
    cookieJar.set(
      session.ACCESS_KEY_COOKIE,
      await session.createTenantSessionToken("hsk_alice", "secret")
    );
    expect((await client.getDataplaneHeaders()).Authorization).toBe("Bearer hsk_alice");
    expect(await sentAuthorization(client.lowLevelClient)).toBe("Bearer hsk_alice");
  });

  it("never falls back to the shared key without a tenant session", async () => {
    const { client } = await load({
      HINDSIGHT_CP_TENANT_AUTH: "true",
      HINDSIGHT_CP_SESSION_SECRET: "secret",
      HINDSIGHT_CP_DATAPLANE_API_KEY: "shared",
    });
    expect((await client.getDataplaneHeaders()).Authorization).toBeUndefined();
    expect(await sentAuthorization(client.lowLevelClient)).toBeNull();
  });
});
