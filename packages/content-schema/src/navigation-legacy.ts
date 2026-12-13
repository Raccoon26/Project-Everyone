import { z } from "zod";
import { coursePath, subjectPath } from "./routes.ts";

const name = z.string().trim().min(1).max(400);
const id = (type: string) =>
  z.string().regex(new RegExp("^" + type + ":[a-z0-9][a-z0-9-]{0,79}$"));
const slug = z
  .string()
  .max(80)
  .regex(
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:-[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*$/u,
  )
  .refine(
    (value) =>
      value === value.normalize("NFC") && value === value.toLowerCase(),
  );
const visibility = z.enum(["listed", "draft", "archived"]);
const discipline = z.strictObject({ id: id("discipline"), name });
const profile = z.strictObject({
  id: id("discipline"),
  slug,
  intro: name,
  related: z.array(id("discipline")),
  visibility: visibility.optional(),
});
const topic = z.strictObject({
  id: id("topic"),
  subjectId: id("discipline"),
  slug,
  name,
  intro: name,
  visibility,
});
const course = z.strictObject({
  id: id("course"),
  subjectId: id("discipline"),
  topicId: id("topic").optional(),
  slug,
  name,
  intro: name,
  level: z.number().int().min(0).max(9),
  visibility,
  objectives: z.array(name).min(1),
  prerequisites: z.array(name),
  outline: z.array(name),
  aliases: z.array(name).default([]),
});
const source = z.strictObject({
  subjects: z.array(profile),
  topics: z.array(topic),
  courses: z.array(course),
});

export type PublicTopic = z.infer<typeof topic> & {
  href: string;
  subjectSlug: string;
};
export type PublicCourse = z.infer<typeof course> & {
  href: string;
  subjectName: string;
  subjectSlug: string;
  topicSlug?: string;
  topicName?: string;
};

export function parseLegacyNavigation(
  rawDisciplines: unknown,
  rawCatalog: unknown,
) {
  const disciplines = z.array(discipline).parse(rawDisciplines);
  const { subjects, topics, courses } = source.parse(rawCatalog);
  const registered = unique(disciplines, ({ id }) => id);
  const profiles = unique(subjects, ({ id }) => id);
  const topicsById = unique(topics, ({ id }) => id);
  unique(courses, ({ id }) => id);
  unique(courses, ({ slug }) => slug);
  unique(topics, ({ subjectId, slug }) => subjectId + "/" + slug);
  for (const item of subjects) {
    if (
      !registered.has(item.id) ||
      item.related.some(
        (related) => !registered.has(related) || related === item.id,
      )
    ) {
      throw new Error("Invalid subject profile reference: " + item.id);
    }
  }
  for (const item of topics) {
    if (!registered.has(item.subjectId))
      throw new Error("Unknown topic subject: " + item.id);
  }
  for (const item of courses) {
    if (
      !registered.has(item.subjectId) ||
      (item.topicId &&
        topicsById.get(item.topicId)?.subjectId !== item.subjectId)
    ) {
      throw new Error("Invalid course subject or topic: " + item.id);
    }
  }

  return { disciplines, profiles, topics, courses };
}

export function buildCatalog(rawDisciplines: unknown, rawCatalog: unknown) {
  const { disciplines, profiles, topics, courses } = parseLegacyNavigation(
    rawDisciplines,
    rawCatalog,
  );
  const subjectsWithProfiles = disciplines.map(({ id, name }) => {
    const item = profiles.get(id);
    const slug = item?.slug ?? "field-" + id.slice("discipline:".length);
    return {
      id,
      name,
      slug,
      href: subjectPath(slug),
      intro: item?.intro ?? "학문 소개를 준비 중입니다.",
      related: item?.related ?? [],
      listed: (item?.visibility ?? "listed") === "listed",
    };
  });
  unique(subjectsWithProfiles, ({ slug }) => slug);
  const publicSubjects = subjectsWithProfiles.filter(({ listed }) => listed);
  const subjectsById = new Map(publicSubjects.map((item) => [item.id, item]));
  const publicTopics: PublicTopic[] = topics.flatMap((item) => {
    const subject = subjectsById.get(item.subjectId);
    return item.visibility === "listed" && subject
      ? [
          {
            ...item,
            subjectSlug: subject.slug,
            href: subjectPath(subject.slug, item.slug),
          },
        ]
      : [];
  });
  const publicTopicById = new Map(publicTopics.map((item) => [item.id, item]));
  const publicCourses: PublicCourse[] = courses.flatMap((item) => {
    const subject = subjectsById.get(item.subjectId);
    const topic = item.topicId ? publicTopicById.get(item.topicId) : undefined;
    if (item.visibility !== "listed" || !subject || (item.topicId && !topic))
      return [];
    return [
      {
        ...item,
        href: coursePath(item.slug),
        subjectName: subject.name,
        subjectSlug: subject.slug,
        topicSlug: topic?.slug,
        topicName: topic?.name,
      },
    ];
  });
  return {
    subjects: publicSubjects,
    topics: publicTopics,
    courses: publicCourses,
    subjectsById,
  };
}

function unique<T>(items: T[], key: (item: T) => string) {
  const result = new Map<string, T>();
  for (const item of items) {
    const value = key(item);
    if (result.has(value))
      throw new Error("Duplicate navigation ID or slug: " + value);
    result.set(value, item);
  }
  return result;
}
