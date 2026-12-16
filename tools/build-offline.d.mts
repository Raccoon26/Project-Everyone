export function buildOffline(
  root: string,
  options?: {
    review?: boolean;
    release?: string | null;
    question?: boolean;
    grading?: boolean;
    search?: import("./build-search.ts").PackSearch;
    education?: {
      title: string;
      path: string;
      tags: string[];
      revisions: string[];
    }[];
  },
): Promise<{ version: string; shell: number; packs: number; bytes: number }>;
