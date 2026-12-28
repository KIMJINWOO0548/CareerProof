"""Extract reviewable Korean job requirements from HTML or a public posting URL."""

import http.client
import ipaddress
import json
import re
import socket
import ssl
import time
from datetime import date
from html.parser import HTMLParser
from itertools import pairwise
from typing import NamedTuple
from urllib.parse import parse_qs, urljoin, urlsplit

from .drafts import PRIVATE_TEXT

FETCH_LIMIT = 2 * 1024 * 1024
HTML_LIMIT = 1024 * 1024
TEXT_LIMIT = 50_000
TIMEOUT = 8
MAX_REDIRECTS = 2
HOSTS = {
    "wanted.co.kr": "wanted",
    "www.wanted.co.kr": "wanted",
    "recruit.wanted.co.kr": "wanted",
    "jobkorea.co.kr": "jobkorea",
    "www.jobkorea.co.kr": "jobkorea",
    "saramin.co.kr": "saramin",
    "www.saramin.co.kr": "saramin",
    "talent.hyundai.com": "hyundai",
    "www.skcareers.com": "sk",
    "recruit.kakaobank.com": "kakaobank",
}
FALLBACK = "공고에서 HTML이나 원문을 복사해 가져오세요."
HYUNDAI_FIELDS = {
    "recuCls": r"[0-9]{1,8}",
    "recuType": r"[A-Z][0-9]",
    "recuYy": r"[0-9]{4}",
}


class JobPostingError(Exception):
    def __init__(self, status, message, code):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


class PostingURL(NamedTuple):
    host: str
    path: str
    board: str
    posting_id: str

    @property
    def url(self):
        return f"https://{self.host}{self.path}"


def canonical_posting_url(value):
    error = JobPostingError(
        422,
        f"지원하는 채용 사이트의 HTTPS 공고 상세 URL을 입력하세요. {FALLBACK}",
        "unsupported_job_url",
    )
    if not isinstance(value, str) or not (0 < len(value) <= 4096):
        raise error
    value = value.strip()
    if "\\" in value or any(ord(char) <= 32 or ord(char) == 127 for char in value):
        raise error
    try:
        url = urlsplit(value)
        host = url.hostname
        if url.scheme != "https" or url.netloc.lower() not in (host, f"{host}:443"):
            raise error
    except ValueError:
        raise error from None
    board = HOSTS.get(host)
    path = url.path.rstrip("/")
    if board == "wanted" and (match := re.fullmatch(r"/wd/([0-9]{1,18})", path)):
        return PostingURL(host, path, board, match[1])
    if board == "jobkorea" and (
        match := re.fullmatch(r"/Recruit/GI_Read/([0-9]{1,18})", path, re.IGNORECASE)
    ):
        return PostingURL(host, f"/Recruit/GI_Read/{match[1]}", board, match[1])
    if board == "saramin" and path in {
        "/zf_user/jobs/relay/view",
        "/zf_user/jobs/view",
    }:
        try:
            ids = parse_qs(url.query, keep_blank_values=True, max_num_fields=40).get(
                "rec_idx", []
            )
        except ValueError:
            raise error from None
        if len(ids) == 1 and re.fullmatch(r"[0-9]{1,18}", ids[0]):
            return PostingURL(host, f"{path}?rec_idx={ids[0]}", board, ids[0])
    if board == "hyundai" and path == "/apply/applyView.hc":
        try:
            params = parse_qs(url.query, keep_blank_values=True, max_num_fields=40)
        except ValueError:
            raise error from None
        key_parts = []
        for name, pattern in HYUNDAI_FIELDS.items():
            values = params.get(name, [])
            if len(values) != 1 or not re.fullmatch(pattern, values[0]):
                raise error
            key_parts.append(f"{name}={values[0]}")
        key = "&".join(key_parts)
        return PostingURL(host, f"{path}?{key}", board, key)
    if board == "sk" and (
        match := re.fullmatch(r"/Recruit/Detail/(R[0-9]{6})", path, re.IGNORECASE)
    ):
        posting_id = match[1].upper()
        return PostingURL(host, f"/Recruit/Detail/{posting_id}", board, posting_id)
    if board == "kakaobank" and (match := re.fullmatch(r"/jobs/([0-9]{1,18})", path)):
        return PostingURL(host, path, board, match[1])
    raise error


def remaining(deadline):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise TimeoutError
    return seconds


class PublicConnection(http.client.HTTPSConnection):
    def __init__(self, host, deadline):
        super().__init__(host, timeout=remaining(deadline))
        self.deadline = deadline

    def connect(self):
        # Resolve once, then connect only to a public address using the board's TLS name.
        rows = socket.getaddrinfo(self.host, 443, type=socket.SOCK_STREAM)
        addresses = dict.fromkeys(ipaddress.ip_address(row[4][0]) for row in rows)
        if not addresses or any(
            not address.is_global or address.is_multicast or address.is_reserved
            for address in addresses
        ):
            raise OSError("non-public address")
        context = ssl.create_default_context()
        for address in addresses:
            try:
                conn = socket.create_connection(
                    (str(address), 443), remaining(self.deadline)
                )
                with conn:
                    conn.settimeout(remaining(self.deadline))
                    self.sock = context.wrap_socket(conn, server_hostname=self.host)
                return
            except OSError:
                pass
        raise OSError("could not connect to the public posting")


def redirect_posting(posting, location):
    try:
        target = canonical_posting_url(urljoin(posting.url, location or ""))
    except (ValueError, JobPostingError):
        return None
    if (target.board, target.posting_id) != (posting.board, posting.posting_id):
        return None
    return target


def unavailable_posting():
    return JobPostingError(
        502, f"공개 공고 본문을 읽지 못했습니다. {FALLBACK}", "job_fetch_unavailable"
    )


def get_posting_response(host, path, deadline, content_types, extra_headers=None):
    connection = None
    try:
        connection = PublicConnection(host, deadline)
        connection.connect()
        sock = connection.sock
        sock.settimeout(remaining(deadline))
        connection.request(
            "GET",
            path,
            headers={
                "Accept": ", ".join(content_types),
                "Accept-Encoding": "identity",
                "User-Agent": "CareerProof/1.0",
                **(extra_headers or {}),
            },
        )
        sock.settimeout(remaining(deadline))
        with connection.getresponse() as response:
            if response.status in {301, 302, 303, 307, 308}:
                return None, response.getheader("Location")
            if (
                response.status == 200
                and response.headers.get_content_type() in content_types
                and response.getheader("Content-Encoding", "identity").lower()
                == "identity"
            ):
                data = bytearray()
                while len(data) <= FETCH_LIMIT:
                    sock.settimeout(remaining(deadline))
                    chunk = response.read1(min(64 * 1024, FETCH_LIMIT + 1 - len(data)))
                    if not chunk:
                        return data, response.headers.get_content_charset()
                    data.extend(chunk)
    except (OSError, http.client.HTTPException, ValueError):
        pass
    finally:
        if connection is not None:
            connection.close()
    raise unavailable_posting()


def fetch_posting_json(host, path, deadline, extra_headers=None):
    data, _ = get_posting_response(
        host, path, deadline, ("application/json",), extra_headers
    )
    if data is not None:
        try:
            value = json.loads(data)
            if isinstance(value, dict):
                return value
        except (ValueError, RecursionError):
            pass
    raise unavailable_posting()


def hyundai_record(posting, deadline):
    # Use the same anonymous request and visibility check as the official detail page.
    headers = {"X-HKMC-SERVICE": "HM", "X-HKMC-TOKEN": "null"}
    query = f"hgrCd=1&lang=ko&{posting.posting_id}"

    def field(endpoint, key):
        response = fetch_posting_json(
            posting.host, f"/api/rec/{endpoint}?{query}", deadline, headers
        )
        data = response.get("data")
        value = data.get(key) if isinstance(data, dict) else None
        if response.get("status") != 200 or not isinstance(value, dict):
            raise unavailable_posting()
        return value

    visibility = field("AP-HM-FO-02900", "applySecret")
    if visibility.get("recuNoticeSecretYn") != "N":
        raise unavailable_posting()
    record = field("AP-HM-FO-02800", "applyInfo")
    expected = parse_qs(posting.posting_id)
    if (
        record.get("recuNoticeSecretYn") != "N"
        or record.get("secretLoginYn") == "Y"
        or any(str(record.get(key)) != values[0] for key, values in expected.items())
    ):
        raise unavailable_posting()
    end = record.get("applyEndDt")
    end = (
        re.sub(r"^([0-9]{4})([0-9]{2})([0-9]{2})$", r"\1-\2-\3", end)
        if isinstance(end, str)
        else ""
    )
    return {
        "title": record.get("recuNoticeNm"),
        "hiringOrganization": "현대자동차",
        "validThrough": end,
        "description": record.get("recuNoticeWebCont"),
        "responsibilities": record.get("privJdDtl"),
        "qualifications": record.get("privMustReq"),
        "preferred": record.get("prefReq"),
    }


def kakaobank_record(posting, deadline):
    record = fetch_posting_json(
        posting.host, f"/api/recruits/{posting.posting_id}", deadline
    )
    if str(record.get("recruitNoticeSn")) != posting.posting_id:
        raise unavailable_posting()
    return {
        "title": record.get("recruitNoticeName"),
        "hiringOrganization": "카카오뱅크",
        "validThrough": record.get("receiveEndDatetime"),
        "description": record.get("contents"),
    }


def fetch_job_posting(posting):
    deadline = time.monotonic() + TIMEOUT
    if posting.board == "hyundai":
        return hyundai_record(posting, deadline), posting.url
    if posting.board == "kakaobank":
        return kakaobank_record(posting, deadline), posting.url

    visited = set()
    for _ in range(MAX_REDIRECTS + 1):
        if posting.url in visited:
            break
        visited.add(posting.url)
        data, charset_or_location = get_posting_response(
            posting.host, posting.path, deadline, ("text/html", "application/xhtml+xml")
        )
        if data is not None:
            return decode_html(data, charset_or_location), posting.url
        target = redirect_posting(posting, charset_or_location)
        if target is None:
            break
        posting = target
    raise unavailable_posting()


def decode_html(data, charset):
    if not charset:
        match = re.search(
            rb"<meta\b[^>]*charset\s*=\s*['\"]?([a-z0-9_-]+)",
            data[:4096],
            re.IGNORECASE,
        )
        charset = match[1].decode("ascii") if match else "utf-8-sig"
    if charset.lower() in {"euc-kr", "euc_kr", "ks_c_5601-1987", "cp949"}:
        return data.decode("cp949", errors="replace")
    return data.decode("utf-8-sig", errors="replace")


BLOCKS = {
    "address",
    "article",
    "br",
    "dd",
    "div",
    "dl",
    "dt",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "li",
    "main",
    "ol",
    "p",
    "section",
    "table",
    "td",
    "th",
    "tr",
    "ul",
}
IGNORED = {
    "aside",
    "footer",
    "form",
    "iframe",
    "nav",
    "noscript",
    "style",
    "svg",
    "template",
}
VOID = {
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
}


class PostingMarkup(HTMLParser):
    def __init__(self, markup, sk=False):
        super().__init__()
        self.sk = sk
        self.parts = []
        self.schemas = []
        self.headings = []
        self.meta = {}
        self.skip = []
        self.schema = None
        self.title_tag = None
        self.title = []
        try:
            self.feed(markup)
            self.close()
        except (AssertionError, ValueError):
            raise JobPostingError(
                422,
                "공고 HTML을 읽지 못했습니다. 보이는 공고 원문을 직접 붙여 넣으세요.",
                "invalid_job_html",
            ) from None

    def parse_html_declaration(self, index):
        try:
            return super().parse_html_declaration(index)
        except AssertionError:
            if not self.rawdata.startswith("<![", index):
                raise
            # Older HTMLParser releases assert on bogus marked sections.
            return self.parse_bogus_comment(index)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if (
            self.skip
            or tag in IGNORED
            or tag == "script"
            or "hidden" in attrs
            or attrs.get("aria-hidden") == "true"
        ):
            if tag in VOID:
                return
            content_type = (attrs.get("type") or "").split(";", 1)[0].strip().lower()
            if (
                not self.skip
                and tag == "script"
                and content_type == "application/ld+json"
            ):
                self.schema = []
            self.skip.append(tag)
            return
        if tag in BLOCKS:
            self.parts.append("\n")
        if tag in {"h2", "h3", "h4", "h5", "h6"}:
            self.parts.append("#" * int(tag[1]) + " ")
        elif tag == "th" and attrs.get("scope") == "row":
            self.parts.append("## ")
        elif tag == "li":
            self.parts.append("- ")
        if (not self.sk and tag == "h1") or (
            self.sk
            and tag == "h2"
            and "box-title" in (attrs.get("class") or "").split()
        ):
            self.title_tag = tag
            self.title = []
        if (
            tag == "meta"
            and (key := attrs.get("property") or attrs.get("name")) == "og:title"
        ):
            self.meta[key] = attrs.get("content") or ""

    def handle_endtag(self, tag):
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.pop()
            if not self.skip and self.schema is not None:
                self.schemas.append("".join(self.schema))
                self.schema = None
            return
        if tag in BLOCKS:
            self.parts.append("\n")
        if tag == self.title_tag:
            self.headings.append("".join(self.title))
            self.title_tag = None

    def handle_data(self, data):
        if self.skip:
            if self.schema is not None:
                self.schema.append(data)
            return
        self.parts.append(data)
        if self.title_tag:
            self.title.append(data)

    def role_lines(self):
        return [
            line
            for raw in "".join(self.parts).splitlines()
            if (line := clean_text(raw))
        ]

    def lines(self):
        return [
            line
            for row in self.role_lines()
            if (line := re.sub(r"^(?:#{2,6}|-)(?:\s+|$)", "", row))
        ]


def clean_text(text):
    if not isinstance(text, str):
        return ""
    return " ".join(re.sub(r"[\uD800-\uDFFF\u200B\uFEFF]", "", text).split())


HEADINGS = {
    "organization": ["회사명", "기업명", "채용 기업", "채용 회사", "company name"],
    "business": [
        "사업 영역",
        "사업 분야",
        "사업 내용",
        "주요 사업",
        "주요 사업 영역",
        "주요 사업 분야",
        "주요 사업 내용",
        "업종",
        "industry",
    ],
    "주요업무": [
        "주요 업무",
        "담당 업무",
        "담당할 업무",
        "담당 업무 및 역할",
        "업무 내용",
        "직무 내용",
        "직무 상세",
        "responsibilities",
        "key responsibilities",
        "duties",
    ],
    "자격요건": [
        "자격 요건",
        "응시 자격",
        "지원 자격",
        "필수 사항",
        "필수 요건",
        "필수 자격요건",
        "필수 역량",
        "필수 경험과 역량",
        "필요 역량 및 경험",
        "공통 요건",
        "공통 응시자격",
        "공통 지원자격",
        "공통 자격요건",
        "기본 자격",
        "requirements",
        "qualifications",
        "required qualifications",
        "minimum qualifications",
    ],
    "우대사항": [
        "우대 사항",
        "우대 요건",
        "우대 조건",
        "기본 우대",
        "공통 우대 사항",
        "우대 자격",
        "preferred qualifications",
        "nice to have",
    ],
    "지원 문항": [
        "지원 문항",
        "지원서 문항",
        "자기소개서",
        "자기소개서 문항",
        "자기소개서 항목",
        "제출 문항",
        "application questions",
    ],
    "지원 안내": [
        "지원 안내",
        "지원 방법",
        "접수 방법",
        "제출 서류",
        "How to Apply",
        "Application Instructions",
        "Required Documents",
        "Please Read Before Applying",
    ],
    "전형절차": [
        "전형 절차",
        "전형 단계",
        "Application Process",
        "Selection Process",
        "Hiring Process",
        "Recruiting Process",
    ],
    "마감일": [
        "마감일",
        "마감 일시",
        "접수 마감",
        "접수 마감일",
        "접수 종료",
        "접수 종료 일시",
        "지원 마감일",
        "application deadline",
    ],
    "접수 기간": [
        "지원 기간",
        "접수 기간",
        "지원서 접수",
        "원서 접수 기간",
        "응시원서 접수 기간",
    ],
    "": [
        "근무 조건",
        "근무 기간",
        "근무 관련 정보",
        "지원 관련 정보",
        "근무 형태",
        "근무 지역",
        "근무지",
        "복리후생",
        "기타 사항",
        "기타",
        "조직 소개",
        "업무 환경 및 문화",
        "기술 스택",
        "기술 스택 툴",
        "기술 스택 • 툴",
        "포지션 상세",
        "태그",
        "상세 정보 더 보기",
        "채용담당자",
        "About the job",
        "Who We're Looking For",
    ],
}
SECTIONS = {
    re.sub(r"\s+", "", alias).casefold(): key
    for key, aliases in HEADINGS.items()
    for alias in aliases
}
PREFIX = re.compile(r"^(?:[-•·▪*●ㆍ○📋✅✔◆◇▶]+\s*|[0-9]{1,2}[.)\]]\s*)")
DATE = re.compile(
    r"(?<![0-9])([0-9]{4})\s*(?:[.\-/]|년)\s*([0-9]{1,2})\s*(?:[.\-/]|월)\s*([0-9]{1,2})(?![0-9])"
)
CLOCK = re.compile(
    r"^(?:[Tt]|\s*[.일]?\s*(?:\([월화수목금토일](?:요일)?\)\s*)?)"
    r"(?:(오전|오후)\s*)?([0-9]{1,2})(?::([0-9]{2})(?::([0-9]{2})(?:\.[0-9]+)?)?"
    r"(?![0-9])|\s*시(?:\s*([0-9]{1,2})\s*분)?)"
)
ZONE = re.compile(
    r"^\s*\(?\s*(?:(?:UTC|GMT)\s*)?([+-])([0-9]{2}):?([0-9]{2})(?![0-9])"
    r"|^\s*\(?\s*(Z|UTC|GMT|KST|한국\s*(?:표준\s*)?시간)(?![A-Za-z0-9+-])",
    re.IGNORECASE,
)


def headings(line):
    line = PREFIX.sub("", line).strip(" []【】〖〗〈〉＜＞")
    title, _, content = (
        re.split(r"\s*([:：])\s*", line, maxsplit=1)
        if re.search(r"[:：]", line)
        else (line, "", "")
    )
    title = re.sub(r"\s*\(지원 시 희망 트랙 선택\)$", "", title)
    return SECTIONS.get(re.sub(r"\s+", "", title).casefold()), content


def parse_deadline(text, *, shortened_year=False):
    text = clean_text(text)
    if shortened_year:
        text = re.sub(r"[‘’']([0-9]{2})(?=[.\-/])", r"20\1", text, count=1)
    date_match = DATE.search(text)
    if not date_match:
        return "", None
    try:
        day = date(*map(int, date_match.groups())).isoformat()
    except ValueError:
        return "", None
    clock = CLOCK.match(text[date_match.end() :])
    if not clock:
        return day, None
    meridiem, hour, minute, second, korean_minute = clock.groups()
    hour, minute = int(hour), int(minute or korean_minute or "0")
    if meridiem:
        if not 1 <= hour <= 12:
            return day, None
        hour = hour % 12 + 12 * (meridiem == "오후")
    if hour >= 24 or minute >= 60 or (second and int(second) >= 60):
        return day, None
    time_text = f"{hour:02d}:{minute:02d}" + (f":{second}" if second else "")
    zone = ZONE.match(text[date_match.end() + clock.end() :])
    offset = ""
    if zone:
        sign, offset_hour, offset_minute, name = zone.groups()
        if name:
            offset = "+00:00" if name.upper() in {"Z", "UTC", "GMT"} else "+09:00"
        elif (int(offset_hour), int(offset_minute)) <= (14, 0) and int(
            offset_minute
        ) < 60:
            offset = f"{sign}{offset_hour}:{offset_minute}"
            if offset == "-00:00":
                offset = ""
    return day, {"time": time_text, "offset": offset}


def compatible_deadline(first, second):
    if not first[0] or (first[0] == second[0] and not first[1]):
        return second
    return first


def sk_posting_metadata(lines, title):
    labels = {"지원기간", "applicationperiod", "회사", "company"}
    fields = {}
    if title not in lines:
        return "", ("", None)
    for name, value in pairwise(lines[lines.index(title) + 1 :]):
        label = re.sub(r"\s+", "", name).casefold()
        if label in labels:
            fields.setdefault(label, value)
    period = fields.get("지원기간") or fields.get("applicationperiod", "")
    end = re.split(r"[~∼～]", period, maxsplit=1)
    deadline = "", None
    if len(end) == 2:
        deadline = parse_deadline(end[1])
        match = re.search(r"\b([A-Za-z]+)\s+([0-9]{1,2}),\s+([0-9]{4})\b", end[1])
        if not deadline[0] and match:
            months = "January February March April May June July August September October November December".lower().split()
            if match[1].lower() in months:
                month = months.index(match[1].lower()) + 1
                deadline = parse_deadline(
                    f"{match[3]}-{month}-{match[2]}{end[1][match.end() :]}"
                )
    return fields.get("회사") or fields.get("company", ""), deadline


def sections_from(lines, *, title=""):
    sections = {key: [] for key in HEADINGS if key not in {"", "마감일", "접수 기간"}}
    section = None
    deadline = "", None
    for line in lines:
        if line == title:
            section = None
            continue
        heading, content = headings(line)
        if heading is not None:
            section = heading
            line = content
        if section in {"마감일", "접수 기간"} and line:
            period = re.split(r"[~∼～]|부터", line, maxsplit=1)
            if section == "마감일" or len(period) == 2 or "까지" in line:
                date_candidate = parse_deadline(period[-1], shortened_year=True)
                deadline = compatible_deadline(deadline, date_candidate)
            section = None
        if section in sections and line and (item := PREFIX.sub("", line).strip()):
            sections[section].append(item)
            if section in {"organization", "business"}:
                # A label identifies only its own value, never the rest of the page.
                section = None
    return sections, deadline


def structured_postings(raw):
    postings = []
    for schema in raw:
        try:
            stack = [json.loads(schema)]
        except (ValueError, RecursionError):
            continue
        while stack:
            value = stack.pop()
            if isinstance(value, list):
                stack.extend(reversed(value))
            if isinstance(value, dict):
                kind = value.get("@type", [])
                types = kind if isinstance(kind, list) else [kind]
                if any(
                    isinstance(item, str) and item.rsplit("/", 1)[-1] == "JobPosting"
                    for item in types
                ):
                    try:
                        if value not in postings:
                            postings.append(value)
                            if len(postings) > 1:
                                return postings
                    except RecursionError:
                        continue
                stack.append(value.get("@graph"))
    return postings


def merge_sections(target, source):
    for section, items in source.items():
        target[section].extend(items)


def extract_posting(document, source):
    sk = source.startswith("https://www.skcareers.com/")
    page = PostingMarkup(document if isinstance(document, str) else "", sk=sk)
    records = (
        [document] if isinstance(document, dict) else structured_postings(page.schemas)
    )
    if len(records) > 1:
        raise JobPostingError(
            422,
            "공고가 여러 개 있습니다. 공고 한 건의 HTML이나 원문을 가져오세요.",
            "multiple_job_postings",
        )
    record = records[0] if records else {}
    lines = page.lines()
    page_title = clean_text(next(iter(page.headings), ""))
    sections, deadline = sections_from(lines, title=page_title)
    role_lines = page.role_lines()
    description = record.get("description")
    if isinstance(description, str):
        description_page = PostingMarkup(description)
        fields, description_date = sections_from(description_page.lines())
        deadline = compatible_deadline(deadline, description_date)
        merge_sections(sections, fields)
        if (
            any(
                items
                for key, items in fields.items()
                if key not in {"organization", "business"}
            )
            or not role_lines
        ):
            role_lines = description_page.role_lines()
    for section, name in (
        ("주요업무", "responsibilities"),
        ("자격요건", "qualifications"),
        ("우대사항", "preferred"),
    ):
        field = record.get(name)
        if isinstance(field, str):
            sections[section].extend(
                PREFIX.sub("", line).strip() for line in PostingMarkup(field).lines()
            )
    # Do not score company metadata as job requirements. Unlabelled text,
    # titles and duties cannot establish the employer or its line of business.
    names = set(sections.pop("organization"))
    sectors = set(sections.pop("business"))
    blocks = [
        "\n".join([section, *(f"- {item}" for item in dict.fromkeys(items) if item)])
        for section, items in sections.items()
        if any(items)
    ]
    text = PRIVATE_TEXT.sub("[개인정보]", "\n\n".join(blocks))
    if len(text.encode("utf-16-le")) > 2 * TEXT_LIMIT:
        raise JobPostingError(
            413,
            "가져온 공고가 50,000자를 넘습니다. 필요한 부분을 원문으로 붙여 넣으세요.",
            "job_description_too_long",
        )
    if not text:
        raise JobPostingError(
            422,
            f"공고의 요구사항이나 문항을 찾지 못했습니다. {FALLBACK}",
            "job_content_unavailable",
        )
    org = record.get("hiringOrganization")
    title = (
        clean_text(record.get("title"))
        or page_title
        or clean_text(page.meta.get("og:title"))
    )
    organization = clean_text(org.get("name") if isinstance(org, dict) else org)
    if sk:
        sk_org, sk_deadline = sk_posting_metadata(lines, title)
        organization = organization or sk_org
        deadline = compatible_deadline(deadline, sk_deadline)
    if not organization and len(names) == 1:
        organization = next(iter(names))
    business = clean_text(record.get("industry"))
    if not business and isinstance(org, dict):
        business = clean_text(org.get("industry"))
    if not business and len(sectors) == 1 and (not names or names == {organization}):
        business = next(iter(sectors))
    deadline, deadline_time = compatible_deadline(
        parse_deadline(record.get("validThrough")), deadline
    )
    result = {
        "text": text,
        "source": source,
        "title": PRIVATE_TEXT.sub("[개인정보]", title)[:200],
        "organization": PRIVATE_TEXT.sub("[개인정보]", organization)[:200],
        "deadline": deadline,
    }
    if business and len(business.encode("utf-16-le")) <= 600:
        result["business"] = PRIVATE_TEXT.sub("[개인정보]", business)
    if deadline_time:
        result["deadlineTime"] = deadline_time
    role_text = PRIVATE_TEXT.sub("[개인정보]", "\n".join(role_lines))
    if (
        role_text
        and role_text != text
        and len(role_text.encode("utf-16-le")) <= 2 * TEXT_LIMIT
    ):
        result["roleText"] = role_text
    return result


def import_job_posting(data, fetch=fetch_job_posting):
    if isinstance(data, dict) and data.keys() == {"url"}:
        html, source = fetch(canonical_posting_url(data["url"]))
        return extract_posting(html, source)
    if (
        isinstance(data, dict)
        and data.keys() == {"html"}
        and isinstance(data["html"], str)
    ):
        html = data["html"].strip()
        if html and len(html.encode("utf-8", errors="replace")) <= HTML_LIMIT:
            return extract_posting(html, "")
    raise JobPostingError(
        422, "공고 URL 또는 1MiB 이하의 HTML을 하나만 입력하세요.", "invalid_job_import"
    )
