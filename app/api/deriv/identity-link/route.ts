import { createClient as createSupabaseAdminClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { getDerivSession } from "@/lib/server/deriv-session";

export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

async function identityEmail(accountId: string): Promise<string> {
  const secret = process.env.DERIV_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("Deriv session security is not configured.");

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(accountId)),
  );
  const digest = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `sema-${digest}@sema.invalid`;
}

export async function POST(request: NextRequest) {
  try {
    const derivSession = await getDerivSession();
    if (!derivSession) {
      return json({ error: "Connect or reauthorize your Deriv account first." }, 401);
    }

    const body = await request.json().catch(() => null) as { accountId?: unknown } | null;
    const accountId = typeof body?.accountId === "string" ? body.accountId.trim() : "";
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(accountId)) {
      return json({ error: "Select a valid Deriv account." }, 400);
    }

    // Verify the selected account belongs to the currently authorized Deriv session.
    const accountsResponse = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
      headers: { Authorization: `Bearer ${derivSession.accessToken}` },
      cache: "no-store",
    });
    const accountsPayload = await accountsResponse.json();
    if (!accountsResponse.ok) {
      return json({ error: accountsPayload.errors?.[0]?.message ?? "Could not verify your Deriv account." }, accountsResponse.status);
    }

    const root = accountsPayload.data ?? accountsPayload;
    const rows = Array.isArray(root) ? root : Array.isArray(root.accounts) ? root.accounts : [];
    const verified = rows.some((item: Record<string, unknown>) =>
      String(item.account_id ?? item.accountId ?? item.id ?? "") === accountId
    );
    if (!verified) return json({ error: "That account is not available under the current Deriv authorization." }, 403);

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const secretKey = process.env.SUPABASE_SECRET_KEY;
    if (!url || !secretKey) {
      return json({ error: "SEMA identity linking is not configured yet. Add the Supabase secret key to server environment variables." }, 503);
    }

    const admin = createSupabaseAdminClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const email = await identityEmail(accountId);
    const passwordBytes = crypto.getRandomValues(new Uint8Array(48));
    const password = Array.from(passwordBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { auth_provider: "deriv", deriv_account_key: accountId },
    });

    if (created.error && !/already (registered|exists)|user already/i.test(created.error.message)) {
      return json({ error: "Could not create the SEMA identity. Check the server Supabase configuration." }, 500);
    }

    const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (link.error || !link.data.properties?.hashed_token || !link.data.user?.id) {
      return json({ error: "Could not establish the secure SEMA session." }, 500);
    }

    const { error: metadataError } = await admin.auth.admin.updateUserById(
      link.data.user.id,
      { app_metadata: { auth_provider: "deriv", deriv_account_key: accountId } },
    );
    if (metadataError) {
      return json({ error: "Could not update the linked Deriv account metadata." }, 500);
    }

    const { error: profileError } = await admin.from("profiles").upsert(
      { user_id: link.data.user.id, deriv_account_id: accountId },
      { onConflict: "user_id" },
    );
    if (profileError) {
      return json({ error: "Could not create the SEMA profile. Check the Supabase database schema and permissions." }, 500);
    }

    return json({
      email,
      token_hash: link.data.properties.hashed_token,
      account_id: accountId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Deriv identity linking failed.";
    return json({ error: message }, 500);
  }
}
