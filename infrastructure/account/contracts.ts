export const accountPath = "/api/account/";
export const transferLimit = 8 * 1024 * 1024;

export type Receipt = {
  id: string;
  sha256: string;
  records: number;
  bytes: number;
};

export type SecurityStatus = {
  credentials: { id: string; created: number; lastUsed: number | null }[];
  canSetup: boolean;
  hasRecovery: boolean;
  privacyRequest?: string;
};

export type AccountStatus =
  | {
      account: string;
      csrf: string;
      fresh: boolean;
      transfers: Receipt[];
      sync?: true;
      security?: SecurityStatus;
    }
  | { account: null; passkeySetup?: true };
