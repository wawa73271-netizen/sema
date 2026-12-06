import { NextRequest, NextResponse } from "next/server";
import { ensureDerivIdentity, establishSupabaseSession, getDerivAccounts, getDerivSubjectHash } from "@/lib/server/deriv-identity";
import { clearDerivSession, consumeOAuthCookie, getRedirectUri, setDerivSession } from "@/lib/server/deriv-session";

const TOKEN_URL = "https://auth.deriv.com/oauth2/token";

export async function GET(request: NextRequest) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin;
  let derivSessionCreated = false;
  try {
    const providerError = request.nextUrl.searchParams.get("error");
    if (providerError) {
      try {
        await consumeOAuthCookie();
      } catch {
        // Continue with the provider error even if the OAuth cookie already expired.
      }
      throw new Error(request.nextUrl.searchParams.get("error_description") ?? providerError);
    }
    const code = request.nextUrl.searchParams.get("code");
    const returnedState = request.nextUrl.searchParams.get("state");
    if (!code || !returnedState) throw new Error("Deriv did not return an authorization code and state.");

    const oauth = await consumeOAuthCookie();
    if (oauth.state !== returnedState) throw new Error("Deriv sign-in state validation failed. Please retry.");

    const clientId = process.env.DERIV_CLIENT_ID;
    if (!clientId) throw new Error("DERIV_CLIENT_ID is not configured.");
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: oauth.verifier,
        redirect_uri: getRedirectUri(),
      }),
      cache: "no-store",
    });
    const result = await response.json();
    const expiresIn = Number(result.expires_in);
    if (!response.ok || typeof result.access_token !== "string" || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new Error(result.error_description ?? result.error ?? "Deriv token exchange failed.");
    }

    const accounts = await getDerivAccounts(result.access_token);
    if (!accounts.length) throw new Error("No trading accounts were found.");
    const subjectHash = await getDerivSubjectHash(result.access_token);
    const identity = await ensureDerivIdentity(subjectHash, accounts);
    await setDerivSession({
      accessToken: result.access_token,
      expiresAt: Date.now() + expiresIn * 1000,
      subjectHash,
    });
    derivSessionCreated = true;
    const redirectUrl = new URL("/", appUrl);
    redirectUrl.searchParams.set("login", "success");
    if (!identity.activeAccountId && accounts.length > 1) {
      redirectUrl.searchParams.set("choose_account", "1");
    }
    const redirect = NextResponse.redirect(redirectUrl);
    await establishSupabaseSession(request, redirect, identity);
    return redirect;
  } catch (error) {
    if (derivSessionCreated) await clearDerivSession();
    const message = error instanceof Error ? error.message : "Deriv authentication failed.";
    const redirect = new URL("/", appUrl);
    redirect.searchParams.set("login_error", message);
    return NextResponse.redirect(redirect);
  }
}
