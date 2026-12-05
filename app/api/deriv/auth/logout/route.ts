import { NextResponse } from "next/server";
import { clearDerivSession } from "@/lib/server/deriv-session";

export async function POST() {
  await clearDerivSession();
  return NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
