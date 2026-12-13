export const paths = {
  home: "/",
  subjects: "/subjects/",
  courses: "/courses/",
  search: "/search/",
  practice: "/practice/",
  laboratory: "/laboratory/",
  exams: "/exams/",
  dashboard: "/my-learning/",
  teachers: "/teachers/",
  settings: "/settings/",
  login: "/login/",
} as const;

export {
  subjectPath,
  coursePath,
} from "@project-everyone/content-schema/routes";

export function coursePagePath(page: number) {
  return page === 1 ? paths.courses : paths.courses + "page/" + page + "/";
}
