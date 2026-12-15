import type { Row } from "../../packages/progress-engine/src/model.ts";

export const syncPath = "/api/account/sync/";
export const syncVersion = 1;
export const batchSize = 12;
export const pageSize = 32;
export const recordLimit = 512 * 1024;
export const messageLimit = 768 * 1024;

export type Mutation = {
  event: string;
  id: string;
  base: number;
  record: Row | null;
};

export type RemoteRecord = {
  id: string;
  version: number;
  cursor: number;
  record: Row | null;
};

export type Receipt = {
  event: string;
  version: number;
  status: "applied" | "same" | "conflict" | "capacity" | "event-reused";
  duplicate: boolean;
};

export type ChangePage = {
  cursor: number;
  more: boolean;
  snapshot: number;
  records: RemoteRecord[];
};
