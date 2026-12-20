import {
  bankBytes,
  bankData,
  bankPage,
  locateReview,
  type BankTrace,
} from "../assessment/bank-client.ts";
import { setupAudio } from "../learning/audio-client.ts";
import {
  keyText,
  sameKey,
  type BankCatalog,
  type Entry,
  type Facets,
  type IndexPage,
  type Prompt,
  type QuestionRow,
  type Response,
  type Rule,
  type Session,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import { generate } from "../../../../packages/assessment-engine/src/generate.ts";
import { storeResponse } from "../../../../packages/assessment-engine/src/session.ts";
import {
  evaluate,
  evaluationEvent,
  type GradingBundle,
  type GradingResult,
} from "../../../../packages/assessment-engine/src/grading/evaluate.ts";
import { gradingEvaluator } from "../../../../packages/assessment-engine/src/contracts.ts";
import { sameData } from "../../../../packages/progress-engine/src/progress.ts";
import type {
  Exam,
  Draft,
} from "../../../../packages/progress-engine/src/planning.ts";
import type { Context } from "../../../../packages/progress-engine/src/model.ts";
import type { Blueprint } from "../../../../packages/planning-engine/src/assessment.ts";

type Material = {
  prompt: Prompt;
  facets: Facets;
  row?: QuestionRow;
  rule?: Rule;
  body?: HTMLElement;
};
export function examBank(trace?: BankTrace) {
  let catalogue: Promise<BankCatalog> | undefined;
  const open = async () => {
    const data = await (catalogue ??= bankData<BankCatalog>(
      undefined,
      trace,
    ).catch((error) => {
      catalogue = undefined;
      throw error;
    }));
    if (data.version !== 1 || !data.asOf || !data.release)
      throw new Error("The verified assessment index is unavailable");
    return data;
  };
  const indexed = new Map<
    string,
    Promise<Awaited<ReturnType<typeof locateReview>>>
  >();
  const model = new Map<string, Promise<GradingBundle>>();
  const shared = new Map<string, Promise<HTMLElement>>();
  function frame(bytes: string, key: string) {
    const html = new DOMParser().parseFromString(bytes, "text/html");
    const main = html.querySelector<HTMLElement>("main[data-bank-fragment]");
    if (!main || main.dataset.bankFragment !== key)
      throw new Error("Question fragment revision mismatch");
    main
      .querySelectorAll("script,iframe,object,embed")
      .forEach((node) => node.remove());
    return main;
  }
  async function candidates(blueprint: Blueprint) {
    const catalog = await open();
    const groups = new Set([
      blueprint.target.discipline ?? "all",
      ...blueprint.sections.map(
        ({ target }) =>
          target.discipline ?? blueprint.target.discipline ?? "all",
      ),
    ]);
    const pages: IndexPage[] = [];
    for (const group of groups) {
      const total = Math.min(16, catalog.indices[group]?.pages ?? 0);
      for (let page = 1; page <= total; page++) {
        const shard = await bankPage(catalog, page, group, trace);
        if (shard) pages.push(shard);
      }
    }
    const started = trace && performance.now();
    const result = {
      catalog,
      fixed: [
        ...new Map(
          pages.flatMap(({ fixed }) =>
            fixed.map((row) => [keyText(row.key), row] as const),
          ),
        ).values(),
      ],
      rules: [
        ...new Map(
          pages.flatMap(({ rules }) =>
            rules.map((row) => [keyText(row.key), row] as const),
          ),
        ).values(),
      ],
    };
    if (trace && started !== undefined)
      trace("index", performance.now() - started);
    return result;
  }
  async function material(
    exam: Exam,
    entry: Draft,
    body: boolean,
  ): Promise<Material> {
    const catalog = await open();
    if (catalog.release !== exam.release)
      throw new Error("This examination release changed");
    let resolution = indexed.get(entry.key.id);
    if (!resolution) {
      resolution = locateReview(catalog, entry.key.id).catch((error) => {
        indexed.delete(entry.key.id);
        throw error;
      });
      indexed.set(entry.key.id, resolution);
    }
    const { fixed, rule } = (await resolution) ?? {};
    if (entry.replay) {
      if (!rule || !sameKey(rule.key, entry.key))
        throw new Error("The generator revision is unavailable");
      const instance = await generate(rule, entry.replay.seed);
      if (
        !sameData(entry.replay, instance.replay) ||
        instance.signature !== entry.signature
      )
        throw new Error("The generated question changed");
      const rendered = document.createElement("p");
      rendered.textContent = instance.prompt.prompt;
      return {
        prompt: instance.prompt,
        facets: rule.facets,
        rule,
        body: body ? rendered : undefined,
      };
    }
    if (
      !fixed ||
      !sameKey(fixed.key, entry.key) ||
      fixed.signature !== entry.signature ||
      !sameData(fixed.stimulus, entry.stimulus)
    )
      throw new Error("The approved question revision is unavailable");
    const result = {
      row: fixed,
      facets: fixed.facets,
      prompt: {
        key: fixed.key,
        locale: fixed.facets.locale,
        type: fixed.facets.type,
        title: fixed.title,
        prompt: "",
      },
    };
    if (!body) return result;
    const locator = fixed.assessmentFragment ?? fixed.fragment;
    if (!locator)
      throw new Error("The approved question fragment is unavailable");
    const root = frame(await bankBytes(locator), keyText(fixed.key));
    const variants = [
      ...root.querySelectorAll<HTMLElement>("[data-bank-variant]"),
    ];
    const variant =
      variants.find((item) => item.lang === exam.context.explanation) ??
      variants[0];
    if (!variant?.dataset.bankVariant)
      throw new Error("Missing assessment prompt");
    const prompt = {
      ...(JSON.parse(variant.dataset.bankVariant) as Omit<Prompt, "prompt">),
      prompt: "",
    };
    if (
      !sameKey(prompt.key, entry.key) ||
      (entry.translation &&
        (!prompt.translation ||
          !sameKey(prompt.translation, entry.translation)))
    )
      throw new Error("Question prompt mismatch");
    const pane = document.createElement("div");
    if (entry.stimulus && fixed.stimulusFragment) {
      const id = keyText(entry.stimulus);
      let resource = shared.get(id);
      const fragment = fixed.stimulusFragment;
      if (!resource) {
        resource = bankBytes(fragment)
          .then((bytes) => frame(bytes, id))
          .catch((error) => {
            shared.delete(id);
            throw error;
          });
        shared.set(id, resource);
      }
      pane.append(
        ...Array.from((await resource).children).map((node) =>
          document.importNode(node, true),
        ),
      );
    }
    pane.append(
      ...Array.from(root.children)
        .filter(
          (node) => !node.hasAttribute("data-bank-variant") || node === variant,
        )
        .map((node) => document.importNode(node, true)),
    );
    return { ...result, prompt, body: pane };
  }
  async function grade(exam: Exam, entry: Draft, activeDiagnostic = false) {
    const unavailable: GradingResult = {
      question: entry.key,
      evaluator: gradingEvaluator,
      status: "UNAVAILABLE",
      reason: "asset-unavailable",
      replay: entry.replay,
      assisted: false,
    };
    if (
      exam.phase === "active" &&
      (!activeDiagnostic || exam.blueprint.purpose !== "diagnostic")
    )
      return { result: unavailable, context: exam.context };
    try {
      const viewed = await material(exam, entry, false);
      const context: Context = {
        ...exam.context,
        discipline: exam.context.discipline ?? viewed.facets.disciplines[0],
        topic: viewed.facets.topics[0],
        course:
          viewed.facets.courses.find(
            (key) => key.id === exam.blueprint.target.course,
          ) ?? viewed.facets.courses[0],
        unit:
          viewed.facets.units.find(
            (key) => key.id === exam.blueprint.target.unit,
          ) ?? viewed.facets.units[0],
        level: viewed.facets.level,
        difficulty: viewed.facets.difficulty,
        questionType: viewed.facets.type,
        translation: entry.translation,
        explanation: entry.translation
          ? exam.context.explanation
          : viewed.facets.locale,
      };
      let result: GradingResult;
      if (viewed.rule)
        result = await evaluate({
          kind: "generated",
          session: single(exam, entry),
          position: 0,
          mode: "submitted",
          rule: viewed.rule,
        });
      else {
        const path = viewed.row?.gradingAssets?.bundle;
        if (!path) return { result: unavailable, context };
        const key = keyText(entry.key);
        let file = model.get(key);
        if (!file) {
          file = bankData<GradingBundle>(path).catch((error) => {
            model.delete(key);
            throw error;
          });
          model.set(key, file);
        }
        const bundle = await file;
        const target = {
          ...exam.blueprint.target,
          ...exam.blueprint.sections.find(({ id }) => id === entry.section)
            ?.target,
        };
        const approved = bundle.policies.find(
          ({ key: policyKey, context: policy }) =>
            (!entry.policy || sameKey(entry.policy, policyKey)) &&
            (policy.scope.kind === "international"
              ? undefined
              : policy.scope.country) === target.country &&
            (policy.scope.kind === "subdivision"
              ? policy.scope.subdivision
              : undefined) === target.subdivision &&
            policy.curriculum?.id === target.curriculum &&
            policy.exam?.id === target.exam &&
            (!exam.context.curriculum ||
              (policy.curriculum &&
                sameKey(exam.context.curriculum, policy.curriculum))) &&
            (!exam.context.exam ||
              (policy.exam && sameKey(exam.context.exam, policy.exam))),
        );
        if (!approved) return { result: unavailable, context };
        const exact = {
          ...entry,
          choiceOrder: entry.choiceOrder.length
            ? entry.choiceOrder
            : (bundle.prompt.choices ?? []).map(({ id }) => id),
        };
        result = await evaluate({
          kind: "fixed",
          session: single(exam, exact),
          position: 0,
          mode: "submitted",
          prompt: { ...bundle.prompt, prompt: "" },
          bundle,
          context: { ...approved.context, asOf: (await open()).asOf! },
        });
        context.curriculum = approved.context.curriculum;
        context.exam = approved.context.exam;
        context.year = approved.context.year;
        context.country =
          approved.context.scope.kind === "international"
            ? undefined
            : approved.context.scope.country;
        context.subdivision =
          approved.context.scope.kind === "subdivision"
            ? approved.context.scope.subdivision
            : undefined;
      }
      return {
        result: { ...result, replay: entry.replay },
        context,
        concepts: viewed.facets.concepts,
        misconceptions: viewed.row?.misconceptions,
      };
    } catch {
      return { result: unavailable, context: exam.context };
    }
  }
  async function explanation(
    exam: Exam,
    entry: Draft,
    result: Pick<GradingResult, "status" | "reason" | "answer" | "rubric">,
  ) {
    if (exam.phase !== "finished")
      throw new Error("Submit and score the assessment first");
    const viewed = await material(exam, entry, false);
    if (viewed.rule) {
      const { result: current } = await grade(exam, entry);
      if (!current.generatedFeedback) return;
      const text = document.createElement("p");
      text.lang = "en";
      text.textContent =
        current.generatedFeedback.answer +
        ". " +
        current.generatedFeedback.reasoning;
      return text;
    }
    const assets = viewed.row?.gradingAssets;
    const translation =
      exam.context.explanation &&
      assets?.feedbackVariants?.[exam.context.explanation];
    const path = translation ? translation.file : assets?.feedback;
    if (!path || !result.answer) return;
    const parsed = new DOMParser().parseFromString(
      await bankBytes(path),
      "text/html",
    );
    const frame = parsed.querySelector<HTMLElement>("[data-gr-feedback]");
    if (
      frame?.dataset.grFeedback !== keyText(entry.key) ||
      frame.dataset.grAnswer !== keyText(result.answer) ||
      (translation &&
        (frame.lang !== exam.context.explanation ||
          frame.dataset.grTranslation !== keyText(translation.translation))) ||
      (result.rubric && frame.dataset.grRubric !== keyText(result.rubric))
    )
      throw new Error("Feedback revision mismatch");
    frame
      .querySelectorAll("script,iframe,object,embed")
      .forEach((node) => node.remove());
    for (const note of frame.querySelectorAll<HTMLElement>(
      "[data-gr-misconception]",
    ))
      if (
        !["INCORRECT", "PARTIALLY_CORRECT"].includes(result.status) ||
        note.dataset.grMisconception !== result.reason
      )
        note.remove();
    const imported = document.importNode(frame, true);
    setupAudio(imported);
    return imported;
  }
  return { open, candidates, material, grade, explanation };
}

function single(exam: Exam, draft: Draft): Session {
  const entry: Entry = {
    key: draft.key,
    translation: draft.translation,
    replay: draft.replay,
    choiceOrder: draft.choiceOrder,
    response: draft.response,
    responseState: draft.response ? "answered" : "unanswered",
  };
  return {
    id: exam.sessionId,
    version: 1,
    selection: {
      mode: exam.blueprint.mode,
      count: 1,
      seed: exam.blueprint.seed,
      shuffle: exam.blueprint.choices,
    },
    entries: [entry],
    state: exam.phase === "active" ? "active" : "submitted",
  };
}
export function makeEvent(exam: Exam, draft: Draft, result: GradingResult) {
  return evaluationEvent(single(exam, draft), 0, result);
}

export function answerFields(
  container: HTMLElement,
  exam: Exam,
  draft: Draft,
  prompt: Prompt,
  caption: string,
  onInput: (response?: Response) => void,
) {
  const group = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = caption;
  group.append(legend);
  type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const controls: Control[] = [];
  function add(label: string, control: Control) {
    const field = document.createElement("label");
    const choice =
      control instanceof HTMLInputElement &&
      ["checkbox", "radio"].includes(control.type);
    if (choice) field.append(control, document.createTextNode(" " + label));
    else {
      field.append(document.createTextNode(label + " "), control);
      control.classList.add("ds-control");
    }
    group.append(field);
    controls.push(control);
  }
  const options = prompt.choices ?? [];
  const map = new Map(options.map((item) => [item.id, item.text]));
  if (["choice", "multiple", "boolean"].includes(prompt.type)) {
    for (const id of draft.choiceOrder) {
      const input = document.createElement("input");
      input.type = prompt.type === "multiple" ? "checkbox" : "radio";
      input.name = "response";
      input.value = id;
      input.checked =
        draft.response?.kind === "choice" && draft.response.ids.includes(id);
      add(map.get(id) ?? id, input);
    }
  } else if (prompt.fields?.length || prompt.type === "order") {
    const fields =
      prompt.type === "order"
        ? draft.choiceOrder.map((id, i) => ({ id, text: String(i + 1) }))
        : prompt.fields!;
    for (const field of fields) {
      const old =
        draft.response?.kind === "cells"
          ? (draft.response.values[field.id] ?? "")
          : "";
      if (prompt.categories?.length || prompt.type === "order") {
        const select = document.createElement("select");
        select.name = field.id;
        select.append(
          new Option("—", ""),
          ...(prompt.type === "order" ? options : prompt.categories!).map(
            ({ text, id }) => new Option(text, id),
          ),
        );
        select.value = old;
        add(field.text, select);
      } else {
        const input = document.createElement("input");
        input.name = field.id;
        input.value = old;
        input.maxLength = 4000;
        add(field.text, input);
      }
    }
  } else {
    const input = document.createElement("textarea");
    input.maxLength = 4000;
    input.value = draft.response?.kind === "text" ? draft.response.value : "";
    add(prompt.unitLabel ?? caption, input);
  }
  function capture() {
    let value: Response;
    if (["choice", "multiple", "boolean"].includes(prompt.type))
      value = {
        kind: "choice",
        ids: controls
          .filter((item) => item instanceof HTMLInputElement && item.checked)
          .map((item) => item.value),
      };
    else if (prompt.fields?.length || prompt.type === "order")
      value = {
        kind: "cells",
        values: Object.fromEntries(
          controls.map((item) => [item.name, item.value]),
        ),
      };
    else value = { kind: "text", value: controls[0]?.value ?? "" };
    const session = single(exam, draft);
    storeResponse(session, 0, prompt, value);
    onInput(session.entries[0]?.response);
  }
  group.addEventListener("input", capture);
  group.addEventListener("change", capture);
  container.append(group);
  setupAudio(container);
  return group;
}
