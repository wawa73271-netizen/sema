import { cookies } from "next/headers";

const COOKIE_NAME = "sema_deriv_session";
const OAUTH_COOKIE = "sema_deriv_oauth";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Web Crypto's TypeScript definitions require an ArrayBuffer-backed source.
// Copy bytes into a fresh ArrayBuffer so SharedArrayBuffer is never in the type.
function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function secret(): string {
  const value = process.env.DERIV_SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("DERIV_SESSION_SECRET must be set to at least 32 characters.");
  return value;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function encryptionKey(): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", asArrayBuffer(encoder.encode(secret())));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: asArrayBuffer(iv) }, await encryptionKey(), asArrayBuffer(encoder.encode(JSON.stringify(value))));
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(encrypted))}`;
}

export async function unseal<T>(value: string): Promise<T> {
  const [ivText, dataText] = value.split(".");
  if (!ivText || !dataText) throw new Error("Invalid encrypted session.");
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: asArrayBuffer(fromBase64Url(ivText)) }, await encryptionKey(), asArrayBuffer(fromBase64Url(dataText)));
  return JSON.parse(decoder.decode(plaintext)) as T;
}

export async function setOAuthCookie(payload: { state: string; verifier: string }) {
  const jar = await cookies();
  jar.set(OAUTH_COOKIE, await seal(payload), {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
    path: "/", maxAge: 600,
  });
}

export async function consumeOAuthCookie() {
  const jar = await cookies();
  const value = jar.get(OAUTH_COOKIE)?.value;
  jar.delete(OAUTH_COOKIE);
  if (!value) throw new Error("OAuth session expired. Please try connecting again.");
  return unseal<{ state: string; verifier: string }>(value);
}

export type DerivSession = { accessToken: string; expiresAt: number; subjectHash?: string };

export async function setDerivSession(session: DerivSession) {
  const jar = await cookies();
  jar.set(COOKIE_NAME, await seal(session), {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
    path: "/", maxAge: Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000)),
  });
}

export async function getDerivSession(): Promise<DerivSession | null> {
  const jar = await cookies();
  const value = jar.get(COOKIE_NAME)?.value;
  if (!value) return null;
  try {
    const session = await unseal<DerivSession>(value);
    if (!session.accessToken || session.expiresAt <= Date.now() + 30_000) return null;
    return session;
  } catch {
    return null;
  }
}

export async function clearDerivSession() {
  const jar = await cookies();
  jar.delete(COOKIE_NAME);
  jar.delete(OAUTH_COOKIE);
}

export function getRedirectUri(): string {
  const uri = process.env.DERIV_REDIRECT_URI;
  if (!uri) throw new Error("DERIV_REDIRECT_URI is not configured.");
  return uri;
}
