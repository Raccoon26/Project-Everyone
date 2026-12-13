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
export const groups = [
  { name: "수학·통계", ids: ["01", "02"] },
  { name: "자연과학", ids: ["03", "04", "05", "06", "07"] },
  { name: "공학·컴퓨터", ids: ["08", "09"] },
  { name: "언어", ids: ["10", "11"] },
  { name: "인문·사회", ids: ["12", "13", "14", "15", "16", "21"] },
  { name: "의학·보건", ids: ["17"] },
  { name: "예술", ids: ["18"] },
  { name: "생활·직업", ids: ["19", "20"] },
  { name: "시험·자격증", ids: ["22"] },
].map(({ name, ids }) => ({ name, ids: ids.map((id) => "discipline:" + id) }));

export const children = {
  "discipline:01": [{ id: "example:algebra", name: "대수학" }],
};
