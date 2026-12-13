import registry from "../../../../content/foundation/registry.json";
import type { Layout } from "@project-everyone/design-system/layout";

export const reviewHome = "/design-system/";
export const layoutUrl = (layout: Layout) =>
  reviewHome + "layouts/" + layout + "/";

export const publicNavigation = [
  { label: "학습 과정", href: layoutUrl("portal") },
  { label: "문제 풀이", href: layoutUrl("assessment") },
  { label: "가상 실험실", href: layoutUrl("lab") },
  { label: "시험 대비", href: layoutUrl("assessment") + "#assessment-details" },
  { label: "나의 학습방", href: layoutUrl("dashboard") },
  { label: "교사·교육기관", href: layoutUrl("institution") },
];

export const disciplines = registry.disciplines;
export { default as groups } from "../../../../content/navigation/groups.json";

export const children = {
  "discipline:01": [{ id: "example:algebra", name: "대수학" }],
};
