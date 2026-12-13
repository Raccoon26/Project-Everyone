export function subjectPath(subject: string, topic?: string) {
  return (
    "/subjects/" +
    encodeURIComponent(subject) +
    "/" +
    (topic ? encodeURIComponent(topic) + "/" : "")
  );
}
export function coursePath(slug: string) {
  return "/courses/" + encodeURIComponent(slug) + "/";
}
