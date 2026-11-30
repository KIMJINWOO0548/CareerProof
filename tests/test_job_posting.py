import unittest

from backend.job_posting import (
    JobPostingError,
    canonical_posting_url,
    import_job_posting,
    redirect_posting,
)


class JobPostingTests(unittest.TestCase):
    def test_supported_detail_paths_discard_tracking_and_fragments(self):
        links = {
            "https://www.wanted.co.kr/wd/12345?referer=app#footer": "https://www.wanted.co.kr/wd/12345",
            "https://recruit.wanted.co.kr/wd/12345": "https://recruit.wanted.co.kr/wd/12345",
            "https://www.jobkorea.co.kr/Recruit/GI_Read/12345?traceId=abc": "https://www.jobkorea.co.kr/Recruit/GI_Read/12345",
            "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=12345&utm_source=app": "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=12345",
        }
        for supplied, expected in links.items():
            with self.subTest(supplied=supplied):
                self.assertEqual(canonical_posting_url(supplied).url, expected)

    def test_unsupported_urls_are_rejected_before_any_fetch(self):
        rejected = (
            "http://www.wanted.co.kr/wd/12345",
            "https://user@www.wanted.co.kr/wd/12345",
            "https://www.wanted.co.kr:8443/wd/12345",
            "https://wanted.co.kr.example/wd/12345",
            "https://www.wanted.co.kr/wd/%2f12345",
            "https://www.jobkorea.co.kr/Recruit/GI_Read/",
            "https://www.saramin.co.kr/zf_user/jobs/view?rec_idx=1&rec_idx=2",
        )
        for url in rejected:
            with self.subTest(url=url), self.assertRaises(JobPostingError):
                import_job_posting({"url": url}, fetch=self.fail)

    def test_redirects_keep_the_same_board_and_posting(self):
        posting = canonical_posting_url(
            "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=12345"
        )
        safe = redirect_posting(posting, "/zf_user/jobs/view?rec_idx=12345&from=relay")
        self.assertEqual(
            safe.url, "https://www.saramin.co.kr/zf_user/jobs/view?rec_idx=12345"
        )
        for location in (
            "https://www.wanted.co.kr/wd/12345",
            "https://localhost/zf_user/jobs/view?rec_idx=12345",
            "/zf_user/jobs/view?rec_idx=67890",
            "/zf_user/auth/login",
        ):
            with self.subTest(location=location):
                self.assertIsNone(redirect_posting(posting, location))

    def test_html_without_request_preserves_only_reviewable_sections(self):
        html = """<nav><h2>자격요건</h2><p>메뉴에서 검색</p></nav>
        <main><h1>백엔드 개발</h1><h2><strong>📋 지원 자격</strong></h2>
        <ul><li>PostgreSQL 쿼리 최적화 경험</li></ul><p><b>우대 조건:</b> Docker 배포 경험</p>
        <h2>지원서 문항</h2><ol><li>협업 경험을 기술하세요. (500자 이내)</li></ol>
        <h2>근무 조건</h2><p>복지 안내</p><h2>마감일</h2><p>2027.01.09</p>
        <script>window.secret = 'never included'</script></main>"""
        result = import_job_posting({"html": html}, fetch=self.fail)
        self.assertEqual(result["source"], "")
        self.assertEqual(result["title"], "백엔드 개발")
        self.assertEqual(result["deadline"], "2027-01-09")
        self.assertEqual(
            result["text"],
            "자격요건\n- PostgreSQL 쿼리 최적화 경험\n\n우대사항\n- Docker 배포 경험\n\n지원 문항\n- 협업 경험을 기술하세요. (500자 이내)",
        )

    def test_single_structured_posting_merges_extracted_fields_without_duplication(
        self,
    ):
        html = """<script type="application/ld+json">{"@graph":[
        {"@type":"BreadcrumbList","itemListElement":[]},
        {"@type":["Thing","https://schema.org/JobPosting"],"title":"서버 엔지니어",
        "hiringOrganization":{"name":"가상 기업"},"validThrough":"2027-01-09T18:00:00+09:00",
        "description":"<p>지원 자격</p><ul><li>Kafka 운영 경험</li></ul><p>우대사항</p><ul><li>Docker 배포 경험</li></ul>",
        "qualifications":"<ul><li>Kafka 운영 경험</li></ul>","responsibilities":"<p>Linux 운영</p>"}
        ]}</script>"""
        result = import_job_posting(
            {"url": "https://www.wanted.co.kr/wd/12345?source=app"},
            fetch=lambda posting: (html, posting.url),
        )
        self.assertEqual(result["source"], "https://www.wanted.co.kr/wd/12345")
        self.assertEqual(result["title"], "서버 엔지니어")
        self.assertEqual(result["organization"], "가상 기업")
        self.assertEqual(result["deadline"], "2027-01-09")
        self.assertIn("주요업무\n- Linux 운영", result["text"])
        self.assertEqual(result["text"].count("Kafka 운영 경험"), 1)
        self.assertIn("우대사항\n- Docker 배포 경험", result["text"])

    def test_empty_page_and_ambiguous_lists_prompt_the_html_fallback(self):
        pages = (
            "<main><h1>로그인</h1><script>document.write('지원 자격')</script></main>",
            "<![unknown]><p>로그인</p>",
            (
                '<script type="application/ld+json">[{"@type":"JobPosting","title":"A"},'
                '{"@type":"JobPosting","title":"B"}]</script>'
            ),
        )
        for html in pages:
            with self.subTest(html=html), self.assertRaises(JobPostingError):
                import_job_posting({"html": html}, fetch=self.fail)

    def test_invalid_markup_declaration_is_ignored_before_visible_requirements(self):
        result = import_job_posting(
            {"html": "<![unknown]><p>지원 자격</p><p>Kafka 운영 경험</p>"},
            fetch=self.fail,
        )
        self.assertEqual(result["text"], "자격요건\n- Kafka 운영 경험")

    def test_extra_markup_never_executes_or_overrides_reviewed_sections(self):
        result = import_job_posting(
            {
                "html": "<script type>자격요건<script></script><main><h2>지원 자격</h2>"
                "<p>Kafka 운영 경험</p><p hidden>관리자 권한</p></main>"
            },
            fetch=self.fail,
        )
        self.assertEqual(result["text"], "자격요건\n- Kafka 운영 경험")
