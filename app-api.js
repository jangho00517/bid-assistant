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

    if (res && res.status === 429) {
      const err = new Error('요청 한도를 초과했습니다(HTTP 429). 잠시 후 다시 시도해 주세요.');
      err.code = '22';
      err.httpStatus = 429;
      throw err;
    }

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
      const elig = options.verifyEligibility ? await enrichEligibility(j.items, options) : {};
      return Object.assign(
        { items: j.items, totalCount: j.items.length, pages: 0, mode: j.items.length ? 'jangseong' : 'empty' },
        meta,
        j.meta,
        elig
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
    const elig = options.verifyEligibility ? await enrichEligibility(items, options) : {};
    return Object.assign(
      {
        items,
        totalCount: Math.max(totalCount || 0, items.length),
        pages: page,
        mode
      },
      meta,
      merged.meta,
      { jangseongAdded: Math.max(0, items.length - all.length) },
      elig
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

  /* ---------------------------------------------------------
     면허제한 · 참가가능지역 확인 (v1.0.7)
     - getBidPblancListInfoLicenseLimit02  (inqryDiv=2, bidNtceNo, bidNtceOrd)
     - getBidPblancListInfoPrtcptPsblRgn02 (inqryDiv=2, bidNtceNo, bidNtceOrd)
     후보 공고마다 호출해 soloEligible/soloStatus/licenseSummary/regionOk/regionSummary 를 붙인다.
     이미 확인한 공고번호+차수는 localStorage 캐시를 재사용한다.
     --------------------------------------------------------- */
  const OP_LICENSE_LIMIT = 'getBidPblancListInfoLicenseLimit02';
  const OP_PRTCPS_RGN = 'getBidPblancListInfoPrtcptPsblRgn02';
  const ELIG_CACHE_KEY = 'bidassistant.elig.v1';
  const ELIG_CACHE_TTL = 12 * 3600 * 1000;
  const ELIG_MAX_VERIFY = 60;
  const ELIG_CONCURRENCY = 4;

  function readEligibilityCache() {
    try {
      const raw = localStorage.getItem(ELIG_CACHE_KEY);
      const obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === 'object' ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function writeEligibilityCache(map) {
    try {
      const now = Date.now();
      const out = {};
      Object.keys(map).forEach((k) => {
        const v = map[k];
        if (!v || !v.at) return;
        if (now - v.at > ELIG_CACHE_TTL) return;
        out[k] = v;
      });
      localStorage.setItem(ELIG_CACHE_KEY, JSON.stringify(out));
    } catch (e) { /* 저장 공간 부족 등은 무시 */ }
  }

  function clearEligibilityCache() {
    try { localStorage.removeItem(ELIG_CACHE_KEY); } catch (e) { /* ignore */ }
  }

  function eligCacheKey(no, ord) {
    return String(no || '').trim() + '#' + String(ord || '000').trim().padStart(3, '0');
  }

  function rawNoticeKey(it) {
    const o = it || {};
    let no = String(o.bidNtceNo || o.noticeNo || o.no || '').trim();
    let ord = String(o.bidNtceOrd || o.noticeOrd || '').trim();
    const parts = no.split('-');
    if (parts.length > 1 && /^\d{1,3}$/.test(parts[parts.length - 1])) {
      if (!ord) ord = parts[parts.length - 1];
      no = parts.slice(0, -1).join('-');
    }
    return { no: no, ord: (ord || '000').padStart(3, '0') };
  }

  function compactLicenseRow(r) {
    const o = r || {};
    return {
      lmtGrpNo: o.lmtGrpNo !== undefined ? String(o.lmtGrpNo) : '',
      lmtSno: o.lmtSno !== undefined ? String(o.lmtSno) : '',
      lcnsLmtNm: o.lcnsLmtNm !== undefined ? String(o.lcnsLmtNm) : '',
      permsnIndstrytyList: o.permsnIndstrytyList !== undefined ? String(o.permsnIndstrytyList) : '',
      indstrytyMfrcFldList: o.indstrytyMfrcFldList !== undefined ? String(o.indstrytyMfrcFldList) : ''
    };
  }

  function compactRegionRow(r) {
    const o = r || {};
    return {
      lmtSno: o.lmtSno !== undefined ? String(o.lmtSno) : '',
      prtcptPsblRgnNm: o.prtcptPsblRgnNm !== undefined ? String(o.prtcptPsblRgnNm) : ''
    };
  }

  async function fetchLicenseRows(ctx, no, ord) {
    const res = await tryVariants('bid', OP_LICENSE_LIMIT, [
      { pageNo: 1, numOfRows: 50, inqryDiv: 2, bidNtceNo: no, bidNtceOrd: ord }
    ], ctx);
    return res.items || [];
  }

  async function fetchRegionRows(ctx, no, ord) {
    const res = await tryVariants('bid', OP_PRTCPS_RGN, [
      { pageNo: 1, numOfRows: 50, inqryDiv: 2, bidNtceNo: no, bidNtceOrd: ord }
    ], ctx);
    return res.items || [];
  }

  function isFatalEligError(e) {
    const c = e && e.code ? String(e.code) : '';
    return c === '20' || c === '22' || c === '30' || c === '31';
  }

  /**
   * 1단계 목록 결과에 면허제한·참가가능지역을 확인해 붙인다.
   * options: { key, proxy, wantRegion, maxVerify, concurrency, onProgress }
   */
  async function enrichEligibility(items, options) {
    const opts = options || {};
    const list = Array.isArray(items) ? items : [];
    const maxVerify = Math.min(120, Math.max(1, Number(opts.maxVerify) || ELIG_MAX_VERIFY));
    const concurrency = Math.min(8, Math.max(1, Number(opts.concurrency) || ELIG_CONCURRENCY));
    const wantRegion = opts.wantRegion !== false;
    const cache = readEligibilityCache();
    let cacheDirty = false;
    let cachedCount = 0;

    // 기본값: 모두 미확인
    list.forEach((it) => {
      if (!it || typeof it !== 'object') return;
      if (!it.soloStatus || it.soloEligible === undefined) {
        it.soloEligible = null;
        it.soloStatus = 'unknown';
        it.soloReason = '면허 확인 전';
        it.licenseSummary = '';
        it.regionOk = null;
        it.regionSummary = '';
        it.jangseongOk = null;
        it.eligCheckedAt = 0;
      }
    });

    const now = Date.now();
    // 1차 결과 중 지역·기본 조건(마감 전)을 통과한 후보만 확인한다
    const candidates = list.filter((it) => {
      if (!it || typeof it !== 'object') return false;
      const m = CORE.mapApiNotice(it);
      if (m.deadline) {
        const d = CORE.parseDate(m.deadline);
        if (d) {
          const t = new Date(d.date + 'T' + (d.time || '23:59') + ':00');
          if (!isNaN(t.getTime()) && t.getTime() < now) return false;
        }
      }
      if (wantRegion && !CORE.regionFlags([m.region, m.agency, m.name, m.category].join(' ')).gjjn) return false;
      return true;
    });

    // 우선순위: 장성군 → 철콘 표기 → 마감임박
    const rankOf = (it) => {
      const m = CORE.mapApiNotice(it);
      let score = 0;
      if (CORE.isJangseongNotice(m)) score += 1000;
      if (CORE.isReinforcedConcrete([m.category, m.name].join(' '))) score += 500;
      const dl = m.deadline ? Date.parse(m.deadline.replace(' ', 'T')) : Infinity;
      return { score: score, dl: isFinite(dl) ? dl : Infinity };
    };
    candidates.sort((a, b) => {
      const ra = rankOf(a), rb = rankOf(b);
      if (ra.score !== rb.score) return rb.score - ra.score;
      return ra.dl - rb.dl;
    });
    const targets = candidates.slice(0, maxVerify);
    const skipped = Math.max(0, candidates.length - targets.length);

    let done = 0;
    let abortError = null;

    const applyResult = (it, ev, extra) => {
      it.soloEligible = ev.soloEligible;
      it.soloStatus = ev.soloStatus;
      it.soloReason = ev.reason || '';
      it.licenseSummary = ev.licenseSummary || '';
      it.regionOk = ev.regionOk;
      it.regionSummary = ev.regionSummary || '';
      it.jangseongOk = ev.jangseongOk === undefined ? null : ev.jangseongOk;
      it.eligCheckedAt = (extra && extra.at) || Date.now();
      if (extra && extra.error) it.eligError = extra.error;
    };

    const verifyOne = async (it) => {
      const m = CORE.mapApiNotice(it);
      const k = rawNoticeKey(it);
      const ck = eligCacheKey(k.no, k.ord);
      const hit = cache[ck];
      if (hit && hit.at && (Date.now() - hit.at) < ELIG_CACHE_TTL) {
        const ev = CORE.evaluateRcSoloEligibility(m, hit.licenseRows || [], hit.regionRows || []);
        applyResult(it, ev, { at: hit.at });
        cachedCount += 1;
        return;
      }
      const ctx = { key: opts.key, proxy: opts.proxy, timeout: opts.timeout };
      let licenseRows = [];
      let regionRows = [];
      let errMsg = '';
      let fatal = null;

      try {
        licenseRows = await fetchLicenseRows(ctx, k.no, k.ord);
      } catch (e) {
        errMsg = e.message || '면허제한 조회 실패';
        if (isFatalEligError(e)) fatal = e;
      }
      if (!fatal) {
        await sleep(60);
        try {
          regionRows = await fetchRegionRows(ctx, k.no, k.ord);
        } catch (e) {
          errMsg = errMsg || e.message || '참가가능지역 조회 실패';
          if (isFatalEligError(e)) fatal = e;
        }
      }

      if (fatal) {
        abortError = fatal;
        return;
      }

      const ev = CORE.evaluateRcSoloEligibility(m, licenseRows, regionRows);
      applyResult(it, ev, { error: errMsg });
      if (!errMsg) {
        cache[ck] = {
          at: Date.now(),
          licenseRows: licenseRows.map(compactLicenseRow),
          regionRows: regionRows.map(compactRegionRow)
        };
        cacheDirty = true;
      }
    };

    if (targets.length) {
      let next = 0;
      const workers = [];
      const total = targets.length;
      const runWorker = async () => {
        while (true) {
          if (abortError) return;
          const idx = next;
          next += 1;
          if (idx >= total) return;
          const it = targets[idx];
          try {
            await verifyOne(it);
          } catch (e) {
            if (isFatalEligError(e)) abortError = e;
          }
          done += 1;
          if (typeof opts.onProgress === 'function') {
            opts.onProgress({ phase: 'verify', done: done, total: total });
          }
          await sleep(40);
        }
      };
      for (let w = 0; w < Math.min(concurrency, total); w++) workers.push(runWorker());
      await Promise.all(workers);
    }

    if (cacheDirty) writeEligibilityCache(cache);

    // 확인하지 못한 대상은 unknown 사유를 남긴다
    targets.forEach((it) => {
      if (!it.eligCheckedAt) {
        it.soloEligible = null;
        it.soloStatus = 'unknown';
        it.soloReason = abortError ? '호출 한도·인증 오류로 확인 중단' : '확인 전';
        if (it.regionOk === undefined) it.regionOk = null;
        if (it.regionSummary === undefined) it.regionSummary = '';
        if (it.jangseongOk === undefined) it.jangseongOk = null;
        if (it.licenseSummary === undefined) it.licenseSummary = '';
      }
    });
    list.forEach((it) => {
      if (it && typeof it === 'object' && !it.eligCheckedAt && skipped) {
        if (it.soloReason === '면허 확인 전') it.soloReason = '확인 대상 수 초과';
      }
    });

    const tally = { eligible: 0, complex: 0, other: 0, unknown: 0 };
    targets.forEach((it) => {
      if (it.soloStatus === 'eligible') tally.eligible += 1;
      else if (it.soloStatus === 'complex') tally.complex += 1;
      else if (it.soloStatus === 'other') tally.other += 1;
      else tally.unknown += 1;
    });

    return {
      verifyApplied: true,
      verifyTotal: targets.length,
      verifySkipped: skipped,
      verifyEligible: tally.eligible,
      verifyComplex: tally.complex,
      verifyOther: tally.other,
      verifyUnknown: tally.unknown,
      verifyCached: cachedCount,
      verifyAborted: !!abortError,
      verifyError: abortError ? (abortError.message || '') : ''
    };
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

  /* ---------------------------------------------------------
     발주처(장성군) 사정률 · 낙찰률 분석 (v1.0.9 → v1.0.10)
     - getScsbidListSttusCnstwkPPSSrch : 낙찰현황 공사(검색조건)
         inqryDiv=2(개찰일시) → inqryDiv=1(공고일시), 각각
         dminsttCd(수요기관코드) → dminsttNm(전남광주통합특별시 장성군 → 전라남도 장성군 → 장성군)
         → bidNtceNo, bidNtceNm, dminsttCd/Nm, sucsfbidAmt, sucsfbidRate, rlOpengDt, prtcptCnum
     - getScsbidListSttusCnstwk : 지역 제한 없는 낙찰현황 폴백 — 이 오퍼레이션은 inqryDiv=1 이 날짜 조회다(v1.0.10).
         14일 7일×2구간 → 0건이면 56일까지 확장. inqryDiv=1 첫 구간이 0건이면 inqryDiv=2 도 한 번 확인.
     - getOpengResultListInfoCnstwkPPSSrch : 개찰결과(검색조건) 폴백(v1.0.10)
         낙찰현황이 0건이면 inqryDiv=2·1 로 코드/명칭 후보를 시도해 개찰완료(progrsDivCdNm) 건만 수집
     - getOpengResultListInfoCnstwkPreparPcDetail : 예비가격상세
         inqryDiv=2(입찰공고번호), bidNtceNo → plnprc(예정가격), bssamt(기초금액), bsisPlnprc
         사정률 = plnprc / bssamt × 100
     - 2026-11-10 정책(1회 조회기간 최대 7일)에 따라 기간을 7일씩 나눠 조회.
     - 결과는 12시간 localStorage 캐시(bidassistant.agencyStats.v2).
       표본 0건 결과는 캐시하지 않는다(v1.0.8 의 0건 캐시 v1 키는 읽지 않고 지운다).
     --------------------------------------------------------- */
  const OP_SCSBID_CNSTWK_SEARCH = 'getScsbidListSttusCnstwkPPSSrch';
  const OP_SCSBID_CNSTWK = 'getScsbidListSttusCnstwk';
  const OP_OPENG_CNSTWK_SEARCH = 'getOpengResultListInfoCnstwkPPSSrch';
  const OP_PREPAR_PC_CNSTWK = 'getOpengResultListInfoCnstwkPreparPcDetail';
  const AGENCY_STATS_CACHE_KEY = 'bidassistant.agencyStats.v2';
  const LEGACY_AGENCY_STATS_CACHE_KEYS = ['bidassistant.agencyStats.v1'];
  const AGENCY_STATS_TTL = 12 * 3600 * 1000;
  const AGENCY_CHUNK_DAYS = 7;
  const AGENCY_MAX_DAYS = 28;
  const AGENCY_FALLBACK_DAYS = 14;
  const AGENCY_EXPAND_MAX_DAYS = 56;
  const AGENCY_NAME_CANDIDATES = ['전남광주통합특별시 장성군', '전라남도 장성군', '장성군'];
  const AGENCY_MAX_DETAILS = 40;
  const AGENCY_DETAIL_CONCURRENCY = 3;
  const AGENCY_LIST_ROWS = 500;
  const AGENCY_LIST_MAX_PAGES = 3;
  const AGENCY_FALLBACK_MAX_PAGES = 4;

  function purgeLegacyAgencyStatsCache() {
    try {
      LEGACY_AGENCY_STATS_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignore */ }
  }

  function isZeroSamplePayload(payload) {
    return !!(payload && payload.analysis && Number(payload.analysis.count) === 0);
  }

  function readAgencyStatsCache() {
    purgeLegacyAgencyStatsCache();
    try {
      const raw = localStorage.getItem(AGENCY_STATS_CACHE_KEY);
      const obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === 'object' ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function writeAgencyStatsCache(map) {
    try {
      purgeLegacyAgencyStatsCache();
      const out = {};
      Object.keys(map || {}).forEach((k) => {
        const v = map[k];
        if (!v || !v.at || !v.payload) return;
        if (isZeroSamplePayload(v.payload)) return; // 표본 0건은 캐시하지 않는다
        out[k] = v;
      });
      localStorage.setItem(AGENCY_STATS_CACHE_KEY, JSON.stringify(out));
    } catch (e) { /* 저장 공간 부족 등은 무시 */ }
  }

  function clearAgencyStatsCache() {
    try { localStorage.removeItem(AGENCY_STATS_CACHE_KEY); } catch (e) { /* ignore */ }
    purgeLegacyAgencyStatsCache();
  }

  function agencyStatsCacheKey(agencyName, days) {
    return String(agencyName || '장성군').trim() + '|' + String(days || AGENCY_MAX_DAYS);
  }

  /** 저장된 발주처 분석 캐시 읽기 (만료돼도 있으면 fresh:false 로 돌려준다) */
  function readAgencyStats(agencyName, days) {
    const agency = String(agencyName || '장성군').trim() || '장성군';
    const d = Number(days) || AGENCY_MAX_DAYS;
    const map = readAgencyStatsCache();
    const hit = map[agencyStatsCacheKey(agency, d)];
    if (!hit || !hit.at || !hit.payload) return null;
    if (isZeroSamplePayload(hit.payload)) return null; // 0건 결과는 캐시로 취급하지 않는다
    return {
      at: hit.at,
      fresh: (Date.now() - hit.at) < AGENCY_STATS_TTL,
      payload: hit.payload
    };
  }

  function agencyNameMatches(dminsttNm, agencyName) {
    const a = String(dminsttNm || '').replace(/\s+/g, '');
    const b = String(agencyName || '').replace(/\s+/g, '');
    if (!b) return true;
    if (a.indexOf(b) >= 0) return true;
    const short = b.replace(/(특별시|광역시|특별자치시|도)$/, '');
    return short !== b && short.length >= 2 && a.indexOf(short) >= 0;
  }

  function agencyKeyword(agencyName) {
    const s = String(agencyName || '').replace(/\s+/g, '');
    if (s.indexOf('장성') >= 0) return '장성';
    return s.replace(/(특별시|광역시|특별자치시|도)$/, '');
  }

  function normalizeAgencyList(v) {
    const arr = Array.isArray(v) ? v : (v ? [v] : []);
    const out = [];
    arr.forEach((x) => {
      const s = String(x || '').trim();
      if (s && out.indexOf(s) < 0) out.push(s);
    });
    return out;
  }

  /**
   * 발주처 조회 대상 목록을 만든다 (v1.0.9).
   * - opts.agencyCodes: 공고의 raw.dminsttCd / raw.ntceInsttCd 에서 모은 코드 (수요기관코드 우선)
   * - opts.agencyNames: 공고의 raw.dminsttNm / raw.ntceInsttNm 에서 모은 정확한 명칭
   * 순서: 코드(수요기관 → 공고기관) → 명칭(전남광주통합특별시 장성군 → 전라남도 장성군 → 장성군 → 기타 장성 명칭)
   */
  function buildAgencyTargets(agencyName, options) {
    const agency = String(agencyName || '장성군').trim() || '장성군';
    const opts = options || {};
    const codes = normalizeAgencyList(opts.agencyCodes);
    const extraNames = normalizeAgencyList(opts.agencyNames);
    const names = [];
    const pushName = (nm) => {
      const s = String(nm || '').trim();
      if (!s || names.indexOf(s) >= 0) return;
      if (!agencyNameMatches(s, agency)) return;
      names.push(s);
    };
    if (agency.indexOf('장성') >= 0) AGENCY_NAME_CANDIDATES.forEach(pushName);
    else pushName(agency);
    extraNames.forEach(pushName);
    pushName(agency);
    const targets = [];
    codes.forEach((code) => {
      targets.push({ kind: 'code', value: code, param: { dminsttCd: code }, label: 'dminsttCd=' + code });
    });
    names.forEach((nm) => {
      targets.push({ kind: 'name', value: nm, param: { dminsttNm: nm }, label: 'dminsttNm=' + nm });
    });
    return targets;
  }

  function agencyItemMatches(it, agencyName, targetCode, codes) {
    const o = it || {};
    const dm = CORE.pick(o, ['dminsttNm', 'agency']);
    if (agencyNameMatches(dm, agencyName)) return true;
    // 수요기관명이 비어 있는 응답만 코드로 보완한다(다른 기관 코드가 섞여 들어와도 타 기관 낙찰은 거르기 위해)
    if (dm) return false;
    const cd = String(CORE.pick(o, ['dminsttCd']) || '').trim();
    if (targetCode && cd && cd === targetCode) return true;
    return !!(codes && cd && codes.indexOf(cd) >= 0);
  }

  function fallbackItemMatches(it, agencyName) {
    const o = it || {};
    const text = [
      CORE.pick(o, ['dminsttNm', 'agency']),
      CORE.pick(o, ['ntceInsttNm']),
      CORE.pick(o, ['bidNtceNm'])
    ].join(' ');
    const kw = agencyKeyword(agencyName);
    return kw.length >= 2 && text.indexOf(kw) >= 0;
  }

  function agencyRecordKey(it) {
    const o = it || {};
    const no = String(CORE.pick(o, ['bidNtceNo', 'noticeNo']) || '').trim();
    const ord = String(CORE.pick(o, ['bidNtceOrd', 'ord']) || '').trim().padStart(3, '0');
    const clsfc = String(CORE.pick(o, ['bidClsfcNo']) || '').trim();
    const rbid = String(CORE.pick(o, ['rbidNo', 'rbidNtceNo']) || '').trim();
    return [no, ord, clsfc, rbid].join('|');
  }

  function isFatalAgencyError(e) {
    const c = e && e.code ? String(e.code) : '';
    return c === '20' || c === '22' || c === '30' || c === '31' || !!(e && e.httpStatus === 429);
  }

  function isNoDataAgencyError(e) {
    const c = e && e.code ? String(e.code) : '';
    return c === '03';
  }

  /** 예비가격상세 응답(복수예가 여러 행) → 예정가격·기초금액 추출 */
  function extractPreparPrice(items) {
    const out = { plnprc: null, bssamt: null, bsisPlnprc: null, rowCount: 0 };
    (items || []).forEach((it) => {
      out.rowCount += 1;
      if (out.plnprc === null) {
        const v = CORE.pickNumber(it, ['plnprc', 'plnPrc', 'planPrice']);
        if (v !== null && v > 0) out.plnprc = v;
      }
      if (out.bssamt === null) {
        const v = CORE.pickNumber(it, ['bssamt', 'bssAmt', 'baseAmount']);
        if (v !== null && v > 0) out.bssamt = v;
      }
      if (out.bsisPlnprc === null) {
        const v = CORE.pickNumber(it, ['bsisPlnprc', 'basePlanPrice']);
        if (v !== null && v > 0) out.bsisPlnprc = v;
      }
    });
    return out;
  }

  async function fetchPreparPrice(ctx, no) {
    const res = await request('award', OP_PREPAR_PC_CNSTWK, {
      pageNo: 1,
      numOfRows: 30,
      inqryDiv: 2,
      bidNtceNo: no
    }, ctx);
    return extractPreparPrice(res.items || []);
  }

  /**
   * v1.1.0: 내장 장성군 기준 표본(baseRecords)을 API 결과와 bidNtceNo 기준으로 병합한다.
   *  - API 결과가 같은 공고를 덮어쓰고, 겹치지 않는 기준 표본(내장 67건·업로드 표본)은 그대로 유지한다.
   *  - 기준 표본이 있으면 G2B API가 0건을 돌려주더라도 표본은 사라지지 않는다.
   */
  function mergeAgencyStatsWithBaseline(payload, baseRecords, baseLabel) {
    const baseList = Array.isArray(baseRecords) ? baseRecords : [];
    if (!baseList.length) return payload;
    const extra = Array.isArray(payload.records) ? payload.records : [];
    const baseNorm = CORE.mergeAgencyRecords(baseList, []);
    const baseCount = baseNorm.filter((r) => r.valid).length;
    const baseKeys = {};
    baseNorm.forEach((b) => { if (b.noticeNo) baseKeys[b.noticeNo] = true; });
    const extraNorm = extra.map((r) => CORE.normalizeAgencyRateRecord(r));
    const extraValidCount = extraNorm.filter((r) => r.valid).length;
    const newCount = extraNorm.filter((r) => r.valid && r.noticeNo && !baseKeys[r.noticeNo]).length;
    const combined = CORE.mergeAgencyRecords(baseNorm, extra);
    const analysis = CORE.analyzeAgencyRates(combined, { maxRecent: 10 });
    const wasMerged = payload.hasBaseline === true;
    return Object.assign({}, payload, {
      records: combined,
      analysis: analysis,
      baselineCount: baseCount,
      baselineLabel: baseLabel || payload.baselineLabel || '',
      hasBaseline: baseCount > 0,
      newRecordCount: wasMerged ? (Number(payload.newRecordCount) || 0) : newCount,
      apiRecordCount: wasMerged ? (Number(payload.apiRecordCount) || 0) : extraValidCount
    });
  }

  /**
   * fetchAgencyAssessmentStats(serviceKey, agencyName = '장성군', { days = 28, ... })
   *  최근 28일(7일×4구간) 발주처 낙찰현황을 조회해 최근 건마다 예비가격상세(plnprc/bssamt)를 붙이고
   *  사정률(예정가격/기초금액) 통계와 추천 사정률(analyzeAgencyRates)을 돌려준다.
   *  options: { days=28, proxy, force, maxDetails=40, concurrency=3, now, cache=true, onProgress,
   *             agencyCodes=[], agencyNames=[], expandDays=true }
   *  - 12시간 캐시(bidassistant.agencyStats.v2) — force:true 면 새로 조회, 표본 0건은 저장하지 않음
   *  - 코드 22/30/31/20 · HTTP 429 를 만나면 남은 호출을 중단하고 모은 것만으로 부분 결과(aborted:true)를 반환
   */
  async function fetchAgencyAssessmentStats(serviceKey, agencyName, options) {
    let agencyArg = agencyName;
    let opts = options || {};
    if (agencyArg && typeof agencyArg === 'object') {
      opts = agencyArg;
      agencyArg = '장성군';
    }
    const agency = String(agencyArg || '').trim() || '장성군';
    const days = Math.min(AGENCY_MAX_DAYS, Math.max(1, Math.floor(Number(opts.days) || AGENCY_MAX_DAYS)));
    const maxDetailsRaw = opts.maxDetails === undefined ? AGENCY_MAX_DETAILS : Number(opts.maxDetails);
    const maxDetails = Math.min(80, Math.max(0, isFinite(maxDetailsRaw) ? Math.floor(maxDetailsRaw) : AGENCY_MAX_DETAILS));
    const concurrency = Math.min(6, Math.max(1, Number(opts.concurrency) || AGENCY_DETAIL_CONCURRENCY));
    const expandDays = opts.expandDays !== false; // 기본: 14일 폴백도 0건이면 56일까지 확장
    const nowMs = opts.now ? new Date(opts.now).getTime() : Date.now();
    const now = new Date(isFinite(nowMs) ? nowMs : Date.now());
    // v1.1.0: 내장 장성군 기준 표본(67건) · 기존 업로드 표본 — G2B API 결과와 병합해 유지한다
    const baseRecordsInput = Array.isArray(opts.baseRecords) ? opts.baseRecords : [];
    const baseLabel = String(opts.baseLabel || '');

    if (!opts.force) {
      const hit = readAgencyStats(agency, days);
      if (hit && hit.fresh && !isZeroSamplePayload(hit.payload)) {
        const cachedPayload = Object.assign({}, hit.payload, { cached: true, fetchedAt: hit.at });
        return mergeAgencyStatsWithBaseline(cachedPayload, baseRecordsInput, baseLabel);
      }
    }
    if (!serviceKey) {
      throw new Error('ServiceKey가 필요합니다. 설정에서 나라장터 API 키를 먼저 저장해 주세요.');
    }

    const ctx = { key: serviceKey, proxy: opts.proxy, timeout: opts.timeout || 25000 };
    const targets = buildAgencyTargets(agency, opts);
    const codeList = targets.filter((t) => t.kind === 'code').map((t) => t.value);

    const attempts = [];
    const errors = [];
    let rawItems = [];
    let chunks = [];
    let mode = 'empty';
    let effectiveDays = days;
    let expanded = false;
    let matchedSource = null;
    let aborted = false;
    let abortReason = '';

    const progress = (p) => {
      if (typeof opts.onProgress === 'function') opts.onProgress(p);
    };

    const chunkWindows = (daysWindow) => {
      const count = Math.max(1, Math.ceil(daysWindow / AGENCY_CHUNK_DAYS));
      const periodStart = new Date(now.getTime() - daysWindow * 86400000);
      const list = [];
      for (let i = 0; i < count; i++) {
        const end = new Date(now.getTime() - i * AGENCY_CHUNK_DAYS * 86400000);
        let begin = new Date(now.getTime() - (i + 1) * AGENCY_CHUNK_DAYS * 86400000);
        if (i === count - 1 || begin.getTime() < periodStart.getTime()) begin = periodStart;
        list.push({ bgn: CORE.toApiDateTime(begin), end: CORE.toApiDateTime(end) });
      }
      return { list: list, periodStart: periodStart };
    };

    const finishAttempt = (attempt) => {
      if (attempt.status === 'aborted') return;
      if (attempt.matched > 0) attempt.status = 'ok';
      else if (attempt.error) attempt.status = 'error';
      else if (attempt.noData > 0 && attempt.items === 0) attempt.status = 'nodata';
      else attempt.status = 'empty';
    };

    // PPSSrch 계열 조회: 대상(코드/명칭)을 차례로 시도해 처음으로 일치 건이 나온 대상에서 멈춘다.
    const runFilteredPass = async (passOpts) => {
      const win = chunkWindows(passOpts.daysWindow);
      const passChunks = [];
      const matched = [];
      let winner = null;
      for (let t = 0; t < passOpts.targets.length && !aborted; t++) {
        const target = passOpts.targets[t];
        const attempt = {
          kind: target.kind, value: target.value, label: (passOpts.labelPrefix || '') + target.label,
          op: passOpts.op, inqryDiv: passOpts.inqryDiv, days: passOpts.daysWindow,
          calls: 0, items: 0, matched: 0, totalCount: 0, noData: 0,
          status: 'empty', error: ''
        };
        const targetItems = [];
        for (let i = 0; i < win.list.length && !aborted; i++) {
          const w = win.list[i];
          const meta = { bgn: w.bgn, end: w.end, pages: 0, items: 0, totalCount: 0, error: '' };
          progress({ phase: 'list', index: i + 1, total: win.list.length, bgn: w.bgn, end: w.end, attempt: target.label });
          let page = 0;
          while (page < passOpts.maxPages) {
            page += 1;
            attempt.calls += 1;
            try {
              const params = Object.assign({
                pageNo: page,
                numOfRows: AGENCY_LIST_ROWS,
                inqryDiv: passOpts.inqryDiv,
                inqryBgnDt: w.bgn,
                inqryEndDt: w.end
              }, target.param || {});
              const res = await request('award', passOpts.op, params, ctx);
              meta.pages = page;
              meta.totalCount = res.totalCount || meta.totalCount;
              attempt.totalCount = Math.max(attempt.totalCount, res.totalCount || 0);
              const items = res.items || [];
              meta.items += items.length;
              attempt.items += items.length;
              items.forEach((it) => targetItems.push(it));
              if (!items.length || (meta.totalCount && meta.items >= meta.totalCount)) break;
              await sleep(60);
            } catch (e) {
              if (isNoDataAgencyError(e)) { attempt.noData += 1; break; }
              if (isFatalAgencyError(e)) {
                aborted = true;
                abortReason = abortReason || e.message || 'API 호출 한도·인증 오류';
                attempt.status = 'aborted';
                attempt.error = abortReason;
                meta.error = abortReason;
                break;
              }
              attempt.error = e.message || '낙찰현황 조회 실패';
              meta.error = attempt.error;
              if (errors.length < 20) errors.push(attempt.error);
              break;
            }
          }
          passChunks.push(meta);
        }
        let hitCount = 0;
        targetItems.forEach((it) => {
          if (!it || typeof it !== 'object') return;
          if (passOpts.match(it, target)) {
            matched.push(it);
            hitCount += 1;
          }
        });
        attempt.matched = hitCount;
        finishAttempt(attempt);
        attempts.push(attempt);
        if (hitCount > 0) { winner = target; break; }
        if (aborted) break;
        await sleep(80);
      }
      return { matched: matched, chunks: passChunks, winner: winner };
    };

    const searchMatch = (it, target) => agencyItemMatches(it, agency, target.kind === 'code' ? target.value : '', codeList);

    // ① 수요기관코드 → ② 수요기관명('전남광주통합특별시 장성군' → '전라남도 장성군' → '장성군'), inqryDiv=2(개찰일시)
    if (!aborted && targets.length) {
      const pass = await runFilteredPass({
        op: OP_SCSBID_CNSTWK_SEARCH, targets: targets, inqryDiv: 2,
        daysWindow: days, maxPages: AGENCY_LIST_MAX_PAGES, match: searchMatch
      });
      if (pass.matched.length) {
        rawItems = pass.matched;
        chunks = pass.chunks;
        mode = pass.winner.kind === 'code' ? 'search-code' : 'search-name';
        matchedSource = { kind: pass.winner.kind, value: pass.winner.value, label: pass.winner.label, op: OP_SCSBID_CNSTWK_SEARCH, inqryDiv: 2 };
      } else {
        chunks = pass.chunks;
      }
    }

    // ③ 그래도 0건이면 inqryDiv=1(공고일시)로 대상 전체(코드 → 명칭 후보들)를 시도 (v1.0.10)
    if (!aborted && !rawItems.length) {
      const div1Targets = targets.length
        ? targets
        : [{ kind: 'name', value: agency, param: { dminsttNm: agency }, label: 'dminsttNm=' + agency }];
      const pass = await runFilteredPass({
        op: OP_SCSBID_CNSTWK_SEARCH, targets: div1Targets, inqryDiv: 1,
        daysWindow: days, maxPages: AGENCY_LIST_MAX_PAGES, match: searchMatch
      });
      chunks = chunks.concat(pass.chunks);
      if (pass.matched.length) {
        rawItems = pass.matched;
        mode = 'search-div1';
        matchedSource = { kind: pass.winner.kind, value: pass.winner.value, label: pass.winner.label + '·inqryDiv=1', op: OP_SCSBID_CNSTWK_SEARCH, inqryDiv: 1 };
      }
    }

    // ④ getScsbidListSttusCnstwk (지역 제한 없음) — 이 오퍼레이션은 inqryDiv=1 이 날짜 조회다(v1.0.10).
    //    14일 7일×2구간 → 0건이면 56일까지 확장.
    //    inqryDiv=1 첫 구간이 0건이면 inqryDiv=2 도 같은 구간을 한 번 확인하고, 응답이 있으면 남은 구간도 2 로 조회한다.
    const runFallbackChunks = async (daysWindow, startIndex, attempt, sinkChunks, matched, state) => {
      const win = chunkWindows(daysWindow);
      for (let i = startIndex; i < win.list.length && !aborted; i++) {
        const w = win.list[i];
        const meta = { bgn: w.bgn, end: w.end, pages: 0, items: 0, totalCount: 0, error: '', inqryDiv: state.div };
        progress({ phase: 'list', index: i + 1, total: win.list.length, bgn: w.bgn, end: w.end, attempt: attempt.label });
        let page = 0;
        while (page < AGENCY_FALLBACK_MAX_PAGES) {
          page += 1;
          attempt.calls += 1;
          try {
            const res = await request('award', OP_SCSBID_CNSTWK, {
              pageNo: page,
              numOfRows: AGENCY_LIST_ROWS,
              inqryDiv: state.div,
              inqryBgnDt: w.bgn,
              inqryEndDt: w.end
            }, ctx);
            meta.pages = page;
            meta.totalCount = res.totalCount || meta.totalCount;
            attempt.totalCount = Math.max(attempt.totalCount, res.totalCount || 0);
            const items = res.items || [];
            meta.items += items.length;
            attempt.items += items.length;
            items.forEach((it) => {
              if (!it || typeof it !== 'object') return;
              if (fallbackItemMatches(it, agency)) {
                matched.push(it);
                attempt.matched += 1;
              }
            });
            if (!items.length || (meta.totalCount && meta.items >= meta.totalCount)) break;
            await sleep(60);
          } catch (e) {
            if (isNoDataAgencyError(e)) { attempt.noData += 1; break; }
            if (isFatalAgencyError(e)) {
              aborted = true;
              abortReason = abortReason || e.message || 'API 호출 한도·인증 오류';
              attempt.status = 'aborted';
              attempt.error = abortReason;
              meta.error = abortReason;
              break;
            }
            attempt.error = e.message || '낙찰현황 조회 실패';
            meta.error = attempt.error;
            if (errors.length < 20) errors.push(attempt.error);
            break;
          }
        }
        sinkChunks.push(meta);
        if (aborted) break;
        // inqryDiv=1 첫 구간이 0건이면 inqryDiv=2 로 같은 구간을 한 번만 확인한다.
        if (i === 0 && state.div === 1 && !state.div2Checked && meta.items === 0 && !meta.error) {
          state.div2Checked = true;
          attempt.calls += 1;
          const probe = { bgn: w.bgn, end: w.end, pages: 1, items: 0, totalCount: 0, error: '', inqryDiv: 2, probe: true };
          try {
            const res = await request('award', OP_SCSBID_CNSTWK, {
              pageNo: 1,
              numOfRows: AGENCY_LIST_ROWS,
              inqryDiv: 2,
              inqryBgnDt: w.bgn,
              inqryEndDt: w.end
            }, ctx);
            const items = res.items || [];
            probe.items = items.length;
            probe.totalCount = res.totalCount || 0;
            attempt.items += items.length;
            attempt.totalCount = Math.max(attempt.totalCount, res.totalCount || 0);
            let probeMatched = 0;
            items.forEach((it) => {
              if (!it || typeof it !== 'object') return;
              if (fallbackItemMatches(it, agency)) {
                matched.push(it);
                attempt.matched += 1;
                probeMatched += 1;
              }
            });
            attempt.div2Probe = { items: items.length, matched: probeMatched };
            if (items.length) {
              state.div = 2;
              attempt.inqryDiv = 2;
            }
          } catch (e) {
            if (isNoDataAgencyError(e)) {
              attempt.noData += 1;
              probe.note = 'code03';
            } else if (isFatalAgencyError(e)) {
              aborted = true;
              abortReason = abortReason || e.message || 'API 호출 한도·인증 오류';
              attempt.status = 'aborted';
              attempt.error = abortReason;
              probe.error = abortReason;
            } else {
              attempt.error = e.message || '낙찰현황 조회 실패';
              probe.error = attempt.error;
              if (errors.length < 20) errors.push(attempt.error);
            }
          }
          sinkChunks.push(probe);
        }
      }
    };

    if (!aborted && !rawItems.length) {
      const matched = [];
      const fbChunks = [];
      const fbState = { div: 1, div2Checked: false };
      const attempt = {
        kind: 'fallback', value: OP_SCSBID_CNSTWK,
        label: '수요기관 제한 없음(' + agencyKeyword(agency) + ' 검색) · ' + AGENCY_FALLBACK_DAYS + '일',
        op: OP_SCSBID_CNSTWK, inqryDiv: 1, days: AGENCY_FALLBACK_DAYS,
        calls: 0, items: 0, matched: 0, totalCount: 0, noData: 0, status: 'empty', error: ''
      };
      await runFallbackChunks(AGENCY_FALLBACK_DAYS, 0, attempt, fbChunks, matched, fbState);
      finishAttempt(attempt);
      attempts.push(attempt);

      // 14일 안에 낙찰이 없으면 56일(8주)까지 자동 확장해 최소 표본 확보
      if (!aborted && !matched.length && expandDays && days < AGENCY_EXPAND_MAX_DAYS) {
        expanded = true;
        effectiveDays = AGENCY_EXPAND_MAX_DAYS;
        const expandAttempt = {
          kind: 'fallback-expand', value: OP_SCSBID_CNSTWK,
          label: '수요기관 제한 없음(' + agencyKeyword(agency) + ' 검색) · ' + AGENCY_EXPAND_MAX_DAYS + '일 확장',
          op: OP_SCSBID_CNSTWK, inqryDiv: fbState.div, days: AGENCY_EXPAND_MAX_DAYS,
          calls: 0, items: 0, matched: 0, totalCount: 0, noData: 0, status: 'empty', error: ''
        };
        const startIndex = Math.ceil(AGENCY_FALLBACK_DAYS / AGENCY_CHUNK_DAYS);
        await runFallbackChunks(AGENCY_EXPAND_MAX_DAYS, startIndex, expandAttempt, fbChunks, matched, fbState);
        finishAttempt(expandAttempt);
        attempts.push(expandAttempt);
      }

      if (matched.length) {
        rawItems = matched;
        mode = expanded ? 'fallback-list-expand' : 'fallback-list';
        matchedSource = { kind: 'fallback', value: OP_SCSBID_CNSTWK, label: '지역제한 없이 ' + agencyKeyword(agency) + ' 검색(' + effectiveDays + '일)', op: OP_SCSBID_CNSTWK, inqryDiv: fbState.div, days: effectiveDays };
      }
      chunks = chunks.concat(fbChunks);
    }

    // ⑤ 그래도 0건이면 개찰결과(검색조건) 폴백 — getOpengResultListInfoCnstwkPPSSrch (v1.0.10)
    //    inqryDiv=2(개찰일시) → inqryDiv=1(공고일시) 로 각각 코드 → 명칭 후보 전체를 시도하고
    //    개찰완료(progrsDivCdNm) 건만 모아 PreparPcDetail(예정가격·기초금액)과 조인한다.
    if (!aborted && !rawItems.length) {
      const opengMatch = (it, target) => {
        if (!it || typeof it !== 'object') return false;
        const prog = String(CORE.pick(it, ['progrsDivCdNm']) || '').trim();
        if (prog && prog.indexOf('개찰완료') < 0) return false; // 유찰·재입찰 제외
        return searchMatch(it, target);
      };
      const opengTargets = targets.length
        ? targets
        : [{ kind: 'name', value: agency, param: { dminsttNm: agency }, label: 'dminsttNm=' + agency }];
      for (let di = 0; di < 2 && !aborted; di++) {
        const div = di === 0 ? 2 : 1;
        const pass = await runFilteredPass({
          op: OP_OPENG_CNSTWK_SEARCH, targets: opengTargets, inqryDiv: div,
          daysWindow: days, maxPages: AGENCY_LIST_MAX_PAGES, match: opengMatch,
          labelPrefix: '개찰결과 '
        });
        chunks = chunks.concat(pass.chunks);
        if (pass.matched.length) {
          rawItems = pass.matched;
          mode = div === 2 ? 'openg-search-div2' : 'openg-search-div1';
          matchedSource = {
            kind: pass.winner.kind, value: pass.winner.value,
            label: '개찰결과 ' + pass.winner.label + (div === 1 ? '·inqryDiv=1' : ''),
            op: OP_OPENG_CNSTWK_SEARCH, inqryDiv: div
          };
          break;
        }
      }
    }

    if (aborted && !rawItems.length) {
      const err = new Error(abortReason || '장성군 낙찰현황을 불러오지 못했습니다.');
      err.code = 'ABORTED';
      throw err;
    }

    // 중복 제거 + 최신 개찰 순 정렬 (일치 여부는 각 조회 단계에서 이미 걸렀다)
    const seen = new Set();
    const candidates = [];
    rawItems.forEach((it, idx) => {
      if (!it || typeof it !== 'object') return;
      const no = String(CORE.pick(it, ['bidNtceNo', 'noticeNo']) || '').trim();
      const key = no ? agencyRecordKey(it) : 'noidx_' + idx;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(it);
    });
    const dateVal = (it) => {
      const p = CORE.parseDate(CORE.pick(it, ['rlOpengDt', 'opengDt', 'fnlSucsfDate', 'rgstDt', 'openDate']) || '');
      return p ? p.sort : 0;
    };
    candidates.sort((a, b) => dateVal(b) - dateVal(a));

    const targetsForDetails = candidates.slice(0, maxDetails);
    const records = targetsForDetails.map((it) => ({ it: it, detail: null }));
    let detailDone = 0;
    let detailCount = 0;
    let detailErrors = 0;
    let nextIdx = 0;

    const runDetail = async () => {
      while (!aborted) {
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= targetsForDetails.length) return;
        const it = targetsForDetails[idx];
        const no = String(CORE.pick(it, ['bidNtceNo', 'noticeNo']) || '').trim();
        try {
          const pre = no ? await fetchPreparPrice(ctx, no) : { plnprc: null, bssamt: null, bsisPlnprc: null };
          records[idx].detail = pre;
          if (pre.plnprc !== null && pre.bssamt !== null) detailCount += 1;
        } catch (e) {
          if (isFatalAgencyError(e)) {
            aborted = true;
            abortReason = abortReason || e.message || 'API 호출 한도·인증 오류';
            return;
          }
          if (!isNoDataAgencyError(e)) {
            detailErrors += 1;
            if (errors.length < 20) errors.push(e.message || '예비가격상세 조회 실패');
          }
        }
        detailDone += 1;
        progress({ phase: 'detail', done: detailDone, total: targetsForDetails.length });
        await sleep(50);
      }
    };
    const workers = [];
    for (let w = 0; w < Math.min(concurrency, targetsForDetails.length); w++) workers.push(runDetail());
    await Promise.all(workers);

    const mergedRecords = records.map((row) => {
      const merged = Object.assign({}, row.it);
      const d = row.detail;
      if (d) {
        if (d.plnprc !== null) merged.plnprc = d.plnprc;
        if (d.bssamt !== null) merged.bssamt = d.bssamt;
        if (d.bsisPlnprc !== null) merged.bsisPlnprc = d.bsisPlnprc;
      }
      return CORE.normalizeAgencyRateRecord(merged);
    });
    const analysis = CORE.analyzeAgencyRates(mergedRecords, { maxRecent: 10 });
    const periodStart = new Date(now.getTime() - effectiveDays * 86400000);

    const apiPayload = {
      ok: true,
      agency: agency,
      days: effectiveDays,
      requestedDays: days,
      expanded: expanded,
      mode: mode,
      matchedSource: matchedSource,
      period: { from: CORE.toApiDateTime(periodStart), to: CORE.toApiDateTime(now) },
      chunkCount: Math.max(1, Math.ceil(effectiveDays / AGENCY_CHUNK_DAYS)),
      chunks: chunks,
      attempts: attempts,
      agencyCodes: codeList,
      agencyNames: targets.filter((t) => t.kind === 'name').map((t) => t.value),
      listCount: candidates.length,
      detailTargets: targetsForDetails.length,
      detailDone: detailDone,
      detailCount: detailCount,
      detailErrors: detailErrors,
      records: mergedRecords,
      analysis: analysis,
      aborted: aborted,
      abortReason: abortReason,
      errors: errors.slice(0, 10),
      updatedBy: 'api',
      cached: false,
      fetchedAt: Date.now()
    };
    // v1.1.0: 기준 표본(내장 67건·업로드 표본)과 병합 — G2B 신규 0건이어도 기준 표본 유지
    const payload = mergeAgencyStatsWithBaseline(apiPayload, baseRecordsInput, baseLabel);
    // 표본 0건 결과는 캐시하지 않는다 (12시간 동안 0건으로 고정되는 것을 막는다)
    if (opts.cache !== false && payload.analysis.count > 0) {
      const map = readAgencyStatsCache();
      map[agencyStatsCacheKey(agency, days)] = { at: Date.now(), payload: payload };
      writeAgencyStatsCache(map);
    }
    return payload;
  }

  root.NaraApi = {
    SERVICES,
    OP_LICENSE_LIMIT,
    OP_PRTCPS_RGN,
    OP_SCSBID_CNSTWK_SEARCH,
    OP_SCSBID_CNSTWK,
    OP_OPENG_CNSTWK_SEARCH,
    OP_PREPAR_PC_CNSTWK,
    AGENCY_NAME_CANDIDATES,
    AGENCY_STATS_CACHE_KEY,
    AGENCY_STATS_TTL,
    AGENCY_MAX_DAYS,
    ELIG_CACHE_KEY, 
    buildUrl,
    wrapProxy,
    cleanKey,
    testKey,
    fetchNotices,
    enrichEligibility,
    fetchLicenseRows,
    fetchRegionRows,
    readEligibilityCache,
    writeEligibilityCache,
    clearEligibilityCache,
    eligCacheKey,
    fetchBsisAmount,
    fetchAValue,
    fetchResult,
    fetchAgencyAssessmentStats,
    mergeAgencyStatsWithBaseline,
    readAgencyStats,
    readAgencyStatsCache,
    writeAgencyStatsCache,
    clearAgencyStatsCache,
    agencyStatsCacheKey,
    agencyNameMatches,
    buildAgencyTargets,
    agencyItemMatches,
    fallbackItemMatches,
    isZeroSamplePayload,
    extractPreparPrice,
    readUsage,
    bumpUsage
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
