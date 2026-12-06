import { NextResponse } from "next/server";
import { setOAuthCookie, getRedirectUri } from "@/lib/server/deriv-session";

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function GET() {
  try {
    const clientId = process.env.DERIV_CLIENT_ID;
    if (!clientId) throw new Error("DERIV_CLIENT_ID is not configured.");
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(64)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = base64Url(new Uint8Array(digest));
    const state = base64Url(crypto.getRandomValues(new Uint8Array(24)));
    const redirectUri = getRedirectUri();
    await setOAuthCookie({ state, verifier });

    const url = new URL("https://auth.deriv.com/oauth2/auth");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "openid trade",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    return NextResponse.redirect(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start Deriv authentication.";
    const redirect = new URL("/", process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000");
    redirect.searchParams.set("login_error", message);
    return NextResponse.redirect(redirect);
  }
}
