import {
  stamp,
  type Context,
} from "../../../../packages/progress-engine/src/model.ts";
import { changed, currentContext, localProgress } from "../progress/local.ts";

export { changed };
export const localDay = () => stamp().day;
export const recordStamp = (context: Context) => stamp(currentContext(context));

export async function openRecords() {
  const progress = await localProgress();
  if (!progress.store.persistent)
    throw new Error("Persistent storage required");
  return progress;
}

export async function writableKey(
  progress: Awaited<ReturnType<typeof openRecords>>,
  base: string,
) {
  let key = base;
  let revision = 0;
  while (await progress.get("t:" + key)) key = `${base}:${++revision}`;
  return key;
}
