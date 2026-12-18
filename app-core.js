/* ============================================================
   입찰 보조 — 순수 로직 모음 (DOM/브라우저 API 없음)
   브라우저에서는 window.BidCore, Node 테스트에서는 module.exports 로 노출됩니다.
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BidCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------------------------------------------------------
     1. 숫자 · 금액
     --------------------------------------------------------- */

  /**
   * 금액 문자열/숫자를 원 단위 정수로 바꾼다.
   * unitHint: 헤더에 "(천원)", "(만원)" 같은 단위가 적힌 경우 배수.
   */
  function parseAmount(raw, unitHint) {
    if (raw === null || raw === undefined) return null;
    const hint = unitHint && isFinite(unitHint) ? unitHint : 1;
    if (typeof raw === 'number') {
      return isFinite(raw) ? Math.round(raw * hint) : null;
    }
    let s = String(raw).trim();
    if (!s) return null;
    // 숫자가 하나도 없으면 금액이 아님
    if (!/\d/.test(s)) return null;

    const negative = /△|▲|\(-/.test(s);
    s = s.replace(/,/g, '');

    // "8억 5천만원" 처럼 억/만/천 단위가 섞인 표기는 단위를 살려서 계산
    let value = null;
    if (/[억만천백]/.test(s)) {
      value = parseKoreanUnits(s);
    }
    if (value === null) {
      const digits = s.replace(/[^0-9.]/g, '');
      if (!digits || !/\d/.test(digits)) return null;
      const n = parseFloat(digits);
      if (!isFinite(n)) return null;
      value = n * hint;
    }
    const out = Math.round(value);
    return negative ? -out : out;
  }

  const KO_UNIT = { '억': 1e8, '만': 1e4, '천': 1e3, '백': 100 };

  /** "12억 3,456만 7,890원" 처럼 단위가 섞인 표기를 원 단위로 계산한다. */
  function parseKoreanUnits(src) {
    const text = String(src).replace(/,/g, '');
    const re = /(\d+(?:\.\d+)?)\s*((?:억|만|천|백)*)/g;
    let m;
    let total = 0;
    let matched = false;
    while ((m = re.exec(text)) !== null) {
      const n = parseFloat(m[1]);
      if (!isFinite(n)) continue;
      matched = true;
      const units = m[2] || '';
      if (!units) {
        total += n;
      } else {
        let mult = 1;
        for (const ch of units) mult *= KO_UNIT[ch] || 1;
        total += n * mult;
      }
    }
    return matched ? total : null;
  }

  function formatNumber(n) {
    if (n === null || n === undefined || n === '' || !isFinite(n)) return '—';
    return groupDigits(Math.round(n));
  }

  /** 천 단위 콤마 (ICU 없는 환경에서도 동일하게) */
  function groupDigits(value) {
    const v = Math.round(value);
    const digits = String(Math.abs(v));
    let out = '';
    for (let i = 0; i < digits.length; i++) {
      out += digits[i];
      const rest = digits.length - 1 - i;
      if (rest > 0 && rest % 3 === 0) out += ',';
    }
    return (v < 0 ? '-' : '') + out;
  }

  function formatWon(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return formatNumber(n) + '원';
  }

  /** 85003200 → "8,500만 3,200원", 1234567890 → "12억 3,456만 7,890원" */
  function koreanAmount(n) {
    if (n === null || n === undefined || !isFinite(n)) return '';
    let v = Math.round(n);
    if (v === 0) return '0원';
    const sign = v < 0 ? '-' : '';
    v = Math.abs(v);
    const eok = Math.floor(v / 1e8);
    const man = Math.floor((v % 1e8) / 1e4);
    const won = v % 1e4;
    const parts = [];
    if (eok) parts.push(formatNumber(eok) + '억');
    if (man) parts.push(formatNumber(man) + '만');
    if (won || !parts.length) parts.push(formatNumber(won) + '원');
    else parts[parts.length - 1] += '원';
    return sign + parts.join(' ');
  }

  /** "8억 5천만원" 처럼 짧게 (목록 카드용) */
  function shortAmount(n) {
    return koreanAmount(n);
  }

  /** 입력창 문자열 → 숫자 (쉼표·원·공백 제거) */
  function amountFromInput(str) {
    return parseAmount(str, 1);
  }

  /* ---------------------------------------------------------
     2. 날짜
     --------------------------------------------------------- */
  const pad2 = (v) => String(v).padStart(2, '0');

  function makeDateParts(y, mo, d, time) {
    if (!(y >= 1900 && y <= 2999)) return null;
    if (!(mo >= 1 && mo <= 12)) return null;
    if (!(d >= 1 && d <= 31)) return null;
    const date = `${y}-${pad2(mo)}-${pad2(d)}`;
    return {
      date,
      time: time || '',
      iso: time ? `${date} ${time}` : date,
      sort: Date.UTC(y, mo - 1, d, time ? +time.slice(0, 2) : 0, time ? +time.slice(3, 5) : 0)
    };
  }

  const DATE_RE = /(\d{4})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})\s*일?/g;

  /**
   * 여러 표기의 날짜/일시를 { date:'YYYY-MM-DD', time:'HH:mm', iso, sort } 로 정규화한다.
   * 엑셀 시리얼 숫자, Date 객체, "2026.12.20 14:00", "2026-12-20(일) 14:00" 등.
   */
  function parseDate(raw) {
    if (raw === null || raw === undefined || raw === '') return null;

    if (raw instanceof Date && !isNaN(raw.getTime())) {
      return makeDateParts(raw.getFullYear(), raw.getMonth() + 1, raw.getDate(),
        `${pad2(raw.getHours())}:${pad2(raw.getMinutes())}`);
    }

    if (typeof raw === 'number' && isFinite(raw)) {
      // 202612201400 형태
      if (raw >= 190001010000 && raw <= 299912312359) {
        const s = String(Math.floor(raw));
        if (s.length >= 8) {
          const y = +s.slice(0, 4), mo = +s.slice(4, 6), d = +s.slice(6, 8);
          const hh = s.length >= 10 ? s.slice(8, 10) : '';
          const mm = s.length >= 12 ? s.slice(10, 12) : '';
          return makeDateParts(y, mo, d, hh ? `${hh}:${mm || '00'}` : '');
        }
      }
      // 엑셀 시리얼 (1900 체계)
      if (raw > 20000 && raw < 90000) {
        const ms = Math.round((raw - 25569) * 86400000);
        const d = new Date(ms);
        const t = Math.round((raw % 1) * 24 * 60);
        const time = (raw % 1) ? `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}` : '';
        return makeDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), time);
      }
      return null;
    }

    let s = String(raw).trim();
    if (!s) return null;

    const matches = [...s.matchAll(DATE_RE)];
    if (matches.length) {
      // "2026.12.18 10:00 ~ 2026.12.20 14:00"처럼 구간이면 마지막(마감)을 쓴다
      const pick = (matches.length > 1 && /[~～\-]\s*\d{4}/.test(s)) ? matches[matches.length - 1] : matches[0];
      const after = s.slice(pick.index + pick[0].length, pick.index + pick[0].length + 14);
      const tm = after.match(/(\d{1,2})\s*:\s*(\d{2})/);
      const time = tm ? `${pad2(+tm[1])}:${tm[2]}` : '';
      const parsed = makeDateParts(+pick[1], +pick[2], +pick[3], time);
      if (parsed) return parsed;
    }

    // 연도 없는 "12/20 14:00"
    const m2 = s.match(/(\d{1,2})\s*[.\-\/]\s*(\d{1,2})\D{0,8}(\d{1,2})\s*:\s*(\d{2})/);
    if (m2) {
      const now = new Date();
      const parsed = makeDateParts(now.getFullYear(), +m2[1], +m2[2], `${pad2(+m2[3])}:${m2[4]}`);
      if (parsed) return parsed;
    }

    // 8자리 연속 숫자 "20261220"
    const m3 = s.match(/(20\d{2})(\d{2})(\d{2})/);
    if (m3) return makeDateParts(+m3[1], +m3[2], +m3[3], '');

    return null;
  }

  /** 마감까지 남은 날 (오늘 기준, 시각 무시) */
  function daysUntil(iso, now) {
    if (!iso) return null;
    const target = parseDate(iso);
    if (!target) return null;
    const base = now ? new Date(now) : new Date();
    const t0 = Date.UTC(base.getFullYear(), base.getMonth(), base.getDate());
    const t1 = Date.UTC(+target.date.slice(0, 4), +target.date.slice(5, 7) - 1, +target.date.slice(8, 10));
    return Math.round((t1 - t0) / 86400000);
  }

  function ddayLabel(iso, now) {
    const d = daysUntil(iso, now);
    if (d === null) return '';
    if (d < 0) return '마감';
    if (d === 0) return 'D-DAY';
    return 'D-' + d;
  }

  /** 나라장터 API 형식 YYYYMMDDHHMM */
  function toApiDateTime(date) {
    const d = date ? new Date(date) : new Date();
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}${pad2(d.getHours())}${pad2(d.getMinutes())}`;
  }

  /* ---------------------------------------------------------
     3. 업종 · 지역 분류
     --------------------------------------------------------- */
  const RC_RE = /철근|철콘|콘크리트|철근콘크리트/i;

  function isReinforcedConcrete(text) {
    return RC_RE.test(String(text || ''));
  }

  const JANGSEONG_RE = /장성/;
  // 광역 표기: 광주광역시 / 전라남도 / 전남광주통합특별시(2026 통합 명칭) 모두 포함
  const GJ_JN_RE = /광주|전남|전라남도|전남광주/;
  // 전남 22개 시·군 — 발주처가 익산지방국토관리청 등 다른 지역이어도 현장·공고명에 시·군명만 있는 경우를 잡는다
  const JN_COUNTY_RE = /목포|여수|순천|나주|광양|담양|곡성|구례|고흥|보성|화순|장흥|강진|해남|영암|무안|함평|영광|장성|완도|진도|신안/;
  // 장성 이외의 전남 시·군명 (뒤에 시·군 또는 구분자가 오는 것만 — '순천국토관리사무소' 같은 기관명은 제외)
  const OTHER_JN_COUNTY_RE = /(?:목포|여수|순천|나주|광양|담양|곡성|구례|고흥|보성|화순|장흥|강진|해남|영암|무안|함평|영광|완도|진도|신안)(?:시|군)?(?=$|[\s,;/()\[\]]|청|전남|전라|광주)/;
  // 전남 도 전체(광역) 표기 — '전남광주통합특별시'도 포함하지만, 통합특별시 뒤에 시·군이 붙으면 위 OTHER_JN_COUNTY_RE 에서 걸러진다
  const JN_PROVINCE_RE = /전라남도|전남광주|전남/;

  /**
   * 지역제한 문자열이 장성군 업체에 허용되는 제한인지 (v1.0.10)
   *  - 전국(제한 없음) → true
   *  - 장성 포함 → true (장성 이외 지역이 함께 적혀도 허용)
   *  - 전라남도 / 전남 / 전남광주 도 전체 허용 → true (예: '전라남도', '전라남도, 광주광역시')
   *    단, 장성 이외의 특정 전남 시·군명(신안군·영암군 등)이 함께 적혀 있고 장성이 없으면 그 시·군 제한으로 보고 false
   *  - 광주광역시 단독, 그 밖의 타 시·도 단독 → false
   */
  function isJangseongEligibleRegion(regionText) {
    const s = String(regionText || '');
    if (!s.trim()) return false;
    if (/전국|제한\s*없음/.test(s)) return true;
    if (JANGSEONG_RE.test(s)) return true;
    if (OTHER_JN_COUNTY_RE.test(s)) return false;
    if (JN_PROVINCE_RE.test(s)) return true;
    return false;
  }

  /** 공고 한 건이 '장성군 투찰 가능'(장성·전남 전체·전국) 지역제한에 해당하는지 (v1.0.10) */
  function noticeJangseongEligible(n) {
    const o = n || {};
    if (o.jangseongOk === true) return true;
    if (o.jangseongOk === false) return false;
    if (o.regionOk === false) return false;
    // v1.0.10 이전에 확인해 저장한(또는 샘플) 공고: 참가가능지역 요약(regionSummary)이 있으면 그걸로 판단
    const summary = String(o.regionSummary || '').trim();
    if (summary) {
      if (/전국|제한\s*없음/.test(summary)) return true;
      if (summary.indexOf('외 ') < 0) return isJangseongEligibleRegion(summary);
      if (JANGSEONG_RE.test(summary)) return true;
    }
    // 확인 결과가 없는 공고(확인 전·엑셀·구버전 저장): 공고의 지역·발주처 문자열로 판단
    const regionText = [o.region, o.agency].join(' ').trim();
    if (regionText) return isJangseongEligibleRegion(regionText);
    return JANGSEONG_RE.test(String(o.name || ''));
  }

  /** 공고 한 건의 지역 판단용 텍스트 (지역·발주처·공고명·업종) */
  function noticeRegionText(n) {
    const o = n || {};
    return [o.region, o.agency, o.name, o.category].join(' ');
  }

  /** 공고가 장성군 공고인지 (지역·발주처·공고명·업종에 '장성' 포함) */
  function isJangseongNotice(n) {
    return regionFlags(noticeRegionText(n)).jangseong;
  }

  /**
   * 저장된 공고에서 발주처(수요기관) 코드·정확한 명칭 후보를 모은다 (v1.0.9).
   * - 장성군 공고의 raw.dminsttCd(수요기관코드)를 ntceInsttCd(공고기관코드)보다 먼저 둔다.
   * - ntceInsttCd 는 공고기관명이 장성과 무관하면(예: 조달청) 코드 후보에서 뺀다.
   * - 명칭은 '장성'이 들어간 것만 모은다(수요기관명 → 공고기관명 순).
   * 반환: { agency, codes: [...], names: [...] }
   */
  function collectAgencyHints(notices, agencyName) {
    const agency = String(agencyName || '장성군').trim() || '장성군';
    const agencyFlat = agency.replace(/\s+/g, '');
    const short = agency.replace(/(특별시|광역시|특별자치시|도|군)$/, '');
    const hasJangseong = agency.indexOf('장성') >= 0;
    const isRelevantName = (nm) => {
      const s = String(nm || '').replace(/\s+/g, '');
      if (!s) return false;
      if (s.indexOf(agencyFlat) >= 0) return true;
      if (hasJangseong) return s.indexOf('장성') >= 0;
      return short.length >= 2 && s.indexOf(short) >= 0;
    };
    const push = (arr, v) => {
      const s = String(v || '').trim();
      if (s && arr.indexOf(s) < 0) arr.push(s);
    };
    const dminCodes = [], ntceCodes = [], dminNames = [], ntceNames = [];
    (Array.isArray(notices) ? notices : []).forEach((n) => {
      if (!n || !isJangseongNotice(n)) return;
      const raw = n.raw || {};
      const dCode = raw.dminsttCd || n.dminsttCd || '';
      const nCode = raw.ntceInsttCd || n.ntceInsttCd || '';
      const dName = raw.dminsttNm || n.dminsttNm || n.agency || '';
      const nName = raw.ntceInsttNm || n.ntceInsttNm || '';
      push(dminCodes, dCode);
      // 공고기관명이 없거나 장성 관련일 때만 공고기관코드를 후보로 인정한다
      if (!nName || isRelevantName(nName)) push(ntceCodes, nCode);
      if (isRelevantName(dName)) push(dminNames, dName);
      if (isRelevantName(nName)) push(ntceNames, nName);
    });
    const codes = dminCodes.slice();
    ntceCodes.forEach((c) => push(codes, c));
    const names = dminNames.slice();
    ntceNames.forEach((nm) => push(names, nm));
    return { agency: agency, codes: codes, names: names };
  }

  /** 지역 문자열에서 광주·전남 / 장성 해당 여부 */
  function regionFlags(text) {
    const s = String(text || '');
    const jangseong = JANGSEONG_RE.test(s);
    return {
      jangseong,
      // 장성은 전남 소속이므로 포함. 시·군명만 있어도 광주·전남으로 본다.
      gjjn: GJ_JN_RE.test(s) || jangseong || JN_COUNTY_RE.test(s)
    };
  }

  /**
   * 나라장터 목록 API의 업종명 후보.
   * 철근·콘크리트공사업은 표기(가운뎃점 종류)가 갈려서 서버 검색이 0건이 될 수 있으므로 차례로 시도한다.
   */
  const RC_INDUSTRY_NAMES = ['철근ㆍ콘크리트공사업', '철근·콘크리트공사업', '철근,콘크리트공사업'];

  /**
   * PPSSrch02(입찰공고 검색조건 조회) 파라미터 후보 목록.
   * 앞에서부터 시도해 처음으로 결과가 있는 후보를 쓰고, 전부 0건이면 마지막(필터 없음) 후보로 조회한다.
   * 반환: [{ params, industry, closeExcluded }]
   *  - industry: 서버에 넘긴 업종명('' 이면 업종 조건 없음)
   *  - closeExcluded: 입찰마감 제외(bidClseExcpYn=Y) 여부
   */
  function noticeQueryVariants(baseParams, wantIndustry) {
    const base = Object.assign({}, baseParams || {});
    delete base.indstrytyNm;
    delete base.bidClseExcpYn;
    const list = [];
    if (wantIndustry) {
      RC_INDUSTRY_NAMES.forEach((name) => {
        list.push({ params: Object.assign({}, base, { indstrytyNm: name, bidClseExcpYn: 'Y' }), industry: name, closeExcluded: true });
      });
    }
    list.push({ params: Object.assign({}, base, { bidClseExcpYn: 'Y' }), industry: '', closeExcluded: true });
    list.push({ params: Object.assign({}, base), industry: '', closeExcluded: false });
    return list;
  }

  function industryLabel(text) {
    return isReinforcedConcrete(text) ? '철콘' : '기타';
  }

  /* ---------------------------------------------------------
     3-1. 철콘 단독 투찰 가능 판별 (v1.0.7)
     나라장터 면허제한정보(getBidPblancListInfoLicenseLimit02)와
     참가가능지역정보(getBidPblancListInfoPrtcptPsblRgn02) 응답을 받아
     "철콘 면허 하나만으로 투찰할 수 있는 공고인지" 판단한다.
     --------------------------------------------------------- */

  /** 업종명이 철근·콘크리트(철콘) 면허인지 */
  function isRcLicenseName(name) {
    const s = String(name || '').trim();
    if (!s) return false;
    if (/철콘/.test(s)) return true;
    return /철근/.test(s) && /콘크리트/.test(s);
  }

  /** 주력분야 목록에서 '전문건설공사' 같은 분류 표기는 특정 주력분야 요구로 보지 않는다 */
  function isGenericFieldName(name) {
    const s = String(name || '').replace(/\s+/g, '');
    if (!s) return true;
    return /^(전문건설공사|종합건설공사|전문건설업|종합건설업|전문공사|종합공사|건설공사)$/.test(s);
  }

  /**
   * 면허·업종 문자열에서 업종명만 뽑는다.
   *  - "조경식재ㆍ시설물공사업/4993" → ["조경식재ㆍ시설물공사업"]
   *  - "[전문소방시설관리업/2841],[전문소방시설관리업/2841]" → ["전문소방시설관리업"]
   *  - "[1^조경식재공사][2^전문건설공사]" → ["조경식재공사", "전문건설공사"]
   *  - "토목공사업/0001, 철근ㆍ콘크리트공사업/4994" → ["토목공사업", "철근ㆍ콘크리트공사업"]
   */
  function parseIndustryNames(raw) {
    if (raw === null || raw === undefined) return [];
    const s = String(raw).trim();
    if (!s) return [];
    const out = [];
    const push = (tok) => {
      let t = String(tok === null || tok === undefined ? '' : tok).trim();
      if (!t) return;
      t = t.replace(/^\[+|\]+$/g, '').trim();
      if (t.indexOf('^') >= 0) t = t.split('^').pop().trim();
      if (t.indexOf('/') >= 0) t = t.split('/')[0].trim();
      if (!t) return;
      if (out.indexOf(t) < 0) out.push(t);
    };
    if (s.indexOf('[') >= 0) {
      const re = /\[([^\]]*)\]/g;
      let m;
      while ((m = re.exec(s)) !== null) push(m[1]);
      const rest = s.replace(/\[[^\]]*\]/g, ' ').trim();
      if (rest) rest.split(/[,;、\n]+/).forEach(push);
    } else {
      s.split(/[,;、\n]+/).forEach(push);
    }
    return out;
  }

  /** 참가가능지역 문자열 → 지역명 배열 */
  function parseRegionNames(raw) {
    if (raw === null || raw === undefined) return [];
    const out = [];
    String(raw).split(/[,;、\n]+/).forEach((part) => {
      const t = part.replace(/^\[+|\]+$/g, '').trim();
      if (t && out.indexOf(t) < 0) out.push(t);
    });
    return out;
  }

  /** 면허제한 row 한 개 → { group, seq, required, allowed, fields } */
  function normalizeLicenseRow(row) {
    const o = row || {};
    return {
      group: String(pick(o, ['lmtGrpNo', '제한그룹번호']) || '').trim() || '1',
      seq: String(pick(o, ['lmtSno', '제한순번']) || '').trim(),
      required: parseIndustryNames(pick(o, ['lcnsLmtNm', '면허제한명'])),
      allowed: parseIndustryNames(pick(o, ['permsnIndstrytyList', '허용업종목록'])),
      fields: parseIndustryNames(pick(o, ['indstrytyMfrcFldList', '주력업종분야목록']))
    };
  }

  /**
   * 면허제한 row 하나를 철콘 면허만으로 충족할 수 있는지.
   *  - lcnsLmtNm(면허제한명)이 철콘뿐이면 가능
   *  - permsnIndstrytyList(허용업종목록)에 철콘이 있으면 가능(대체 허용)
   *  - 대업종 제한 + indstrytyMfrcFldList(주력업종분야목록)가 철콘 주력분야뿐이면 가능
   *  - 같은 row 에 철콘과 다른 업종이 함께 있으면 불가
   */
  function evaluateLicenseRow(row) {
    const req = row.required;
    const allowed = row.allowed;
    const fields = row.fields;
    const fieldRc = fields.filter(isRcLicenseName);
    const fieldOther = fields.filter((f) => !isRcLicenseName(f) && !isGenericFieldName(f));
    const reqRc = req.filter(isRcLicenseName);
    const reqOther = req.filter((n) => !isRcLicenseName(n));
    const allowedRc = allowed.filter(isRcLicenseName);

    // 필수 면허가 비어 있고 주력분야만 있는 row (면허 제한 없음)
    if (req.length === 0 && allowed.length === 0) {
      if (fieldRc.length > 0 && fieldOther.length === 0) {
        return { ok: true, via: 'field', reason: '주력분야가 철근·콘크리트' };
      }
      return { ok: true, via: 'none', reason: '면허 제한 없음' };
    }
    // 필수 면허에 철콘과 다른 업종이 함께 적힘 → 철콘 하나로는 불가
    if (reqRc.length > 0 && reqOther.length > 0) {
      return { ok: false, via: '', reason: '철콘과 다른 업종을 함께 요구' };
    }
    if (reqRc.length > 0) {
      if (fields.length > 0 && fieldRc.length === 0) {
        return { ok: false, via: '', reason: '주력분야가 철콘이 아님' };
      }
      if (fieldOther.length > 0) {
        return { ok: false, via: '', reason: '다른 주력분야를 함께 요구' };
      }
      return { ok: true, via: 'license', reason: '면허제한이 철콘' };
    }
    // 필수 면허는 철콘이 아니지만 허용업종(대체)에 철콘이 있음
    if (allowedRc.length > 0 && fieldOther.length === 0) {
      return { ok: true, via: 'allowed', reason: '허용업종에 철콘 포함' };
    }
    // 대업종 제한 + 주력분야가 철콘뿐
    if (fieldRc.length > 0 && fieldOther.length === 0) {
      return { ok: true, via: 'field', reason: '주력분야가 철근·콘크리트' };
    }
    return { ok: false, via: '', reason: reqOther.length ? '철콘 외 업종 필수' : '' };
  }

  /** 참가가능지역 row들 → { regionOk, regionSummary, jangseongOk } */
  function evaluateRegionRows(regionRows) {
    const rows = Array.isArray(regionRows) ? regionRows : [];
    const names = [];
    rows.forEach((r) => {
      const o = r || {};
      parseRegionNames(pick(o, ['prtcptPsblRgnNm', '참가가능지역명', 'region']))
        .forEach((n) => { if (names.indexOf(n) < 0) names.push(n); });
    });
    if (!names.length) return { regionOk: null, regionSummary: '', jangseongOk: null };
    if (names.some((n) => /전국|제한\s*없음/.test(n))) {
      return { regionOk: true, regionSummary: '전국', jangseongOk: true };
    }
    const joined = names.join(' ');
    const flags = regionFlags(joined);
    const summary = names.length <= 3
      ? names.join(', ')
      : names.slice(0, 3).join(', ') + ' 외 ' + (names.length - 3) + '개 지역';
    return { regionOk: flags.gjjn, regionSummary: summary, jangseongOk: isJangseongEligibleRegion(joined) };
  }

  /**
   * 철콘 단독 투찰 가능 판별 (v1.0.7)
   * @param notice 공고 객체 (mapApiNotice 결과; prtcptPsblRgnRows/regionRows 가 있으면 regionRows 인자 대신 사용)
   * @param licenseRows getBidPblancListInfoLicenseLimit02 응답 item 배열
   * @param regionRows  getBidPblancListInfoPrtcptPsblRgn02 응답 item 배열 (선택)
   * @returns { soloEligible, soloStatus, reason, licenseSummary, regionOk, regionSummary }
   *   soloStatus: 'eligible' | 'complex' | 'other' | 'unknown'
   */
  function evaluateRcSoloEligibility(notice, licenseRows, regionRows) {
    const source = Array.isArray(licenseRows) ? licenseRows : [];
    const rows = source.map(normalizeLicenseRow)
      .filter((r) => r.required.length || r.allowed.length || r.fields.length);

    let rRows = regionRows;
    if (!Array.isArray(rRows) && notice && typeof notice === 'object') {
      rRows = notice.prtcptPsblRgnRows || notice.regionRows || [];
    }
    const region = evaluateRegionRows(rRows);

    if (!rows.length) {
      return {
        soloEligible: null,
        soloStatus: 'unknown',
        reason: '면허제한 정보가 내려오지 않았습니다.',
        licenseSummary: '',
        regionOk: region.regionOk,
        regionSummary: region.regionSummary,
        jangseongOk: region.jangseongOk
      };
    }

    // 같은 제한그룹번호(lmtGrpNo) 안의 제한들은 모두 갖춰야 하는 조건(AND)으로,
    // 서로 다른 그룹은 그중 하나를 갖추면 되는 조건(OR)으로 본다.
    const groups = [];
    const byGroup = {};
    rows.forEach((r) => {
      if (!byGroup[r.group]) { byGroup[r.group] = { group: r.group, rows: [] }; groups.push(byGroup[r.group]); }
      byGroup[r.group].rows.push(r);
    });

    let anyRc = false;
    let soloGroup = null;
    groups.forEach((g) => {
      const evals = g.rows.map(evaluateLicenseRow);
      const mentionsRc = g.rows.some((r) =>
        r.required.some(isRcLicenseName) || r.allowed.some(isRcLicenseName) || r.fields.some(isRcLicenseName));
      const rcSatisfiable = evals.length > 0 && evals.every((e) => e.ok) && mentionsRc;
      g.rcSatisfiable = rcSatisfiable;
      g.mentionsRc = mentionsRc;
      if (mentionsRc || rcSatisfiable) anyRc = true;
      if (rcSatisfiable && !soloGroup) soloGroup = g;
    });

    const groupTexts = groups.map((g) => {
      const reqNames = [], allowedNames = [], fieldNames = [];
      g.rows.forEach((r) => {
        r.required.forEach((n) => { if (reqNames.indexOf(n) < 0) reqNames.push(n); });
        r.allowed.forEach((n) => { if (allowedNames.indexOf(n) < 0) allowedNames.push(n); });
        r.fields.forEach((n) => { if (fieldNames.indexOf(n) < 0) fieldNames.push(n); });
      });
      const parts = [];
      if (reqNames.length) parts.push(reqNames.join(' + '));
      if (allowedNames.length) parts.push('허용: ' + allowedNames.join(', '));
      if (fieldNames.length) parts.push('주력분야: ' + fieldNames.join(', '));
      return parts.join(' / ');
    }).filter(Boolean);
    const licenseSummary = groupTexts.join(' 또는 ');

    let soloEligible, soloStatus, reason;
    if (soloGroup) {
      soloEligible = true;
      soloStatus = 'eligible';
      reason = '철콘 면허 하나로 투찰할 수 있는 면허제한입니다.';
    } else if (anyRc) {
      soloEligible = false;
      soloStatus = 'complex';
      reason = '철콘 외 다른 면허·업종을 함께 요구합니다.';
    } else {
      soloEligible = false;
      soloStatus = 'other';
      reason = '철콘이 아닌 다른 면허가 필수입니다.';
    }

    return {
      soloEligible: soloEligible,
      soloStatus: soloStatus,
      reason: reason,
      licenseSummary: licenseSummary,
      regionOk: region.regionOk,
      regionSummary: region.regionSummary,
      jangseongOk: region.jangseongOk
    };
  }

  /* ---------------------------------------------------------
     4. 투찰가 계산
     --------------------------------------------------------- */
  function applyRounding(x, mode) {
    if (mode === 'floor') return Math.floor(x);
    if (mode === 'ceil') return Math.ceil(x);
    return Math.round(x);
  }

  /**
   * calcBid({base, rate, floorRate, aValue, rounding})
   *  예정가격 = 기초금액 × 사정률/100
   *  투찰금액 = A값>0 ? (예정가격 - A값) × 낙찰하한율/100 + A값
   *                      : 예정가격 × 낙찰하한율/100
   */
  function calcBid(opts) {
    const o = opts || {};
    const base = Math.max(0, Number(o.base) || 0);
    const rate = Number(o.rate) || 0;
    const floorRate = Number(o.floorRate) || 0;
    const aValue = Math.max(0, Number(o.aValue) || 0);
    const mode = o.rounding === 'floor' || o.rounding === 'ceil' ? o.rounding : 'round';

    const estimate = applyRounding(base * rate / 100, mode);
    const floorAmount = applyRounding(estimate * floorRate / 100, mode);
    const raw = aValue > 0
      ? (estimate - aValue) * floorRate / 100 + aValue
      : estimate * floorRate / 100;
    const amount = Math.max(0, applyRounding(raw, mode));

    return {
      base,
      rate,
      floorRate,
      aValue,
      rounding: mode,
      estimate,
      floorAmount,
      amount,
      bidRatio: base > 0 ? amount / base * 100 : 0,
      estimateRatio: base > 0 ? estimate / base * 100 : 0,
      aApplied: aValue > 0
    };
  }

  /** 사정률 ±delta 구간의 투찰금액 표 */
  function rateTable(opts, deltas) {
    const list = deltas || [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3];
    const base = Number(opts.rate) || 0;
    return list.map((d) => {
      const rate = Math.round((base + d) * 1000) / 1000;
      const r = calcBid(Object.assign({}, opts, { rate }));
      return { delta: d, rate, amount: r.amount, bidRatio: r.bidRatio, current: Math.abs(d) < 1e-9 };
    });
  }

  /* ---------------------------------------------------------
     4-1. 발주처(장성군) 사정률 · 낙찰률 분석 (v1.0.8)
     - 사정률(%) = 예정가격(plnprc) / 기초금액(bssamt) × 100
     - 낙찰률(%) = 최종낙찰금액 / 예정가격 × 100 (나라장터 sucsfbidRate)
     - 유효 표본: 기초금액·예정가격이 양수이고 사정률이 95~105% 인 건만
     --------------------------------------------------------- */
  const AGENCY_RATE_MIN = 95;
  const AGENCY_RATE_MAX = 105;
  const AGENCY_SCENARIO_DELTA = 0.3;

  function round3(v) {
    return Math.round(Number(v) * 1000) / 1000;
  }

  function meanOf(values) {
    const arr = (values || []).filter((v) => typeof v === 'number' && isFinite(v));
    if (!arr.length) return null;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  function medianOf(values) {
    const arr = (values || []).filter((v) => typeof v === 'number' && isFinite(v)).sort((a, b) => a - b);
    if (!arr.length) return null;
    const mid = Math.floor(arr.length / 2);
    return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  }

  function amountToNumber(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = parseAmount(v, 1);
    return n !== null && isFinite(n) ? n : null;
  }

  /** 율(낙찰률 등)처럼 소수점이 있는 값은 버리지 않고 그대로 숫자로 읽는다 */
  function rateToNumber(v) {
    if (v === null || v === undefined || v === '') return null;
    const s = String(v).replace(/,/g, '').trim();
    if (!s) return null;
    const n = Number(s);
    return isFinite(n) ? n : null;
  }

  /** 개찰/낙찰 원본(API item 또는 정규화 객체) → 사정률 계산용 레코드 */
  function normalizeAgencyRateRecord(raw) {
    const r = raw || {};
    const bssRaw = amountToNumber(pick(r, ['bssamt', 'bssAmt', 'base', '기초금액']));
    let pln = amountToNumber(pick(r, ['plnprc', 'plnPrc', 'planPrice', 'estimate', '예정가격']));
    const awardRateRaw = rateToNumber(pick(r, ['awardRate', 'sucsfbidRate', '낙찰률']));
    const awardAmountRaw = amountToNumber(pick(r, ['awardAmount', 'sucsfbidAmt', 'winAmt', '낙찰금액']));
    let awardRate = (awardRateRaw !== null && awardRateRaw > 0 && awardRateRaw <= 120) ? awardRateRaw : null;
    const awardAmount = (awardAmountRaw !== null && awardAmountRaw > 0) ? awardAmountRaw : null;
    const participants = amountToNumber(pick(r, ['prtcptCnum', 'participants', '참여업체수']));

    let estimateDerived = false;
    if ((pln === null || pln <= 0) && awardAmount && awardRate) {
      // 예정가격이 비어 있으면 낙찰금액 ÷ 낙찰률로 도출한다
      pln = Math.round(awardAmount / (awardRate / 100));
      estimateDerived = true;
    }
    if (pln !== null && pln <= 0) pln = null;
    // 낙찰률이 비어 있고 낙찰(1순위)금액·예정가격이 있으면 낙찰률 = 낙찰금액 ÷ 예정가격 × 100 (v1.1.0)
    if (awardRate === null && awardAmount && pln) {
      const derivedAwardRate = round3(awardAmount / pln * 100);
      if (derivedAwardRate > 0 && derivedAwardRate <= 120) awardRate = derivedAwardRate;
    }
    const bss = (bssRaw !== null && bssRaw > 0) ? bssRaw : null;
    const assessmentRate = (bss && pln) ? round3(pln / bss * 100) : null;
    const valid = assessmentRate !== null && assessmentRate >= AGENCY_RATE_MIN && assessmentRate <= AGENCY_RATE_MAX;

    return {
      noticeNo: String(pick(r, ['noticeNo', 'bidNtceNo', 'no']) || '').trim(),
      ord: String(pick(r, ['ord', 'bidNtceOrd']) || '').trim(),
      name: String(pick(r, ['name', 'bidNtceNm', '공고명']) || '').trim() || '(공고명 없음)',
      agency: String(pick(r, ['agency', 'dminsttNm', '발주처']) || '').trim(),
      openDate: String(pick(r, ['openDate', 'rlOpengDt', 'opengDt', 'fnlSucsfDate', '개찰일']) || '').trim(),
      bssamt: bss,
      plnprc: pln,
      assessmentRate: assessmentRate,
      awardRate: awardRate,
      awardAmount: awardAmount,
      awardRateBase: (bss && awardAmount) ? round3(awardAmount / bss * 100) : null,
      prtcptCnum: participants !== null ? participants : null,
      estimateDerived: estimateDerived,
      valid: valid
    };
  }

  function recordDateSort(openDate) {
    const p = parseDate(openDate);
    // 날짜가 없는 건은 가장 오래된 것처럼 뒤에 둔다
    return p ? p.sort : 0;
  }

  /** 중앙값 + 최근 5건 중앙값 + 밀집구간(폭 0.3%p)을 반영한 추천 사정률(소수점 3자리) */
  function recommendAgencyRate(byDate) {
    const rates = byDate.map((r) => r.assessmentRate);
    if (!rates.length) return null;
    const med = medianOf(rates);
    if (rates.length < 3) return round3(med);

    const recent = byDate.slice(0, Math.min(5, byDate.length)).map((r) => r.assessmentRate);
    const recentMed = medianOf(recent);
    let rec = 0.75 * med + 0.25 * recentMed;

    // 밀집구간: 폭 0.3%p 안에 가장 많은 표본이 모인 구간(동률이면 폭이 좁은 구간)의 평균
    const sorted = rates.slice().sort((a, b) => a - b);
    let best = { count: 0, spread: Infinity, center: med };
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i; j < sorted.length; j++) {
        const spread = sorted[j] - sorted[i];
        if (spread > 0.3 + 1e-9) break;
        const count = j - i + 1;
        if (count > best.count || (count === best.count && spread < best.spread)) {
          let sum = 0;
          for (let k = i; k <= j; k++) sum += sorted[k];
          best = { count: count, spread: spread, center: sum / count };
        }
      }
    }
    if (best.count >= 2 && best.count >= Math.ceil(rates.length * 0.5)) {
      rec = 0.75 * rec + 0.25 * best.center;
    }
    return round3(Math.min(AGENCY_RATE_MAX, Math.max(AGENCY_RATE_MIN, rec)));
  }

  /**
   * analyzeAgencyRates(records, { maxRecent })
   *  - records: API item 원본(plnprc/bssamt/sucsfbidRate/rlOpengDt/...) 또는 정규화 레코드
   *  - 반환: count, excluded, total, mean, median, min, max, stddev, recommendedRate,
   *          awardRateMean, awardRateMedian, awardRateBaseMean, awardRateBaseMedian,
   *          recent: [{ noticeNo, name, openDate, bssamt, plnprc, assessmentRate, awardRate, awardRateBase, prtcptCnum }]
   */
  function analyzeAgencyRates(records, options) {
    const opts = options || {};
    const maxRecent = Math.max(1, Math.floor(Number(opts.maxRecent) || 10));
    const all = (Array.isArray(records) ? records : []).map(normalizeAgencyRateRecord);
    const valid = all.filter((r) => r.valid);
    const byDate = valid.slice().sort((a, b) => recordDateSort(b.openDate) - recordDateSort(a.openDate));
    const out = {
      count: valid.length,
      excluded: all.length - valid.length,
      total: all.length,
      mean: null,
      median: null,
      min: null,
      max: null,
      stddev: null,
      recommendedRate: null,
      awardRateMean: null,
      awardRateMedian: null,
      awardRateBaseMean: null,
      awardRateBaseMedian: null,
      recent: []
    };
    if (!valid.length) return out;

    const rates = valid.map((r) => r.assessmentRate);
    const mean = meanOf(rates);
    out.mean = round3(mean);
    out.median = round3(medianOf(rates));
    out.min = round3(Math.min.apply(null, rates));
    out.max = round3(Math.max.apply(null, rates));
    out.stddev = round3(Math.sqrt(rates.reduce((s, x) => s + (x - mean) * (x - mean), 0) / rates.length));
    out.recommendedRate = recommendAgencyRate(byDate);

    const awardRates = valid.map((r) => r.awardRate).filter((v) => v !== null && isFinite(v) && v > 0);
    if (awardRates.length) {
      out.awardRateMean = round3(meanOf(awardRates));
      out.awardRateMedian = round3(medianOf(awardRates));
    }
    const awardBase = valid.map((r) => r.awardRateBase).filter((v) => v !== null && isFinite(v) && v > 0);
    if (awardBase.length) {
      out.awardRateBaseMean = round3(meanOf(awardBase));
      out.awardRateBaseMedian = round3(medianOf(awardBase));
    }
    out.recent = byDate.slice(0, maxRecent).map((r) => ({
      noticeNo: r.noticeNo,
      name: r.name,
      openDate: r.openDate,
      bssamt: r.bssamt,
      plnprc: r.plnprc,
      assessmentRate: r.assessmentRate,
      awardRate: r.awardRate,
      awardRateBase: r.awardRateBase,
      prtcptCnum: r.prtcptCnum
    }));
    return out;
  }

  /**
   * calcRecommendedBid({ bssamt, aValue, lwltRate, targetAssessmentRate })
   *  추정 예정가격 = round(기초금액 × 사정률/100)
   *  추천 투찰 예정 금액 = ceil((추정 예정가격 − A값) × 낙찰하한율/100 + A값)
   *   (낙찰하한가 미만 탈락을 막기 위해 올림)
   *  ±0.3%p 시나리오 3개(보수/추천/공격)도 함께 반환한다.
   */
  function calcRecommendedBid(opts) {
    const o = opts || {};
    const bssamt = Math.max(0, Number(o.bssamt) || 0);
    const aValue = Math.max(0, Number(o.aValue) || 0);
    const lwltRate = Number(o.lwltRate);
    const targetRate = Number(o.targetAssessmentRate);
    const valid = bssamt > 0 && isFinite(lwltRate) && lwltRate > 0 && isFinite(targetRate) && targetRate > 0;
    if (!valid) {
      return {
        ok: false,
        bssamt: bssamt,
        aValue: aValue,
        lwltRate: isFinite(lwltRate) ? lwltRate : 0,
        targetAssessmentRate: isFinite(targetRate) ? targetRate : 0,
        estimatedPlnprc: 0,
        bidAmount: 0,
        bidRatio: 0,
        delta: AGENCY_SCENARIO_DELTA,
        rangeLow: null,
        rangeHigh: null,
        scenarios: [],
        error: '기초금액 · 낙찰하한율 · 목표 사정률을 확인해 주세요.'
      };
    }

    const build = (rate) => {
      const r3 = round3(rate);
      const estimatedPlnprc = Math.round(bssamt * (r3 / 100));
      const raw = (estimatedPlnprc - aValue) * (lwltRate / 100) + aValue;
      // 부동소수점 오차(정수 금액이 아주 조금 크게 나오는 경우)로 1원이 더해지지 않게 보정
      const bidAmount = Math.max(0, Math.ceil(raw - 1e-6));
      return {
        rate: r3,
        estimatedPlnprc: estimatedPlnprc,
        bidAmount: bidAmount,
        bidRatio: bssamt > 0 ? round3(bidAmount / bssamt * 100) : 0
      };
    };

    const target = round3(targetRate);
    const rec = build(target);
    const defs = [
      { key: 'conservative', label: '보수', delta: AGENCY_SCENARIO_DELTA, note: '사정률 +0.3%p — 하한 미달 위험을 줄인 안전 금액' },
      { key: 'recommended', label: '추천', delta: 0, note: '장성군 최근 분석 추천 사정률' },
      { key: 'aggressive', label: '공격', delta: -AGENCY_SCENARIO_DELTA, note: '사정률 -0.3%p — 낮은 금액으로 낙찰 확률을 노림' }
    ];
    const scenarios = defs.map((d) => {
      const b = build(target + d.delta);
      return {
        key: d.key,
        label: d.label,
        delta: d.delta,
        note: d.note,
        rate: b.rate,
        estimatedPlnprc: b.estimatedPlnprc,
        bidAmount: b.bidAmount,
        bidRatio: b.bidRatio,
        diffFromRecommended: b.bidAmount - rec.bidAmount
      };
    });

    return {
      ok: true,
      bssamt: bssamt,
      aValue: aValue,
      lwltRate: lwltRate,
      targetAssessmentRate: target,
      estimatedPlnprc: rec.estimatedPlnprc,
      bidAmount: rec.bidAmount,
      bidRatio: rec.bidRatio,
      delta: AGENCY_SCENARIO_DELTA,
      rangeLow: round3(target - AGENCY_SCENARIO_DELTA),
      rangeHigh: round3(target + AGENCY_SCENARIO_DELTA),
      scenarios: scenarios,
      error: ''
    };
  }

  /* =========================================================
     4-2. 2026년 장성군 철콘 실제 낙찰·개찰 표본 67건 (v1.1.0)
     출처: 아이건설넷 낙찰정보 downloads/낙찰2026-12-18_1.xlsx (시트 igunsul_bid_2026-12-18, 2026-12-18 21:25 기준)
     - bssamt 기초금액, plnprc 예정가격, winAmt 1순위(낙찰)금액
     - sucsfbidRate(낙찰률) = winAmt / plnprc × 100
     - 사정률 = plnprc / bssamt × 100 (normalizeAgencyRateRecord 가 계산)
     ========================================================= */
  const BUILTIN_JANGSEONG_AWARDS_INFO = {
    asOf: '2026-12-18',
    count: 67,
    source: '아이건설넷 낙찰정보 (igunsul_bid_2026-12-18)',
    label: '2026년 장성군 철콘 실제 개찰 67건 · 2026-12-18 기준'
  };

  const BUILTIN_JANGSEONG_AWARDS = [
    { bidNtceNo: 'R26BK01903002', bidNtceOrd: '000', bidNtceNm: '북하면 용두리 궐전마을 농로포장공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-12-18 11:00', bssamt: 38250000, plnprc: 38885950, winAmt: 37900000, sucsfbidRate: 97.465, prtcptCnum: 65 },
    { bidNtceNo: 'R26BK01895353', bidNtceOrd: '000', bidNtceNm: '황룡면 와룡리 와곡마을 진입도로 확포장공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-12-16 11:00', bssamt: 183910000, plnprc: 180629575, winAmt: 164067000, sucsfbidRate: 90.831, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01846167', bidNtceOrd: '000', bidNtceNm: '동화면 남평리 환교마을 배수로 정비공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-11-26 11:00', bssamt: 22640000, plnprc: 22812450, winAmt: 20586000, sucsfbidRate: 90.24, prtcptCnum: 60 },
    { bidNtceNo: 'R26BK01846005', bidNtceOrd: '000', bidNtceNm: '동화면 월산리 초지마을 안길 확포장공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-11-26 11:00', bssamt: 34820000, plnprc: 34817800, winAmt: 31417800, sucsfbidRate: 90.235, prtcptCnum: 63 },
    { bidNtceNo: 'R26BK01804066', bidNtceOrd: '000', bidNtceNm: '삼서면 홍정리 서재마을 안길 확포장공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-11-06 14:10', bssamt: 36510000, plnprc: 36309150, winAmt: 32810000, sucsfbidRate: 90.363, prtcptCnum: 65 },
    { bidNtceNo: 'R26BK01799745', bidNtceOrd: '000', bidNtceNm: '삼서면 두월리 두동마을 배수로 정비공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-11-04 11:00', bssamt: 27940000, plnprc: 27759825, winAmt: 25137000, sucsfbidRate: 90.552, prtcptCnum: 63 },
    { bidNtceNo: 'R26BK01760969', bidNtceOrd: '000', bidNtceNm: '삼계면 죽림리 숙호마을 진입도로 확장공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-10-14 11:00', bssamt: 23673000, plnprc: 23621550, winAmt: 21294300, sucsfbidRate: 90.148, prtcptCnum: 62 },
    { bidNtceNo: 'R26BK01742334', bidNtceOrd: '000', bidNtceNm: '삼계면 내계리 내구마을 배수로 설치공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-09-30 11:00', bssamt: 32080000, plnprc: 32418425, winAmt: 29233800, sucsfbidRate: 90.176, prtcptCnum: 64 },
    { bidNtceNo: 'R26BK01736151', bidNtceOrd: '000', bidNtceNm: '삼서면 이문소하천 제방 포장공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-09-28 11:00', bssamt: 66014000, plnprc: 65844900, winAmt: 59461000, sucsfbidRate: 90.305, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01720994', bidNtceOrd: '000', bidNtceNm: '군도9호선(삼계면 발산리) 위험사면 정비공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-09-15 11:00', bssamt: 49131000, plnprc: 48850725, winAmt: 44107518, sucsfbidRate: 90.29, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01674988', bidNtceOrd: '000', bidNtceNm: '진원면 학전리 평촌마을 배수로 정비공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-08-14 11:00', bssamt: 26150000, plnprc: 25894450, winAmt: 23388000, sucsfbidRate: 90.321, prtcptCnum: 58 },
    { bidNtceNo: 'R26BK01628188', bidNtceOrd: '000', bidNtceNm: '삼계면 부성리 불당마을 배수로 설치공사', dminsttNm: '전남광주통합특별시 장성군', rlOpengDt: '2026-07-16 11:00', bssamt: 24760000, plnprc: 24542575, winAmt: 22145720, sucsfbidRate: 90.234, prtcptCnum: 61 },
    { bidNtceNo: 'R26BK01585374', bidNtceOrd: '000', bidNtceNm: '삼계면 월연리 수남마을 배수로 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-06-22 11:00', bssamt: 25360000, plnprc: 25295400, winAmt: 22840550, sucsfbidRate: 90.295, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01585280', bidNtceOrd: '000', bidNtceNm: '소규모 풍수해 위험지역(동화면외) 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-06-22 11:00', bssamt: 97720000, plnprc: 97314500, winAmt: 88012510, sucsfbidRate: 90.441, prtcptCnum: 69 },
    { bidNtceNo: 'R26BK01585252', bidNtceOrd: '000', bidNtceNm: '동화면 남산리 황산마을 농로 확포장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-06-22 11:00', bssamt: 50311000, plnprc: 50118225, winAmt: 45257080, sucsfbidRate: 90.301, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01529848', bidNtceOrd: '000', bidNtceNm: '서능정려비 주변 화장실 설치사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-05-22 11:00', bssamt: 23472400, plnprc: 23187700, winAmt: 20844536, sucsfbidRate: 89.895, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01529813', bidNtceOrd: '000', bidNtceNm: '군도3호선 도로폭원 확보공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-05-22 11:00', bssamt: 32480000, plnprc: 32200300, winAmt: 29117300, sucsfbidRate: 90.426, prtcptCnum: 70 },
    { bidNtceNo: 'R26BK01518094', bidNtceOrd: '000', bidNtceNm: '서삼면 모암리 모암마을 안길 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-05-18 11:30', bssamt: 29428000, plnprc: 29354125, winAmt: 26518014, sucsfbidRate: 90.338, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01506455', bidNtceOrd: '000', bidNtceNm: '북이면 백암리 게비온 옹벽 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-05-12 11:00', bssamt: 35830000, plnprc: 36045225, winAmt: 32556879, sucsfbidRate: 90.322, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01503123', bidNtceOrd: '000', bidNtceNm: '남면 선평선창외마마을 마을만들기사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-05-11 11:30', bssamt: 61630000, plnprc: 61804300, winAmt: 55843168, sucsfbidRate: 90.355, prtcptCnum: 71 },
    { bidNtceNo: 'R26BK01497848', bidNtceOrd: '000', bidNtceNm: '진원면 매화마을 마을만들기사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-05-08 11:00', bssamt: 38280000, plnprc: 38846125, winAmt: 37906000, sucsfbidRate: 97.58, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01457994', bidNtceOrd: '000', bidNtceNm: '개발제한구역 진원면 상림지구 배수로 설치사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-16 11:00', bssamt: 49760000, plnprc: 49530650, winAmt: 44729130, sucsfbidRate: 90.306, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01457935', bidNtceOrd: '000', bidNtceNm: '동화면 황산마을 마을만들기사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-16 11:00', bssamt: 97920000, plnprc: 96791275, winAmt: 87432150, sucsfbidRate: 90.331, prtcptCnum: 69 },
    { bidNtceNo: 'R26BK01439967', bidNtceOrd: '000', bidNtceNm: '남면 마령리 외마마을 위험 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-08 11:00', bssamt: 65714000, plnprc: 66296600, winAmt: 59830520, sucsfbidRate: 90.247, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01439919', bidNtceOrd: '000', bidNtceNm: '삼계면 부성리 절암마을 세천 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-08 11:00', bssamt: 45951000, plnprc: 46262025, winAmt: 41741100, sucsfbidRate: 90.228, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01436872', bidNtceOrd: '000', bidNtceNm: '삼계면 덕산리 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-07 11:00', bssamt: 36540000, plnprc: 36210525, winAmt: 32687060, sucsfbidRate: 90.27, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01436844', bidNtceOrd: '000', bidNtceNm: '남면 분향리 마흥마을 배수로 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-07 11:00', bssamt: 23840000, plnprc: 23512325, winAmt: 21262800, sucsfbidRate: 90.433, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01436806', bidNtceOrd: '000', bidNtceNm: '장성읍 성산3리 청룡마을 용배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-07 11:00', bssamt: 62602000, plnprc: 62936200, winAmt: 56861060, sucsfbidRate: 90.347, prtcptCnum: 69 },
    { bidNtceNo: 'R26BK01430103', bidNtceOrd: '000', bidNtceNm: '장성읍 유탕2리 배수로 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-03 11:00', bssamt: 37557000, plnprc: 37379200, winAmt: 33767000, sucsfbidRate: 90.336, prtcptCnum: 64 },
    { bidNtceNo: 'R26BK01429979', bidNtceOrd: '000', bidNtceNm: '2026년 유기농생태마을 육성사업(벼 육묘시설)(입찰대행)', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-04-03 11:00', bssamt: 63492000, plnprc: 63669675, winAmt: 57362000, sucsfbidRate: 90.093, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01421259', bidNtceOrd: '000', bidNtceNm: '동화면 구림리 구산마을 옹벽 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-31 11:00', bssamt: 53553000, plnprc: 53202275, winAmt: 48068000, sucsfbidRate: 90.35, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01421053', bidNtceOrd: '000', bidNtceNm: '북일면 오산리 북창마을 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-31 11:00', bssamt: 39841000, plnprc: 39024400, winAmt: 35499153, sucsfbidRate: 90.967, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01415308', bidNtceOrd: '000', bidNtceNm: '북이면 백암리 백암마을 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-30 11:00', bssamt: 23972000, plnprc: 24091775, winAmt: 21771470, sucsfbidRate: 90.369, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01415181', bidNtceOrd: '000', bidNtceNm: '북하면 대악리 풍기마을 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-30 11:00', bssamt: 41515000, plnprc: 41367275, winAmt: 37357820, sucsfbidRate: 90.308, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01414998', bidNtceOrd: '000', bidNtceNm: '서삼면 추암리 송계마을 농로 포장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-30 11:00', bssamt: 22318000, plnprc: 22494250, winAmt: 20319106, sucsfbidRate: 90.33, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01411152', bidNtceOrd: '000', bidNtceNm: '북이면 만무리 부동마을 농로 확포장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-26 11:00', bssamt: 26671000, plnprc: 26454675, winAmt: 23897500, sucsfbidRate: 90.334, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01410950', bidNtceOrd: '000', bidNtceNm: '북이면 달성리 달성전원마을 진입로 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-26 11:00', bssamt: 27428000, plnprc: 27587175, winAmt: 24916361, sucsfbidRate: 90.319, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01405484', bidNtceOrd: '000', bidNtceNm: '삼서면 삼계리 삼봉마을 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-24 12:00', bssamt: 36648000, plnprc: 36604475, winAmt: 33100000, sucsfbidRate: 90.426, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01405343', bidNtceOrd: '000', bidNtceNm: '황룡면 맥호1리 맥동마을 배수로 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-24 12:00', bssamt: 26060000, plnprc: 25991175, winAmt: 23494362, sucsfbidRate: 90.394, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01405287', bidNtceOrd: '000', bidNtceNm: '북하면 대악리 대악마을 용배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-24 12:00', bssamt: 29719000, plnprc: 29522775, winAmt: 26673200, sucsfbidRate: 90.348, prtcptCnum: 65 },
    { bidNtceNo: 'R26BK01396915', bidNtceOrd: '000', bidNtceNm: '장성읍 성산３리 청룡마을 용배수로 확장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-20 11:00', bssamt: 54598000, plnprc: 53802300, winAmt: 48667890, sucsfbidRate: 90.457, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01396857', bidNtceOrd: '000', bidNtceNm: '황룡면 필암리 필암마을 용수로 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-20 11:00', bssamt: 35680000, plnprc: 35200075, winAmt: 31831520, sucsfbidRate: 90.43, prtcptCnum: 69 },
    { bidNtceNo: 'R26BK01396789', bidNtceOrd: '000', bidNtceNm: '남면 행정리 검정마을 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-20 11:00', bssamt: 40103000, plnprc: 40162200, winAmt: 36278400, sucsfbidRate: 90.33, prtcptCnum: 68 },
    { bidNtceNo: 'R26BK01393958', bidNtceOrd: '000', bidNtceNm: '삼서면 월령월산마을 마을만들기사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-19 11:00', bssamt: 70080000, plnprc: 69538850, winAmt: 62915200, sucsfbidRate: 90.475, prtcptCnum: 14 },
    { bidNtceNo: 'R26BK01386665', bidNtceOrd: '000', bidNtceNm: '북이면 모현리 모현마을 농로 확포장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-17 15:00', bssamt: 33038000, plnprc: 33092725, winAmt: 29892940, sucsfbidRate: 90.331, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01383497', bidNtceOrd: '000', bidNtceNm: '진원면 진원리 고산마을 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-16 11:00', bssamt: 29270000, plnprc: 28999525, winAmt: 26201600, sucsfbidRate: 90.352, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01383382', bidNtceOrd: '000', bidNtceNm: '북일면 오산1리 양막마을 농로 재포장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-16 11:00', bssamt: 32863000, plnprc: 32692200, winAmt: 29557600, sucsfbidRate: 90.412, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01383324', bidNtceOrd: '000', bidNtceNm: '삼계면 내계리 천방마을 용수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-16 11:00', bssamt: 36500000, plnprc: 36005675, winAmt: 32556540, sucsfbidRate: 90.421, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01383280', bidNtceOrd: '000', bidNtceNm: '장성읍 안평리 안평마을 농로 확포장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-16 11:00', bssamt: 29660000, plnprc: 29525725, winAmt: 26679910, sucsfbidRate: 90.362, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01383232', bidNtceOrd: '000', bidNtceNm: '장성읍 부흥리 신흥마을 옹벽 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-16 11:00', bssamt: 35306000, plnprc: 35610925, winAmt: 32169900, sucsfbidRate: 90.337, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01383086', bidNtceOrd: '000', bidNtceNm: '북일면 신흥리 갑동마을 농로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-16 11:00', bssamt: 23439000, plnprc: 23365400, winAmt: 21083880, sucsfbidRate: 90.235, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01369455', bidNtceOrd: '000', bidNtceNm: '장성읍 성산리 밀등마을 배수로 설치공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-10 11:00', bssamt: 36481000, plnprc: 36690625, winAmt: 33153109, sucsfbidRate: 90.359, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01369336', bidNtceOrd: '000', bidNtceNm: '삼계면 수산리 만화마을 진입로 확장공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-10 11:00', bssamt: 25521000, plnprc: 25375700, winAmt: 22933370, sucsfbidRate: 90.375, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01368941', bidNtceOrd: '000', bidNtceNm: '북하면 대악리 대악마을 배수로 정비공사', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-10 11:00', bssamt: 54695000, plnprc: 55035800, winAmt: 49681360, sucsfbidRate: 90.271, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01361866', bidNtceOrd: '000', bidNtceNm: '남면 외마소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-05 11:00', bssamt: 352650000, plnprc: 350498025, winAmt: 316718700, sucsfbidRate: 90.362, prtcptCnum: 1278 },
    { bidNtceNo: 'R26BK01357873', bidNtceOrd: '000', bidNtceNm: '삼계면 만화소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-05 11:00', bssamt: 107369000, plnprc: 107476150, winAmt: 97084462, sucsfbidRate: 90.331, prtcptCnum: 65 },
    { bidNtceNo: 'R26BK01357662', bidNtceOrd: '000', bidNtceNm: '동화면 연산소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-05 11:00', bssamt: 165410000, plnprc: 166802375, winAmt: 151249100, sucsfbidRate: 90.676, prtcptCnum: 65 },
    { bidNtceNo: 'R26BK01357515', bidNtceOrd: '000', bidNtceNm: '동화면 두실소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-03-05 11:00', bssamt: 185560000, plnprc: 185166650, winAmt: 167327890, sucsfbidRate: 90.366, prtcptCnum: 63 },
    { bidNtceNo: 'R26BK01287580', bidNtceOrd: '000', bidNtceNm: '동화면 축내소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-28 11:00', bssamt: 354530000, plnprc: 354336800, winAmt: 320046531, sucsfbidRate: 90.323, prtcptCnum: 1244 },
    { bidNtceNo: 'R26BK01282456', bidNtceOrd: '000', bidNtceNm: '서삼면 금계소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-23 11:00', bssamt: 179046000, plnprc: 180404150, winAmt: 163080600, sucsfbidRate: 90.397, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01282288', bidNtceOrd: '000', bidNtceNm: '동화면 부산소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-23 11:00', bssamt: 139594000, plnprc: 139409775, winAmt: 125900200, sucsfbidRate: 90.309, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01281930', bidNtceOrd: '000', bidNtceNm: '동화면 신덕소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-23 11:00', bssamt: 102049000, plnprc: 102113600, winAmt: 92243522, sucsfbidRate: 90.334, prtcptCnum: 67 },
    { bidNtceNo: 'R26BK01281890', bidNtceOrd: '000', bidNtceNm: '삼서면 어랑소하천 재해복구사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-23 11:00', bssamt: 58310000, plnprc: 59231925, winAmt: 56980000, sucsfbidRate: 96.198, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01279174', bidNtceOrd: '000', bidNtceNm: '남면 회룡, 신평소하천 재해복구사업 (재입찰)', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-22 17:30', bssamt: 126183000, plnprc: 125751200, winAmt: 113554700, sucsfbidRate: 90.301, prtcptCnum: 60 },
    { bidNtceNo: 'R26BK01278916', bidNtceOrd: '000', bidNtceNm: '남면 서촌소하천 제방정비사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-22 11:00', bssamt: 36485000, plnprc: 36489800, winAmt: 32952400, sucsfbidRate: 90.306, prtcptCnum: 64 },
    { bidNtceNo: 'R26BK01277161', bidNtceOrd: '000', bidNtceNm: '황룡면 더굴암소하천 재해복구사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-21 11:00', bssamt: 39158000, plnprc: 39143475, winAmt: 35338600, sucsfbidRate: 90.28, prtcptCnum: 66 },
    { bidNtceNo: 'R26BK01275245', bidNtceOrd: '000', bidNtceNm: '동화면 환교소하천 재해복구사업', dminsttNm: '전라남도 장성군', rlOpengDt: '2026-01-21 11:00', bssamt: 33406000, plnprc: 33667600, winAmt: 30404400, sucsfbidRate: 90.308, prtcptCnum: 66 }
  ];

  /** 내장 장성군 표본 67건 (복사본) */
  function getBuiltinJangseongAwards() {
    return BUILTIN_JANGSEONG_AWARDS.map(function (r) { return Object.assign({}, r); });
  }

  /**
   * 사정률 표본 레코드 병합 (v1.1.0) — bidNtceNo(noticeNo) 기준 중복 제거.
   *  - base: 내장 67건·기존 표본, extra: 새로 조회한 G2B API 결과·업로드 엑셀
   *  - extra 의 유효한 레코드가 같은 공고(base)를 덮어쓴다. extra 가 무효(예정가격 없음 등)면 base 유지.
   * 반환: normalizeAgencyRateRecord 형식의 레코드 배열
   */
  function mergeAgencyRecords(base, extra) {
    const byKey = {};
    const order = [];
    const preserve = (prev, next) => {
      // 새 레코드에 낙찰금액·낙찰률·참여업체수·공고명이 빈 채로 덮어쓰지 않고 기존 값 유지
      if (next.awardAmount === null && prev.awardAmount !== null) {
        next.awardAmount = prev.awardAmount;
        next.awardRateBase = next.bssamt ? round3(prev.awardAmount / next.bssamt * 100) : prev.awardRateBase;
      }
      if (next.awardRate === null && prev.awardRate !== null) next.awardRate = prev.awardRate;
      if (next.prtcptCnum === null && prev.prtcptCnum !== null) next.prtcptCnum = prev.prtcptCnum;
      if ((!next.name || next.name === '(공고명 없음)') && prev.name && prev.name !== '(공고명 없음)') next.name = prev.name;
      if (!next.agency && prev.agency) next.agency = prev.agency;
      if (!next.openDate && prev.openDate) next.openDate = prev.openDate;
      return next;
    };
    const put = (rec, override) => {
      if (!rec) return;
      const norm = normalizeAgencyRateRecord(rec);
      const key = norm.noticeNo ? 'no:' + norm.noticeNo : ('idx:' + order.length);
      if (!Object.prototype.hasOwnProperty.call(byKey, key)) {
        order.push(key);
        byKey[key] = norm;
        return;
      }
      if (override && (norm.valid || !byKey[key].valid)) byKey[key] = preserve(byKey[key], Object.assign({}, norm));
      else if (!byKey[key].valid && norm.valid) byKey[key] = preserve(byKey[key], Object.assign({}, norm));
    };
    (Array.isArray(base) ? base : []).forEach((r) => put(r, false));
    (Array.isArray(extra) ? extra : []).forEach((r) => put(r, true));
    return order.map((k) => byKey[k]);
  }

  /* ---------------------------------------------------------
     5. 투찰 이력 통계
     --------------------------------------------------------- */
  function historyStats(list) {
    const rows = Array.isArray(list) ? list : [];
    const total = rows.length;
    const wait = rows.filter((x) => x.status === 'wait').length;
    const win = rows.filter((x) => x.status === 'win').length;
    const lose = rows.filter((x) => x.status === 'lose').length;
    const rates = rows.map((x) => Number(x.rate)).filter((r) => isFinite(r) && r > 0);
    const avgRate = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : 0;
    const amounts = rows.map((x) => Number(x.amount)).filter((n) => isFinite(n) && n > 0);
    const avgAmount = amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : 0;
    return { total, wait, win, lose, avgRate, avgAmount, decided: win + lose, winRate: (win + lose) ? win / (win + lose) * 100 : 0 };
  }

  /* ---------------------------------------------------------
     6. CSV / 표 파싱
     --------------------------------------------------------- */
  function detectDelimiter(text) {
    const firstLine = String(text).split(/\r?\n/).find((l) => l.trim().length) || '';
    const tabs = (firstLine.match(/\t/g) || []).length;
    const commas = (firstLine.match(/,/g) || []).length;
    const semis = (firstLine.match(/;/g) || []).length;
    if (tabs > commas && tabs > semis) return '\t';
    if (semis > commas) return ';';
    return ',';
  }

  /** 따옴표·줄바꿈을 처리하는 CSV/TSV 파서 */
  function parseDelimited(text) {
    let src = String(text || '').replace(/^\uFEFF/, '');
    const delim = detectDelimiter(src);
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"') {
          if (src[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += c;
      } else if (c === '"') {
        quoted = true;
      } else if (c === delim) {
        row.push(field); field = '';
      } else if (c === '\n') {
        row.push(field); rows.push(row); row = []; field = '';
      } else if (c === '\r') {
        /* 무시 */
      } else {
        field += c;
      }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
  }

  /* ---------------------------------------------------------
     7. 엑셀/표 → 공고 매핑
     --------------------------------------------------------- */
  function normalizeHeaderText(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/\s+/g, '')
      .replace(/[\[\](){}<>·・.,:;'"`~!@#$%^&*_+=|\\\/\-]/g, '')
      .toLowerCase();
  }

  const FIELD_DEFS = [
    { key: 'no', words: ['입찰공고번호', '공고번호차수', '공고번호', '입찰번호', '공고차수', '번호'] },
    { key: 'name', words: ['입찰공고명', '공고명', '공사명', '건명', '공고제목', '사업명', '용역명', '제목'] },
    { key: 'category', words: ['대업종', '업종', '종목', '공종', '면허', '업무구분'] },
    { key: 'price', words: ['기초금액', '기초가격', '기초금액원'] },
    { key: 'estimate', words: ['추정가격', '추정금액', '추정가격원'] },
    { key: 'agency', words: ['발주기관', '발주처', '수요기관', '발주자', '기관명', '계약기관', '공고기관'] },
    { key: 'region', words: ['지역제한', '공사지역', '현장소재지', '지역', '소재지', '지역명', '참가가능지역'] },
    { key: 'deadline', words: ['입찰서제출마감일시', '투찰마감일시', '투찰마감일', '입찰마감일시', '접수마감일시', '마감일시', '제출마감일시', '입찰마감일', '마감일'] },
    { key: 'openDate', words: ['개찰일시', '개찰일자', '개찰일'] },
    { key: 'aValue', words: ['a값', '에이값', 'a값원'] }
  ];

  function findColumn(headers, words, used) {
    const norm = headers.map(normalizeHeaderText);
    for (const w of words) {
      const wn = normalizeHeaderText(w);
      if (!wn) continue;
      let idx = norm.findIndex((h, i) => h === wn && !used.has(i));
      if (idx >= 0) return idx;
      idx = norm.findIndex((h, i) => h && h.indexOf(wn) >= 0 && !used.has(i));
      if (idx >= 0) return idx;
    }
    return -1;
  }

  function mapColumns(headerRow) {
    const used = new Set();
    const map = {};
    FIELD_DEFS.forEach((def) => {
      const idx = findColumn(headerRow, def.words, used);
      if (idx >= 0) { map[def.key] = idx; used.add(idx); }
    });
    return map;
  }

  function scoreHeaderRow(row) {
    if (!Array.isArray(row)) return 0;
    const map = mapColumns(row);
    return Object.keys(map).length;
  }

  function unitHintFromHeader(header) {
    const s = String(header || '');
    if (/억\s*원/.test(s)) return 1e8;
    if (/백만\s*원/.test(s)) return 1e6;
    if (/만\s*원/.test(s)) return 1e4;
    if (/천\s*원/.test(s)) return 1e3;
    return 1;
  }

  let idSeq = 0;
  function uid(prefix) {
    idSeq = (idSeq + 1) % 100000;
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + idSeq.toString(36);
  }

  function simpleHash(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) | 0;
    }
    return Math.abs(h).toString(36);
  }

  /**
   * 표(배열의 배열) → 공고 배열
   * 헤더 행을 자동 탐지하고 컬럼을 유연하게 매핑한다.
   */
  function buildNotices(rows, options) {
    const opts = options || {};
    const result = {
      notices: [], warnings: [], headerIndex: -1, columns: {}, headerNames: [],
      dataRows: 0, skipped: 0, missingPrice: 0, missingDate: 0
    };
    if (!Array.isArray(rows) || !rows.length) {
      result.warnings.push('표에 데이터가 없습니다.');
      return result;
    }

    let best = { idx: -1, fields: 0 };
    const scan = Math.min(rows.length, 30);
    for (let i = 0; i < scan; i++) {
      const fields = scoreHeaderRow(rows[i]);
      if (fields > best.fields) best = { idx: i, fields };
    }
    if (best.fields < 1) {
      best = { idx: 0, fields: scoreHeaderRow(rows[0]) };
    }
    result.headerIndex = best.idx;
    const headerRow = rows[best.idx] || [];
    result.headerNames = headerRow.map((v) => String(v === null || v === undefined ? '' : v).trim());
    const map = mapColumns(headerRow);
    result.columns = map;

    if (!map.name && map.price === undefined) {
      result.warnings.push('공고명/기초금액 열을 찾지 못했습니다. 헤더가 있는 엑셀인지 확인해 주세요.');
    }

    const hintOf = (key) => (map[key] !== undefined ? unitHintFromHeader(headerRow[map[key]]) : 1);
    const priceHint = hintOf('price');
    const estimateHint = hintOf('estimate');
    const aHint = hintOf('aValue');

    const headerNameNorm = normalizeHeaderText(map.name !== undefined ? headerRow[map.name] : '');

    for (let r = best.idx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((v) => String(v === null || v === undefined ? '' : v).trim() !== '')) continue;
      result.dataRows++;

      const cell = (key) => (map[key] === undefined ? '' : row[map[key]]);
      const nameRaw = cell('name');
      const name = String(nameRaw === null || nameRaw === undefined ? '' : nameRaw).trim();

      if (headerNameNorm && normalizeHeaderText(name) === headerNameNorm) continue; // 반복 헤더
      // 합계/총계 행은 어느 열에 있든 건너뛴다 ("No" 열에 '합계'가 오는 양식이 흔하다)
      const summaryCell = row.some((v) => /^(합계|총계|소계|총합계|합계액|계)$/.test(String(v === null || v === undefined ? '' : v).trim()));
      if (summaryCell) { result.skipped++; continue; }
      if (/^(합계|총계|소계|계)$/.test(name)) { result.skipped++; continue; }

      const price = parseAmount(cell('price'), priceHint);
      const estimate = parseAmount(cell('estimate'), estimateHint);
      const basePrice = price !== null ? price : estimate;
      if (!name && basePrice === null) { result.skipped++; continue; }

      const deadline = parseDate(cell('deadline'));
      const openDate = parseDate(cell('openDate'));
      if (!deadline) result.missingDate++;
      if (basePrice === null) result.missingPrice++;

      const no = String(cell('no') === null || cell('no') === undefined ? '' : cell('no')).trim();
      const agency = String(cell('agency') === null || cell('agency') === undefined ? '' : cell('agency')).trim();
      const region = String(cell('region') === null || cell('region') === undefined ? '' : cell('region')).trim();

      result.notices.push({
        id: 'imp_' + simpleHash((no || '') + '|' + name + '|' + (basePrice || '')),
        name: name || '(공고명 없음)',
        no,
        category: String(cell('category') === null || cell('category') === undefined ? '' : cell('category')).trim(),
        price: basePrice,
        priceType: price !== null ? '기초금액' : (estimate !== null ? '추정가격' : ''),
        aValue: parseAmount(cell('aValue'), aHint) || 0,
        agency,
        region,
        deadline: deadline ? deadline.iso : '',
        openDate: openDate ? openDate.iso : '',
        url: '',
        method: '',
        status: opts.status || 'review',
        source: opts.source || 'excel',
        createdAt: Date.now()
      });
    }

    return result;
  }

  /* ---------------------------------------------------------
     7-1. 아이건설넷 낙찰정보 엑셀 → 사정률 표본 (v1.1.0)
     헤더에 '기초금액' · '예정가격' · '예정가격사정률'이 함께 있으면 낙찰정보 엑셀로 자동 판별한다.
     아이건설넷의 '예정가격사정률'은 기준(100%) 대비 편차(%) 표기이므로 계산에 쓰지 않고
     사정률은 예정가격(plnprc) ÷ 기초금액(bssamt) × 100 으로, 낙찰률(sucsfbidRate)은
     1순위금액(winAmt) ÷ 예정가격(plnprc) × 100 으로 계산해 normalizeAgencyRateRecord 형식으로 돌려준다.
     --------------------------------------------------------- */
  const AWARD_COL_DEFS = [
    { key: 'no', words: ['번호'] },
    { key: 'name', words: ['공사명', '공고명', '건명'] },
    { key: 'noticeNo', words: ['공고번호'] },
    { key: 'category', words: ['종목', '대업종'] },
    { key: 'agency', words: ['발주처', '수요기관', '발주기관'] },
    { key: 'region', words: ['지역'] },
    { key: 'bssamt', words: ['기초금액'] },
    { key: 'presmpt', words: ['추정가격'] },
    { key: 'plnprc', words: ['예정가격'] },
    { key: 'rateDeviation', words: ['예정가격사정률'] },
    { key: 'winAmt', words: ['1순위금액', '낙찰금액'] },
    { key: 'winnerRateDev', words: ['1순위사정률'] },
    { key: 'winner', words: ['1순위업체'] },
    { key: 'prtcptCnum', words: ['참여업체수'] },
    { key: 'openDate', words: ['개찰일', '개찰일시'] }
  ];

  function mapAwardColumns(headerRow) {
    const norm = (Array.isArray(headerRow) ? headerRow : []).map(normalizeHeaderText);
    const map = {};
    const used = new Set();
    AWARD_COL_DEFS.forEach((def) => {
      for (const w of def.words) {
        const wn = normalizeHeaderText(w);
        if (!wn) continue;
        // exact match first so '예정가격' does not take '예정가격사정률'
        const idx = norm.findIndex((h, i) => h === wn && !used.has(i));
        if (idx >= 0) { map[def.key] = idx; used.add(idx); return; }
      }
    });
    return map;
  }

  function isAwardExcelHeaderRow(row) {
    const m = mapAwardColumns(row);
    return m.bssamt !== undefined && m.plnprc !== undefined && m.rateDeviation !== undefined;
  }

  function parseAwardExcelRows(rows) {
    const result = {
      detected: false, headerIndex: -1, columns: {}, headerNames: [],
      records: [], total: 0, skipped: 0, warnings: []
    };
    if (!Array.isArray(rows) || !rows.length) return result;
    let headerIndex = -1;
    const scan = Math.min(rows.length, 30);
    for (let i = 0; i < scan; i++) {
      if (isAwardExcelHeaderRow(rows[i])) { headerIndex = i; break; }
    }
    if (headerIndex < 0) return result;
    result.detected = true;
    result.headerIndex = headerIndex;
    const headerRow = rows[headerIndex] || [];
    result.headerNames = headerRow.map((v) => String(v === null || v === undefined ? '' : v).trim());
    const map = mapAwardColumns(headerRow);
    result.columns = map;
    const headerNameNorm = normalizeHeaderText(map.name !== undefined ? headerRow[map.name] : '');
    const unitHint = (key) => (map[key] !== undefined ? unitHintFromHeader(headerRow[map[key]]) : 1);
    const bssHint = unitHint('bssamt');
    const plnHint = unitHint('plnprc');
    const winHint = unitHint('winAmt');

    for (let r = headerIndex + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((v) => String(v === null || v === undefined ? '' : v).trim() !== '')) continue;
      const cell = (key) => (map[key] === undefined ? '' : row[map[key]]);
      const rawName = cell('name');
      const name = String(rawName === null || rawName === undefined ? '' : rawName).trim();
      if (headerNameNorm && normalizeHeaderText(name) === headerNameNorm) continue;
      const summaryCell = row.some((v) => /^(합계|총계|소계|총합계|합계액|계)$/.test(String(v === null || v === undefined ? '' : v).trim()));
      if (summaryCell) { result.skipped++; continue; }
      const noticeFull = String(cell('noticeNo') === null || cell('noticeNo') === undefined ? '' : cell('noticeNo')).trim();
      if (!noticeFull && !name) { result.skipped++; continue; }
      result.total += 1;

      let bidNtceNo = noticeFull;
      let bidNtceOrd = '';
      const parts = noticeFull.split('-');
      if (parts.length > 1 && /^\d{1,3}$/.test(parts[parts.length - 1])) {
        bidNtceOrd = parts.pop().padStart(3, '0');
        bidNtceNo = parts.join('-');
      }
      const bss = parseAmount(cell('bssamt'), bssHint);
      const pln = parseAmount(cell('plnprc'), plnHint);
      const win = parseAmount(cell('winAmt'), winHint);
      const pc = parseAmount(cell('prtcptCnum'), 1);
      const open = parseDate(cell('openDate'));
      const openIso = open ? (open.time ? open.date + ' ' + open.time : open.date) : String(cell('openDate') === null || cell('openDate') === undefined ? '' : cell('openDate')).trim();
      const awardRate = (win && win > 0 && pln && pln > 0) ? round3(win / pln * 100) : null;
      const agency = String(cell('agency') === null || cell('agency') === undefined ? '' : cell('agency')).trim();

      const raw = {
        bidNtceNo: bidNtceNo,
        bidNtceOrd: bidNtceOrd,
        bidNtceNm: name,
        dminsttNm: agency,
        rlOpengDt: openIso,
        bssamt: bss,
        plnprc: pln,
        winAmt: win,
        sucsfbidAmt: win,
        sucsfbidRate: awardRate,
        prtcptCnum: pc
      };
      const norm = normalizeAgencyRateRecord(raw);
      result.records.push(Object.assign({}, raw, norm, { winAmt: win, sucsfbidRate: awardRate }));
    }
    if (!result.records.length) result.warnings.push('낙찰정보 엑셀로 보이지만 읽을 수 있는 낙찰 행이 없습니다.');
    return result;
  }

  /* ---------------------------------------------------------
     8. API 응답 → 공고
     --------------------------------------------------------- */
  function pick(obj, keys) {
    if (!obj) return undefined;
    const lower = {};
    for (const k of Object.keys(obj)) lower[k.toLowerCase()] = obj[k];
    for (const k of keys) {
      const v = lower[k.toLowerCase()];
      if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
    return undefined;
  }

  function pickNumber(obj, keys) {
    const v = pick(obj, keys);
    if (v === undefined) return null;
    return parseAmount(v, 1);
  }

  /**
   * 값들을 이어 붙이되 같은 항목은 한 번만 남긴다.
   * "강진/고흥/곡성" 처럼 구분자가 섞인 값도 나눠서 중복을 없앤다.
   */
  function joinUnique(values) {
    const seen = new Set();
    const out = [];
    (values || []).forEach((raw) => {
      String(raw === null || raw === undefined ? '' : raw).split(/[,;/]/).forEach((part) => {
        const p = part.trim();
        if (!p) return;
        const key = p.replace(/\s+/g, '');
        if (seen.has(key)) return;
        seen.add(key);
        out.push(p);
      });
    });
    return out.join(', ');
  }

  /**
   * 나라장터 입찰공고 item → 공고
   * 목록 응답(PPSSrch02/Cnstwk02)에는 면허·지역제한 목록이 직접 오지 않으므로,
   * 응답에 있을 수 있는 업종·지역 관련 필드를 최대한 모아 담는다.
   */
  function mapApiNotice(it) {
    const no = String(pick(it, ['bidNtceNo']) || '').trim();
    const ordRaw = String(pick(it, ['bidNtceOrd']) || '').trim();
    const ord = ordRaw ? ordRaw.padStart(3, '0') : '';
    const bss = pickNumber(it, ['bssamt', 'bsisAmt', 'bssAmt', 'bsisAmount', '기초금액']);
    const presmpt = pickNumber(it, ['presmptPrce', 'presmptPrceAmt', '추정가격']);
    const price = bss !== null ? bss : presmpt;
    const deadline = parseDate(pick(it, ['bidClseDt', 'bidClseDate', '입찰마감일시']));
    const openDate = parseDate(pick(it, ['opengDt', '개찰일시']));
    const cat = joinUnique([
      pick(it, ['mainCnsttyNm']),
      pick(it, ['subsiCnsttyNm1']),
      pick(it, ['subsiCnsttyNm2']),
      pick(it, ['subsiCnsttyNm3']),
      pick(it, ['subsiCnsttyNm4']),
      pick(it, ['subsiCnsttyNm5']),
      pick(it, ['subsiCnsttyNm6']),
      pick(it, ['subsiCnsttyNm7']),
      pick(it, ['subsiCnsttyNm8']),
      pick(it, ['subsiCnsttyNm9']),
      pick(it, ['indstrytyNm']),
      pick(it, ['indstrytyMfrcFldNm']),
      pick(it, ['indstrytyMfrcFldList'])
    ]);
    const region = joinUnique([
      pick(it, ['cnstrtsiteRgnNm']),
      pick(it, ['prtcptPsblRgnNm']),
      pick(it, ['prtcptLmtRgnNm']),
      pick(it, ['rgnLmtNm']),
      pick(it, ['cnstwkRgnNm']),
      pick(it, ['지역'])
    ]);
    const agency = String(pick(it, ['dminsttNm', 'ntceInsttNm', '발주처']) || '');
    const method = [
      pick(it, ['cntrctCnclsMthdNm']),
      pick(it, ['bidMethdNm']),
      pick(it, ['prearngPrceDcsnMthdNm'])
    ].filter(Boolean).join(' · ');

    return {
      id: 'api_' + (no || simpleHash(String(pick(it, ['bidNtceNm']) || ''))) + (ord ? '_' + ord : ''),
      name: String(pick(it, ['bidNtceNm']) || '(공고명 없음)').trim(),
      no: no + (ord ? '-' + ord : ''),
      category: cat,
      price: price,
      priceType: bss !== null ? '기초금액' : (presmpt !== null ? '추정가격' : ''),
      aValue: pickNumber(it, ['aValue', 'aVal', 'aValueAmt', 'A값']) || 0,
      agency,
      region,
      deadline: deadline ? deadline.iso : '',
      openDate: openDate ? openDate.iso : '',
      url: String(pick(it, ['bidNtceDtlUrl', 'bidNtceUrl']) || ''),
      method,
      status: 'review',
      source: 'api',
      noticeNo: no,
      noticeOrd: ord,
      // v1.0.9: 발주처 사정률 분석의 수요기관코드·정확한 기관명 추출용 (원 응답 기관 필드)
      raw: {
        dminsttCd: String(pick(it, ['dminsttCd']) || '').trim(),
        dminsttNm: String(pick(it, ['dminsttNm']) || '').trim(),
        ntceInsttCd: String(pick(it, ['ntceInsttCd']) || '').trim(),
        ntceInsttNm: String(pick(it, ['ntceInsttNm']) || '').trim()
      },
      // 면허·지역 확인 결과 (v1.0.7, app-api.js enrichEligibility 가 붙임)
      soloEligible: it.soloEligible === true ? true : (it.soloEligible === false ? false : null),
      soloStatus: String(it.soloStatus || ''),
      soloReason: String(it.soloReason || ''),
      licenseSummary: String(it.licenseSummary || ''),
      regionOk: it.regionOk === true ? true : (it.regionOk === false ? false : null),
      regionSummary: String(it.regionSummary || ''),
      jangseongOk: it.jangseongOk === true ? true : (it.jangseongOk === false ? false : null),
      eligCheckedAt: Number(it.eligCheckedAt) || 0,
      createdAt: Date.now()
    };
  }

  /** 나라장터 API 응답 JSON → item 배열 (구조 방어적으로 처리) */
  function extractItems(payload) {
    if (!payload) return [];
    let body = payload.response ? payload.response.body : payload.body || payload;
    if (!body) return [];
    if (typeof body === 'string') return [];
    let items = body.items;
    if (items === undefined && payload.response && payload.response.items) items = payload.response.items;
    if (items === undefined) return [];
    if (!items) return [];
    let item = items.item !== undefined ? items.item : items;
    if (item === undefined || item === null) return [];
    if (Array.isArray(item)) return item;
    if (typeof item === 'object') {
      // {"item": {...}} 형태에서 1건만 온 경우
      if (Object.keys(item).length === 0) return [];
      return [item];
    }
    return String(item).trim() ? [String(item)] : [];
  }

  function extractTotalCount(payload) {
    const body = payload && payload.response ? payload.response.body : (payload && payload.body) || payload || {};
    const n = body.totalCount !== undefined ? body.totalCount : (payload && payload.response && payload.response.totalCount);
    const v = Number(n);
    return isFinite(v) ? v : 0;
  }

  function extractResultCode(payload) {
    if (!payload) return { code: '', message: '' };
    if (payload['OpenAPI_ServiceResponse']) {
      const h = payload['OpenAPI_ServiceResponse'].cmmMsgHeader || {};
      return { code: String(h.returnReasonCode || ''), message: String(h.returnAuthMsg || h.errMsg || 'API 오류') };
    }
    const header = payload.response && payload.response.header ? payload.response.header : {};
    return { code: String(header.resultCode || ''), message: String(header.resultMsg || '') };
  }

  /* ---------------------------------------------------------
     9. 목록 필터 · 정렬
     --------------------------------------------------------- */
  const STATUS_LABEL = { review: '검토중', bid: '투찰완료', pass: '패스' };
  const HISTORY_STATUS_LABEL = { wait: '대기', win: '낙찰', lose: '탈락' };

  function amountBucket(price) {
    if (price === null || price === undefined || !isFinite(price)) return null;
    if (price < 1e8) return 'lt1';
    if (price < 5e8) return '1to5';
    if (price < 1e9) return '5to10';
    return 'gte10';
  }

  function matchesAmount(price, bucket) {
    if (!bucket || bucket === 'all') return true;
    const b = amountBucket(price);
    if (b === null) return false;
    return b === bucket;
  }

  function noticeRegionMatch(notice, region) {
    if (!region || region === 'all') return true;
    const n = notice || {};
    // 참가가능지역정보(PrtcptPsblRgn02)로 확인한 결과 지역이 맞지 않으면 제외
    if (n.regionOk === false) return false;
    const text = [n.region, n.agency, n.name, n.category].join(' ');
    const flags = regionFlags(text);
    if (region === 'gjjn') return n.regionOk === true || flags.gjjn;
    // v1.0.10: 장성군 투찰 가능만(장성·전남전체·전국) — 타 시·군 단독 제한은 제외
    if (region === 'eligible') return noticeJangseongEligible(n);
    if (region === 'jangseong') return flags.jangseong;
    return true;
  }

  /**
   * 목록 업종 필터 (v1.0.7)
   *  - 'solo': 철콘 단독 투찰만 — 면허·지역 확인 결과 soloEligible === true 만
   *  - 'rc'  : 철콘 관련 전체 — 단독 가능 + 복합면허·타업종·미확인 포함 (완전 타업종은 제외)
   *  - 'all' : 전체
   * 면허 확인 정보가 없는 공고(엑셀·수동·구버전)는 업종·공고명의 철콘 표기로 판단한다.
   */
  function matchesIndustryFilter(n, mode) {
    if (!mode || mode === 'all') return true;
    const o = n || {};
    if (o.soloStatus) {
      if (mode === 'solo') return o.soloEligible === true;
      if (mode === 'rc') return o.soloStatus !== 'other';
      return true;
    }
    return isReinforcedConcrete([o.category, o.name].join(' '));
  }

  function filterNotices(list, f) {
    const filters = f || {};
    const q = String(filters.q || '').trim().toLowerCase();
    return (Array.isArray(list) ? list : []).filter((n) => {
      if (!matchesIndustryFilter(n, filters.industry)) return false;
      if (!noticeRegionMatch(n, filters.region)) return false;
      if (!matchesAmount(n.price, filters.amount)) return false;
      if (filters.status && filters.status !== 'all' && n.status !== filters.status) return false;
      if (q) {
        const hay = [n.name, n.no, n.agency, n.category, n.region].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  /** 장성군 공고를 목록 맨 위로 올린다. 같은 무리 안에서는 원래 순서를 그대로 지킨다(stable). */
  function sortNoticesJangseongFirst(list) {
    const arr = (Array.isArray(list) ? list : []).slice();
    const top = [];
    const rest = [];
    arr.forEach((n) => { (isJangseongNotice(n) ? top : rest).push(n); });
    return top.concat(rest);
  }

  /**
   * 공고 병합용 식별자. 같은 공고번호 + 차수면 같은 공고로 본다.
   * API 원본 item(bidNtceNo/bidNtceOrd)과 앱에서 만든 공고(noticeNo/noticeOrd, no) 모두 받는다.
   * 예: bidNtceNo 'R26BK01911993' + bidNtceOrd '000' = no 'R26BK01911993-000'
   */
  const NOTICE_OBJ_KEYS = typeof WeakMap === 'function' ? new WeakMap() : null;
  let noticeObjSeq = 0;

  function objectIdentity(o) {
    if (NOTICE_OBJ_KEYS) {
      let k = NOTICE_OBJ_KEYS.get(o);
      if (!k) {
        noticeObjSeq += 1;
        k = 'obj:' + noticeObjSeq;
        NOTICE_OBJ_KEYS.set(o, k);
      }
      return k;
    }
    return 'obj:' + String(o.id || '');
  }

  function noticeIdentity(n) {
    const o = n || {};
    const rawNo = String(o.noticeNo || o.bidNtceNo || o.no || '').trim();
    if (!rawNo) {
      // 공고번호가 없으면 앱 id 로, 그것도 없으면 객체 자체로 구분한다(여러 건이 한 건으로 합쳐지지 않게)
      return o.id ? 'id:' + String(o.id) : objectIdentity(o);
    }
    const parts = rawNo.split('-');
    let base = rawNo;
    let ord = String(o.noticeOrd || o.bidNtceOrd || '').trim();
    if (parts.length > 1 && /^\d{1,3}$/.test(parts[parts.length - 1])) {
      base = parts.slice(0, -1).join('-');
      if (!ord) ord = parts[parts.length - 1];
    }
    return 'no:' + base + '#' + (ord || '000').padStart(3, '0');
  }

  /**
   * 두 목록을 중복 없이 병합한다. 앞 목록(주 조회 결과)의 공고를 우선하고,
   * 뒤 목록(보완 조회 결과)에서 처음 보는 공고만 덧붙인다.
   * 반환: 병합된 배열 (입력 순서 유지)
   */
  function mergeUniqueNotices(primary, extra) {
    const seen = new Set();
    const out = [];
    const push = (n) => {
      if (!n) return;
      const key = noticeIdentity(n);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(n);
    };
    (Array.isArray(primary) ? primary : []).forEach(push);
    (Array.isArray(extra) ? extra : []).forEach(push);
    return out;
  }

  function sortNotices(list, mode) {
    const arr = (Array.isArray(list) ? list : []).slice();
    const key = mode || 'deadline';
    if (key === 'amount') {
      arr.sort((a, b) => (b.price || 0) - (a.price || 0));
    } else if (key === 'recent') {
      arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } else {
      arr.sort((a, b) => {
        const da = a.deadline ? Date.parse(a.deadline.replace(' ', 'T')) : Infinity;
        const db = b.deadline ? Date.parse(b.deadline.replace(' ', 'T')) : Infinity;
        if (da === db) return (b.price || 0) - (a.price || 0);
        return da - db;
      });
    }
    return arr;
  }

  /* ---------------------------------------------------------
     10. 기타
     --------------------------------------------------------- */
  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** A값 조회 응답에서 합산항목 금액들을 뽑아 합계를 낸다 */
  function sumAValueItems(items) {
    const out = { items: [], total: 0 };
    (items || []).forEach((it) => {
      Object.keys(it || {}).forEach((k) => {
        if (/^(bidNtceNo|bidNtceOrd|rgstDt|inqryDiv)$/i.test(k)) return;
        if (!/amt|prce|비용|금액/i.test(k)) return;
        const v = parseAmount(it[k], 1);
        if (v && v > 0) out.items.push({ key: k, value: v });
      });
    });
    out.total = out.items.reduce((a, b) => a + b.value, 0);
    return out;
  }

  /** 개찰업체정보 "업체명^사업자번호^대표^금액^순위" 파싱 */
  function parseOpengCorpInfo(text) {
    if (!text) return [];
    return String(text).split(/[,;\n]/).map((chunk) => {
      const parts = chunk.split('^').map((s) => s.trim());
      if (!parts.length || !parts[0]) return null;
      const nums = parts.filter((p) => /^\d+$/.test(p));
      const amount = nums.length >= 2 ? Number(nums[1]) : (nums.length === 1 ? Number(nums[0]) : 0);
      const rank = parts.length >= 5 ? parseInt(parts[4], 10) : 0;
      return { name: parts[0], bizno: parts[1] || '', amount, rank };
    }).filter(Boolean);
  }

  return {
    parseAmount,
    formatNumber,
    groupDigits,
    formatWon,
    koreanAmount,
    shortAmount,
    amountFromInput,
    parseDate,
    daysUntil,
    ddayLabel,
    toApiDateTime,
    isReinforcedConcrete,
    isRcLicenseName,
    parseIndustryNames,
    parseRegionNames,
    normalizeLicenseRow,
    evaluateRcSoloEligibility,
    evaluateRegionRows,
    matchesIndustryFilter,
    regionFlags,
    noticeRegionText,
    isJangseongNotice,
    isJangseongEligibleRegion,
    noticeJangseongEligible,
    collectAgencyHints,
    industryLabel,
    RC_INDUSTRY_NAMES,
    noticeQueryVariants,
    joinUnique,
    calcBid,
    rateTable,
    applyRounding,
    normalizeAgencyRateRecord,
    analyzeAgencyRates,
    calcRecommendedBid,
    round3,
    meanOf,
    medianOf,
    rateToNumber,
    AGENCY_RATE_MIN,
    AGENCY_RATE_MAX,
    AGENCY_SCENARIO_DELTA,
    historyStats,
    parseDelimited,
    detectDelimiter,
    buildNotices,
    mapColumns,
    normalizeHeaderText,
    parseAwardExcelRows,
    mapAwardColumns,
    isAwardExcelHeaderRow,
    BUILTIN_JANGSEONG_AWARDS,
    BUILTIN_JANGSEONG_AWARDS_INFO,
    getBuiltinJangseongAwards,
    mergeAgencyRecords,
    mapApiNotice,
    extractItems,
    extractTotalCount,
    extractResultCode,
    pick,
    pickNumber,
    filterNotices,
    sortNotices,
    sortNoticesJangseongFirst,
    noticeIdentity,
    mergeUniqueNotices,
    amountBucket,
    matchesAmount,
    noticeRegionMatch,
    regionMatch: noticeRegionMatch,
    STATUS_LABEL,
    HISTORY_STATUS_LABEL,
    escapeHtml,
    uid,
    simpleHash,
    sumAValueItems,
    parseOpengCorpInfo
  };
});
