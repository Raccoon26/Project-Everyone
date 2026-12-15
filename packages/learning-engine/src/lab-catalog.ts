import {
  labConfiguration,
  labLesson,
} from "../../content-schema/src/laboratory.ts";
import { identity } from "../../content-schema/src/model.ts";
import type { PublicRecord } from "../../content-schema/src/publication.ts";
import {
  inspectActiveSnapshot,
  type SnapshotManifest,
} from "../../content-schema/src/snapshot.ts";
import { linked } from "./catalog.ts";
import { labDefaults, verifyLab } from "./lab.ts";

type Admission =
  | { channel: "test" }
  | {
      channel: "public";
      authorize: (snapshot: SnapshotManifest) => boolean;
    };

export function projectLabs(records: readonly PublicRecord[]) {
  const exact = new Map(records.map((row) => [identity(row), row]));
  return records.flatMap((row) => {
    if (row.kind !== "experiment" || !row.data.laboratory) return [];
    const ref = (role: string) =>
      linked(row, role).map((key) => exact.get(identity(key)));
    const [module] = ref("module"),
      [configuration] = ref("configuration");
    if (
      !module ||
      !configuration ||
      module.data.contractVersion !== 1 ||
      !linked(configuration, "module").some(
        (key) => identity(key) === identity(module),
      )
    )
      throw new Error(
        "Missing exact laboratory module or configuration for " + identity(row),
      );
    const config = labConfiguration.parse(configuration.data.laboratory);
    if (module.data.moduleKey !== config.model)
      throw new Error("Unsupported laboratory module");
    const lesson = labLesson.parse(row.data.laboratory);
    if (
      config.variables.some(({ minLevel }) =>
        lesson.profiles.every((item) => item.level < minLevel),
      )
    )
      throw new Error("Laboratory variable exceeds supported levels");
    const defaults = labDefaults(
      config,
      configuration.data.parameters as Record<string, unknown>,
    );
    const baseline = verifyLab(config, defaults);
    const resources = [
      "course",
      "unit",
      "concept",
      "question",
      "example",
      "solution",
      "curriculum",
    ].flatMap((role) =>
      ref(role).map((found) => {
        if (!found)
          throw new Error(
            "Laboratory reference lacks approved exact revision: " + role,
          );
        return { role, record: found };
      }),
    );
    if (
      resources.some(
        ({ role, record }) =>
          role === "unit" &&
          !resources.some(
            (item) =>
              item.role === "course" &&
              linked(item.record, "units").some(
                (key) => identity(key) === identity(record),
              ),
          ),
      )
    )
      throw new Error("Laboratory unit has no exact parent course");
    if (config.model === "orbit" && config.samples < 4)
      throw new Error("Orbit requires four observations");
    return [
      {
        row,
        module,
        configuration,
        config,
        lesson,
        defaults,
        baseline,
        resources,
      },
    ];
  });
}

export type Lab = ReturnType<typeof projectLabs>[number];

export async function openLabs(root: string, policy: Admission) {
  const records: PublicRecord[] = [];
  const active = await inspectActiveSnapshot(
    root,
    policy.channel,
    (_file, rows) => {
      records.push(...rows);
    },
  );
  if (
    !active ||
    (policy.channel === "public" && !policy.authorize(active.manifest))
  )
    throw new Error("Laboratory requires an authorized snapshot");
  return projectLabs(records);
}
