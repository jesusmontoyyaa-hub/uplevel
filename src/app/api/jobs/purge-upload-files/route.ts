import { NextResponse, type NextRequest } from "next/server";
import { getServerEnv } from "@/lib/env/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { purgeExpiredUploadFiles } from "@/server/import/retention";
import { isAuthorizedJobRequest } from "@/server/jobs/authorize";

/**
 * Deletes original spreadsheet files whose retention period has ended.
 *
 * Called by a scheduler (set up in Milestone 9) with
 * `Authorization: Bearer <JOBS_SECRET>`. Without JOBS_SECRET configured, or
 * with a wrong secret, it answers 404 as if it didn't exist. It returns only
 * counts, never file names or business data.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isAuthorizedJobRequest(request.headers.get("authorization"), getServerEnv().JOBS_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  try {
    const result = await purgeExpiredUploadFiles(createSupabaseAdminClient());
    return NextResponse.json({ ok: true, expired: result.expired, deleted: result.deleted, failed: result.failed.length });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
