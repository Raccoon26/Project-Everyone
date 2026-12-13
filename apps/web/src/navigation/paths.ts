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

export function subjectPath(subject: string, topic?: string) {
  return (
    paths.subjects +
    encodeURIComponent(subject) +
    "/" +
    (topic ? encodeURIComponent(topic) + "/" : "")
  );
}

export function coursePath(slug: string) {
  return paths.courses + encodeURIComponent(slug) + "/";
}

export function coursePagePath(page: number) {
  return page === 1 ? paths.courses : paths.courses + "page/" + page + "/";
}
