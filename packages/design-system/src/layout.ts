export const layouts = {
  portal: "일반 교육 포털",
  subjects: "학문 탐색",
  lesson: "집중 학습",
  assessment: "문제 풀이",
  dashboard: "학습 대시보드",
  lab: "가상 실험실",
  institution: "교육기관",
  admin: "관리자",
  login: "로그인",
  recovery: "시스템 상태 및 오류",
  print: "인쇄",
} as const;

export type Layout = keyof typeof layouts;
export type AdContext = {
  layout: Layout;
  eligible: boolean;
  childMode?: boolean;
  examInProgress?: boolean;
  printing?: boolean;
};

const learningLayouts = new Set<Layout>([
  "portal",
  "subjects",
  "lesson",
  "assessment",
  "dashboard",
  "lab",
]);
export function canShowAd({
  layout,
  eligible,
  childMode,
  examInProgress,
  printing,
}: AdContext) {
  return (
    eligible &&
    learningLayouts.has(layout) &&
    !childMode &&
    !examInProgress &&
    !printing
  );
}

export type Discipline = { id: string; name: string };
export type DisciplineGroup = {
  name: string;
  ids: readonly string[];
};
export function groupDisciplines(
  disciplines: readonly Discipline[],
  groups: readonly DisciplineGroup[],
) {
  const remaining = new Map(
    disciplines.map((discipline) => [discipline.id, discipline]),
  );
  const result = groups
    .map(({ name, ids }) => ({
      name,
      items: ids.flatMap((id) => {
        const discipline = remaining.get(id);
        if (!discipline) return [];
        remaining.delete(id);
        return [discipline];
      }),
    }))
    .filter(({ items }) => items.length > 0);
  if (remaining.size)
    result.push({ name: "추가 학문 분야", items: [...remaining.values()] });
  return result;
}
