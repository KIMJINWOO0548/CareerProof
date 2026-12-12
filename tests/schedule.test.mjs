import assert from "node:assert/strict";
import test from "node:test";
import { completeNextAction, deadlineInfo, normalizeApplicationState, saveNextAction } from "../frontend/application.js";
import { applicationEvents, applicationPriority, compareApplicationPriority, nextActionCalendar } from "../frontend/schedule.js";
import { selectJobPostingRole, validateResearch, emptyResearch } from "../frontend/research.js";

test("normalization keeps optional deadline time and the next action with no fields added to legacy records", () => {
  const legacy = { status: "draft", deadline: "2026-08-04", submittedOn: "", snapshots: [] };
  assert.deepEqual(normalizeApplicationState(legacy), legacy);
  const schedule = {
    deadlineTime: { time: "18:00", offset: "" },
    nextAction: { id: "test-action", type: "interview", title: "기술 면접", date: "2026-08-06", time: "10:30", offset: "+09:00" },
  };
  assert.deepEqual(normalizeApplicationState({ ...legacy, ...schedule }), { ...legacy, ...schedule });
  assert.throws(() => normalizeApplicationState({ ...legacy, deadlineTime: { time: "25:00", offset: "+09:00" } }));
  assert.throws(() => normalizeApplicationState({ ...legacy, nextAction: { ...schedule.nextAction, offset: "" } }));
});

test("KST deadline changes from D-Day to closed at 18:00, while date and unresolved time retain civil-day status", () => {
  const day = "2026-08-04";
  const at = new Date("2026-08-04T09:00:00Z");
  assert.deepEqual(deadlineInfo(day, at), { days: 0, label: "D-Day" });
  assert.equal(deadlineInfo(day, at, { time: "18:00", offset: "" }).label, "D-Day");
  assert.equal(deadlineInfo(day, new Date(at.getTime() - 1), { time: "18:00", offset: "+09:00" }).label, "D-Day");
  assert.equal(deadlineInfo(day, at, { time: "18:00", offset: "+09:00" }).label, "마감");
  assert.equal(deadlineInfo(day, at, { time: "23:45", offset: "-04:00" }).label, "D-1");
});

test("today and overdue next actions precede later deadlines and closed applications", () => {
  const now = new Date("2026-08-04T09:00:00Z");
  const action = { id: "meeting", type: "interview", title: "면접", time: "", offset: "" };
  const applications = [
    { id: "closed", status: "accepted", nextAction: { ...action, date: "2026-08-02" } },
    { id: "this-week", status: "draft", deadline: "2026-08-06" },
    { id: "today", status: "interview", nextAction: { ...action, date: "2026-08-04" } },
    { id: "overdue", status: "screening", nextAction: { ...action, date: "2026-08-03" } },
    { id: "submitted-with-past-deadline", status: "submitted", deadline: "2026-07-31" },
  ];
  const sorted = applications.toSorted((a, b) => compareApplicationPriority(applicationPriority(a, now), applicationPriority(b, now)));
  assert.deepEqual(sorted.map(item => item.id), ["overdue", "today", "this-week", "submitted-with-past-deadline", "closed"]);
});

test("iCalendar encodes UTC and all-day dates, unfolds a Korean title, and keeps its event UID", () => {
  const action = {
    id: "seoul-interview-2026", type: "interview", title: `${"서울 기술 면접 ".repeat(11)}검토; 발표, 결과\\공유`,
    date: "2026-08-04", time: "23:59:12", offset: "-04:00",
  };
  const now = new Date("2026-08-04T09:00:00Z");
  const ics = nextActionCalendar(action, now);
  assert.ok(ics.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
  const unfolded = ics.replace(/\r\n /gu, "");
  const title = unfolded.match(/^SUMMARY:(.*)\r$/mu)[1].replace(/\\([;,\\])/gu, "$1");
  assert.equal(title, action.title);
  assert.match(unfolded, /\r\nUID:seoul-interview-2026@careerproof\.local\r\n/u);
  assert.match(unfolded, /\r\nDTSTART:20260805T035912Z\r\n/u);
  assert.doesNotMatch(unfolded, /DESCRIPTION|LOCATION|ORGANIZER|ATTENDEE|URL/u);
  const allDay = nextActionCalendar({ ...action, time: "", offset: "" }, new Date(now.getTime() + 1000));
  assert.match(allDay, /\r\nUID:seoul-interview-2026@careerproof\.local\r\n/u);
  assert.match(allDay, /\r\nDTSTART;VALUE=DATE:20260804\r\n/u);
});

test("structured deadline metadata survives role selection and validated research", () => {
  const posting = {
    text: "모집분야: 분석\n자격요건\n- SQL\n모집분야: 개발\n자격요건\n- Python",
    source: "", title: "개발", organization: "가상 회사", deadline: "2026-08-04",
    deadlineTime: { time: "18:00", offset: "" },
  };
  const { text, ...jobPosting } = selectJobPostingRole(posting, 1);
  assert.deepEqual(validateResearch({ ...emptyResearch(), jdText: text, jobPosting }).jobPosting.deadlineTime, posting.deadlineTime);
});

test("editing keeps the UID, completion preserves the event, and explicit addition starts a new one", () => {
  const now = new Date("2026-08-04T09:00:00Z");
  const fields = { type: "interview", title: "서울 기술 면접", date: "2026-08-03", time: "10:30", offset: "+09:00" };
  const original = normalizeApplicationState({ status: "interview", nextAction: { id: "v1-interview", ...fields } });
  const edited = saveNextAction(original, "v1-interview", { ...fields, time: "14:30" }, () => assert.fail("ID regenerated"));
  assert.equal(edited.nextAction.id, original.nextAction.id);
  assert.match(nextActionCalendar(edited.nextAction, now), /UID:v1-interview@careerproof\.local/u);
  assert.match(nextActionCalendar(edited.nextAction, now), /DTSTART:20260803T053000Z/u);
  assert.equal(original.nextAction.time, "10:30");
  assert.deepEqual(applicationPriority(edited, now), [0, Date.parse("2026-08-03T05:30:00Z")]);

  const completed = completeNextAction(edited, "v1-interview", now);
  assert.equal(completed.nextAction, undefined);
  assert.deepEqual(completed.completedActions, [{ ...edited.nextAction, completedAt: now.toISOString() }]);
  assert.deepEqual(applicationEvents(completed, now), []);
  assert.deepEqual(applicationPriority(completed, now), [3, Infinity]);

  const added = saveNextAction(completed, null,
    { type: "assignment", title: "사전 과제", date: "2026-08-12", time: "", offset: "" }, () => "assignment-1");
  assert.match(nextActionCalendar(added.nextAction, now), /UID:assignment-1@careerproof\.local/u);
  assert.match(nextActionCalendar(added.nextAction, now), /DTSTART;VALUE=DATE:20260812/u);
  assert.deepEqual(added.completedActions, completed.completedActions);
});

test("stale schedule actions and invalid completion histories cannot replace the active event", () => {
  const now = new Date("2026-08-04T09:00:00Z");
  const action = { id: "appointment", type: "interview", title: "면접", date: "2026-08-05", time: "", offset: "" };
  const application = normalizeApplicationState({ nextAction: action });
  assert.throws(() => saveNextAction(application, null, action), /다음 일정/u);
  assert.throws(() => saveNextAction(application, "outdated", action), /다음 일정/u);
  assert.throws(() => completeNextAction(application, "outdated", now), /다음 일정/u);
  assert.deepEqual(application.nextAction, action);
  assert.equal(application.completedActions, undefined);

  const completed = completeNextAction(application, "appointment", now);
  assert.throws(() => completeNextAction(completed, "appointment", now), /다음 일정/u);
  assert.throws(() => saveNextAction(completed, null, action, () => "appointment"), /일정/u);
  assert.throws(() => normalizeApplicationState({ ...completed, nextAction: action }), /일정/u);
  assert.throws(() => normalizeApplicationState({ completedActions: [{ ...action, completedAt: "2026-08-04" }] }), /완료/u);
  assert.deepEqual(completed.completedActions, [{ ...action, completedAt: now.toISOString() }]);
});
