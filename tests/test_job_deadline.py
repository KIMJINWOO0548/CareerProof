import unittest

from backend.job_posting import extract_posting


class JobDeadlineTests(unittest.TestCase):
    def test_date_only_and_explicit_source_timezone(self):
        record = {
            "title": "개발자",
            "description": "<h2>자격요건</h2><p>Python 개발 경험</p>",
            "validThrough": "2026-08-04",
        }
        only_date = extract_posting(record, "")
        self.assertEqual(only_date["deadline"], "2026-08-04")
        self.assertNotIn("deadlineTime", only_date)
        record["validThrough"] = "2026-08-04T23:59:12-04:00"
        deadline = extract_posting(record, "")
        self.assertEqual(deadline["deadline"], "2026-08-04")
        self.assertEqual(
            deadline.get("deadlineTime"), {"time": "23:59:12", "offset": "-04:00"}
        )

    def test_explicit_period_end_does_not_invent_timezone_or_use_opening_time(self):
        html = """<article><h1>개발자</h1><h2>자격요건</h2><p>Python 개발 경험</p>
        <p>접수 기간: 2026.07.21 09:00 ~ 2026.08.04(화) 18:00까지</p></article>"""
        deadline = extract_posting(html, "")
        self.assertEqual(deadline["deadline"], "2026-08-04")
        self.assertEqual(deadline.get("deadlineTime"), {"time": "18:00", "offset": ""})
        deadline = extract_posting(html.replace("18:00까지", "18시 (한국시간)까지"), "")
        self.assertEqual(
            deadline.get("deadlineTime"), {"time": "18:00", "offset": "+09:00"}
        )

    def test_labeled_application_period_resolves_short_year_without_reading_later_steps(
        self,
    ):
        html = """<article><h1>가상 채용</h1><h2>응시자격</h2><p>지원 분야 경험</p>
        <p>1. 지원서 접수 : ‘26.7.21.(화) ~ ’26.8.4.(화) 18:00</p>
        <p>2. 서류합격자 발표 : ‘26.8.18.(화)</p></article>"""
        deadline = extract_posting(html, "")
        self.assertEqual(deadline["deadline"], "2026-08-04")
        self.assertEqual(deadline.get("deadlineTime"), {"time": "18:00", "offset": ""})


if __name__ == "__main__":
    unittest.main()
