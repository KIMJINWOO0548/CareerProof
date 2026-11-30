# CareerProof Windows 앱

## 실행

1. Windows x64 배포 ZIP을 풀고 그 안의 `CareerProof.exe`를 실행합니다.
2. 지원서를 선택하거나 추가하면 앱 창에서 문항 작성, 사실 원장, 공고 매칭, 심사와 내보내기를 사용할 수 있습니다.

.NET, Python, Node.js가 배포 폴더에 포함됩니다. 실행 파일과 함께 배포 폴더 전체를 보관하세요. Windows에 Microsoft Edge WebView2 Evergreen Runtime이 필요한 경우 Microsoft 설치 페이지에서 받을 수 있습니다. [WebView2 Runtime 다운로드](https://developer.microsoft.com/microsoft-edge/webview2/#download-section)

작업 데이터와 렌더링 프로필은 사용자별 `%LOCALAPPDATA%\CareerProof`에 저장됩니다. 별도 저장 위치가 필요한 경우 앱을 실행하기 전에 `CAREERPROOF_DATA_DIR` 환경 변수에 폴더의 절대 경로를 지정합니다.

TXT·JSON 내보내기와 인쇄는 앱에서 실행합니다. 포트폴리오 PDF에서 텍스트를 추출하려면 `pdftotext`가 PATH에 있어야 합니다. 공식 AI CLI 작성 기능을 사용하려면 해당 CLI에 로그인한 뒤 앱에 표시된 명령을 PowerShell에서 실행하고 연결 코드를 입력합니다.

## 소스에서 실행

Windows PowerShell에서 .NET 10 SDK, WebView2 Runtime과 PATH에 Python 3.12 이상이 있는 상태로 저장소 루트에서 실행합니다. Python이 다른 위치에 있으면 `CAREERPROOF_PYTHON`에 `python.exe`의 절대 경로를 지정할 수 있습니다. Node.js 워커를 개발 빌드에서 실행하려면 PATH에 Node.js 22.12 이상이 필요합니다.

~~~powershell
dotnet run --project desktop/CareerProof.Desktop.csproj
~~~

## 배포 폴더와 ZIP 빌드

Windows에서 .NET 10 SDK와 PowerShell 7을 사용합니다.

~~~powershell
pwsh -File .\scripts\build-desktop.ps1 -Zip
~~~

스크립트가 출력한 실행 파일을 열거나 ZIP을 전달합니다. 기본 출력은 임시 폴더의 `CareerProof-build` 아래에 생성됩니다. 보관 위치를 지정하려면 `-OutputPath`에 새 폴더 또는 빈 폴더 경로를 전달합니다.

배포 폴더에는 Microsoft 구성 요소의 라이선스와 고지문도 포함됩니다.

빌드 과정에서 NuGet 패키지를 복원하고 Python 3.14.10 Windows x64 임베디드 패키지와 Node.js 26.13.1 Windows x64 ZIP을 내려받습니다. 다운로드는 로컬 임시 폴더에 캐시되며, 빌드에 사용할 때 게시된 SHA-256 체크섬을 검증합니다. Node.js 패키지에서는 런타임 실행 파일과 라이선스를 사용합니다. [Microsoft .NET 게시](https://learn.microsoft.com/dotnet/core/deploying/) · [Python 3.14.10](https://www.python.org/downloads/release/python-31410/) · [Node.js 26.13.1](https://nodejs.org/en/blog/release/v26.13.1/)
