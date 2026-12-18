/* ============================================================
   입찰 보조 — 나라장터 OpenAPI 클라이언트
   - 조달청_나라장터 입찰공고정보서비스 (공사 목록 / 기초금액 / A값)
   - 조달청_나라장터 낙찰정보서비스 (개찰결과 / 낙찰현황 / 예비가격)
   - 브라우저에서 apis.data.go.kr 직접 호출이 막히는 환경을 위해
     Apps Script 등 프록시 URL을 선택적으로 끼울 수 있다.
   ============================================================ */
(function (root) {
  'use strict';
  const CORE = root.BidCore;
  const HOST = 'https://apis.data.go.kr/1230000/';
  const SERVICES = {
    bid: HOST + 'ad/BidPublicInfoService02/',
    award: HOST + 'as/ScsbidInfoService/'
  };

  const USAGE_KEY = 'bidassistant.usage.v1';

  function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function readUsage() {
    try {
      const raw = localStorage.getItem(USAGE_KEY);
      const obj = raw ? JSON.parse(raw) : null;
      if (obj && obj.day === todayKey()) return obj;
    } catch (e) { /* ignore */ }
    return { day: todayKey(), count: 0 };
  }

  function bumpUsage(n) {
    const u = readUsage();
    u.count += (n || 1);
    try { localStorage.setItem(USAGE_KEY, JSON.stringify(u)); } catch (e) { /* ignore */ }
    return u.count;
  }

  /** 공공데이터포털 키는 Encoding/Decoding 두 가지가 있는데, 인코딩된 키를 그대로
      URLSearchParams 에 넣으면 % 가 한 번 더 인코딩된다. 그래서 %XX 가 있으면 먼저 디코딩한다. */
  function cleanKey(key) {
    let s = String(key || '').trim();
    if (/%[0-9a-fA-F]{2}/.test(s)) {
      try { s = decodeURIComponent(s); } catch (e) { /* 그대로 사용 */ }
    }
    return s;
  }

  function buildUrl(service, op, params, key) {
    const qs = new URLSearchParams();
    Object.keys(params || {}).forEach((k) => {
      const v = params[k];
      if (v === undefined || v === null || v === '') return;
      qs.set(k, String(v));
    });
    qs.set('type', 'json');
    qs.set('serviceKey', cleanKey(key));
    return SERVICES[service] + op + '?' + qs.toString();
  }

  function wrapProxy(proxy, url) {
    const p = String(proxy || '').trim();
    if (!p) return url;
    const sep = p.indexOf('?') >= 0 ? '&' : '?';
    return p + sep + 'url=' + encodeURIComponent(url);
  }

  /* ---------- 응답 파싱 ---------- */
  function xmlToValue(el) {
    const children = Array.from(el.children || []);
    if (!children.length) return (el.textContent || '').trim();
    const obj = {};
    children.forEach((child) => {
      const name = child.tagName;
      const value = xmlToValue(child);
      if (obj[name] === undefined) obj[name] = value;
      else if (Array.isArray(obj[name])) obj[name].push(value);
      else obj[name] = [obj[name], value];
    });
    return obj;
  }

  function parseBody(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return null;
    if (trimmed[0] === '{' || trimmed[0] === '[') {
      try { return JSON.parse(trimmed); } catch (e) { /* XML 시도 */ }
    }
    if (trimmed[0] === '<') {
      try {
        const doc = new DOMParser().parseFromString(trimmed, 'application/xml');
        const err = doc.querySelector('OpenAPI_ServiceResponse');
        if (err) {
          const header = err.querySelector('cmmMsgHeader');
          const get = (t) => (header && header.querySelector(t) ? header.querySelector(t).textContent.trim() : '');
          return {
            OpenAPI_ServiceResponse: {
              cmmMsgHeader: { errMsg: get('errMsg'), returnAuthMsg: get('returnAuthMsg'), returnReasonCode: get('returnReasonCode') }
            }
          };
        }
        const responseEl = doc.querySelector('response');
        if (!responseEl) throw new Error('XML 응답 구조를 해석하지 못했습니다.');
        const val = xmlToValue(responseEl);
        // items/item 이 1건이면 객체, 여러 건이면 배열
        if (val.body && val.body.items && val.body.items.item) {
          const item = val.body.items.item;
          val.body.items.item = Array.isArray(item) ? item : [item];
        }
        return { response: val };
      } catch (e) {
        throw new Error('응답을 해석하지 못했습니다. ' + e.message);
      }
    }
    throw new Error('알 수 없는 응답 형식입니다.');
  }

  const ERROR_MESSAGES = {
    '01': '어플리케이션 오류가 발생했습니다.',
    '02': '잘못된 파라미터 형식입니다.',
    '03': '조회 결과가 없습니다.',
    '10': '잘못된 요청 파라미터입니다.',
    '20': '서비스 접근이 거부되었습니다. 공공데이터포털에서 활용신청 승인 여부를 확인해 주세요.',
    '21': '일시적으로 사용할 수 없는 서비스입니다.',
    '22': '요청 제한을 초과했습니다. (개발계정 일 1,000회)',
    '30': '등록되지 않은 ServiceKey 입니다. 키를 다시 확인해 주세요. (방금 새로 활용신청하셨다면 공공데이터포털 서버 반영에 10~30분 정도 걸릴 수 있어요)',
    '31': '기한이 만료된 ServiceKey 입니다.',
    '32': '등록되지 않은 IP 입니다.',
    '33': '서명되지 않은 호출입니다.',
    '34': '등록되지 않은 도메인/서명입니다.',
    '99': '기타 오류가 발생했습니다.'
  };

  function apiError(code, message) {
    const friendly = ERROR_MESSAGES[code];
    const detail = message ? ' (' + message + ')' : '';
    const err = new Error((friendly || 'API 오류') + (friendly && message ? detail : (message || '')));
    err.code = code;
    return err;
  }

  async function request(service, op, params, ctx) {
    const options = ctx || {};
    const url = buildUrl(service, op, params, options.key);
    const target = wrapProxy(options.proxy, url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeout || 20000);
    let res;
    try {
      res = await fetch(target, { method: 'GET', cache: 'no-store', signal: controller.signal });
    } catch (e) {
      clearTimeout(timer);
      const err = new Error(
        '네트워크 요청에 실패했습니다. 인터넷 연결을 확인하거나, 브라우저에서 직접 호출이 막힌 경우 설정의 프록시 URL을 사용해 주세요.'
      );
      err.original = e;
      throw err;
    }
    clearTimeout(timer);
    bumpUsage(1);

    const text = await res.text();
    let payload;
    try {
      payload = parseBody(text);
    } catch (e) {
      throw new Error(e.message || '응답을 해석하지 못했습니다.');
    }

    const { code, message } = CORE.extractResultCode(payload);
    const items = CORE.extractItems(payload);
    if (code && code !== '00' && items.length === 0) {
      throw apiError(code, message);
    }
    return {
      items,
      totalCount: CORE.extractTotalCount(payload),
      code,
      message,
      url
    };
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** 장성군 전용 보완 조회의 수요기관명 */
  const JANGSEONG_DMINSTT = '장성군';

  /** 키 확인용: 가장 가벼운 호출 1건 */
  async function testKey(ctx) {
    const now = new Date();
    const begin = new Date(now.getTime() - 24 * 3600 * 1000);
    const res = await request('bid', 'getBidPblancListInfoCnstwk02', {
      pageNo: 1,
      numOfRows: 1,
      inqryDiv: 1,
      inqryBgnDt: CORE.toApiDateTime(begin),
      inqryEndDt: CORE.toApiDateTime(now)
    }, ctx);
    return { ok: true, totalCount: res.totalCount, message: '정상 연결되었습니다.' };
  }

  /**
   * 수요기관이 장성군인 공고를 따로 조회한다.
   * 업종 검색(철콘)에서는 주공종이 토목·건축 등으로 잡힌 공고가 빠지므로,
   * 수요기관명으로 한 번 더 받아 병합해 장성군 공고가 누락되지 않게 한다.
   * (마감 공고는 제외 — bidClseExcpYn=Y)
   */
  async function fetchJangseongNotices(op, paramsBase, ctx, maxPages) {
    const params = Object.assign({}, paramsBase, {
      dminsttNm: JANGSEONG_DMINSTT,
      bidClseExcpYn: 'Y'
    });
    const limit = Math.min(Math.max(1, maxPages || 1), 3);
    const out = [];
    let totalCount = 0;
    let page = 0;
    while (page < limit) {
      page += 1;
      const res = await request('bid', op, Object.assign({ pageNo: page }, params), ctx);
      totalCount = res.totalCount || totalCount;
      if (!res.items.length) break;
      out.push.apply(out, res.items);
      if (!totalCount || out.length >= totalCount) break;
      await sleep(120);
    }
    return { items: out, totalCount: totalCount || out.length, pages: page, params };
  }

  /** 최근 N일 공사 입찰공고 목록 (등록일시 기준)
   *  검색조건 조회 오퍼레이션(PPSSrch02)을 쓴다. 업종명(indstrytyNm)은 표기에 따라 0건이 될 수 있어
   *  CORE.noticeQueryVariants 의 후보를 차례로 시도하고, 전부 비면 업종 조건 없이 조회한다.
   *  (지역 파라미터로는 제한하지 않는다 — 발주처가 다른 지역이어도 현장이 전남인 공고가 있어서)
   */
  async function fetchNotices(ctx) {
    const options = ctx || {};
    const days = Math.min(7, Math.max(1, Number(options.days) || 3));
    const numOfRows = Math.min(999, Number(options.numOfRows) || 500);
    const maxPages = Math.max(1, Number(options.maxPages) || 12);
    const wantIndustry = !!options.wantIndustry;
    const now = new Date();
    const begin = new Date(now.getTime() - days * 86400000);
    const paramsBase = {
      numOfRows,
      inqryDiv: 1,
      inqryBgnDt: CORE.toApiDateTime(begin),
      inqryEndDt: CORE.toApiDateTime(now)
    };

    const variants = CORE.noticeQueryVariants(paramsBase, wantIndustry);
    const OP = 'getBidPblancListInfoCnstwkPPSSrch02';

    let chosen = null;
    let first = null;
    const tried = [];
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      let res;
      try {
        res = await request('bid', OP, Object.assign({ pageNo: 1 }, v.params), options);
      } catch (e) {
        // 키·한도·권한 오류는 재시도해도 같다
        if (e.code === '30' || e.code === '31' || e.code === '22' || e.code === '20') throw e;
        tried.push({ industry: v.industry, closeExcluded: v.closeExcluded, error: e.message });
        await sleep(120);
        continue;
      }
      if (res.items.length) {
        chosen = v;
        first = res;
        tried.push({ industry: v.industry, closeExcluded: v.closeExcluded, items: res.items.length });
        break;
      }
      tried.push({ industry: v.industry, closeExcluded: v.closeExcluded, items: 0 });
      await sleep(120);
    }

    const meta = {
      industryApplied: !!(chosen && chosen.industry),
      industryName: chosen ? chosen.industry : '',
      closeExcluded: !!(chosen && chosen.closeExcluded),
      variantsTried: tried
    };

    // 장성군 보완 조회 — 실패해도 메인 결과는 그대로 돌려준다.
    const mergeJangseong = async () => {
      const info = { jangseongCount: 0, jangseongAdded: 0, jangseongError: '' };
      try {
        const res = await fetchJangseongNotices(OP, paramsBase, options, maxPages);
        info.jangseongCount = res.items.length;
        info.jangseongParams = res.params;
        return { items: res.items, meta: info };
      } catch (e) {
        info.jangseongError = e.message || '장성군 보완 조회 실패';
        return { items: [], meta: info };
      }
    };

    if (!chosen || !first) {
      const j = await mergeJangseong();
      return Object.assign(
        { items: j.items, totalCount: j.items.length, pages: 0, mode: j.items.length ? 'jangseong' : 'empty' },
        meta,
        j.meta
      );
    }

    const all = first.items.slice();
    let totalCount = first.totalCount || 0;
    let page = 1;
    if (typeof options.onProgress === 'function') {
      options.onProgress({ page, totalCount, loaded: all.length });
    }
    while (page < maxPages) {
      if (totalCount && all.length >= totalCount) break;
      page += 1;
      const res = await request('bid', OP, Object.assign({ pageNo: page }, chosen.params), options);
      totalCount = res.totalCount || totalCount;
      all.push.apply(all, res.items);
      if (typeof options.onProgress === 'function') {
        options.onProgress({ page, totalCount, loaded: all.length });
      }
      // 한 페이지에 요청한 수보다 적게 와도 totalCount 가 남아 있으면 계속 받는다(서버 쪽 행 수 제한 대비)
      if (!res.items.length) break;
      await sleep(120);
    }

    const mode = meta.industryApplied
      ? (meta.closeExcluded ? 'industry' : 'industry-all')
      : (meta.closeExcluded ? 'all-open' : 'all');

    const merged = await mergeJangseong();
    const items = CORE.mergeUniqueNotices(all, merged.items);
    return Object.assign(
      {
        items,
        totalCount: Math.max(totalCount || 0, items.length),
        pages: page,
        mode
      },
      meta,
      merged.meta,
      { jangseongAdded: Math.max(0, items.length - all.length) }
    );
  }

  function windowAround(notice) {
    // 개찰일시(없으면 마감일) 기준 ±1일, 최대 7일 이내
    const anchorText = notice.openDate || notice.deadline || '';
    const anchor = CORE.parseDate(anchorText);
    let end = new Date();
    let begin = new Date(end.getTime() - 7 * 86400000);
    if (anchor) {
      const t = new Date(anchor.date + 'T' + (anchor.time || '00:00') + ':00');
      if (!isNaN(t.getTime())) {
        end = new Date(t.getTime() + 86400000);
        begin = new Date(t.getTime() - 2 * 86400000);
        // 7일 제한에 맞춘다
        if (end.getTime() - begin.getTime() > 7 * 86400000) begin = new Date(end.getTime() - 7 * 86400000);
      }
    }
    return { bgn: CORE.toApiDateTime(begin), end: CORE.toApiDateTime(end) };
  }

  function noticeKey(notice) {
    const rawNo = String(notice.noticeNo || notice.no || '').trim();
    const parts = rawNo.split('-');
    return {
      no: parts[0],
      ord: (notice.noticeOrd || parts[1] || '000').padStart(3, '0')
    };
  }

  async function tryVariants(service, op, variants, ctx) {
    let lastError = null;
    for (let i = 0; i < variants.length; i++) {
      try {
        const res = await request(service, op, variants[i], ctx);
        if (res.items.length) return res;
        lastError = null;
      } catch (e) {
        lastError = e;
        // 키/한도 오류는 반복해도 같으므로 즉시 중단
        if (e.code === '30' || e.code === '31' || e.code === '22' || e.code === '20') throw e;
      }
      await sleep(80);
    }
    return { items: [], totalCount: 0, error: lastError ? lastError.message : '' };
  }

  /** 기초금액 조회 */
  async function fetchBsisAmount(ctx, notice) {
    const k = noticeKey(notice);
    const w = windowAround(notice);
    const res = await tryVariants('bid', 'getBidPblancListInfoCnstwkBsisAmount02', [
      { pageNo: 1, numOfRows: 10, inqryDiv: 2, bidNtceNo: k.no, bidNtceOrd: k.ord },
      { pageNo: 1, numOfRows: 10, inqryDiv: 1, bidNtceNo: k.no, bidNtceOrd: k.ord, inqryBgnDt: w.bgn, inqryEndDt: w.end }
    ], ctx);
    const item = res.items[0] || null;
    if (!item) return { ok: false, amount: null, item: null, error: res.error || '기초금액 정보를 찾지 못했습니다.' };
    const amount = CORE.pickNumber(item, ['bssamt', 'bsisAmt', 'bssAmt', 'bsisAmount', '기초금액']);
    return {
      ok: amount !== null,
      amount,
      item,
      openDt: CORE.pick(item, ['bssamtOpenDt', 'bsisAmtOpenDt']) || '',
      lowRate: CORE.pickNumber(item, ['rsrvtnPrceRngBgnRate', '예비가격범위시작율']),
      highRate: CORE.pickNumber(item, ['rsrvtnPrceRngEndRate', '예비가격범위종료율']),
      error: amount === null ? '기초금액 값이 비어 있습니다.' : ''
    };
  }

  /** 입찰가격산식 A값 항목 조회 (합산항목 합계를 참고값으로 제시) */
  async function fetchAValue(ctx, notice) {
    const k = noticeKey(notice);
    const w = windowAround(notice);
    const res = await tryVariants('bid', 'getBidPblancListBidPrceCalclAInfo02', [
      { pageNo: 1, numOfRows: 20, inqryDiv: 2, bidNtceNo: k.no, bidNtceOrd: k.ord },
      { pageNo: 1, numOfRows: 20, inqryDiv: 1, bidNtceNo: k.no, bidNtceOrd: k.ord, inqryBgnDt: w.bgn, inqryEndDt: w.end }
    ], ctx);
    const total = CORE.sumAValueItems(res.items);
    return { ok: total.total > 0, total: total.total, items: total.items, raw: res.items, error: total.total > 0 ? '' : (res.error || 'A값 항목을 찾지 못했습니다.') };
  }

  /** 개찰결과 + 낙찰현황 + 예비가격 */
  async function fetchResult(ctx, notice) {
    const k = noticeKey(notice);
    const w = windowAround(notice);

    const openg = await tryVariants('award', 'getOpengResultListInfoCnstwk', [
      { pageNo: 1, numOfRows: 10, inqryDiv: 3, bidNtceNo: k.no, bidNtceOrd: k.ord },
      { pageNo: 1, numOfRows: 10, inqryDiv: 2, bidNtceNo: k.no, bidNtceOrd: k.ord, inqryBgnDt: w.bgn, inqryEndDt: w.end },
      { pageNo: 1, numOfRows: 10, inqryDiv: 1, bidNtceNo: k.no, inqryBgnDt: w.bgn, inqryEndDt: w.end }
    ], ctx);

    const scsbid = await tryVariants('award', 'getScsbidListSttusCnstwk', [
      { pageNo: 1, numOfRows: 10, inqryDiv: 3, bidNtceNo: k.no, bidNtceOrd: k.ord },
      { pageNo: 1, numOfRows: 10, inqryDiv: 1, bidNtceNo: k.no, inqryBgnDt: w.bgn, inqryEndDt: w.end }
    ], ctx);

    let prepar = { items: [] };
    try {
      prepar = await tryVariants('award', 'getOpengResultListInfoCnstwkPreparPcDetail', [
        { pageNo: 1, numOfRows: 30, inqryDiv: 3, bidNtceNo: k.no, bidNtceOrd: k.ord },
        { pageNo: 1, numOfRows: 30, inqryDiv: 2, bidNtceNo: k.no, bidNtceOrd: k.ord, inqryBgnDt: w.bgn, inqryEndDt: w.end }
      ], ctx);
    } catch (e) {
      prepar = { items: [], error: e.message };
    }

    const opengItem = openg.items[0] || null;
    const scsbidItem = scsbid.items[0] || null;
    const corps = opengItem ? CORE.parseOpengCorpInfo(CORE.pick(opengItem, ['opengCorpInfo', 'opengCorpInfoList'])) : [];
    const ranked = corps.slice().sort((a, b) => {
      const ra = a.rank || 999, rb = b.rank || 999;
      if (ra !== rb) return ra - rb;
      return (a.amount || Infinity) - (b.amount || Infinity);
    });
    const first = ranked[0] || null;

    const winAmount = scsbidItem ? CORE.pickNumber(scsbidItem, ['sucsfbidAmt', '낙찰금액']) : null;
    const winRate = scsbidItem ? CORE.pickNumber(scsbidItem, ['sucsfbidRate', '낙찰률']) : null;
    const winCorp = scsbidItem ? String(CORE.pick(scsbidItem, ['bidwinnrNm', '최종낙찰업체명']) || '') : '';
    const prtcpt = (opengItem && CORE.pickNumber(opengItem, ['prtcptCnum'])) || (scsbidItem && CORE.pickNumber(scsbidItem, ['prtcptCnum'])) || null;

    // 낙찰률(예정가격 대비)과 낙찰금액으로 예정가격 → 사정률 도출
    let estimate = null;
    let derivedRate = null;
    if (winAmount && winRate) {
      estimate = Math.round(winAmount / (winRate / 100));
      if (notice.price) derivedRate = estimate / notice.price * 100;
    }

    // 예비가격 15개 → 참고 사정률 (기초금액 근처 값만)
    const preparValues = [];
    prepar.items.forEach((it) => {
      Object.keys(it || {}).forEach((key) => {
        if (/^(bidNtceNo|bidNtceOrd|bidClsfcNo|rbidNo|prtcptCnum|opengDt|rgstDt|inqryDiv)$/i.test(key)) return;
        if (!/prce|amt/i.test(key)) return;
        const v = CORE.parseAmount(it[key], 1);
        if (!v || v <= 0) return;
        if (notice.price) {
          const ratio = v / notice.price;
          if (ratio < 0.85 || ratio > 1.15) return;
        }
        preparValues.push({ key, value: v });
      });
    });
    const uniquePrepar = [];
    const seen = new Set();
    preparValues.forEach((p) => {
      if (seen.has(p.value)) return;
      seen.add(p.value);
      uniquePrepar.push(p);
    });
    const preparAvg = uniquePrepar.length
      ? uniquePrepar.reduce((a, b) => a + b.value, 0) / uniquePrepar.length
      : null;

    return {
      ok: !!(opengItem || scsbidItem),
      opengItem,
      scsbidItem,
      corps: ranked,
      first,
      winCorp,
      winAmount,
      winRate,
      prtcpt,
      openDt: opengItem ? String(CORE.pick(opengItem, ['opengDt']) || '') : '',
      progress: opengItem ? String(CORE.pick(opengItem, ['progrsDivCdNm']) || '') : '',
      estimate,
      derivedRate,
      prepar: uniquePrepar,
      preparAvg,
      preparRate: (preparAvg && notice.price) ? preparAvg / notice.price * 100 : null,
      errors: [openg.error, scsbid.error].filter(Boolean)
    };
  }

  root.NaraApi = {
    SERVICES,
    buildUrl,
    wrapProxy,
    cleanKey,
    testKey,
    fetchNotices,
    fetchBsisAmount,
    fetchAValue,
    fetchResult,
    readUsage,
    bumpUsage
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
