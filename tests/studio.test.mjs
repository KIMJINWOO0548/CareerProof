import assert from "node:assert/strict";
import test from "node:test";
import { restoreSessionProject } from "../frontend/workspace-archive.js";
import { addFact, addQuestion, confirmFact, createWorkspace } from "../frontend/workspace.js";
import { studioSession } from "../frontend/studio.js";

test("지원서 화면에서 명시적으로 고른 근거는 프로젝트와 직무 범위를 벗어나지 않는다", () => {
  const workspace = createWorkspace({ company: "가상", role: "개발" });
  const q = addQuestion(workspace, { title: "경험", limit: 500 });
  const fact = addFact(workspace, { text: "장비 설계", source: "설계서" });
  confirmFact(workspace, fact.id);
  const session = studioSession(workspace, [q]);
  assert.equal(session.selected.size, 0);
  session.selected.add(fact.id);
  assert.equal(studioSession(workspace, [q]).selected.size, 1);
  workspace.role = "기획";
  assert.equal(studioSession(workspace, [q]).selected.size, 0);
  const saved = restoreSessionProject({ workspace, page: "studio", activeId: q.id, drafts: [] });
  assert.equal(saved.page, "studio");
});
