export function buildOffline(
  root: string,
  options?: {
    review?: boolean;
    release?: string | null;
    question?: boolean;
    grading?: boolean;
  },
): Promise<{ version: string; shell: number; packs: number; bytes: number }>;
