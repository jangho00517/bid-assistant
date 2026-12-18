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

  root.NaraApi = {
    SERVICES,
    OP_LICENSE_LIMIT,
    OP_PRTCPS_RGN,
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
    readUsage,
    bumpUsage
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
