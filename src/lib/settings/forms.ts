import { z } from "zod";
import { MAX_PRIORITY_WEIGHT, MAX_THRESHOLD_PCT, normalizePercentInput, parseNumeric, type MetricValueType } from "@/lib/kpi";
import { BUSINESS_TYPES, CURRENCIES, isValidTimeZone } from "./business";

/**
 * Input rules for the Milestone 4 settings forms. They run on the server for
 * every submission; the database checks the same rules again.
 */

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .optional()
    .transform((v) => v || undefined);

const checkbox = z
  .union([z.literal("on"), z.literal("true"), z.literal(""), z.undefined()])
  .transform((v) => v === "on" || v === "true");

const uuid = z.uuid("Invalid reference");

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, "Enter a real date");

// ---------------------------------------------------------------------------
// Business information
// ---------------------------------------------------------------------------
export const businessSettingsSchema = z.object({
  name: z.string().trim().min(1, "Enter the business's display name").max(120, "Name is too long"),
  legalName: optionalText(200, "Legal name is too long"),
  businessType: z
    .union([z.enum(BUSINESS_TYPES.map((t) => t.value) as [string, ...string[]]), z.literal("")])
    .optional()
    .transform((v) => v || undefined),
  timezone: z.string().trim().refine(isValidTimeZone, "Choose a valid time zone"),
  currencyCode: z.enum(CURRENCIES.map((c) => c.code) as [string, ...string[]], "Choose a currency"),
});

// ---------------------------------------------------------------------------
// Markets
// ---------------------------------------------------------------------------
export const marketSchema = z.object({
  name: z.string().trim().min(1, "Enter a market name").max(120, "Name is too long"),
  code: optionalText(64, "Code is too long"),
});

export const storeMarketSchema = z.object({
  storeId: uuid,
  marketId: z.union([uuid, z.literal("")]).transform((v) => v || null),
});

// ---------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------
export const KPI_KEY_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

/** A key suggestion from a KPI name: "Accessory Attach %" -> "accessory_attach". */
export function keyFromName(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[0-9_]+/, "")
    .slice(0, 63)
    .replace(/_+$/, "");
  return base || "kpi";
}

function numberField(label: string) {
  return z.string().trim().min(1, `Enter ${label}`).transform((v, ctx) => {
    const parsed = parseNumeric(v);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: `${label[0].toUpperCase()}${label.slice(1)} must be a number` });
      return z.NEVER;
    }
    return parsed.value;
  });
}

/** Header aliases typed one per line (or comma separated), de-duplicated. */
export function parseAliases(text: string): string[] {
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const raw of text.split(/[\n,]/)) {
    const alias = raw.trim();
    if (!alias || seen.has(alias.toLowerCase())) continue;
    seen.add(alias.toLowerCase());
    aliases.push(alias);
  }
  return aliases;
}

const kpiFields = {
  name: z.string().trim().min(1, "Enter a KPI name").max(120, "Name is too long"),
  description: optionalText(1000, "Description is too long"),
  category: optionalText(60, "Category is too long"),
  valueType: z.enum(["percent", "number", "currency", "count"], "Choose a value type"),
  direction: z.enum(["higher_is_better", "lower_is_better"], "Choose a direction"),
  customThresholds: checkbox,
  atTargetPct: z.string().optional(),
  onTrackPct: z.string().optional(),
  allowNegative: checkbox,
  priorityWeight: numberField("a priority weight").refine(
    (w) => w > 0 && w <= MAX_PRIORITY_WEIGHT && Math.round(w * 100) === w * 100,
    `Priority weight must be above 0 and at most ${MAX_PRIORITY_WEIGHT}, with up to 2 decimals`,
  ),
  displayOrder: numberField("a display order").refine((v) => Number.isInteger(v) && Math.abs(v) <= 100000, "Display order must be a whole number"),
  headerAliases: z
    .string()
    .optional()
    .transform((v) => parseAliases(v ?? ""))
    .refine((list) => list.length <= 50, "Use at most 50 spreadsheet headings")
    .refine((list) => list.every((a) => a.length <= 120), "Each spreadsheet heading must be at most 120 characters"),
};

type KpiDraft = {
  customThresholds: boolean;
  atTargetPct?: string;
  onTrackPct?: string;
};

/** Both thresholds or neither; same rules as the database and the engine. */
function withThresholds<T extends KpiDraft>(value: T, ctx: z.RefinementCtx) {
  if (!value.customThresholds) return { ...value, thresholds: null };
  const at = parseNumeric(value.atTargetPct ?? "");
  const on = parseNumeric(value.onTrackPct ?? "");
  if (!at.ok) ctx.addIssue({ code: "custom", path: ["atTargetPct"], message: "Enter the At/Above Target threshold" });
  if (!on.ok) ctx.addIssue({ code: "custom", path: ["onTrackPct"], message: "Enter the On Track threshold" });
  if (!at.ok || !on.ok) return z.NEVER;
  if (on.value <= 0) ctx.addIssue({ code: "custom", path: ["onTrackPct"], message: "The On Track threshold must be above 0" });
  if (on.value >= at.value) ctx.addIssue({ code: "custom", path: ["onTrackPct"], message: "The On Track threshold must be below the At/Above Target threshold" });
  if (at.value > MAX_THRESHOLD_PCT) ctx.addIssue({ code: "custom", path: ["atTargetPct"], message: `The At/Above Target threshold can be at most ${MAX_THRESHOLD_PCT}%` });
  if ([at.value, on.value].some((v) => Math.round(v * 100) !== v * 100)) {
    ctx.addIssue({ code: "custom", path: ["atTargetPct"], message: "Thresholds can have up to 2 decimals" });
  }
  return { ...value, thresholds: { atTargetPct: at.value, onTrackPct: on.value } };
}

export const createKpiSchema = z
  .object({
    key: z
      .string()
      .trim()
      .regex(KPI_KEY_PATTERN, "Use a lowercase letter first, then lowercase letters, numbers or underscores (up to 63)"),
    ...kpiFields,
  })
  .transform(withThresholds);

export const updateKpiSchema = z.object({ kpiId: uuid, ...kpiFields, isActive: checkbox }).transform(withThresholds);

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

/**
 * Parse a target in the KPI's own unit. Percent KPIs use the 0-100 scale:
 * "35" and "35%" mean 35%. "0.35" is refused as ambiguous rather than guessed.
 */
export function parseTargetInput(
  raw: string,
  valueType: MetricValueType,
  allowNegative: boolean,
): { ok: true; value: number } | { ok: false; message: string } {
  const text = raw.trim();
  if (!text) return { ok: false, message: "Enter a target" };
  let value: number;
  if (valueType === "percent") {
    const parsed = normalizePercentInput(text);
    if (!parsed.ok) return { ok: false, message: "Enter the target as a number, e.g. 35 for 35%" };
    if (parsed.ambiguous) {
      return { ok: false, message: `Percentages use a 0-100 scale. Did you mean ${parsed.alternative}%? Enter ${parsed.alternative} (or ${parsed.value}% to keep it).` };
    }
    value = parsed.value;
  } else {
    const parsed = parseNumeric(text);
    if (!parsed.ok) return { ok: false, message: "Enter the target as a number without symbols or commas" };
    value = parsed.value;
  }
  if (value < 0 && !allowNegative) return { ok: false, message: "This KPI does not allow negative targets" };
  if (valueType === "count" && !Number.isInteger(value)) return { ok: false, message: "Count targets must be whole numbers" };
  if (Math.abs(value) >= 1e12) return { ok: false, message: "That target is too large" };
  return { ok: true, value };
}

export const goalSchema = z
  .object({
    metricId: uuid,
    scope: z.enum(["organization", "store", "employee"], "Choose who the goal is for"),
    storeId: z.union([uuid, z.literal("")]).optional().transform((v) => v || null),
    employeeId: z.union([uuid, z.literal("")]).optional().transform((v) => v || null),
    targetValue: z.string(),
    effectiveFrom: isoDate,
    effectiveTo: z.union([isoDate, z.literal("")]).optional().transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    if (v.scope === "store" && !v.storeId) ctx.addIssue({ code: "custom", path: ["storeId"], message: "Choose a store" });
    if (v.scope === "employee" && !v.employeeId) ctx.addIssue({ code: "custom", path: ["employeeId"], message: "Choose an employee" });
    if (v.effectiveTo && v.effectiveTo < v.effectiveFrom) {
      ctx.addIssue({ code: "custom", path: ["effectiveTo"], message: "The end date must be on or after the start date" });
    }
  })
  .transform((v) => ({
    ...v,
    storeId: v.scope === "store" ? v.storeId : null,
    employeeId: v.scope === "employee" ? v.employeeId : null,
  }));

export const changeTargetSchema = z.object({
  goalId: uuid,
  targetValue: z.string(),
  effectiveFrom: isoDate,
});

export const endGoalSchema = z.object({ goalId: uuid, effectiveTo: isoDate });
