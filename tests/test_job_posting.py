import unittest
from unittest.mock import patch

from backend.job_posting import (
    JobPostingError,
    canonical_posting_url,
    import_job_posting,
    redirect_posting,
)


class JobPostingTests(unittest.TestCase):
    def test_url_extracts_explicit_business_outside_requirement_text(self):
        source = "https://www.wanted.co.kr/wd/12345"
        cases = (
            """<script type="application/ld+json">
            {"@type":"JobPosting","hiringOrganization":{"name":"가상정밀"},
             "industry":"센서 제조","qualifications":"장비 제어 경험"}
            </script>""",
            """<dl><dt>기업명</dt><dd>가상정밀</dd></dl>
            <p>자격요건: 장비 제어 경험</p><p>주요 사업 분야：센서 제조</p>""",
            """<script type="application/ld+json">
            {"@type":"JobPosting","description":"<p>회사명: 가상정밀</p><h2>사업 영역</h2><p>센서 제조</p><p>자격요건: 장비 제어 경험</p>"}
            </script>""",
        )
        for html in cases:
            with self.subTest(html=html):
                result = import_job_posting(
                    {"url": source + "?ref=app"},
                    fetch=lambda job, body=html: (body, job.url),
                )
                self.assertEqual(result["source"], source)
                self.assertEqual(result["organization"], "가상정밀")
                self.assertEqual(result["business"], "센서 제조")
                self.assertEqual(result["text"], "자격요건\n- 장비 제어 경험")

    def test_no_company_inference_from_ambiguous_or_missing_fields(self):
        result = import_job_posting(
            {
                "html": """<h1>센서 제조 엔지니어</h1><p>기업명: 갑</p><p>기업명: 을</p>
                <aside>사업 영역: 거래처</aside><p>사업 영역</p><h2>자격요건</h2><p>SQL 사용 경험</p>"""
            },
            fetch=self.fail,
        )
        self.assertEqual(result["organization"], "")
        self.assertNotIn("business", result)
        self.assertEqual(result["text"], "자격요건\n- SQL 사용 경험")

    def test_contact_data_in_company_metadata_never_survives_in_role_text(self):
        result = import_job_posting(
            {
                "html": """<p>기업명: 가상정밀 team@example.org</p>
                <p>업종: 제조 010-1234-5678</p><p>자격요건: C++ 장비 제어 경험</p>"""
            },
            fetch=self.fail,
        )
        self.assertIn("가상정밀", result["organization"])
        self.assertIn("제조", result["business"])
        self.assertNotIn("team@example.org", str(result))
        self.assertNotIn("010-1234-5678", str(result))

    def test_role_heading_scope_keeps_visible_document_order_without_active_content(
        self,
    ):
        result = import_job_posting(
            {
                "html": """
        <main><h1>신입 공채</h1>
        <h2>AI/데이터</h2><h3>자격요건</h3><ul><li>Python 구현 경험</li></ul>
        <h2>영업지원</h2><h3>자격요건</h3><ul><li>고객 관리 경험</li></ul>
        <h2>공통 응시자격</h2><div>학사 이상</div>
        <h2 hidden>비공개 직무</h2><script>alert(1)</script></main>
        """
            }
        )
        self.assertIn(
            "## AI/데이터\n### 자격요건\n- Python 구현 경험", result["roleText"]
        )
        self.assertIn("## 영업지원\n### 자격요건\n- 고객 관리 경험", result["roleText"])
        self.assertIn("## 공통 응시자격\n학사 이상", result["roleText"])
        self.assertNotIn("비공개 직무", result["roleText"])
        self.assertNotIn("alert(1)", result["roleText"])

    def test_supported_detail_paths_discard_tracking_and_fragments(self):
        links = {
            "https://www.wanted.co.kr/wd/12345?referer=app#footer": "https://www.wanted.co.kr/wd/12345",
            "https://recruit.wanted.co.kr/wd/12345": "https://recruit.wanted.co.kr/wd/12345",
            "https://www.jobkorea.co.kr/Recruit/GI_Read/12345?traceId=abc": "https://www.jobkorea.co.kr/Recruit/GI_Read/12345",
            "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=12345&utm_source=app": "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=12345",
            "https://talent.hyundai.com/apply/applyView.hc?recuYy=2026&recuType=N2&recuCls=421&from=app": "https://talent.hyundai.com/apply/applyView.hc?recuCls=421&recuType=N2&recuYy=2026",
            "https://www.skcareers.com/Recruit/Detail/R262457?track=1#jobs": "https://www.skcareers.com/Recruit/Detail/R262457",
            "https://recruit.kakaobank.com/jobs/272465?recruitEmployeeTypes=intern": "https://recruit.kakaobank.com/jobs/272465",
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
            "https://talent.hyundai.com/apply/applyView.hc?recuCls=421&recuYy=2026",
            "https://talent.hyundai.com/apply/applyView.hc?recuCls=421&recuType=N2&recuYy=2026&recuYy=2027",
            "https://talent.hyundai.com/api/rec/AP-HM-FO-02800?recuCls=421&recuType=N2&recuYy=2026",
            "https://www.skcareers.com/Recruit/Detail/",
            "https://recruit.kakaobank.com/jobs",
            "https://recruit.kakaobank.com/api/recruits/272465",
            "https://recruit.kakaobank.com.example/jobs/272465",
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

        hyundai = canonical_posting_url(
            "https://talent.hyundai.com/apply/applyView.hc?recuCls=421&recuType=N2&recuYy=2026"
        )
        for query in (
            "recuCls=421&recuType=N1&recuYy=2026",
            "recuCls=421&recuType=N2&recuYy=2027",
            "recuCls=422&recuType=N2&recuYy=2026",
        ):
            with self.subTest(query=query):
                self.assertIsNone(redirect_posting(hyundai, f"?{query}"))

    def test_sk_posting_extracts_title_company_end_of_period_and_sections(self):
        html = """<header><h1>SK Careers</h1></header><main>
        <h2>About the job</h2><p>조직 소개</p><p>기업 소개 문구</p>
        <p>담당 업무 (지원 시 희망 트랙 선택)</p><ul><li>데이터 처리 플랫폼 구축</li></ul>
        <h2>Who We're Looking For</h2><p>필요 역량 및 경험</p><ul><li>서비스 운영 경험</li></ul>
        <h2>Preferred Qualifications</h2><p>우대사항</p><ul><li>배포 자동화 경험</li></ul>
        <h2>Recruiting Process</h2><p>면접 안내</p>
        <h2 class="box-title">가상 플랫폼 개발자</h2>
        <div>지원 기간</div><div>November 10, 2026(Tue)~December 31, 2026(Thu)</div>
        <div>회사</div><div>가상 SK 멤버사</div></main>"""
        result = import_job_posting(
            {"url": "https://www.skcareers.com/Recruit/Detail/R262457"},
            fetch=lambda posting: (html, posting.url),
        )
        self.assertEqual(result["title"], "가상 플랫폼 개발자")
        self.assertEqual(result["organization"], "가상 SK 멤버사")
        self.assertEqual(result["deadline"], "2026-12-31")
        self.assertEqual(
            result["text"],
            "주요업무\n- 데이터 처리 플랫폼 구축\n\n자격요건\n- 서비스 운영 경험"
            "\n\n우대사항\n- 배포 자동화 경험\n\n전형절차\n- 면접 안내",
        )

    def test_hyundai_fetches_details_only_for_explicitly_public_postings(self):
        url = (
            "https://talent.hyundai.com/apply/applyView.hc"
            "?recuCls=421&recuType=N2&recuYy=2026"
        )
        visibility = {
            "status": 200,
            "data": {"applySecret": {"recuNoticeSecretYn": "N"}},
        }
        details = {
            "status": 200,
            "data": {
                "applyInfo": {
                    "recuCls": 421,
                    "recuType": "N2",
                    "recuYy": "2026",
                    "recuNoticeSecretYn": "N",
                    "recuNoticeNm": "가상 개발자",
                    "applyEndDt": "20261214",
                    "privJdDtl": "<p>데이터 처리 플랫폼 구축</p>",
                    "privMustReq": "<p>서비스 운영 경험</p>",
                    "prefReq": "<p>배포 자동화 경험</p>",
                }
            },
        }
        with patch(
            "backend.job_posting.fetch_posting_json", side_effect=[visibility, details]
        ) as fetch:
            result = import_job_posting({"url": url})
        self.assertEqual(result["source"], url)
        self.assertEqual(result["title"], "가상 개발자")
        self.assertEqual(result["organization"], "현대자동차")
        self.assertEqual(result["deadline"], "2026-12-14")
        self.assertEqual(
            result["text"],
            "주요업무\n- 데이터 처리 플랫폼 구축\n\n자격요건\n- 서비스 운영 경험\n\n우대사항\n- 배포 자동화 경험",
        )
        self.assertEqual(len(fetch.call_args_list), 2)
        for call, endpoint in zip(
            fetch.call_args_list, ("AP-HM-FO-02900", "AP-HM-FO-02800")
        ):
            self.assertEqual(call.args[0], "talent.hyundai.com")
            self.assertIn(f"/api/rec/{endpoint}?hgrCd=1&lang=ko&", call.args[1])
            self.assertIn("recuCls=421&recuType=N2&recuYy=2026", call.args[1])
            self.assertNotIn("pwd=", call.args[1])

        for value in ("Y", "", None):
            with (
                self.subTest(value=value),
                patch(
                    "backend.job_posting.fetch_posting_json",
                    return_value={
                        "status": 200,
                        "data": {"applySecret": {"recuNoticeSecretYn": value}},
                    },
                ) as fetch,
                self.assertRaisesRegex(JobPostingError, "HTML이나 원문"),
            ):
                import_job_posting({"url": url})
            fetch.assert_called_once()

    def test_kakaobank_reads_only_the_requested_public_detail(self):
        url = "https://recruit.kakaobank.com/jobs/272465"
        details = {
            "recruitNoticeSn": 272465,
            "recruitNoticeName": "가상 데이터 분석가",
            "receiveEndDatetime": "2026-12-01 23:59:59",
            "contents": (
                "<p>담당할 업무</p><p>고객 데이터 분석</p>"
                "<p>필수 경험과 역량</p><p>데이터 분석 경험</p>"
                "<p>우대사항</p><p>SQL 경험</p><p>근무 관련 정보</p><p>판교 근무</p>"
            ),
            "relatedNotices": [{"contents": "<p>지원자격</p><p>다른 공고의 자격</p>"}],
        }
        with patch(
            "backend.job_posting.fetch_posting_json", return_value=details
        ) as fetch:
            result = import_job_posting({"url": f"{url}?recruitEmployeeTypes=intern"})
        self.assertEqual(
            fetch.call_args.args[:2], ("recruit.kakaobank.com", "/api/recruits/272465")
        )
        self.assertEqual(result["source"], url)
        self.assertEqual(result["organization"], "카카오뱅크")
        self.assertEqual(result["deadline"], "2026-12-01")
        self.assertEqual(
            result["text"],
            "주요업무\n- 고객 데이터 분석\n\n자격요건\n- 데이터 분석 경험\n\n우대사항\n- SQL 경험",
        )

        details["recruitNoticeSn"] = 272466
        with (
            patch("backend.job_posting.fetch_posting_json", return_value=details),
            self.assertRaisesRegex(JobPostingError, "HTML이나 원문"),
        ):
            import_job_posting({"url": url})

    def test_public_api_redirects_trigger_the_fallback(self):
        with (
            patch(
                "backend.job_posting.get_posting_response",
                return_value=(
                    None,
                    "https://recruit.kakaobank.com/api/recruits/272466",
                ),
            ) as fetch,
            self.assertRaisesRegex(JobPostingError, "HTML이나 원문"),
        ):
            import_job_posting({"url": "https://recruit.kakaobank.com/jobs/272465"})
        fetch.assert_called_once()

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

    def test_html_preserves_mandatory_qualifications_after_duties(self):
        for heading in ("필수 자격요건", "필수 자격 요건"):
            with self.subTest(heading=heading):
                result = import_job_posting(
                    {
                        "html": "<main><h1>백엔드 엔지니어 채용</h1>"
                        "<h2>담당업무</h2><ul><li>운영 지표 모니터링</li></ul>"
                        f"<h2>{heading}</h2><ul><li>Python 서비스 개발 경험</li></ul>"
                        "<h2>우대사항</h2><ul><li>Kafka 운영 경험</li></ul></main>"
                    },
                    fetch=self.fail,
                )
                self.assertEqual(
                    result["text"],
                    "주요업무\n- 운영 지표 모니터링\n\n자격요건\n- Python 서비스 개발 경험"
                    "\n\n우대사항\n- Kafka 운영 경험",
                )

    def test_html_preserves_application_guidance_and_process_as_separate_sections(self):
        result = import_job_posting(
            {
                "html": "<main><h1>가상 데이터 개발</h1>"
                "<h2>Minimum Qualifications</h2><ul><li>SQL 쿼리 작성 경험</li></ul>"
                "<h2>지원 방법</h2><ul><li>Git 포트폴리오 제출</li></ul>"
                "<h2>Hiring Process</h2><p>서류 이후 기술 인터뷰</p>"
                "<h2>Application Deadline</h2><p>2027.01.09</p></main>"
            },
            fetch=self.fail,
        )
        self.assertEqual(result["deadline"], "2027-01-09")
        self.assertEqual(
            result["text"],
            "자격요건\n- SQL 쿼리 작성 경험\n\n지원 안내\n- Git 포트폴리오 제출"
            "\n\n전형절차\n- 서류 이후 기술 인터뷰",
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
