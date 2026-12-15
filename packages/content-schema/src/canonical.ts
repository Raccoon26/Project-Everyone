import { createHash } from "node:crypto";
import type { ContentRecord } from "./model.ts";
import { canonical } from "./serialization.ts";
export { canonical, order } from "./serialization.ts";

export const sha256 = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

export function fingerprint(record: ContentRecord) {
  // Lifecycle transitions are checked separately. Content and provenance changes invalidate the approval.
  return sha256(canonical({ ...record, state: undefined }));
}
