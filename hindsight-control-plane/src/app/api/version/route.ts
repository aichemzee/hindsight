import { NextResponse } from "next/server";
import { localizeApiErrorPayload } from "@/lib/i18n/api-errors";
import { sdk, getLowLevelClient } from "@/lib/hindsight-client";
import { isTenantAuthEnabled } from "@/lib/auth/session";

export async function GET(request: Request) {
  try {
    const response = await sdk.getVersion({
      client: await getLowLevelClient(),
    });

    if (response.error) {
      console.error("API error getting version:", response.error);
      return NextResponse.json(
        localizeApiErrorPayload(request, {
          error: "Failed to get version",
          errorKey: "api.errors.version.fetch",
        }),
        { status: 500 }
      );
    }

    const data = response.data as Record<string, unknown>;
    const features = (data.features ?? {}) as Record<string, boolean>;
    // True whenever the UI holds a session the user can end — either the shared access key or
    // tenant auth. It gates the logout control, so omitting tenant auth here leaves anyone
    // signed in with no way to sign out.
    features.access_key_auth = !!process.env.HINDSIGHT_CP_ACCESS_KEY || isTenantAuthEnabled();
    data.features = features;

    return NextResponse.json(data, { status: 200 });
  } catch (error) {
    console.error("Error getting version:", error);
    return NextResponse.json(
      localizeApiErrorPayload(request, {
        error: "Failed to get version",
        errorKey: "api.errors.version.fetch",
      }),
      { status: 500 }
    );
  }
}
