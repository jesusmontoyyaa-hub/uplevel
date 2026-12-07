import { describe, expect, it } from "vitest";
import { duplicateNotice, type EarlierCopy } from "@/lib/import";

const copy = (over: Partial<EarlierCopy>): EarlierCopy => ({
  id: "u1", fileName: "november.csv", createdAt: "2026-12-01T10:00:00Z", status: "validated", importedAt: null, ...over,
});
const date = (iso: string) => `on ${iso.slice(0, 10)}`;

describe("identical earlier uploads", () => {
  it("says nothing for a new file, or when earlier copies failed or were cancelled", () => {
    expect(duplicateNotice([], date)).toBeNull();
    expect(duplicateNotice([copy({ status: "failed" }), copy({ id: "u2", status: "cancelled" })], date)).toBeNull();
  });

  it("warns about an imported copy, without blocking a re-import", () => {
    const notice = duplicateNotice([copy({ status: "imported", importedAt: "2026-12-02T09:00:00Z" })], date)!;
    expect(notice.imported).toBe(true);
    expect(notice.latest.id).toBe("u1");
    expect(notice.message).toContain("identical to “november.csv”, imported on 2026-12-02");
    expect(notice.message).toContain("replacements still need your confirmation");
  });

  it("points to an unfinished copy so the manager can continue it", () => {
    const notice = duplicateNotice([copy({ id: "old", createdAt: "2026-11-01T00:00:00Z" }), copy({ id: "new", createdAt: "2026-12-03T00:00:00Z", fileName: "nov (2).csv" })], date)!;
    expect(notice.imported).toBe(false);
    expect(notice.latest.id).toBe("new");
    expect(notice.message).toContain("“nov (2).csv”, uploaded on 2026-12-03 (and 1 earlier upload)");
    expect(notice.message).toContain("hasn't been imported yet");
  });

  it("prefers the imported copy when there are several", () => {
    const notice = duplicateNotice([
      copy({ id: "draft", createdAt: "2026-12-05T00:00:00Z" }),
      copy({ id: "done", status: "imported", createdAt: "2026-12-01T00:00:00Z", importedAt: "2026-12-01T01:00:00Z" }),
    ], date)!;
    expect(notice.latest.id).toBe("done");
    expect(notice.message).toContain("(and 1 earlier upload)");
  });
});
