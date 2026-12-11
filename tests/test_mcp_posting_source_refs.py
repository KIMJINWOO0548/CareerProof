import unicodedata
import unittest

from backend.mcp_content_guard import project_result
from backend.mcp_contract import normalize_text
from backend.mcp_posting import import_job_posting, resolve_posting_question_sources
from backend.mcp_wire import canonical_references

QUESTION = (
    "필수: 직무 역량을 갖추기 위한 경험을 작성하세요. 당시의 협업 방식과 안전 검사 절차, "
    "환경 제약, 품질 요구와 이를 검토한 담당자 역할, 각각의 검증 결과를 구체적으로 작성하세요. "
    "(800자 이내, 공백 포함)"
)


def posting(*questions):
    rows = "\n".join(
        f"{index}. {question}" for index, question in enumerate(questions, 1)
    )
    return f"한빛테크 설비 검증 채용 🧰\n직무: 설비 검증\n자격요건\n- 안전 인터록 시험 경험\n자기소개서 문항\n{rows}"


class PostingSourceRefTests(unittest.TestCase):
    def test_long_excerpt_resolves_to_exact_normalized_codepoint_slice(self):
        raw = unicodedata.normalize("NFD", posting(QUESTION)).replace("\n", "\r\n")
        public = project_result(import_job_posting({"text": raw}))
        (question,) = public["questions"]
        (source,) = question["sources"]
        ref = source["sourceRef"]
        normalized = normalize_text(raw)
        self.assertEqual(ref["view"], "provided_text")
        self.assertRegex(ref["sourceId"], r"^[a-f0-9]{32}-[a-f0-9]{32}$")
        self.assertNotIn("page", ref)
        self.assertEqual(normalized[ref["start"] : ref["end"]], QUESTION)
        self.assertLess(len(source["quote"]), len(QUESTION))
        self.assertEqual(
            resolve_posting_question_sources(
                normalized, canonical_references([question])
            ),
            canonical_references({"q1": [{**source, "quote": QUESTION}]}),
        )

    def test_identical_numbered_questions_keep_their_own_locations(self):
        raw = posting(QUESTION, QUESTION)
        questions = import_job_posting({"text": raw})["questions"]
        first, second = [question["sources"][0]["sourceRef"] for question in questions]
        self.assertEqual(first["sourceId"], second["sourceId"])
        self.assertLess(first["end"], second["start"])
        self.assertEqual(raw[first["start"] : first["end"]], QUESTION)
        self.assertEqual(raw[second["start"] : second["end"]], QUESTION)
        self.assertEqual(
            set(resolve_posting_question_sources(raw, questions)), {"q1", "q2"}
        )
        wrong_occurrence = {**questions[0], "sources": questions[1]["sources"]}
        self.assertEqual(resolve_posting_question_sources(raw, [wrong_occurrence]), {})

    def test_limit_continuation_keeps_an_exact_independent_source_span(self):
        prompt = "필수: 설비 검증 경험에서 맡은 역할을 구체적으로 작성하세요."
        policy = "글자수: 800자 이내, 공백 포함"
        raw = f"{posting(prompt)}\n  {policy}   "
        (question,) = import_job_posting({"text": raw})["questions"]
        self.assertEqual(question["limit"]["maxChars"], 800)
        self.assertEqual(
            [entry["quote"] for entry in question["sources"]], [prompt, policy]
        )
        for entry in question["sources"]:
            ref = entry["sourceRef"]
            self.assertEqual(raw[ref["start"] : ref["end"]], entry["quote"])

    def test_stale_snapshot_does_not_restore_policy_evidence(self):
        raw = posting(QUESTION)
        questions = import_job_posting({"text": raw})["questions"]
        changed = raw.replace("한빛테크", "새빛테크")
        self.assertEqual(resolve_posting_question_sources(changed, questions), {})

    def test_html_does_not_claim_offsets_in_plain_text(self):
        html = (
            "<h1>한빛테크 설비 검증 채용</h1><h2>자격요건</h2>"
            "<ul><li>안전 인터록 시험 경험</li></ul>"
            f"<h2>자기소개서 문항</h2><ol><li>{QUESTION}</li></ol>"
        )
        result = import_job_posting({"html": html})
        self.assertTrue(result["questions"])
        for question in result["questions"]:
            self.assertNotIn("sourceRef", question["sources"][0])
