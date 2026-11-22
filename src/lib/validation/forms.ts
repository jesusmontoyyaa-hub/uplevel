import { z } from "zod";
import { RESERVED_SLUGS, SLUG_PATTERN } from "@/lib/slug";

/**
 * Input rules for every form. The same rules run on the server for every
 * submission, so a modified browser cannot skip them. (The database checks
 * many of them again.)
 */

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email is too long")
  .pipe(z.email("Enter a valid email address"));

// Matches supabase/config.toml: at least 12 characters with letters and digits.
// 72 is the most bcrypt (used by Supabase Auth) actually checks.
export const passwordSchema = z
  .string()
  .min(12, "Use at least 12 characters")
  .max(72, "Use at most 72 characters")
  .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), "Include at least one letter and one number");

export const fullNameSchema = z.string().trim().min(1, "Enter your name").max(120, "Name is too long");

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password").max(200),
  next: z.string().optional(),
});

export const registerSchema = z
  .object({
    fullName: fullNameSchema,
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
    next: z.string().optional(),
  })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({ password: passwordSchema, confirmPassword: z.string() })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

export const createBusinessSchema = z.object({
  name: z.string().trim().min(1, "Enter your business name").max(120, "Name is too long"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(SLUG_PATTERN, "Use 3-48 lowercase letters, numbers or hyphens")
    .refine((slug) => !RESERVED_SLUGS.has(slug), "That web address is reserved. Try another."),
});

export const roleSchema = z.enum(["owner", "admin", "manager", "employee"]);
export const invitableRoleSchema = z.enum(["admin", "manager", "employee"]);

export const uuidSchema = z.uuid("Invalid reference");

export const inviteSchema = z
  .object({
    email: emailSchema,
    role: invitableRoleSchema,
    employeeId: z.union([uuidSchema, z.literal("")]).optional().transform((v) => v || undefined),
    storeIds: z.array(uuidSchema).max(100).default([]),
  })
  .refine((value) => value.role !== "employee" || value.employeeId, {
    path: ["employeeId"],
    message: "Choose the employee this invitation is for",
  })
  .refine((value) => value.role === "manager" || value.storeIds.length === 0, {
    path: ["storeIds"],
    message: "Stores can only be assigned to managers",
  });

export const storeSchema = z.object({
  name: z.string().trim().min(1, "Enter a store name").max(120),
  storeCode: z.string().trim().max(64).optional().transform((v) => v || undefined),
  location: z.string().trim().max(200).optional().transform((v) => v || undefined),
});

export const employeeSchema = z.object({
  fullName: fullNameSchema,
  storeId: uuidSchema,
  employeeCode: z.string().trim().max(64).optional().transform((v) => v || undefined),
  email: z
    .union([emailSchema, z.literal("")])
    .optional()
    .transform((v) => v || undefined),
});

export const changeRoleSchema = z.object({ memberId: uuidSchema, role: roleSchema });

export type FieldErrors = Record<string, string[] | undefined>;

export function fieldErrorsOf(error: z.ZodError): FieldErrors {
  return z.flattenError(error).fieldErrors as FieldErrors;
}
