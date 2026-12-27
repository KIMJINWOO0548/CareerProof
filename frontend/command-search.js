import { activeQuestions } from "./role-scope.js";

function normalize(text) {
  return text.normalize("NFKC").toLocaleLowerCase("ko-KR").trim().replace(/\s+/gu, " ");
}

function entry(command, context = "", aliases = []) {
  const title = normalize(command.title);
  return { command, names: [title, ...aliases.map(normalize)], text: `${title} ${normalize(context)}` };
}

// Build once per opening so each keystroke can search the current roles without
// walking saved revisions or re-normalizing every question.
export function createCommandSearch(actions, projects, openDocument) {
  const commands = actions.map(action => entry(action));
  const questions = [];
  projects.forEach(({ workspace }, index) => {
    const { company, role } = workspace;
    const projectName = `${company} ${role}`;
    const active = activeQuestions(workspace);
    commands.push(entry({
      title: company,
      detail: [role, `문항 ${active.length}개`].filter(Boolean).join(" · "),
      execute: () => openDocument(index, null),
    }, role, [role, projectName, `${role} ${company}`]));
    active.forEach((question, number) => {
      questions.push(entry({
        title: question.title,
        detail: [company, role, `${number + 1}번 문항`].filter(Boolean).join(" · "),
        execute: () => openDocument(index, question.id),
      }, projectName));
    });
  });
  const entries = commands.concat(questions);
  return input => {
    const query = normalize(input);
    if (!query) return entries.map(item => item.command);
    const terms = query.split(" ");
    const exact = [];
    const partial = [];
    for (const { command, names, text } of entries) {
      if (names.includes(query)) exact.push(command);
      else if (terms.every(term => text.includes(term))) partial.push(command);
    }
    return exact.concat(partial);
  };
}
