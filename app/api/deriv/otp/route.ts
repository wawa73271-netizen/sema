import { NextRequest, NextResponse } from "next/server";
import { getDerivSession } from "@/lib/server/deriv-session";

export async function POST(request: NextRequest) {
  const session = await getDerivSession();
  if (!session) return NextResponse.json({ error: "Deriv session missing or expired. Reconnect your account." }, { status: 401 });

  let accountId = "";
  try {
    const body = await request.json();
    accountId = typeof body.accountId === "string" ? body.accountId : "";
  } catch {
    return NextResponse.json({ error: "A valid accountId is required." }, { status: 400 });
  }
  if (!accountId || !/^[A-Za-z0-9_-]{4,64}$/.test(accountId)) {
    return NextResponse.json({ error: "Invalid accountId." }, { status: 400 });
  }

  const accountsResponse = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    cache: "no-store",
  });
  const accountsPayload = await accountsResponse.json();
  if (!accountsResponse.ok) {
    return NextResponse.json(
      { error: accountsPayload.errors?.[0]?.message ?? "Could not verify your Deriv account." },
      { status: accountsResponse.status },
    );
  }

  const accountsRoot = accountsPayload.data ?? accountsPayload;
  const accountRows = Array.isArray(accountsRoot)
    ? accountsRoot
    : Array.isArray(accountsRoot.accounts)
      ? accountsRoot.accounts
      : [];
  const verified = accountRows.some((item: Record<string, unknown>) =>
    String(item.account_id ?? item.accountId ?? item.id ?? "") === accountId
  );
  if (!verified) {
    return NextResponse.json(
      { error: "That account is not available under the current Deriv authorization." },
      { status: 403 },
    );
  }

  const response = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.accessToken}` },
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok || !result.data?.url) {
    return NextResponse.json({ error: result.errors?.[0]?.message ?? "Could not create an authenticated WebSocket session." }, { status: response.status || 502 });
  }
  return NextResponse.json({ url: result.data.url, app_id: process.env.DERIV_CLIENT_ID ?? "" });
}
