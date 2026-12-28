import assert from "node:assert/strict";
import test from "node:test";
import { welcomeView } from "../frontend/welcome.js";

function render(projects, desktopMode = true) {
  return welcomeView({
    projects,
    workspace: projects[0]?.workspace,
    desktopMode,
    manualForm: '<form id="create-form"></form>',
    escape: (value) => value.replaceAll("<", "&lt;"),
  });
}

function project(company, hoursAgo) {
  return {
    workspace: { company, role: "장비 제어", questions: [] },
    lastEditedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  };
}

test("작업이 없으면 샘플을 빈 상태에 두고 수동 입력과 파일 도구를 제공한다", () => {
  const html = render([]);
  assert.match(html, /공고 링크 하나로/u);
  assert.match(html, /아직 작업이 없습니다[\s\S]+data-action="demo"[\s\S]+파일 및 데이터/u);
  assert.doesNotMatch(html, /data-recent-project/u);
  assert.match(html, /id="one-click-onboarding"[\s\S]+id="create-form"/u);
  for (const action of ["demo", "restore", "workspace-backup", "import-tracker"]) {
    assert.equal(html.split(`data-action="${action}"`).length, 2);
  }
  assert.match(html, /이 기기에만 저장/u);
  assert.doesNotMatch(render([], false), /이 기기에만 저장/u);
});

test("한 프로젝트의 회사, 직무, 수정 시각, 단계와 샘플을 표시한다", () => {
  const html = render([project("예시 <회사> test@example.org", 2)]);
  assert.equal(html.match(/data-recent-project=/gu).length, 1);
  assert.match(html, /예시 &lt;회사[\s\S]+장비 제어[\s\S]+초안 작성 중[\s\S]+2시간 전/u);
  assert.doesNotMatch(html, /example.org|아직 작업이 없습니다/u);
  assert.match(html, /import-tracker[\s\S]+data-action="demo"/u);
});

test("최근 세 건까지만 보여주며 수정 순서와 원래 프로젝트 인덱스를 보존한다", () => {
  const projects = [project("가", 8), project("나", 6), project("다", 1)];
  projects[2].studioReviewed = true;
  const indices = () => Array.from(render(projects).matchAll(/data-recent-project="(\d+)"/gu), (m) => m[1]);
  assert.deepEqual(indices(), ["0", "2", "1"]);
  assert.match(render(projects), /심사 완료/u);
  projects.push(project("라", 2));
  assert.deepEqual(indices(), ["0", "2", "3"]);
});
