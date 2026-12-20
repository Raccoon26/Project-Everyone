import type { Server } from "node:http";

export const gradingReviewRoot: string;
export const productRoot: string;
export function createReviewServer(root?: string, packedRoot?: string): Server;
