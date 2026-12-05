import { NextRequest, NextResponse } from "next/server";
import { consumeOAuthCookie, getRedirectUri, setDerivSession } from "@/lib/server/deriv-session";

const TOKEN_URL = "https://auth.deriv.com/oauth2/token";

export async function GET(request: NextRequest) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin;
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
    if (!response.ok || !result.access_token || !result.expires_in) {
      throw new Error(result.error_description ?? result.error ?? "Deriv token exchange failed.");
    }

    await setDerivSession({
      accessToken: result.access_token,
      expiresAt: Date.now() + Number(result.expires_in) * 1000,
    });
    return NextResponse.redirect(new URL("/?deriv_connected=1", appUrl));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Deriv authentication failed.";
    return NextResponse.redirect(new URL(`/?deriv_error=${encodeURIComponent(message)}`, appUrl));
  }
}
