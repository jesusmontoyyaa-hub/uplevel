import Link from "next/link";
import { duplicateNotice, type EarlierCopy } from "@/lib/import";

const date = (iso: string) => `on ${new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium" })}`;

/** A warning (never a block) when the same file was uploaded before. */
export function DuplicateNotice({ copies, uploadsPath }: { copies: EarlierCopy[]; uploadsPath: string }) {
  const notice = duplicateNotice(copies, date);
  if (!notice) return null;
  return (
    <div role="status" data-testid="duplicate-notice" className="rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning">
      {notice.message}{" "}
      <Link href={`${uploadsPath}/${notice.latest.id}`} className="underline">Open the earlier upload</Link>
    </div>
  );
}
