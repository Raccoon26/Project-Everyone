export const levels = [
  "유아",
  "초등 저학년",
  "초등 고학년",
  "중학교",
  "고등학교",
  "대학 입문",
  "대학 전공",
  "대학 심화",
  "대학원",
  "전문 연구 및 실무",
] as const;

export function levelLabel(level: number) {
  return "LEVEL " + level + " · " + levels[level];
}
