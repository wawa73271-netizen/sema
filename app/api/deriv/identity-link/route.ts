import { NextRequest, NextResponse } from "next/server";
import { getDerivAccounts, setActiveDerivAccount } from "@/lib/server/deriv-identity";
import { getDerivSession } from "@/lib/server/deriv-session";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

export async function POST(request: NextRequest) {
  try {
    const derivSession = await getDerivSession();
    if (!derivSession?.subjectHash) return json({ error: "Your session expired. Login again." }, 401);

    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return json({ error: "Login again to select an account." }, 401);
    if (user.app_metadata.deriv_subject_key !== derivSession.subjectHash) {
      return json({ error: "Your Deriv and SEMA sessions do not match. Login again." }, 403);
    }

    const body = await request.json().catch(() => null) as { accountId?: unknown } | null;
    const accountId = typeof body?.accountId === "string" ? body.accountId.trim() : "";
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(accountId)) {
      return json({ error: "Choose a valid account." }, 400);
    }

    const accounts = await getDerivAccounts(derivSession.accessToken);
    if (!accounts.some((account) => account.accountId === accountId)) {
      return json({ error: "That account is not available. Login again and choose another." }, 403);
    }

    await setActiveDerivAccount(user.id, accountId);
    return json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not finish login.";
    return json({ error: message }, 500);
  }
}
