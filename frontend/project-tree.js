import { activeQuestions } from "./role-scope.js";

const openFolders = new WeakMap();
const mountedTrees = new WeakMap();
const closedStatuses = new Set(["accepted", "rejected", "withdrawn"]);

// Original Lucide v0.468.0 paths. The license is included in index.html.
const paths = {
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  "folder-open": '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  document: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
};

function icon(name) {
  return `<svg class="project-tree-icon project-tree-icon-${name}" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true" focusable="false">${paths[name]}</svg>`;
}

export function mountProjectTree(container, options) {
  const { projects, workspace, activeId, page, onOpen, onCreate, onArchive } = options;
  if (!container) return;
  const previous = mountedTrees.get(container);
  for (const entry of previous?.folders ?? []) openFolders.set(entry.workspace, entry.folder.open);
  if (workspace && workspace !== previous?.workspace) openFolders.set(workspace, true);
  const folders = [];
  const filter = previous?.filter ?? "all";

  const header = document.createElement("div");
  header.className = "project-tree-header";
  header.innerHTML = `<span>${icon("folder")} 지원서 폴더</span>
    <button class="project-tree-new" type="button" aria-label="새 지원 프로젝트" title="새 지원 프로젝트">${icon("plus")}</button>`;
  header.querySelector("button").addEventListener("click", onCreate);
  const projectFilter = document.createElement("select");
  projectFilter.className = "project-tree-filter";
  projectFilter.setAttribute("aria-label", "프로젝트 상태 필터");
  projectFilter.innerHTML = '<option value="all">전체 프로젝트</option><option value="active">진행 중</option><option value="closed">완료</option>';
  projectFilter.value = filter;
  projectFilter.hidden = !projects.length;
  projectFilter.onchange = () => {
    mountedTrees.get(container).filter = projectFilter.value;
    mountProjectTree(container, options);
    container.querySelector(".project-tree-filter").focus();
  };

  const list = document.createElement("ul");
  list.className = "project-tree-list";
  list.setAttribute("aria-label", "지원 프로젝트와 문항");
  for (const [projectIndex, project] of projects.entries()) {
    const closed = closedStatuses.has(project.workspace.application?.status);
    if ((filter === "active" && closed) || (filter === "closed" && !closed)) continue;
    const { company, role } = project.workspace;
    const questions = activeQuestions(project.workspace);
    const current = project.workspace === workspace;
    const projectItem = document.createElement("li");
    const folder = document.createElement("details");
    folder.open = openFolders.get(project.workspace) ?? current;
    folders.push({ workspace: project.workspace, folder });

    const label = document.createElement("summary");
    label.className = "project-tree-folder";
    label.innerHTML = `${icon("chevron")}${icon("folder")}${icon("folder-open")}<span class="project-tree-folder-label"><span></span><small></small></span>`;
    label.title = [company, role].filter(Boolean).join(" · ");
    label.querySelector(".project-tree-folder-label span").textContent = company;
    const roleLabel = label.querySelector("small");
    roleLabel.textContent = role;
    roleLabel.hidden = !projects.some(other => other !== project && other.workspace.company === company);

    const children = document.createElement("ul");
    children.className = "project-tree-questions";
    for (const [questionIndex, question] of questions.entries()) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.className = "project-tree-question";
      button.type = "button";
      button.dataset.treeQuestion = question.id;
      button.innerHTML = `${icon("document")}<span></span>`;
      button.title = question.title;
      button.querySelector("span").textContent = `${questionIndex + 1}. ${question.title}`;
      if (current && page === "writer" && activeId === question.id) button.setAttribute("aria-current", "page");
      button.addEventListener("click", () => onOpen(projectIndex, question.id));
      item.append(button);
      children.append(item);
    }
    if (!questions.length) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.className = "project-tree-question";
      button.type = "button";
      button.textContent = "프로젝트 열기";
      button.addEventListener("click", () => onOpen(projectIndex, null));
      item.append(button);
      children.append(item);
    }
    if (onArchive) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.className = "project-tree-archive";
      button.type = "button";
      button.textContent = "보관하고 닫기";
      button.setAttribute("aria-label", `${company} 보관하고 닫기`);
      button.addEventListener("click", () => onArchive(project));
      item.append(button);
      children.append(item);
    }
    folder.append(label, children);
    projectItem.append(folder);
    list.append(projectItem);
  }
  if (projects.length && !list.children.length) {
    const empty = document.createElement("li");
    empty.className = "project-tree-empty";
    empty.textContent = "해당하는 프로젝트가 없습니다.";
    list.append(empty);
  }
  mountedTrees.set(container, { workspace, folders, filter });
  container.replaceChildren(header, projectFilter, list);
}
