// Independent axes for the DEV-04 preference store. DEV-02 only describes availability.
export interface NavigationPreferences {
  displayLocale?: string;
  explanationLocale?: string;
  targetLocale?: string;
  supportLocale?: string;
  country?: string;
  subdivision?: string;
  curriculumId?: string;
  curriculumYear?: number;
}

export const preferences = {
  displayLocale: "사이트 표시 언어",
  explanationLocale: "학습 설명 언어",
  targetLocale: "학습 대상 언어",
  supportLocale: "보조 언어",
  country: "관심 국가",
  subdivision: "하위 행정구역",
  curriculumId: "교육과정",
  curriculumYear: "적용 연도",
} satisfies Record<keyof NavigationPreferences, string>;
