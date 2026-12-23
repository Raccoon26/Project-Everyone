import {
  gradingExplanation,
  gradingPolicy,
} from "../../../content-schema/src/grading.ts";
import {
  identity,
  type ContentKey,
} from "../../../content-schema/src/model.ts";
import type { PublicRecord } from "../../../content-schema/src/publication.ts";
import { hasInvalidFormula } from "../../../learning-engine/src/blocks.ts";
import type { Fixed } from "../bank.ts";
import type { Feedback, GradingBundle, GradingContext } from "./evaluate.ts";
import { validateModel, type ModelAnswer } from "./evaluators.ts";
import {
  translationIndex,
  translationProblems,
} from "../../../content-schema/src/translation.ts";

const link = (item: PublicRecord, role: string) =>
  item.links.filter((entry) => entry.role === role).map(({ target }) => target);
const key = ({ id, revision }: ContentKey) => ({ id, revision });
const sameOptionalKey = (a?: ContentKey, b?: ContentKey) =>
  a && b ? identity(a) === identity(b) : !a && !b;

export type GradingViews = {
  bundle: GradingBundle;
  feedback: Feedback;
  feedbackVariants?: Feedback[];
  hints: {
    locale: string;
    clue: string;
    key: ContentKey;
    variants?: { locale: string; clue: string; translation: ContentKey }[];
  }[];
  media: PublicRecord[];
};

export function gradingProjection(
  records: PublicRecord[],
  fixed: Fixed[],
  asOf: string,
) {
  const exact = new Map(records.map((record) => [identity(record), record]));
  const translations = translationIndex(records);
  const usableVariants = (original: PublicRecord) =>
    translations
      .variants(original)
      .filter(
        (variant) =>
          !translationProblems(variant, original, (target) =>
            exact.get(identity(target)),
          ).length,
      );
  function get(target: ContentKey | undefined, kind: PublicRecord["kind"]) {
    const item = target && exact.get(identity(target));
    if (!item || item.kind !== kind)
      throw new Error("Missing approved grading " + kind);
    return item;
  }
  function feedbackMedia(record: PublicRecord) {
    return link(record, "media").flatMap((target) => {
      const item = exact.get(identity(target));
      if (!item) throw new Error("Missing approved feedback media");
      if (item.kind === "mediaReference") {
        if (!["solution", "general"].includes(String(item.data.placement)))
          throw new Error("Invalid feedback media placement");
        return link(item, "media").map((destination) => {
          const resource = exact.get(identity(destination));
          if (!resource) throw new Error("Missing approved feedback resource");
          return resource;
        });
      }
      return item;
    });
  }
  return fixed.map((fixedItem): GradingViews | undefined => {
    const question = get(fixedItem.row.key, "question");
    const linked = [
      ...link(question, "grading"),
      ...link(question, "gradingAlternative"),
    ];
    if (!linked.length) return;
    const answerLinks = link(question, "answer");
    if (answerLinks.length !== 1)
      throw new Error("Grading requires one model answer revision");
    const answer = get(answerLinks[0], "answer");
    const explanation = get(
      // Earlier authored records link their exact solution from the question.
      // Both paths resolve only to members of the verified release.
      link(answer, "explanation")[0] ?? link(question, "solution")[0],
      "answerExplanation",
    );
    if (
      answer.locale !== question.locale ||
      explanation.locale !== answer.locale ||
      !sameOptionalKey(key(question), fixedItem.prompts[0]?.key)
    )
      throw new Error("Incompatible grading content language or revision");
    const model = answer.data as ModelAnswer;
    const policies: GradingBundle["policies"] = [];
    let rubric: Feedback["rubric"];
    for (const [position, target] of linked.entries()) {
      const record = get(target, "gradingContract");
      const policy = gradingPolicy.parse(record.data.policy);
      if (policy.reveal === "protected")
        throw new Error(
          "Protected policy cannot enter a static grading release",
        );
      if (
        policy.effectiveOn > asOf ||
        (policy.endsBefore && policy.endsBefore <= asOf)
      )
        throw new Error("Inactive policy cannot enter a grading release");
      if (
        !sameOptionalKey(policy.curriculum, link(record, "curriculum")[0]) ||
        !sameOptionalKey(policy.exam, link(record, "exam")[0])
      )
        throw new Error("Policy must use exact approved linked revisions");
      if (policy.curriculum) {
        const curriculum = get(policy.curriculum, "curriculum");
        if (policy.year !== curriculum.data.year)
          throw new Error("Curriculum year mismatch");
      }
      if (policy.exam) {
        const exam = exact.get(identity(policy.exam));
        if (!exam || !["exam", "examFramework"].includes(exam.kind))
          throw new Error("Missing approved exam revision");
      }
      const context: Omit<GradingContext, "asOf"> = {
        scope: record.scope,
        curriculum: policy.curriculum,
        exam: policy.exam,
        year: policy.year,
      };
      if (
        position === 0 &&
        (JSON.stringify(record.scope) !== JSON.stringify(question.scope) ||
          !sameOptionalKey(
            policy.curriculum,
            link(question, "curriculum")[0],
          ) ||
          !sameOptionalKey(policy.exam, link(question, "exam")[0]))
      )
        throw new Error("Default policy scope mismatch");
      if (
        policies.some(
          (item) => JSON.stringify(item.context) === JSON.stringify(context),
        )
      )
        throw new Error("Ambiguous active grading policies");
      validateModel(fixedItem.prompts[0]!, model, policy.rule);
      const rubricLink = link(record, "rubric")[0];
      if (policy.rule.kind === "manual" && !rubricLink)
        throw new Error("Missing manual rubric");
      if (rubricLink) {
        const item = get(rubricLink, "rubric");
        if (
          item.locale !== answer.locale ||
          (rubric && identity(rubric.key) !== identity(item))
        )
          throw new Error(
            "Multiple rubric revisions require separate feedback assets",
          );
        rubric = {
          key: key(item),
          criteria: item.data.criteria as NonNullable<
            Feedback["rubric"]
          >["criteria"],
        };
      }
      policies.push({
        key: key(record),
        title: record.title,
        context,
        policy,
        rubric: rubricLink,
      });
    }
    const content = gradingExplanation.parse(explanation.data.feedback);
    for (const value of [
      content.answer,
      content.keyIdea,
      ...content.steps,
      ...(content.alternatives ?? []),
      ...(content.misconceptions ?? []).map(({ text }) => text),
    ])
      if (hasInvalidFormula(value))
        throw new Error("Invalid grading feedback formula");
    const hints = link(question, "hint")
      .map((target) => get(target, "hint"))
      .filter((record) => record.data.beforeSubmit === true)
      .sort((a, b) => Number(a.data.order) - Number(b.data.order));
    const base = fixedItem.prompts[0]!;
    const prompt = {
      key: base.key,
      locale: base.locale,
      type: base.type,
      title: base.title,
      choices: base.choices,
      fields: base.fields,
      categories: base.categories,
      unitLabel: base.unitLabel,
    };
    const feedback: Feedback = {
      question: key(question),
      answer: key(answer),
      explanation: key(explanation),
      locale: explanation.locale,
      content,
      rubric,
    };
    const feedbackVariants = usableVariants(explanation).flatMap(
      (variant): Feedback[] => {
        const translated = gradingExplanation.safeParse(variant.data.feedback);
        if (!translated.success) return [];
        const translatedRubric =
          rubric &&
          usableVariants(get(rubric.key, "rubric")).find(
            (item) => item.locale === variant.locale && item.data.rubricLabels,
          );
        if (rubric && !translatedRubric) return [];
        const labels = translatedRubric?.data.rubricLabels as
          { label: string; description?: string }[] | undefined;
        return [
          {
            ...feedback,
            locale: variant.locale,
            translation: key(variant),
            content: translated.data,
            rubricTranslation: translatedRubric && key(translatedRubric),
            rubric:
              rubric && labels
                ? {
                    ...rubric,
                    criteria: rubric.criteria.map((criterion, index) => ({
                      ...criterion,
                      ...labels[index],
                    })),
                  }
                : rubric,
          },
        ];
      },
    );
    return {
      bundle: {
        question: key(question),
        answer: key(answer),
        model,
        prompt,
        policies,
      },
      feedback,
      feedbackVariants,
      hints: hints.map((hint) => ({
        key: key(hint),
        locale: hint.locale,
        clue: String(hint.data.clue),
        variants: usableVariants(hint).map((variant) => ({
          locale: variant.locale,
          clue: String(variant.data.body),
          translation: key(variant),
        })),
      })),
      media: [
        ...new Map(
          [...feedbackMedia(answer), ...feedbackMedia(explanation)].map(
            (item) => [identity(item), item],
          ),
        ).values(),
      ],
    };
  });
}
