# 입찰 보조 (bid-assistant)

건설 공사 입찰을 준비할 때 쓰는 **PWA(웹앱)** 입니다. 나라장터 공고를 불러오거나 엑셀로 올려서,
사정률·A값을 반영한 투찰가를 계산하고, 투찰 이력을 남길 수 있습니다.

- 배포 주소: <https://jangho00517.github.io/bid-assistant/>
- 아이폰: 사파리에서 열고 **공유 → 홈 화면에 추가** (전체 화면 앱처럼 실행)
- PC: 크롬 주소창의 **설치** 아이콘

## 화면

| 탭 | 기능 |
|---|---|
| 📋 공고 | 나라장터 실시간 조회(공사), 엑셀/CSV 업로드, 업종·지역·금액대·상태 필터, 정렬, 직접 추가 |
| 🧮 계산기 | 기초금액 · A값 · 낙찰하한율 · 사정률 → 예정가격/투찰금액/투찰률, 사정률별 표, 숫자만 복사, 이력 저장 |
| 📊 이력 | 저장된 투찰 건, 상태(대기/낙찰/탈락), 실제 개찰 사정률·1순위 금액 메모, 엑셀 내보내기 |
| ⚙️ 설정 | 기본 업종·지역·낙찰하한율·사정률·원단위 처리, API 키/프록시, JSON 백업·복원, 초기화 |

## 1. 나라장터 OpenAPI 연결

1. <https://www.data.go.kr> 회원가입 → 아래 두 서비스를 각각 **활용신청**(자동 승인)
   - **조달청_나라장터 입찰공고정보서비스** (`ad/BidPublicInfoService02/`)
     - `getBidPblancListInfoCnstwkPPSSrch02` — 공사 입찰공고 목록(검색조건 조회). 업종명(`indstrytyNm`)·마감제외(`bidClseExcpYn`)로 서버에서 걸러 받습니다.
     - `getBidPblancListInfoCnstwk02` — 공사 입찰공고 목록(단순 조회). 연결 테스트에만 사용
     - `getBidPblancListInfoCnstwkBsisAmount02` — 공사 기초금액
     - `getBidPblancListBidPrceCalclAInfo02` — 입찰가격산식 A값 항목
   - **조달청_나라장터 낙찰정보서비스**
     - `getOpengResultListInfoCnstwk` — 개찰결과(개찰업체·순위)
     - `getScsbidListSttusCnstwk` — 낙찰현황(낙찰업체·낙찰금액·낙찰률)
     - `getOpengResultListInfoCnstwkPreparPcDetail` — 복수예비가격 상세
2. 마이페이지 → 오픈API → 인증키에서 **일반 인증키(Decoding)** 를 복사
3. 앱의 **설정 → 나라장터 API** 또는 **공고 탭 상단**에 붙여넣고 저장

- 키는 이 브라우저의 `localStorage` 에만 저장되고, 조회할 때 `apis.data.go.kr` 로만 전달됩니다.
- 개발계정은 **하루 1,000회** 호출 제한이 있습니다. 앱 설정 화면에 오늘 호출 횟수가 표시됩니다.
- 공사 목록 조회 기간은 API 정책상 **최대 7일**입니다(2026-11-10 정책 변경).
- 새로 활용신청한 직후에는 서버 반영까지 10~30분 걸려 `등록되지 않은 ServiceKey(코드 30)` 가 나올 수 있습니다.

### CORS

`apis.data.go.kr` 은 요청 `Origin` 을 그대로 돌려주는 `Access-Control-Allow-Origin` 헤더를 보내므로,
**GitHub Pages 에서 브라우저가 직접 호출해도 됩니다** (2026-12 확인).
사내망·다른 브라우저에서 막히면 **설정 → 프록시 URL** 에 Apps Script 웹앱 주소를 넣어 우회할 수 있습니다.
앱의 `프록시 코드 보기` 버튼에 붙여넣을 코드가 있습니다.

```js
function doGet(e) {
  var url = e.parameter.url;
  if (!url || url.indexOf("https://apis.data.go.kr/1230000/") !== 0) {
    return ContentService.createTextOutput(JSON.stringify({error: "invalid url"}))
      .setMimeType(ContentService.MimeType.JSON);
  }
  var res = UrlFetchApp.fetch(url, {muteHttpExceptions: true});
  return ContentService.createTextOutput(res.getContentText())
    .setMimeType(ContentService.MimeType.JSON);
}
```

## 2. 엑셀 · CSV

- 지원: `.xlsx` `.xls` `.csv` `.txt`(탭 구분)
- 아이건설넷 맞춤정보, 나라장터 입찰공고 다운로드 파일의 **다양한 열 이름**을 자동으로 인식합니다.
  - 공고명/공사명/건명, 공고번호, 업종/대업종/종목, 기초금액, 추정가격,
    발주처/발주기관/수요기관, 지역/지역제한, 투찰마감일/마감일시, 개찰일, A값
- 헤더가 1행에 있지 않아도 위쪽 30행 안에서 헤더 행을 찾습니다.
- `(천원)` `(만원)` `(백만원)` 단위 표기를 읽어 원 단위로 환산합니다.
- 엑셀 파싱은 [SheetJS](https://sheetjs.com) CDN 을 사용하며, 한 번 받은 뒤에는 오프라인에서도 동작합니다.

## 3. 계산식

```
예정가격 = 기초금액 × 사정률 / 100
투찰금액 = A값 > 0 ? (예정가격 − A값) × 낙찰하한율 / 100 + A값
                    : 예정가격 × 낙찰하한율 / 100
투찰률   = 투찰금액 / 기초금액 × 100
```

- 원단위 처리는 **반올림(기본) / 절사 / 올림** 중 선택합니다.
- 실제 투찰 전 공고문의 낙찰하한율·A값·원단위 규정을 반드시 확인하세요.

## 4. 데이터 · 개인정보

- 공고, 이력, 설정은 모두 브라우저 `localStorage` 에만 저장됩니다(서버 없음).
- **API 키는 JSON 백업에 포함되지 않습니다.**
- 코드에 회사명·계정·입찰 내역 같은 민감 정보는 들어 있지 않습니다.
- 브라우저 데이터를 지우면 앱 데이터도 사라지므로, 중요한 이력은 **JSON 백업**을 받아 두세요.

## 5. 개발

```
index.html      화면 구조
styles.css      스타일 (모바일 우선, iPhone PWA)
app-core.js     순수 로직 (금액/날짜 파싱, 엑셀 컬럼 매핑, 계산식, 필터, 통계)
app-api.js      나라장터 OpenAPI 클라이언트 (JSON/XML 응답, 재시도, 프록시)
app.js          화면 이벤트 · 렌더링
sw.js           오프라인 캐시
manifest.json   PWA 매니페스트
```

배포: `main` 브랜치 루트 → GitHub Pages (Deploy from a branch).
파일을 수정하면 **두 곳의 버전을 함께** 올려 주세요 — `sw.js` 의 `CACHE_VERSION`, `index.html` 의 `?v=` 값.
그래야 폰에 설치된 앱이 예전 파일을 계속 쓰지 않습니다.

## 6. 공고 자동 필터 동작 (v1.0.5)

- `철근콘크리트만` 을 켜면 목록 조회를 **업종 검색**(`indstrytyNm`)으로 요청합니다. 나라장터 목록 응답에는 참가가능 면허 목록이 없어서, 업종명은 서버 검색으로만 잡을 수 있습니다.
  - 업종명 표기(가운뎃점 종류)에 따라 0건이 올 수 있어 `철근ㆍ콘크리트공사업` → `철근·콘크리트공사업` → `철근,콘크리트공사업` 순으로 시도하고, 모두 비면 **업종 조건 없이** 다시 받습니다(0건으로 막히지 않게). 이때는 결과 상태줄에 `업종검색 안 됨` 이라고 표시됩니다.
  - 업종 검색이 적용된 경우 목록에서 다시 철콘으로 거르지 않습니다(면허 정보가 없어 걸러 버리면 공고가 사라짐).
- `광주·전남만` 은 **현장지역(`cnstrtsiteRgnNm`)·발주처·공고명**을 합쳐 판단합니다. 발주처가 `익산지방국토관리청` 같아도 현장이 전남이면 잡히고, 전남 22개 시·군명(`목포·여수·순천·나주·광양·담양·곡성·구례·고흥·보성·화순·장흥·강진·해남·영암·무안·함평·영광·장성·완도·진도·신안`)만 있어도 광주·전남으로 봅니다.
- 마감된 공고는 `bidClseExcpYn=Y` 로 서버에서 제외합니다(결과가 비면 마감 포함으로 재조회).

## 7. 테스트

```
cd tests && node core.test.js
```

Node 18+ 에서 순수 로직(금액/날짜 파싱, 컬럼 매핑, 계산식, 필터)을 검증합니다.
`tests/api-fetch.test.py` 는 가짜 fetch 로 공고 조회 흐름(업종 후보 → 방어 재조회, 페이지네이션)을 검증합니다(py_mini_racer 필요).

## 라이선스

개인 업무용으로 만든 앱입니다. SheetJS(CDN)는 Apache-2.0 입니다.
