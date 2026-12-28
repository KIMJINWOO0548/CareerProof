import { maskPrivate } from "./proof-privacy.js";
import { activeQuestions } from "./role-scope.js";
import { normalizeDeadlineTime } from "./schedule.js";

// Source offsets use Unicode code points, with an exclusive end offset.
export function sourceSpan(text, start, end, source = "jd", page = null) {
  return { source, page, start: [...text.slice(0, start)].length, end: [...text.slice(0, end)].length, quote: text.slice(start, end) };
}

const EQUIPMENT_CONTROL = /장비(?:를)?\s*제어/u;
const EQUIPMENT_ACTION = /장비(?:를)?\s*제어(?:.{0,72}(?:개발|구현|설계|분석|재현|수정|시험|테스트|검증|점검|운영|개선|연동|복구|수행|제작|구축))?(?:했|하였|해|하고|를?\s*완료)|장비\s*제어.{0,40}만들었/u;
const TECHNOLOGIES = [
  ["C++", /(?<![\w+#])(?:c\+\+|cpp|cplusplus|c\s+plus\s+plus|씨플러스플러스|씨플플)(?:\d+(?:\.\d+)*)?(?![\w+#])/iu],
  ["C#", /(?<![\w+#])(?:c#|csharp|c\s*sharp)(?:\d+(?:\.\d+)*)?(?![\w+#])/iu],
  ["WPF", /\bwpf\b|windows presentation foundation|윈도우\s*프레젠테이션\s*파운데이션/iu],
  ["MVVM", /\bmvvm\b|model[- ]view[- ]viewmodel/iu],
  ["드라이버", /(?:device|kernel|printer|graphics|hardware|usb)[- ]+drivers?\b|(?:장치|디바이스|커널|프린터|그래픽|제어|입출력|usb)\s*드라이버|드라이버(?=\s*(?:개발|구현|설계|검증|설치|$))/iu],
  [".NET", /(?<!\w)\.net\b|\bdotnet\b|닷넷/iu],
  ["Python", /\bpython\b|파이썬/iu], ["JavaScript", /\bjavascript\b|(?<![.\w])js\b|자바\s*스크립트/iu],
  ["PyTorch", /\bpytorch\b|파이토치/iu], ["TensorFlow", /\btensorflow\b|텐서플로우?/iu],
  ["PySpark", /\bpyspark\b|파이스파크/iu], ["Apache Spark", /\bapache\s+spark\b|아파치\s*스파크/iu],
  ["pytest", /\bpytest\b/iu], ["Selenium", /\bselenium\b|셀레니움/iu],
  ["Next.js", /\bnext\.?js\b|넥스트\s*제이에스/iu], ["NestJS", /\bnest\.?js\b|네스트\s*제이에스/iu],
  ["React Native", /\breact\s+native\b|리액트\s*네이티브/iu],
  ["TypeScript", /\btypescript\b|타입\s*스크립트/iu], ["React", /\bReact(?!\s+(?:quickly|slowly)\b)\b|\breact(?=\s*(?:\.js\b|로|를|에|와|과|개발|경험|컴포넌트|화면))|리액트|^react$/u],
  ["Vue", /\bvue(?:\.js)?\b|뷰\s*제이에스/iu], ["SQL", /(?<!포스트\s*그레|마이\s*)\bsql\b|구조화\s*질의\s*언어/iu], ["Git", /\bgit\b|버전\s*관리/iu],
  ["테스트", /테스트|\btests?\b|\btesting\b/iu], ["협업", /협업|커뮤니케이션|의사소통/u],
  ["성능", /성능|최적화|\bperformance\b/iu], ["Linux", /\blinux\b|리눅스/iu],
  ["PostgreSQL", /\b(?:postgresql|postgres|pgsql)\b|포스트\s*그레(?:스(?:큐엘)?|\s*sql)/iu],
  ["RLS", /\brls\b|row[- ]level\s+security|행\s*수준\s*보안/iu],
  ["MySQL", /\bmysql\b|마이\s*(?:sql|에스큐엘)/iu], ["MongoDB", /\bmongodb\b|몽고\s*(?:db|디비)/iu],
  ["BigQuery", /\bbigquery\b|빅쿼리/iu], ["Oracle", /\boracle\b|오라클/iu],
  ["Redis", /\bredis\b|레디스/iu], ["Memcached", /\bmemcached\b|멤캐시드/iu], ["Docker", /\bdocker(?:file)?\b|도커/iu],
  ["Kubernetes", /\b(?:kubernetes|k8s)\b|쿠버네티스/iu],
  ["Helm", /\bHelm\b|헬름/u], ["Jenkins", /\bjenkins\b|젠킨스/iu], ["Nginx", /\bnginx\b|엔진엑스/iu],
  ["Grafana", /\bgrafana\b|그라파나/iu], ["Prometheus", /\bprometheus\b|프로메테우스/iu],
  ["HPA", /\bhpa\b|horizontal\s+pod\s+autoscal(?:er|ing)/iu],
  ["Kafka", /\bkafka\b|카프카/iu], ["FastAPI", /\bfastapi\b|패스트\s*(?:api|에이피아이)/iu],
  ["SSE", /\bsse\b|서버\s*전송\s*이벤트|server[- ]sent events?|\btext\/event-stream\b/iu],
  ["WebSocket", /\bweb\s*socket\b|웹\s*소켓/iu],
  ["GraphQL", /\bgraphql\b|그래프\s*큐엘/iu], ["dbt", /\bdbt\b/iu],
  ["Spring", /\bspring\s+(?:framework|rest|webflux|security)\b|\bspring(?=\s*(?:[가-힣]|$))(?!\s*(?:부트|배치))|스프링\s*프레임워크/iu],
  ["Spring Boot", /\bspring\s+boot\b|스프링\s*부트/iu], ["Spring Batch", /\bspring\s+batch\b|스프링\s*배치/iu],
  ["Spring MVC", /\bspring\s+mvc\b|스프링\s*mvc/iu], ["Java", /\bjava\b|자바(?!\s*스크립트)/iu],
  ["JUnit", /\bjunit\b|제이\s*유닛/iu],
  ["Node.js", /\bnode[.\s-]?js\b|노드\s*제이에스/iu], ["Kotlin", /\bkotlin\b|코틀린/iu],
  ["Android", /\bandroid\b|안드로이드/iu], ["Swift", /\bSwift\b|스위프트/u], ["SwiftUI", /\bswiftui\b/iu], ["iOS", /\bios\b|아이폰(?:용)?\s*.{0,12}앱/iu],
  ["OAuth 2.0", /\boauth\s*2(?:\.0)?\b(?!\.\d)/iu], ["OAuth", /\boauth\b(?!\s*\d)/iu], ["JWT", /\bjwt\b|json web token/iu],
  ["AWS S3", /\bs3\b|amazon simple storage service/iu], ["AWS Lambda", /\b(?:AWS\s+Lambda|Lambda)\b|람다\s*(?:함수|서비스)/u],
  ["AWS", /\baws\b(?!\s+(?:s3|lambda)\b)|\bamazon web services\b/iu], ["EC2", /\bec2\b/iu],
  ["Airflow", /\bairflow\b|에어플로(?:우)?(?=로|를|에|의|\s|$)/iu],
  ["GitHub Actions", /\bgithub\s+actions\b|깃허브\s*액션/iu], ["LLM", /\bllms?\b|large language models?|대규모\s*언어\s*모델/iu],
  ["RAG", /\bRAG\b|retrieval[- ]augmented generation|검색\s*(?:증강|보강)\s*생성/u], ["추천 모델", /추천\s*모델|recommender models?/iu],
  ["Terraform", /\bterraform\b|테라폼/iu], ["Go", /\bgolang\b|\bGo(?=로|를|언어|\s+(?:HTTP|API|code|language|service|서버|핸들러|개발|경험)|$)|고\s*언어/u],
  ["Figma", /\bfigma\b|피그마/iu], ["Elasticsearch", /\belasticsearch\b|엘라스틱\s*서치/iu],
  ["PHP", /\bphp\b/iu], ["Laravel", /\blaravel\b|라라벨/iu],
  ["R", /\bR(?=과|와|을|로|에서|의|[,·]|\s*(?:언어|통계|분석|사용|활용|개발|프로그램|프로그래밍|패키지|기반|및|또는|$))/u],
  ["장비 제어", EQUIPMENT_CONTROL],
];

function mentionsTypeScriptAlias(text) {
  return /\bts\b/iu.test(text) && /\b(?:type(?:s|d)?|interface|compiler|tsconfig|javascript|tsx)\b|타입|인터페이스|컴파일|소스\s*코드/iu.test(text) &&
    !/\b(?:mpeg|video|broadcast|transport stream)\b|동영상|영상|방송/iu.test(text);
}

export function termsIn(text) {
  const normalized = text.normalize("NFKC");
  return TECHNOLOGIES.filter(([term, pattern]) => pattern.test(normalized) ||
    (term === "TypeScript" && mentionsTypeScriptAlias(normalized))).map(([term]) => term);
}

// Look for a proper name used as a tool in the posting. Only this posting's
// candidates may extend the evidence index. Never infer aliases for them.
const ALTERNATIVE = /(?:또는|혹은|\bor\b)/iu;
const KNOWN_TECHNOLOGIES = new Set(TECHNOLOGIES.map(([term]) => term));
function requirementTerms(text) {
  const terms = termsIn(text);
  const parts = text.normalize("NFKC").split(ALTERNATIVE).flatMap(part => part.split(TASK_BREAK));
  for (const part of parts) {
    const name = /^\s*([A-Z][a-zA-Z0-9]{2,}(?:[.-][a-zA-Z0-9]+)*)(?=(?:으로|로|에서|을|를|의)\s|\s+(?:기반|환경|프레임워크|라이브러리|사용|ORM\b|SDK\b)|\s+(?:[가-힣]{1,12}\s+){0,4}(?:개발|구축|구현|운영|설계|배포|작성)|\s*$)/u.exec(part)?.[1];
    if (name && /[a-z]/u.test(name) && !terms.includes(name) && !termsIn(name).length) terms.push(name);
  }
  return terms;
}

function linesWithSpans(text, source = "jd", page = null) {
  const lines = [];
  let offset = 0;
  for (const [part] of text.matchAll(/[^\r\n]+|[\r\n]+/gu)) {
    const end = offset + [...part].length;
    if (part.trim()) lines.push({ text: part.trim(), span: { source, page, start: offset, end, quote: part } });
    offset = end;
  }
  return lines;
}

const LIST_MARKER = /^(?:[-•·▪*]\s*|\d+[.)\]]\s*)/u;
const QUESTION_LIKE = /(?:설명|기술|작성|서술|소개|말해|적어).*(?:세요|시오|주십시오)|지원\s*동기|입사\s*후\s*포부/u;

const ROLE_LIST = /^(?:(?:모집|채용|지원)(?:직무|분야|부문)|직무구분|모집직군|트랙)$/u;
const ROLE_HEADER = /^(?:(?:모집|채용|지원)[ \t]*(?:직무|분야|부문)|직무|직군|트랙|포지션)\s*[:：]\s*(.+)$/u;
const POSTING_SECTIONS = [
  ["duties", "주요업무", /^(?:주요업무|담당업무|업무내용|직무내용|역할|주요업무및역할|담당업무및역할|(?:key)?responsibilities|duties)$/iu],
  ["required", "자격요건", /^(?:자격요건|자격사항|자격|지원자격|응시자격|필수(?:사항|요건|역량|자격(?:요건)?)?|요건|기본자격|(?:minimum|required)?qualifications|requirements)$/iu],
  ["preferred", "우대사항", /^(?:우대(?:사항|요건|자격|조건)?|preferredqualifications|nicetohave)$/iu],
  ["questions", "지원 문항", /^(?:지원(?:서)?문항|제출문항|자기소개서(?:문항|항목)?|applicationquestions)$/iu],
  ["guidance", "지원 안내", /^(?:지원(?:방법|안내|기간)|접수(?:방법|기간)|제출서류|howtoapply|application(?:instructions|deadline)|requireddocuments|pleasereadbeforeapplying)$/iu],
  ["process", "전형절차", /^(?:전형(?:절차|단계)|(?:application|selection|hiring|recruiting)process)$/iu],
  ["ignored", "", /^(?:복리후생|근무(?:조건|지역)|기타사항|(?:employee)?benefits|location|workconditions|aboutus)$/iu],
  ["company", "", /^(?:회사명|기업명|채용(?:기업|회사)|companyname|주요사업|(?:주요)?사업(?:영역|분야|내용)|업종|industry)$/iu],
];
const ROLE_SCOPE_LIMIT = 50000;
const ROLE_COUNT_LIMIT = 30;
const ROLE_BULLET = /^(?:[-•·▪*●ㆍ○]+\s*|\d+[.)\]]\s*)/u;

function postingLabel(value) {
  return value.replace(/^(?:#{1,6}\s+|■\s*)/u, "").replace(ROLE_BULLET, "")
    .replace(/^[[【]([^\]】]+)[\]】]\s*(.+)$/u, "$1: $2").replace(/^[[【]|[\]】]$/gu, "").trim();
}

function postingSection(value) {
  const colon = value.search(/[:：]/u);
  const label = colon < 0 ? value : value.slice(0, colon);
  const hint = colon < 0 ? "" : value.slice(colon + 1).trim();
  const compact = label.replace(/\s+/gu, "");
  const common = /^(?:공통|전직무(?:공통)?|모든직무(?:공통)?)/u.test(compact);
  const key = common ? compact.replace(/^(?:전직무|모든직무)?공통|^(?:전직무|모든직무)/u, "") : compact;
  const match = POSTING_SECTIONS.find(([, , pattern]) => pattern.test(key));
  if (match) return { kind: match[0], section: match[1], common, hint };
  if (common && /^(?:사항|항목)?$/u.test(key)) return { kind: "", section: "", common, hint };
  return null;
}

function jobScopeRows(text) {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  return lines.map((line, index) => {
    const raw = line.trim();
    const decorated = /^(?:#{1,6}\s+|\[.+\]$|【.+】$|■\s*)/u.test(raw);
    const listed = ROLE_BULLET.test(raw);
    const label = postingLabel(raw);
    const separated = index === 0 || !lines[index - 1].trim();
    return { label, decorated, listed, separated, section: postingSection(label) };
  }).filter(row => row.label);
}

function roleTitle(value) {
  const title = value.trim();
  if (!title || title.length > 80 || title.split(/\s+/u).length > 10 || !/\p{L}/u.test(title) ||
      /^(?:신입|경력|채용|모집|전형|접수|근무|급여|복리|담당업무|주요업무|인재상|상세|지원방법)|[.!?](?:\s|$)|(?:세요|시오|습니다)$|(?:이상|이하|우대|필수|가능|경험|자격)\s*$/u.test(title)) return "";
  return title;
}

function collectRoleList(rows) {
  const hasCommon = rows.some(row => row.section?.common);
  for (const [index, row] of rows.entries()) {
    const label = row.label.replace(/[\s:：]+/gu, "");
    const explicit = ROLE_LIST.test(label);
    if (!explicit && !(hasCommon && /^(?:담당업무|주요업무)$/u.test(label))) continue;
    const names = [];
    for (const item of rows.slice(index + 1)) {
      if (!item.listed || item.section || item.decorated) break;
      names.push(roleTitle(item.label));
    }
    const unambiguous = names.every(name => name && (explicit || !/(?:운영|관리|검증|수행|작성|대응)$/u.test(name)));
    if (unambiguous && names.length >= 2 && new Set(names).size === names.length && names.length <= ROLE_COUNT_LIMIT) return names;
  }
  return [];
}

function splitJobRoles(text) {
  if (typeof text !== "string" || text.length > ROLE_SCOPE_LIMIT) return null;
  const rows = jobScopeRows(text);
  const roleList = collectRoleList(rows);
  const common = [];
  const roleBodies = new Map();
  let active = null;
  let section = "";
  for (const [index, row] of rows.entries()) {
    if (row.section) {
      if (["process", "ignored", "company"].includes(row.section.kind)) {
        active = null;
        section = "";
        continue;
      }
      if (row.section.common) active = common;
      section = active ? row.section.section : "";
      if (section && active.at(-1) !== section) active.push(section);
      if (section && row.section.hint) active.push(`- ${row.section.hint}`);
      continue;
    }
    const explicit = row.label.match(ROLE_HEADER)?.[1];
    const nextSection = rows[index + 1]?.section;
    const boundary = !row.listed && (row.decorated || row.separated || roleList.includes(row.label)) && nextSection && !nextSection.common &&
      ["duties", "required", "preferred", "questions"].includes(nextSection.kind);
    const candidate = explicit || (boundary && roleTitle(row.label));
    if (candidate && candidate.length <= 80) {
      if (!roleBodies.has(candidate)) roleBodies.set(candidate, []);
      active = roleBodies.get(candidate);
      section = "";
    } else if (row.decorated || /^(?:전형\s*(?:절차|단계)|지원\s*(?:방법|기간)|복리\s*후생|근무\s*(?:조건|지역)|접수\s*(?:방법|기간)|기타\s*사항)/u.test(row.label)) {
      active = null;
      section = "";
    } else if (active && (section || (active !== common && row.listed))) {
      if (!section) { section = "주요업무"; active.push(section); }
      active.push(`- ${row.label}`);
    }
  }
  const names = roleList.length ? roleList : [...roleBodies.keys()];
  if (names.length < 2 || names.length > ROLE_COUNT_LIMIT) return null;
  return { rawText: text, commonText: common.join("\n"), roles: names.map(title => ({ title, text: (roleBodies.get(title) ?? []).join("\n") })) };
}

function roleScopeFor(posting) {
  return posting.roleScope ?? splitJobRoles(posting.roleText) ?? splitJobRoles(posting.text);
}

export function jobPostingRoleOptions(posting) {
  return roleScopeFor(posting)?.roles ?? [];
}

function roleText(scope) {
  return [scope.roles[scope.selected].text, scope.commonText].filter(Boolean).join("\n\n");
}

export function postingDate() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
}

export function selectJobPostingRole(posting, roleIndex) {
  const { text, source, title, organization, deadline, deadlineTime } = posting;
  const details = { source, title, organization: maskPrivate(organization), deadline, ...(deadlineTime === undefined ? {} : { deadlineTime }) };
  if (posting.business) details.business = maskPrivate(posting.business);
  if (source && posting.checkedOn) details.checkedOn = posting.checkedOn;
  const scope = roleScopeFor(posting);
  if (!scope) return { text, ...details };
  if (!Number.isInteger(roleIndex) || roleIndex < 0 || roleIndex >= scope.roles.length) throw new Error("지원 직무를 선택하세요.");
  const roleScope = { ...scope, selected: roleIndex };
  return { text: roleText(roleScope), ...details, roleScope };
}

function jobRows(text, source) {
  const lines = linesWithSpans(text, source);
  const rows = [];
  let section = "";
  let sectionLabel = "";
  let codePoints;
  for (let index = 0; index < lines.length; index++) {
    let row = lines[index];
    const heading = postingSection(postingLabel(row.text));
    if (heading?.kind === "company") {
      // A labelled company field covers only its value, not subsequent requirements.
      if (!heading.hint && lines[index + 1] && !postingSection(postingLabel(lines[index + 1].text))) index++;
      section = "";
      sectionLabel = "";
      continue;
    }
    if (heading) {
      section = heading.kind;
      sectionLabel = postingLabel(row.text).split(/[:：]/u, 1)[0].trim();
    }
    if (!heading && LIST_MARKER.test(row.text) && !QUESTION_LIKE.test(row.text) && section !== "questions") {
      let following = lines[index + 1];
      while (following && /^[ \t]/u.test(following.span.quote) &&
        !LIST_MARKER.test(following.text) && !postingSection(postingLabel(following.text)) && !QUESTION_LIKE.test(following.text)) {
        codePoints ??= [...text];
        const gap = codePoints.slice(row.span.end, following.span.start).join("");
        if (!/^(?:\r\n|\r|\n)$/u.test(gap)) break;
        row = {
          text: `${row.text}\n${following.text}`,
          span: { ...row.span, end: following.span.end, quote: row.span.quote + gap + following.span.quote },
        };
        following = lines[++index + 1];
      }
    }
    rows.push({ ...row, heading, section, sectionLabel });
  }
  return rows;
}

// Keep the old priority as the lookup key for manual links and role history.
// Only a stated condition or a recognized section may count towards the
// required-coverage denominator. An unlabelled sentence is still reviewable.
function requirementImportance(value, row) {
  const required = /필수|\b(?:must(?:[- ]have)?|required|mandatory)\b/iu.test(value);
  const preferred = /우대|\b(?:preferred|nice[- ]to[- ]have|optional)\b/iu.test(value);
  const negated = /(?:필수|우대)\s*(?:사항|조건|요건|역량)?\s*(?:은|는|가|이|로)?\s*(?:아니|아닙|아님|아닌|아닐|하지\s*않|없)|\bnot\s+(?:required|mandatory|preferred)\b/iu.test(value);
  if ((required && preferred) || negated) return { level: "unclassified", source: "mixed" };
  if (required || preferred) return { level: required ? "required" : "preferred", source: "explicit" };
  if (row.section === "required" || row.section === "preferred") {
    return { level: row.section, source: "section", label: row.sectionLabel };
  }
  return { level: "unclassified", source: "inferred" };
}

export const requirementLevel = row => row.importance?.level ?? row.priority;
export const requirementLabel = row => ({ required: "필수", preferred: "우대", unclassified: "구분 확인" })[requirementLevel(row)];

export function requirementGaps(matches) {
  const order = { required: 0, preferred: 1, unclassified: 2 };
  return matches.filter(row => row.status !== "covered").sort((a, b) =>
    order[requirementLevel(a)] - order[requirementLevel(b)] || Number(b.status === "missing") - Number(a.status === "missing"));
}

export function requiredCoverage(rows) {
  const required = rows.filter(row => requirementLevel(row) === "required");
  const requiredGaps = requirementGaps(required);
  const covered = required.length - requiredGaps.length;
  return {
    totalRequired: required.length, covered, requiredGaps,
    unclassified: rows.filter(row => requirementLevel(row) === "unclassified").length,
    percent: required.length ? Math.round(100 * covered / required.length) : null,
  };
}

export function parseJobDescription(text, source = "jd", { includeDuplicates = false } = {}) {
  const requirements = [], questions = [], duties = [], applicationGuidance = [], known = new Map(), knownQuestions = new Set();
  for (const row of jobRows(text, source)) {
    const { heading, section } = row;
    const value = heading ? heading.hint : row.text.replace(LIST_MARKER, "");
    if (!value || section === "ignored") continue;
    if (section === "duties" || section === "guidance" || section === "process") {
      const entries = section === "duties" ? duties : applicationGuidance;
      entries.push({ text: value, span: row.span });
      continue;
    }
    const maxChars = value.match(/([\d,]+)\s*(?:자|글자)(?:\s*(?:이내|이하|제한|최대))?/u);
    const maxBytes = value.match(/([\d,]+)\s*(?:bytes?|바이트)/iu);
    const maxLines = value.match(/([\d,]+)\s*줄/u);
    if (QUESTION_LIKE.test(value) || (section === "questions" && (maxChars || maxBytes || maxLines))) {
      if (includeDuplicates || !knownQuestions.has(value)) {
        const rule = {};
        for (const [key, match] of [["maxChars", maxChars], ["maxBytes", maxBytes], ["maxLines", maxLines]]) if (match) { const n = Number(match[1].replaceAll(",", "")); if (Number.isSafeInteger(n) && n > 0) rule[key] = n; }
        if (/공백\s*제외/u.test(value)) rule.includeSpaces = false;
        else if (/공백\s*포함/u.test(value)) rule.includeSpaces = true;
        const title = value.replace(/\s*[（(][^()（）]*(?:\d\s*(?:자|글자|bytes?|바이트|줄)|공백\s*(?:포함|제외))[^()（）]*[)）]\s*$/iu, "").trim();
        questions.push({ title: (title || value).slice(0, 1000), limit: rule.maxChars ?? 50000, rule, inferredCharLimit: !rule.maxChars, span: row.span });
        knownQuestions.add(value);
      }
      continue;
    }
    if (section === "questions") continue;
    const relevantSection = section === "required" || section === "preferred";
    if (!relevantSection && !/(?:필수|우대|경험|역량|능력|가능|숙련|이해|개발|구현)/u.test(value)) continue;
    const terms = requirementTerms(value);
    if (!terms.length && !relevantSection && !WORK_TOPICS.some(([, pattern]) => pattern.test(value))) continue;
    const priority = section === "preferred" || (!relevantSection && /우대/u.test(value)) ? "preferred" : "required";
    const identity = `${priority}:${value.normalize("NFKC").toLowerCase().replace(/[\s.,·]/gu, "")}`;
    if (value.length < 3) continue;
    const importance = requirementImportance(value, row);
    if (!includeDuplicates && known.has(identity)) {
      const previous = known.get(identity);
      if (previous.importance.source === "inferred" && importance.source === "section") {
        previous.importance = importance;
        previous.span = row.span;
      }
      continue;
    }
    const requirement = { id: `${source}-${requirements.length + 1}`, text: value, terms, priority, importance, span: row.span };
    known.set(identity, requirement);
    requirements.push(requirement);
  }
  return { requirements, questions, duties, applicationGuidance };
}

const BLOCKED_ACTIONS = [
  ["부정 표현", /없(?:었|습니다|다|지만|고|음|으)|(?:하지|되지|쓰지|하지는)\s*(?:않|못)|않았|못했|미경험|미구현|미개발|미검증|미적용|\b(?:not|never|without)\b/iu],
  ["계획·학습 단계", /계획|예정|검토\s*중|구상|준비\s*중|학습\s*중|착수\s*전|배정\s*전|후속\s*버전|추후|초안|제안(?:했|서|하|\s*단계)|(?:하기|전환|도입)\s*(?:위한|위해)|\b(?:plan(?:ned|ning)?|intend(?:ed)?|proposal|will|would)\b/iu],
  ["타인 수행", /(?:팀원|동료|타인|리드|데이터팀|다른\s*개발자)(?:이|가|은|는|의)|(?:외부|외주|협력|유지보수)\s*업체(?:에서|가|는|의)|(?:담당자|관리자|운영자|다른\s*(?:부서|팀))(?:이|가|은|는)(?!\s*되어)|\b(?:teammate|colleague|another developer)\b/iu],
  ["관심·기술 목록", /관심\s*기술|키워드\s*목록|기술\s*목록|후보군/u],
  ["계획·학습 단계", /(?:교육|강의|강좌|연수)(?:에서|를\s*통해).{0,80}(?:학습|수강|배웠|배우)|(?:평가|실험|검증|테스트)(?:를|을)?\s*준비(?:하며|하면서|했|하였|중)/u],
];

const TEAM_ACTION = /팀에서|팀은|팀이|팀의|팀\s*프로젝트|저희|우리가|\b(?:team|we)\b/iu;
const PERSONAL_ROLE = /저는|제가|본인이|본인\s*담당|직접|개인으로|단독으로|\bI\b/u;
const ENGLISH_DONE = /\b(?:built|developed|implemented|tested|designed|operated|configured|migrated|optimized|delivered|wrote|measured|profiled|automated|deployed|joined)\b/iu;
const ACTION = /구현|개발|개선|설계|측정|검증|운영|해결|분석|배포|제작|담당|기여|수행|작성|자동화|튜닝|조정|적용|전환|도입|구축|처리|추가|설정|복구|정제|유지보수|연결|스케줄링|관리|시험|테스트|확인|점검|사용|실행|활용|학습|빌드|만들|줄였|낮췄|붙였|고쳤|맡았|넣었|정했|구성|추적|유지|보장|보존|막았|제거|스캔|갱신|재발급|변경|반환|조회|계산|집계|산출|스트리밍|전송|교체|응답|나눴|호출|표시/u;
const DONE = /했|하였|되었|됐|낮췄|만들었|넣었|줄였|줄었|맡았|붙였|정했|고쳤|나눴|두었|뒀|냈|막았|합쳤|묶었|올렸|늘렸|완료|(?:감소|단축|절감|증가|향상|제거|개선|복구|(?:개발|구현|구축|제작)\s*(?:및|후|·)\s*(?:[가-힣]+\s+){0,2}배포)\s*[.!?]?$/u;

function actionIssue(text, sharedCompletion = false) {
  const actionText = text.replace(/(?:실행|조회|쿼리)\s*계획(?!(?:서|을?\s*수립))/gu, "실행 정보")
    .replace(/문제가\s*생기지\s*않았는지(?=.{0,32}(?:테스트|검증).{0,24}확인했)/gu, "문제 여부")
    .replace(/(?:되지|하지)\s*않는\s*(?:문제|오류|현상)(?:을|를)\s*(?:해결|수정)하기\s*위해(?=.{0,96}(?:수정|변경|추가|교체|조정)(?:했|하였))/gu, " 문제 해결 ")
    .replace(/중복\s*(?:증가|발생)하지\s*않(?:는지|는\s*것을)\s*(?=(?:검증|확인)(?:했|하였))/gu, "중복 방지 ");
  const blocked = BLOCKED_ACTIONS.find(([, pattern]) => pattern.test(actionText));
  if (blocked) return blocked[0];
  if (TEAM_ACTION.test(text) && !PERSONAL_ROLE.test(text)) {
    // A named workplace or the users of a tool need not be the actors.
    const actors = text.replace(/(?:여러|각)\s*팀의\s+/gu, "")
      .replace(/^\s*(?!저희|외부|다른|협력|타사)[가-힣]{2,10}팀에서\s+(?=[A-Za-z.#][\w+#. -]{0,32}(?:으로|로)\s.{1,60}(?:개발|구현|작성|구축)했습니다)/u, "");
    if (TEAM_ACTION.test(actors)) return "개인 역할 확인 필요";
  }
  if (NOMINAL_IMPLEMENTATION.test(text) || AUTHORED_AUTOMATION.test(text)) return "";
  const performed = ACTION.test(text) || EQUIPMENT_ACTION.test(text) ||
    /수정|합쳤|묶었|삭제|거부|바인딩|저장|복원|생성|출시|보정|정규화|(?:검색|재현율|정밀도).{0,20}평가/u.test(text) ||
    /(?:파티션|키).{0,28}(?:몰리|몰려|집중|쏠림).{0,30}(?:발견|파악)/u.test(text) ||
    /(?:을|를)\s*(?:[가-힣]{1,10}(?:화|킹|링|팅|싱|딩)|이관|변환|통합|분리|치환|수집|분류)(?:했|하였)/u.test(text);
  return ENGLISH_DONE.test(text) || (performed && (sharedCompletion || DONE.test(text) ||
    /(?:조회|분석|추적)해.{0,30}(?:찾았|밝혔|알아냈)/u.test(text))) ? "" : "기술 언급";
}

// A shorthand result must have an object. "React 개발" alone may be a skill list.
const NOMINAL_IMPLEMENTATION = /(?:을|를)\s*(?:직접\s*)?(?:구현|제작|개발|구축)\s*[.!]?$/u;
const AUTHORED_AUTOMATION = /(?:제가|직접|본인이)\s*(?:작성|구성|설계|구축|개발)한.{0,36}(?:\bDAG\b|워크플로|작업|파이프라인|스크립트).{0,120}(?:실행|수집|적재|배포|처리)합니다[.!]?$/iu;

// A concrete change to a running component can describe implementation without the word "개발".
const IMPLEMENTED_BEHAVIOR = [
  NOMINAL_IMPLEMENTATION,
  AUTHORED_AUTOMATION,
  /(?:모듈|컴포넌트|클래스|라이브러리)(?:을|를)?\s*(?:[A-Za-z.#][\w.+#-]*(?:으로|로)\s*)?(?:직접\s*)?작성(?:했|해|하[고였여])/u,
  /(?:화면|컴포넌트|모듈|도구|서버|서비스|API|기능)(?:을|를)?\s*(?:직접\s*)?만들(?:고|어)/iu,
  /(?:\bDAG\b|워크플로|배치\s*스텝|적재\s*스텝|Dockerfile)(?:을|를)?\s*(?:직접\s*)?작성(?:했|해|하[고였여])/iu,
  /(?:데이터|필드|항목|입력값).{0,25}바인딩하고.{0,40}(?:오류|메시지).{0,15}(?:표시|반환)/u,
  /검색\s*결과.{0,20}(?:답변|응답|생성).{0,16}(?:연결|전달|주입)(?:했|하였)/u,
  /(?:저장|전송|차단|처리|거부|반환)하도록\s*(?:수정|변경)(?:했|하였)/u,
  /(?:아웃\s*박스|\boutbox\b).{0,32}트랜잭션으로\s*묶었/iu,
];

const CONDITIONS = [
  ["장비 제어", EQUIPMENT_CONTROL, EQUIPMENT_ACTION],
  ["서버 입력 검증", /서버\s*(?:측|사이드)?\s*입력(?:값)?\s*검증/u,
    /(?:서버|폼\s*액션|서버\s*액션|미들웨어|핸들러).{0,55}(?:입력값|필드|형식|길이|유효성|요청|파라미터).{0,36}(?:검증|검사|확인)(?:했|하[고였여는]|해)/u],
  ["검색 품질 개선", /검색\s*(?:품질|정확도|정밀도).{0,18}(?:개선|향상|높)/u,
    /(?:분석기|토크나이저|동의어|사용자\s*사전|랭킹|검색\s*가중치).{0,40}(?:수정|변경|추가|교체|조정|개선|적용)(?:했|하[고였여]|해)|(?:검색\s*(?:정확도|정밀도|재현율)|NDCG|MRR).{0,32}(?:높였|개선했|향상|상승)/iu],
  ["서비스 간 요청 추적", /서비스\s*간.{0,20}(?:추적|트레이싱)|분산\s*(?:추적|트레이싱)/u,
    /(?:서비스|시스템).{0,36}(?:같은|동일한|공통).{0,12}(?:트레이스|trace)\s*[_-]?id.{0,24}(?:추적|조회|연결)|분산\s*(?:추적|트레이싱).{0,15}(?:적용|구축|구현)(?:했|하였)/iu],
  ["데이터 쏠림 완화", /(?:데이터|키|파티션)\s*(?:쏠림|편향|스큐)|\bdata\s+skew\b/iu,
    /(?:키|파티션).{0,24}(?:나눠|나누어|분산|분할|솔팅|salting).{0,48}(?:줄였|감소|단축|개선)|(?:쏠림|스큐|skew).{0,20}(?:해소|완화|해결)(?:했|하였)/iu],
  ["복수 파일 분석", /(?:여러|다수의|복수의?).{0,18}파일.{0,20}분석/u,
    /(?:여러.{0,18}파일|파일\s*(?:[2-9]|\d{2,})개|다수의?\s*파일).{0,42}(?:함께|한\s*번에|일괄|동시에).{0,42}(?:분석(?:했|하였)|(?:비율|평균|률|율|분포|통계).{0,12}(?:계산|산출|집계))/u],
  ["메시지 소비", /컨슈머|소비자|메시지\s*소비|\bconsumer\b/iu,
    /컨슈머|소비자|\bconsumer\b|(?:토픽|메시지|이벤트).{0,20}(?:구독|소비|수신)|소비\s*(?:스팬|트레이스)/iu],
  ["메시지 발행", /프로듀서|생산자|메시지\s*발행|\bproducer\b/iu,
    /프로듀서|생산자|\bproducer\b|(?:토픽|메시지|이벤트).{0,20}(?:발행|발송|게시)/iu],
  ["스토어 출시", /(?:스토어|구글\s*플레이).{0,18}(?:출시|등록|배포|게시)/u,
    /(?:스토어|구글\s*플레이).{0,18}(?:출시|등록|배포|게시)(?:하|했|해|를?\s*완료)/u],
  ["서버 렌더링", /서버\s*(?:사이드\s*)?렌더링|\bSSR\b/iu,
    /(?:서버\s*(?:사이드\s*)?렌더링|\bSSR\b).{0,18}(?:적용|구현|도입|구성|전환)|서버에서.{0,14}렌더링(?:했|해|하[고였여])/iu],
  ["데이터 모델 설계", /(?:데이터\s*모델|데이터베이스|테이블|스키마|컬렉션)(?:을|를)?\s*(?:직접\s*)?설계|데이터\s*모델링/u,
    /(?:데이터\s*모델|데이터베이스|테이블|스키마|컬렉션|외래\s*키).{0,36}(?:설계|모델링)(?:했|해|하[고였여]|을?\s*완료)/u],
  ["마이그레이션", /마이그레이션|(?:으로|로)\s*전환|\bmigration\b/iu,
    /(?:마이그레이션|전환|이관)(?:을|를)?\s*(?:해|했|하[고였여]|완료)|(?:으로|로)\s*(?:옮겼|변환했)|\bmigrated\b/iu],
  ["데이터 전처리", /전처리|데이터\s*정제|data\s+cleaning/iu,
    /(?:전처리|정제|정규화)(?:를)?\s*(?:하|해|했|완료)|(?:중복|결측|이상치).{0,16}(?:제거|보정|삭제|대체)/u],
  ["인프라 구성", /인프라(?:를)?\s*(?:구성|구축|프로비저닝)|프로비저닝/u,
    /(?:인프라|서브넷|네트워크|인스턴스|\bVPC\b|리소스|가상\s*머신).{0,44}(?:프로비저닝|구성|구축|생성|적용)(?:하|했|해|완료)/iu],
  ["구축", /구축/u,
    /(?:구축|구현|개발|구성|설정)(?:을|를)?\s*(?:해|했|하[고였여]|완료|및|후|·)|(?:워크플로|파이프라인|DAG)(?:을|를)?\s*작성(?:했|해|하[고였여])/iu],
  ["백업 자동화", /백업.{0,14}자동화|자동(?:으로)?\s*백업/u,
    /백업.{0,24}(?:자동화|자동\s*실행|예약|스케줄링)(?:를|을)?\s*(?:해|했|하|완료|설정|구성)|자동(?:으로)?\s*백업(?:하|했|해)/u],
  ["검색 품질 평가", /검색\s*(?:결과|품질).{0,16}평가/u,
    /(?:검색|순위|정밀도|재현율).{0,44}(?:평가|측정)(?:했|해|하[고였여]|완료)/u],
  ["개발·구현", /개발(?!자)|구현|\b(?:develop(?:ment|ing)|implementation)\b/iu,
    /(?:개발|구현|구축|자동화|제작|빌드)\s*(?:해|했(?!는지)|하[고였여]|함|완료|및|으로)|(?<!테스트\s)(?:코드|핸들러|엔드포인트|미들웨어|라우트)(?:를|을)?\s*.{0,12}작성\s*(?:해|했|하[고였여]|함|완료)|만들었|\b(?:built|developed|implemented)\b/iu],
  ["REST API", /\bREST(?:ful)?\s*API\b/iu, /\bREST(?:ful)?\b.{0,24}(?:API|엔드포인트|컨트롤러)/iu],
  ["Dockerfile 작성", /\bDockerfile\b.{0,12}작성/iu, /\bDockerfile\b(?:을|를)?\s*(?:직접\s*)?작성(?:하|해|했)/iu],
  ["데이터 바인딩", /데이터\s*바인딩/u, /바인딩(?:하|해|했|을\s*구현)/u],
  ["백업 복구", /백업.{0,12}(?:복구|복원)|(?:복구|복원).{0,12}백업/u,
    /(?:백업|스냅샷|덤프).{0,35}(?:복구|복원)(?:하|해|했|을\s*(?:테스트|검증))/u],
  ["복제 구성", /복제\s*(?:구성|설정)|레플리카\s*셋|\breplica\s+set\b/iu,
    /(?:복제|레플리카\s*셋|\breplica\s+set\b).{0,20}(?:구성|설정|구축|도입)(?:했|하|해)/iu],
  ["구·신 버전 검증", /(?:구\s*[·/]\s*신|이전.{0,12}(?:신규|최신|새))\s*버전/u,
    /(?:구\s*[·/]\s*신|이전.{0,12}(?:신규|최신|새))\s*버전.{0,35}(?:검증|확인|테스트)/u],
  ["검색 결과 기반 응답", /검색\s*[·/]\s*(?:응답|답변)/u, /검색\s*결과.{0,30}(?:응답|답변)/u],
  ["키워드·벡터 검색 결합", /(?:키워드.{0,20}벡터|벡터.{0,20}키워드).{0,24}(?:결합|융합|통합)/u,
    /(?:키워드.{0,24}벡터|벡터.{0,24}키워드).{0,26}(?:합쳤|결합|융합|통합)/u],
  ["정답 문서 기반 검색 평가", /정답\s*문서.{0,30}평가/u, /정답\s*문서.{0,48}(?:재현율|정밀도|검색\s*결과).{0,20}(?:측정|평가|계산)/u],
  ["재사용", /재사용/u, /재사용|공통|공용/u],
  ["접근성", /접근성/u, /접근성|키보드\s*(?:탐색|이동)|스크린\s*리더/u],
  ["필수 입력 검증", /필수\s*(?:필드|입력|값)|필드\s*누락/u,
    /(?:필수\s*(?:필드|입력|값)|필드\s*누락).{0,24}(?:검증|오류|메시지|거절|확인)|(?:검증|검사).{0,18}(?:필수\s*(?:입력|값|필드)|필드\s*누락)/u],
  ["포커스 복귀", /포커스.{0,12}(?:복귀|복원|돌려)|(?:복귀|복원).{0,12}포커스|\bfocus restor/iu,
    /포커스(?:를|가)?\s*(?:복귀|복원|돌려|되돌)|(?:복귀|복원).{0,12}포커스|restor\w*\s+(?:the\s+)?focus/iu],
  ["UI 구현", /(?:\bui\b|사용자\s*인터페이스|화면).{0,24}(?:구현|개발|설계|컴포넌트)|(?:구현|개발|설계).{0,12}(?:\bui\b|화면)/iu, /\bui\b|사용자\s*인터페이스|화면|폼\s*컴포넌트|대시보드/iu],
  ["화면 진행률 갱신", /(?:화면|\bui\b|프로그레스\s*바).{0,36}진행률.{0,12}(?:갱신|표시|반영)|진행률.{0,20}(?:화면|\bui\b|프로그레스\s*바)/iu,
    /진행률(?:을|이)?\s*.{0,18}(?:화면|\bui\b|프로그레스\s*바|위젯).{0,18}(?:갱신|표시|반영|바인딩)|(?:화면|\bui\b|프로그레스\s*바).{0,30}진행률.{0,18}(?:갱신|표시|반영|바인딩)/iu],
  ["응답 전 화면 갱신", /낙관적\s*업데이트|\boptimistic\s+update/iu,
    /낙관적\s*업데이트.{0,18}(?:구현|적용)|응답.{0,12}(?:받기\s*전|이전|전에).{0,24}(?:갱신|변경|삭제|표시)|\boptimistic\s+updates?\b/iu],
  ["실패 시 롤백", /롤백|실패.{0,20}(?:되돌|복원)|\broll\s*back\b/iu,
    /롤백\s*(?:했|하[고였며여도록]|함)|실패.{0,35}(?:되돌|복원)|\brolled\s+back\b/iu],
  ["검증 결과에 따른 명령 활성화", /(?:입력\s*검증|유효성\s*검사).{0,28}(?:활성화|비활성화)|\bCanExecute\b/iu,
    /\bCanExecute\b.{0,32}(?:유효성|검증|활성화)|(?:입력\s*검증|유효성\s*검사).{0,30}(?:명령|버튼).{0,16}(?:활성화|비활성화)/iu],
  ["운영 서비스 적용", /상용|실서비스|운영\s*(?:서비스|환경|Kubernetes|클러스터)|프로덕션|production/iu,
    /(?:상용|운영|실제)\s*서비스|실서비스|운영\s*(?:환경|Kubernetes|클러스터)|(?:서비스|프로덕션).{0,16}(?:적용|운영|배포)|\bproduction\b/iu],
  ["운영·유지보수", /운영(?!\s*(?:서비스|환경|Kubernetes|클러스터))|유지보수/iu,
    /(?:운영|유지보수)(?:을|를)?\s*(?:했|하[고였며여]|함|담당|완료)|운영\s*당번|관측|모니터링|로그\s*알람|이벤트\s*(?:알림|트리거).{0,30}(?:실행|호출)|\b(?:operated|maintained)\b/iu],
  ["롤링 업데이트", /롤링\s*(?:업데이트|배포)|rolling\s+(?:update|deployment)/iu,
    /롤링\s*(?:업데이트|배포)|순차\s*교체|한\s*(?:개|대)씩\s*교체|rolling\s+(?:update|deployment)/iu],
  ["실행 계획 분석", /실행\s*계획/u, /실행\s*계획.{0,12}(?:분석|확인|검토)|\bexplain\s+analyze\b/iu],
  ["인덱스·쿼리 튜닝", /(?:쿼리|인덱스).{0,21}(?:튜닝|개선|조정)|(?:튜닝|개선).{0,16}(?:쿼리|인덱스)/u, /튜닝(?:을)?\s*(?:했|해|하[고였여]|완료|으로)|인덱스.{0,12}(?:조정|개선|추가|재설계)|(?:쿼리|인덱스).{0,22}(?:지연|응답\s*시간).{0,22}(?:감소|단축|낮췄)/u],
  ["쿼리 조인", /조인|\bjoin\b/iu, /조인\s*(?:해|했|하[고였여]|함|을\s*(?:사용|적용|구현|작성))|(?:조인|\bjoin\b).{0,24}(?:쿼리|구문)(?:를|을)?\s*(?:작성|구현)\s*(?:해|했|하[고였여]|함|완료)|\bjoined\b/iu],
  ["집계", /집계|\baggregation\b|\bgroup\s+by\b/iu,
    /집계(?:를|을)?\s*(?:해|했|하[고였며여]|함|완료)|집계\s*갱신.{0,20}트랜잭션.{0,12}처리|집계(?:하는|할)\s*(?:SQL|쿼리|질의)(?:를|을)?\s*작성|(?:일별|주별|월별|연도별).{0,28}계산하는\s*(?:SQL|쿼리)(?:를|을)?\s*작성|\bgroup\s+by\b|\b(?:sum|count|avg)\s*\(/iu],
  ["가입 코호트", /코호트|가입\s*주차|\bcohort\b/iu, /코호트|가입.{0,14}(?:주차|주\s*단위)|\bcohort\b/iu],
  ["재방문율 산출", /재방문율|리텐션|\bretention\b/iu,
    /(?:재방문율|리텐션|\bretention\b).{0,14}(?:산출|계산|집계|구했)|(?:방문|재방문).{0,20}(?:가입자|사용자).{0,20}(?:나눴|나누어|나누었)/iu],
  ["일괄 조회", /n\s*\+\s*1|(?:배치|일괄)\s*(?:조회|로딩)|\bDataLoader\b/iu,
    /(?:배치|일괄)\s*(?:조회|로딩).{0,18}(?:적용|구현|추가)|(?:한\s*번|단일\s*(?:SQL|쿼리))의?\s*(?:SQL|쿼리)?(?:로)?\s*조회|\bDataLoader\b.{0,20}(?:적용|사용|도입|에\s*넘기)|(?:한\s*번|단일).{0,10}일괄.{0,10}조회/iu],
  ["스키마 호환성 검사", /스키마.{0,32}호환성|스키마.{0,32}(?:기존\s*클라이언트|호환성).{0,16}(?:깨지|차단|검사)|\bbreaking\s+changes?\b/iu,
    /스키마.{0,34}호환성.{0,15}(?:검사|차단|깨지|비교)|이전\s*스키마.{0,24}(?:비교|대조).{0,24}(?:호환|차단|변경)|\bbreaking\s+changes?\b.{0,18}(?:검사|차단|detect|block)/iu],
  ["의존 작업 중단", /(?:후속|의존).{0,20}(?:중단|차단|막|실행되지|진행되지)|(?:실행|진행).{0,8}않도록/iu,
    /(?:후속|의존).{0,30}(?:중단|차단|막았|실행되지|건너뛰)|(?:실행|진행).{0,8}막았/iu],
  ["프로파일링", /프로파일링|프로파일러|\bprofil(?:ing|er)\b/iu, /프로파일링\s*(?:해|했|하[고였며여]|함|완료|으로)|프로파일러로.{0,18}(?:측정|추적|분석)|\bprofiled\b|flame\s*graph(?:를|를\s*직접)?\s*(?:분석|비교)/iu],
  ["지연 시간 측정·개선", /응답\s*(?:지연|시간)|지연\s*시간|\blatency\b|\bp(?:90|95|99)\b/iu, /(?:응답\s*(?:지연|시간)|지연(?:\s*시간)?|\blatency\b|\bp(?:90|95|99)\b).{0,25}(?:측정|감소|단축|낮췄|줄였|\d+\s*(?:ms|초))/iu],
  ["이미지 빌드", /(?:docker|도커|이미지|컨테이너).{0,18}(?:빌드|만들|생성|제작|\bbuild\b)/iu,
    /빌드\s*(?:해|했|하[고였며여]|함|완료|한\s*(?:뒤|후)|[·/]\s*배포\s*자동화)|빌드로.{0,20}이미지.{0,22}(?:줄였|절감|단축)|이미지.{0,12}(?:만들었|생성(?:해|했|하[고였며여]))|\bbuilt\b.{0,20}\bimages?\b/iu],
  ["배포", /배포(?!\s*장애)|\bdeploy(?:ment|ing)?\b/iu, /배포(?:해|했|하|함|완료|,|·)|배포(?:를|을)?\s*자동화|\bdeployed\b/iu],
  ["배포 자동화", /배포(?:를|을)?\s*자동화|자동(?:으로)?\s*배포|\b(?:automated|continuous)\s+deploy(?:ment|ments|ing)?\b/iu,
    /배포(?:를|을)?\s*자동화\s*(?:해|했|하[고였며여]|함|완료)|자동(?:으로)?\s*배포\s*(?:해|했|하[고였며여]|함|완료)|\bautomated\s+(?:image\s+)?deployments?\b/iu],
  ["백엔드", /백엔드|\bback[- ]?end\b/iu, /백엔드|\bback[- ]?end\b|서버|인증\s*모듈|(?:조회|내부|인증)\s*API|\b(?:nestjs|flask|fastapi|django)\b.{0,20}API|\bAPI\b.{0,18}\b(?:nestjs|flask|fastapi|django)\b/iu],
  ["이벤트 스트리밍", /스트리밍|\bstreaming\b/iu,
    /스트리밍\s*(?:해|했|하[고였며여도록]|함)|(?:이벤트|업데이트|상태).{0,12}(?:스트림으로|실시간으로)\s*(?:전송|보냈)|(?:파일|데이터).{0,16}스트림(?:\s*방식)?으로\s*전송|\bstreamingresponse\b.{0,42}(?:전송|반환|보냈)|\bstreamed\b/iu],
  ["요청 취소 처리", /요청\s*취소.{0,30}(?:종료|중단|정리)/u,
    /취소\s*토큰.{0,24}(?:전달|연결).{0,30}(?:끊|해제|취소).{0,25}(?:종료|중단).{0,20}(?:검증|확인)/u],
  ["검색 API", /검색\s*(?:API|엔드포인트)|\bsearch\s+(?:API|endpoint)\b/iu,
    /검색\s*(?:API|엔드포인트|라우트)(?:를|을)?\s*(?:직접\s*)?(?:구현|개발|제작)|(?:built|implemented|developed).{0,24}\bsearch\s+(?:API|endpoint)\b/iu],
  ["커서 페이지네이션", /(?:커서|\b(?:cursor|keyset)\b).{0,28}(?:페이지|목록\s*조회|pagination)|(?:페이지네이션|pagination).{0,24}(?:커서|\b(?:cursor|keyset)\b)/iu,
    /커서.{0,16}(?:페이지|목록\s*조회)|다음\s*페이지\s*커서.{0,16}(?:생성|적용|반환)|(?:마지막|직전).{0,18}(?:ID|키|정렬\s*값).{0,24}(?:다음\s*페이지|next[_-]?cursor)|\b(?:keyset|cursor(?:[- ]based)?)\s+pagination\b|\bnext[_-]?cursor\b.{0,28}(?:페이지|반환|넘기|return)/iu],
  ["연결 종료 시 정리", /(?:웹\s*소켓|\bwebsocket\b).{0,32}(?:종료|끊|해제|disconnect|close).{0,32}(?:정리|삭제|제거|해제|반환|cleanup|releas)|\bdisconnect\b.{0,16}\bcleanup\b/iu,
    /(?:종료|끊기|끊겼|끊어|해제|disconnect|onclose).{0,42}(?:세션|연결|구독|룸|리소스|자원|소켓|레지스트리|목록).{0,20}(?:정리|삭제|제거|해제|반환|닫)|(?:removed|released|cleaned up).{0,40}(?:on|after)\s+disconnect/iu],
  ["인증 API", /인증\s*(?:API|엔드포인트)|\bauthentication\s+(?:API|endpoint)\b/iu,
    /인증\s*(?:API|엔드포인트|라우트)(?:를|을)?\s*(?:직접\s*)?(?:구현|개발|제작)|(?:built|implemented|developed).{0,24}\bauthentication\s+(?:API|endpoint)\b/iu],
  ["로그인 흐름", /로그인|\blogin\b/iu, /로그인|\blogin\b|authorization\s+code\s+콜백/iu],
  ["PKCE", /\bPKCE\b|\bproof key for code exchange\b|\bcode[_ ](?:challenge|verifier)\b/iu,
    /\bPKCE\b(?:를|을)?\s*(?:적용|추가|사용|구현|활성화|설정)|\b(?:with|enabled|implemented)\s+PKCE\b|\bcode[_ ]challenge\b.{0,60}\bcode[_ ]verifier\b|\bcode[_ ]verifier\b.{0,60}\bcode[_ ]challenge\b/iu],
  ["토큰 검증", /토큰\s*검증/u, /토큰\s*검증|JWT\s*서명|(?:서명|만료).{0,5}검증/iu],
  ["서명 검증", /(?:서명|signature).{0,22}(?:검증|validat|verif)|(?:검증|validat|verif).{0,22}(?:서명|signature)/iu,
    /(?:서명|signature).{0,22}(?:검증|확인|비교|validat|verif)|(?:검증|validat|verif).{0,22}(?:서명|signature)/iu],
  ["만료 검증", /(?:만료|expir(?:ation|y)).{0,22}(?:검증|validat|verif)|(?:검증|validat|verif).{0,22}(?:만료|expir(?:ation|y))/iu,
    /(?:만료|expir(?:ation|y)).{0,22}(?:검증|확인|차단|거절|거부|validat|verif)|(?:검증|validat|verif).{0,22}(?:만료|expir(?:ation|y))/iu],
  ["토큰 갱신", /(?:토큰|token).{0,16}(?:갱신|재발급|회전)|(?:갱신|재발급)\s*(?:토큰|token)|\brefresh\s+tokens?\b/iu,
    /(?:토큰|token).{0,24}(?:갱신|재발급|회전)\s*(?:해|했|하[고였며여]|함|완료|처리를?\s*(?:추가|구현))|\brefreshed\b.{0,16}\btokens?\b/iu],
  ["접근 권한 검사", /권한.{0,10}(?:검사|검증|확인|제어|체크)|접근(?:을)?\s*(?:제어|통제|권한)|인가(?:를|와|과)?\s*(?:검사|검증|체크|정책|로직|구현|처리|경험)|\b(?:rbac|authorization checks?|access controls?)\b/iu,
    /(?:권한|스코프|\bscope\b)(?:을|를)?\s*(?:검사|검증|체크|대조|제한)|접근(?:을)?\s*(?:제어|통제|차단|거절)|인가\s*(?:정책|로직|미들웨어)를?\s*(?:구현|적용|추가)|(?:implemented|enforced|checked).{0,20}\b(?:rbac|authorization checks?|access controls?)\b/iu],
  ["사전 서명 직접 업로드", /(?:사전\s*서명|미리\s*서명|\bpre[- ]?signed\b).{0,65}(?:업로드|\bupload\b)|(?:업로드|\bupload\b).{0,40}(?:사전\s*서명|미리\s*서명|\bpre[- ]?signed\b)/iu,
    /(?:사전\s*서명|미리\s*서명|\bpre[- ]?signed\b).{0,28}(?:\bPUT\b|\bPOST\b|\bPutObject\b|(?:브라우저|클라이언트).{0,28}(?:업로드|버킷))|(?:브라우저|클라이언트).{0,36}(?:업로드|\bPUT\b).{0,28}(?:사전\s*서명|\bpre[- ]?signed\b)|\bpre[- ]?signed\s+(?:upload|put)\b/iu],
  ["파일 업로드 후처리", /업로드.{0,8}후처리|업로드.{0,15}비동기\s*처리/u, /업로드.{0,60}(?:후처리|비동기|(?:추출|변환|처리)(?:하|했|을|를|하도록))/u],
  ["업로드 이벤트 연동", /업로드\s*이벤트|객체\s*생성\s*이벤트|\bObjectCreated\b/iu,
    /업로드.{0,22}(?:이벤트|알림|트리거).{0,25}(?:호출|실행|시작|연결했)|(?:이벤트\s*알림|이벤트\s*트리거).{0,30}(?:업로드|파일).{0,24}(?:호출|실행|시작)|\bObjectCreated\b.{0,25}(?:호출|실행|시작)/iu],
  ["비동기 흐름", /비동기/u, /비동기|이벤트\s*(?:알림|트리거).{0,25}(?:실행|호출)/u],
  ["캐시 적용", /캐시.{0,14}(?:적용|구현|구성|설계)|캐싱/u, /캐시.{0,16}(?:적용|구현|구성|설계|추가)\s*(?:해|했|하[고였며여]|함|완료)|캐싱(?:했|해|하[고였여])|저장.{0,16}(?:같은|동일).{0,8}요청.{0,20}(?:DB|데이터베이스)\s*조회\s*없이.{0,20}반환/iu],
  ["세션 저장", /세션\s*(?:저장(?:소)?|보관|스토어)|\bsession\s+stor(?:e|age)\b/iu,
    /세션(?:을|를)?\s*(?:저장(?:소)?|보관|스토어)|\bsession\s+stor(?:e|age)\b/iu],
  ["테넌트 범위 유일성", /(?:테넌트|\btenant(?:_id)?\b).{0,36}(?:복합|유일|유니크|중복\s*방지|\bunique(?:ness)?\b)|(?:복합|유일|유니크|\bunique(?:ness)?\b).{0,28}(?:테넌트|\btenant(?:_id)?\b)/iu,
    /(?:테넌트|\btenant(?:_id)?\b).{0,40}(?:복합\s*(?:유일|유니크|\bunique\b)|(?:키|ID|함께|묶어).{0,20}(?:제약|유일|유니크|\bunique\b))|\bunique\s*\(\s*tenant_id\b|(?:테넌트|tenant).{0,16}(?:내에서만|별로).{0,22}(?:중복을\s*(?:방지|막)|유일)/iu],
  ["테넌트별 요청 제한", /(?:테넌트|\btenant(?:_id)?\b).{0,34}(?:(?:요청|호출량|호출\s*횟수).{0,12}(?:제한|한도)|속도\s*제한|\brate[- ]?limit\w*)|(?:요청\s*제한|\brate[- ]?limit\w*).{0,24}(?:테넌트|\btenant(?:_id)?\b)/iu,
    /(?:테넌트|\btenant(?:_id)?\b).{0,34}(?:(?:요청|호출량|호출\s*횟수).{0,14}(?:제한|한도|차단)|속도\s*제한|\brate[- ]?limit\w*|\b429\b)|(?:요청\s*제한|\brate[- ]?limit\w*).{0,24}(?:테넌트별|\bper[- ]tenant\b|\btenant_id\b)/iu],
  ["만료 정책", /만료/u, /만료|\bttl\b/iu],
  ["무효화 정책", /무효화/u, /무효화|(?:캐시|키).{0,12}삭제/u],
  ["장애 대응", /장애\s*대응|빌드\s*실패/u, /장애\s*(?:대응|해결|복구)|(?:장애|실패|오류).{0,35}(?:복구|해결)/u],
  ["장애 복구", /장애.{0,24}복구/u,
    /장애.{0,40}복구(?:했|하였|하고|해(?!야)|를?\s*(?:완료|수행|담당)(?:했|하였))/u],
  ["재실행·재시작", /재실행|재시작/u, /재실행|재시작|체크포인트|(?:재)?시도\s*설정/u],
  ["재처리", /재처리|리플레이|\b(?:reprocess(?:ing)?|replay)\b/iu,
    /(?:재처리|리플레이)(?:를)?\s*(?:(?:해|했|하[고였며여]|함|완료)|(?:구현|자동화|설계)\s*(?:해|했|하[고였며여]|함|완료))|(?:일자|날짜).{0,20}다시\s*(?:계산|적재|처리)하도록.{0,38}\bDAG\b.{0,24}작성|\b(?:reprocessed|replayed)\b|(?:implemented|automated).{0,18}\b(?:reprocessing|replay)\b/iu],
  ["드라이버 구현", /(?:드라이버|drivers?).{0,14}(?:개발|구현|제작|작성)|(?:develop(?:ment|ing)|implement(?:ation|ing)).{0,18}\bdrivers?\b/iu,
    /드라이버(?:\s*(?:모듈|코드))?(?:를|을)?\s*(?:직접\s*)?(?:개발|구현|제작|작성)\s*(?:해|했|하[고였며여]|함|완료)|(?:built|implemented|developed).{0,26}\bdrivers?\b(?!\s+(?:api|client|adapter|consumer|wrapper))/iu],
  ["P/Invoke 네이티브 호출", /\b(?:p\/invoke|pinvoke|dllimport|libraryimport)\b/iu,
    /\b(?:p\/invoke|pinvoke|dllimport|libraryimport)\b.{0,42}(?:호출|연동|선언|바인딩|\binvok\w*|\bcall\w*)|(?:호출|연동|선언|바인딩|\bcall\w*).{0,24}\b(?:p\/invoke|pinvoke|dllimport|libraryimport)\b/iu],
  ["데이터 파이프라인", /데이터(?:\s*수집)?\s*파이프라인|\betl\b/iu, /데이터(?:\s*수집)?\s*파이프라인|\betl\b|(?:수집|정제|가져와).{0,28}적재/iu],
  ["선행 태스크 성공 조건", /(?:선행|상위|다른\s*DAG|업스트림|upstream).{0,24}(?:성공|success).{0,28}(?:후속|하위|다운스트림|downstream)|\ball_success\b|(?:후속|하위|다운스트림|downstream).{0,35}(?:선행|상위|업스트림|upstream).{0,18}(?:성공|success)/iu,
    /\ball_success\b|(?:선행|상위|다른\s*DAG|업스트림|upstream).{0,22}(?:성공(?:해야|한\s*(?:뒤|후|경우|때)|이\s*확인돼야|\s*시(?:에만)?)|succeeded).{0,34}(?:후속|하위|다운스트림|downstream).{0,20}(?:실행|시작|진행)|(?:후속|하위|다운스트림).{0,26}(?:선행|상위|업스트림).{0,22}성공.{0,18}(?:실행|시작|진행)/iu],
  ["CronJob 동시 실행 정책", /\bconcurrencyPolicy\b|(?:\bcronjob\b|크론\s*잡).{0,30}(?:동시\s*실행|동시성|중복\s*실행|concurren)/iu,
    /\bconcurrencyPolicy\b.{0,20}(?:\b(?:forbid|replace|allow)\b|설정|지정|구성)|(?:\bcronjob\b|크론\s*잡).{0,34}(?:동시|중복|겹치).{0,16}(?:막았|방지|금지|실행하지|실행되지)|(?:이전|기존|실행\s*중인).{0,20}(?:작업|잡).{0,30}(?:새|다음).{0,18}(?:건너뛰|시작하지|차단)/iu],
  ["Lambda 동시 실행 상한", /\b(?:reserved concurrency|ReservedConcurrentExecutions)\b|예약\s*동시(?:성|\s*실행)|(?:\bLambda\b|람다\s*함수).{0,40}(?:최대\s*동시|동시.{0,14}(?:한도|상한|제한|최대))/iu,
    /\b(?:reserved concurrency|ReservedConcurrentExecutions|PutFunctionConcurrency)\b.{0,24}(?:설정|지정|적용|제한|[=:]\s*\d)|\b(?:set|configured)\b.{0,20}\breserved concurrency\b|예약\s*동시(?:성|\s*실행).{0,20}(?:설정|지정|적용|제한)|(?:최대\s*동시|동시.{0,16}(?:최대|상한|한도|제한)).{0,30}(?:설정|지정|적용|제한|차단|까지만)/iu],
  ["동일 트랜잭션", /(?<![가-힣])(?:한|같은|동일한?|단일|하나의)\s*(?:DB\s*)?트랜잭션|\b(?:same|single|one)\s+(?:database\s+)?transaction\b/iu,
    /(?<![가-힣])(?:한|같은|동일한?|단일|하나의)\s*(?:DB\s*)?트랜잭션.{0,42}(?:저장|기록|삽입|갱신|커밋|묶(?:었|어|도록)|처리(?:해|했|하고|하도록))|(?:저장|기록|삽입|갱신|커밋|변경).{0,24}(?<![가-힣])(?:같은|동일한?|단일|하나의)\s*(?:DB\s*)?트랜잭션|\b(?:wrote|stored|saved|committed|inserted|updated)\b.{0,55}\b(?:same|single|one)\s+(?:database\s+)?transaction\b/iu],
  ["트랜잭셔널 아웃박스", /(?:트랜잭셔널|트랜잭션)\s*(?:아웃\s*박스|\boutbox\b)|\btransactional\s+outbox\b/iu,
    /(?:트랜잭셔널\s*아웃\s*박스|\btransactional\s+outbox\b).{0,25}(?:구현|적용|도입|저장|기록|\bpattern\b)|(?:같은|동일한|하나의)\s*(?:DB\s*)?트랜잭션.{0,35}(?:아웃\s*박스|\boutbox\b).{0,24}(?:저장|기록|추가|적재)|아웃\s*박스.{0,20}(?:생성|기록|추가).{0,20}트랜잭션으로\s*묶었|\boutbox\b.{0,45}\b(?:same|single)\s+(?:database\s+)?transaction\b/iu],
  ["시점 기준 유효 가격", /(?:시점|시각|일시|시기|주문일|거래일|(?:발생|거래|주문)\s*시간).{0,32}(?:유효\s*가격|가격\s*이력|당시\s*가격)|(?:유효\s*가격|가격\s*이력).{0,36}(?:시점|시각|주문일|거래일)|\b(?:as[- ]of|temporal)\b.{0,26}(?:\bprice\w*\b|\bjoin\b)/iu,
    /(?:시점|시각|일시|주문일|거래일|(?:발생|거래|주문)\s*시간).{0,32}(?:유효\s*(?:시작|종료|구간|기간)|적용\s*(?:시작|종료|구간|기간)|valid_(?:from|to)).{0,28}(?:가격|조인|\bjoin\b)|(?:시점|시각|일시|주문일|거래일).{0,24}(?:기준|이전|이하|당시).{0,18}(?:가격|단가)|\b(?:asof|as[- ]of|temporal)\s+join\b.{0,45}\bpric\w*\b/iu],
  ["DB 연결을 반영하는 준비 상태 검사", /(?:readiness(?:\s*probe)?|준비\s*상태).{0,45}(?:postgre(?:sql|s)|데이터베이스|\bdb\b)|(?:postgre(?:sql|s)|데이터베이스|\bdb\b).{0,45}(?:readiness(?:\s*probe)?|준비\s*상태)/iu,
    /(?:readiness(?:\s*probe)?|준비\s*상태).{0,18}(?:postgre(?:sql|s)|데이터베이스|\bdb\b).{0,28}(?:연결|접속|\bconnection\b).{0,24}(?:실패|성공|검사|확인|반영|점검|\b503\b|\bfail\w*\b)|(?:postgre(?:sql|s)|데이터베이스|\bdb\b).{0,22}(?:연결|접속|\bconnection\b).{0,24}(?:실패|성공|검사|확인|점검|\bfail\w*\b).{0,22}(?:readiness(?:\s*probe)?|준비\s*상태)/iu],
  ["프레임워크·모듈 구조", /모듈\s*구조|네트워크\s*계층/u, /모듈\s*구조|네트워크\s*계층/u],
  ["메시지 순서", /순서|순차\s*(?:처리|배송)|\bordering\b/iu,
    /순서(?:를|가)?\s*(?:보장|유지|보존|보호)|순차\s*(?:처리|배송)|\border(?:ing)?\b.{0,18}\b(?:preserved|guaranteed)\b/iu],
  ["중복 방지", /중복.{0,12}(?:제거|방지|처리|되지\s*않)|멱등|\bdedup(?:lication|licat(?:e|ing))?\b/iu,
    /중복.{0,16}(?:제거|방지|막았)|멱등(?:성)?(?:\s*키)?\s*(?:적용|사용|도입)|(?:이미\s*처리한|이미\s*처리된|같은\s*(?:ID|키)).{0,42}(?:건너뛰|중복|다시.{0,14}않도록)|(?:이벤트|메시지)\s*ID.{0,12}유일성\s*제약.{0,28}트랜잭션|(?:행|레코드).{0,9}잠근\s*트랜잭션.{0,30}재확인|\bdeduplicated\b/iu],
  ["보안 검사 자동화", /(?:보안|취약점|시크릿|비밀|의존성).{0,24}(?:검사|스캔|점검|탐지).{0,18}(?:자동|워크플로|CI)|(?:자동|워크플로|CI).{0,22}(?:보안|취약점|시크릿|비밀).{0,15}(?:검사|스캔|점검|탐지)/iu,
    /(?:보안|취약점|시크릿|비밀|의존성).{0,17}(?:검사|스캔|점검|탐지)(?:를|을)?\s*(?:자동화|자동\s*실행|실행하도록\s*(?:CI|워크플로))|(?:보안|취약점|시크릿|비밀|의존성)(?:을|를)?\s*자동(?:으로)?\s*(?:검사|스캔|점검|탐지)|\bautomated\s+(?:vulnerability|secret|security|dependency)\s+scans?\b/iu],
  ["푸시 트리거", /푸시\s*(?:마다|이벤트|시)|\bpush\s*(?:이벤트|트리거)|on\s*:\s*push\b/iu,
    /(?:푸시\s*(?:마다|이벤트|시)|\bpush\s*(?:이벤트|트리거)).{0,32}(?:실행|연결|설정|자동)|on\s*:\s*push\b/iu],
  ["모델 학습", /모델을?\s*(?:직접\s*)?학습/u, /모델을?\s*(?:직접\s*)?학습(?:했|해|하[고였여]|한\s*(?:뒤|후)|시켰|시켜|을\s*완료)/u],
  ["모델 서빙", /서빙/u, /서빙/u],
  ["테스트", /테스트|\btests?(?:ing)?\b/iu, /테스트|시험|\btests?(?:ing|ed)?\b/iu],
  ["CI 연동", /\bCI\b(?:에|와)?\s*(?:통합|연동|연결)/iu,
    /\bCI\b(?:에|와)?\s*(?:통합|연동|연결)(?:했|해|하였)|(?:CI|워크플로).{0,28}테스트.{0,12}실행(?:하도록|되도록).{0,15}(?:구성|설정)했/iu],
  ["회귀", /회귀\s*테스트/u, /회귀\s*테스트.{0,20}(?:수행|실행)|(?:기존|이전)\s*테스트.{0,20}(?:다시|재)\s*실행/u],
  ["배포 전", /(?:릴리스|배포)\s*전.{0,18}테스트/u, /(?:릴리스|배포)(?:하기)?\s*전.{0,60}테스트/u],
  ["배치 자동화", /배치\s*(?:작업)?\s*자동화/u,
    /(?:배치|\bDAG\b).{0,48}자동(?:화|으로).{0,40}(?:했|하였|개발|배포|설정)|(?:배치|\bDAG\b).{0,30}매(?:일|주|월).{0,36}실행하도록/iu],
  ["테스트 자동화", /테스트(?:를)?\s*자동화|자동화\s*테스트/u,
    /테스트(?:를)?\s*자동화(?:했|하[고였여]|해|를?\s*완료)|자동화\s*테스트(?:를)?.{0,20}(?:작성|구현|개발)(?:했|하[고였여]|해)|(?:마다|자동으로|자동\s*실행).{0,32}테스트.{0,10}실행(?:하도록|되도록).{0,40}(?:작성|구성|구축|설정)(?:했|하였)|\bautomated\s+(?:unit\s+)?tests?\b/iu],
  ["타임아웃 검증", /(?:타임\s*아웃|\btimeout\b).{0,28}(?:검증|테스트|시험)/iu,
    /(?:타임\s*아웃|\btimeout\b).{0,32}(?:검증|테스트|시험)|(?:검증|테스트|시험).{0,28}(?:타임\s*아웃|\btimeout\b)/iu],
  ["협업", /협업|커뮤니케이션|의사소통/u, /협업|커뮤니케이션|의사소통|코드\s*리뷰/u],
  ["성능 개선", /성능.{0,12}(?:개선|향상|최적화)|(?:개선|최적화).{0,12}성능|최적화|병목.{0,12}(?:해결|개선)|performance optimization/iu,
    /성능.{0,12}(?:개선|향상|최적화)|(?:최적화|튜닝)(?:해|했|하|함|으로)|(?:지연|(?:조회|처리|응답|실행)\s*시간|latency).{0,25}(?:감소|단축|낮췄|줄였)|처리량.{0,20}(?:증가|향상)|실행\s*계획.{0,12}분석.{0,28}인덱스.{0,15}(?:조정|추가|재설계)|\boptimized\b/iu],
];

const REVIEW_CONDITIONS = [
  ["경력 기간", /\d+\s*(?:년|개월)/u],
  ["수치 기준", /\d+(?:\.\d+)?\s*(?:%|퍼센트|건|초|ms)\s*(?:이상|이하|초과|미만)/iu],
  ["기술 버전", /(?:c\+\+|c#|python|pytorch|tensorflow|파이토치|텐서플로우?|react|\.net|닷넷|typescript|javascript|postgres(?:ql)?|redis|mysql|kafka|docker|spring(?:\s+(?:boot|batch|mvc))?|fastapi|node\.?js|vue|java|kotlin|swift(?:ui)?|airflow|kubernetes|k8s)\s*v?\d|\bv\d+(?:\.\d+)*\b|\d+(?:\.\d+)*\s*(?:버전|이상|이하|초과|미만|\+)|버전\s*(?:조건|범위|\d)/iu],
  ["본인 주도 범위", /리딩|리더|주도|총괄|(?:직접\s*)?책임진/u],
  ["특정 업무 범위", /대규모|대량|커널|\bkernel\b/iu],
];

const GENERIC_TERMS = new Set(["테스트", "협업", "성능"]);
const GENERAL_CONDITIONS = new Set(["개발·구현", "운영·유지보수", "백엔드", "배포", "성능 개선", "UI 구현", "테스트", "협업"]);
const GENERIC_SCOPE_WORDS = new Set(["프로젝트", "서비스", "애플리케이션", "시스템", "개발자", "요구사항", "프로그램", "워크플로", "연동한", "자동화", "유지보수", "엔드포인트", "클라이언트", "테스트", "기술력"]);

function scopeWords(text) {
  return (text.match(/[가-힣]{3,}/gu) ?? []).map(word => word.replace(/(?:에서는|에서|으로는|으로|에게|부터|까지|마다|보다|별로|에도|을|를|은|는|이|가|의)$/u, ""))
    .filter(word => word.length >= 3 && !GENERIC_SCOPE_WORDS.has(word));
}

function matchingTerms(terms) {
  const specific = terms.filter(term => !GENERIC_TERMS.has(term));
  return specific.length ? specific : terms;
}

// The second instrument starts its own predicate. With "A로 ... 개발하고
// B로 ... 구축했다", both clauses share tense and actor, never their objects.
const TASK_BREAK = /(?<=하고|했고|했으며)(?=\s+[a-zA-Z.#][\w.+#-]*(?:\s+[A-Z][\w.-]+)?(?:으로|로|에서)\s)/u;

function splitTasks(text) {
  const parts = [];
  for (const part of text.split(TASK_BREAK)) {
    if (!parts.length || requirementTerms(part).length) parts.push(part);
    else parts[parts.length - 1] += part;
  }
  return parts;
}

function partRanges(text) {
  const boundary = /(?:\r\n|[\r\n;]|[.!?]+(?=\s|$)|(?<!\d),(?!\d)|,(?=\s)|(?<!까)지만|않았고|하기\s*위해(?=\s)|언급했(?:고|으며)|(?:했고|했으며|하였고|하였으며)(?=\s*(?:저는|제가|본인이|동료|다른\s*팀|팀원|팀에서|다음|후속|그\s|해당\s))|(?:만들고|구현하고|개발하고|연결하고|적용하고)(?=\s*(?:별도|다른)\s))/gu;
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(boundary)) {
    if (match[0].startsWith("하기")) {
      // The subject of a purpose clause also governs the following action.
      const prefix = text.slice(start, match.index);
      if (TEAM_ACTION.test(prefix) || BLOCKED_ACTIONS.some(([, pattern]) => pattern.test(prefix))) continue;
    }
    if (match[0].startsWith(",")) {
      const preceding = text.slice(start, match.index);
      if (!DONE.test(preceding) && !/(?:이고|이며|없고|않고)\s*$/u.test(preceding)) continue;
    }
    const end = match.index + match[0].length;
    if (text.slice(start, end).trim()) parts.push([start, end]);
    start = end;
  }
  if (text.slice(start).trim()) parts.push([start, text.length]);
  if (!TASK_BREAK.test(text)) return parts;
  return parts.flatMap(([start, end]) => {
    const statement = text.slice(start, end);
    const tasks = splitTasks(statement);
    if (tasks.length === 1) return [[start, end]];
    const issue = actionIssue(statement);
    let offset = start;
    return tasks.map(task => {
      const from = offset;
      offset += task.length;
      return [from, offset, issue || actionIssue(task, true)];
    });
  });
}

function namedEndpoint(text) {
  const match = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[a-z0-9_{}/.-]+)/iu.exec(text);
  return match && `${match[1].toUpperCase()} ${match[2]}`;
}

function namedWork(text) {
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
  const names = [];
  const namedApp = /([가-힣]{2,})용\s+\.NET\s*앱|(?:동일(?:한)?|같은)\s+([가-힣]{2,})\s*앱/iu.exec(text);
  if (namedApp) names.push(`${namedApp[1] ?? namedApp[2]} 앱`);
  const namedProject = /([가-힣\w-]{3,})\s+프로젝트의\s+(UI\b|API\b|화면|서버|프런트엔드|백엔드)/iu.exec(text);
  if (namedProject && !/^(?:기존|새로운|다른|해당|같은|사내|개인|공통|테스트)$/u.test(namedProject[1])) {
    names.push(namedProject[0].toLowerCase());
  }
  for (let index = 2; index < tokens.length; index++) {
    const component = /^(캐시|파이프라인|모듈|서비스|작업|프로젝트|테이블|버킷|엔드포인트|컴포넌트|페이지)(?:를|을|에|의|는|에서|와|과)?$/u.exec(tokens[index]);
    if (!component) continue;
    const modifiers = tokens.slice(index - 2, index);
    if (modifiers.some(word => /^(?:이|그|해당|같은|관련|새로운|기존|다른|하나의|위의)$/u.test(word))) continue;
    names.push([...modifiers, component[1]].join(" "));
  }
  return names;
}

function indexEvidence(item, { cache, candidates }) {
  let literals = cache.get(item.text);
  if (!literals) {
    let previousEndpoint = null;
    literals = partRanges(item.text).map(([start, end, sharedIssue]) => {
      const text = item.text.slice(start, end);
      const issue = sharedIssue ?? actionIssue(text);
      const terms = termsIn(text).filter(term => !GENERIC_TERMS.has(term) || !/학습\s*목표/u.test(text));
      if (candidates.size) {
        for (const [token] of text.normalize("NFKC").matchAll(/[\w+#]+(?:[.-][\w+#]+)*/gu)) {
          const candidate = candidates.get(token.toLowerCase());
          if (candidate && !terms.includes(candidate)) terms.push(candidate);
        }
      }
      if (terms.includes("Spring Boot") && !terms.includes("Spring")) terms.push("Spring");
      if ((terms.includes("AWS S3") || terms.includes("AWS Lambda") || terms.includes("EC2")) && !terms.includes("AWS")) terms.push("AWS");
      const endpoint = issue ? null : namedEndpoint(text);
      const contexts = issue ? [] : namedWork(text);
      if (endpoint) contexts.push(endpoint);
      else if (!issue && previousEndpoint && terms.includes("SSE") && /응답|\bresponse\b/iu.test(text) && !/다른|별도/u.test(text)) {
        contexts.push(previousEndpoint);
      }
      previousEndpoint = endpoint;
      const conditions = issue ? [] : CONDITIONS.filter(([, , evidence]) => evidence.test(text)).map(([label]) => label);
      if (conditions.includes("성능 개선") && !terms.includes("성능")) terms.push("성능");
      if (!issue && !conditions.includes("개발·구현") && IMPLEMENTED_BEHAVIOR.some(pattern => pattern.test(text))) {
        conditions.push("개발·구현");
      }
      if (!issue && AUTHORED_AUTOMATION.test(text)) {
        if (!conditions.includes("구축")) conditions.push("구축");
        if (/마다.{0,32}테스트.{0,10}실행/u.test(text)) conditions.push("테스트 자동화");
      }
      return { start, end, terms, issue, conditions, contexts };
    });
    cache.set(item.text, literals);
  }

  const clauses = literals.map(row => {
    const terms = item.supportedTerms ? row.terms.filter(term => item.supportedTerms.includes(term)) : row.terms;
    const issue = item.revisionId ? "확정본 인용" : item.repositoryObservation ? "공개 저장소 정보 · 본인 수행 확인 필요" :
      item.verified ? row.issue : "미확인 자료";
    return {
      ...row, terms, item, issue,
    };
  });
  return clauses;
}

// Unambiguous object types still matter if the action itself is generic.
const TARGET_FORMS = new Map([
  ["API", /\bAPI\b|엔드포인트|핸들러|라우트|\b(?:GET|POST|PUT|PATCH|DELETE)\s+\//iu],
  ["컴포넌트", /컴포넌트|\bcomponents?\b/iu],
  ["도구", /도구|툴|유틸리티|\b(?:tool|utility|cli)\b/iu],
  ["명령줄", /명령줄|커맨드\s*라인|\b(?:cli|command[- ]line)\b/iu],
  ["확인", /확인|검증|검사/u],
  ["검색", /검색|\bsearch\b/iu],
  ["큐", /큐|\bqueue\b/iu],
]);

// Preserve the distinguishing noun in "정산 화면" and the direct predicate
// in "개인정보를 마스킹한 경험" when the closed condition list is insufficient.
function taskDetails(text, conditions) {
  const details = [];
  // Bind the action to its object. Authoring documentation for a program
  // is different from authoring the program itself.
  const artifact = /(프로그램|규칙|스크립트|테스트|플레이북|모듈|미들웨어|정책|플러그인)(?:을|를)?\s*(?:직접\s*)?작성/u.exec(text)?.[1];
  if (artifact) {
    details.push({ label: artifact + " 작성", pattern: new RegExp(artifact +
      "(?:\\s*\\d+개)?(?:을|를)?\\s*(?:[A-Za-z.#][\\w.+#-]*(?:으로|로)\\s*)?(?:직접\\s*)?(?:작성|구현|개발)(?:했|해(?!야)|하[고였여])", "u") });
  }
  const qualifier = /(?:^|\s)([a-zA-Z][a-zA-Z0-9]{2,})\s+(?:프로그램|스크립트|규칙|플러그인|파일)/u.exec(text)?.[1];
  if (qualifier && !termsIn(qualifier).length) {
    details.push({ label: qualifier, pattern: new RegExp("\\b" + qualifier + "\\b", "iu") });
  }
  const automatic = /([가-힣]{2,12})(?:을|를)\s*자동(?!화)(?:으로)?\s*([가-힣]{2,10}?)(?=한\s|해\s*본|하[는여]| 경험)/u.exec(text);
  if (automatic) {
    const [, object, operation] = automatic;
    details.push({ label: object + " 자동 " + operation, pattern: new RegExp(object + ".{0,16}자동(?:으로)?\\s*" +
      operation + "(?:했|해(?!야)|하[고였여]|(?:하도록|하는).{0,20}(?:작성|구현|개발|설정)(?:했|하였))", "u") });
  }
  const target = /(?<![\w가-힣])(API|컴포넌트|도구|큐)(?:를|을)?\s*(?:직접\s*)?(?:구현|개발|구축|작성|운영)/iu.exec(text)?.[1];
  if (target) details.push({ label: target, pattern: TARGET_FORMS.get(target.toUpperCase()) });
  const modifiers = /(?<![\w가-힣])(?:([가-힣]{2,})\s+)?([가-힣]{2,})\s+(?:화면|컴포넌트|도구|기능|모듈|시스템|테스트|프로그램|규칙|API\b|UI\b|큐(?=를|의|에|\s))/giu;
  for (const [, first, last] of text.matchAll(modifiers)) {
    for (const word of [first, last]) {
      if (!word || conditions.includes(word) || /(?:에서|으로|와|과|는|을|를|가능한|위한|활용한|사용한|이용한|동일한)$/u.test(word) ||
        /^(?:기반|직접|공통|기존|연동|백엔드|프론트엔드|프런트엔드|데스크톱|자동화|준수|따라|해당|운영|별도|여러)$/u.test(word)) continue;
      const pattern = TARGET_FORMS.get(word) ?? new RegExp(word, "u");
      details.push({ label: word, pattern });
    }
  }
  if (!artifact && !automatic && conditions.every(label => GENERAL_CONDITIONS.has(label))) {
    const predicate = /(?:^|\s)(?:([가-힣]{2,10})(?:을|를)?\s+)?([가-힣]{1,10}(?:화|킹|링|팅|싱|딩)|이관|변환|통합|분리|치환|수집|분류|분석)(?:한|해\s*본)?\s*(?:경험|경력|이력|$)/u.exec(text);
    const verb = predicate?.[2] ?? /(?:을|를)\s*([가-힣]{2,12})(?:한|해\s*본)\s*(?:경험|경력|이력)/u.exec(text)?.[1];
    if (verb && !/^(?:구현|개발|운영|배포|테스트|개선|최적화|사용|이용|활용|처리)$/u.test(verb)) {
      const alternatives = verb === "적용" ? "적용|설정|구성|도입" : verb;
      const pattern = verb === "자동화"
        ? /자동화(?:했|하[고였여]|해|를?\s*완료)|자동화\s*(?:배치|워크플로|스크립트).{0,16}(?:개발|작성|구성|구축)|(?:매일|마다).{0,32}실행.{0,20}(?:구성|설정|등록)/u
        : new RegExp("(?:" + alternatives + ")(?:했|하였|하고|하여|해|을?\\s*완료)", "u");
      const object = predicate?.[1]?.replace(/(?:을|를)$/u, "");
      if (object && !/(?:기반|사용한|활용한|으로|에서|직접)$/u.test(object)) details.push({ label: object, pattern: new RegExp(object, "u") });
      details.push({ label: verb, pattern });
    }
  }
  return details;
}

function matchesDetails(clause, details) {
  if (!details.length) return true;
  const text = clause.item.text.slice(clause.start, clause.end);
  return details.every(detail => detail.pattern.test(text));
}

function requirementBranches(requirement, terms) {
  const parts = requirement.text.split(ALTERNATIVE);
  const branches = [];
  let sharedConditions = [];
  let sharedManual = [];
  let sharedDetails = [];
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index];
    const branchTerms = parts.length === 1 ? terms : matchingTerms(requirementTerms(part));
    const conditions = CONDITIONS.filter(([, request]) => request.test(part)).map(([label]) => label);
    const manualConditions = REVIEW_CONDITIONS.filter(([, request]) => request.test(part)).map(([label]) => label);
    const details = taskDetails(part, conditions);
    if (conditions.every(condition => GENERAL_CONDITIONS.has(condition)) &&
      /방식|패턴|프로토콜|정책|알고리즘|호환성|제약/u.test(part)) {
      manualConditions.push("세부 구현 방식");
    }
    const hasOwnAction = conditions.length > 0 || manualConditions.length > 0 || details.length > 0 || ACTION.test(part);
    // In a list such as "Redis 또는 Memcached로 캐시 구현", the bare technology shares the following predicate.
    if (hasOwnAction || index === parts.length - 1) {
      sharedConditions = conditions;
      sharedManual = manualConditions.filter(label => label !== "기술 버전");
      sharedDetails = details;
    }
    const joint = /함께|동시에|결합|연동|연계|(?:와|과|·|및).{0,40}(?:(?:으로|로)(?=\s)|(?:을|를)\s*(?:사용|이용|활용|통합))/u.test(part) ||
      conditions.includes("이벤트 스트리밍") || conditions.includes("업로드 이벤트 연동") ||
      conditions.includes("연결 종료 시 정리") || branchTerms.includes("SSE") || branchTerms.includes("장비 제어");
    branches.unshift({
      text: part, terms: branchTerms, joint: joint && branchTerms.length > 1,
      details: sharedDetails,
      conditions: hasOwnAction ? conditions : sharedConditions,
      manualConditions: hasOwnAction ? manualConditions : sharedManual,
    });
  }
  return branches;
}

// Only bridge adjacent clauses of a single verified fact when the follow-up
// refers to the same operation. A shared file or a neighboring card is not enough.
const FOLLOW_UPS = [
  [/(?:API|엔드포인트|라우트).{0,24}(?:개발|구현|만들|작성)/iu, /\bStreamingResponse\b.{0,42}(?:전송|반환|보냈)/iu],
  [/(?:파티션|키).{0,28}(?:몰리|몰려|집중|쏠림)/u, /(?:키|파티션).{0,24}(?:나눠|나누어|분산|분할|솔팅|salting)/iu],
  [/\bJWT\b/iu, /서명.{0,22}(?:확인|검증).{0,25}만료.{0,22}(?:거부|거절|차단|검증)/u],
  [/캐시|캐싱/u, /(?:변경|수정|저장|갱신).{0,28}(?:해당|관련).{0,12}(?:캐시|키).{0,12}(?:삭제|무효화)/u],
  [/(?:벡터|키워드)\s*검색/u, /정답\s*문서.{0,48}(?:검색|재현율|정밀도)/u],
  [/(?:유일성|고유\s*키|멱등).{0,20}집계/u, /동일.{0,18}재처리.{0,20}집계/u],
  [/아웃\s*박스/u, /발행.{0,15}재시작.{0,20}미발행/u],
  [/파일.{0,20}스트림/u, /취소\s*토큰.{0,16}파일.{0,40}(?:종료|중단)/u],
  [/메시지.{0,16}추적\s*문맥/u, /문맥.{0,24}소비\s*스팬.{0,20}같은\s*트레이스/u],
];

function sameFactFollowUp(first, second) {
  const reference = /^\s*(?:해당|같은)\s*(핸들러|모듈|엔드포인트|라우트)/u.exec(second);
  if (reference && first.includes(reference[1])) return true;
  if (/다른|별도|무관한|수동으로/u.test(second)) return false;
  return FOLLOW_UPS.some(([anchor, continuation]) => anchor.test(first) && continuation.test(second));
}

// A short introduction of one tool can govern the immediately following
// concrete operation in the same fact. A new tool or project resets the scope.
function toolFollowUp(prior, clause, statement) {
  if (!clause.conditions.some(label => label === "데이터 모델 설계" || label === "서비스 간 요청 추적")) return false;
  if (prior.terms.length !== 1 || /다른|별도|무관한|기존|수동으로|이전\s*프로젝트/u.test(statement) ||
    requirementTerms(statement).some(term => !prior.terms.includes(term))) return false;
  return /(?:을|를|로)\s*(?:도입|사용|채택|적용)(?:했|하였)(?:습니다|다)[.!]?$/u.test(prior.item.text.slice(prior.start, prior.end));
}

function workGroups(clauses) {
  const groups = clauses.map(clause => [clause]);
  const groupByName = new Map();
  for (const [index, clause] of clauses.entries()) {
    const prior = clauses[index - 1];
    if (prior?.item === clause.item && prior.end === clause.start) {
      const statement = clause.item.text.slice(clause.start, clause.end);
      if (sameFactFollowUp(prior.item.text.slice(prior.start, prior.end), statement) ||
        toolFollowUp(prior, clause, statement)) groups.push([prior, clause]);
    }
    for (const name of clause.contexts) {
      if (!groupByName.has(name)) groupByName.set(name, []);
      groupByName.get(name).push(clause);
    }
  }
  groups.push(...[...groupByName.values()].filter(group => group.length > 1));
  return groups.map(group => ({
    clauses: group,
    terms: new Set(group.flatMap(clause => clause.terms)),
    conditions: new Set(group.flatMap(clause => clause.conditions)),
  }));
}

function evidenceSpan(clause) {
  clause.span ??= sourceSpan(clause.item.text, clause.start, clause.end, clause.item.source, clause.item.page ?? null);
  return clause.span;
}

function byTerm(rows) {
  const index = new Map();
  for (const row of rows) {
    for (const term of row.terms) {
      if (!index.has(term)) index.set(term, []);
      index.get(term).push(row);
    }
  }
  return index;
}

function rowsForTerms(terms, index) {
  return [...new Set(terms.flatMap(term => index.get(term) ?? []))];
}

function bestBranch(branches, groupIndex, unasserted) {
  const assessed = branches.map(branch => {
    const { conditions } = branch;
    const relevant = rowsForTerms(branch.terms, groupIndex);
    const supporting = relevant.filter(group => (!branch.joint || branch.terms.every(term => group.terms.has(term))) &&
      (!branch.details.length || group.clauses.some(clause => matchesDetails(clause, branch.details))));
    const missingTerms = branch.terms.filter(term => !relevant.some(group => group.terms.has(term)));
    const missingConditions = conditions.filter(condition => !supporting.some(group => group.conditions.has(condition)));
    if (branch.details.length && !supporting.length) missingConditions.push(...branch.details.map(detail => detail.label));
    if (!branch.joint && branch.terms.length > 1 && conditions.includes("개발·구현")) {
      const notDeveloped = branch.terms.filter(term => !missingTerms.includes(term) &&
        !relevant.some(group => group.terms.has(term) && group.conditions.has("개발·구현")));
      if (notDeveloped.length) missingConditions.push(`기술별 개발·구현 (${notDeveloped.join(", ")})`);
    }
    const sameWork = branch.joint || (branch.terms.length === 1 && conditions.length > 1);
    const linked = !sameWork || supporting.some(group => conditions.every(condition => group.conditions.has(condition)));
    const supported = branch.terms.length > 0 && !missingTerms.length && !missingConditions.length && linked;
    const manualConditions = [...branch.manualConditions];
    if (supported && unasserted.size) {
      const contested = new Set(scopeWords(branch.text).filter(word => unasserted.has(word)));
      if (contested.size) {
        for (const group of supporting) {
          for (const clause of group.clauses) {
            for (const word of scopeWords(clause.item.text.slice(clause.start, clause.end))) contested.delete(word);
          }
          if (!contested.size) break;
        }
        if (contested.size) manualConditions.push(`완료가 확인되지 않은 범위 (${[...contested].join(", ")})`);
      }
    }
    return {
      ...branch, supported, manualConditions, missingTerms, missingConditions,
      missingLink: sameWork && !linked && !missingTerms.length,
    };
  });
  return assessed.find(branch => branch.supported && !branch.manualConditions.length) ??
    assessed.find(branch => branch.supported) ??
    assessed.filter(branch => branch.terms.length).toSorted((a, b) =>
      a.missingTerms.length - b.missingTerms.length || a.missingConditions.length - b.missingConditions.length)[0] ?? assessed[0];
}

// Work without a named technology is indexed by business object. Every
// requested action and qualifier must be supported in the same statement.
// Each entry defines a posting phrase and, optionally, its evidence aliases.
const WORK_TOPICS = [
  ["급여", /급여|임금|월급/u],
  ["손익", /손익|영업이익/u],
  ["인보이스", /인보이스|상업\s*송장|\binvoice\b/iu],
  ["패킹리스트", /패킹\s*리스트|포장\s*명세서|\bpacking list\b/iu],
  ["이메일", /이?메일|\be-?mail\b/iu],
  ["신규 입사자", /신입\s*사원|신규\s*입사자|온보딩/u],
  ["예산", /예산|광고비/u],
  ["물류센터", /물류\s*센터|물류\s*창고/u],
  ["고객 상담", /고객.{0,10}(?:상담|문의)|교환.{0,12}환불\s*문의/u],
  ["스프레드시트", /구글\s*스프레드시트|\bgoogle\s+sheets\b/iu],
  ["피벗 테이블", /피벗\s*테이블|\bpivot\s*table\b/iu],
  ["대시보드", /대시보드|\bdashboard\b/iu],
  ["접근성", /접근성/u, /접근성|스크린\s*리더|키보드.{0,35}탭\s*이동/u],
  ["푸시 알림", /푸시\s*알림|\bpush notifications?\b/iu],
  ["고객사", /고객사|기업\s*고객|\bb2b\b/iu],
  ["재구매율", /재구매율|반복\s*구매율/u, /재구매율|(?:다시|반복).{0,8}(?:주문|구매).{0,14}비율/u],
  ["통역", /통역/u],
  ["기술 문서", /기술\s*문서|개발\s*매뉴얼|(?:연동|기술|개발)\s*가이드/u],
  ["경비 증빙", /경비|비용\s*청구서|영수증/u],
  ["결측값", /결측(?:치|값)|누락\s*값/u],
  ["중복 데이터", /중복.{0,8}(?:데이터|행|레코드)/u],
  ["외주", /외주|외부\s*개발사/u],
  ["제안서", /제안서/u],
  ["면접", /면접/u],
  ["고객 여정", /고객\s*여정/u, /고객\s*여정|유입.{0,18}결제.{0,18}(?:단계|이탈)/u],
  ["추천 시스템", /추천\s*(?:시스템|알고리즘)/u],
];
const WORK_ACTIONS = [
  ["정산", /정산/u, /정산(?:했|하였|하고|해|을\s*완료)|계산.{0,40}(?:지급액|급여).{0,12}확정/u],
  ["분석", /분석(?!용)/u, /분석(?:했|하였|해|하고)|(?:비율|수치|지표).{0,12}비교(?:했|하였|해)/u],
  ["보고", /보고(?!서)/u, /보고(?:했|하였|하고|드렸|를\s*완료)/u],
  ["일정 관리", /일정\s*관리/u, /(?:일정|납기).{0,10}(?:관리|조정|변경)(?:했|하였|하고|해)/u],
  ["작성", /작성/u, /작성(?:했|하였|하고|해)|기안했/u],
  ["기획", /기획|설계/u, /(?:기획|설계)(?:했|하였|하고|해)/u],
  ["운영", /운영/u, /(?:운영|진행|관리)(?:했|하였|하고|해)/u],
  ["예산 편성", /편성/u, /편성(?:했|하였|하고|해)|예산안.{0,10}작성/u],
  ["집행", /집행/u, /집행(?:했|하였|하고|해)/u],
  ["상담", /고객\s*상담/u, /상담.{0,16}(?:담당|진행|수행|했)|문의.{0,12}처리/u],
  ["교육", /교육/u, /교육(?:했|하였|하고|해)|교육.{0,32}(?:진행|실시)(?:했|하였)/u],
  ["제작·구현", /제작|구현|개발/u, /(?:제작|구현|개발)(?:했|하였|하고|해)|만들었/u],
  ["활용", /활용/u, /활용(?:했|하였|해)|(?:집계|분석|산출|계산)했/u],
  ["자동화", /자동화/u, /자동화(?:했|하였|하고|해)/u],
  ["개선", /개선/u, /(?:개선|수정|보완|연결)(?:했|하고|해)/u],
  ["검토", /검토/u, /(?:검토|대조|확인)(?:했|하고|해)/u],
  ["반려", /반려/u, /반려(?:했|하고|해)|돌려보냈/u],
  ["번역", /번역/u, /번역(?:했|해|하고)|(?:어|말)로\s*옮(?:겼|겨)/u],
  ["통역", /통역/u, /통역(?:했|하였|하고|해)/u],
  ["배포", /배포/u, /배포(?:했|완료|하고|해)/u],
  ["발표", /발표/u, /발표(?:했|하였|하고|해)/u],
  ["협상", /협상/u, /협상(?:했|하였|하고|해)/u],
];
const WORK_QUALIFIERS = [
  ["월별", /매월|월별|월\s*\d/u, /매월|월별|매달|월평균|월\s*(?:주문|처리|\d)/u],
  ["연간", /연간|매년|연별/u, /연간|매년|연별|연초/u],
  ["경영진", /경영진|임원/u, /(?:경영진|임원|대표이사)(?:에게|께|에|진에게).{0,20}보고/u],
  ["영문", /영문|영어/u],
  ["비즈니스", /비즈니스|업무용/u, /비즈니스|업무용|바이어|고객|협력사|거래처|납기|발주|계약/u],
  ["공공기관", /공공기관|지자체|정부/u],
  ["입찰", /입찰/u],
  ["영어 → 한국어", /영어에서\s*한국어/u, /(?:영어|영문).{0,40}(?:한국어|우리말|국문)로/u],
  ["일본어", /일본어|일문/u],
  ["순차 통역", /순차\s*통역/u, /순차\s*통역|발언.{0,16}(?:마칠|끝날|이후)/u],
  ["마케팅", /마케팅|광고/u],
  ["주문", /주문/u],
  ["이탈", /이탈/u],
  ["계약서", /계약서/u],
  ["오프라인 매장", /오프라인\s*매장/u],
  ["전자상거래", /전자상거래|온라인몰|쇼핑몰|자사몰/u],
  ["SaaS", /\bSaaS\b/iu, /\bSaaS\b|구독형.{0,12}클라우드/iu],
  ["모바일 앱", /모바일\s*앱/u, /(?:모바일|안드로이드|아이폰|iOS|Android)\s*앱/iu],
  ["엑셀", /엑셀|\bExcel\b/iu],
  ["Tableau", /\bTableau\b|태블로/iu],
  ["Power BI", /\bPower\s*BI\b/iu],
];

function workCriteria(text, rules) {
  return rules.filter(([, request]) => request.test(text)).map(([label, request, evidence]) =>
    ({ label, pattern: evidence ?? request }));
}

// Parse one lower bound, never the last digits of a date, range or compound number.
// A year and its remaining months form one duration; separate records are not additive.
function workMeasure(input) {
  const text = input.normalize("NFKC");
  const start = text.replace(/\bb2b\b/giu, "B_B").search(/\d/u);
  if (start < 0) return null;
  const match = /^(\d[\d.,]*)\s*(?:([만천])\s*)?(건|년|개월)(?:\s*(\d+)\s*개월)?/u.exec(text.slice(start));
  if (!match) return null;
  const [label, raw, scale, unit, months] = match;
  const before = text.slice(0, start).trimEnd();
  const after = text.slice(start + label.length).trimStart();
  if (/\d/u.test(after.replace(/\bb2b\b/giu, "")) || /합산|합쳐|합한/u.test(text) ||
      /(?:[.,+±−~∼≤≥<>\p{Pd}]|최대|최장|대략|(?:^|\s)약)$/u.test(before) ||
      /^(?:[+±−~∼≤≥<>\p{Pd}]|부터|까지|초|말|상반기|하반기|차|째|(?:이|가|을|를|은|는)?\s*(?:미만|이하|이내|미달|내외|가량|정도|안팎|전후|넘지|못\s*되|안\s*되))/u.test(after)) return null;

  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/u.test(raw)) return null;
  const [whole, fraction = ""] = raw.replaceAll(",", "").split(".");
  if ((scale && unit !== "건") || (unit === "년" && whole.length >= 4) ||
      (months && (unit !== "년" || fraction || Number(months) >= 12))) return null;
  const factor = scale === "만" ? 10000 : scale === "천" ? 1000 : unit === "년" ? 12 : 1;
  const numerator = Number(whole + fraction) * factor;
  const amount = numerator / 10 ** fraction.length + Number(months ?? 0);
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(amount) || amount <= 0) return null;
  return { text, label, before, after, amount, count: unit === "건" };
}

function workThreshold(text, criteria) {
  const minimum = workMeasure(text);
  if (!minimum || !minimum.after.startsWith("이상")) return null;
  const orders = minimum.count && criteria.some(rule => rule.label === "주문");
  return { label: minimum.label + " 이상", pattern: { test: evidence => {
    const actual = workMeasure(evidence);
    if (!actual || actual.count !== minimum.count || actual.amount < minimum.amount) return false;

    // Re-check the work around the measurement, not unrelated duties in the same sentence.
    const part = actual.text.split(/(?<=하고|했고|했으며|하며|하면서|하다가|받고)\s+|\s+(?:중|이후|후|뒤|및)\s+|,(?!\d)/u)
      .find(segment => segment.includes(actual.label));
    if (!part || !criteria.every(rule => rule.pattern.test(part))) return false;
    return !orders || /주문(?:량|건수|을|이|은)?\s*(?:월(?:평균)?)?$/u.test(actual.before) ||
      /^(?:이상\s*)?(?:의\s*)?주문/u.test(actual.after);
  } } };
}

function workEvidence(requirement, indexed) {
  const { text, terms } = requirement;
  if (terms.some(term => !/^(?:Tableau|Excel)$/iu.test(term))) return null;
  const topics = workCriteria(text, WORK_TOPICS);
  if (!topics.length) return null;
  const actions = workCriteria(text, WORK_ACTIONS);
  const task = [...topics, ...actions, ...workCriteria(text, WORK_QUALIFIERS)];
  const minimum = workThreshold(text, task);
  const criteria = minimum ? [...task, minimum] : task;
  const manualConditions = [];
  if (!actions.length || ALTERNATIVE.test(text)) manualConditions.push("업무 수행 범위");
  if (/주도|총괄|책임자|초과|이하|미만/u.test(text) || (!minimum && /\d/u.test(text.normalize("NFKC").replace(/\bb2b\b/giu, "")))) {
    manualConditions.push("업무 범위·수치");
  }
  let missingConditions = criteria.map(rule => rule.label);
  const matches = [];
  for (const { clauses } of indexed) {
    let best = null;
    for (const clause of clauses) {
      const evidence = clause.item.text.slice(clause.start, clause.end);
      // A completed proposal document can prove authorship, never the
      // implementation of the proposed work.
      const issue = clause.issue === "계획·학습 단계" && /제안서/u.test(text) ?
        actionIssue(evidence.replaceAll("제안서", "문서")) : clause.issue;
      if (["타인 수행", "부정 표현", "계획·학습 단계", "개인 역할 확인 필요"].includes(issue)) continue;
      const matchedTerms = topics.filter(rule => rule.pattern.test(evidence)).map(rule => rule.label);
      if (!matchedTerms.length) continue;
      const performed = !issue || (issue === "기술 언급" && DONE.test(evidence));
      const absent = criteria.filter(rule => !rule.pattern.test(evidence)).map(rule => rule.label);
      if (!absent.length && topics.length > 1 && actions.length === 1) {
        const parts = evidence.split(/(?<=하고|했으며|했고|받고)\s+/u);
        if (topics.some(topic => !parts.some(part => topic.pattern.test(part) && actions[0].pattern.test(part)))) {
          absent.push("각 대상의 " + actions[0].label);
        }
      }
      if (performed && absent.length < missingConditions.length) missingConditions = absent;
      const strong = performed && !absent.length && !manualConditions.length;
      if (best && !strong) continue;
      const span = evidenceSpan(clause);
      best = { ...clause.item, span, matchedTerms, strong, strongTerms: strong ? matchedTerms : [],
        supportingSpans: strong ? [span] : [], detail: strong ? "업무 대상과 수행 조건 확인" : issue || "관련 업무 · 조건 확인 필요" };
    }
    if (best) matches.push(best);
  }
  return { terms: topics.map(rule => rule.label), matches, supported: matches.some(match => match.strong),
    missingConditions, manualConditions, conditions: [], missingTerms: [] };
}

export function matchRequirements(workspace, requirements = parseJobDescription(workspace.research?.jdText ?? "").requirements) {
  const evidence = workspace.facts.map(fact => ({
    text: fact.text, source: fact.source, factId: fact.id, verified: fact.verified && Boolean(fact.source.trim()),
    repositoryObservation: fact.text.startsWith("공개 저장소 ") && fact.source.startsWith("https://github.com/"),
  }));
  const candidates = new Map(requirements.flatMap(row => row.terms).filter(term => !KNOWN_TECHNOLOGIES.has(term))
    .map(term => [term.toLowerCase(), term]));
  const index = { cache: new Map(), candidates };
  const indexedFacts = evidence.map(item => indexEvidence(item, index));
  const unasserted = new Set(indexedFacts.flat().filter(clause => clause.item.verified &&
    ["부정 표현", "계획·학습 단계", "타인 수행"].includes(clause.issue))
    .flatMap(clause => scopeWords(clause.item.text.slice(clause.start, clause.end))));
  const related = [];
  for (const page of workspace.research?.portfolio?.pages ?? []) {
    related.push(indexEvidence({ text: page.text, source: workspace.research.portfolio.filename, page: page.page, verified: false }, index));
  }
  for (const question of activeQuestions(workspace)) {
    const revision = question.revisions.find(row => row.id === question.approvedRevisionId);
    if (!revision) continue;
    for (const fact of indexedFacts) {
      if (!fact[0]?.item.verified || !revision.factIds.includes(fact[0].item.factId)) continue;
      const original = fact[0].item;
      related.push(indexEvidence({
        ...original, text: revision.text, supportedTerms: [...new Set(fact.flatMap(clause => clause.terms))],
        source: "확정본: " + question.title + " · " + original.source, revisionId: revision.id,
      }, index));
    }
  }

  const indexed = [...indexedFacts, ...related].map((clauses, order) => ({ clauses, order, terms: new Set(clauses.flatMap(row => row.terms)) }));
  const groupIndex = byTerm(workGroups(indexedFacts.flat().filter(row => !row.issue)));
  const evidenceIndex = byTerm(indexed);
  const sections = new Map(indexed.flatMap(row => row.clauses.map(clause => [clause, row])));
  const factsById = new Map(evidence.filter(item => item.verified).map(item => [item.factId, item]));

  return requirements.map(requirement => {
    const work = workEvidence(requirement, indexed);
    const terms = work?.terms ?? matchingTerms(requirement.terms);
    const parts = requirement.text.split(/(?<=경험|경력|역량)(?:과|와|\s+및)\s*/u).flatMap(splitTasks);
    const checks = work ? [work] : parts.map(part => {
      const partTerms = parts.length === 1 ? terms : matchingTerms(requirementTerms(part));
      const branches = requirementBranches({ text: part }, partTerms);
      const check = bestBranch(branches, groupIndex, unasserted);
      return { ...check, unknownScope: !check.supported && branches.some(branch => !branch.terms.length) };
    });
    const combine = field => [...new Set(checks.flatMap(check => check[field]))];
    const supported = checks.every(check => check.supported);
    const missingLink = checks.some(check => check.missingLink);
    const missingTerms = combine("missingTerms");
    const missingConditions = combine("missingConditions");
    const conditions = combine("conditions");
    const manualConditions = combine("manualConditions");
    const specific = conditions.filter(label => !GENERAL_CONDITIONS.has(label));
    const recommendationConditions = specific.length ? specific : conditions.filter(label => label !== "개발·구현" || conditions.length === 1);
    const unknownScope = terms.length > 0 && checks.some(check => check.unknownScope);
    const conditionReview = manualConditions.length > 0 || !terms.length || unknownScope;
    const contextProofs = conditions.length ? new Set(rowsForTerms(terms, groupIndex)
      .filter(group => group.clauses.length > 1)
      .flatMap(group => group.clauses).filter(row => conditions.some(label => row.conditions.includes(label)))) : new Set();
    const relevantEvidence = new Set(rowsForTerms(terms, evidenceIndex));
    for (const proof of contextProofs) relevantEvidence.add(sections.get(proof));

    const matches = work?.matches ?? [...relevantEvidence].sort((a, b) => a.order - b.order).flatMap(({ clauses, terms: mentioned }) => {
      const matchedTerms = terms.filter(term => mentioned.has(term));
      const candidates = clauses.filter(clause => matchedTerms.some(term => clause.terms.includes(term)) || contextProofs.has(clause));
      if (!candidates.length) return [];
      const proofs = candidates.filter(clause => !clause.issue);
      const strongTerms = matchedTerms.filter(term => proofs.some(clause => clause.terms.includes(term)));
      const supporting = proofs.filter(row => (!recommendationConditions.length ||
        recommendationConditions.some(label => row.conditions.includes(label))) &&
        checks.some(check => matchesDetails(row, check.details) &&
          (!check.details.length || check.terms.some(term => row.terms.includes(term)))));
      const best = supporting[0] ?? proofs[0] ?? candidates[0];
      return [{
        ...best.item, matchedTerms, strongTerms, strong: Boolean(proofs.length) && strongTerms.length === matchedTerms.length,
        span: evidenceSpan(best), supportingSpans: supporting.map(evidenceSpan),
        detail: best.issue || (supporting.length ? "조건과 연결된 본인 수행" : "일부 기술의 수행 · 조건 확인 필요"),
      }];
    });

    const status = supported && !conditionReview ? "covered" : matches.length ? "weak" : "missing";
    for (const link of workspace.research?.requirementLinks ?? []) {
      if (link.text !== requirement.text || link.priority !== requirement.priority) continue;
      const fact = factsById.get(link.factId);
      if (!fact) continue;
      const existing = matches.find(match => match.factId === fact.factId && !match.revisionId);
      if (existing) existing.manual = true;
      else matches.push({
        ...fact, manual: true, matchedTerms: [], strongTerms: [], strong: false, supportingSpans: [],
        span: sourceSpan(fact.text, 0, fact.text.length, fact.source, null),
        detail: "사용자가 직접 연결한 사실",
      });
    }
    const reasons = [];
    if (missingTerms.length) reasons.push("근거 보완 필요: " + missingTerms.join(", ") + ".");
    if (missingConditions.length) reasons.push("아직 확인하지 못한 조건: " + missingConditions.join(", ") + ".");
    if (missingLink) reasons.push("같은 작업에서 조건을 함께 충족한다는 원문 근거가 필요합니다.");
    if (manualConditions.length) reasons.push("추가 조건은 직접 확인해야 합니다: " + manualConditions.join(", ") + ".");
    if (!terms.length) reasons.push("자동 비교할 기술어가 없습니다. 요건 원문을 직접 확인하세요.");
    if (unknownScope) reasons.push("자동 해석하지 못한 대안이나 조건은 원문을 확인하세요.");

    const recommended = matches.filter(match => match.verified && match.factId && !match.revisionId && match.supportingSpans.length > 0);
    const reason = status === "covered"
      ? "요건에 대응하는 수행 내용을 확인된 사실과 출처에서 찾았습니다."
      : reasons.join(" ") || "단순 언급과 미확인 원문은 충족 근거로 세지 않습니다.";
    return { ...requirement, status, matches, recommended, missingTerms, missingConditions, manualConditions, conditionReview, reason };
  });
}

export function recommendQuestionFacts(workspace, title, rows = matchRequirements(workspace)) {
  const technologies = new Set(matchingTerms(termsIn(title)));
  const topicWords = new Set(scopeWords(title));
  const candidates = rows.flatMap(row => {
    const topic = scopeWords(row.text).some(word => topicWords.has(word));
    return row.recommended.map(match => ({
      ...match, requirement: row.text, priority: requirementLevel(row), status: row.status,
      relevance: 2 * match.strongTerms.filter(term => technologies.has(term)).length + Number(topic),
    }));
  }).sort((a, b) => b.relevance - a.relevance ||
    Number(b.priority === "required") - Number(a.priority === "required") ||
    Number(b.status === "covered") - Number(a.status === "covered") ||
    b.strongTerms.length - a.strongTerms.length);
  const distinct = new Map();
  for (const candidate of candidates) {
    if (!distinct.has(candidate.factId)) distinct.set(candidate.factId, candidate);
    if (distinct.size === 3) break;
  }
  return [...distinct.values()];
}

export function prioritizedActions(matches) {
  return requirementGaps(matches).map((row, index) => ({
    priority: index + 1, requirementId: row.id, text: `${requirementLabel(row)} · ${row.text}`,
    action: requirementLevel(row) === "unclassified" ? "원문에서 필수 조건인지 먼저 확인하세요." :
      row.status === "weak" ? "원문의 역할·행동·결과를 확인하여 사실 원장에 근거를 등록하세요." :
        "실제 경험의 출처를 찾아 등록하세요. 경험이 없다면 답변에 보유 역량으로 쓰지 마세요.",
    reason: row.reason, span: row.span,
  }));
}

export function portfolioCandidates(portfolio) {
  const seen = new Set();
  return (portfolio?.pages ?? []).flatMap(page => linesWithSpans(page.text, portfolio.filename, page.page).filter(row => {
    if (row.text.length < 8 || row.text.length > 4000 || seen.has(row.text)) return false;
    seen.add(row.text); return true;
  }));
}

export function researchContext(workspace) {
  const research = workspace.research;
  const claims = parseJobDescription(research?.jdText ?? "").requirements.map(row => row.text);
  for (const source of research?.officialSources ?? []) claims.push(...linesWithSpans(source.text).map(row => `[사용자 등록 공식 자료: ${source.label} · ${source.url}] ${row.text}`));
  const facts = workspace.facts.filter(f => f.verified && f.source.trim());
  const observations = (research?.github?.checks ?? []).map(row => {
    const source = row.url ? `${row.url}${row.path ? ` (${row.path})` : ""}` : row.path ? `저장소 경로 ${row.path}` : research.github.url;
    return `[공개 저장소 관측 · 개인 기여 미확인] ${row.label}: ${row.status}${source ? ` · 출처: ${source}` : ""}`;
  });
  const brief = [
    `사용자 제공 회사·직무 브리프: 회사 ${workspace.company || "미입력"} · 직무 ${workspace.role || "미입력"}`,
    ...(research?.dart ? [`OpenDART 기업 자료 (${research.dart.source}, 고유번호 ${research.dart.corpCode}, 조회 ${research.dart.retrievedAt}, 자료 제공처 ${research.dart.url}):`, ...research.dart.fields.map(row => `${row.label}: ${row.text}`)] : []),
    ...(!research?.dart ? ["OpenDART 자료: 미등록"] : []),
  ].join("\n");
  const materials = [
    ...facts.map(f => `${f.text}\n출처: ${f.source}`),
    ...observations,
  ];
  return { requirements: [...new Set(claims)], portfolio: materials.join("\n\n"), brief };
}

export function emptyResearch() { return { jdText: "", officialSources: [], portfolio: null, github: null, dart: null }; }

const postingSources = [
  /^https:\/\/(?:(?:www|recruit)\.)?wanted\.co\.kr\/wd\/[0-9]{1,18}$/u,
  /^https:\/\/(?:www\.)?jobkorea\.co\.kr\/Recruit\/GI_Read\/[0-9]{1,18}$/u,
  /^https:\/\/(?:www\.)?saramin\.co\.kr\/zf_user\/jobs\/(?:relay\/)?view\?rec_idx=[0-9]{1,18}$/u,
  /^https:\/\/talent\.hyundai\.com\/apply\/applyView\.hc\?recuCls=[0-9]{1,8}&recuType=[A-Z][0-9]&recuYy=[0-9]{4}$/u,
  /^https:\/\/www\.skcareers\.com\/Recruit\/Detail\/R[0-9]{6}$/u,
  /^https:\/\/recruit\.kakaobank\.com\/jobs\/[0-9]{1,18}$/u,
];

export function validateResearch(value) {
  const error = () => { throw new Error("공고·포트폴리오 자료 형식 또는 크기를 확인해 주세요."); };
  const obj = (v, keys) => { if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some(k => !keys.includes(k))) error(); };
  const str = (v, max = 50000) => { if (typeof v !== "string" || v.length > max) error(); };
  const list = (v, max) => { if (!Array.isArray(v) || v.length > max) error(); };
  const url = v => { str(v, 2000); try { if (!["https:", "http:"].includes(new URL(v).protocol)) error(); } catch { error(); } };
  obj(value, ["jdText", "officialSources", "portfolio", "github", "dart", "requirementLinks", "inactiveRequirementLinks", "jobPosting"]); str(value.jdText); list(value.officialSources, 30);
  if (value.jobPosting !== undefined) {
    const { source, title, organization, deadline, deadlineTime, roleScope } = value.jobPosting ?? {};
    obj(value.jobPosting, ["source", "title", "organization", "business", "deadline", "deadlineTime", "roleScope", "checkedOn"]);
    if (value.jobPosting.business !== undefined) {
      str(value.jobPosting.business, 300);
      if (value.jobPosting.business !== maskPrivate(value.jobPosting.business)) error();
    }
    const checked = value.jobPosting.checkedOn;
    if (checked !== undefined) {
      str(checked, 10);
      const when = new Date(checked + "T00:00:00Z");
      if (!source || !/^\d{4}-\d{2}-\d{2}$/u.test(checked) || !Number.isFinite(when.getTime()) ||
          when.toISOString().slice(0, 10) !== checked) error();
    }
    str(source, 500); str(title, 400); str(organization, 400); str(deadline, 10);
    if (source && (source !== source.trim() || !postingSources.some(pattern => pattern.test(source)))) error();
    if (deadline) {
      const date = new Date(`${deadline}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(deadline) || deadline.startsWith("0000") ||
          !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== deadline) error();
    }
    if (deadlineTime !== undefined) normalizeDeadlineTime(deadlineTime, deadline);
    if (roleScope !== undefined) {
      obj(roleScope, ["rawText", "commonText", "roles", "selected"]);
      str(roleScope.rawText, ROLE_SCOPE_LIMIT); str(roleScope.commonText, ROLE_SCOPE_LIMIT); list(roleScope.roles, ROLE_COUNT_LIMIT);
      if (roleScope.roles.length < 2 || !Number.isInteger(roleScope.selected) || roleScope.selected < 0 || roleScope.selected >= roleScope.roles.length) error();
      for (const role of roleScope.roles) { obj(role, ["title", "text"]); str(role.title, 80); str(role.text, ROLE_SCOPE_LIMIT); if (!role.title.trim()) error(); }
      if (roleText(roleScope) !== value.jdText || roleScope.roles.reduce((total, role) => total + role.text.length, roleScope.commonText.length) > 2 * ROLE_SCOPE_LIMIT) error();
    }
  }
  for (const links of [value.requirementLinks, value.inactiveRequirementLinks]) {
    if (links === undefined) continue;
    list(links, 500);
    for (const link of links) {
      obj(link, ["text", "priority", "factId"]);
      str(link.text);
      if (!link.text || !["required", "preferred"].includes(link.priority) ||
          typeof link.factId !== "string" || !/^[a-zA-Z0-9][\w-]{0,79}$/.test(link.factId)) error();
    }
  }
  for (const source of value.officialSources) { obj(source, ["label", "url", "text"]); str(source.label, 200); url(source.url); str(source.text); }
  if (value.portfolio !== null) {
    obj(value.portfolio, ["filename", "kind", "pages"]); str(value.portfolio.filename, 500); str(value.portfolio.kind, 30); list(value.portfolio.pages, 500);
    for (const page of value.portfolio.pages) { obj(page, ["page", "text"]); if (!Number.isSafeInteger(page.page) || page.page < 1) error(); str(page.text, 100000); }
  }
  if (value.github !== null) {
    const item = value.github; obj(item, ["url", "sha", "language", "pushedAt", "retrievedAt", "checks"]); url(item.url);
    for (const key of ["sha", "language", "pushedAt", "retrievedAt"]) { if (item[key] !== null) str(item[key], 200); }
    list(item.checks, 50); for (const check of item.checks) { obj(check, ["label", "status", "path", "url"]); str(check.label, 200); str(check.status, 100); if (check.path !== null) str(check.path, 500); if (check.url !== null) url(check.url); }
  }
  if (value.dart !== null) {
    const item = value.dart; obj(item, ["source", "url", "corpCode", "retrievedAt", "fields"]); str(item.source, 200); url(item.url); str(item.corpCode, 20); str(item.retrievedAt, 100); list(item.fields, 50);
    for (const field of item.fields) { obj(field, ["label", "text"]); str(field.label, 200); str(field.text); }
  }
  const result = JSON.parse(JSON.stringify(value));
  const inactive = new Map((result.inactiveRequirementLinks ?? []).map(link => [JSON.stringify([link.priority, link.text, link.factId]), link]));
  if (result.requirementLinks?.length) {
    const parsed = parseJobDescription(result.jdText);
    const active = new Set(parsed.requirements.map(row => JSON.stringify([row.priority, row.text])));
    const stillPresent = new Set([...parsed.requirements, ...parsed.duties, ...parsed.applicationGuidance].map(row => row.text));
    for (const row of linesWithSpans(result.jdText)) {
      if (postingSection(postingLabel(row.text))) stillPresent.add(row.text.replace(LIST_MARKER, ""));
    }
    result.requirementLinks = result.requirementLinks.filter(link => {
      if (active.has(JSON.stringify([link.priority, link.text]))) return true;
      if (stillPresent.has(link.text)) inactive.set(JSON.stringify([link.priority, link.text, link.factId]), link);
      return false;
    });
  }
  if (inactive.size) {
    result.inactiveRequirementLinks = [...inactive.values()];
    list(result.inactiveRequirementLinks, 500);
  } else delete result.inactiveRequirementLinks;
  return result;
}
