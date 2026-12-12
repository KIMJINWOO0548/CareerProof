import { actionTypes, deadlineInfo } from "./schedule.js";

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/gu, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

export function importedSchedule(workspace) {
  const { deadline = "", deadlineTime } = workspace.research?.jobPosting ?? {};
  try {
    deadlineInfo(deadline, new Date(), deadlineTime);
    return { deadline, ...(deadlineTime ? { deadlineTime } : {}) };
  } catch {
    return { deadline: "" };
  }
}

export function eventDisplay(date, timing) {
  if (!timing?.time) return `${date} (종일)`;
  const zone = timing.offset ? `UTC${timing.offset}` : "시간대 확인 필요";
  return `${date} ${timing.time} (${zone})`;
}

function clockField(name, label, value) {
  return `<label class="field"><span>${label}</span><input name="${name}" type="time" step="1" value="${escapeHtml(value)}"></label>`;
}

function offsetField(name, label, value) {
  return `<label class="field"><span>${label} (UTC)</span><input name="${name}" type="text" maxlength="6" placeholder="+09:00" value="${escapeHtml(value)}"></label>`;
}

export function scheduleFields(draft) {
  return `<div class="application-fields">
    ${clockField("deadlineClock", "마감 시각", draft.deadlineTime?.time)}
    ${offsetField("deadlineOffset", "마감 시간대", draft.deadlineTime?.offset)}
  </div>
  <p class="muted" data-deadline-zone-hint${draft.deadlineTime?.time && !draft.deadlineTime.offset ? "" : " hidden"}>
    마감 시각의 시간대를 확인해 주세요. 한국 시간이라면 UTC+09:00을 사용하세요.
    <button class="btn secondary" type="button" data-confirm-deadline-zone>한국 시간 적용</button>
  </p>`;
}

function nextActionForm(action) {
  return `<form class="application-action-form" aria-labelledby="application-action-title">
    <div class="application-fields">
      <label class="field"><span>일정 종류</span><select name="actionType" required>${Object.entries(actionTypes).map(([value, label]) =>
        `<option value="${value}"${action.type === value ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="field"><span>일정 제목</span><input name="actionTitle" type="text" maxlength="160" value="${escapeHtml(action.title)}" required></label>
      <label class="field"><span>일정 날짜</span><input name="actionDate" type="date" min="1000-01-01" max="9999-12-31" value="${escapeHtml(action.date)}" required></label>
      ${clockField("actionClock", "일정 시각", action.time)}
      ${offsetField("actionOffset", "일정 시간대", action.offset)}
    </div>
    <p class="muted">일정 시각을 비워 두면 종일 일정으로 저장됩니다.</p>
    <div class="button-row">
      <button class="btn primary" type="submit">일정 저장</button>
      <button class="btn secondary" type="button" data-cancel-next-action>일정 편집 취소</button>
    </div>
  </form>`;
}

const completionDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

export function nextActionSection(state, editing) {
  const action = state.nextAction;
  const history = state.completedActions ?? [];
  let editor;
  if (editing) editor = nextActionForm(editing);
  else if (action) editor = `<p class="application-snapshot-answer"><strong>${escapeHtml(action.title)}</strong><br>
    ${actionTypes[action.type]} · ${eventDisplay(action.date, action)}</p>
    <div class="button-row">
      <button class="btn secondary" type="button" data-edit-next-action>일정 수정</button>
      <button class="btn secondary" type="button" data-complete-next-action="${escapeHtml(action.id)}">일정 완료</button>
      <button class="btn secondary" type="button" data-export-next-action>저장한 일정 ICS 다운로드</button>
    </div>`;
  else editor = `<p class="muted">등록한 다음 일정이 없습니다.</p>
    <button class="btn secondary" type="button" data-new-next-action>새 일정 추가</button>`;
  return `<section class="application-archive" aria-labelledby="application-action-title">
    <h3 id="application-action-title">다음 일정</h3>
    ${editor}
    ${history.length ? `<details class="application-snapshot"><summary>완료 일정 ${history.length}건</summary>
      <ul class="application-snapshot-answer">${[...history].reverse().map(item => `<li><strong>${escapeHtml(item.title)}</strong><br>
        ${actionTypes[item.type]} · ${eventDisplay(item.date, item)}<br>
        완료 <time datetime="${item.completedAt}">${completionDate.format(new Date(item.completedAt))}</time></li>`).join("")}</ul>
    </details>` : ""}
  </section>`;
}

export function readScheduleFields(form) {
  const fields = form.elements;
  const deadlineTime = fields.deadline.value && fields.deadlineClock.value ? {
    time: fields.deadlineClock.value, offset: fields.deadlineOffset.value.trim(),
  } : undefined;
  return { deadlineTime };
}

export function readNextActionFields(form) {
  const fields = form.elements;
  return {
    type: fields.actionType.value, title: fields.actionTitle.value.trim(),
    date: fields.actionDate.value, time: fields.actionClock.value,
    offset: fields.actionOffset.value.trim(),
  };
}

export function setScheduleDeadline(form, imported) {
  form.elements.deadline.value = imported.deadline;
  form.elements.deadlineClock.value = imported.deadlineTime?.time ?? "";
  form.elements.deadlineOffset.value = imported.deadlineTime?.offset ?? "";
}
