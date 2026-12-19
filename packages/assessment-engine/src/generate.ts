import type { ReplayKey, Rule } from "./contracts.ts";
import { keyText } from "./contracts.ts";
import { boundedParameters, type Module } from "./generator-contract.ts";
import { questionSignature } from "./signature.ts";
import { seeded, sha256Hex, utf8 } from "./random.ts";

const supported: Record<string, () => Promise<Module>> = {
  "fraction-sum@1": () =>
    import("./generators/mathematics.ts").then((m) => m.fractionSum),
  "linear-equation@1": () =>
    import("./generators/mathematics.ts").then((m) => m.linearEquation),
  "sample-median@1": () =>
    import("./generators/statistics.ts").then((m) => m.median),
  "constant-speed@1": () =>
    import("./generators/physics.ts").then((m) => m.constantSpeed),
  "molecular-ratio@1": () =>
    import("./generators/chemistry.ts").then((m) => m.molecularRatio),
  "sieve-opening@1": () =>
    import("./generators/chemistry.ts").then((m) => m.sieveOpening),
  "contextual-vocabulary@1": () =>
    import("./generators/language.ts").then((m) => m.contextualVocabulary),
  "filter-count@1": () =>
    import("./generators/computing.ts").then((m) => m.filterCount),
  "conditional-update@1": () =>
    import("./generators/computing.ts").then((m) => m.conditionalUpdate),
  "linear-equilibrium@1": () =>
    import("./generators/economics.ts").then((m) => m.linearEquilibrium),
  "gear-train-motion@1": () =>
    import("./generators/engineering.ts").then((m) => m.gearTrainMotion),
};

export async function prepareRule(rule: Rule) {
  const { module, version, parameters, type, level, difficulty } = rule.data;
  const name = module + "@" + version;
  if (
    !Object.hasOwn(supported, name) ||
    rule.facets.locale !== "en" ||
    rule.facets.scope.kind !== "international" ||
    rule.facets.curricula.length ||
    rule.facets.exams.length ||
    !["introductory", "standard"].includes(difficulty)
  )
    throw new Error(
      "Unsupported generator revision, scope, language, or difficulty",
    );
  const implementation = await supported[name]!();
  if (
    type !== implementation.type ||
    level < implementation.levels[0] ||
    level > implementation.levels[1]
  )
    throw new Error("Generator level or response type mismatch");
  const values = boundedParameters(implementation.parameters, parameters);
  const parameterFingerprint = await sha256Hex(utf8(JSON.stringify(values)));
  return { implementation, values, parameterFingerprint };
}

export async function generate(
  rule: Rule,
  seed: number,
  prepared?: Awaited<ReturnType<typeof prepareRule>>,
) {
  const config = prepared ?? (await prepareRule(rule));
  const result = config.implementation.create(seeded(seed), config.values);
  const choices = result.choices ?? [];
  if (
    !result.prompt ||
    result.prompt.length > 4000 ||
    !result.reasoning ||
    !result.answer ||
    (rule.data.type === "choice" &&
      (choices.length < 2 ||
        new Set(choices.map((choice) => choice.id)).size !== choices.length ||
        new Set(choices.map((choice) => choice.text)).size !== choices.length ||
        choices.filter((choice) => choice.id === result.answer).length !==
          1)) ||
    !config.implementation.check(result)
  )
    throw new Error("Generated question failed its independent checks");
  const { key, data } = rule;
  const { parameterFingerprint } = config;
  const instanceId = await sha256Hex(
    utf8(
      JSON.stringify([
        keyText(key),
        data.module,
        data.version,
        rule.facets.locale,
        seed,
        parameterFingerprint,
      ]),
    ),
  );
  const signature = await sha256Hex(
    utf8(
      questionSignature({
        type: rule.data.type,
        prompt: result.prompt,
        choices,
      }),
    ),
  );
  const replay: ReplayKey = {
    rule: key,
    module: data.module,
    moduleVersion: data.version,
    locale: rule.facets.locale,
    seed,
    parameterFingerprint,
    instanceId,
    questionSignature: signature,
  };
  return {
    prompt: {
      key,
      type: data.type,
      locale: rule.facets.locale,
      title: rule.title,
      prompt: result.prompt,
      choices: result.choices,
    },
    replay,
    signature,
    verification: { answer: result.answer, reasoning: result.reasoning },
  };
}
