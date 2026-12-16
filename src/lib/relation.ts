// The relation badge on a project page ("React · built with").

/**
 * How the project relates to the gallery's technology, for the badge on its page. Wording follows
 * the classifier's evidence (`relation`), so a project tagged "react" on GitHub is never called
 * "built with React": built = the tech is in its own dependencies or files; works = built with
 * another technology and connects to this one; listed = only its topics or language say so.
 * The category is not used: a Docs repository can be a docs tool built with the tech (Docusaurus)
 * or a course merely tagged with it (30-Days-Of-JavaScript in React).
 */
export function relationBadge(project: { category?: string; relation?: string | null }, techName: string): { value: string; title: string } {
  if (project.relation === "built") return { value: "built with", title: `${techName} is in this repository's own dependencies or configuration files.` };
  if (project.relation === "works") return { value: "works with", title: `Built with another technology; it connects to or extends ${techName}.` };
  return { value: "tagged", title: `Listed because its GitHub topics or language point to ${techName}; ${techName} was not found in its dependencies.` };
}
