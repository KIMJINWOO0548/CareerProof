import { resumeFields, resumeSections, resumeTableHeaders } from "./resume.js";

const headings = [
  ["experience", /^(?:경력\s*(?:사항|이력)?|업무\s*경력|근무\s*경력|work\s+experience|(?:professional\s+)?experience)$/iu],
  ["education", /^(?:학력\s*(?:사항)?|교육\s*이력|education)$/iu],
  ["projects", /^(?:프로젝트\s*(?:경험|이력)?|(?:personal\s+)?projects?)$/iu],
  ["skills", /^(?:기술\s*(?:스택|역량)?|보유\s*(?:기술|스킬)|(?:technical\s+)?skills|tech\s+stack)$/iu],
  ["summary", /^(?:경력\s*요약|프로필\s*요약|요약|(?:career\s+|professional\s+)?summary)$/iu],
];
const excludedHeading = /^(?:이력서|경력\s*기술서|기본\s*정보|연락처|자기소개|자격(?:증|\s*사항)?|수상\s*(?:내역)?|resume|curriculum vitae|certifications?|awards?)$/iu;
const continuation = /^\S.{0,100}?\s{2,}(?:이력서|경력\s*기술서)$/u;
const bullet = /^(?:[•●▪◦▶·]|[-–—*]\s|\d{1,2}[.)]\s)\s*/u;
const fieldSeparator = /\s+[·|｜]\s+|[|｜]|\s{2,}/u;
const date = String.raw`(?:19|20)\d{2}(?:(?:[./-]\s*\d{1,2})(?:[./-]\s*\d{1,2})?|년(?:\s*\d{1,2}\s*월)?)?`;
const dateRange = new RegExp(String.raw`\b${date}\s*(?:~|～|–|—|-|to)\s*(?:${date}|현재|재직\s*중|present|now)(?!\d)`, "iu");
const position = /개발자|엔지니어|연구원|디자이너|매니저|팀장|인턴|담당|(?:developer|engineer|designer|manager|intern)\b/iu;
const degree = /전공|학과|(?:공|이|경영)학|학사|석사|박사|(?:degree|bachelor|master|ph\.d\.)\b/iu;
const skillGroup = /^(?:언어|프로그래밍 언어|프레임워크|도구|인프라|데이터베이스|클라우드|languages?|frameworks?|tools?|databases?|infrastructure|cloud)$/iu;
const companyOrSchool = /(?:회사|대학교|대학원|고등학교|university|college|institute)$/iu;
const description = /[.!?。！？]$|(?:했습니다|하였습니다|됩니다|입니다|있습니다|습니다)$/u;
const columnGap = /\s{3,}/u;
const tableGap = /\s{2,}/u;
const tableTitles = { experience: "회사", education: "학교", projects: "프로젝트" };

function trimDivider(value) {
  return value.replace(/^[\t |｜·]+|[\t |｜·]+$/gu, "");
}

function namedValue(line) {
  const label = /^([^:：]{1,26})[:：]\s*(.+)$/u.exec(line);
  return label ? [label[1].trim(), label[2].trim()] : null;
}

function basicKey(label) {
  if (/^(이름|성명|(?:full )?name)$/u.test(label)) return "name";
  if (/^(이메일|전자우편|e-?mail)$/u.test(label)) return "email";
  if (/^(전화번호|휴대폰|전화|phone|mobile)$/u.test(label)) return "phone";
  if (/^(직무 소개|소개 한 줄|headline)$/u.test(label)) return "headline";
  if (headings.at(-1)[1].test(label)) return "summary";
  return undefined;
}

function headingKey(line) {
  const heading = line.replace(/[:：]$/u, "").trim();
  return headings.find(([, expression]) => expression.test(heading))?.[0];
}

function separateColumns(lines) {
  // Two independent section headings on the same extracted row identify this layout.
  const first = lines.findIndex(raw => {
    const cells = raw.trim().split(columnGap);
    return cells.length === 2 && cells.every(headingKey);
  });
  if (first < 0) return lines;
  const sidebarStart = lines[first].lastIndexOf(lines[first].trim().split(columnGap)[1]);
  const left = [];
  const right = [];
  for (const raw of lines.slice(first)) {
    const line = raw.trim();
    if (!line) continue;
    if (raw.length - raw.trimStart().length >= sidebarStart / 2) {
      right.push(line);
      continue;
    }
    const cells = line.split(columnGap);
    const aside = cells.at(-1);
    const alignedPeriod = cells.length === 2 && aside.match(dateRange)?.[0] === aside;
    if (cells.length > 1 && !alignedPeriod) {
      left.push(cells.slice(0, -1).join("   "));
      right.push(aside);
    } else left.push(line);
  }
  return [...lines.slice(0, first), ...left, ...right];
}

function pdfLines(text) {
  const result = [];
  let section;
  let table;
  let detailsStart;
  for (const raw of separateColumns(text.split(/\r?\n/u))) {
    const line = raw.trim();
    if (!line) continue;
    const heading = headingKey(line);
    if (heading || excludedHeading.test(line)) {
      section = heading;
      table = undefined;
      result.push(line);
      continue;
    }
    const cells = line.split(tableGap);
    const columns = resumeTableHeaders[section];
    if (columns && cells.length === columns.length && cells.every((cell, index) => cell === columns[index])) {
      table = section;
      detailsStart = raw.lastIndexOf(columns.at(-1));
      continue;
    }
    const titleField = tableTitles[table];
    if (titleField) {
      const period = line.match(dateRange);
      if (period?.index === 0) {
        const [title, ...details] = line.slice(period[0].length).trim().split(tableGap);
        if (title) result.push(`${titleField}: ${title}`, `기간: ${period[0]}`, ...details.map(value => `상세: ${value}`));
      } else if (raw.length - raw.trimStart().length >= detailsStart - 2) result.push(`상세: ${line}`);
      else if (cells.length > 1) result.push(`직무: ${cells[0]}`, `상세: ${cells.slice(1).join(" ")}`);
      else result.push(`직무: ${line}`);
    } else if (table && cells.length > 1) result.push(`${cells[0]}: ${cells.slice(1).join(" ")}`);
    else if (!section && cells.length === 2 && ["성명", "직무", "연락처"].includes(cells[0])) {
      const [label, value] = cells;
      const field = label === "직무" ? "직무 소개" : label === "연락처" ? (value.includes("@") ? "이메일" : "전화") : label;
      result.push(`${field}: ${value}`);
    } else result.push(line);
  }
  return result;
}

export function mergePdfPageText(extraction, page, input) {
  const entry = extraction.pageDiagnostics?.entries.find(row => row.page === page);
  if (!entry || entry.status === "text") throw new Error("보완할 PDF 쪽을 선택하세요.");
  const text = input.trim();
  if (!text || text.length > 50000) throw new Error("이 쪽의 원문을 50,000자 이내로 입력하세요.");
  const pages = extraction.pages.filter(row => row.page !== page);
  if (pages.reduce((total, row) => total + (row.userText ? row.text.length : 0), text.length) > 100000) {
    throw new Error("붙여 넣은 원문은 총 100,000자까지 보완할 수 있습니다.");
  }
  pages.push({ page, text, userText: true });
  pages.sort((left, right) => left.page - right.page);
  return { ...extraction, pages };
}

export function parseResumePdf(pages) {
  const candidates = [];
  const pastedPages = pages.filter(page => page.userText).map(({ page }) => page);
  let skipped = 0;
  let section;
  let record;

  function push(key, values, page, endPage = page) {
    const fields = resumeSections[key]?.fields ?? { [key]: resumeFields[key] };
    if (candidates.length >= 80 || Object.entries(values).some(([field, value]) => value.length > fields[field].max)) {
      skipped++;
    } else {
      const manualPages = pastedPages.filter(number => number >= page && number <= endPage);
      candidates.push({ key, values, page, endPage, ...(manualPages.length ? { manualPages } : {}) });
    }
  }

  function flush() {
    if (!record) return;
    const { values, page, endPage, details } = record;
    if (section === "summary") {
      if (details.length) push(section, { summary: details.join("\n") }, page, endPage);
    } else if (section !== "skills" || details.length) {
      push(section, { ...values, details: details.join("\n") }, page, endPage);
    } else skipped++;
    record = undefined;
  }

  for (const { page, text } of pages) {
    const lines = pdfLines(text);
    let first = true;
    for (const line of lines) {
      if (!line || /^\d+\s*(?:\/\s*\d+)?$/u.test(line)) continue;
      if (first && continuation.test(line)) { first = false; continue; }
      first = false;
      const heading = line.replace(/[:：]$/u, "").trim();
      const foundSection = headingKey(heading);
      if (foundSection || excludedHeading.test(heading)) {
        if (section !== foundSection) flush();
        section = foundSection;
        continue;
      }

      const named = namedValue(line);
      if (!section && named) {
        const key = basicKey(named[0].toLowerCase());
        if (key) push(key, { [key]: named[1] }, page);
      }
      if (!section) continue;
      if (section === "summary") {
        record ??= { values: {}, page, details: [] };
        record.details.push(line.replace(bullet, ""));
        record.endPage = page;
        continue;
      }
      if (section === "skills") {
        const text = line.replace(bullet, "");
        if (named || skillGroup.test(text)) {
          flush();
          if (named) push("skills", { name: named[0], details: named[1] }, page);
          else record = { values: { name: text }, page, endPage: page, details: [] };
        } else if (record) {
          record.details.push(text);
          record.endPage = page;
        } else push("skills", { name: "보유 기술", details: text }, page);
        continue;
      }

      const fields = Object.keys(resumeSections[section].fields);
      const [titleField, subtitleField] = fields;
      const dateMatch = line.match(dateRange);
      const dateLabel = /^(기간|재직 기간|근무 기간|period|dates)$/iu.test(named?.[0] ?? "");
      const titleLabel = { experience: /^(회사|근무 회사|회사명|company|employer)$/iu,
        education: /^(학교|학교명|대학교|school|university)$/iu,
        projects: /^(프로젝트|프로젝트명|project|project name)$/iu }[section];
      const subtitleLabel = /^(직책(?:·담당 직무)?|직무|역할|담당|전공(?:·학위)?|학위|직위|role|position|major|degree)$/iu;
      const explicitTitle = named && titleLabel.test(named[0]);
      const withoutDate = dateMatch ? line.slice(0, dateMatch.index) + line.slice(dateMatch.index + dateMatch[0].length) : line;
      const entry = trimDivider(explicitTitle ? named[1].replace(dateRange, "") : withoutDate);
      const isBullet = bullet.test(line);
      const looksTitle = !isBullet && !named && entry.length <= 140 && !description.test(entry);

      if (record && (dateLabel || (dateMatch && !entry))) {
        record.values.period = dateMatch?.[0] ?? named[1];
      } else if (record && named && subtitleLabel.test(named[0])) {
        record.values[subtitleField] = named[1];
      } else if (entry && (explicitTitle || (looksTitle && (dateMatch || !record || companyOrSchool.test(entry) || fieldSeparator.test(entry))))) {
        flush();
        const [title, ...subtitles] = entry.split(fieldSeparator).map(part => part.trim());
        record = { values: { [titleField]: title, [subtitleField]: subtitles.join(" · "), period: dateMatch?.[0] ?? "" }, page, details: [] };
      } else if (record && !named && !isBullet && !record.values[subtitleField] && !record.details.length &&
        (section === "education" ? degree : position).test(entry) && !description.test(entry)) {
        record.values[subtitleField] = entry;
      } else if (record) {
        const detailsLabel = /^(성과|기여|상세|설명|주요 업무(?:와 성과)?|담당 업무|achievement|responsibilities|description)$/iu;
        record.details.push(named && detailsLabel.test(named[0]) ? named[1] : line.replace(bullet, ""));
      } else skipped++;

      if (record) record.endPage = page;
    }
  }
  flush();
  return { candidates, skipped };
}

export function mergeResumeCandidates(profile, selected) {
  const next = { ...profile };
  let added = 0;
  let skipped = 0;
  for (const { key, values } of selected) {
    const section = resumeSections[key];
    if (!section) {
      if (next[key]?.trim()) { skipped++; continue; }
      next[key] = values[key];
    } else {
      const rows = next[key] ?? [];
      const sameRow = row => Object.keys(section.fields).every(field => (row[field] ?? "").trim() === (values[field] ?? "").trim());
      if (rows.some(sameRow)) { skipped++; continue; }
      if (rows.length >= section.max) throw new Error(`${section.title}은 최대 ${section.max}개까지 추가할 수 있습니다.`);
      next[key] = [...rows, values];
    }
    added++;
  }
  return { profile: next, added, skipped };
}
