import assert from "node:assert/strict";
import test from "node:test";
import { createCommandSearch } from "../frontend/command-search.js";
import { selectJobPostingRole } from "../frontend/research.js";
import { addQuestion, applyRoleChange, createWorkspace, planRoleChange } from "../frontend/workspace.js";

function project(company, role, titles = []) {
  const workspace = createWorkspace({ company, role });
  for (const title of titles) addQuestion(workspace, { title, limit: 500 });
  return { workspace };
}

const target = (index, questionId) => [index, questionId];

test("an empty project can be opened by company or role, without a question", () => {
  const search = createCommandSearch([], [project("한빛", "서비스 기획")], target);
  assert.deepEqual(search("한빛")[0].execute(), [0, null]);
  assert.deepEqual(search("기획 한빛")[0].execute(), [0, null]);
  assert.deepEqual(search("한빛 개발"), []);
});

test("role and company distinguish identical questions, including reordered Korean and English keywords", () => {
  const projects = [
    project("가상보험", "영업지원", ["문제 해결 경험"]),
    project("가상보험", "AI/데이터", ["문제 해결 경험"]),
  ];
  const search = createCommandSearch([], projects, target);
  const results = search("  해결    ａｉ    가상보험  ".normalize("NFD"));
  assert.equal(results.length, 1);
  assert.deepEqual(results[0].execute(), [1, projects[1].workspace.questions[0].id]);
  assert.match(results[0].detail, /가상보험/u);
  assert.match(results[0].detail, /AI\/데이터/u);
  assert.deepEqual(search("가상보험").slice(0, 2).map(item => item.execute()), [[0, null], [1, null]]);
});

test("exact names and commands win over partial matches, and results beyond the first batch remain accessible", () => {
  const titles = Array.from({ length: 25 }, (_, index) => `성과 사례 ${index + 1}`);
  const commands = [{ title: "지원 현황", execute: () => "applications" }];
  const search = createCommandSearch(commands, [
    project("한빛전자", "지원 현황 분석", titles),
    project("한빛", "홍보", ["성과 사례"]),
  ], target);
  assert.equal(search("")[0].execute(), "applications");
  assert.equal(search("지원 현황")[0].execute(), "applications");
  assert.deepEqual(search("한빛")[0].execute(), [1, null]);
  const matches = search("성과 사례");
  assert.equal(matches.length, 26);
  assert.equal(matches[0].title, "성과 사례");
  assert.equal(matches.at(-1).title, "성과 사례 25");
});

test("an exact role comes before a longer role in both standalone and combined queries", () => {
  const search = createCommandSearch([], [
    project("다온전자", "회로 설계 검증"),
    project("다온전자", "회로 설계"),
  ], target);
  assert.deepEqual(search("회로 설계")[0].execute(), [1, null]);
  assert.deepEqual(search("회로 설계 다온전자")[0].execute(), [1, null]);
  assert.deepEqual(search("다온전자 회로 설계")[0].execute(), [1, null]);
});

test("only common and active role questions are searchable after switching tracks", () => {
  const item = project("가상보험", "공채", ["미분류 질문"]);
  const posting = {
    title: "공채", organization: "가상보험", source: "", deadline: "",
    text: [
      "공통 지원 문항", "- 지원 동기를 작성해 주세요. (600자 이내)",
      "모집분야: AI/데이터", "지원 문항", "- 분석 경험을 기술하세요. (500자 이내)",
      "모집분야: 영업지원", "지원 문항", "- 고객 응대 경험을 기술하세요. (500자 이내)",
    ].join("\n"),
  };
  for (const index of [0, 1]) {
    applyRoleChange(item.workspace, planRoleChange(item.workspace, selectJobPostingRole(posting, index)));
  }
  const search = createCommandSearch([], [item], target);
  assert.equal(search("분석 경험").length, 0);
  assert.equal(search("미분류").length, 0);
  assert.equal(search("영업지원 동기").length, 1);
  assert.equal(search("고객 응대").length, 1);
});
