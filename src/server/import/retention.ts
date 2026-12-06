import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BUCKET } from "./service";

/**
 * File retention: delete original spreadsheet files whose retention period
 * has ended.
 *
 * For each expired upload it removes the file from private storage, then
 * calls public.mark_upload_file_deleted, which records the deletion, erases
 * the raw cell values staged from the file, and writes an audit entry.
 * Imported performance results and history are never touched.
 *
 * It must be given the server-only admin client (the service role): the job
 * runs for every business, with no signed-in user. It only ever reads upload
 * ids and storage paths, and only ever deletes expired files.
 *
 * Scheduling is set up in Milestone 9. Until then it runs when the protected
 * job route is called, and managers can delete files early themselves.
 */

export const RETENTION_BATCH_SIZE = 200;

export type RetentionResult = {
  /** Expired uploads found in this run. */
  expired: number;
  /** Files deleted and recorded as deleted. */
  deleted: number;
  /** Uploads that could not be processed (they are retried on the next run). */
  failed: { uploadId: string; reason: string }[];
};

type ExpiredUpload = { id: string; storage_path: string };

export async function purgeExpiredUploadFiles(
  admin: SupabaseClient,
  options: { now?: Date; batchSize?: number } = {},
): Promise<RetentionResult> {
  const now = (options.now ?? new Date()).toISOString();
  const batchSize = Math.min(Math.max(options.batchSize ?? RETENTION_BATCH_SIZE, 1), 1000);

  const { data, error } = await admin
    .from("performance_uploads")
    .select("id, storage_path")
    .is("file_deleted_at", null)
    .lte("file_expires_at", now)
    .order("file_expires_at")
    .limit(batchSize)
    .returns<ExpiredUpload[]>();
  if (error) throw new Error(`Could not list expired uploads: ${error.message}`);

  const result: RetentionResult = { expired: data?.length ?? 0, deleted: 0, failed: [] };
  for (const upload of data ?? []) {
    // Storage first: the database refuses to mark a file deleted while it still exists.
    // Removing a file that is already gone succeeds, so a half-finished run is safe to repeat.
    const removed = await admin.storage.from(BUCKET).remove([upload.storage_path]);
    if (removed.error) {
      result.failed.push({ uploadId: upload.id, reason: "storage" });
      continue;
    }
    const marked = await admin.rpc("mark_upload_file_deleted", { p_upload_id: upload.id });
    if (marked.error) {
      result.failed.push({ uploadId: upload.id, reason: "database" });
      continue;
    }
    result.deleted += 1;
  }
  return result;
}
