/**
 * Earlier uploads of exactly the same file (same SHA-256 of its bytes).
 *
 * Identical files are WARNED about, never refused: re-importing the same
 * report is legitimate (for example after a result was edited by mistake),
 * and the preview already shows that an identical import changes nothing.
 */
export type EarlierCopy = {
  id: string;
  fileName: string;
  createdAt: string;
  status: string;
  importedAt: string | null;
};

export type DuplicateNotice = {
  /** One sentence for the manager. */
  message: string;
  /** The most recent earlier copy, to link to. */
  latest: EarlierCopy;
  imported: boolean;
};

/** Statuses of uploads that never got anywhere: not worth a warning. */
const IGNORED = new Set(["failed", "cancelled"]);

export function duplicateNotice(copies: readonly EarlierCopy[], dateLabel: (iso: string) => string): DuplicateNotice | null {
  const relevant = copies.filter((c) => !IGNORED.has(c.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (relevant.length === 0) return null;
  const latest = relevant[0];
  const importedCopy = relevant.find((c) => c.status === "imported");
  const others = relevant.length > 1 ? ` (and ${relevant.length - 1} earlier upload${relevant.length > 2 ? "s" : ""})` : "";
  const message = importedCopy
    ? `This file is identical to “${importedCopy.fileName}”, imported ${dateLabel(importedCopy.importedAt ?? importedCopy.createdAt)}${others}. Importing it again only changes results that were edited since; replacements still need your confirmation.`
    : `This file is identical to “${latest.fileName}”, uploaded ${dateLabel(latest.createdAt)}${others}, which hasn't been imported yet. You may want to continue that upload instead.`;
  return { message, latest: importedCopy ?? latest, imported: importedCopy !== undefined };
}
