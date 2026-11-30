// Source offsets use Unicode code points, with an exclusive end offset.
export function sourceSpan(text, start, end, source = "jd", page = null) {
  return { source, page, start: [...text.slice(0, start)].length, end: [...text.slice(0, end)].length, quote: text.slice(start, end) };
}

const TECHNOLOGIES = [
  ["C++", /(?<![\w+#])(?:c\+\+|cpp|cplusplus|c\s+plus\s+plus|씨플러스플러스|씨플플)(?:\d+(?:\.\d+)*)?(?![\w+#])/iu],
  ["C#", /(?<![\w+#])(?:c#|csharp|c\s*sharp)(?:\d+(?:\.\d+)*)?(?![\w+#])/iu],
  ["WPF", /\bwpf\b|windows presentation foundation|윈도우\s*프레젠테이션\s*파운데이션/iu],
  ["MVVM", /\bmvvm\b|model[- ]view[- ]viewmodel/iu],
  ["드라이버", /(?:device|kernel|printer|graphics|hardware|usb)[- ]+drivers?\b|(?:장치|디바이스|커널|프린터|그래픽|제어|입출력|usb)\s*드라이버|드라이버(?=\s*(?:개발|구현|설계|검증|설치|$))/iu],
  [".NET", /(?<!\w)\.net\b|\bdotnet\b/iu],
  ["Python", /\bpython\b|파이썬/iu], ["JavaScript", /\bjavascript\b|\bjs\b|자바\s*스크립트/iu],
  ["TypeScript", /\btypescript\b|타입\s*스크립트/iu], ["React", /\bReact(?!\s+(?:quickly|slowly)\b)\b|\breact(?=\s*(?:\.js\b|로|를|에|와|과|개발|경험|컴포넌트|화면))|리액트|^react$/u],
  ["Vue", /\bvue(?:\.js)?\b|뷰\s*제이에스/iu], ["SQL", /(?<!포스트\s*그레|마이\s*)\bsql\b|구조화\s*질의\s*언어/iu], ["Git", /\bgit\b|버전\s*관리/iu],
  ["테스트", /테스트|\btests?\b|\btesting\b/iu], ["협업", /협업|커뮤니케이션|의사소통/u],
  ["성능", /성능|최적화|\bperformance\b/iu], ["Linux", /\blinux\b|리눅스/iu],
  ["PostgreSQL", /\b(?:postgresql|postgres|pgsql)\b|포스트\s*그레(?:스(?:큐엘)?|\s*sql)/iu],
  ["RLS", /\brls\b|row[- ]level\s+security|행\s*수준\s*보안/iu],
  ["MySQL", /\bmysql\b|마이\s*(?:sql|에스큐엘)/iu], ["MongoDB", /\bmongodb\b|몽고\s*(?:db|디비)/iu],
  ["Redis", /\bredis\b|레디스/iu], ["Memcached", /\bmemcached\b|멤캐시드/iu], ["Docker", /\bdocker\b|도커/iu],
  ["Kubernetes", /\b(?:kubernetes|k8s)\b|쿠버네티스/iu],
  ["HPA", /\bhpa\b|horizontal\s+pod\s+autoscal(?:er|ing)/iu],
  ["Kafka", /\bkafka\b|카프카/iu], ["FastAPI", /\bfastapi\b|패스트\s*(?:api|에이피아이)/iu],
  ["SSE", /\bsse\b|서버\s*전송\s*이벤트|server[- ]sent events?|\btext\/event-stream\b/iu],
  ["WebSocket", /\bweb\s*socket\b|웹\s*소켓/iu],
  ["GraphQL", /\bgraphql\b|그래프\s*큐엘/iu], ["dbt", /\bdbt\b/iu],
  ["Spring", /\bspring\s+framework\b|\bspring(?=\s*(?:[가-힣]|$))(?!\s*(?:부트|배치))|스프링\s*프레임워크/iu],
  ["Spring Boot", /\bspring\s+boot\b|스프링\s*부트/iu], ["Spring Batch", /\bspring\s+batch\b|스프링\s*배치/iu],
  ["Spring MVC", /\bspring\s+mvc\b|스프링\s*mvc/iu], ["Java", /\bjava\b|자바(?!\s*스크립트)/iu],
  ["JUnit", /\bjunit\b|제이\s*유닛/iu],
  ["Node.js", /\bnode[.\s-]?js\b|노드\s*제이에스/iu], ["Kotlin", /\bkotlin\b|코틀린/iu],
  ["Android", /\bandroid\b|안드로이드/iu], ["Swift", /\bSwift\b|스위프트/u], ["SwiftUI", /\bswiftui\b/iu], ["iOS", /\bios\b/iu],
  ["OAuth 2.0", /\boauth\s*2(?:\.0)?\b(?!\.\d)/iu], ["OAuth", /\boauth\b(?!\s*\d)/iu], ["JWT", /\bjwt\b|json web token/iu],
  ["AWS S3", /\bs3\b|amazon simple storage service/iu], ["AWS Lambda", /\b(?:AWS\s+Lambda|Lambda)\b|람다\s*(?:함수|서비스)/u],
  ["AWS", /\baws\b(?!\s+(?:s3|lambda)\b)|\bamazon web services\b/iu], ["Airflow", /\bairflow\b|에어플로우/iu],
  ["GitHub Actions", /\bgithub\s+actions\b|깃허브\s*액션/iu], ["LLM", /\bllms?\b|large language models?|대규모\s*언어\s*모델/iu],
  ["RAG", /\bRAG\b|retrieval[- ]augmented generation|검색\s*(?:증강|보강)\s*생성/u], ["추천 모델", /추천\s*모델|recommender models?/iu],
  ["Terraform", /\bterraform\b|테라폼/iu], ["Go", /\bgolang\b|\bGo(?=로|를|언어|\s+(?:HTTP|API|code|language|service|서버|핸들러|개발|경험)|$)|고\s*언어/u],
  ["Figma", /\bfigma\b|피그마/iu], ["Elasticsearch", /\belasticsearch\b|엘라스틱\s*서치/iu],
  ["PHP", /\bphp\b/iu], ["Laravel", /\blaravel\b|라라벨/iu],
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

const JOB_SECTION = /^(?:자격\s*요건|지원\s*자격|필수(?:\s*사항)?|우대(?:\s*사항)?|주요\s*업무|담당\s*업무|지원\s*문항|자기소개서|복리후생|근무조건|전형절차)\s*[:：]?$/u;
const LIST_MARKER = /^(?:[-•·▪*]\s*|\d+[.)\]]\s*)/u;
const QUESTION_LIKE = /(?:설명|기술|작성|서술|소개|말해|적어).*(?:세요|시오|주십시오)|지원\s*동기|입사\s*후\s*포부/u;

const ROLE_LIST = /^(?:(?:모집|채용|지원)(?:직무|분야|부문)|직무구분|모집직군|트랙)$/u;
const ROLE_HEADER = /^(?:(?:모집|채용|지원)[ \t]*(?:직무|분야|부문)|직무|직군|트랙|포지션)\s*[:：]\s*(.+)$/u;
const ROLE_SECTION = [
  [/^(?:주요업무|담당업무|업무내용|직무내용|역할|주요업무및역할|담당업무및역할|responsibilities)$/iu, "주요업무"],
  [/^(?:자격요건|자격사항|자격|지원자격|응시자격|필수(?:사항|요건|역량|자격)?|요건|기본자격|requiredqualifications|qualifications|requirements)$/iu, "자격요건"],
  [/^(?:우대(?:사항|요건|자격|조건)?|preferredqualifications|nicetohave)$/iu, "우대사항"],
  [/^(?:지원(?:서)?문항|제출문항|자기소개서(?:문항|항목)?|applicationquestions)$/iu, "지원 문항"],
];
const ROLE_SCOPE_LIMIT = 50000;
const ROLE_COUNT_LIMIT = 30;
const ROLE_BULLET = /^(?:[-•·▪*●ㆍ○]+\s*|\d+[.)\]]\s*)/u;

function roleSection(value) {
  const [label, hint] = value.split(/\s*[:：]\s*(.+)/u, 2);
  const compact = label.replace(/\s+/gu, "");
  const common = /^(?:공통|전직무(?:공통)?|모든직무(?:공통)?)/u.test(compact);
  const key = common ? compact.replace(/^(?:전직무|모든직무)?공통|^(?:전직무|모든직무)/u, "") : compact;
  const section = ROLE_SECTION.find(([pattern]) => pattern.test(key))?.[1];
  if (section) return { section, common, hint };
  if (common && /^(?:사항|항목)?$/u.test(key)) return { section: "", common, hint };
  return null;
}

function jobScopeRows(text) {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  return lines.map((line, index) => {
    const raw = line.trim();
    const decorated = /^(?:#{1,6}\s+|\[.+\]$|【.+】$|■\s*)/u.test(raw);
    const listed = ROLE_BULLET.test(raw);
    const label = raw.replace(/^(?:#{1,6}\s+|■\s*)/u, "").replace(ROLE_BULLET, "")
      .replace(/^[\[【]([^\]】]+)[\]】]\s*(.+)$/u, "$1: $2").replace(/^[\[【]|[\]】]$/gu, "").trim();
    const separated = index === 0 || !lines[index - 1].trim();
    return { label, decorated, listed, separated, section: roleSection(label) };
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
      if (row.section.common) active = common;
      section = active ? row.section.section : "";
      if (section && active.at(-1) !== section) active.push(section);
      if (section && row.section.hint) active.push(`- ${row.section.hint}`);
      continue;
    }
    const explicit = row.label.match(ROLE_HEADER)?.[1];
    const nextSection = rows[index + 1]?.section;
    const boundary = !row.listed && (row.decorated || row.separated || roleList.includes(row.label)) && nextSection && !nextSection.common;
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

export function selectJobPostingRole(posting, roleIndex) {
  const { text, source, title, organization, deadline } = posting;
  const scope = roleScopeFor(posting);
  if (!scope) return { text, source, title, organization, deadline };
  if (!Number.isInteger(roleIndex) || roleIndex < 0 || roleIndex >= scope.roles.length) throw new Error("지원 직무를 선택하세요.");
  const roleScope = { ...scope, selected: roleIndex };
  return { text: roleText(roleScope), source, title, organization, deadline, roleScope };
}

function jobRows(text, source) {
  const lines = linesWithSpans(text, source);
  const rows = [];
  let section = "";
  let codePoints;
  for (let index = 0; index < lines.length; index++) {
    let row = lines[index];
    const heading = JOB_SECTION.test(row.text.replace(LIST_MARKER, ""));
    if (heading) section = row.text;
    if (!heading && LIST_MARKER.test(row.text) && !QUESTION_LIKE.test(row.text) && !/문항|자기소개서/u.test(section)) {
      let following = lines[index + 1];
      while (following && /^[ \t]/u.test(following.span.quote) &&
        !LIST_MARKER.test(following.text) && !JOB_SECTION.test(following.text) && !QUESTION_LIKE.test(following.text)) {
        codePoints ??= [...text];
        const gap = codePoints.slice(row.span.end, following.span.start).join("");
        if (!/^(?:\r\n|\r|\n)$/u.test(gap)) break;
        row = {
          text: row.text + "\n" + following.text,
          span: { ...row.span, end: following.span.end, quote: row.span.quote + gap + following.span.quote },
        };
        following = lines[++index + 1];
      }
    }
    rows.push(row);
  }
  return rows;
}

export function parseJobDescription(text, source = "jd") {
  const requirements = [], questions = [], known = new Set(), knownQuestions = new Set();
  let section = "";
  for (const row of jobRows(text, source)) {
    const value = row.text.replace(LIST_MARKER, "");
    if (JOB_SECTION.test(value)) { section = value; continue; }
    const maxChars = value.match(/([\d,]+)\s*(?:자|글자)(?:\s*(?:이내|이하|제한|최대))?/u);
    const maxBytes = value.match(/([\d,]+)\s*(?:bytes?|바이트)/iu);
    const maxLines = value.match(/([\d,]+)\s*줄/u);
    const questionLike = /(?:설명|기술|작성|서술|소개|말해|적어).*(?:세요|시오|주십시오)|지원\s*동기|입사\s*후\s*포부/u.test(value);
    if (questionLike || (/(?:문항|자기소개서)/u.test(section) && (maxChars || maxBytes || maxLines))) {
      if (!knownQuestions.has(value)) {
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
    const relevantSection = /요건|자격|필수|우대|업무/u.test(section);
    if (/(?:복리후생|근무조건|전형절차)/u.test(section)) continue;
    if (!relevantSection && !/(?:필수|우대|경험|역량|능력|가능|숙련|이해|개발|구현)/u.test(value)) continue;
    const terms = termsIn(value);
    if (!terms.length && !relevantSection) continue;
    const identity = value.normalize("NFKC").toLowerCase().replace(/[\s.,·]/gu, "");
    if (known.has(identity) || value.length < 3) continue;
    known.add(identity);
    requirements.push({ id: `${source}-${requirements.length + 1}`, text: value, terms, priority: /우대/u.test(section + value) ? "preferred" : "required", span: row.span });
  }
  return { requirements, questions };
}

const BLOCKED_ACTIONS = [
  ["부정 표현", /없(?:었|습니다|다|지만|고|음|으)|(?:하지|되지|쓰지|하지는)\s*(?:않|못)|않았|못했|미경험|미구현|미개발|미검증|미적용|\b(?:not|never|without)\b/iu],
  ["계획·학습 단계", /계획|예정|검토\s*중|구상|준비\s*중|학습\s*중|착수\s*전|배정\s*전|후속\s*버전|추후|초안|제안(?:했|서|하|\s*단계)|(?:하기|전환|도입)\s*(?:위한|위해)|\b(?:plan(?:ned|ning)?|intend(?:ed)?|proposal|will|would)\b/iu],
  ["타인 수행", /(?:팀원|동료|타인|리드|데이터팀|다른\s*개발자)(?:이|가|은|는|의)|(?:외부|외주|협력|유지보수)\s*업체(?:에서|가|는|의)|(?:담당자|관리자|운영자|다른\s*(?:부서|팀))(?:이|가|은|는)(?!\s*되어)|\b(?:teammate|colleague|another developer)\b/iu],
  ["관심·기술 목록", /관심\s*기술|키워드\s*목록|기술\s*목록|후보군/u],
];

const TEAM_ACTION = /팀에서|팀은|팀이|팀의|팀\s*프로젝트|저희|우리가|\b(?:team|we)\b/iu;
const PERSONAL_ROLE = /저는|제가|본인이|본인\s*담당|직접|개인으로|단독으로|\bI\b/u;
const ENGLISH_DONE = /\b(?:built|developed|implemented|tested|designed|operated|configured|migrated|optimized|delivered|wrote|measured|profiled|automated|deployed|joined)\b/iu;
const ACTION = /구현|개발|개선|설계|측정|검증|운영|해결|분석|배포|제작|담당|기여|수행|작성|자동화|튜닝|조정|적용|전환|도입|구축|처리|추가|설정|복구|정제|유지보수|연결|스케줄링|관리|시험|테스트|확인|점검|사용|실행|활용|학습|빌드|만들|줄였|낮췄|붙였|고쳤|맡았|넣었|정했|구성|추적|유지|보장|보존|막았|제거|스캔|갱신|재발급|변경|반환|조회|계산|집계|산출|스트리밍|전송|교체|응답|나눴|호출|표시/u;
const DONE = /했|하였|되었|됐|낮췄|만들었|넣었|줄였|맡았|붙였|정했|고쳤|나눴|두었|뒀|냈|막았|완료|(?:감소|단축|절감|증가|향상|제거|개선|복구)\s*[.!?]?$/u;

function actionIssue(text) {
  const actionText = text.replace(/실행\s*계획/gu, "실행 정보");
  const blocked = BLOCKED_ACTIONS.find(([, pattern]) => pattern.test(actionText));
  if (blocked) return blocked[0];
  if (TEAM_ACTION.test(text) && !PERSONAL_ROLE.test(text)) return "개인 역할 확인 필요";
  return ENGLISH_DONE.test(text) || (ACTION.test(text) && DONE.test(text)) ? "" : "기술 언급";
}

const CONDITIONS = [
  ["개발·구현", /개발(?!자)|구현|\b(?:develop(?:ment|ing)|implementation)\b/iu,
    /(?:개발|구현|구축|자동화|제작|빌드)\s*(?:해|했(?!는지)|하[고였여]|함|완료|및|으로)|(?<!테스트\s)(?:코드|핸들러|엔드포인트|미들웨어|라우트)(?:를|을)?\s*.{0,12}작성\s*(?:해|했|하[고였여]|함|완료)|만들었|\b(?:built|developed|implemented)\b/iu],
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
  ["인덱스·쿼리 튜닝", /(?:쿼리|인덱스).{0,21}(?:튜닝|개선|조정)|(?:튜닝|개선).{0,16}(?:쿼리|인덱스)/u, /튜닝|인덱스.{0,12}(?:조정|개선|추가|재설계)|(?:쿼리|인덱스).{0,22}(?:지연|응답\s*시간).{0,22}(?:감소|단축|낮췄)/u],
  ["쿼리 조인", /조인|\bjoin\b/iu, /조인\s*(?:해|했|하[고였여]|함|을\s*(?:사용|적용|구현|작성))|(?:조인|\bjoin\b).{0,24}(?:쿼리|구문)(?:를|을)?\s*(?:작성|구현)\s*(?:해|했|하[고였여]|함|완료)|\bjoined\b/iu],
  ["집계", /집계|\baggregation\b|\bgroup\s+by\b/iu,
    /집계(?:를|을)?\s*(?:해|했|하[고였며여]|함|완료)|집계(?:하는|할)\s*(?:SQL|쿼리|질의)(?:를|을)?\s*작성|(?:일별|주별|월별|연도별).{0,28}계산하는\s*(?:SQL|쿼리)(?:를|을)?\s*작성|\bgroup\s+by\b|\b(?:sum|count|avg)\s*\(/iu],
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
  ["이미지 빌드", /(?:docker|도커|이미지|컨테이너).{0,18}(?:빌드|만들|생성|\bbuild\b)/iu,
    /빌드\s*(?:해|했|하[고였며여]|함|완료|한\s*(?:뒤|후)|[·/]\s*배포\s*자동화)|이미지.{0,12}(?:만들었|생성(?:해|했|하[고였며여]))|\bbuilt\b.{0,20}\bimages?\b/iu],
  ["배포", /배포(?!\s*장애)|\bdeploy(?:ment|ing)?\b/iu, /배포(?:해|했|하|함|완료|,|·)|배포(?:를|을)?\s*자동화|\bdeployed\b/iu],
  ["배포 자동화", /배포(?:를|을)?\s*자동화|자동(?:으로)?\s*배포|\b(?:automated|continuous)\s+deploy(?:ment|ments|ing)?\b/iu,
    /배포(?:를|을)?\s*자동화\s*(?:해|했|하[고였며여]|함|완료)|자동(?:으로)?\s*배포\s*(?:해|했|하[고였며여]|함|완료)|\bautomated\s+(?:image\s+)?deployments?\b/iu],
  ["백엔드", /백엔드|\bback[- ]?end\b/iu, /백엔드|\bback[- ]?end\b|서버|인증\s*모듈|(?:조회|내부|인증)\s*API/iu],
  ["이벤트 스트리밍", /스트리밍|\bstreaming\b/iu,
    /스트리밍\s*(?:해|했|하[고였며여도록]|함)|(?:이벤트|업데이트|상태).{0,12}(?:스트림으로|실시간으로)\s*(?:전송|보냈)|\bstreamed\b/iu],
  ["검색 API", /검색\s*(?:API|엔드포인트)|\bsearch\s+(?:API|endpoint)\b/iu,
    /검색\s*(?:API|엔드포인트|라우트)(?:를|을)?\s*(?:직접\s*)?(?:구현|개발|제작)|(?:built|implemented|developed).{0,24}\bsearch\s+(?:API|endpoint)\b/iu],
  ["커서 페이지네이션", /(?:커서|\b(?:cursor|keyset)\b).{0,28}(?:페이지|목록\s*조회|pagination)|(?:페이지네이션|pagination).{0,24}(?:커서|\b(?:cursor|keyset)\b)/iu,
    /커서.{0,16}(?:페이지|목록\s*조회)|(?:마지막|직전).{0,18}(?:ID|키|정렬\s*값).{0,24}(?:다음\s*페이지|next[_-]?cursor)|\b(?:keyset|cursor(?:[- ]based)?)\s+pagination\b|\bnext[_-]?cursor\b.{0,28}(?:페이지|반환|넘기|return)/iu],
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
    /(?:만료|expir(?:ation|y)).{0,22}(?:검증|확인|차단|거절|validat|verif)|(?:검증|validat|verif).{0,22}(?:만료|expir(?:ation|y))/iu],
  ["토큰 갱신", /(?:토큰|token).{0,16}(?:갱신|재발급|회전)|(?:갱신|재발급)\s*(?:토큰|token)|\brefresh\s+tokens?\b/iu,
    /(?:토큰|token).{0,24}(?:갱신|재발급|회전)\s*(?:해|했|하[고였며여]|함|완료|처리를?\s*(?:추가|구현))|\brefreshed\b.{0,16}\btokens?\b/iu],
  ["접근 권한 검사", /권한.{0,10}(?:검사|검증|확인|제어|체크)|접근(?:을)?\s*(?:제어|통제|권한)|인가(?:를|와|과)?\s*(?:검사|검증|체크|정책|로직|구현|처리|경험)|\b(?:rbac|authorization checks?|access controls?)\b/iu,
    /(?:권한|스코프|\bscope\b)(?:을|를)?\s*(?:검사|검증|체크|대조|제한)|접근(?:을)?\s*(?:제어|통제|차단|거절)|인가\s*(?:정책|로직|미들웨어)를?\s*(?:구현|적용|추가)|(?:implemented|enforced|checked).{0,20}\b(?:rbac|authorization checks?|access controls?)\b/iu],
  ["사전 서명 직접 업로드", /(?:사전\s*서명|미리\s*서명|\bpre[- ]?signed\b).{0,65}(?:업로드|\bupload\b)|(?:업로드|\bupload\b).{0,40}(?:사전\s*서명|미리\s*서명|\bpre[- ]?signed\b)/iu,
    /(?:사전\s*서명|미리\s*서명|\bpre[- ]?signed\b).{0,28}(?:\bPUT\b|\bPOST\b|\bPutObject\b|(?:브라우저|클라이언트).{0,28}(?:업로드|버킷))|(?:브라우저|클라이언트).{0,36}(?:업로드|\bPUT\b).{0,28}(?:사전\s*서명|\bpre[- ]?signed\b)|\bpre[- ]?signed\s+(?:upload|put)\b/iu],
  ["파일 업로드 후처리", /업로드.{0,8}후처리|업로드.{0,15}비동기\s*처리/u, /업로드.{0,60}(?:후처리|비동기|(?:추출|변환|처리)(?:하|했|을|를|하도록))/u],
  ["업로드 이벤트 연동", /업로드\s*이벤트|객체\s*생성\s*이벤트|\bObjectCreated\b/iu,
    /업로드.{0,22}(?:이벤트|알림|트리거).{0,25}(?:호출|실행|시작)|(?:이벤트\s*알림|이벤트\s*트리거).{0,30}(?:업로드|파일).{0,24}(?:호출|실행|시작)|\bObjectCreated\b.{0,25}(?:호출|실행|시작)/iu],
  ["비동기 흐름", /비동기/u, /비동기|이벤트\s*(?:알림|트리거).{0,25}(?:실행|호출)/u],
  ["캐시 적용", /캐시.{0,14}(?:적용|구현|구성|설계)/u, /캐시.{0,16}(?:적용|구현|구성|설계)\s*(?:해|했|하[고였며여]|함|완료)/u],
  ["세션 저장", /세션\s*(?:저장(?:소)?|보관|스토어)|\bsession\s+stor(?:e|age)\b/iu,
    /세션(?:을|를)?\s*(?:저장(?:소)?|보관|스토어)|\bsession\s+stor(?:e|age)\b/iu],
  ["테넌트 범위 유일성", /(?:테넌트|\btenant(?:_id)?\b).{0,36}(?:복합|유일|유니크|중복\s*방지|\bunique(?:ness)?\b)|(?:복합|유일|유니크|\bunique(?:ness)?\b).{0,28}(?:테넌트|\btenant(?:_id)?\b)/iu,
    /(?:테넌트|\btenant(?:_id)?\b).{0,40}(?:복합\s*(?:유일|유니크|\bunique\b)|(?:키|ID|함께|묶어).{0,20}(?:제약|유일|유니크|\bunique\b))|\bunique\s*\(\s*tenant_id\b|(?:테넌트|tenant).{0,16}(?:내에서만|별로).{0,22}(?:중복을\s*(?:방지|막)|유일)/iu],
  ["테넌트별 요청 제한", /(?:테넌트|\btenant(?:_id)?\b).{0,34}(?:(?:요청|호출량|호출\s*횟수).{0,12}(?:제한|한도)|속도\s*제한|\brate[- ]?limit\w*)|(?:요청\s*제한|\brate[- ]?limit\w*).{0,24}(?:테넌트|\btenant(?:_id)?\b)/iu,
    /(?:테넌트|\btenant(?:_id)?\b).{0,34}(?:(?:요청|호출량|호출\s*횟수).{0,14}(?:제한|한도|차단)|속도\s*제한|\brate[- ]?limit\w*|\b429\b)|(?:요청\s*제한|\brate[- ]?limit\w*).{0,24}(?:테넌트별|\bper[- ]tenant\b|\btenant_id\b)/iu],
  ["만료 정책", /만료/u, /만료|\bttl\b/iu],
  ["무효화 정책", /무효화/u, /무효화|(?:캐시|키).{0,12}삭제/u],
  ["장애 대응", /장애\s*대응|빌드\s*실패/u, /장애\s*(?:대응|해결|복구)|(?:장애|실패|오류).{0,35}(?:복구|해결)/u],
  ["재실행·재시작", /재실행|재시작/u, /재실행|재시작|체크포인트|(?:재)?시도\s*설정/u],
  ["재처리", /재처리|리플레이|\b(?:reprocess(?:ing)?|replay)\b/iu,
    /(?:재처리|리플레이)(?:를)?\s*(?:(?:해|했|하[고였며여]|함|완료)|(?:구현|자동화|설계)\s*(?:해|했|하[고였며여]|함|완료))|\b(?:reprocessed|replayed)\b|(?:implemented|automated).{0,18}\b(?:reprocessing|replay)\b/iu],
  ["드라이버 구현", /(?:드라이버|drivers?).{0,14}(?:개발|구현|제작|작성)|(?:develop(?:ment|ing)|implement(?:ation|ing)).{0,18}\bdrivers?\b/iu,
    /드라이버(?:\s*(?:모듈|코드))?(?:를|을)?\s*(?:직접\s*)?(?:개발|구현|제작|작성)\s*(?:해|했|하[고였며여]|함|완료)|(?:built|implemented|developed).{0,26}\bdrivers?\b(?!\s+(?:api|client|adapter|consumer|wrapper))/iu],
  ["P/Invoke 네이티브 호출", /\b(?:p\/invoke|pinvoke|dllimport|libraryimport)\b/iu,
    /\b(?:p\/invoke|pinvoke|dllimport|libraryimport)\b.{0,42}(?:호출|연동|선언|바인딩|\binvok\w*|\bcall\w*)|(?:호출|연동|선언|바인딩|\bcall\w*).{0,24}\b(?:p\/invoke|pinvoke|dllimport|libraryimport)\b/iu],
  ["데이터 파이프라인", /데이터\s*파이프라인|\betl\b/iu, /데이터\s*파이프라인|\betl\b|정제.{0,10}적재/iu],
  ["선행 태스크 성공 조건", /(?:선행|상위|다른\s*DAG|업스트림|upstream).{0,24}(?:성공|success).{0,28}(?:후속|하위|다운스트림|downstream)|\ball_success\b|(?:후속|하위|다운스트림|downstream).{0,35}(?:선행|상위|업스트림|upstream).{0,18}(?:성공|success)/iu,
    /\ball_success\b|(?:선행|상위|다른\s*DAG|업스트림|upstream).{0,22}(?:성공(?:해야|한\s*(?:뒤|후|경우|때)|이\s*확인돼야|\s*시(?:에만)?)|succeeded).{0,34}(?:후속|하위|다운스트림|downstream).{0,20}(?:실행|시작|진행)|(?:후속|하위|다운스트림).{0,26}(?:선행|상위|업스트림).{0,22}성공.{0,18}(?:실행|시작|진행)/iu],
  ["CronJob 동시 실행 정책", /\bconcurrencyPolicy\b|(?:\bcronjob\b|크론\s*잡).{0,30}(?:동시\s*실행|동시성|중복\s*실행|concurren)/iu,
    /\bconcurrencyPolicy\b.{0,20}(?:\b(?:forbid|replace|allow)\b|설정|지정|구성)|(?:\bcronjob\b|크론\s*잡).{0,34}(?:동시|중복|겹치).{0,16}(?:막았|방지|금지|실행하지|실행되지)|(?:이전|기존|실행\s*중인).{0,20}(?:작업|잡).{0,30}(?:새|다음).{0,18}(?:건너뛰|시작하지|차단)/iu],
  ["Lambda 동시 실행 상한", /\b(?:reserved concurrency|ReservedConcurrentExecutions)\b|예약\s*동시(?:성|\s*실행)|(?:\bLambda\b|람다\s*함수).{0,40}(?:최대\s*동시|동시.{0,14}(?:한도|상한|제한|최대))/iu,
    /\b(?:reserved concurrency|ReservedConcurrentExecutions|PutFunctionConcurrency)\b.{0,24}(?:설정|지정|적용|제한|[=:]\s*\d)|\b(?:set|configured)\b.{0,20}\breserved concurrency\b|예약\s*동시(?:성|\s*실행).{0,20}(?:설정|지정|적용|제한)|(?:최대\s*동시|동시.{0,16}(?:최대|상한|한도|제한)).{0,30}(?:설정|지정|적용|제한|차단|까지만)/iu],
  ["동일 트랜잭션", /(?<![가-힣])(?:한|같은|동일한?|단일|하나의)\s*(?:DB\s*)?트랜잭션|\b(?:same|single|one)\s+(?:database\s+)?transaction\b/iu,
    /(?<![가-힣])(?:한|같은|동일한?|단일|하나의)\s*(?:DB\s*)?트랜잭션.{0,42}(?:저장|기록|삽입|갱신|커밋|묶(?:었|어|도록)|처리(?:해|했|하고|하도록))|(?:저장|기록|삽입|갱신|커밋|변경).{0,24}(?<![가-힣])(?:같은|동일한?|단일|하나의)\s*(?:DB\s*)?트랜잭션|\b(?:wrote|stored|saved|committed|inserted|updated)\b.{0,55}\b(?:same|single|one)\s+(?:database\s+)?transaction\b/iu],
  ["트랜잭셔널 아웃박스", /(?:트랜잭셔널|트랜잭션)\s*(?:아웃\s*박스|\boutbox\b)|\btransactional\s+outbox\b/iu,
    /(?:트랜잭셔널\s*아웃\s*박스|\btransactional\s+outbox\b).{0,25}(?:구현|적용|도입|저장|기록|\bpattern\b)|(?:같은|동일한|하나의)\s*(?:DB\s*)?트랜잭션.{0,35}(?:아웃\s*박스|\boutbox\b).{0,24}(?:저장|기록|추가|적재)|\boutbox\b.{0,45}\b(?:same|single)\s+(?:database\s+)?transaction\b/iu],
  ["시점 기준 유효 가격", /(?:시점|시각|일시|시기|주문일|거래일|(?:발생|거래|주문)\s*시간).{0,32}(?:유효\s*가격|가격\s*이력|당시\s*가격)|(?:유효\s*가격|가격\s*이력).{0,36}(?:시점|시각|주문일|거래일)|\b(?:as[- ]of|temporal)\b.{0,26}(?:\bprice\w*\b|\bjoin\b)/iu,
    /(?:시점|시각|일시|주문일|거래일|(?:발생|거래|주문)\s*시간).{0,32}(?:유효\s*(?:시작|종료|구간|기간)|적용\s*(?:시작|종료|구간|기간)|valid_(?:from|to)).{0,28}(?:가격|조인|\bjoin\b)|(?:시점|시각|일시|주문일|거래일).{0,24}(?:기준|이전|이하|당시).{0,18}(?:가격|단가)|\b(?:asof|as[- ]of|temporal)\s+join\b.{0,45}\bpric\w*\b/iu],
  ["DB 연결을 반영하는 준비 상태 검사", /(?:readiness(?:\s*probe)?|준비\s*상태).{0,45}(?:postgre(?:sql|s)|데이터베이스|\bdb\b)|(?:postgre(?:sql|s)|데이터베이스|\bdb\b).{0,45}(?:readiness(?:\s*probe)?|준비\s*상태)/iu,
    /(?:readiness(?:\s*probe)?|준비\s*상태).{0,18}(?:postgre(?:sql|s)|데이터베이스|\bdb\b).{0,28}(?:연결|접속|\bconnection\b).{0,24}(?:실패|성공|검사|확인|반영|점검|\b503\b|\bfail\w*\b)|(?:postgre(?:sql|s)|데이터베이스|\bdb\b).{0,22}(?:연결|접속|\bconnection\b).{0,24}(?:실패|성공|검사|확인|점검|\bfail\w*\b).{0,22}(?:readiness(?:\s*probe)?|준비\s*상태)/iu],
  ["프레임워크·모듈 구조", /모듈\s*구조|네트워크\s*계층/u, /모듈\s*구조|네트워크\s*계층/u],
  ["메시지 순서", /순서|순차\s*(?:처리|배송)|\bordering\b/iu,
    /순서(?:를|가)?\s*(?:보장|유지|보존|보호)|순차\s*(?:처리|배송)|\border(?:ing)?\b.{0,18}\b(?:preserved|guaranteed)\b/iu],
  ["중복 방지", /중복.{0,12}(?:제거|방지|처리)|멱등|\bdedup(?:lication|licat(?:e|ing))?\b/iu,
    /중복.{0,16}(?:제거|방지|막았)|멱등(?:성)?(?:\s*키)?\s*(?:적용|사용|도입)|(?:이미\s*처리한|이미\s*처리된|같은\s*(?:ID|키)).{0,42}(?:건너뛰|중복|다시.{0,14}않도록)|\bdeduplicated\b/iu],
  ["보안 검사 자동화", /(?:보안|취약점|시크릿|비밀|의존성).{0,24}(?:검사|스캔|점검|탐지).{0,18}(?:자동|워크플로|CI)|(?:자동|워크플로|CI).{0,22}(?:보안|취약점|시크릿|비밀).{0,15}(?:검사|스캔|점검|탐지)/iu,
    /(?:보안|취약점|시크릿|비밀|의존성).{0,17}(?:검사|스캔|점검|탐지)(?:를|을)?\s*(?:자동화|자동\s*실행|실행하도록\s*(?:CI|워크플로))|(?:보안|취약점|시크릿|비밀|의존성)(?:을|를)?\s*자동(?:으로)?\s*(?:검사|스캔|점검|탐지)|\bautomated\s+(?:vulnerability|secret|security|dependency)\s+scans?\b/iu],
  ["푸시 트리거", /푸시\s*(?:마다|이벤트|시)|\bpush\s*(?:이벤트|트리거)|on\s*:\s*push\b/iu,
    /(?:푸시\s*(?:마다|이벤트|시)|\bpush\s*(?:이벤트|트리거)).{0,32}(?:실행|연결|설정|자동)|on\s*:\s*push\b/iu],
  ["모델 학습", /모델을?\s*(?:직접\s*)?학습/u, /모델을?\s*(?:직접\s*)?학습/u],
  ["모델 서빙", /서빙/u, /서빙/u],
  ["테스트", /테스트|\btests?(?:ing)?\b/iu, /테스트|시험|\btests?(?:ing|ed)?\b/iu],
  ["타임아웃 검증", /(?:타임\s*아웃|\btimeout\b).{0,28}(?:검증|테스트|시험)/iu,
    /(?:타임\s*아웃|\btimeout\b).{0,32}(?:검증|테스트|시험)|(?:검증|테스트|시험).{0,28}(?:타임\s*아웃|\btimeout\b)/iu],
  ["협업", /협업|커뮤니케이션|의사소통/u, /협업|커뮤니케이션|의사소통|코드\s*리뷰/u],
  ["성능 개선", /성능.{0,12}(?:개선|향상|최적화)|(?:개선|최적화).{0,12}성능|최적화|병목.{0,12}(?:해결|개선)|performance optimization/iu,
    /성능.{0,12}(?:개선|향상|최적화)|(?:최적화|튜닝)(?:해|했|하|함|으로)|(?:지연|응답\s*시간|latency).{0,25}(?:감소|단축|낮췄|줄였)|처리량.{0,20}(?:증가|향상)|\boptimized\b/iu],
];

const REVIEW_CONDITIONS = [
  ["경력 기간", /\d+\s*(?:년|개월)/u],
  ["수치 기준", /\d+(?:\.\d+)?\s*(?:%|퍼센트|건|초|ms)\s*(?:이상|이하|초과|미만)/iu],
  ["기술 버전", /(?:c\+\+|c#|python|react|\.net|typescript|javascript|postgres(?:ql)?|redis|mysql|kafka|docker|spring(?:\s+(?:boot|batch|mvc))?|fastapi|node\.?js|vue|java|kotlin|swift(?:ui)?|airflow|kubernetes|k8s)\s*v?\d|\bv\d+(?:\.\d+)*\b|\d+(?:\.\d+)*\s*(?:버전|이상|이하|초과|미만|\+)|버전\s*(?:조건|범위|\d)/iu],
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

function partRanges(text) {
  const boundary = /(?:\r\n|[\r\n;]|[.!?]+(?=\s|$)|(?<!\d),(?!\d)|,(?=\s)|(?<!까)지만|않았고|언급했(?:고|으며)|(?:했고|했으며|하였고|하였으며)(?=\s*(?:저는|제가|본인이|동료|다른\s*팀|팀원|팀에서|다음|후속|그\s|해당\s))|(?:만들고|구현하고|개발하고|연결하고|적용하고)(?=\s*(?:별도|다른)\s))/gu;
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(boundary)) {
    if (match[0].startsWith(",")) {
      const preceding = text.slice(start, match.index);
      if (!DONE.test(preceding) && !/(?:이고|이며|없고|않고)\s*$/u.test(preceding)) continue;
    }
    const end = match.index + match[0].length;
    if (text.slice(start, end).trim()) parts.push([start, end]);
    start = end;
  }
  if (text.slice(start).trim()) parts.push([start, text.length]);
  return parts;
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
  for (let index = 2; index < tokens.length; index++) {
    const component = /^(캐시|파이프라인|모듈|서비스|작업|프로젝트|테이블|버킷|엔드포인트|컴포넌트|페이지)(?:를|을|에|의|는|에서|와|과)?$/u.exec(tokens[index]);
    if (!component) continue;
    const modifiers = tokens.slice(index - 2, index);
    if (modifiers.some(word => /^(?:이|그|해당|같은|관련|새로운|기존|다른|하나의|위의)$/u.test(word))) continue;
    names.push([...modifiers, component[1]].join(" "));
  }
  return names;
}

function indexEvidence(item, cache) {
  let literals = cache.get(item.text);
  if (!literals) {
    let previousEndpoint = null;
    literals = partRanges(item.text).map(([start, end]) => {
      const text = item.text.slice(start, end);
      const issue = actionIssue(text);
      const terms = termsIn(text);
      const endpoint = issue ? null : namedEndpoint(text);
      const contexts = issue ? [] : namedWork(text);
      if (endpoint) contexts.push(endpoint);
      else if (!issue && previousEndpoint && terms.includes("SSE") && /응답|\bresponse\b/iu.test(text) && !/다른|별도/u.test(text)) {
        contexts.push(previousEndpoint);
      }
      previousEndpoint = endpoint;
      return {
        start, end, terms, issue,
        conditions: issue ? [] : CONDITIONS.filter(([, , evidence]) => evidence.test(text)).map(([label]) => label),
        contexts,
      };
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

function requirementBranches(requirement, terms) {
  const parts = requirement.text.split(/(?:또는|혹은|\bor\b)/iu);
  const branches = [];
  let sharedConditions = [];
  let sharedManual = [];
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index];
    const branchTerms = parts.length === 1 ? terms : matchingTerms(termsIn(part));
    const conditions = CONDITIONS.filter(([, request]) => request.test(part)).map(([label]) => label);
    const manualConditions = REVIEW_CONDITIONS.filter(([, request]) => request.test(part)).map(([label]) => label);
    if (conditions.every(condition => GENERAL_CONDITIONS.has(condition)) &&
      /방식|패턴|프로토콜|정책|알고리즘|호환성|제약/u.test(part)) {
      manualConditions.push("세부 구현 방식");
    }
    const hasOwnAction = conditions.length > 0 || manualConditions.length > 0 || ACTION.test(part);
    // In a list such as "Redis 또는 Memcached로 캐시 구현", the bare technology shares the following predicate.
    if (hasOwnAction || index === parts.length - 1) {
      sharedConditions = conditions;
      sharedManual = manualConditions.filter(label => label !== "기술 버전");
    }
    const joint = /함께|동시에|결합|연동|연계|(?:와|과|·|및).{0,40}(?:(?:으로|로)(?=\s)|(?:을|를)\s*(?:사용|이용|활용|통합))/u.test(part) ||
      conditions.includes("이벤트 스트리밍") || conditions.includes("업로드 이벤트 연동") ||
      conditions.includes("연결 종료 시 정리") || branchTerms.includes("SSE");
    branches.unshift({
      text: part, terms: branchTerms, joint: joint && branchTerms.length > 1,
      conditions: hasOwnAction ? conditions : sharedConditions,
      manualConditions: hasOwnAction ? manualConditions : sharedManual,
    });
  }
  return branches;
}

function workGroups(clauses) {
  const groups = clauses.map(clause => [clause]);
  const groupByName = new Map();
  for (const [index, clause] of clauses.entries()) {
    const prior = clauses[index - 1];
    if (prior?.item === clause.item && prior.end === clause.start) {
      const statement = clause.item.text.slice(clause.start, clause.end);
      const reference = /^\s*(?:해당|같은)\s*(핸들러|모듈|엔드포인트|라우트)/u.exec(statement);
      if (reference && prior.item.text.slice(prior.start, prior.end).includes(reference[1])) groups.push([prior, clause]);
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
    const supporting = branch.joint ? relevant.filter(group => branch.terms.every(term => group.terms.has(term))) : relevant;
    const missingTerms = branch.terms.filter(term => !relevant.some(group => group.terms.has(term)));
    const missingConditions = conditions.filter(condition => !supporting.some(group => group.conditions.has(condition)));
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
      a.missingTerms.length + a.missingConditions.length - b.missingTerms.length - b.missingConditions.length)[0] ?? assessed[0];
}

export function matchRequirements(workspace, requirements = parseJobDescription(workspace.research?.jdText ?? "").requirements) {
  const evidence = workspace.facts.map(fact => ({
    text: fact.text, source: fact.source, factId: fact.id, verified: fact.verified && Boolean(fact.source.trim()),
    repositoryObservation: fact.text.startsWith("공개 저장소 ") && fact.source.startsWith("https://github.com/"),
  }));
  const cache = new Map();
  const indexedFacts = evidence.map(item => indexEvidence(item, cache));
  const unasserted = new Set(indexedFacts.flat().filter(clause => clause.item.verified &&
    ["부정 표현", "계획·학습 단계", "타인 수행"].includes(clause.issue))
    .flatMap(clause => scopeWords(clause.item.text.slice(clause.start, clause.end))));
  const related = [];
  for (const page of workspace.research?.portfolio?.pages ?? []) {
    related.push(indexEvidence({ text: page.text, source: workspace.research.portfolio.filename, page: page.page, verified: false }, cache));
  }
  for (const question of workspace.questions) {
    const revision = question.revisions.find(row => row.id === question.approvedRevisionId);
    if (!revision) continue;
    for (const fact of indexedFacts) {
      if (!fact[0]?.item.verified || !revision.factIds.includes(fact[0].item.factId)) continue;
      const original = fact[0].item;
      related.push(indexEvidence({
        ...original, text: revision.text, supportedTerms: [...new Set(fact.flatMap(clause => clause.terms))],
        source: "확정본: " + question.title + " · " + original.source, revisionId: revision.id,
      }, cache));
    }
  }

  const indexed = [...indexedFacts, ...related].map((clauses, order) => ({ clauses, order, terms: new Set(clauses.flatMap(row => row.terms)) }));
  const groupIndex = byTerm(workGroups(indexedFacts.flat().filter(row => !row.issue)));
  const evidenceIndex = byTerm(indexed);
  const sections = new Map(indexed.flatMap(row => row.clauses.map(clause => [clause, row])));
  const factsById = new Map(evidence.filter(item => item.verified).map(item => [item.factId, item]));

  return requirements.map(requirement => {
    const terms = matchingTerms(requirement.terms);
    const parts = requirement.text.split(/(?<=경험|경력|역량)(?:과|와|\s+및)\s*/u);
    const checks = parts.map(part => {
      const partTerms = parts.length === 1 ? terms : matchingTerms(termsIn(part));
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
    const scopedConditions = conditions.filter(label => label !== "개발·구현");
    const recommendationConditions = scopedConditions.length ? scopedConditions : conditions;
    const unknownScope = terms.length > 0 && checks.some(check => check.unknownScope);
    const conditionReview = manualConditions.length > 0 || !terms.length || unknownScope;
    const contextProofs = conditions.length ? new Set(rowsForTerms(terms, groupIndex)
      .filter(group => group.clauses.length > 1)
      .flatMap(group => group.clauses).filter(row => conditions.some(label => row.conditions.includes(label)))) : new Set();
    const relevantEvidence = new Set(rowsForTerms(terms, evidenceIndex));
    for (const proof of contextProofs) relevantEvidence.add(sections.get(proof));

    const matches = [...relevantEvidence].sort((a, b) => a.order - b.order).flatMap(({ clauses, terms: mentioned }) => {
      const matchedTerms = terms.filter(term => mentioned.has(term));
      const candidates = clauses.filter(clause => matchedTerms.some(term => clause.terms.includes(term)) || contextProofs.has(clause));
      if (!candidates.length) return [];
      const proofs = candidates.filter(clause => !clause.issue);
      const strongTerms = matchedTerms.filter(term => proofs.some(clause => clause.terms.includes(term)));
      const supporting = recommendationConditions.length
        ? proofs.filter(row => recommendationConditions.some(label => row.conditions.includes(label))) : proofs;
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
      ...match, requirement: row.text, priority: row.priority, status: row.status,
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
  return matches.filter(row => row.status !== "covered").sort((a, b) => (a.priority === "required" ? 0 : 2) + (a.status === "missing" ? 0 : 1) - ((b.priority === "required" ? 0 : 2) + (b.status === "missing" ? 0 : 1))).map((row, index) => ({ priority: index + 1, requirementId: row.id, text: `${row.priority === "required" ? "필수" : "우대"} · ${row.text}`, action: row.status === "weak" ? "원문의 역할·행동·결과를 확인하여 사실 원장에 근거를 등록하세요." : "실제 경험의 출처를 찾아 등록하세요. 경험이 없다면 답변에 보유 역량으로 쓰지 마세요.", reason: row.reason, span: row.span }));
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
  obj(value, ["jdText", "officialSources", "portfolio", "github", "dart", "requirementLinks", "jobPosting"]); str(value.jdText); list(value.officialSources, 30);
  if (value.jobPosting !== undefined) {
    const { source, title, organization, deadline, roleScope } = value.jobPosting ?? {};
    obj(value.jobPosting, ["source", "title", "organization", "deadline", "roleScope"]);
    str(source, 500); str(title, 400); str(organization, 400); str(deadline, 10);
    if (source && (source !== source.trim() || !postingSources.some(pattern => pattern.test(source)))) error();
    if (deadline) {
      const date = new Date(`${deadline}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(deadline) || deadline.startsWith("0000") ||
          !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== deadline) error();
    }
    if (roleScope !== undefined) {
      obj(roleScope, ["rawText", "commonText", "roles", "selected"]);
      str(roleScope.rawText, ROLE_SCOPE_LIMIT); str(roleScope.commonText, ROLE_SCOPE_LIMIT); list(roleScope.roles, ROLE_COUNT_LIMIT);
      if (roleScope.roles.length < 2 || !Number.isInteger(roleScope.selected) || roleScope.selected < 0 || roleScope.selected >= roleScope.roles.length) error();
      for (const role of roleScope.roles) { obj(role, ["title", "text"]); str(role.title, 80); str(role.text, ROLE_SCOPE_LIMIT); if (!role.title.trim()) error(); }
      if (roleText(roleScope) !== value.jdText || roleScope.roles.reduce((total, role) => total + role.text.length, roleScope.commonText.length) > 2 * ROLE_SCOPE_LIMIT) error();
    }
  }
  if (value.requirementLinks !== undefined) {
    list(value.requirementLinks, 500);
    for (const link of value.requirementLinks) {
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
  if (result.requirementLinks?.length) {
    const active = new Set(parseJobDescription(result.jdText).requirements.map(row => JSON.stringify([row.priority, row.text])));
    result.requirementLinks = result.requirementLinks.filter(row => active.has(JSON.stringify([row.priority, row.text])));
  }
  return result;
}
