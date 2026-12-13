import registry from "../../../../content/foundation/registry.json";
import listing from "../../../../content/navigation/catalog.json";
import groups from "../../../../content/navigation/groups.json";
import {
  upgradeNavigation,
  projectNavigation,
} from "@project-everyone/content-schema/navigation";
import native from "../../../../content/engine/registry.json";
import { paths } from "./paths.ts";
import type { Entry } from "./query.ts";

declare const __NAVIGATION_FIXTURE__: null | {
  disciplines: unknown[];
  subjects: unknown[];
  topics: unknown[];
  courses: unknown[];
  aliases?: unknown[];
};
const fixture = __NAVIGATION_FIXTURE__;
const upgraded = upgradeNavigation(registry, listing, groups, native, fixture);
export const { catalog, aliases: routeAliases } = projectNavigation(
  upgraded.registry,
  Boolean(fixture),
);
export const navigationGroups = upgraded.groups;
export const sidebarLinks = Object.fromEntries([
  ["all", paths.subjects],
  ...catalog.subjects.map((item) => [item.id, item.href]),
  ...catalog.topics.map((item) => [item.id, item.href]),
]);
export const sidebarChildren = Object.fromEntries(
  catalog.subjects.flatMap(({ id }) => {
    const children = catalog.topics.filter(({ subjectId }) => id === subjectId);
    return children.length ? [[id, children]] : [];
  }),
);

export const navigationLinks = [
  { href: paths.courses, label: "학습 과정" },
  { href: paths.practice, label: "문제 풀이" },
  { href: paths.laboratory, label: "가상 실험실" },
  { href: paths.exams, label: "시험 대비" },
  { href: paths.dashboard, label: "나의 학습방" },
  { href: paths.teachers, label: "교사·교육기관" },
];

export const courseEntries: Entry[] = catalog.courses.map((item) => ({
  title: item.name,
  intro: item.intro,
  href: item.href,
  kind: "course",
  subject: item.subjectSlug,
  subjectName: item.subjectName,
  topic: item.topicSlug ? item.subjectSlug + "/" + item.topicSlug : undefined,
  topicName: item.topicName,
  level: item.level,
  keywords: item.aliases,
}));
export const searchEntries: Entry[] = [
  ...catalog.subjects.map((item) => ({
    title: item.name,
    intro: item.intro,
    href: item.href,
    kind: "subject" as const,
    subject: item.slug,
    subjectName: item.name,
    keywords: [item.slug],
  })),
  ...catalog.topics.flatMap((item) => {
    const subject = catalog.subjectsById.get(item.subjectId);
    return subject
      ? [
          {
            title: item.name,
            intro: item.intro,
            href: item.href,
            kind: "topic" as const,
            subject: subject.slug,
            subjectName: subject.name,
            topic: subject.slug + "/" + item.slug,
            keywords: [item.slug],
          },
        ]
      : [];
  }),
  ...courseEntries,
];
