import { recentProjects } from "./onboarding.js";
import { projectProgress } from "./welcome-recent.js";

function icon(path) {
  return `<svg class="study-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}

const arrow = icon("m9 6 6 6-6 6");
const sample = `<button type="button" class="study-sample" data-action="demo">
  ${icon("M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M10 8l6 4-6 4z")}샘플 데이터로 바로 보기</button>`;
const actions = [
  [
    "restore",
    "작업 JSON 열기",
    "저장한 지원서 한 개 열기",
    "M3 18V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v1M3 19l3-8h16l-3 8z",
  ],
  ["workspace-backup", "백업·복원", "작업 공간 전체를 저장하거나 복원하기", "M3 4h18v5H3zM5 9v11h14V9m-10 4h6"],
  ["import-tracker", "Career-Ops 가져오기", "지원 현황을 프로젝트로 가져오기", "M4 14v5h16v-5M12 3v12m-5-5 5 5 5-5"],
];

function projectCards(projects, recent, esc) {
  if (!recent.length)
    return `<div class="study-empty">
    <div><strong>아직 작업이 없습니다</strong>
      <p>샘플 지원서로 작성 과정을 살펴보세요.</p>${sample}</div>
    <img src="/study.webp" alt="" width="1536" height="1024">
  </div>`;

  return `<div class="study-recent">${recent
    .map((row) => {
      const { label, time, dateTime } = projectProgress(projects[row.index]);
      return `<button type="button" data-recent-project="${row.index}">
      <span class="study-company"><strong>${esc(row.company)}</strong><span>${esc(row.role)}</span></span>
      <span class="study-updated"><span class="study-stage">${label}</span>
        ${dateTime ? `<time datetime="${dateTime}">${time}</time>` : time}</span>${arrow}
    </button>`;
    })
    .join("")}</div>`;
}

export function welcomeView({ projects, workspace, desktopMode, desktopError, manualForm, escape: esc }) {
  const recent = recentProjects(projects, workspace);
  const storage = desktopError ? "자동 저장 중지" : desktopMode ? "이 기기에만 저장" : "이 탭에만 보관";
  return `<div class="study-entry">
    <section class="study-start" aria-labelledby="start-title">
      <h2 id="start-title">공고 링크 하나로, <span>근거 있는 자소서를</span></h2>
      <p class="study-subtitle">공고를 분석하고, 확인된 경험만으로 초안을 만들고, 과장을 걸러냅니다.</p>
      <div class="study-compose">
        <div class="start-method" role="radiogroup" aria-label="새 지원서 시작 방법">
          <input type="radio" class="visually-hidden" id="start-pdf" name="start-method" checked>
          <label for="start-pdf">공고로 시작</label>
          <input type="radio" class="visually-hidden" id="start-manual" name="start-method">
          <label for="start-manual">직접 입력</label>
        </div>
        <div id="one-click-onboarding"></div>
        <div id="manual-project">${manualForm}</div>
        <ul class="study-privacy">
          <li>${icon("M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2")}${storage}</li>
          <li>${icon("M12 3 4 6v6q0 6 8 10 8-4 8-10V6zM9 12l2 2 4-5")}근거 없는 문장 경고</li>
          <li>${icon("M3 3l18 18M10 6q7-2 12 6l-3 4M6 6l-4 6q6 9 15 6M10 10a3 3 0 0 0 4 4")}개인정보 자동 마스킹</li>
        </ul>
        ${desktopError || !desktopMode ? `<p class="study-storage">${esc(desktopError || "탭을 닫기 전에 작업 JSON을 내보내세요.")}</p>` : ""}
      </div>
    </section>
    <aside class="study-library" aria-label="최근 프로젝트와 파일">
      <h2>${icon("M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l3 2")}이어서 작성</h2>
      ${projectCards(projects, recent, esc)}
      <h3>파일 및 데이터</h3>
      <div class="study-restore">${actions
        .map(
          ([action, title, hint, path]) =>
            `<button type="button" data-action="${action}">${icon(path)}
          <span><strong>${title}</strong><small>${hint}</small></span>${arrow}</button>`,
        )
        .join("")}
      </div>
      ${recent.length ? sample : ""}
    </aside>
  </div>`;
}
