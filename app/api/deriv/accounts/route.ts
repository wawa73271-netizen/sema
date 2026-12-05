import { NextResponse } from "next/server";
import { getDerivSession } from "@/lib/server/deriv-session";

export async function GET() {
  const session = await getDerivSession();
  if (!session) {
    return NextResponse.json(
      { error: "Deriv session missing or expired. Reconnect your account." },
      { status: 401, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  const response = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) {
    return NextResponse.json({ error: result.errors?.[0]?.message ?? "Could not retrieve Deriv accounts." }, { status: response.status });
  }

  return NextResponse.json(result);
}
