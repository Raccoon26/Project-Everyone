export const accountPath = "/api/account/";
export const transferLimit = 8 * 1024 * 1024;

export type Receipt = {
  id: string;
  sha256: string;
  records: number;
  bytes: number;
};

export type AccountStatus =
  | {
      account: string;
      csrf: string;
      fresh: boolean;
      transfers: Receipt[];
      sync?: true;
    }
  | { account: null };
