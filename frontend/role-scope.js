export function postingScope(research, role, tracked = false) {
  const posting = research?.jobPosting;
  const scope = posting?.roleScope;
  if (!scope && !tracked) return null;
  return {
    source: posting?.source ?? "",
    rawText: scope?.rawText ?? research?.jdText ?? "",
    titles: scope?.roles.map(item => item.title) ?? [role],
    roleIndex: scope?.selected ?? 0,
  };
}

export function samePosting(version, scope) {
  return version.source === scope.source && version.rawText === scope.rawText &&
    version.titles.length === scope.titles.length && version.titles.every((title, index) => title === scope.titles[index]);
}

export function currentRoleScope(workspace) {
  const scope = postingScope(workspace.research, workspace.role, Boolean(workspace.roleHistory));
  if (!scope) return null;
  const version = workspace.roleHistory?.find(item => samePosting(item, scope));
  return { postingId: version?.id, roleIndex: scope.roleIndex, title: scope.titles[scope.roleIndex] };
}

export function questionRoleIndex(question, version) {
  if (question.roleScope?.postingId === version.id) return question.roleScope.roleIndex;
  return version.questionLinks?.find(link => link.questionId === question.id)?.roleIndex;
}

export function questionsInScope(questions, version, roleIndex) {
  return questions.filter(question => {
    const index = questionRoleIndex(question, version);
    return index === null || index === roleIndex;
  });
}

export function activeQuestions(workspace) {
  const scope = currentRoleScope(workspace);
  if (!scope) return workspace.questions.filter(question => !question.roleScope);
  const version = workspace.roleHistory?.find(item => item.id === scope.postingId);
  return version ? questionsInScope(workspace.questions, version, scope.roleIndex) : [];
}

export function unclassifiedQuestions(workspace) {
  return currentRoleScope(workspace) ? workspace.questions.filter(question => !question.roleScope) : [];
}
