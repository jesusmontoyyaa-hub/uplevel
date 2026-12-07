import { NextResponse, type NextRequest } from "next/server";
import { requireManagerPortal } from "@/lib/auth/dal";
import { MAX_FILE_BYTES, MAX_UPLOAD_REQUEST_BYTES } from "@/lib/import";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/rate-limit-rules";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/forms";
import { createUpload } from "@/server/import/service";

/**
 * Receives one spreadsheet (multipart form: "file", optional "storeId").
 *
 * A Route Handler rather than a Server Action, so that only THIS endpoint
 * accepts bodies up to 10 MB (Server Actions keep their 1 MB limit). It:
 *   1. accepts same-site requests only (the session cookie is also
 *      SameSite=Lax),
 *   2. checks the signed-in membership from the URL, and rate-limits uploads,
 *   3. reads at most MAX_UPLOAD_REQUEST_BYTES and refuses anything larger,
 *      whatever Content-Length claims,
 *   4. reads and stores the file as the signed-in user (Row Level Security).
 */

const json = (status: number, body: { ok: boolean; message?: string; uploadId?: string }) => NextResponse.json(body, { status });


/** Read the body, stopping as soon as it passes `limit` bytes. */
async function readLimited(request: NextRequest, limit: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return body;
}

export async function POST(request: NextRequest, { params }: RouteContext<"/[orgSlug]/manage/uploads/submit">) {
  if (!isSameOriginRequest(request.headers)) return json(403, { ok: false, message: "This request was refused." });
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_UPLOAD_REQUEST_BYTES) return json(413, { ok: false, message: "The file is larger than 10 MB." });

  const limit = await consumeRateLimit("upload", `${membership.memberId}`, RATE_LIMITS.uploadsPerUser);
  if (!limit.allowed) {
    return json(429, { ok: false, message: `Too many uploads. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.` });
  }

  const body = await readLimited(request, MAX_UPLOAD_REQUEST_BYTES);
  if (!body) return json(413, { ok: false, message: "The file is larger than 10 MB." });
  let form: FormData;
  try {
    form = await new Response(body as BodyInit, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return json(400, { ok: false, message: "The upload was incomplete. Please try again." });
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return json(400, { ok: false, message: "Choose a file to upload." });
  if (file.size > MAX_FILE_BYTES) return json(413, { ok: false, message: "The file is larger than 10 MB." });
  const storeField = form.get("storeId");
  let storeId: string | null = null;
  if (typeof storeField === "string" && storeField !== "") {
    const parsed = uuidSchema.safeParse(storeField);
    if (!parsed.success) return json(400, { ok: false, message: "Choose a valid store." });
    storeId = parsed.data;
  }

  const supabase = await createSupabaseServerClient();
  // The service-role client is passed in ONLY to record the fingerprint of the
  // bytes this route received (app users cannot write fingerprints).
  const result = await createUpload(supabase, createSupabaseAdminClient(), membership, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, storeId);
  if (!result.ok) return json(422, { ok: false, message: result.message });
  return json(201, { ok: true, uploadId: result.uploadId });
}
