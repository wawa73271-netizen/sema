import { NextResponse } from "next/server";
import { getDerivSession } from "@/lib/server/deriv-session";

export async function GET() {
  const session = await getDerivSession();
  if (!session?.subjectHash) {
    return NextResponse.json(
      { authenticated: false },
      { status: 401, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  return NextResponse.json(
    { authenticated: true, expiresAt: session.expiresAt },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
