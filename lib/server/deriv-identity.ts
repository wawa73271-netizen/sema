import { createClient as createSupabaseAdminClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";

export type DerivAccount = {
  accountId: string;
  accountType: string;
  currency: string;
};

export type DerivIdentity = {
  email: string;
  tokenHash: string;
  subjectHash: string;
  activeAccountId: string | null;
};

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) {
    throw new Error("Login is not configured. Please contact support.");
  }
  return createSupabaseAdminClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

async function hmac(value: string): Promise<string> {
  const secret = process.env.DERIV_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("Login security is not configured.");

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)),
  );
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getDerivSubjectHash(accessToken: string): Promise<string> {
  const response = await fetch("https://auth.deriv.com/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const payload = await response.json();
  if (!response.ok || typeof payload?.sub !== "string" || !payload.sub) {
    console.error("Deriv OIDC identity lookup failed", { status: response.status });
    throw new Error(
      "Deriv did not provide a stable user identity for this login. The OAuth app must support an identity claim before SEMA can finish signing you in.",
    );
  }
  return hmac(`deriv-subject:${payload.sub}`);
}

export async function getDerivAccounts(accessToken: string): Promise<DerivAccount[]> {
  const response = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.errors?.[0]?.message ?? "Could not load your accounts.");
  }

  const root = payload.data ?? payload;
  const rows = Array.isArray(root) ? root : Array.isArray(root.accounts) ? root.accounts : [];
  const accounts = new Map<string, DerivAccount>();
  for (const item of rows as Record<string, unknown>[]) {
    if (!item || typeof item !== "object") continue;
    const accountId = String(item.account_id ?? item.accountId ?? item.id ?? "");
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(accountId)) continue;
    accounts.set(accountId, {
      accountId,
      accountType: String(item.account_type ?? item.type ?? "unknown").toLowerCase(),
      currency: String(item.currency ?? ""),
    });
  }
  return [...accounts.values()];
}

async function getMagicLink(admin: ReturnType<typeof getSupabaseAdmin>, email: string) {
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) {
    console.error("SEMA login link generation failed", {
      code: link.error.code,
      message: link.error.message,
    });
    throw new Error(`Could not create your SEMA login session (Supabase Auth ${link.error.code ?? "error"}).`);
  }
  if (!link.data.properties?.hashed_token || !link.data.user?.id) {
    console.error("SEMA login link generation returned incomplete data");
    throw new Error("Supabase Auth did not return a valid SEMA login session.");
  }
  return { tokenHash: link.data.properties.hashed_token, userId: link.data.user.id };
}

export async function ensureDerivIdentity(subjectHash: string, accounts: DerivAccount[]): Promise<DerivIdentity> {
  if (!accounts.length) throw new Error("No trading accounts were found.");

  const admin = getSupabaseAdmin();
  const email = `sema-${await hmac(`deriv-email:${subjectHash}`)}@sema.invalid`;
  const accountIds = accounts.map((account) => account.accountId);

  const { data: subjectProfile, error: subjectProfileError } = await admin
    .from("profiles")
    .select("user_id, deriv_account_id")
    .eq("deriv_subject_hash", subjectHash)
    .maybeSingle();
  if (subjectProfileError) {
    console.error("Deriv login profile lookup failed", {
      stage: "subject_lookup",
      code: subjectProfileError.code,
      message: subjectProfileError.message,
      details: subjectProfileError.details,
      hint: subjectProfileError.hint,
    });
    throw new Error(`Could not load your SEMA profile (subject lookup: ${subjectProfileError.code || "unknown"}).`);
  }

  const { data: accountProfiles, error: accountProfilesError } = await admin
    .from("profiles")
    .select("user_id, deriv_account_id, deriv_subject_hash")
    .in("deriv_account_id", accountIds);
  if (accountProfilesError) throw new Error("Could not link your Deriv accounts. Please retry.");
  if (accountProfiles?.some((profile) =>
    profile.deriv_subject_hash && profile.deriv_subject_hash !== subjectHash
  )) {
    throw new Error("A Deriv account is already linked to a different SEMA identity. Contact support.");
  }

  const accountTypeById = new Map(accounts.map((account) => [account.accountId, account.accountType]));
  const legacyProfile = accountProfiles
    ?.filter((profile) => !profile.deriv_subject_hash)
    .sort((left, right) =>
      Number(accountTypeById.get(right.deriv_account_id ?? "") === "demo")
      - Number(accountTypeById.get(left.deriv_account_id ?? "") === "demo")
    )[0];

  let userId = subjectProfile?.user_id ?? legacyProfile?.user_id ?? "";
  if (userId) {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      email,
      email_confirm: true,
      app_metadata: { auth_provider: "deriv", deriv_subject_key: subjectHash },
    });
    if (error) {
      if (!/already (registered|exists)|already been registered|duplicate/i.test(error.message)) {
        throw new Error("Could not update your SEMA identity. Please retry.");
      }
      if (subjectProfile) throw new Error("Could not update your existing SEMA identity. Please contact support.");
      const existing = await getMagicLink(admin, email);
      userId = existing.userId;
      const { error: metadataError } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { auth_provider: "deriv", deriv_subject_key: subjectHash },
      });
      if (metadataError) throw new Error("Could not update your SEMA identity. Please retry.");
    }
  } else {
    const password = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { auth_provider: "deriv", deriv_subject_key: subjectHash },
    });
    if (created.error) {
      if (!/already (registered|exists)|already been registered|duplicate/i.test(created.error.message)) {
        throw new Error("Could not create your SEMA profile. Please try again.");
      }
      userId = (await getMagicLink(admin, email)).userId;
      const { error: metadataError } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { auth_provider: "deriv", deriv_subject_key: subjectHash },
      });
      if (metadataError) throw new Error("Could not update your SEMA identity. Please retry.");
    } else {
      userId = created.data.user.id;
    }
  }

  const { error: mergeError } = await admin.rpc("merge_deriv_identity", {
    p_canonical_user_id: userId,
    p_deriv_subject_hash: subjectHash,
    p_accounts: accounts.map((account) => ({
      account_id: account.accountId,
      account_type: account.accountType,
      currency: account.currency,
    })),
  });
  if (mergeError) {
    throw new Error("Could not safely merge your saved account history. Please retry or contact support.");
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("deriv_account_id")
    .eq("user_id", userId)
    .single();
  if (profileError) {
    console.error("Deriv login profile lookup failed", {
      stage: "profile_read",
      code: profileError.code,
      message: profileError.message,
      details: profileError.details,
      hint: profileError.hint,
    });
    throw new Error(`Could not load your SEMA profile (profile read: ${profileError.code || "unknown"}).`);
  }

  const activeAccountId = profile.deriv_account_id && accountIds.includes(profile.deriv_account_id)
    ? profile.deriv_account_id
    : accounts.find((account) => account.accountType === "demo")?.accountId
      ?? (accounts.length === 1 ? accounts[0].accountId : null);
  if (profile.deriv_account_id !== activeAccountId) {
    const { error: accountError } = await admin
      .from("profiles")
      .update({ deriv_account_id: activeAccountId })
      .eq("user_id", userId);
    if (accountError) throw new Error("Could not save your selected account. Please retry.");
  }

  const { tokenHash } = await getMagicLink(admin, email);
  return { email, tokenHash, subjectHash, activeAccountId };
}

export async function setActiveDerivAccount(userId: string, accountId: string) {
  const admin = getSupabaseAdmin();
  const { error } = await admin
    .from("profiles")
    .update({ deriv_account_id: accountId })
    .eq("user_id", userId)
    .select("user_id")
    .single();
  if (error) throw new Error("Could not save your selected account.");
}

export async function establishSupabaseSession(
  request: NextRequest,
  response: NextResponse,
  identity: DerivIdentity,
) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) throw new Error("Login is not configured. Please contact support.");

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });
  const { error } = await supabase.auth.verifyOtp({
    token_hash: identity.tokenHash,
    type: "magiclink",
  });
  if (error) {
    console.error("SEMA login session verification failed", {
      code: error.code,
      message: error.message,
      status: error.status,
    });
    throw new Error(`Could not establish your SEMA login session (Supabase Auth ${error.code ?? "error"}).`);
  }
}
