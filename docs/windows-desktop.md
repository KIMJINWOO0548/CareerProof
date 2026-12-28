# CareerProof Windows 앱

## 실행

1. [Windows x64 배포 ZIP](https://github.com/KIMJINWOO0548/CareerProof/releases/latest/download/CareerProof-win-x64.zip)을 풀고 그 안의 `CareerProof.exe`를 실행합니다.
2. 처음이라면 **샘플 데이터로 바로 보기**를 누르세요. 가상 지원서로 **A4 템플릿 → 공고 매칭 → 초안 검토 → 면접 질문**을 둘러볼 수 있습니다. [데모 영상 보기](ui/workbench-tour.mp4?raw=true)
3. **공고로 시작**에 채용공고 URL을 붙여 넣으면 자동으로 분석합니다. 이력서가 있다면 점선 영역에 PDF 한 개를 끌어 놓거나 클릭해서 선택하세요. 링크를 읽지 못하면 회사명·직무·본문 입력란이 열립니다. 공고 없이 시작할 때는 **직접 입력**을 선택하세요. [첫 답변 작성 방법](../README.md#첫-답변-작성)
4. **이어서 작성**에 마지막으로 연 지원서를 먼저 표시하고, 나머지는 수정 시각 순으로 최대 두 개 더 표시합니다. 카드를 선택하면 마지막 화면으로 돌아갑니다. **지원서 작성**에서는 마지막으로 보던 단계나 기업 분석을 다시 엽니다. 화면만 이동하면 수정 시각은 그대로입니다.

.NET, Python, Node.js, Poppler가 배포 폴더에 포함됩니다. 실행 파일과 함께 배포 폴더 전체를 보관하세요. Windows에 Microsoft Edge WebView2 Evergreen Runtime이 필요한 경우 Microsoft 설치 페이지에서 받을 수 있습니다. [WebView2 Runtime 다운로드](https://developer.microsoft.com/microsoft-edge/webview2/#download-section)

작업 데이터와 렌더링 프로필은 사용자별 `%LOCALAPPDATA%\CareerProof`에 저장됩니다. 별도 저장 위치가 필요한 경우 앱을 실행하기 전에 `CAREERPROOF_DATA_DIR` 환경 변수에 폴더의 절대 경로를 지정합니다.

지원서 작성 단계, 심사 완료 표시, 마지막 수정 시각은 이 기기의 작업 공간에만 저장합니다. 작업 JSON과 백업에는 이 표시 정보를 넣지 않습니다. 이전 기록에 수정 시각이 없으면 답변·평가·제출·일정 완료 기록에서 가장 최근 시각을 찾습니다. 확인할 기록이 없으면 **수정 시각 미확인**으로 표시합니다.

파일을 저장할 때 현재 데이터 폴더의 `workspaces.json`과 `history.sqlite3` 및 해당 데이터베이스의 작업 파일을 선택하면 다른 파일명을 요청합니다. 백업은 쉽게 찾을 수 있는 별도 폴더에 보관하세요. 같은 이름의 파일을 바꿀 때는 새 파일 쓰기를 마친 뒤 교체합니다. 저장을 취소하거나 실패했다면 창을 닫기 전에 다시 저장해 주세요.

앱은 편집기를 초기화하고, 로컬 서비스에 연결한 다음, 저장된 작업을 엽니다. 각 단계의 응답을 최대 30초 기다립니다. 지연이 발생하면 창에 표시된 단계와 함께 **다시 시도** 버튼을 확인할 수 있습니다.

TXT·JSON 내보내기와 인쇄는 앱에서 실행합니다. 포트폴리오 PDF는 배포 폴더에 포함된 `pdftotext.exe`로 읽습니다. PDF의 이미지 속 텍스트는 원문을 붙여 넣어 가져올 수 있습니다. 공식 AI CLI 작성 기능을 사용하려면 해당 CLI에 로그인한 뒤 앱에 표시된 명령을 PowerShell에서 실행하고 연결 코드를 입력합니다.

다운로드한 ZIP의 SHA-256을 확인하려면 PowerShell에서 `Get-FileHash .\CareerProof-win-x64.zip`을 실행한 뒤 [공개 체크섬](https://github.com/KIMJINWOO0548/CareerProof/releases/latest/download/CareerProof-win-x64.zip.sha256)의 값과 비교합니다.

## 다른 버전에서 작업할 때

새 버전에서 Career-Ops 지원 기록을 가져온 작업 공간을 이전 앱으로 열면 자동 저장이 중지될 수 있습니다. 먼저 **작업 및 기록 관리 → 작업 공간 백업**에서 별도 파일을 만드세요. 이전 앱으로 돌아갈 때는 그 앱이 읽을 수 있는 시점의 백업이 필요합니다.

두 버전을 분리해 쓰려면 별도 PowerShell 창에서 배포 폴더로 이동한 뒤 아래 명령을 실행하세요. 실행할 때마다 같은 폴더 이름을 쓰면 이어서 작업할 수 있습니다. 이 창을 닫으면 해당 창의 환경 변수 설정이 사라집니다.

```powershell
$env:CAREERPROOF_DATA_DIR = Join-Path $env:LOCALAPPDATA 'CareerProof-Preview'
.\CareerProof.exe
```

저장에 실패하면 기존 파일을 덮어쓰지 말고 별도 폴더에 백업하세요. 복원 전에는 회사명과 한글 문장이 깨지지 않았는지 확인하세요. 자동 저장이 중지된 작업 공간에서는 원본과 백업을 보관하고 정상적으로 열리는 별도 데이터 폴더에서 **작업 공간 백업·복원 → 백업 JSON 복원**을 사용하세요.

## 소스에서 실행

Windows PowerShell에서 .NET 10 SDK, WebView2 Runtime과 PATH에 Python 3.12 이상이 있는 상태로 저장소 루트에서 실행합니다. Python이 다른 위치에 있으면 `CAREERPROOF_PYTHON`에 `python.exe`의 절대 경로를 지정할 수 있습니다. 워커를 사용하려면 Node.js 22.12 이상을 PATH에 준비하세요.

~~~powershell
python -m pip install --require-hashes -r requirements.txt
dotnet run --project desktop/CareerProof.Desktop.csproj
~~~

PATH에 `pdftotext`가 없으면 앱이 사용할 Python에 설치한 `pypdf`로 텍스트 PDF를 읽습니다.

## Windows 배포본에서 제출 기록과 MCP 초안 검수

개발자용 검수에는 Windows의 WebView2 Runtime, Node.js 22.12 이상과 Node에서 불러올 수 있는 `playwright` 모듈이 필요합니다. 모듈이 다른 위치에 있으면 현재 PowerShell 세션의 `NODE_PATH`에 해당 `node_modules` 폴더를 지정하세요. 저장소 루트에서 `CareerProof.exe`가 든 배포 폴더를 인수로 전달합니다.

~~~powershell
pwsh -NoProfile -File .\tests\export-destination.ps1
node .\scripts\verify-desktop.mjs "C:\build\CareerProof-win-x64"
~~~

스크립트가 별도 Windows 데스크톱에서 배포본을 실행합니다. WinForms 창 제목에 검수용 회사가 표시되면 로컬 디버깅 포트를 통해 실제 앱의 WebView2를 조작합니다. 각 검수가 끝나면 `PASS`가 출력됩니다. 지원서 작성 검수는 최근 작업 복원, 공고 분석 실패 후 재시도, 경험 선택, 문장 수정·비교, 심사 제안 취소와 승인, 면접, 기업 분석, 제출용 근거 표시 전환을 확인합니다. OpenAI 요청은 가로채서 합성 응답으로 검사합니다. 승인 전 원고 보존, 새 수치 차단, 형식 오류 시 로컬 복구와 취소를 확인합니다.

1. **제출 기록** — 임시 프로필의 가상 이력서(54건)와 `scripts/pdf-diagnostics.hurl`의 PDF(12건)를 대조해 수치 차이와 텍스트가 없는 2쪽의 안내를 확인합니다. 제출 완료를 기록한 뒤 창을 정상 종료하고 같은 프로필로 앱을 다시 엽니다. 지원 현황의 PDF 지문이 원본 SHA-256과 일치하고 작업 저장 파일에 PDF 원문이나 추출 문구가 남지 않았는지 확인합니다.
2. **Career-Ops** — 이미 열려 있는 프로젝트와 판독할 수 없는 행을 제외하고 한 건을 가져옵니다. 기록일과 지원일을 구분해 입력하고 후속 연락 일정을 저장합니다. `cv.md`의 두 후보 중 선택한 한 건만 검토 필요로 보존하는지, 회사 검색으로 기존 프로젝트에 돌아갈 수 있는지 확인합니다. 이어 **AI/데이터 → 영업지원 → AI/데이터** 순서로 바꿔 다른 직무의 확정 답변이 제출 대상에서 빠지는지 확인합니다. 복귀 후 저장 파일에서 문항, 수정 이력, 확정본과 연결 근거를 대조합니다.
3. **MCP 초안** — 별도의 가상 문항에서 회사명을 가리고 연결 코드를 만듭니다. 배포본의 Python과 Node를 사용해 글자 수 초과와 단위 오류(12건 → 12%)를 찾고, 수정안을 재검사해도 초안이 도착 대기 상태인지 확인합니다. `submit_draft`로 보낸 제안에서만 회사명이 복원되고 편집 중인 원문은 유지돼야 합니다.

외부 AI 계정과 API 키는 필요하지 않습니다. 검수용 임시 프로필은 종료 시 삭제합니다.

## Windows에서 실제 PDF 인쇄 확인

위 자동 검수는 기존 PDF와 저장본을 대조합니다. 인쇄 결과를 확인할 때는 아래 단계를 따로 수행합니다.

1. 별도 검수용 작업 공간에서 **작업 공간 백업·복원 → 백업 JSON 복원**을 열어 [가상 이력서](../tests/fixtures/print-qa.json)를 선택하세요. **가상인쇄연구소**의 이력서에는 프로젝트 8건이 있습니다. 값을 바꾸지 않은 채 A4 미리보기 2쪽을 확인합니다.
2. 모던 개발자형·깔끔한 2단형·한국형 표형을 차례로 고르고 **이력서 인쇄 · PDF 저장**을 누릅니다. 인쇄 창에서 **PDF로 저장**을 고르고 A4 세로로 각각 `modern.pdf`, `columns.pdf`, `table.pdf`라는 이름으로 같은 폴더에 저장합니다.
3. 앱을 종료한 후에도 세 파일이 남아 있는지 확인합니다. 파일을 열어 미리보기와 같은 쪽 수인지, 표가 경계에서 잘리지 않는지, 날짜와 로컬 주소가 자동으로 붙지 않았는지 확인하세요.
4. PDF에서 글자를 복사해 회사·기간·기술명·성과가 제대로 읽히는지 확인하세요. 2단형은 변환 도구에 따라 오른쪽 학력이 먼저 읽힐 수 있습니다. 문단 읽기 순서가 중요한 곳에는 모던 개발자형을 권합니다.

저장소 루트에서 배포 폴더와 PDF 폴더 경로를 실제 위치로 바꿔 실행하면 세 파일을 한 번에 대조할 수 있습니다.

```powershell
$package = 'C:\build\CareerProof-win-x64'
& "$package\runtime\python\python.exe" -X utf8 .\scripts\verify_printed_resume.py 'C:\build\print-check'
```

세 파일 각각에 `PASS`가 나와야 합니다. 쪽 수와 용지 크기, 용지 가장자리 6mm 안쪽의 텍스트 침범, 학력 위치로 구분한 템플릿, 앱 주소나 깨진 문자, 원본의 빈칸을 제외한 48개 값과 반복 횟수를 확인합니다. 글꼴 바깥 경계와 실제 잉크가 찍히는 위치에는 차이가 있습니다. 테두리와 줄 겹침, 복사 순서는 파일을 직접 열어 확인하세요.

직접 디버거를 연결한다면 [Playwright의 `noDefaults` 옵션](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp)을 지원하는 버전(1.60 이상)에서 이 값을 `true`로 설정합니다. 그래야 WebView2의 다운로드 처리와 글꼴 설정이 유지됩니다.

## 배포 폴더와 ZIP 빌드

Windows에서 .NET 10 SDK와 PowerShell 7을 사용합니다.

~~~powershell
pwsh -File .\scripts\build-desktop.ps1 -Zip
~~~

스크립트가 출력한 실행 파일을 열거나 ZIP과 `.zip.sha256`을 전달합니다. 기본 출력은 임시 폴더의 `CareerProof-build` 아래에 생성됩니다. 보관 위치를 지정하려면 `-OutputPath`에 새 폴더 또는 빈 폴더 경로를 전달합니다.

배포 폴더에는 Microsoft 구성 요소의 라이선스와 고지문도 포함됩니다. 빌드 스크립트는 SDK가 선택한 .NET 10 런타임이 10.0.16보다 오래된 경우에만 10.0.16으로 올립니다. 게시 후 `CareerProof.runtimeconfig.json`에서 포함된 런타임이 이 버전 이상인지 검사합니다. 이 설정은 빌드한 앱에 적용되며 PC의 SDK와 설치된 런타임은 그대로 유지됩니다. [Microsoft .NET 10.0.16 변경 내역](https://github.com/dotnet/core/blob/main/release-notes/10.0/10.0.16/10.0.16.md)

빌드 과정에서 NuGet 패키지를 복원하고 Python 3.14.10 Windows x64 임베디드 패키지와 Node.js 26.13.1 Windows x64 ZIP을 내려받습니다. 다운로드는 로컬 임시 폴더에 캐시되며, 빌드에 사용할 때 게시된 SHA-256 체크섬을 검증합니다. Node.js 패키지에서는 런타임 실행 파일과 라이선스를 사용합니다. [Microsoft .NET 게시](https://learn.microsoft.com/dotnet/core/deploying/) · [Python 3.14.10](https://www.python.org/downloads/release/python-31410/) · [Node.js 26.13.1](https://nodejs.org/en/blog/release/v26.13.1/)

Poppler 26.11.0과 실행에 필요한 DLL 및 글자 매핑 데이터는 고정한 conda-forge 패키지에서 복사합니다. `scripts/poppler-win-x64.json`에 다운로드 경로와 SHA-256을 기록했습니다. 배포 폴더의 `licenses/Poppler`에서 라이선스, 빌드 레시피와 패치, Poppler·글자 매핑 데이터·FreeType 등의 소스 압축 파일을 확인할 수 있습니다. [conda-forge Poppler 패키지](https://anaconda.org/conda-forge/poppler) · [Poppler 소스 릴리스](https://poppler.freedesktop.org/releases/)
