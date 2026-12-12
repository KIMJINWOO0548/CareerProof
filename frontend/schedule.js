const dayMs = 24 * 60 * 60 * 1000;
const koreanDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
});
const offsetPattern = /^[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)$/u;
const clockPattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/u;
const completed = new Set(["accepted", "rejected", "withdrawn"]);

export const actionTypes = Object.freeze({ interview: "면접", assignment: "과제", documents: "증빙", followup: "후속 연락" });

export function civilDate(value) {
  if (value === "") return value;
  const valid = typeof value === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/u.test(value);
  const milliseconds = valid ? Date.parse(`${value}T00:00:00.000Z`) : NaN;
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString().slice(0, 10) !== value) {
    throw new Error("마감일, 지원일 또는 일정 날짜를 확인해 주세요.");
  }
  return value;
}

export function normalizeDeadlineTime(raw, date) {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).some(key => !["time", "offset"].includes(key)) || !civilDate(date) ||
      typeof raw.time !== "string" || !clockPattern.test(raw.time) || typeof raw.offset !== "string" ||
      (raw.offset && (!offsetPattern.test(raw.offset) || raw.offset === "-00:00"))) {
    throw new Error("마감 날짜, 시각과 시간대를 확인해 주세요.");
  }
  return Object.freeze({ time: raw.time, offset: raw.offset });
}

export function normalizeNextAction(raw) {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).some(key => !["id", "type", "title", "date", "time", "offset"].includes(key))) {
    throw new Error("다음 일정 형식을 확인해 주세요.");
  }
  const { id, type, title, date, time, offset } = raw;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/u.test(id) ||
      typeof type !== "string" || !Object.hasOwn(actionTypes, type) || typeof title !== "string" ||
      !title.trim() || title.length > 160 || /\p{Cc}/u.test(title) || !civilDate(date) ||
      typeof time !== "string" || typeof offset !== "string" || Boolean(time) !== Boolean(offset)) {
    throw new Error("다음 일정 제목, 날짜, 시각과 시간대를 확인해 주세요.");
  }
  if (time) normalizeDeadlineTime({ time, offset }, date);
  return Object.freeze({ id, type, title, date, time, offset });
}

const utcDateMs = date => Date.parse(`${date}T00:00:00.000Z`);

function eventTime(date, timing) {
  return timing?.offset ? Date.parse(`${date}T${timing.time}${timing.offset}`) : null;
}

function timingInfo(date, now, time) {
  const localToday = koreanDate.format(now);
  const localDate = time === null ? date : koreanDate.format(time);
  const days = (utcDateMs(localDate) - utcDateMs(localToday)) / dayMs;
  return { days, passed: time === null ? days < 0 : now.getTime() >= time };
}

export function deadlineInfo(deadline, now = new Date(), deadlineTime) {
  if (!civilDate(deadline)) return { days: null, label: "미정" };
  const time = eventTime(deadline, normalizeDeadlineTime(deadlineTime, deadline));
  const { days, passed } = timingInfo(deadline, now, time);
  const label = days === 0 ? (passed ? "마감" : "D-Day") : `D${days > 0 ? "-" : "+"}${Math.abs(days)}`;
  return { days, label };
}

export function applicationEvents(state, now = new Date()) {
  const events = [];
  if (state.deadline) {
    const date = state.deadline;
    const timing = state.deadlineTime;
    const due = deadlineInfo(date, now, timing);
    const relevant = state.status === "planned" || state.status === "draft";
    events.push({ type: "deadline", title: "접수 마감", date, time: timing?.time ?? "", offset: timing?.offset ?? "", ...due, relevant });
  }
  if (state.nextAction) {
    const action = state.nextAction;
    const time = eventTime(action.date, action);
    const { days, passed } = timingInfo(action.date, now, time);
    const label = passed ? "기한 지남" : days === 0 ? "오늘" : `D-${days}`;
    events.push({ ...action, days, label, relevant: !completed.has(state.status) });
  }
  return events;
}

export function applicationPriority(state, now = new Date()) {
  if (completed.has(state.status)) return [4, Infinity];
  const dates = applicationEvents(state, now).filter(event => event.relevant).map(event => {
    const time = eventTime(event.date, event);
    const { days, passed } = timingInfo(event.date, now, time);
    return [passed ? 0 : days === 0 ? 1 : 2, time ?? Date.parse(`${event.date}T23:59:59+09:00`)];
  });
  return dates.sort(compareApplicationPriority)[0] ?? [3, Infinity];
}

export function compareApplicationPriority([leftRank, leftTime], [rightRank, rightTime]) {
  return leftRank - rightRank || (leftTime === rightTime ? 0 : leftTime - rightTime);
}

const textEncoder = new TextEncoder();

function foldCalendarLine(line) {
  let result = "";
  let bytes = 0;
  for (const char of line) {
    const length = textEncoder.encode(char).length;
    if (bytes + length > 75) {
      result += "\r\n ";
      bytes = 1;
    }
    result += char;
    bytes += length;
  }
  return result;
}

const calendarTimestamp = date => date.toISOString().replace(/[-:]|\.\d{3}/gu, "");

export function nextActionCalendar(input, now = new Date()) {
  const action = normalizeNextAction(input);
  if (!action) throw new Error("내보낼 다음 일정을 저장해 주세요.");
  const title = action.title.replace(/[\\;,]/gu, char => `\\${char}`);
  const start = action.time ? `DTSTART:${calendarTimestamp(new Date(eventTime(action.date, action)))}`
    : `DTSTART;VALUE=DATE:${action.date.replaceAll("-", "")}`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CareerProof//Application Schedule//KO", "BEGIN:VEVENT",
    `UID:${action.id}@careerproof.local`, `DTSTAMP:${calendarTimestamp(now)}`, start, `SUMMARY:${title}`,
    "END:VEVENT", "END:VCALENDAR", ""];
  return lines.map(foldCalendarLine).join("\r\n");
}
