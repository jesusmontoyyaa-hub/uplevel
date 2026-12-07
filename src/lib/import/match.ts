import { nameSimilarity, nameVariants, normalizeCode, normalizeName } from "./text";

/**
 * Matching spreadsheet rows to the roster.
 *
 *   1. employee code (exact, ignoring case)
 *   2. email (exact, ignoring case)
 *   3. name: exact after normalising case, accents, punctuation and spacing
 *      ("Smith, John" is read as "John Smith")
 *
 * Similar names are only SUGGESTED. A suggested match is never used until a
 * manager confirms it. Nobody is ever added to the roster by an import.
 */

export type RosterEmployee = {
  id: string;
  fullName: string;
  code: string | null;
  email: string | null;
  storeId: string | null;
  archived: boolean;
};

export type RosterStore = { id: string; name: string; code: string | null; archived: boolean };

export type EmployeeIdentity = { name: string; code: string; email: string };

export type EmployeeMatch =
  | { kind: "matched"; employee: RosterEmployee; by: "code" | "email" | "name" }
  | { kind: "ambiguous"; candidates: RosterEmployee[] }
  | { kind: "unknown"; suggestions: { employee: RosterEmployee; score: number }[] }
  | { kind: "missing" };

/** How an identity is remembered when a manager links or skips it. */
export function employeeIdentityKey(identity: EmployeeIdentity): string | null {
  if (identity.code.trim()) return `code:${normalizeCode(identity.code)}`;
  if (identity.email.trim()) return `email:${normalizeCode(identity.email)}`;
  if (identity.name.trim()) return `name:${normalizeName(identity.name)}`;
  return null;
}

export function identityLabel(identity: EmployeeIdentity): string {
  return [identity.name.trim(), identity.code.trim() && `code ${identity.code.trim()}`, identity.email.trim()].filter(Boolean).join(", ");
}

const SUGGESTION_THRESHOLD = 0.75;

export class EmployeeMatcher {
  private readonly byCode = new Map<string, RosterEmployee[]>();
  private readonly byEmail = new Map<string, RosterEmployee[]>();
  private readonly byName = new Map<string, RosterEmployee[]>();
  private readonly byId = new Map<string, RosterEmployee>();

  constructor(private readonly roster: readonly RosterEmployee[]) {
    const add = (map: Map<string, RosterEmployee[]>, key: string, e: RosterEmployee) => {
      if (!key) return;
      map.set(key, [...(map.get(key) ?? []), e]);
    };
    for (const e of roster) {
      this.byId.set(e.id, e);
      if (e.code) add(this.byCode, normalizeCode(e.code), e);
      if (e.email) add(this.byEmail, normalizeCode(e.email), e);
      add(this.byName, normalizeName(e.fullName), e);
    }
  }

  get(id: string): RosterEmployee | undefined {
    return this.byId.get(id);
  }

  match(identity: EmployeeIdentity): EmployeeMatch {
    const code = normalizeCode(identity.code);
    const email = normalizeCode(identity.email);
    if (!code && !email && !normalizeName(identity.name)) return { kind: "missing" };

    for (const [key, map, by] of [[code, this.byCode, "code"], [email, this.byEmail, "email"]] as const) {
      if (!key) continue;
      const found = map.get(key) ?? [];
      if (found.length === 1) return { kind: "matched", employee: found[0], by };
      if (found.length > 1) return { kind: "ambiguous", candidates: found };
    }

    const found = new Map<string, RosterEmployee>();
    for (const variant of nameVariants(identity.name)) {
      for (const e of this.byName.get(variant) ?? []) found.set(e.id, e);
    }
    if (found.size === 1) return { kind: "matched", employee: [...found.values()][0], by: "name" };
    if (found.size > 1) return { kind: "ambiguous", candidates: [...found.values()] };
    return { kind: "unknown", suggestions: this.suggest(identity.name) };
  }

  /** Up to three roster employees with similar names, best first. */
  suggest(name: string): { employee: RosterEmployee; score: number }[] {
    const variants = nameVariants(name).filter(Boolean);
    if (variants.length === 0) return [];
    return this.roster
      .map((employee) => ({
        employee,
        score: Math.max(...variants.map((v) => nameSimilarity(v, normalizeName(employee.fullName)))),
      }))
      .filter((s) => s.score >= SUGGESTION_THRESHOLD)
      .sort((a, b) => b.score - a.score || a.employee.fullName.localeCompare(b.employee.fullName))
      .slice(0, 3);
  }
}

export type StoreMatch =
  | { kind: "matched"; store: RosterStore }
  | { kind: "ambiguous" }
  | { kind: "unknown" };

/** A store by its code or name, ignoring case, accents and punctuation. */
export function matchStore(text: string, stores: readonly RosterStore[]): StoreMatch {
  const code = normalizeCode(text);
  const byCode = stores.filter((s) => s.code && normalizeCode(s.code) === code);
  if (byCode.length === 1) return { kind: "matched", store: byCode[0] };
  const name = normalizeName(text);
  const byName = stores.filter((s) => normalizeName(s.name) === name);
  if (byName.length === 1) return { kind: "matched", store: byName[0] };
  if (byCode.length > 1 || byName.length > 1) return { kind: "ambiguous" };
  return { kind: "unknown" };
}
