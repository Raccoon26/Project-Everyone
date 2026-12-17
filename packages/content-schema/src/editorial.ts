import { z } from "zod";
import {
  contentId,
  date,
  digest,
  key,
  kinds,
  licenseSchema,
  releaseId,
  reviewTypes,
  rightsSchema,
  sourceSchema,
  states,
  tombstoneSchema,
} from "./model.ts";

export const roles = [
  "writer",
  "subject",
  "language",
  "rights",
  "publisher",
  "operations",
] as const;
export type Role = (typeof roles)[number];
export type Grant = { actor: string; role: Role };
export const reason = z.string().trim().min(1).max(320);
export const batchLimit = 1000;
export const listQuery = z.strictObject({
  q: z.string().trim().max(150).default(""),
  kind: z.enum(kinds).optional(),
  state: z.enum(states).optional(),
  locale: z.string().max(64).optional(),
  discipline: contentId.optional(),
  territory: z.string().max(16).optional(),
  level: z.number().int().min(0).max(9).optional(),
  curriculum: z.string().max(140).optional(),
  after: key.optional(),
  limit: z.number().int().min(1).max(100).default(25),
});
export type ListQuery = z.infer<typeof listQuery>;
const revision = { target: key, fingerprint: digest, reason };
const releases = { reason, release: releaseId };
export const change = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("batch"),
    reason,
    dryRun: z.boolean().default(false),
    records: z.array(z.unknown()).min(1).max(batchLimit),
    sources: z
      .array(sourceSchema)
      .max(batchLimit * 4)
      .default([]),
    licenses: z.array(licenseSchema).max(batchLimit).default([]),
    rights: z
      .array(rightsSchema)
      .max(batchLimit * 4)
      .default([]),
  }),
  z.strictObject({ action: z.literal("submit"), ...revision }),
  z.strictObject({
    action: z.literal("review"),
    ...revision,
    type: z.enum(reviewTypes),
    outcome: z.enum(["passed", "changes-required"]),
  }),
  z.strictObject({
    action: z.literal("verify-rights"),
    ...revision,
    grants: z.array(contentId).min(1).max(40),
  }),
  z.strictObject({
    action: z.literal("approve"),
    ...revision,
    expiresBefore: date.optional(),
  }),
  z.strictObject({ action: z.literal("invalidate"), ...revision }),
  z.strictObject({
    action: z.literal("retire"),
    ...revision,
    state: z.enum(["DEPRECATED", "ARCHIVED"]),
  }),
  z.strictObject({
    action: z.literal("withdraw"),
    ...revision,
    category: tombstoneSchema.shape.reason,
    replacement: key.optional(),
  }),
  z.strictObject({
    action: z.literal("stage"),
    ...releases,
    members: z.array(key).min(1).max(100000).optional(),
  }),
  z.strictObject({ action: z.literal("activate"), ...releases }),
  z.strictObject({ action: z.literal("rollback"), ...releases }),
]);
export type Change = z.infer<typeof change>;
export const actionRoles: Record<Change["action"], Role[]> = {
  batch: ["writer"],
  submit: ["writer"],
  review: ["subject", "language", "rights"],
  "verify-rights": ["rights"],
  approve: ["publisher"],
  invalidate: ["publisher"],
  retire: ["operations"],
  withdraw: ["operations"],
  stage: ["publisher"],
  activate: ["publisher"],
  rollback: ["operations"],
};
export const reviewRoles: Partial<
  Record<Role, readonly (typeof reviewTypes)[number][]>
> = {
  subject: ["accuracy", "accessibility", "risk", "expert"],
  language: ["translation", "terminology"],
  rights: ["sources", "rights"],
};

export { z as editorialSchema };
