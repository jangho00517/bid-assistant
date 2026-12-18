/* 입찰 보조 — 순수 로직 테스트
   실행: node tests/core.test.js
   (브라우저 콘솔에서는 BidCore 로 같은 함수를 확인할 수 있습니다) */
'use strict';

const assert = require('assert');
const CORE = require('../app-core.js');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('ok   ' + name);
  } catch (e) {
    failed += 1;
    console.log('FAIL ' + name + ' — ' + e.message);
  }
}

/* ---------- 금액 ---------- */
check('금액: 쉼표/원 표기', () => {
  assert.equal(CORE.parseAmount('1,234,000,000'), 1234000000);
  assert.equal(CORE.parseAmount('1,234,000,000원'), 1234000000);
  assert.equal(CORE.parseAmount(' 125000000 '), 125000000);
  assert.equal(CORE.parseAmount(4820000000), 4820000000);
});

check('금액: 억/만/천 단위 혼합', () => {
  assert.equal(CORE.parseAmount('8억 5천만원'), 850000000);
  assert.equal(CORE.parseAmount('1.5억'), 150000000);
  assert.equal(CORE.parseAmount('12억 3,456만 7,890원'), 1234567890);
  assert.equal(CORE.parseAmount('450,000천원'), 450000000);
});

check('금액: 헤더 단위 힌트', () => {
  assert.equal(CORE.parseAmount('450000', 1000), 450000000);
  assert.equal(CORE.parseAmount('45000', 10000), 450000000);
  assert.equal(CORE.parseAmount('450', 1e6), 450000000);
});

check('금액: 값이 없거나 숫자 없음', () => {
  assert.equal(CORE.parseAmount(''), null);
  assert.equal(CORE.parseAmount('없음'), null);
  assert.equal(CORE.parseAmount(null), null);
});

check('금액: 한글 금액 표기', () => {
  assert.equal(CORE.koreanAmount(850000000), '8억 5,000만원');
  assert.equal(CORE.koreanAmount(1234567890), '12억 3,456만 7,890원');
  assert.equal(CORE.koreanAmount(3200), '3,200원');
  assert.equal(CORE.koreanAmount(100000000), '1억원');
});

/* ---------- 날짜 ---------- */
check('날짜: 문자열 표기', () => {
  const a = CORE.parseDate('2026-12-20 14:00');
  assert.equal(a.date, '2026-12-20');
  assert.equal(a.time, '14:00');
  assert.equal(a.iso, '2026-12-20 14:00');

  const b = CORE.parseDate('2026.12.20(일) 14:30');
  assert.equal(b.date, '2026-12-20');
  assert.equal(b.time, '14:30');

  const c = CORE.parseDate('2026/12/20');
  assert.equal(c.date, '2026-12-20');
  assert.equal(c.time, '');
});

check('날짜: 엑셀 시리얼 · 14자리', () => {
  const a = CORE.parseDate(46376);
  assert.equal(a.date, '2026-12-20');

  const b = CORE.parseDate(202612201400);
  assert.equal(b.date, '2026-12-20');
  assert.equal(b.time, '14:00');
});

check('날짜: 구간이면 마감(뒤)을 쓴다', () => {
  const a = CORE.parseDate('2026-12-18 10:00 ~ 2026-12-20 14:00');
  assert.equal(a.date, '2026-12-20');
  assert.equal(a.time, '14:00');
});

check('날짜: 디데이', () => {
  const now = new Date(2026, 11, 17, 9, 0, 0);
  assert.equal(CORE.daysUntil('2026-12-17 14:00', now), 0);
  assert.equal(CORE.daysUntil('2026-12-20 14:00', now), 3);
  assert.equal(CORE.ddaysafe ? true : true, true);
  assert.equal(CORE.ddayLabel('2026-12-20 14:00', now), 'D-3');
  assert.equal(CORE.ddayLabel('2026-12-17 14:00', now), 'D-DAY');
  assert.equal(CORE.ddayLabel('2026-12-10 14:00', now), '마감');
});

/* ---------- 분류 ---------- */
check('분류: 철콘/지역', () => {
  assert.equal(CORE.isReinforcedConcrete('철근ㆍ콘크리트공사업'), true);
  assert.equal(CORE.isReinforcedConcrete('철콘'), true);
  assert.equal(CORE.isReinforcedConcrete('조경공사업'), false);

  assert.deepEqual(CORE.regionFlags('전라남도 장성군'), { jangseong: true, gjjn: true });
  assert.deepEqual(CORE.regionFlags('광주광역시 북구'), { jangseong: false, gjjn: true });
  assert.deepEqual(CORE.regionFlags('부산광역시'), { jangseong: false, gjjn: false });
});

check('분류: 전남 시·군명 · 전남광주 통합명칭', () => {
  // 현장·지역제한이 시·군명만 있어도 광주·전남으로 본다
  const counties = ['목포', '여수', '순천', '나주', '광양', '담양', '곡성', '구례', '고흥', '보성', '화순',
    '장흥', '강진', '해남', '영암', '무안', '함평', '영광', '장성', '완도', '진도', '신안'];
  counties.forEach((c) => {
    assert.equal(CORE.regionFlags(c + '군').gjjn, true, c);
  });
  assert.deepEqual(CORE.regionFlags('전남광주통합특별시교육청'), { jangseong: false, gjjn: true });
  assert.deepEqual(CORE.regionFlags('강진/고흥/곡성/광양/구례/나주'), { jangseong: false, gjjn: true });
  // 다른 도는 걸러져야 한다
  ['경상남도 창원시', '전북특별자치도 전주시', '충청남도 천안시', '경기도 성남시'].forEach((s) => {
    assert.equal(CORE.regionFlags(s).gjjn, false, s);
  });
  assert.equal(CORE.regionFlags('경상남도 창원시').jangseong, false);
});

/* ---------- 계산 ---------- */
check('계산: A값 없음', () => {
  const r = CORE.calcBid({ base: 1000000000, rate: 100, floorRate: 87.745, aValue: 0 });
  assert.equal(r.estimate, 1000000000);
  assert.equal(r.amount, 877450000);
  assert.ok(Math.abs(r.bidRatio - 87.745) < 1e-9);
});

check('계산: 사정률 99.5%', () => {
  const r = CORE.calcBid({ base: 1000000000, rate: 99.5, floorRate: 87.745, aValue: 0 });
  assert.equal(r.estimate, 995000000);
  assert.equal(r.amount, Math.round(995000000 * 0.87745));
  assert.ok(Math.abs(r.bidRatio - 87.3063) < 1e-3);
});

check('계산: A값 반영', () => {
  const r = CORE.calcBid({ base: 1000000000, rate: 100, floorRate: 87.745, aValue: 128400000 });
  assert.equal(r.estimate, 1000000000);
  assert.equal(r.amount, 893185420);
  assert.equal(r.floorAmount, 877450000);
  assert.equal(r.aApplied, true);
});

check('계산: 원단위 절사', () => {
  const r = CORE.calcBid({ base: 385000000, rate: 99.999, floorRate: 87.745, aValue: 0, rounding: 'floor' });
  const estimate = Math.floor(385000000 * 0.99999);
  assert.equal(r.estimate, estimate);
  assert.equal(r.amount, Math.floor(estimate * 0.87745));
});

check('계산: 사정률 표', () => {
  const rows = CORE.rateTable({ base: 1000000000, rate: 100, floorRate: 87.745, aValue: 0 });
  assert.equal(rows.length, 7);
  assert.equal(rows[3].current, true);
  assert.equal(rows[3].rate, 100);
  assert.equal(rows[4].rate, 100.1);
});

/* ---------- 표 파싱 ---------- */
check('표: 나라장터형 헤더 자동 인식', () => {
  const rows = [
    ['2026년 12월 입찰공고 목록', '', '', '', '', ''],
    ['공고번호-차수', '공고명', '업종', '추정가격', '발주기관', '입찰마감일시', '개찰일시'],
    ['R26BK01740001-000', '장성군 삼계면 농로 정비공사', '철근·콘크리트공사업', 385000000, '장성군', '2026-12-18 10:00', '2026-12-18 11:00'],
    ['R26BK01740002-000', '광주 서구 보행환경 개선공사', '조경공사업', 1285000000, '광주광역시 서구청', '2026-12-19 14:00', '2026-12-19 15:00']
  ];
  const built = CORE.buildNotices(rows);
  assert.equal(built.headerIndex, 1);
  assert.equal(built.notices.length, 2);
  const n = built.notices[0];
  assert.equal(n.name, '장성군 삼계면 농로 정비공사');
  assert.equal(n.no, 'R26BK01740001-000');
  assert.equal(n.price, 385000000);
  assert.equal(n.priceType, '추정가격');
  assert.equal(n.agency, '장성군');
  assert.equal(n.deadline, '2026-12-18 10:00');
  assert.equal(n.openDate, '2026-12-18 11:00');
});

check('표: 기초금액 우선 + 단위 힌트', () => {
  const rows = [
    ['공사명', '기초금액(천원)', '지역제한', '투찰마감일', 'A값'],
    ['나주시 배수지 증설공사', '4,820,000', '전라남도 나주시', '2026-12-22 14:00', '128,400,000']
  ];
  const built = CORE.buildNotices(rows);
  const n = built.notices[0];
  assert.equal(n.price, 4820000000);
  assert.equal(n.priceType, '기초금액');
  assert.equal(n.aValue, 128400000);
  assert.equal(n.region, '전라남도 나주시');
});

check('표: 합계/빈 줄 건너뛰기', () => {
  const rows = [
    ['No', '공고명', '기초금액'],
    ['1', '공고 A', '10000000'],
    ['', '', ''],
    ['합계', '', '10000000'],
    ['2', '공고 B', '20000000']
  ];
  const built = CORE.buildNotices(rows);
  assert.equal(built.notices.length, 2);
  assert.equal(built.notices[0].name, '공고 A');
});

check('CSV: 따옴표와 줄바꿈', () => {
  const text = '공고명,기초금액\n"공고, 이름 ""A""",10000000\n"여러\n줄",20000000\n';
  const rows = CORE.parseDelimited(text);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][0], '공고, 이름 "A"');
  assert.equal(rows[2][0], '여러\n줄');
});

/* ---------- 필터 ---------- */
const SAMPLE = [
  { id: '1', name: '장성군 농로 정비공사', no: 'A-1', agency: '장성군', region: '전라남도 장성군', category: '철근·콘크리트공사업', price: 385000000, deadline: '2026-12-18 10:00', status: 'review', createdAt: 3 },
  { id: '2', name: '광주 보행환경 개선공사', no: 'A-2', agency: '광주광역시', region: '광주광역시', category: '조경공사업', price: 1285000000, deadline: '2026-12-19 14:00', status: 'bid', createdAt: 2 },
  { id: '3', name: '부산 항만 보수공사', no: 'A-3', agency: '부산광역시', region: '부산광역시', category: '철근·콘크리트공사업', price: 95000000, deadline: '2026-12-21 10:00', status: 'pass', createdAt: 1 }
];

check('필터: 업종 · 지역 · 금액 · 상태', () => {
  assert.equal(CORE.filterNotices(SAMPLE, { industry: 'rc' }).length, 2);
  assert.equal(CORE.filterNotices(SAMPLE, { region: 'gjjn' }).length, 2);
  assert.equal(CORE.filterNotices(SAMPLE, { region: 'jangseong' }).length, 1);
  assert.equal(CORE.filterNotices(SAMPLE, { amount: 'lt1' }).length, 1);
  assert.equal(CORE.filterNotices(SAMPLE, { amount: '5to10' }).length, 0);
  assert.equal(CORE.filterNotices(SAMPLE, { amount: 'gte10' }).length, 1);
  assert.equal(CORE.filterNotices(SAMPLE, { status: 'bid' }).length, 1);
  assert.equal(CORE.filterNotices(SAMPLE, { q: '장성' }).length, 1);
  assert.equal(CORE.filterNotices(SAMPLE, { industry: 'rc', region: 'gjjn' }).length, 1);
});

check('정렬: 마감임박 · 금액', () => {
  assert.deepEqual(CORE.sortNotices(SAMPLE, 'deadline').map((n) => n.id), ['1', '2', '3']);
  assert.deepEqual(CORE.sortNotices(SAMPLE, 'amount').map((n) => n.id), ['2', '1', '3']);
});

/* ---------- 장성군 우선 · 병합 ---------- */
check('분류: 장성군 공고 판별', () => {
  assert.equal(CORE.isJangseongNotice({ name: '장성군 삼계면 농로 정비공사' }), true);
  assert.equal(CORE.isJangseongNotice({ agency: '전남광주통합특별시 장성군' }), true);
  assert.equal(CORE.isJangseongNotice({ region: '전라남도 장성군' }), true);
  assert.equal(CORE.isJangseongNotice({ name: '덕진초 특별교실 증축공사', agency: '전남광주교육청', region: '전남광주' }), false);
  assert.equal(CORE.isJangseongNotice({}), false);
});

check('정렬: 장성군 공고를 맨 위로 (원래 순서 유지)', () => {
  const list = [
    { id: 'g1', name: '광주 보행환경 개선공사', agency: '광주광역시', region: '광주광역시' },
    { id: 'j1', name: '장성군 삼계면 농로 정비공사', agency: '장성군', region: '전라남도 장성군' },
    { id: 'g2', name: '나주시 배수지 증설공사', agency: '나주시', region: '전라남도 나주시' },
    { id: 'j2', name: '황룡면 하천 호안 보수공사', agency: '전남광주통합특별시 장성군', region: '' }
  ];
  const top = CORE.sortNoticesJangseongFirst(list);
  assert.deepEqual(top.map((n) => n.id), ['j1', 'j2', 'g1', 'g2']);
  // 원본 배열은 건드리지 않는다
  assert.deepEqual(list.map((n) => n.id), ['g1', 'j1', 'g2', 'j2']);
  // 장성군이 없으면 순서 그대로
  assert.deepEqual(CORE.sortNoticesJangseongFirst([list[0], list[2]]).map((n) => n.id), ['g1', 'g2']);
  assert.deepEqual(CORE.sortNoticesJangseongFirst([]), []);
});

check('정렬: 마감임박 정렬 뒤에도 장성군은 맨 위', () => {
  const list = CORE.sortNotices(SAMPLE, 'deadline');
  const top = CORE.sortNoticesJangseongFirst(list);
  assert.deepEqual(top.map((n) => n.id), ['1', '2', '3']);
  const mixed = CORE.sortNotices([
    { id: 'a', name: '부산 항만 보수공사', deadline: '2026-12-18 10:00', price: 1 },
    { id: 'b', name: '장성군 농로 정비공사', deadline: '2026-12-25 10:00', price: 1 }
  ], 'deadline');
  assert.deepEqual(CORE.sortNoticesJangseongFirst(mixed).map((n) => n.id), ['b', 'a']);
});

check('병합: 공고번호+차수로 중복 제거', () => {
  const main = [
    { id: 'api_R1_000', name: '공고1', noticeNo: 'R1', noticeOrd: '000', no: 'R1-000' },
    { id: 'api_R2_000', name: '공고2', noticeNo: 'R2', noticeOrd: '000', no: 'R2-000' }
  ];
  // R1 은 주 조회에도 있고 보완 조회에도 있음(값이 다름) → 주 조회 것을 쓴다
  const extra = [
    { id: 'api_R1_000', name: '공고1(보완)', noticeNo: 'R1', noticeOrd: '000', no: 'R1-000' },
    { id: 'api_R3_000', name: '장성군 공고3', noticeNo: 'R3', noticeOrd: '000', no: 'R3-000' }
  ];
  const merged = CORE.mergeUniqueNotices(main, extra);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].name, '공고1');
  assert.equal(merged[2].name, '장성군 공고3');
  // noticeNo 없이 no 만 있어도 같은 공고로 본다
  const dup = CORE.mergeUniqueNotices([{ id: 'x', no: 'R7-001' }], [{ id: 'y', no: 'R7-001' }]);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].id, 'x');
  // 차수가 다르면 다른 공고
  const ords = CORE.mergeUniqueNotices([{ id: 'p', no: 'R8-000' }], [{ id: 'q', no: 'R8-001' }]);
  assert.equal(ords.length, 2);
  // 빈 목록·빈 값 방어
  assert.deepEqual(CORE.mergeUniqueNotices(null, undefined), []);
  assert.equal(CORE.mergeUniqueNotices([{ id: 'only' }], []).length, 1);
});

check('필터: 현장·지역이 전남 시·군만 있어도 광주·전남', () => {
  const list = [
    { id: 'a', name: '국도19호선 모아(상) 곡선반경축소 개선공사', no: 'R26BK01903974-000', agency: '국토교통부 익산지방국토관리청 순천국토관리사무소', region: '전남광주', category: '토목공사업', price: 224857000, deadline: '2026-12-21 10:00', status: 'review' },
    { id: 'b', name: '북서면 용두리 절천마을 농로포장공사', no: 'R26BK01903002-000', agency: '강진군', region: '', category: '', price: 38350000, deadline: '2026-12-22 10:00', status: 'review' },
    { id: 'c', name: '대구 도시철도 보수공사', no: 'R26BK01000001-000', agency: '대구광역시', region: '대구광역시', category: '토목공사업', price: 100000000, deadline: '2026-12-23 10:00', status: 'review' }
  ];
  assert.equal(CORE.filterNotices(list, { region: 'gjjn' }).length, 2);
  assert.equal(CORE.filterNotices(list, { region: 'jangseong' }).length, 0);
});

check('분류: joinUnique — 구분자 분해·중복 제거', () => {
  assert.equal(CORE.joinUnique(['가, 나', '나', '다/라', '']), '가, 나, 다, 라');
  assert.equal(CORE.joinUnique([null, undefined, '가']), '가');
});

check('이력 통계', () => {
  const stats = CORE.historyStats([
    { status: 'wait', rate: 100, amount: 100 },
    { status: 'win', rate: 99, amount: 200 },
    { status: 'lose', rate: 101, amount: 300 }
  ]);
  assert.equal(stats.total, 3);
  assert.equal(stats.wait, 1);
  assert.equal(stats.win, 1);
  assert.equal(stats.avgRate, 100);
});

/* ---------- API 매핑 ---------- */
check('API: 공고 item 매핑', () => {
  const item = {
    bidNtceNo: 'R26BK01740001',
    bidNtceOrd: '000',
    bidNtceNm: '장성군 삼계면 농로 정비공사',
    mainCnsttyNm: '철근ㆍ콘크리트공사업',
    dminsttNm: '전남광주통합특별시 장성군',
    ntceInsttNm: '전남광주통합특별시 장성군',
    bidClseDt: '2026-12-18 10:00:00',
    opengDt: '2026-12-18 11:00:00',
    presmptPrce: 385000000,
    bidNtceDtlUrl: 'https://www.g2b.go.kr/link/PNP001/1234'
  };
  const n = CORE.mapApiNotice(item);
  assert.equal(n.id, 'api_R26BK01740001_000');
  assert.equal(n.no, 'R26BK01740001-000');
  assert.equal(n.name, '장성군 삼계면 농로 정비공사');
  assert.equal(n.price, 385000000);
  assert.equal(n.priceType, '추정가격');
  assert.equal(n.deadline, '2026-12-18 10:00');
  assert.equal(n.source, 'api');
  assert.equal(n.status, 'review');
});

check('API: 기초금액이 있으면 우선', () => {
  const n = CORE.mapApiNotice({ bidNtceNo: 'R1', bidNtceNm: 'x', bssamt: 500000000, presmptPrce: 520000000 });
  assert.equal(n.price, 500000000);
  assert.equal(n.priceType, '기초금액');
});

check('API: 업종·지역 필드 매핑(PPSSrch02)', () => {
  const n = CORE.mapApiNotice({
    bidNtceNo: 'R26BK01911993',
    bidNtceOrd: '000',
    bidNtceNm: '덕진초 특별교실 증축공사',
    mainCnsttyNm: '건축공사업',
    subsiCnsttyNm1: '철근ㆍ콘크리트공사업',
    subsiCnsttyNm2: '건축공사업',
    cnstrtsiteRgnNm: '전남광주',
    prtcptLmtRgnNm: '전남광주',
    indstrytyMfrcFldList: '철근ㆍ콘크리트공사업,건축공사업',
    presmptPrce: 422810910
  });
  // 주공종 + 부대공종 + 면허/주력분야를 모두 담고, 중복은 한 번만
  assert.equal(n.category, '건축공사업, 철근ㆍ콘크리트공사업');
  assert.equal(n.region, '전남광주');
  assert.equal(CORE.isReinforcedConcrete(n.category), true);
});

check('API: 지역 필드를 중복 없이 합친다', () => {
  const n = CORE.mapApiNotice({
    bidNtceNo: 'R2',
    bidNtceNm: '농로포장공사',
    cnstrtsiteRgnNm: '전라남도 강진군',
    prtcptLmtRgnNm: '전라남도 강진군, 전라남도 고흥군',
    cnstwkRgnNm: '강진/고흥'
  });
  assert.equal(n.region, '전라남도 강진군, 전라남도 고흥군, 강진, 고흥');
  assert.deepEqual(CORE.regionFlags(n.region), { jangseong: false, gjjn: true });
});

check('API: 검색조건 후보 — 업종 후보 → 업종 없음(방어)', () => {
  const base = { numOfRows: 500, inqryDiv: 1, inqryBgnDt: '202612110900', inqryEndDt: '202612180900' };
  const v = CORE.noticeQueryVariants(base, true);
  assert.ok(v.length >= 3);
  assert.equal(v[0].industry, CORE.RC_INDUSTRY_NAMES[0]);
  assert.equal(v[0].params.indstrytyNm, CORE.RC_INDUSTRY_NAMES[0]);
  assert.equal(v[0].params.bidClseExcpYn, 'Y');
  assert.ok(CORE.RC_INDUSTRY_NAMES.indexOf('철근ㆍ콘크리트공사업') >= 0);
  assert.ok(CORE.RC_INDUSTRY_NAMES.indexOf('철근·콘크리트공사업') >= 0);
  // 마지막 후보는 업종·마감제외 없이 전부 가져오기
  const last = v[v.length - 1];
  assert.equal(last.params.indstrytyNm, undefined);
  assert.equal(last.params.bidClseExcpYn, undefined);
  assert.equal(last.industry, '');
  assert.equal(last.closeExcluded, false);
  // 요청 파라미터가 그대로 보존되어야 한다
  assert.equal(last.params.inqryBgnDt, '202612110900');
  assert.equal(last.params.numOfRows, 500);

  const v2 = CORE.noticeQueryVariants(base, false);
  assert.equal(v2.length, 2);
  assert.ok(v2.every((x) => x.params.indstrytyNm === undefined));
  assert.equal(v2[0].params.bidClseExcpYn, 'Y');
});

check('API: 응답 items 추출', () => {
  const one = { response: { header: { resultCode: '00' }, body: { items: { item: { bidNtceNo: 'R1' } }, totalCount: 1 } } };
  assert.equal(CORE.extractItems(one).length, 1);

  const many = { response: { body: { items: { item: [{ bidNtceNo: 'R1' }, { bidNtceNo: 'R2' }] }, totalCount: 2 } } };
  assert.equal(CORE.extractItems(many).length, 2);
  assert.equal(CORE.extractTotalCount(many), 2);

  const empty = { response: { body: { items: '', totalCount: 0 } } };
  assert.equal(CORE.extractItems(empty).length, 0);
});

check('API: 오류 코드 해석', () => {
  const err = { OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '30', returnAuthMsg: '등록되지 않은 서비스키', errMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' } } };
  const r = CORE.extractResultCode(err);
  assert.equal(r.code, '30');
  assert.equal(r.message, '등록되지 않은 서비스키');
});

check('API: 개찰업체정보 파싱', () => {
  const list = CORE.parseOpengCorpInfo('주식회사 덕우^3888103094^정선^28934000^1, 다른건설^1234567890^김철수^29500000^2');
  assert.equal(list.length, 2);
  assert.equal(list[0].name, '주식회사 덕우');
  assert.equal(list[0].amount, 28934000);
  assert.equal(list[0].rank, 1);
});

check('API: A값 합산항목', () => {
  const r = CORE.sumAValueItems([
    { bidNtceNo: 'R1', gnrlInsrncAmt: 1000, rtrpDedctAmt: 2000, note: 'x' }
  ]);
  assert.equal(r.total, 3000);
  assert.equal(r.items.length, 2);
});

/* ---------- 철콘 단독 투찰 판별 (v1.0.7) ---------- */
check('철콘 판별: 단독 가능 — 면허제한이 철근ㆍ콘크리트공사업 하나', () => {
  const rows = [
    { bidNtceNo: 'R1', bidNtceOrd: '000', lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '철근ㆍ콘크리트공사업/4994', permsnIndstrytyList: '', indstrytyMfrcFldList: '' }
  ];
  const ev = CORE.evaluateRcSoloEligibility({ name: '농로 정비공사' }, rows);
  assert.equal(ev.soloEligible, true);
  assert.equal(ev.soloStatus, 'eligible');
  assert.equal(ev.licenseSummary, '철근ㆍ콘크리트공사업');
  assert.equal(ev.regionOk, null);
});

check('철콘 판별: 복합면허(같은 그룹에 철콘+타업종) 제외', () => {
  const rows = [
    { lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '토목공사업/0001' },
    { lmtGrpNo: '1', lmtSno: '2', lcnsLmtNm: '철근ㆍ콘크리트공사업/4994' }
  ];
  const ev = CORE.evaluateRcSoloEligibility({}, rows);
  assert.equal(ev.soloEligible, false);
  assert.equal(ev.soloStatus, 'complex');
  assert.ok(ev.licenseSummary.indexOf('토목공사업') >= 0 && ev.licenseSummary.indexOf('철근ㆍ콘크리트공사업') >= 0);

  // 한 셀에 쉼표로 두 면허가 함께 적힌 경우도 복합면허
  const ev2 = CORE.evaluateRcSoloEligibility({}, [{ lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '토목공사업/0001, 철근ㆍ콘크리트공사업/4994' }]);
  assert.equal(ev2.soloEligible, false);
  assert.equal(ev2.soloStatus, 'complex');
});

check('철콘 판별: 철콘이 아닌 다른 면허만 있으면 제외(other)', () => {
  const ev = CORE.evaluateRcSoloEligibility({}, [{ lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '토목공사업/0001' }]);
  assert.equal(ev.soloEligible, false);
  assert.equal(ev.soloStatus, 'other');
  assert.equal(ev.licenseSummary, '토목공사업');
});

check('철콘 판별: OR 허용 — 허용업종에 철콘 / 다른 제한그룹이 철콘', () => {
  // 1) 면허제한은 토목이지만 허용업종(대체)에 철콘이 있음
  const byAllowed = CORE.evaluateRcSoloEligibility({}, [
    { lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '토목공사업/0001', permsnIndstrytyList: '[철근ㆍ콘크리트공사업/4994]' }
  ]);
  assert.equal(byAllowed.soloEligible, true);
  assert.equal(byAllowed.soloStatus, 'eligible');
  assert.ok(byAllowed.licenseSummary.indexOf('허용: 철근ㆍ콘크리트공사업') >= 0);

  // 허용업종 목록이 [1^업종명] 형식이어도 인식
  const byAllowed2 = CORE.evaluateRcSoloEligibility({}, [
    { lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '토목공사업/0001', permsnIndstrytyList: '[1^철근ㆍ콘크리트공사업][2^건축공사업]' }
  ]);
  assert.equal(byAllowed2.soloEligible, true);

  // 2) 제한그룹이 여러 개이고 그중 하나가 철콘뿐이면 가능 (그룹 간 OR)
  const byGroup = CORE.evaluateRcSoloEligibility({}, [
    { lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '조경공사업/4992' },
    { lmtGrpNo: '2', lmtSno: '1', lcnsLmtNm: '철근ㆍ콘크리트공사업/4994' }
  ]);
  assert.equal(byGroup.soloEligible, true);
  assert.equal(byGroup.soloStatus, 'eligible');
  assert.ok(byGroup.licenseSummary.indexOf(' 또는 ') >= 0);
});

check('철콘 판별: 대업종 + 주력분야(indstrytyMfrcFldList)가 철콘일 때만 가능', () => {
  const rcOnly = CORE.evaluateRcSoloEligibility({}, [
    { lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '지반조성ㆍ포장공사업/4989', indstrytyMfrcFldList: '[1^철근ㆍ콘크리트공사]' }
  ]);
  assert.equal(rcOnly.soloEligible, true);
  assert.equal(rcOnly.soloStatus, 'eligible');

  // 다른 주력분야를 함께 요구하면 단독 불가
  const mixed = CORE.evaluateRcSoloEligibility({}, [
    { lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '지반조성ㆍ포장공사업/4989', indstrytyMfrcFldList: '[1^철근ㆍ콘크리트공사][2^포장공사]' }
  ]);
  assert.equal(mixed.soloEligible, false);
  assert.equal(mixed.soloStatus, 'complex');

  // 철콘이 아닌 주력분야만 있으면 불가
  const otherField = CORE.evaluateRcSoloEligibility({}, [
    { lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '지반조성ㆍ포장공사업/4989', indstrytyMfrcFldList: '[1^포장공사]' }
  ]);
  assert.equal(otherField.soloEligible, false);
});

check('철콘 판별: 면허 정보가 없으면 미확인(unknown)', () => {
  const none = CORE.evaluateRcSoloEligibility({}, []);
  assert.equal(none.soloEligible, null);
  assert.equal(none.soloStatus, 'unknown');
  const nul = CORE.evaluateRcSoloEligibility({}, null);
  assert.equal(nul.soloEligible, null);
  assert.equal(nul.soloStatus, 'unknown');
  // 빈 필드만 있는 row 도 미확인
  const blank = CORE.evaluateRcSoloEligibility({}, [{ bidNtceNo: 'R1', lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '', permsnIndstrytyList: '', indstrytyMfrcFldList: '' }]);
  assert.equal(blank.soloStatus, 'unknown');
});

check('철콘 판별: 참가가능지역(prtcptPsblRgnRows) 판별', () => {
  const lic = [{ lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '철근ㆍ콘크리트공사업/4994' }];
  const r = (names) => names.map((n, i) => ({ lmtSno: String(i + 1), prtcptPsblRgnNm: n }));
  const jeonguk = CORE.evaluateRcSoloEligibility({}, lic, r(['전국']));
  assert.equal(jeonguk.regionOk, true);
  assert.equal(jeonguk.regionSummary, '전국');

  const jn = CORE.evaluateRcSoloEligibility({}, lic, r(['전남광주통합특별시 목포시', '전남광주통합특별시 장성군', '전남광주통합특별시 여수시', '전남광주통합특별시 순천시']));
  assert.equal(jn.regionOk, true);
  assert.ok(jn.regionSummary.indexOf('장성군') >= 0 && jn.regionSummary.indexOf('외 1개 지역') >= 0);

  const js = CORE.evaluateRcSoloEligibility({}, lic, r(['전라남도 장성군']));
  assert.equal(js.regionOk, true);

  const busan = CORE.evaluateRcSoloEligibility({}, lic, r(['부산광역시']));
  assert.equal(busan.regionOk, false);
  assert.equal(busan.regionSummary, '부산광역시');

  // regionRows 가 없으면 regionOk null
  const noRegion = CORE.evaluateRcSoloEligibility({}, lic);
  assert.equal(noRegion.regionOk, null);
});

check('철콘 판별: 업종 문자열 파싱 (이름/코드 · [..] · [1^..])', () => {
  assert.deepEqual(CORE.parseIndustryNames('조경식재ㆍ시설물공사업/4993'), ['조경식재ㆍ시설물공사업']);
  assert.deepEqual(CORE.parseIndustryNames('[전문소방시설관리업/2841],[전문소방시설관리업/2841]'), ['전문소방시설관리업']);
  assert.deepEqual(CORE.parseIndustryNames('[1^조경식재공사][2^전문건설공사]'), ['조경식재공사', '전문건설공사']);
  assert.deepEqual(CORE.parseIndustryNames('토목공사업/0001, 철근ㆍ콘크리트공사업/4994'), ['토목공사업', '철근ㆍ콘크리트공사업']);
  assert.equal(CORE.isRcLicenseName('철근ㆍ콘크리트공사업'), true);
  assert.equal(CORE.isRcLicenseName('철콘'), true);
  assert.equal(CORE.isRcLicenseName('건축공사업'), false);
});

check('철콘 판별: 목록 필터(solo/rc) 와 API 매핑에 반영', () => {
  const list = [
    { id: 'a', name: '철콘 단독', category: '', soloStatus: 'eligible', soloEligible: true, price: 1 },
    { id: 'b', name: '복합면허', category: '', soloStatus: 'complex', soloEligible: false, price: 1 },
    { id: 'c', name: '타업종', category: '', soloStatus: 'other', soloEligible: false, price: 1 },
    { id: 'd', name: '미확인', category: '', soloStatus: 'unknown', soloEligible: null, price: 1 },
    { id: 'e', name: '엑셀 철근콘크리트', category: '철근·콘크리트공사업', price: 1 },
    { id: 'f', name: '엑셀 조경', category: '조경공사업', price: 1 }
  ];
  assert.deepEqual(CORE.filterNotices(list, { industry: 'solo' }).map((n) => n.id), ['a', 'e']);
  assert.deepEqual(CORE.filterNotices(list, { industry: 'rc' }).map((n) => n.id), ['a', 'b', 'd', 'e']);
  assert.equal(CORE.filterNotices(list, { industry: 'all' }).length, 6);

  const n = CORE.mapApiNotice({
    bidNtceNo: 'R26BK1', bidNtceOrd: '000', bidNtceNm: '테스트 공사',
    soloEligible: true, soloStatus: 'eligible', soloReason: '면허제한이 철콘',
    licenseSummary: '철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '전라남도', eligCheckedAt: 123
  });
  assert.equal(n.soloEligible, true);
  assert.equal(n.soloStatus, 'eligible');
  assert.equal(n.licenseSummary, '철근ㆍ콘크리트공사업');
  assert.equal(n.regionOk, true);
  assert.equal(n.regionSummary, '전라남도');
  assert.equal(n.eligCheckedAt, 123);

  // 지역 확인 결과가 불일치면 지역 필터에서 제외
  assert.equal(CORE.noticeRegionMatch({ region: '전남광주', regionOk: false }, 'gjjn'), false);
  assert.equal(CORE.noticeRegionMatch({ region: '부산광역시', regionOk: true, regionSummary: '전라남도' }, 'gjjn'), true);
});

/* ---------- v1.0.8: 발주처(장성군) 사정률·낙찰률 분석 ---------- */

check('발주처 분석: 레코드 정규화 — 사정률 = 예정가격/기초금액×100, 낙찰률', () => {
  const r = CORE.normalizeAgencyRateRecord({
    bidNtceNo: 'R26BK10000001', bidNtceOrd: '000', bidNtceNm: '장성군 농로 정비공사',
    dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-12-16 11:00:00',
    bssamt: '100000000', plnprc: '100237000', sucsfbidRate: '88.123', sucsfbidAmt: '88226000', prtcptCnum: '12'
  });
  assert.equal(r.noticeNo, 'R26BK10000001');
  assert.equal(r.name, '장성군 농로 정비공사');
  assert.equal(r.openDate, '2026-12-16 11:00:00');
  assert.equal(r.bssamt, 100000000);
  assert.equal(r.plnprc, 100237000);
  assert.equal(r.assessmentRate, 100.237);
  assert.equal(r.awardRate, 88.123); // 소수점 낙찰률을 버리지 않는다
  assert.equal(r.awardAmount, 88226000);
  assert.equal(r.awardRateBase, 88.226);
  assert.equal(r.prtcptCnum, 12);
  assert.equal(r.valid, true);
  assert.equal(r.estimateDerived, false);

  // 합리적 범위(95~105%) 밖이면 제외 대상
  assert.equal(CORE.normalizeAgencyRateRecord({ bssamt: 100000000, plnprc: 120000000 }).valid, false);
  assert.equal(CORE.normalizeAgencyRateRecord({ bssamt: 100000000, plnprc: 90000000 }).valid, false);
  // 기초금액·예정가격이 없으면 무효
  const empty = CORE.normalizeAgencyRateRecord({ bssamt: '0', plnprc: '100000000' });
  assert.equal(empty.assessmentRate, null);
  assert.equal(empty.valid, false);
});

check('발주처 분석: 예정가격이 없으면 낙찰금액 ÷ 낙찰률로 도출', () => {
  const r = CORE.normalizeAgencyRateRecord({
    bidNtceNm: '도출 테스트', bssamt: 200000000, sucsfbidAmt: 175590000, sucsfbidRate: 87.795
  });
  // 175,590,000 / 0.87795 = 200,000,000
  assert.equal(r.plnprc, 200000000);
  assert.equal(r.estimateDerived, true);
  assert.equal(r.assessmentRate, 100);
  assert.equal(r.valid, true);
});

check('발주처 분석: analyzeAgencyRates 평균·중앙값·표준편차·추천 사정률·낙찰률', () => {
  const recs = [
    { bidNtceNo: 'A', bidNtceNm: '공사 A', dminsttNm: '장성군', rlOpengDt: '2026-12-01 11:00:00', bssamt: '100000000', plnprc: '100100000', sucsfbidRate: '88.0', sucsfbidAmt: '88100000', prtcptCnum: '10' },
    { bidNtceNo: 'B', bidNtceNm: '공사 B', dminsttNm: '장성군', rlOpengDt: '2026-12-05 11:00:00', bssamt: '200000000', plnprc: '200200000', sucsfbidRate: '87.5', sucsfbidAmt: '175175000', prtcptCnum: '7' },
    { bidNtceNo: 'C', bidNtceNm: '공사 C', dminsttNm: '장성군', rlOpengDt: '2026-12-10 11:00:00', bssamt: '150000000', plnprc: '150450000', sucsfbidRate: '88.25', sucsfbidAmt: '132772000', prtcptCnum: '9' },
    { bidNtceNo: 'D', bidNtceNm: '공사 D', dminsttNm: '장성군', rlOpengDt: '2026-12-14 11:00:00', bssamt: '300000000', plnprc: '300000000', sucsfbidRate: '87.9', sucsfbidAmt: '263700000', prtcptCnum: '14' },
    { bidNtceNo: 'E', bidNtceNm: '범위 밖', dminsttNm: '장성군', rlOpengDt: '2026-12-15 11:00:00', bssamt: '100000000', plnprc: '120000000', sucsfbidRate: '88.0', sucsfbidAmt: '105600000', prtcptCnum: '3' }
  ];
  const a = CORE.analyzeAgencyRates(recs);
  assert.equal(a.count, 4);
  assert.equal(a.excluded, 1);
  assert.equal(a.total, 5);
  assert.equal(a.mean, 100.125);
  assert.equal(a.median, 100.1);
  assert.equal(a.min, 100);
  assert.equal(a.max, 100.3);
  assert.equal(a.stddev, 0.109);
  assert.equal(a.recommendedRate, 100.106);
  assert.equal(a.awardRateMean, 87.913);
  assert.equal(a.awardRateMedian, 87.95);
  // 최근 개찰 순(내림차순)
  assert.deepEqual(a.recent.map((r) => r.noticeNo), ['D', 'C', 'B', 'A']);
  const first = a.recent[0];
  assert.equal(first.name, '공사 D');
  assert.equal(first.openDate, '2026-12-14 11:00:00');
  assert.equal(first.bssamt, 300000000);
  assert.equal(first.plnprc, 300000000);
  assert.equal(first.assessmentRate, 100);
  assert.equal(first.awardRate, 87.9);
  assert.equal(first.prtcptCnum, 14);
});

check('발주처 분석: 표본이 없으면 null/빈 목록', () => {
  const a = CORE.analyzeAgencyRates([]);
  assert.equal(a.count, 0);
  assert.equal(a.recommendedRate, null);
  assert.equal(a.mean, null);
  assert.equal(a.median, null);
  assert.equal(a.awardRateMean, null);
  assert.deepEqual(a.recent, []);
  assert.equal(a.recommendedRate === null, true);
  // 무효 표본만 있는 경우도 빈 결과 + excluded
  const b = CORE.analyzeAgencyRates([{ bssamt: 100, plnprc: 130 }]);
  assert.equal(b.count, 0);
  assert.equal(b.excluded, 1);
});

check('발주처 분석: 최근 추이를 반영하고 최근 건은 최대 10건', () => {
  const recs = [];
  // 오래된 4건 100.0, 최근 4건 100.4 (날짜는 최근일수록 뒤 인덱스)
  for (let i = 0; i < 8; i++) {
    const rate = i < 4 ? 100.0 : 100.4;
    const day = String(1 + i * 2).padStart(2, '0');
    recs.push({
      bidNtceNo: 'N' + i, bidNtceNm: '공사 ' + i, rlOpengDt: '2026-12-' + day + ' 11:00:00',
      bssamt: 100000000, plnprc: Math.round(100000000 * rate / 100), sucsfbidRate: '88.0'
    });
  }
  const a = CORE.analyzeAgencyRates(recs);
  assert.equal(a.count, 8);
  assert.equal(a.median, 100.2);
  assert.equal(a.recommendedRate, 100.188); // 중앙값(100.2) + 최근 5건 중앙값(100.4) + 밀집구간 반영
  assert.equal(a.recent.length, 8);
  const many = [];
  for (let i = 0; i < 12; i++) {
    many.push({ bidNtceNo: 'M' + i, bidNtceNm: '공사 M' + i, rlOpengDt: '2026-11-' + String(1 + i).padStart(2, '0') + ' 11:00:00', bssamt: 100000000, plnprc: 100100000 });
  }
  const b = CORE.analyzeAgencyRates(many);
  assert.equal(b.recent.length, 10);
  assert.equal(b.recent[0].noticeNo, 'M11');
  assert.equal(b.recent[9].noticeNo, 'M2');
});

check('추천 투찰가: calcRecommendedBid 예정가격·올림·A값·시나리오', () => {
  // A값 없음
  const r = CORE.calcRecommendedBid({ bssamt: 100000000, aValue: 0, lwltRate: 87.745, targetAssessmentRate: 100.1 });
  assert.equal(r.ok, true);
  assert.equal(r.estimatedPlnprc, 100100000);
  assert.equal(r.bidAmount, 87832745); // ceil(100100000 × 0.87745)
  assert.equal(r.bidRatio, 87.833);
  assert.equal(r.rangeLow, 99.8);
  assert.equal(r.rangeHigh, 100.4);
  assert.equal(r.scenarios.length, 3);
  assert.deepEqual(r.scenarios.map((s) => s.key), ['conservative', 'recommended', 'aggressive']);
  assert.deepEqual(r.scenarios.map((s) => s.label), ['보수', '추천', '공격']);
  assert.equal(r.scenarios[0].rate, 100.4);
  assert.equal(r.scenarios[0].bidAmount, 88095980);
  assert.equal(r.scenarios[1].bidAmount, r.bidAmount);
  assert.equal(r.scenarios[1].diffFromRecommended, 0);
  assert.equal(r.scenarios[2].rate, 99.8);
  assert.equal(r.scenarios[2].bidAmount, 87569510);
  assert.ok(r.scenarios[0].bidAmount > r.scenarios[1].bidAmount && r.scenarios[1].bidAmount > r.scenarios[2].bidAmount);
  assert.ok(r.scenarios[0].diffFromRecommended > 0 && r.scenarios[2].diffFromRecommended < 0);

  // A값 반영
  const ra = CORE.calcRecommendedBid({ bssamt: 100000000, aValue: 10000000, lwltRate: 87.745, targetAssessmentRate: 100.1 });
  assert.equal(ra.estimatedPlnprc, 100100000);
  assert.equal(ra.bidAmount, 89058245); // ceil((100100000-10000000)×0.87745 + 10000000)

  // 소수점이 생기는 경우 올림
  const rc = CORE.calcRecommendedBid({ bssamt: 385000000, aValue: 0, lwltRate: 87.745, targetAssessmentRate: 100.237 });
  assert.equal(rc.estimatedPlnprc, 385912450);
  assert.equal(rc.bidAmount, 338618880); // raw 338,618,879.2525 → ceil

  // 정확히 정수인 금액이 부동소수점 오차로 1원 더해지지 않는다
  const re = CORE.calcRecommendedBid({ bssamt: 100000000, aValue: 0, lwltRate: 87.745, targetAssessmentRate: 100 });
  assert.equal(re.estimatedPlnprc, 100000000);
  assert.equal(re.bidAmount, 87745000);

  // 잘못된 입력
  const bad = CORE.calcRecommendedBid({ bssamt: 0, aValue: 0, lwltRate: 87.745, targetAssessmentRate: 100 });
  assert.equal(bad.ok, false);
  assert.equal(bad.bidAmount, 0);
  assert.equal(bad.scenarios.length, 0);
  const bad2 = CORE.calcRecommendedBid({ bssamt: 100000000, lwltRate: 0, targetAssessmentRate: 100 });
  assert.equal(bad2.ok, false);
});

/* ---------- v1.0.9: 수요기관코드·명칭 힌트(raw) ---------- */

check('API v1.0.9: mapApiNotice 가 수요기관·공고기관 코드와 명칭 raw 필드를 보존', () => {
  const n = CORE.mapApiNotice({
    bidNtceNo: 'R26BK01915200', bidNtceOrd: '000', bidNtceNm: '남면 녹진리 마산마을 옹벽 설치공사',
    dminsttCd: '4680000', dminsttNm: '전남광주통합특별시 장성군',
    ntceInsttCd: '4680000', ntceInsttNm: '전남광주통합특별시 장성군',
    cnstrtsiteRgnNm: '전남광주', mainCnsttyNm: '철근ㆍ콘크리트공사업'
  });
  assert.equal(n.raw.dminsttCd, '4680000');
  assert.equal(n.raw.dminsttNm, '전남광주통합특별시 장성군');
  assert.equal(n.raw.ntceInsttCd, '4680000');
  assert.equal(n.raw.ntceInsttNm, '전남광주통합특별시 장성군');
  assert.equal(CORE.isJangseongNotice(n), true);
  // 값이 없어도 raw 객체는 빈 문자열로 유지
  const m = CORE.mapApiNotice({ bidNtceNo: 'R1', bidNtceNm: 'x' });
  assert.deepEqual(m.raw, { dminsttCd: '', dminsttNm: '', ntceInsttCd: '', ntceInsttNm: '' });
});

check('v1.0.9: collectAgencyHints — dminsttCd 우선, 장성 무관 공고기관 코드 제외, 다른 지역 공고 무시', () => {
  const notices = [
    { name: '장성군 남면 옹벽 설치공사', agency: '전남광주통합특별시 장성군', region: '전남광주',
      raw: { dminsttCd: '4680000', dminsttNm: '전남광주통합특별시 장성군', ntceInsttCd: '4680000', ntceInsttNm: '전남광주통합특별시 장성군' } },
    // 공고명에만 장성이 있고 공고기관은 조달청 → 조달청 코드(1234567)는 빼야 한다
    { name: '장성군 체육시설 보수공사', agency: '전라남도교육청', region: '전남광주',
      raw: { dminsttCd: '4680000', dminsttNm: '전라남도 장성군', ntceInsttCd: '1234567', ntceInsttNm: '조달청' } },
    // 다른 지역 공고는 무시
    { name: '나주시 농로 정비공사', agency: '나주시', region: '전라남도 나주시',
      raw: { dminsttCd: '9999999', dminsttNm: '나주시', ntceInsttCd: '9999999', ntceInsttNm: '나주시' } },
    // raw 가 없는 예전 저장 공고는 agency 로만 명칭을 모은다
    { name: '장성군 삼계면 배수로 공사', agency: '전라남도 장성군', region: '전라남도 장성군' }
  ];
  const h = CORE.collectAgencyHints(notices, '장성군');
  assert.equal(h.agency, '장성군');
  assert.deepEqual(h.codes, ['4680000']);
  assert.deepEqual(h.names, ['전남광주통합특별시 장성군', '전라남도 장성군']);
  const e = CORE.collectAgencyHints([], '장성군');
  assert.deepEqual(e.codes, []);
  assert.deepEqual(e.names, []);
});

/* ---------- v1.0.10: 장성군 투찰 가능 지역제한 필터 ---------- */
check('v1.0.10: isJangseongEligibleRegion — 전국·장성·전남 도 전체만 허용, 타 시·군·광주 단독 제외', () => {
  assert.equal(CORE.isJangseongEligibleRegion('전국'), true);
  assert.equal(CORE.isJangseongEligibleRegion('제한없음'), true);
  assert.equal(CORE.isJangseongEligibleRegion('장성군'), true);
  assert.equal(CORE.isJangseongEligibleRegion('전라남도 장성군'), true);
  assert.equal(CORE.isJangseongEligibleRegion('전남광주통합특별시 장성군'), true);
  assert.equal(CORE.isJangseongEligibleRegion('전라남도, 장성군'), true);
  assert.equal(CORE.isJangseongEligibleRegion('전라남도'), true);
  assert.equal(CORE.isJangseongEligibleRegion('전남'), true);
  assert.equal(CORE.isJangseongEligibleRegion('전남광주'), true);
  assert.equal(CORE.isJangseongEligibleRegion('전라남도, 광주광역시'), true);
  // 전남 도 전체 표기가 있어도 장성 이외 특정 시·군이 함께 있으면 장성이 없는 한 제외
  assert.equal(CORE.isJangseongEligibleRegion('전라남도 신안군'), false);
  assert.equal(CORE.isJangseongEligibleRegion('전라남도 영암군'), false);
  assert.equal(CORE.isJangseongEligibleRegion('신안군'), false);
  assert.equal(CORE.isJangseongEligibleRegion('전남광주통합특별시 목포시'), false);
  assert.equal(CORE.isJangseongEligibleRegion('전라남도 신안군, 전라남도 장성군'), true);
  // 광주광역시 단독·타 시·도 단독은 제외
  assert.equal(CORE.isJangseongEligibleRegion('광주광역시'), false);
  assert.equal(CORE.isJangseongEligibleRegion('부산광역시'), false);
  // 기관명 속 지명(순천국토관리사무소)은 타 시·군 제한으로 보지 않는다
  assert.equal(CORE.isJangseongEligibleRegion('전남광주 국토교통부 익산지방국토관리청 순천국토관리사무소'), true);
  assert.equal(CORE.isJangseongEligibleRegion(''), false);
});

check('v1.0.10: evaluateRegionRows — jangseongOk: 전라남도 제한은 통과, 전라남도 신안군·광주 단독은 제외', () => {
  const lic = [{ lmtGrpNo: '1', lmtSno: '1', lcnsLmtNm: '철근ㆍ콘크리트공사업/4994' }];
  const r = (names) => names.map((n, i) => ({ lmtSno: String(i + 1), prtcptPsblRgnNm: n }));
  const jn = CORE.evaluateRcSoloEligibility({}, lic, r(['전라남도']));
  assert.equal(jn.regionOk, true);
  assert.equal(jn.jangseongOk, true);
  const shinan = CORE.evaluateRcSoloEligibility({}, lic, r(['전라남도 신안군']));
  assert.equal(shinan.regionOk, true);    // 광주·전남 범위는 맞음
  assert.equal(shinan.jangseongOk, false); // 장성군은 투찰 불가
  const jeonguk = CORE.evaluateRcSoloEligibility({}, lic, r(['전국']));
  assert.equal(jeonguk.jangseongOk, true);
  const gwangju = CORE.evaluateRcSoloEligibility({}, lic, r(['광주광역시']));
  assert.equal(gwangju.regionOk, true);
  assert.equal(gwangju.jangseongOk, false);
  const mixed = CORE.evaluateRcSoloEligibility({}, lic, r(['전라남도 신안군', '전라남도 장성군']));
  assert.equal(mixed.jangseongOk, true);
  const none = CORE.evaluateRcSoloEligibility({}, lic);
  assert.equal(none.jangseongOk, null);
});

check('v1.0.10: 장성군 투찰 가능만 필터 — 신안군 발주여도 전라남도·전국 제한은 통과, 신안군·광주 단독 제한은 제외', () => {
  const list = [
    { id: 'a', name: '신안군 농로 정비공사', agency: '전남광주통합특별시 신안군', region: '전라남도 신안군',
      regionOk: true, regionSummary: '전라남도', jangseongOk: true },
    { id: 'b', name: '신안군 배수로 보수공사', agency: '전라남도 신안군', region: '전라남도 신안군',
      regionOk: true, regionSummary: '전라남도 신안군', jangseongOk: false },
    { id: 'c', name: '광주 보행환경 개선공사', agency: '광주광역시', region: '광주광역시',
      regionOk: true, regionSummary: '광주광역시', jangseongOk: false },
    { id: 'd', name: '전국 제한 토목공사', agency: '전라남도 영암군', region: '전남광주',
      regionOk: true, regionSummary: '전국', jangseongOk: true },
    { id: 'e', name: '장성군 삼계면 농로 정비공사', agency: '장성군', region: '전라남도 장성군',
      regionOk: true, regionSummary: '전남광주통합특별시 장성군', jangseongOk: true }
  ];
  assert.deepEqual(CORE.filterNotices(list, { region: 'eligible' }).map((n) => n.id), ['a', 'd', 'e']);
  // 광주·전남 전체는 신안군 단독 제한 공고도 포함한다
  assert.deepEqual(CORE.filterNotices(list, { region: 'gjjn' }).map((n) => n.id), ['a', 'b', 'c', 'd', 'e']);
});

check('v1.0.10: 지역제한 정보가 없는 공고는 지역·발주처로 판단 — 타 시·군 발주는 제외, 장성·전남 도 전체는 통과', () => {
  const list = [
    { id: 'shinan', name: '신안군 농로 정비공사', agency: '전라남도 신안군', region: '전남광주' },
    { id: 'yeongam', name: '영암군 배수로 보수공사', agency: '영암군', region: '전라남도 영암군' },
    { id: 'gwangju', name: '광주 보행환경 개선공사', agency: '광주광역시 서구청', region: '광주광역시' },
    { id: 'jangseong', name: '장성군 삼계면 농로 정비공사', agency: '전남광주통합특별시 장성군', region: '전남광주' },
    { id: 'jeonnam', name: '전남 도로 보수공사', agency: '전라남도', region: '전남광주' },
    { id: 'natl', name: '국도 보수공사', agency: '국토교통부 익산지방국토관리청 순천국토관리사무소', region: '전남광주' }
  ];
  assert.deepEqual(CORE.filterNotices(list, { region: 'eligible' }).map((n) => n.id), ['jangseong', 'jeonnam', 'natl']);
  // 기존 광주·전남 필터는 그대로 동작
  assert.deepEqual(CORE.filterNotices(list, { region: 'gjjn' }).map((n) => n.id),
    ['shinan', 'yeongam', 'gwangju', 'jangseong', 'jeonnam', 'natl']);
  // mapApiNotice 가 jangseongOk 를 보존한다
  const m = CORE.mapApiNotice({ bidNtceNo: 'R1', bidNtceNm: '테스트', jangseongOk: false });
  assert.equal(m.jangseongOk, false);
  assert.equal(CORE.mapApiNotice({ bidNtceNo: 'R1', bidNtceNm: '테스트' }).jangseongOk, null);
});

/* ---------- v1.1.0: 내장 장성군 실제 낙찰 67건 · 낙찰정보 엑셀 ---------- */

check('v1.1.0: 내장 장성군 실제 낙찰 67건 — 필드·건수·기준일', () => {
  assert.equal(Array.isArray(CORE.BUILTIN_JANGSEONG_AWARDS), true);
  assert.equal(CORE.BUILTIN_JANGSEONG_AWARDS.length, 67);
  assert.equal(CORE.BUILTIN_JANGSEONG_AWARDS_INFO.count, 67);
  assert.equal(CORE.BUILTIN_JANGSEONG_AWARDS_INFO.asOf, '2026-12-18');
  assert.equal(CORE.BUILTIN_JANGSEONG_AWARDS_INFO.label, '2026년 장성군 철콘 실제 개찰 67건 · 2026-12-18 기준');
  const first = CORE.getBuiltinJangseongAwards()[0];
  assert.equal(first.bidNtceNo, 'R26BK01903002');
  assert.equal(first.bidNtceOrd, '000');
  assert.equal(first.bidNtceNm, '북하면 용두리 궐전마을 농로포장공사');
  assert.equal(first.dminsttNm, '전남광주통합특별시 장성군');
  assert.equal(first.rlOpengDt, '2026-12-18 11:00');
  assert.equal(first.bssamt, 38250000);
  assert.equal(first.plnprc, 38885950);
  assert.equal(first.winAmt, 37900000);
  assert.equal(first.sucsfbidRate, 97.465);
  assert.equal(first.prtcptCnum, 65);
  // 복사본을 돌려줘야 내장 데이터가 바뀌지 않는다
  const copy = CORE.getBuiltinJangseongAwards();
  copy[0].bssamt = 1;
  assert.equal(CORE.BUILTIN_JANGSEONG_AWARDS[0].bssamt, 38250000);
});

check('v1.1.0: 내장 67건 사정률 분석 — 평균·중앙값·추천·낙찰률', () => {
  const a = CORE.analyzeAgencyRates(CORE.BUILTIN_JANGSEONG_AWARDS, { maxRecent: 10 });
  assert.equal(a.count, 67);
  assert.equal(a.excluded, 0);
  assert.equal(a.total, 67);
  assert.equal(a.mean, 99.835);
  assert.equal(a.median, 99.745);
  assert.equal(a.min, 97.95);
  assert.equal(a.max, 101.663);
  assert.equal(a.stddev, 0.79);
  assert.equal(a.recommendedRate, 99.807);
  assert.equal(a.awardRateMean, 90.649);
  assert.equal(a.awardRateMedian, 90.334);
  assert.equal(a.awardRateBaseMean, 90.505);
  assert.equal(a.awardRateBaseMedian, 90.073);
  assert.equal(a.recent.length, 10);
  assert.equal(a.recent[0].noticeNo, 'R26BK01903002');
  assert.equal(a.recent[0].openDate, '2026-12-18 11:00');
  assert.equal(a.recent[0].assessmentRate, 101.663);
  assert.equal(a.recent[0].awardRate, 97.465);
  // 추천 투찰 예정 금액도 바로 산출된다
  const rec = CORE.calcRecommendedBid({ bssamt: 38250000, aValue: 0, lwltRate: 87.745, targetAssessmentRate: a.recommendedRate });
  assert.equal(rec.ok, true);
  assert.equal(rec.estimatedPlnprc, 38176178);
  assert.equal(rec.bidAmount, 33497688);
});

check('v1.1.0: normalizeAgencyRateRecord — winAmt(1순위금액)·낙찰률 지원', () => {
  const r = CORE.normalizeAgencyRateRecord({
    bidNtceNo: 'R26BK01903002', bidNtceOrd: '000', bidNtceNm: '북하면 용두리 궐전마을 농로포장공사',
    dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-12-18 11:00',
    bssamt: 38250000, plnprc: 38885950, winAmt: 37900000, prtcptCnum: 65
  });
  assert.equal(r.assessmentRate, 101.663);
  assert.equal(r.awardAmount, 37900000);
  assert.equal(r.awardRate, 97.465); // 낙찰률 = 1순위금액 ÷ 예정가격 × 100
  assert.equal(r.awardRateBase, 99.085);
  assert.equal(r.valid, true);
});

check('v1.1.0: parseAwardExcelRows — 아이건설넷 낙찰정보 엑셀 자동 판별·67건 파싱', () => {
  const fx = require('./fixtures/jangseong-awards-2026.rows.json');
  const p = CORE.parseAwardExcelRows(fx.sheetRows);
  assert.equal(p.detected, true);
  assert.equal(p.headerIndex, 1); // 첫 줄 안내문 아래 2행이 헤더
  assert.equal(p.total, 67);
  assert.equal(p.records.length, 67);
  assert.equal(p.skipped, 0);
  const first = p.records[0];
  assert.equal(first.bidNtceNo, 'R26BK01903002');
  assert.equal(first.bidNtceOrd, '000');
  assert.equal(first.bidNtceNm, '북하면 용두리 궐전마을 농로포장공사');
  assert.equal(first.dminsttNm, '전남광주통합특별시 장성군');
  assert.equal(first.rlOpengDt, '2026-12-18 11:00'); // 엑셀 시리얼 날짜를 날짜 문자열로
  assert.equal(first.bssamt, 38250000);
  assert.equal(first.plnprc, 38885950); // 문자열 '38,885,950'
  assert.equal(first.winAmt, 37900000); // 문자열 '37,900,000'
  assert.equal(first.sucsfbidRate, 97.465); // winAmt / plnprc × 100 (예정가격사정률 편차 열 사용 안 함)
  assert.equal(first.assessmentRate, 101.663); // plnprc / bssamt × 100 = 100 + 1.66261
  assert.equal(first.valid, true);
  // 참여업체수 '1,278' 같은 콤마 문자열도 숫자로
  const big = p.records.filter((r) => r.bidNtceNo === 'R26BK01361866')[0];
  assert.equal(big.prtcptCnum, 1278);
  assert.equal(big.bssamt, 352650000);
  assert.equal(big.plnprc, 350498025);
  assert.equal(big.winAmt, 316718700);
  assert.equal(big.sucsfbidRate, CORE.round3(big.winAmt / big.plnprc * 100));
  assert.equal(big.rlOpengDt, '2026-03-05 11:00');
  // 파싱 결과 67건이 내장 67건과 모두 일치
  p.records.forEach((r, i) => {
    const b = CORE.BUILTIN_JANGSEONG_AWARDS[i];
    assert.equal(r.bidNtceNo, b.bidNtceNo);
    assert.equal(r.bidNtceNm, b.bidNtceNm);
    assert.equal(r.dminsttNm, b.dminsttNm);
    assert.equal(r.rlOpengDt, b.rlOpengDt);
    assert.equal(r.bssamt, b.bssamt);
    assert.equal(r.plnprc, b.plnprc);
    assert.equal(r.winAmt, b.winAmt);
    assert.equal(r.sucsfbidRate, b.sucsfbidRate);
    assert.equal(r.prtcptCnum, b.prtcptCnum);
  });
  const a = CORE.analyzeAgencyRates(p.records, { maxRecent: 10 });
  assert.equal(a.count, 67);
  assert.equal(a.recommendedRate, 99.807);
  assert.equal(a.awardRateMean, 90.649);
});

check('v1.1.0: parseAwardExcelRows — 낙찰정보가 아닌 표는 detected=false, 합계 행은 건너뜀', () => {
  const noticeRows = [
    ['공고명', '공고번호', '기초금액', '마감일시', '발주처'],
    ['장성군 농로 정비공사', 'R26BK1-000', '100,000,000', '2026-12-20 10:00', '장성군']
  ];
  const p1 = CORE.parseAwardExcelRows(noticeRows);
  assert.equal(p1.detected, false);
  assert.equal(p1.records.length, 0);
  // 기초금액이 빠지면 낙찰정보로 보지 않는다
  const p2 = CORE.parseAwardExcelRows([['공사명', '예정가격', '예정가격사정률'], ['공사', '100,000,000', '1.0']]);
  assert.equal(p2.detected, false);
  // 헤더 + 데이터 1건 + 합계 행
  const rows = [
    ['공사명', '공고번호', '기초금액', '예정가격', '예정가격사정률', '1순위금액', '참여업체수', '개찰일'],
    ['공사 A', 'R26BK00000001-000', '100,000,000', '101,000,000', '1.0', '90,000,000', '3', '2026-12-01 11:00'],
    ['합계', '', '', '', '', '', '', '']
  ];
  const p3 = CORE.parseAwardExcelRows(rows);
  assert.equal(p3.detected, true);
  assert.equal(p3.records.length, 1);
  assert.equal(p3.skipped, 1);
  assert.equal(p3.records[0].bidNtceNo, 'R26BK00000001');
  assert.equal(p3.records[0].assessmentRate, 101);
  assert.equal(p3.records[0].sucsfbidRate, 89.109); // 90,000,000 / 101,000,000 × 100
  assert.equal(p3.records[0].prtcptCnum, 3);
});

check('v1.1.0: mergeAgencyRecords — bidNtceNo 기준 병합·새 표본 추가·낙찰 정보 보존', () => {
  const builtin = CORE.getBuiltinJangseongAwards();
  const firstNo = builtin[0].bidNtceNo;
  // 같은 공고를 새 값으로 덮어쓴다
  const newer = [{ bidNtceNo: firstNo, bidNtceOrd: '000', bidNtceNm: '북하면 용두리 궐전마을 농로포장공사', dminsttNm: '장성군', rlOpengDt: '2026-12-18 11:00', bssamt: 38250000, plnprc: 38800000, winAmt: 37800000, sucsfbidRate: CORE.round3(37800000 / 38800000 * 100), prtcptCnum: 70 }];
  const m = CORE.mergeAgencyRecords(builtin, newer);
  assert.equal(m.length, 67);
  const mFirst = m.filter((r) => r.noticeNo === firstNo)[0];
  assert.equal(mFirst.plnprc, 38800000);
  assert.equal(mFirst.prtcptCnum, 70);
  // 겹치지 않는 새 공고는 추가된다
  const extra = [{ bidNtceNo: 'R26BK99999999', bidNtceNm: '신규 공사', dminsttNm: '장성군', rlOpengDt: '2026-12-19 11:00', bssamt: 100000000, plnprc: 100500000, winAmt: 90000000, prtcptCnum: 5 }];
  const m2 = CORE.mergeAgencyRecords(builtin, extra);
  assert.equal(m2.length, 68);
  const addedRec = m2.filter((r) => r.noticeNo === 'R26BK99999999')[0];
  assert.equal(addedRec.awardRate, 89.552); // 90,000,000 / 100,500,000 × 100
  assert.equal(addedRec.valid, true);
  // 무효 레코드(예정가격 없음)는 기존 유효 레코드를 덮어쓰지 않는다
  const bad = [{ bidNtceNo: firstNo, bidNtceNm: '북하면 용두리 궐전마을 농로포장공사' }];
  const m3 = CORE.mergeAgencyRecords(builtin, bad);
  assert.equal(m3.length, 67);
  assert.equal(m3.filter((r) => r.noticeNo === firstNo)[0].plnprc, 38885950);
  // 새 레코드에 낙찰금액이 비어 있으면 기존 낙찰금액·낙찰률을 유지한다
  const noAward = [{ bidNtceNo: firstNo, bidNtceNm: '북하면 용두리 궐전마을 농로포장공사', rlOpengDt: '2026-12-18 11:00', bssamt: 38250000, plnprc: 38800000 }];
  const r4 = CORE.mergeAgencyRecords(builtin, noAward).filter((r) => r.noticeNo === firstNo)[0];
  assert.equal(r4.plnprc, 38800000);
  assert.equal(r4.awardAmount, 37900000);
  assert.equal(r4.awardRate, 97.465);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (typeof process !== 'undefined') process.exitCode = failed ? 1 : 0;
