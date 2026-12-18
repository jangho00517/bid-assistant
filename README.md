# 입찰 보조 (bid-assistant)

건설 공사 입찰을 준비할 때 쓰는 **PWA(웹앱)** 입니다. 나라장터 공고를 불러오거나 엑셀로 올려서,
사정률·A값을 반영한 투찰가를 계산하고, 투찰 이력을 남길 수 있습니다.

- 배포 주소: <https://jangho00517.github.io/bid-assistant/>
- 아이폰: 사파리에서 열고 **공유 → 홈 화면에 추가** (전체 화면 앱처럼 실행)
- PC: 크롬 주소창의 **설치** 아이콘

## 화면

| 탭 | 기능 |
|---|---|
| 📋 공고 | 나라장터 실시간 조회(공사), 엑셀/CSV 업로드(낙찰정보 엑셀 자동 인식), 업종·지역·금액대·상태 필터, 정렬, 직접 추가, 📊 장성군 사정률 분석(내장 실제 낙찰 67건 즉시 적용), 카드별 ‘추천 사정률로 산출’ |
| 🧮 계산기 | 기초금액 · A값 · 낙찰하한율 · 사정률 → 예정가격/투찰금액/투찰률, 사정률별 표, 숫자만 복사, 이력 저장, 발주처 사정률 자동 적용(장성군 분석값) · 추천 투찰 예정 금액/±0.3%p 시나리오 |
| 📊 이력 | 저장된 투찰 건, 상태(대기/낙찰/탈락), 실제 개찰 사정률·1순위 금액 메모, 엑셀 내보내기 |
| ⚙️ 설정 | 기본 업종·지역·낙찰하한율·사정률·원단위 처리, API 키/프록시, JSON 백업·복원, 초기화 |

## 1. 나라장터 OpenAPI 연결

1. <https://www.data.go.kr> 회원가입 → 아래 두 서비스를 각각 **활용신청**(자동 승인)
   - **조달청_나라장터 입찰공고정보서비스** (`ad/BidPublicInfoService02/`)
     - `getBidPblancListInfoCnstwkPPSSrch02` — 공사 입찰공고 목록(검색조건 조회). 업종명(`indstrytyNm`)·마감제외(`bidClseExcpYn`)로 서버에서 걸러 받습니다.
     - `getBidPblancListInfoLicenseLimit02` — 공고별 면허제한정보 (`inqryDiv=2`, `bidNtceNo`, `bidNtceOrd`). 철콘 단독 투찰 가능 판별에 사용
     - `getBidPblancListInfoPrtcptPsblRgn02` — 공고별 참가가능지역정보 (`inqryDiv=2`, `bidNtceNo`, `bidNtceOrd`)
     - `getBidPblancListInfoCnstwk02` — 공사 입찰공고 목록(단순 조회). 연결 테스트에만 사용
     - `getBidPblancListInfoCnstwkBsisAmount02` — 공사 기초금액
     - `getBidPblancListBidPrceCalclAInfo02` — 입찰가격산식 A값 항목
   - **조달청_나라장터 낙찰정보서비스**
     - `getOpengResultListInfoCnstwk` — 개찰결과(개찰업체·순위)
     - `getScsbidListSttusCnstwk` — 낙찰현황(낙찰업체·낙찰금액·낙찰률)
     - `getScsbidListSttusCnstwkPPSSrch` — 낙찰현황(검색조건: `inqryDiv=2` 개찰일시 → `inqryDiv=1` 공고일시, 각각 `dminsttCd` 수요기관코드 → `dminsttNm` 전남광주통합특별시 장성군·전라남도 장성군·장성군 순) — 장성군 사정률 분석에 사용
     - `getScsbidListSttusCnstwk` — 낙찰현황(단순 조회: `inqryDiv=1` 날짜 조회, 지역 제한 없이 받아 장성 포함 건만 필터, 첫 구간 0건이면 `inqryDiv=2` 한 번 확인) — 사정률 분석 폴백에 사용
     - `getOpengResultListInfoCnstwkPPSSrch` — 개찰결과(검색조건: `inqryDiv=2`·`1`, `dminsttCd`/`dminsttNm`, 개찰완료 건만) — 낙찰현황이 0건일 때 사정률 분석 추가 폴백
     - `getOpengResultListInfoCnstwkPreparPcDetail` — 복수예비가격 상세(`plnprc` 예정가격 · `bssamt` 기초금액, `inqryDiv=2` 입찰공고번호)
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
- **낙찰정보 엑셀 자동 인식(v1.1.0)**: 헤더에 `기초금액` · `예정가격` · `예정가격사정률`이 함께 있으면 아이건설넷 낙찰정보 엑셀(예: `igunsul_bid_2026-12-18.xlsx`)로 판별해 공고 목록이 아니라 **장성군 사정률 표본**에 자동 병합·재분석합니다. 사정률은 `예정가격 ÷ 기초금액 × 100`, 낙찰률(`sucsfbidRate`)은 `1순위금액 ÷ 예정가격 × 100`으로 다시 계산합니다(아이건설넷의 `예정가격사정률` 열은 100% 대비 편차 표기라 계산에 쓰지 않습니다).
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

## 6. 공고 자동 필터 동작 (v1.0.7 → v1.0.10 — 철콘 단독 투찰만 · 장성군 투찰 가능)

회사가 가진 면허는 **철근ㆍ콘크리트공사업 하나**이고, 기본 지역 필터는 **`장성군 투찰 가능만(장성·전남전체·전국)`** 입니다(v1.0.10).

### 1) 1단계 — 공고 목록 받기
- `getBidPblancListInfoCnstwkPPSSrch02` 로 최근 1/3/7일 공사 공고를 받습니다(`bidClseExcpYn=Y`).
  - 철콘 단독 모드에서는 **업종 검색(`indstrytyNm`)** 후보를 시도합니다: `철근ㆍ콘크리트공사업` → `철근·콘크리트공사업` → `철근,콘크리트공사업`. 모두 0건이면 업종 조건 없이 다시 받습니다.
  - `dminsttNm=장성군`(수요기관) + `bidClseExcpYn=Y` 에 따른 장성군 보완 조회를 한 번 더 해 중복 없이 병합합니다.
  - 보완 조회가 실패해도 메인 결과는 그대로 보여 줍니다. 보완 조회 기간은 화면에서 고른 기간과 같습니다.

### 2) 2단계 — 면허제한·참가가능지역 확인 (`enrichEligibility`)
- 1단계 결과 중 **광주·전남 지역 조건을 통과하고 마감 전인 후보**(최대 60건, 장성군 → 철콘 표기 → 마감임박 순)를 골라, 공고마다 두 API를 호출합니다.
  - `getBidPblancListInfoLicenseLimit02` (`inqryDiv=2`, `bidNtceNo`, `bidNtceOrd`) → `lcnsLmtNm`(면허제한명), `permsnIndstrytyList`(허용업종목록), `indstrytyMfrcFldList`(주력업종분야목록), `lmtGrpNo`(제한그룹번호)
  - `getBidPblancListInfoPrtcptPsblRgn02` (`inqryDiv=2`, `bidNtceNo`, `bidNtceOrd`) → `prtcptPsblRgnNm`(참가가능지역명)
- 순수 함수 `BidCore.evaluateRcSoloEligibility(notice, licenseRows, regionRows)` 가 판별합니다.
  - **철콘 단독 가능(`soloEligible: true`, `soloStatus: 'eligible'`)**: 철콘 면허 하나로 면허제한을 충족(`lcnsLmtNm` 이 철콘뿐 / `permsnIndstrytyList` 허용업종에 철콘 / 대업종+`indstrytyMfrcFldList` 주력분야가 철콘뿐 / 다른 제한그룹이 철콘뿐).
  - **복합면허·타업종(`soloEligible: false`, `soloStatus: 'complex'`)**: 같은 제한그룹(`lmtGrpNo`) 안에 철콘+다른 업종이 함께 요구되거나, 철콘 주력분야 외 다른 주력분야를 함께 요구.
  - **철콘 아님(`soloStatus: 'other'`)**: 철콘이 아닌 다른 면허가 필수.
  - **미확인(`soloEligible: null`, `soloStatus: 'unknown'`)**: 면허제한 정보가 아예 내려오지 않음. 기본 목록에서는 빠지고, `복합면허·미확인 포함` 토글에서만 보입니다.
  - **지역제한**: `prtcptPsblRgnNm` 으로 `regionOk`(광주·전남 범위)와 `jangseongOk`(장성군 투찰 가능, v1.0.10)를 판별합니다. `BidCore.isJangseongEligibleRegion` 기준 — `전국`/`장성` 포함 → 통과, `전라남도`·`전남`·`전남광주` 도 전체 허용 → 통과, 장성 이외의 특정 전남 시·군(`전라남도 신안군`·`영암군` 등)이 함께 적혀 있고 `장성`이 없으면 제외, `광주광역시` 단독 등 타 시·도 단독은 제외.
- 호출량 줄이기·방어: 같은 `공고번호+차수` 는 12시간 동안 `localStorage` 캐시(`bidassistant.elig.v1`)를 재사용해 재호출하지 않습니다. 후보 확인은 동시 4건씩(`concurrency`), 코드 22·30·31·20 또는 HTTP 429 를 만나면 남은 확인을 중단하고 공고 목록은 그대로 돌려줍니다(`verifyAborted`).
- **API 호출량**: 불러오기 1회당 목록 조회 + 후보 수×2회(최대 60건이면 120회)가 들어갑니다(개발계정 하루 1,000회 한도). 캐시로 재조회는 줄어듭니다.

### 3) 화면
- 실시간 불러오기의 **`철콘 단독 투찰만`** 체크(기본 ON)를 켜면, 미리보기에서 `soloEligible === true` 인 공고만 남깁니다(끄면 업종 조건 없이 전체).
- 각 공고 카드/미리보기에 확인된 조건 한 줄을 보여 줍니다: `✅ 철콘 단독 가능 · 면허: 철근ㆍ콘크리트공사업 · 지역제한: 전라남도` 또는 `⚠️ 복합면허·타업종 필수 · …`.
- 목록 기본 업종 필터는 **`철콘 단독 투찰만`**, 기본 지역 필터는 **`장성군 투찰 가능만(장성·전남전체·전국)`** 입니다(v1.0.10, `db.settings.region='eligible'`). 필터의 **`복합면허·미확인 포함`** 칩(또는 업종 select)을 켜면 복합면허·미확인 공고까지 함께 봅니다(완전 타업종은 제외).
  - 지역 select 로 **`광주·전남 전체`**(`gjjn`), **`장성군 공고만`**(`jangseong`), **`전체`**(`all`) 도 고를 수 있습니다. `📍 장성군만` 칩을 끄면 기본인 `장성군 투찰 가능만` 으로 돌아갑니다.
  - `장성군 투찰 가능만` 은 참가가능지역 확인 결과(`jangseongOk`)가 있으면 그것으로, 없으면 공고의 지역·발주처(`region`·`agency`)로 판단합니다. 지역제한 확인 정보가 없고 발주처/공고지역이 타 시·군(신안군 등)이면 제외합니다. 예: 신안군 발주 + 지역제한 전라남도 → 통과, 신안군 발주 + 지역제한 전라남도 신안군 → 제외, 광주광역시 단독 → 제외, 전국 → 통과.
  - v1.0.10 에서 DB version 3 으로 올리며, 예전 기본값(`region='all'`)으로 저장된 설정은 `eligible` 로 한 번 옮깁니다.
- 면허 확인 정보가 없는 공고(엑셀·수동·v1.0.6 이전에 불러온 공고)는 업종·공고명의 철콘 표기로 판단합니다.

### 4) 공통
- **장성군 우선**: 지역·발주처·공고명·업종에 `장성` 이 들어간 공고는 목록과 실시간 미리보기에서 **항상 맨 위**에 모입니다(`📍 장성군` 배지). 정렬 기준은 장성군 안에서만 적용됩니다. **`📍 장성군만`** 칩으로 장성군 공고만 모아 볼 수 있습니다.
- `광주·전남 전체`(`gjjn`) 는 **현장지역(`cnstrtsiteRgnNm`)·발주처·공고명** 과 참가가능지역 확인 결과(`regionOk`)를 합쳐 판단합니다. 전남 22개 시·군명만 있어도 광주·전남으로 봅니다.
- 실시간 불러오기의 **`장성군 투찰 가능만(장성·전남전체·전국)`** 체크(기본 ON)는 불러온 공고 중 `jangseongOk` 기준으로 투찰 가능한 공고만 남깁니다(끄면 지역 조건 없이 전체).
- 마감된 공고는 `bidClseExcpYn=Y` 로 서버에서 제외합니다.

## 7. 발주처(장성군) 사정률 분석 (v1.0.8 → v1.1.0)

### 0) 내장 실제 낙찰 표본 67건 (v1.1.0)
- 2026년 장성군 철콘 실제 개찰 67건(2026-12-18 기준 · 아이건설넷 낙찰정보 `낙찰2026-12-18_1.xlsx`, 시트 `igunsul_bid_2026-12-18`)을 `BidCore.BUILTIN_JANGSEONG_AWARDS`에 내장했습니다.
- 각 레코드는 `bidNtceNo`, `bidNtceOrd`, `bidNtceNm`, `dminsttNm`, `rlOpengDt`, `bssamt`(기초금액), `plnprc`(예정가격), `winAmt`(1순위금액), `sucsfbidRate`(`winAmt ÷ plnprc × 100`), `prtcptCnum`(참여업체수)을 담습니다. 사정률은 `normalizeAgencyRateRecord`가 `plnprc ÷ bssamt × 100`으로 계산합니다(예: 38,885,950 ÷ 38,250,000 = 101.663%).
- **앱 첫 화면부터 바로 적용**: 업로드·API 캐시가 없어도 내장 67건이 즉시 활성 표본이 되어(추천 사정률 **99.807%**) 공고 카드의 `📊 추천 사정률로 산출`, 계산기의 `발주처 사정률 자동 적용(장성군 분석값)`이 API 키 없이도 바로 추천 투찰 예정 금액을 계산합니다. 분석 카드에는 `2026년 장성군 철콘 실제 개찰 67건 · 2026-12-18 기준`으로 표시됩니다.
- **분석 통계(67건 전체 유효)**: 사정률 평균 **99.835%**, 중앙값 **99.745%**, 추천 사정률 **99.807%**, 범위 **97.950 ~ 101.663%**, 표준편차 0.790%p, 평균 낙찰률(낙찰금액÷예정가격) **90.649%**, 낙찰률 중앙값 90.334%, 낙찰금액÷기초금액 평균 90.505%.
- **병합 규칙(`mergeAgencyRecords`)**: 내장 67건(또는 업로드 표본)을 기준선으로 두고 G2B API·엑셀 결과를 `bidNtceNo` 기준으로 병합합니다. 같은 공고는 새 유효 레코드가 덮어쓰되 낙찰금액 등 기존 값이 빈 경우 유지하고, 겹치지 않는 새 공고는 추가합니다.
- **↻ 새로 분석(G2B API)**: `fetchAgencyAssessmentStats(..., { baseRecords, baseLabel })`로 기준 표본을 넘겨 API 결과와 병합합니다. G2B API가 **0건**을 돌려줘도 내장 67건 표본은 지워지지 않고 유지되며 상태줄에 `G2B 신규 0건 · 장성군 기준 표본 67건 유지`라고 표시합니다. 새 낙찰이 있으면 `G2B 신규 N건 병합`으로 갱신됩니다.
- **낙찰정보 엑셀 업로드**: `parseAwardExcelRows(rows)`가 헤더(`기초금액`·`예정가격`·`예정가격사정률`)로 낙찰정보 엑셀을 판별해 `normalizeAgencyRateRecord` 형식 레코드로 파싱하고, `#fileInput`/드래그 업로드한 파일을 장성군 사정률 표본에 병합·`bidassistant.agencyStats.v2` 캐시 저장 후 바로 재분석 결과를 표시합니다.

### 1) 조회 흐름 (`NaraApi.fetchAgencyAssessmentStats`, v1.0.10)
- 2026-11-10 정책(1회 조회기간 최대 7일)에 맞춰 **최근 28일을 7일씩 4구간**으로 나눠 조회합니다(`numOfRows=500`, `inqryDiv=2` 개찰일시).
- **조회 방어 체인** (앞 단계가 0건이면 다음 단계로):
  1. **수요기관코드(`dminsttCd`) 우선** — 앱에 저장된 장성군 공고의 `raw.dminsttCd` / `raw.ntceInsttCd`(공고기관명이 장성 관련일 때만)에서 모은 코드로 `getScsbidListSttusCnstwkPPSSrch` 를 조회합니다. 나라장터 공식 수요기관명이 `장성군` 이 아니라 `전남광주통합특별시 장성군` 등이어도 코드로 정확히 잡습니다.
  2. **수요기관명 폴백** — `dminsttNm`을 `전남광주통합특별시 장성군` → `전라남도 장성군` → `장성군` → (저장 공고의 정확한 명칭) 순으로 시도합니다.
  3. **`inqryDiv=1`(공고일시) 폴백** — 그래도 0건이면 **코드 → 명칭 후보 전체를 다시** `inqryDiv=1` 로 28일 조회합니다(v1.0.10).
  4. **지역 제한 없는 폴백** — `getScsbidListSttusCnstwk`(`inqryDiv=1` 날짜 조회 — 이 오퍼레이션은 `inqryDiv=2` 를 날짜 조건으로 받지 않음, 최근 14일 7일×2구간, `numOfRows=500`, 최대 4페이지)를 기관 조건 없이 받아 `dminsttNm`·`ntceInsttNm`·`bidNtceNm` 에 `장성` 이 들어간 건만 남깁니다. `inqryDiv=1` 첫 구간이 0건이면 같은 구간을 `inqryDiv=2` 로 한 번 확인하고, 응답이 있으면 남은 구간도 `inqryDiv=2` 로 조회합니다. 14일 안에도 없으면 **자동으로 56일(8주)까지 확장**(`expandDays`, 기본 true)해 최소 표본을 확보합니다.
  5. **개찰결과 폴백(v1.0.10)** — 그래도 0건이면 `getOpengResultListInfoCnstwkPPSSrch`(`inqryDiv=2` → `1`, 코드/명칭 후보 전체)로 개찰결과 목록을 받아 `progrsDivCdNm` 이 `개찰완료` 인 장성 건만 모읍니다(유찰·재입찰 제외). 낙찰현황에 없어도 개찰 완료 건은 예정가격·기초금액을 확인할 수 있습니다.
- 응답에서 수요기관명·코드가 장성군과 맞는 건만 남기고(타 기관 제외) 공고번호+차수+분류+재입찰번호로 중복을 없앤 뒤 최신 개찰 순으로 정렬합니다.
- 최근 건(기본 최대 40건, 최신순)마다 `getOpengResultListInfoCnstwkPreparPcDetail`(`inqryDiv=2`, `bidNtceNo`)를 호출해 `plnprc`(예정가격)·`bssamt`(기초금액)을 붙입니다. (복수예가 15행 중 첫 유효값 사용)
- 결과는 **12시간 `localStorage` 캐시** (`bidassistant.agencyStats.v2`, 키 `장성군|28`). `force:true`(“↻ 새로 분석”)면 새로 조회합니다.
  - **표본 0건 결과는 캐시하지 않습니다**(12시간 동안 0건으로 고정되는 것을 방지). 예전 `bidassistant.agencyStats.v1`(v1.0.8) 0건 캐시는 읽지 않고 지웁니다.
  - 응답에는 실제 시도한 코드·명칭과 결과를 `attempts` 로 남기고(`op`, `inqryDiv`, `calls`, `items`=API가 돌려준 전체 건수, `matched`, `status`), 표본이 0건이면 결과 카드·상태줄에 `시도: dminsttCd=… → 반환 N건 중 일치 M건 / 응답: 호출 N회 · 정상 · 빈결과 · 코드03 · 오류` 를 표시합니다(v1.0.10).
- **429/한도 방어**: 코드 20·22·30·31 또는 HTTP 429 를 만나면 남은 호출을 중단하고 모은 것만으로 부분 결과(`aborted:true`)를 돌려줍니다. 코드 03(조회 결과 없음)은 오류가 아니라 빈 구간으로 처리합니다.
- 호출량: 코드·명칭으로 바로 찾으면 목록 4회 + 예비가격 최대 40회 ≈ 최대 44회(개발계정 일 1,000회). 0건 폴백까지 가면 목록 추가 조회(명칭 3개·inqryDiv=1 전체 후보·지역무제한 14~56일·개찰결과 2회전)가 더해집니다. 캐시 중에는 0회.

### 2) 분석 로직 (`BidCore`)
- `normalizeAgencyRateRecord(raw)` — API item ↔ 정규화 레코드. `사정률 = plnprc / bssamt × 100`. `plnprc` 가 비면 `sucsfbidAmt ÷ (sucsfbidRate/100)` 로 도출. 기초금액·예정가격이 양수이고 사정률 **95~105%** 인 건만 유효(`valid`). `낙찰률 = sucsfbidRate`(예정가격 대비), 참고로 `낙찰금액 ÷ 기초금액` 도 계산.
- `analyzeAgencyRates(records, { maxRecent:10 })` — 유효 표본의 `count`, `mean`, `median`, `min`, `max`, `stddev`(모집단), `recommendedRate`, 낙찰률 평균/중앙값, `recent`(최근 10건: 공고명·개찰일·기초금액·예정가격·사정률·낙찰률·참여업체수).
  - **추천 사정률** = `0.75 × 중앙값 + 0.25 × 최근 5건 중앙값` 을 기본으로, 표본의 절반 이상이 폭 0.3%p 안에 모이면 그 밀집구간 평균을 25% 더 반영해 소수점 3자리로 반올림(95~105% 범위로 제한).
- `calcRecommendedBid({ bssamt, aValue, lwltRate, targetAssessmentRate })`
  ```
  추정 예정가격 = Math.round(bssamt × targetAssessmentRate / 100)
  추천 투찰 예정 금액 = Math.ceil((추정 예정가격 − aValue) × lwltRate / 100 + aValue)   ← 낙찰하한가 미달 방지를 위해 올림
  ```
  - `scenarios` 3개(±0.3%p): **보수**(사정률 +0.3%p, 하한 미달 위험을 줄인 안전 금액) / **추천** / **공격**(사정률 −0.3%p, 낮은 금액으로 승부). 각 시나리오의 사정률·추정 예정가격·투찰 예정 금액·투찰률·추천 대비 차이를 반환.

### 3) 화면
- **공고 탭**: `📊 장성군 사정률 분석` 카드 — 추천 사정률(크게), 사정률 평균·중앙값·표준편차·범위, 평균 낙찰률·중앙값, 낙찰금액÷기초금액 평균, 최근 개찰 표(최대 10건), `계산기에 추천 사정률 적용` 버튼. 표본이 없으면 시도한 기관명·코드와 API 응답 요약을 보여 줍니다.
- **공고 카드**: `📊 추천 사정률로 산출` — 기초금액·A값·낙찰하한율·장성군 추천 사정률을 계산기에 자동 입력하고 바로 계산기 탭으로 이동합니다.
- **계산기 탭**: `📊 장성군 사정률 분석` 카드와 `발주처 사정률 자동 적용(장성군 분석값)` 버튼. 추천 사정률이 적용되면 결과 카드가 **추천 투찰 예정 금액 / 추정 예정가격 / ±0.3%p 시나리오 표**로 표시되고, 사정률을 직접 바꾸면 일반 계산으로 돌아갑니다.

## 8. 테스트

```
cd tests && node core.test.js
```

Node 18+ 에서 순수 로직(금액/날짜 파싱, 컬럼 매핑, 계산식, 필터, 장성군 사정률 분석)을 검증합니다.
`tests/api-fetch.test.py` 는 가짜 fetch 로 공고 조회 흐름(업종 후보 → 방어 재조회, 페이지네이션)과 장성군 사정률 분석(7일×4구간 조회 → 예비가격상세 조인 → 캐시·429 방어, v1.0.9 `dminsttCd` 우선·명칭 폴백·`inqryDiv=1`·지역무제한 14→56일 폴백·0건 캐시 미저장·v1 캐시 제거, v1.0.10 `getScsbidListSttusCnstwk` `inqryDiv=1`·`inqryDiv=2` 확인·PPSSrch `inqryDiv=1` 전체 후보·개찰결과 `getOpengResultListInfoCnstwkPPSSrch` 폴백·`attempts.items` 반환 건수, v1.1.0 기준 표본 `baseRecords` 병합·G2B 0건에도 기준 표본 유지·캐시 저장)을 검증합니다(py_mini_racer 필요).
`tests/core.test.js` 는 v1.1.0 내장 67건 분석 통계, `parseAwardExcelRows`(실제 원본 행 fixture `tests/fixtures/jangseong-awards-2026.rows.json` 67건 파싱 일치), `mergeAgencyRecords` 도 함께 검증합니다.

## 라이선스

개인 업무용으로 만든 앱입니다. SheetJS(CDN)는 Apache-2.0 입니다.
