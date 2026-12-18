/* ============================================================
   입찰 보조 — 화면 로직
   모든 데이터는 이 브라우저의 localStorage 에만 저장됩니다.
   ============================================================ */
(function () {
  'use strict';

  const CORE = window.BidCore;
  const API = window.NaraApi;
  const APP_VERSION = '1.1.0';
  const STORE_KEY = 'bidassistant.v1';
  const CRED_KEY = 'bidassistant.cred.v1';
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
  const esc = CORE.escapeHtml;

  // v1.0.7: 기본 업종 필터를 '철콘 단독 투찰만'(solo)으로 둔다. 저장 데이터 구조 버전
  // v1.0.10: 기본 지역 필터를 '장성군 투찰 가능만'(eligible)으로 두며 DB_VERSION 3 으로 올린다.
  const DB_VERSION = 3;
  const DEFAULT_SETTINGS = { industry: 'solo', region: 'eligible', floorRate: 87.745, rate: 100, rounding: 'round' };

  let db = null;
  let filters = { industry: 'solo', region: 'eligible', amount: 'all', status: 'all', q: '' };
  let sortMode = 'deadline';
  let renderLimit = 60;
  let apiDays = 3;
  let historyFilter = 'all';
  let calc = null;
  let saveTimer = null;
  let toastTimer = null;
  let importBatch = [];
  let busy = false;
  let agencyStats = null;   // v1.0.8: 장성군 사정률 분석 결과
  let agencyBusy = false;

  /* ---------------------------------------------------------
     저장소
     --------------------------------------------------------- */
  function emptyDb() {
    return {
      version: DB_VERSION,
      notices: [],
      history: [],
      settings: Object.assign({}, DEFAULT_SETTINGS),
      calc: null,
      ui: { tab: 'notices' }
    };
  }

  function loadDb() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return emptyDb();
      const parsed = JSON.parse(raw);
      const base = emptyDb();
      const out = {
        version: parsed.version || 1,
        notices: Array.isArray(parsed.notices) ? parsed.notices : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        settings: Object.assign(base.settings, parsed.settings || {}),
        calc: parsed.calc || null,
        ui: Object.assign(base.ui, parsed.ui || {})
      };
      // v1.0.6 → v1.0.7: 기본 업종 필터를 '철콘 단독 투찰만'(solo)으로 옮긴다
      if (!parsed.version || parsed.version < 2) {
        if (out.settings.industry === 'all' || !out.settings.industry) out.settings.industry = 'solo';
      }
      // v1.0.10: 기본 지역 필터를 '장성군 투찰 가능만'(eligible)으로 옮긴다
      if (!parsed.version || parsed.version < 3) {
        if (!out.settings.region || out.settings.region === 'all') out.settings.region = 'eligible';
      }
      if (!parsed.version || parsed.version < DB_VERSION) out.version = DB_VERSION;
      return out;
    } catch (e) {
      console.warn('저장 데이터를 읽지 못했습니다.', e);
      return emptyDb();
    }
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(db));
    } catch (e) {
      toast('저장 공간이 부족합니다. 이력을 정리하거나 백업 후 초기화해 주세요.');
    }
    updateHeaderSub();
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 250);
  }

  function loadCred() {
    try {
      const raw = localStorage.getItem(CRED_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return { serviceKey: obj.serviceKey || '', proxy: obj.proxy || '' };
    } catch (e) {
      return { serviceKey: '', proxy: '' };
    }
  }

  function saveCred(cred) {
    try {
      if (!cred.serviceKey && !cred.proxy) localStorage.removeItem(CRED_KEY);
      else localStorage.setItem(CRED_KEY, JSON.stringify(cred));
    } catch (e) { /* ignore */ }
  }

  function getApiKey() { return loadCred().serviceKey; }
  function getProxy() { return loadCred().proxy; }

  /* ---------------------------------------------------------
     공통 UI
     --------------------------------------------------------- */
  function toast(message, ms) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2400);
  }

  function openModal(opts) {
    const root = $('#modalRoot');
    const actions = opts.actions || '';
    root.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || '') + '">' +
        '<div class="modal-head"><h3>' + esc(opts.title || '') + '</h3>' +
          '<button class="modal-close" type="button" data-close aria-label="닫기">✕</button></div>' +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        (actions ? '<div class="modal-foot">' + actions + '</div>' : '') +
      '</div>';
    root.hidden = false;
    document.body.style.overflow = 'hidden';
    return root;
  }

  function closeModal() {
    const root = $('#modalRoot');
    root.hidden = true;
    root.innerHTML = '';
    document.body.style.overflow = '';
  }

  function setBusy(btn, isBusy, label) {
    if (!btn) return;
    if (isBusy) {
      btn.dataset.label = btn.textContent;
      btn.disabled = true;
      btn.textContent = label || '처리 중…';
    } else {
      btn.disabled = false;
      btn.textContent = btn.dataset.label || btn.textContent;
    }
  }

  function moneyText(v) {
    return v === null || v === undefined || !isFinite(v) ? '—' : CORE.formatWon(v);
  }

  function shortDate(iso) {
    if (!iso) return '';
    const p = String(iso);
    const year = new Date().getFullYear();
    if (p.slice(0, 4) === String(year)) return p.slice(5, 16);
    return p;
  }

  function updateHeaderSub() {
    const el = $('#headerSub');
    if (!el) return;
    el.textContent = '공고 ' + db.notices.length + ' · 이력 ' + db.history.length;
  }

  /* ---------------------------------------------------------
     탭
     --------------------------------------------------------- */
  function switchTab(name) {
    $$('.tab').forEach((b) => b.classList.toggle('is-on', b.dataset.tab === name));
    $$('.panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    db.ui.tab = name;
    save();
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (name === 'calc') renderCalcResult();
    if (name === 'history') renderHistory();
    if (name === 'settings') renderSettings();
  }

  /* ---------------------------------------------------------
     공고 목록
     --------------------------------------------------------- */
  const SOURCE_LABEL = { api: 'API', excel: '엑셀', sample: '샘플', manual: '직접' };
  const SOURCE_CLASS = { api: 'pill-blue', excel: 'pill-muted', sample: 'pill-accent', manual: 'pill-muted' };
  const STATUS_CLASS = { review: 'pill-muted', bid: 'pill-green', pass: 'pill-red' };

  /** 공고 카드의 면허·지역 확인 한 줄 (v1.0.7) */
  function eligibilityLine(n) {
    const st = n.soloStatus;
    if (st === 'eligible') {
      const parts = ['✅ 철콘 단독 가능'];
      if (n.licenseSummary) parts.push('면허: ' + n.licenseSummary);
      if (n.regionSummary) parts.push('지역제한: ' + n.regionSummary);
      return { cls: 'is-ok', text: parts.join(' · ') };
    }
    if (st === 'complex') {
      return { cls: 'is-warn', text: '⚠️ 복합면허·타업종 필수' + (n.licenseSummary ? ' · ' + n.licenseSummary : '') + (n.regionSummary ? ' · 지역제한: ' + n.regionSummary : '') };
    }
    if (st === 'other') {
      return { cls: 'is-no', text: '⛔ 철콘 면허 아님' + (n.licenseSummary ? ' · ' + n.licenseSummary : '') + (n.regionSummary ? ' · 지역제한: ' + n.regionSummary : '') };
    }
    if (st === 'unknown') {
      return { cls: 'is-unknown', text: '❔ 면허제한 미확인' + (n.regionSummary ? ' · 지역제한: ' + n.regionSummary : '') };
    }
    return null;
  }

  function noticeCard(n) {
    const text = [n.region, n.agency, n.name, n.category].join(' ');
    const flags = CORE.regionFlags(text);
    const rc = CORE.isReinforcedConcrete([n.category, n.name].join(' '));
    const dday = CORE.ddayLabel(n.deadline);
    const days = CORE.daysUntil(n.deadline);
    const urgent = days !== null && days >= 0 && days <= 2 && n.status === 'review';
    const cls = ['notice'];
    if (flags.jangseong) cls.push('is-jangseong');
    if (urgent) cls.push('is-urgent');
    if (n.status === 'pass') cls.push('is-pass');
    if (n.status === 'bid') cls.push('is-bid');
    if (n.soloStatus === 'eligible') cls.push('is-solo');

    const metaBits = [];
    if (n.no) metaBits.push(esc(n.no));
    if (n.agency) metaBits.push(esc(n.agency));

    const deadlineText = n.deadline
      ? '마감 ' + esc(shortDate(n.deadline)) + (dday ? ' · <span class="dday ' + (days !== null && days <= 2 ? 'soon' : '') + '">' + esc(dday) + '</span>' : '')
      : '마감일 미정';

    const apiBtns = n.source === 'api'
      ? '<button class="btn btn-sm" type="button" data-act="bsis">기초금액</button>' +
        '<button class="btn btn-sm" type="button" data-act="result">개찰결과</button>'
      : '';

    const seg = ['review', 'bid', 'pass'].map((s) =>
      '<button type="button" data-act="status" data-status="' + s + '" class="' + (n.status === s ? 'is-on' : '') + '">' +
      CORE.STATUS_LABEL[s] + '</button>').join('');

    // 면허 배지: 확인된 결과가 있으면 그걸 우선 표시
    let rcPill = '';
    if (n.soloStatus === 'eligible') rcPill = '<span class="pill pill-green">✅ 철콘 단독</span>';
    else if (n.soloStatus === 'complex') rcPill = '<span class="pill pill-red">복합면허</span>';
    else if (n.soloStatus === 'other') rcPill = '<span class="pill pill-muted">타업종</span>';
    else if (n.soloStatus === 'unknown') rcPill = '<span class="pill pill-muted">미확인</span>';
    else if (rc) rcPill = '<span class="pill pill-blue">철콘</span>';

    const elig = eligibilityLine(n);

    return '<article class="' + cls.join(' ') + '" data-id="' + esc(n.id) + '">' +
      '<div class="notice-top">' +
        '<span class="pill ' + (SOURCE_CLASS[n.source] || 'pill-muted') + '">' + (SOURCE_LABEL[n.source] || '직접') + '</span>' +
        rcPill +
        (flags.jangseong ? '<span class="pill pill-jangseong">📍 장성군</span>' : (flags.gjjn ? '<span class="pill pill-muted">광주·전남</span>' : '')) +
        '<span class="pill ' + (STATUS_CLASS[n.status] || 'pill-muted') + '">' + (CORE.STATUS_LABEL[n.status] || '검토중') + '</span>' +
        '<h3 class="notice-title">' + esc(n.name) + '</h3>' +
        (metaBits.length ? '<p class="notice-meta">' + metaBits.join(' · ') + '</p>' : '') +
      '</div>' +
      '<div class="notice-money">' + (n.priceType === '추정가격' ? '추정가격' : '기초금액') +
        ' <b>' + esc(moneyText(n.price)) + '</b>' +
        (n.aValue ? '<span class="notice-meta"> · A값 ' + esc(CORE.formatNumber(n.aValue)) + '원</span>' : '') +
      '</div>' +
      '<div class="notice-dday">' + deadlineText + (n.method ? '<span class="notice-meta"> · ' + esc(n.method) + '</span>' : '') + '</div>' +
      (elig ? '<p class="notice-elig ' + elig.cls + '">' + esc(elig.text) + '</p>' : '') +
      '<div class="notice-actions">' +
        '<button class="btn btn-primary btn-sm" type="button" data-act="calc">계산기로</button>' +
        '<button class="btn btn-sm btn-rec" type="button" data-act="reccalc" title="장성군 최근 사정률 분석값으로 추정 예정가격·투찰 예정 금액을 산출">📊 추천 사정률로 산출</button>' +
        apiBtns +
        '<div class="status-seg">' + seg + '</div>' +
      '</div>' +
      '<div class="notice-foot">' +
        '<button type="button" data-act="edit">수정</button>' +
        '<button type="button" data-act="delete">삭제</button>' +
        (n.url ? '<a href="' + esc(n.url) + '" target="_blank" rel="noopener">공고문</a>' : '') +
      '</div>' +
    '</article>';
  }

  /** `장성군만` · `복합면허 포함` 빠른 토글을 현재 필터와 맞춘다 */
  function syncQuickFilter() {
    const chip = $('#chipJangseong');
    if (chip) {
      const on = filters.region === 'jangseong';
      chip.classList.toggle('is-on', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const chipCplx = $('#chipIncludeComplex');
    if (chipCplx) {
      const on2 = filters.industry === 'rc';
      chipCplx.classList.toggle('is-on', on2);
      chipCplx.setAttribute('aria-pressed', on2 ? 'true' : 'false');
    }
  }

  function renderNotices() {
    syncQuickFilter();
    // 필터 → 정렬 → 장성군 공고는 항상 맨 위
    const list = CORE.sortNoticesJangseongFirst(CORE.sortNotices(CORE.filterNotices(db.notices, filters), sortMode));
    const total = db.notices.length;
    const jangCount = list.filter(CORE.isJangseongNotice).length;
    const soloCount = list.filter((n) => n.soloEligible === true).length;
    $('#listCount').textContent = list.length + '건' + (list.length !== total ? ' / 전체 ' + total + '건' : '') +
      (jangCount && filters.region !== 'jangseong' ? ' · 📍 장성군 ' + jangCount + '건' : '') +
      (soloCount && filters.industry !== 'solo' ? ' · ✅ 철콘 단독 ' + soloCount + '건' : '');
    const empty = $('#noticeEmpty');
    empty.hidden = list.length > 0;
    if (!list.length) {
      empty.innerHTML = !total
        ? '아직 공고가 없습니다.<br>엑셀을 올리거나 <b>실시간 공고 불러오기를</b> 눌러 보세요.'
        : (filters.industry === 'solo'
          ? '‘철콘 단독 투찰만’ 조건에 맞는 공고가 없습니다.<br><b>복합면허·미확인 포함</b>을 켜거나 <b>필터 초기화</b>를 눌러 보세요.'
          : ((filters.region === 'eligible' || filters.region === 'jangseong')
            ? '장성군 투찰 가능 공고가 없습니다.<br>지역 필터를 바꾸거나 ‘실시간 공고 불러오기’로 최근 공고를 받아 보세요.'
            : '조건에 맞는 공고가 없습니다.<br><b>필터 초기화</b>를 눌러 보세요.'));
    }

    const shown = list.slice(0, renderLimit);
    let html = shown.map(noticeCard).join('');
    if (list.length > shown.length) {
      html += '<button class="btn btn-block" type="button" data-act="more">더 보기 (' + (list.length - shown.length) + '건)</button>';
    }
    $('#noticeList').innerHTML = html;
    updateHeaderSub();
  }

  function findNotice(id) {
    return db.notices.filter((n) => n.id === id)[0] || null;
  }

  function upsertNotices(incoming) {
    let added = 0, updated = 0;
    incoming.forEach((n) => {
      const idx = db.notices.findIndex((x) => x.id === n.id);
      if (idx >= 0) {
        const prev = db.notices[idx];
        db.notices[idx] = Object.assign({}, n, { status: prev.status, createdAt: prev.createdAt });
        updated += 1;
      } else {
        db.notices.push(n);
        added += 1;
      }
    });
    return { added, updated };
  }

  /* ---------- 직접 추가 / 수정 모달 ---------- */
  function noticeFormModal(notice) {
    const n = notice || { name: '', no: '', category: '', agency: '', region: '', price: null, aValue: 0, deadline: '', openDate: '', url: '' };
    const body =
      '<div class="field"><span class="field-label">공고명 <em>필수</em></span>' +
        '<input id="mName" class="input" type="text" value="' + esc(n.name) + '" placeholder="예: 장성군 삼계면 농로 정비공사"></div>' +
      '<div class="field"><span class="field-label">공고번호</span>' +
        '<input id="mNo" class="input" type="text" value="' + esc(n.no) + '" placeholder="예: R26BK01740001-000"></div>' +
      '<div class="field"><span class="field-label">업종</span>' +
        '<input id="mCategory" class="input" type="text" value="' + esc(n.category) + '" placeholder="예: 철근·콘크리트공사업"></div>' +
      '<div class="field"><span class="field-label">발주처</span>' +
        '<input id="mAgency" class="input" type="text" value="' + esc(n.agency) + '" placeholder="예: 장성군"></div>' +
      '<div class="field"><span class="field-label">지역</span>' +
        '<input id="mRegion" class="input" type="text" value="' + esc(n.region) + '" placeholder="예: 광주광역시, 전라남도 장성군"></div>' +
      '<div class="field"><span class="field-label">기초금액 <em>원</em></span>' +
        '<input id="mPrice" class="input input-amount" type="text" inputmode="numeric" value="' + (n.price ? CORE.formatNumber(n.price) : '') + '" placeholder="0"></div>' +
      '<div class="field"><span class="field-label">A값 <em>없으면 0</em></span>' +
        '<input id="mAValue" class="input input-amount" type="text" inputmode="numeric" value="' + (n.aValue ? CORE.formatNumber(n.aValue) : '') + '" placeholder="0"></div>' +
      '<div class="field"><span class="field-label">투찰 마감</span>' +
        '<input id="mDeadline" class="input" type="datetime-local" value="' + esc(toLocalInput(n.deadline)) + '"></div>' +
      '<div class="field"><span class="field-label">개찰일시</span>' +
        '<input id="mOpen" class="input" type="datetime-local" value="' + esc(toLocalInput(n.openDate)) + '"></div>' +
      '<div class="field"><span class="field-label">공고문 주소 <em>선택</em></span>' +
        '<input id="mUrl" class="input" type="url" value="' + esc(n.url || '') + '" placeholder="https://www.g2b.go.kr/..."></div>';

    const root = openModal({
      title: notice ? '공고 수정' : '공고 직접 추가',
      body: body,
      actions: '<button class="btn" type="button" data-close>취소</button><button class="btn btn-primary" type="button" id="mSave">저장</button>'
    });

    ['mPrice', 'mAValue'].forEach((id) => {
      const el = $('#' + id, root);
      if (el) bindAmountInput(el);
    });

    $('#mSave', root).addEventListener('click', () => {
      const name = $('#mName', root).value.trim();
      if (!name) { toast('공고명을 입력해 주세요.'); return; }
      const price = CORE.amountFromInput($('#mPrice', root).value);
      const payload = {
        name: name,
        no: $('#mNo', root).value.trim(),
        category: $('#mCategory', root).value.trim(),
        agency: $('#mAgency', root).value.trim(),
        region: $('#mRegion', root).value.trim(),
        price: price || null,
        priceType: '기초금액',
        aValue: CORE.amountFromInput($('#mAValue', root).value) || 0,
        deadline: fromLocalInput($('#mDeadline', root).value),
        openDate: fromLocalInput($('#mOpen', root).value),
        url: $('#mUrl', root).value.trim()
      };
      if (notice) {
        Object.assign(notice, payload);
      } else {
        db.notices.unshift(Object.assign({
          id: CORE.uid('manual'),
          status: 'review',
          source: 'manual',
          method: '',
          createdAt: Date.now()
        }, payload));
      }
      save();
      renderNotices();
      closeModal();
      toast(notice ? '수정했습니다.' : '공고를 추가했습니다.');
    });
  }

  function toLocalInput(iso) {
    if (!iso) return '';
    const p = String(iso);
    if (p.length >= 16) return p.slice(0, 10) + 'T' + p.slice(11, 16);
    return p.slice(0, 10) + 'T09:00';
  }

  function fromLocalInput(v) {
    if (!v) return '';
    return String(v).replace('T', ' ').slice(0, 16);
  }

  function bindAmountInput(el) {
    el.addEventListener('focus', () => {
      const v = CORE.amountFromInput(el.value);
      el.value = v ? String(v) : '';
      setTimeout(() => { try { el.select && el.select(); } catch (e) { /* 무시 */ } }, 30);
    });
    el.addEventListener('blur', () => {
      const v = CORE.amountFromInput(el.value);
      el.value = v ? CORE.formatNumber(v) : '';
    });
  }

  /* ---------- 엑셀 / CSV 가져오기 ---------- */
  async function handleFiles(fileList) {
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    importBatch = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const lower = file.name.toLowerCase();
      try {
        if (lower.endsWith('.csv') || lower.endsWith('.txt') || file.type === 'text/csv') {
          const text = await file.text();
          const rows = CORE.parseDelimited(text);
          processTableRows(rows, file.name);
        } else {
          if (!window.XLSX) {
            toast('엑셀 라이브러리를 불러오지 못했습니다. CSV로 저장해 올리거나 인터넷 연결 후 다시 시도해 주세요.', 5000);
            return;
          }
          const buffer = await file.arrayBuffer();
          const wb = window.XLSX.read(buffer, { type: 'array', raw: true });
          wb.SheetNames.forEach((sheetName) => {
            const sheet = wb.Sheets[sheetName];
            const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: false });
            processTableRows(rows, file.name + (wb.SheetNames.length > 1 ? ' · ' + sheetName : ''));
          });
        }
      } catch (e) {
        console.error(e);
        importBatch.push({ file: file.name, error: e.message || '읽지 못했습니다.', added: 0 });
      }
    }
    save();
    renderNotices();
    showImportSummary();
  }

  /** v1.1.0: 올린 표가 낙찰정보 엑셀이면 사정률 표본으로, 아니면 공고 목록으로 처리 */
  function processTableRows(rows, label) {
    const award = CORE.parseAwardExcelRows(rows);
    if (award.detected) {
      collectAwardRows(award, label);
      return;
    }
    collectRows(rows, label);
  }

  function collectRows(rows, label) {
    const built = CORE.buildNotices(rows, { source: 'excel' });
    if (built.notices.length) {
      const res = upsertNotices(built.notices);
      importBatch.push({ file: label, added: res.added, updated: res.updated, built: built });
    } else {
      importBatch.push({ file: label, added: 0, updated: 0, built: built });
    }
  }

  /**
   * v1.1.0: 아이건설넷 낙찰정보 엑셀(igunsul_bid_*.xlsx) → 장성군 사정률 표본에 병합·캐시 저장·재분석
   */
  function collectAwardRows(award, label) {
    const parsedNorm = award.records.map((r) => CORE.normalizeAgencyRateRecord(r));
    const validCount = parsedNorm.filter((r) => r.valid).length;
    if (!award.records.length) {
      importBatch.push({ file: label, awardImport: { count: 0, added: 0, recommendedRate: null, sampleCount: 0 }, error: '낙찰정보 엑셀이지만 읽을 수 있는 낙찰 행이 없습니다.' });
      return;
    }
    const baseBefore = agencyBaselineRecords();
    const baseKeys = {};
    baseBefore.forEach((r) => { if (r.noticeNo) baseKeys[r.noticeNo] = true; });
    const added = parsedNorm.filter((r) => r.valid && r.noticeNo && !baseKeys[r.noticeNo]).length;
    const combined = CORE.mergeAgencyRecords(baseBefore, award.records);
    const analysis = CORE.analyzeAgencyRates(combined, { maxRecent: 10 });
    const payload = {
      ok: true,
      agency: AGENCY_NAME,
      days: AGENCY_DAYS,
      mode: 'excel',
      source: 'excel',
      hasBaseline: true,
      baselineCount: BUILTIN_AWARDS_INFO.count,
      baselineLabel: BUILTIN_AWARDS_LABEL,
      updatedBy: 'excel',
      uploadedFile: label,
      uploadedCount: validCount,
      uploadedRows: award.total,
      newRecordCount: added,
      listCount: combined.length,
      records: combined,
      analysis: analysis,
      cached: false,
      fetchedAt: Date.now()
    };
    try {
      const map = API.readAgencyStatsCache();
      map[API.agencyStatsCacheKey(AGENCY_NAME, AGENCY_DAYS)] = { at: Date.now(), payload: payload };
      API.writeAgencyStatsCache(map);
    } catch (e) { console.warn('사정률 캐시 저장 실패', e); }
    agencyStats = payload;
    renderAgencyStats();
    syncAgencyStatus();
    importBatch.push({
      file: label,
      awardImport: { count: validCount, added: added, recommendedRate: analysis.recommendedRate, sampleCount: analysis.count }
    });
    toast('낙찰정보 엑셀 ' + validCount + '건을 장성군 사정률 표본에 병합했습니다. 추천 사정률 ' + fmtRate(analysis.recommendedRate) + '% (표본 ' + analysis.count + '건)', 3600);
  }

  function showImportSummary() {
    if (!importBatch.length) return;
    let hasAward = false;
    const parts = importBatch.map((b) => {
      if (b.awardImport) hasAward = true;
      if (b.error) return '<li><span class="k">' + esc(b.file) + '</span><span class="v" style="color:#d92d20">' + esc(b.error) + '</span></li>';
      if (b.awardImport) {
        const aw = b.awardImport;
        return '<li><span class="k">' + esc(b.file) + '</span><span class="v">낙찰정보 ' + aw.count + '건 — 장성군 사정률 표본에 병합' +
          (aw.added ? ' · 신규 ' + aw.added + '건' : '') +
          (aw.recommendedRate !== null && aw.recommendedRate !== undefined ? ' · 추천 ' + fmtRate(aw.recommendedRate) + '% (표본 ' + aw.sampleCount + '건)' : '') + '</span></li>';
      }
      return '<li><span class="k">' + esc(b.file) + '</span><span class="v">' + b.added + '건 추가' + (b.updated ? ' · ' + b.updated + '건 갱신' : '') + '</span></li>';
    }).join('');

    const first = importBatch[0] && importBatch[0].built;
    let mappingHtml = '';
    if (first) {
      const names = { name: '공고명', no: '공고번호', category: '업종', price: '기초금액', estimate: '추정가격', agency: '발주처', region: '지역', deadline: '마감일시', openDate: '개찰일', aValue: 'A값' };
      const mapped = Object.keys(first.columns || {}).map((k) => names[k] || k).join(', ');
      const usedIdx = Object.keys(first.columns || {}).map((k) => first.columns[k]);
      const unmapped = (first.headerNames || []).filter((h, i) => h && usedIdx.indexOf(i) < 0).slice(0, 8);
      mappingHtml = '<p class="modal-note" style="margin-bottom:8px"><b>인식한 열</b> — ' + esc(mapped || '없음') + '</p>' +
        (unmapped.length ? '<p class="modal-note" style="margin-bottom:8px"><b>쓰지 않은 열</b> — ' + esc(unmapped.join(', ')) + (first.headerNames.length > 8 ? ' …' : '') + '</p>' : '');
    }
    const warn = [];
    importBatch.forEach((b) => {
      (b.built && b.built.warnings || []).forEach((w) => warn.push(w));
      if (b.built && b.built.missingPrice) warn.push(b.built.missingPrice + '건은 금액을 읽지 못했습니다.');
      if (b.built && b.built.missingDate) warn.push(b.built.missingDate + '건은 마감일시를 읽지 못했습니다.');
    });

    openModal({
      title: '가져오기 결과',
      body: '<ul class="modal-list" style="margin-bottom:12px">' + parts + '</ul>' + mappingHtml +
        (warn.length ? '<p class="modal-note" style="color:#b54708">' + esc(warn.slice(0, 4).join(' ')) + '</p>' : '') +
        (hasAward ? '<p class="modal-note">낙찰정보 엑셀은 공고 목록이 아니라 <b>장성군 사정률 표본</b>에 자동 병합됩니다. 사정률은 예정가격÷기초금액, 낙찰률은 1순위금액÷예정가격으로 다시 계산합니다.</p>' : '') +
        '<p class="modal-note" style="margin-top:10px">공고명·기초금액·마감일시 열만 맞으면 나머지는 비어 있어도 됩니다. 필요하면 카드의 <b>수정</b>에서 고칠 수 있습니다.</p>',
      actions: '<button class="btn btn-primary" type="button" data-close>확인</button>'
    });
    importBatch = [];
  }

  /* ---------- 샘플 ---------- */
  const SAMPLE_NOTICES = [
    { name: '광주 서구 상무지구 보행환경 개선공사', no: 'SAMPLE-26-001', category: '철근·콘크리트공사업', agency: '광주광역시 서구청', region: '광주광역시', price: 1285000000, aValue: 0, deadline: '2026-12-19 14:00', openDate: '2026-12-19 15:00', method: '제한경쟁 · 복수예가', soloEligible: true, soloStatus: 'eligible', licenseSummary: '철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '광주광역시' },
    { name: '장성군 삼계면 농로 정비공사', no: 'SAMPLE-26-002', category: '철근·콘크리트공사업', agency: '전남광주통합특별시 장성군', region: '전라남도 장성군', price: 385000000, aValue: 0, deadline: '2026-12-18 10:00', openDate: '2026-12-18 11:00', method: '제한경쟁 · 복수예가', soloEligible: true, soloStatus: 'eligible', licenseSummary: '철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '전라남도 장성군' },
    { name: '나주시 배수지 증설공사(토목·건축)', no: 'SAMPLE-26-003', category: '철근·콘크리트공사업, 토목공사업', agency: '전남광주통합특별시 나주시', region: '전라남도 나주시', price: 4820000000, aValue: 128400000, deadline: '2026-12-22 14:00', openDate: '2026-12-23 10:00', method: '제한경쟁 · 복수예가', soloEligible: false, soloStatus: 'complex', licenseSummary: '토목공사업 + 철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '전라남도' },
    { name: '광주 운암동 복합문화시설 건립공사 철근콘크리트공사', no: 'SAMPLE-26-004', category: '철근·콘크리트공사업', agency: '광주도시공사', region: '광주광역시 북구', price: 8900000000, aValue: 241000000, deadline: '2026-12-24 14:00', openDate: '2026-12-24 15:00', method: '제한경쟁 · 복수예가', soloEligible: true, soloStatus: 'eligible', licenseSummary: '철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '광주광역시' },
    { name: '장성군 황룡면 하천 호안 보수공사', no: 'SAMPLE-26-005', category: '철근·콘크리트공사업', agency: '전남광주통합특별시 장성군', region: '전라남도 장성군', price: 248000000, aValue: 0, deadline: '2026-12-17 18:00', openDate: '2026-12-18 10:00', method: '소액수의', soloEligible: true, soloStatus: 'eligible', licenseSummary: '철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '전라남도 장성군' },
    { name: '화순군 체육공원 조성공사', no: 'SAMPLE-26-006', category: '조경공사업, 철근·콘크리트공사업', agency: '전남광주통합특별시 화순군', region: '전라남도 화순군', price: 6350000000, aValue: 168000000, deadline: '2026-12-26 14:00', openDate: '2026-12-29 10:00', method: '제한경쟁 · 복수예가', soloEligible: false, soloStatus: 'complex', licenseSummary: '조경공사업 + 철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '전라남도' },
    { name: '광주 동구 어린이공원 리모델링사업', no: 'SAMPLE-26-007', category: '조경공사업', agency: '광주광역시 동구청', region: '광주광역시 동구', price: 172000000, aValue: 0, deadline: '2026-12-20 14:00', openDate: '2026-12-20 15:00', method: '소액수의', soloEligible: false, soloStatus: 'other', licenseSummary: '조경공사업', regionOk: true, regionSummary: '광주광역시' },
    { name: '전남 곡성군 농산물 집하장 신축공사', no: 'SAMPLE-26-008', category: '건축공사업, 철근·콘크리트공사업', agency: '전남광주통합특별시 곡성군', region: '전라남도 곡성군', price: 2150000000, aValue: 0, deadline: '2026-12-23 14:00', openDate: '2026-12-24 10:00', method: '제한경쟁 · 복수예가', soloEligible: false, soloStatus: 'complex', licenseSummary: '건축공사업 + 철근ㆍ콘크리트공사업', regionOk: true, regionSummary: '전라남도' }
  ];

  function loadSample() {
    const now = Date.now();
    const incoming = SAMPLE_NOTICES.map((s, i) => Object.assign({
      id: 'sample_' + (i + 1),
      priceType: '기초금액',
      status: 'review',
      source: 'sample',
      url: '',
      createdAt: now - i * 1000
    }, s));
    const res = upsertNotices(incoming);
    save();
    renderNotices();
    toast('샘플 공고 ' + res.added + '건을 넣었습니다. 계산기로 넘겨 확인해 보세요.');
  }

  /* ---------------------------------------------------------
     계산기
     --------------------------------------------------------- */
  function defaultCalc() {
    return {
      name: '', no: '', agency: '', deadline: '',
      base: 0, aValue: 0,
      floorRate: Number(db.settings.floorRate) || 87.745,
      rate: Number(db.settings.rate) || 100,
      rounding: db.settings.rounding || 'round',
      rateSource: '',
      sourceId: ''
    };
  }

  function ensureCalc() {
    if (!calc) {
      calc = db.calc ? Object.assign(defaultCalc(), db.calc) : defaultCalc();
    }
    return calc;
  }

  function setCalc(patch, opts) {
    calc = Object.assign(ensureCalc(), patch);
    db.calc = calc;
    if (!opts || !opts.silent) scheduleSave();
    syncCalcInputs(opts && opts.partial);
    renderCalcResult();
  }

  function renderCalcInputs() {
    const c = ensureCalc();
    $('#calcName').value = c.name || '';
    $('#calcNo').value = c.no || '';
    $('#calcAgency').value = c.agency || '';
    $('#calcDeadline').value = c.deadline ? toLocalInput(c.deadline) : '';
    $('#calcBase').value = c.base ? CORE.formatNumber(c.base) : '';
    $('#calcAValue').value = c.aValue ? CORE.formatNumber(c.aValue) : '';
    $('#calcFloor').value = c.floorRate;
    $('#calcRate').value = Number(c.rate).toFixed(3);
    $('#calcRateRange').value = String(Math.min(110, Math.max(90, c.rate)));
    $('#calcRounding').value = c.rounding;
    $('#calcBaseText').textContent = c.base ? CORE.koreanAmount(c.base) : '';
    $('#calcAText').textContent = c.aValue ? CORE.koreanAmount(c.aValue) : '';
    markChips();
    syncCalcRateNote();
    $('#calcSourceBadge').hidden = !c.sourceId;
  }

  function syncCalcRateNote() {
    const el = $('#calcRateNote');
    if (!el) return;
    const c = ensureCalc();
    if (c.rateSource === 'agency') {
      const label = (agencyStats && agencyStats.baselineLabel) ? agencyStats.baselineLabel : ('장성군 최근 ' + AGENCY_DAYS + '일 분석');
      el.textContent = '📊 ' + label + ' 추천 사정률(' + fmtRate(c.rate) + '%) 적용 중 — 사정률을 직접 바꾸면 일반 계산으로 돌아갑니다.';
      el.className = 'field-note is-agency';
    } else {
      el.textContent = '실제 사정률은 복수예비가격 추첨으로 정해집니다(통상 기초금액 대비 97~103%).';
      el.className = 'field-note';
    }
  }

  function markChips() {
    const c = ensureCalc();
    $$('#calcFloorChips .chip').forEach((b) => {
      b.classList.toggle('is-on', Math.abs(Number(b.dataset.rate) - Number(c.floorRate)) < 1e-9);
    });
    $$('#calcRateChips .chip').forEach((b) => {
      b.classList.toggle('is-on', Math.abs(Number(b.dataset.rate) - Number(c.rate)) < 1e-6);
    });
  }

  function syncCalcInputs(partial) {
    const c = ensureCalc();
    if (!partial || !partial.includes('name')) $('#calcName').value = c.name || '';
    if (!partial || !partial.includes('no')) $('#calcNo').value = c.no || '';
    if (!partial || !partial.includes('agency')) $('#calcAgency').value = c.agency || '';
    $('#calcDeadline').value = c.deadline ? toLocalInput(c.deadline) : '';
    if (!partial || !partial.includes('base')) {
      const active = document.activeElement;
      if (active !== $('#calcBase')) $('#calcBase').value = c.base ? CORE.formatNumber(c.base) : '';
      $('#calcBaseText').textContent = c.base ? CORE.koreanAmount(c.base) : '';
    }
    if (!partial || !partial.includes('aValue')) {
      const active = document.activeElement;
      if (active !== $('#calcAValue')) $('#calcAValue').value = c.aValue ? CORE.formatNumber(c.aValue) : '';
      $('#calcAText').textContent = c.aValue ? CORE.koreanAmount(c.aValue) : '';
    }
    if (!partial || !partial.includes('rate')) {
      $('#calcRate').value = Number(c.rate).toFixed(3);
      $('#calcRateRange').value = String(Math.min(110, Math.max(90, c.rate)));
    }
    if (!partial || !partial.includes('floorRate')) $('#calcFloor').value = c.floorRate;
    $('#calcRounding').value = c.rounding;
    markChips();
    syncCalcRateNote();
    $('#calcSourceBadge').hidden = !c.sourceId;
  }

  function recScenariosHtml(rec) {
    const rows = (rec.scenarios || []).map((s) => {
      const diff = Number(s.diffFromRecommended) || 0;
      const diffText = diff === 0 ? '—' : (diff > 0 ? '+' : '−') + CORE.formatNumber(Math.abs(diff));
      return '<tr class="' + (s.key === 'recommended' ? 'is-current' : '') + '">' +
        '<td>' + esc(s.label) + ' <small>' + (s.delta > 0 ? '+' : '') + Number(s.delta).toFixed(1) + '%p</small></td>' +
        '<td>' + Number(s.rate).toFixed(3) + '%</td>' +
        '<td>' + esc(CORE.formatNumber(s.bidAmount)) + '</td>' +
        '<td>' + esc(diffText) + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="rec-scenarios">' +
      '<div class="rec-title">예상 사정률 ±' + rec.delta + '%p 시나리오 <small>(' + Number(rec.rangeLow).toFixed(3) + ' ~ ' + Number(rec.rangeHigh).toFixed(3) + '%)</small></div>' +
      '<div class="table-wrap"><table class="data-table rec-table">' +
        '<thead><tr><th>시나리오</th><th>사정률</th><th>투찰 예정 금액</th><th>추천 대미</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
      '<div class="result-note" style="margin-top:6px">보수 = 사정률 +0.3%p(낙찰하한 미달 위험을 줄임) · 공격 = 사정률 -0.3%p(낮은 금액으로 승부)</div>' +
    '</div>';
  }

  function renderCalcResult() {
    const c = ensureCalc();
    const r = CORE.calcBid({ base: c.base, rate: c.rate, floorRate: c.floorRate, aValue: c.aValue, rounding: c.rounding });
    const rec = c.rateSource === 'agency'
      ? CORE.calcRecommendedBid({ bssamt: c.base, aValue: c.aValue, lwltRate: c.floorRate, targetAssessmentRate: c.rate })
      : null;
    const useRec = !!(rec && rec.ok);
    const view = useRec
      ? {
          base: r.base, rate: r.rate, floorRate: r.floorRate, aValue: r.aValue, rounding: r.rounding,
          estimate: rec.estimatedPlnprc, amount: rec.bidAmount, bidRatio: rec.bidRatio,
          floorAmount: r.floorAmount, aApplied: r.aValue > 0
        }
      : r;
    const box = $('#calcResult');
    if (!r.base) {
      box.innerHTML =
        '<div class="result-label">투찰금액</div>' +
        '<div class="result-amount">—</div>' +
        '<div class="result-korean">기초금액을 입력하면 바로 계산됩니다.</div>' +
        '<div class="result-note">기초금액 · 낙찰하한율 · 사정률만 넣으면 됩니다. A값이 있는 공고는 A값도 함께 넣어 주세요.</div>';
      $('#calcTableCard').hidden = true;
      return;
    }

    box.innerHTML =
      '<div class="result-label">' + (useRec ? '추천 투찰 예정 금액' : '투찰금액') + '</div>' +
      '<div class="result-amount">' + esc(CORE.formatNumber(view.amount)) + '</div>' +
      '<div class="result-korean">' + esc(CORE.koreanAmount(view.amount)) + '</div>' +
      '<div class="result-grid">' +
        '<div><div class="k">' + (useRec ? '추정 예정가격' : '예정가격') + '</div><div class="v">' + esc(CORE.formatNumber(view.estimate)) + '<small>' + esc(CORE.koreanAmount(view.estimate)) + '</small></div></div>' +
        '<div><div class="k">기초금액 대비 투찰률</div><div class="v">' + view.bidRatio.toFixed(3) + '%<small>낙찰하한율 ' + esc(String(view.floorRate)) + '%' + (useRec ? ' · 올림' : '') + '</small></div></div>' +
        '<div><div class="k">기초금액</div><div class="v">' + esc(CORE.formatNumber(view.base)) + '</div></div>' +
        '<div><div class="k">' + (view.aApplied ? 'A값 반영' : 'A값') + '</div><div class="v">' + esc(CORE.formatNumber(view.aValue)) + '<small>' + (view.aApplied ? 'A값 포함 계산' : 'A값 없음') + '</small></div></div>' +
      '</div>' +
      (useRec ? '<div class="rec-note">📊 장성군 추천 사정률 ' + Number(view.rate).toFixed(3) + '% 적용 · 추정 예정가격 = round(기초금액 × 사정률) · 투찰 예정 금액 = ceil((예정가격 − A값) × 낙찰하한율 + A값)</div>' : '') +
      '<div class="result-actions">' +
        '<button class="btn btn-primary" type="button" id="btnCopy">숫자만 복사</button>' +
        '<button class="btn" type="button" id="btnSaveHistory">이력에 저장</button>' +
      '</div>' +
      (view.aApplied ? '<div class="result-note">A값을 반영했습니다. A값 미반영 낙찰하한가 ' + esc(CORE.formatNumber(view.floorAmount)) + '원</div>' : '') +
      (useRec ? recScenariosHtml(rec) : '') +
      '<div class="result-note">' + (useRec ? '추천 공식(올림)' : (view.rounding === 'round' ? '원단위 반올림' : view.rounding === 'floor' ? '원단위 절사(버림)' : '원단위 올림')) + ' · 실제 투찰 전 공고문의 낙찰하한율·A값을 확인하세요.</div>';

    $('#btnCopy').addEventListener('click', () => copyText(String(view.amount), '투찰금액 ' + CORE.formatNumber(view.amount) + '원을 복사했습니다.'));
    $('#btnSaveHistory').addEventListener('click', () => saveHistoryFromCalc(view));

    let rows;
    if (useRec) {
      rows = [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3].map((d) => {
        const b = CORE.calcRecommendedBid({
          bssamt: c.base, aValue: c.aValue, lwltRate: c.floorRate,
          targetAssessmentRate: CORE.round3(Number(c.rate) + d)
        });
        return { rate: CORE.round3(Number(c.rate) + d), amount: b.bidAmount, bidRatio: b.bidRatio, current: Math.abs(d) < 1e-9 };
      });
    } else {
      rows = CORE.rateTable({ base: c.base, rate: c.rate, floorRate: c.floorRate, aValue: c.aValue, rounding: c.rounding });
    }
    $('#calcTable').innerHTML =
      '<thead><tr><th>사정률</th><th>투찰금액</th><th>투찰률</th></tr></thead><tbody>' +
      rows.map((row) =>
        '<tr class="' + (row.current ? 'is-current' : '') + '">' +
          '<td>' + row.rate.toFixed(3) + '%' + (row.current ? ' ●' : '') + '</td>' +
          '<td>' + esc(CORE.formatNumber(row.amount)) + '</td>' +
          '<td>' + row.bidRatio.toFixed(3) + '%</td>' +
        '</tr>').join('') +
      '</tbody>';
    $('#calcTableCard').hidden = false;
  }

  function copyText(text, message) {
    const done = () => toast(message || '복사했습니다.');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      done();
    } catch (e) {
      toast('복사하지 못했습니다. 금액을 길게 눌러 직접 복사해 주세요.');
    }
  }

  function saveHistoryFromCalc(r) {
    const c = ensureCalc();
    if (!r.base) { toast('기초금액을 입력해 주세요.'); return; }
    const entry = {
      id: CORE.uid('h'),
      name: c.name || '(공고명 없음)',
      no: c.no || '',
      agency: c.agency || '',
      base: r.base,
      aValue: r.aValue,
      floorRate: r.floorRate,
      rate: r.rate,
      amount: r.amount,
      bidRatio: r.bidRatio,
      deadline: c.deadline || '',
      status: 'wait',
      resultRate: null,
      resultAmount: null,
      memo: '',
      sourceId: c.sourceId || '',
      savedAt: Date.now()
    };
    db.history.unshift(entry);
    save();
    renderHistory();
    toast('투찰 이력에 저장했습니다. (' + CORE.formatNumber(r.amount) + '원)');
  }

  function sendNoticeToCalc(notice) {
    setCalc({
      name: notice.name || '',
      no: notice.no || '',
      agency: notice.agency || '',
      deadline: notice.deadline || '',
      base: notice.price || 0,
      aValue: notice.aValue || 0,
      rateSource: '',
      sourceId: notice.id
    });
    renderCalcInputs();
    switchTab('calc');
    toast('계산기로 보냈습니다. 사정률을 조정해 보세요.');
  }

  /* ---------------------------------------------------------
     장성군 사정률 분석 (v1.0.8 → v1.1.0 내장 67건 기준 표본·낙찰정보 엑셀)
     --------------------------------------------------------- */
  const AGENCY_NAME = '장성군';
  const AGENCY_DAYS = 28;
  const BUILTIN_AWARDS_INFO = CORE.BUILTIN_JANGSEONG_AWARDS_INFO || { count: 67, label: '2026년 장성군 철콘 실제 개찰 67건 · 2026-12-18 기준' };
  const BUILTIN_AWARDS_LABEL = BUILTIN_AWARDS_INFO.label;

  function fmtRate(v, digits) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return Number(v).toFixed(digits === undefined ? 3 : digits);
  }

  /** 내장 장성군 실제 낙찰 표본 67건 (정규화) — 항상 기준선으로 유지 (v1.1.0) */
  function builtinAwardRecords() {
    return CORE.mergeAgencyRecords(CORE.BUILTIN_JANGSEONG_AWARDS || [], []);
  }

  /** 내장 67건만으로 바로 쓸 수 있는 사정률 분석 결과 (v1.1.0) */
  function builtinAgencyStats() {
    const recs = builtinAwardRecords();
    return {
      ok: true,
      agency: AGENCY_NAME,
      days: AGENCY_DAYS,
      mode: 'builtin',
      source: 'builtin',
      hasBaseline: true,
      baselineCount: recs.length,
      baselineLabel: BUILTIN_AWARDS_LABEL,
      listCount: recs.length,
      records: recs,
      analysis: CORE.analyzeAgencyRates(recs, { maxRecent: 10 }),
      newRecordCount: 0,
      cached: false,
      fetchedAt: null
    };
  }

  /** 현재 표본(업로드·API 포함) + 내장 67건 — G2B 새로 분석·낙찰정보 엑셀 병합의 기준선 */
  function agencyBaselineRecords() {
    const current = (agencyStats && Array.isArray(agencyStats.records)) ? agencyStats.records : [];
    return CORE.mergeAgencyRecords(CORE.BUILTIN_JANGSEONG_AWARDS || [], current);
  }

  /** 어떤 분석 결과든 내장 67건 기준선을 빠짐없이 포함하도록 병합하고 분석을 다시 계산한다 */
  function withBuiltinBaseline(payload) {
    if (!payload || !payload.analysis) return builtinAgencyStats();
    const builtin = builtinAwardRecords();
    const records = Array.isArray(payload.records) ? payload.records : [];
    const builtinKeys = {};
    builtin.forEach((b) => { if (b.noticeNo) builtinKeys[b.noticeNo] = true; });
    const recNorm = records.map((r) => CORE.normalizeAgencyRateRecord(r));
    const extraNew = recNorm.filter((r) => r.valid && r.noticeNo && !builtinKeys[r.noticeNo]).length;
    const combined = CORE.mergeAgencyRecords(builtin, records);
    const already = payload.hasBaseline === true;
    return Object.assign({}, payload, {
      ok: true,
      agency: payload.agency || AGENCY_NAME,
      days: payload.days || AGENCY_DAYS,
      hasBaseline: true,
      baselineCount: (already && payload.baselineCount) ? payload.baselineCount : builtin.length,
      baselineLabel: payload.baselineLabel || BUILTIN_AWARDS_LABEL,
      records: combined,
      analysis: CORE.analyzeAgencyRates(combined, { maxRecent: 10 }),
      newRecordCount: already ? (Number(payload.newRecordCount) || 0) : extraNew
    });
  }

  /** 상태줄을 현재 사정률 결과(내장 기준·G2B 병합·엑셀 병합)에 맞춘다 */
  function syncAgencyStatus() {
    const st = $('#agencyStatus');
    if (!st) return;
    const a = agencyStats && agencyStats.analysis;
    if (!a || !(a.count > 0)) return;
    const warn = agencyStats.aborted ? ' · ⚠️ ' + (agencyStats.abortReason || '일부 중단') : '';
    if (agencyStats.updatedBy === 'api') {
      const n = Number(agencyStats.newRecordCount) || 0;
      if (n > 0) {
        st.textContent = 'G2B 신규 ' + n + '건 병합 · 사정률 확인 ' + a.count + '건 (' + (agencyStats.baselineLabel || BUILTIN_AWARDS_LABEL) + ' + 신규 ' + n + '건) · 추천 사정률 ' + fmtRate(a.recommendedRate) + '%' + warn;
      } else {
        st.textContent = 'G2B 신규 0건 · 장성군 기준 표본 ' + (agencyStats.baselineCount || BUILTIN_AWARDS_INFO.count) + '건 유지 · 사정률 확인 ' + a.count + '건 · 추천 사정률 ' + fmtRate(a.recommendedRate) + '%' + warn;
      }
      st.className = 'hint ok';
      return;
    }
    if (agencyStats.updatedBy === 'excel') {
      st.textContent = '낙찰정보 엑셀 병합 완료 (' + (agencyStats.uploadedFile || '엑셀') + ') · 사정률 확인 ' + a.count + '건 · 추천 사정률 ' + fmtRate(a.recommendedRate) + '%';
      st.className = 'hint ok';
      return;
    }
    st.textContent = '기본 내장 표본 사용 중 · ' + BUILTIN_AWARDS_LABEL + ' · 추천 사정률 ' + fmtRate(a.recommendedRate) + '% — ↻ 새로 분석으로 나라장터 G2B 최신 낙찰과 병합할 수 있습니다.';
    st.className = 'hint';
  }

  /** 저장된 장성군 공고의 raw.dminsttCd · ntceInsttCd · 정확한 기관명을 모아 분석에 넘긴다 (v1.0.9) */
  function agencyHints() {
    try {
      return CORE.collectAgencyHints(db && Array.isArray(db.notices) ? db.notices : [], AGENCY_NAME);
    } catch (e) {
      return { agency: AGENCY_NAME, codes: [], names: [] };
    }
  }

  /** 표본 0건일 때 보여 줄 "실제 시도한 기관명·코드 + API 응답 요약" (v1.0.9 → v1.0.10 반환/일치 건수) */
  function agencyAttemptsSummary(stats) {
    const list = (stats && Array.isArray(stats.attempts)) ? stats.attempts : [];
    let okN = 0, emptyN = 0, nodataN = 0, errorN = 0, calls = 0;
    const parts = list.map((x) => {
      calls += Number(x.calls) || 0;
      if (x.status === 'ok') okN += 1;
      else if (x.status === 'nodata') nodataN += 1;
      else if (x.status === 'error' || x.status === 'aborted') errorN += 1;
      else emptyN += 1;
      const label = String(x.label || x.value || '').trim();
      const div = (Number(x.inqryDiv) === 1) ? '·inqryDiv=1' : '';
      let status = '반환 ' + (Number(x.items) || 0) + '건 중 일치 ' + (Number(x.matched) || 0) + '건';
      if (x.status === 'nodata') status += '·코드03';
      else if (x.status === 'error') status += '·오류';
      else if (x.status === 'aborted') status += '·중단';
      return (label || '(기관 미지정)') + div + ' → ' + status;
    });
    return {
      tried: parts.join(' / '),
      responses: '호출 ' + calls + '회 · 정상 ' + okN + ' · 빈결과 ' + emptyN + ' · 코드03 ' + nodataN + ' · 오류 ' + errorN
    };
  }

  function agencyResultHtml(stats) {
    if (!stats || !stats.analysis) return '';
    const a = stats.analysis;
    const pct = (v) => (v === null || v === undefined || !isFinite(v)) ? '—' : Number(v).toFixed(3) + '%';
    const days = stats.days || AGENCY_DAYS;
    const meta = [];
    if (stats.baselineLabel) {
      // v1.1.0: 내장 67건 기준 표본(＋G2B·엑셀 병합)
      meta.push(stats.baselineLabel);
      if (stats.updatedBy === 'api') {
        meta.push('G2B 신규 ' + (Number(stats.newRecordCount) || 0) + '건 병합');
      } else if (stats.updatedBy === 'excel') {
        meta.push('낙찰정보 엑셀 ' + (Number(stats.uploadedCount) || 0) + '건 병합');
      } else if (Number(stats.newRecordCount) > 0) {
        meta.push('추가 표본 ' + stats.newRecordCount + '건');
      }
      meta.push('사정률 확인 ' + a.count + '건' + (a.excluded ? ' · 제외 ' + a.excluded + '건' : ''));
    } else {
      meta.push('최근 ' + days + '일' + (stats.expanded ? ' (56일 확장)' : ''));
      meta.push('낙찰 ' + (stats.listCount || 0) + '건 중 사정률 확인 ' + a.count + '건' + (a.excluded ? ' · 제외 ' + a.excluded + '건' : ''));
    }
    if (stats.mode && stats.mode.indexOf('fallback') === 0) meta.push('수요기관 제한 없이 장성 검색');
    if (stats.mode && stats.mode.indexOf('openg') === 0) meta.push('개찰결과(개찰완료)에서 장성 검색');
    if (stats.matchedSource && stats.matchedSource.label) meta.push(stats.matchedSource.label);
    if (stats.fetchedAt) {
      const d = new Date(stats.fetchedAt);
      const stamp = String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' +
        String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      meta.push(stamp + ' 조회' + (stats.cached ? ' · 12시간 캐시' : ''));
    }
    if (stats.aborted) meta.push('⚠️ ' + (stats.abortReason || '호출 한도로 일부 중단'));

    if (!a.count) {
      const sum = agencyAttemptsSummary(stats);
      return '<div class="agency-result-inner">' +
        '<p class="agency-empty">최근 ' + days + '일 장성군 공사 낙찰·예비가격 표본을 찾지 못했습니다.' +
          (stats.aborted ? ' (' + esc(stats.abortReason || '호출 한도로 중단') + ')' : '') + '</p>' +
        '<p class="agency-meta">' + meta.join(' · ') + '</p>' +
        (sum.tried ? '<p class="agency-meta agency-attempts">시도: ' + esc(sum.tried) + '</p>' : '') +
        (sum.responses ? '<p class="agency-meta agency-attempts">응답: ' + esc(sum.responses) + '</p>' : '') +
      '</div>';
    }

    const recentRows = (a.recent || []).map((r) =>
      '<tr>' +
        '<td class="agency-name" title="' + esc(r.name) + '">' + esc(r.name) + '</td>' +
        '<td>' + esc(shortDate(r.openDate)) + '</td>' +
        '<td>' + esc(CORE.formatNumber(r.bssamt)) + '</td>' +
        '<td>' + esc(CORE.formatNumber(r.plnprc)) + '</td>' +
        '<td class="is-strong">' + fmtRate(r.assessmentRate) + '%</td>' +
        '<td>' + (r.awardRate !== null && r.awardRate !== undefined ? fmtRate(r.awardRate, 2) + '%' : '—') + '</td>' +
        '<td>' + (r.prtcptCnum !== null && r.prtcptCnum !== undefined ? esc(String(r.prtcptCnum)) : '—') + '</td>' +
      '</tr>').join('');

    return '<div class="agency-result-inner">' +
      '<div class="agency-apply-row">' +
        '<div class="agency-rec">' +
          '<div class="k">추천 사정률 (예정가격 ÷ 기초금액)</div>' +
          '<div class="v" id="agencyRecRate">' + fmtRate(a.recommendedRate) + '<small>%</small></div>' +
          '<div class="sub">사정률 평균 <b>' + pct(a.mean) + '</b> · 중앙값 <b>' + pct(a.median) + '</b> · 표준편차 <b>' + fmtRate(a.stddev) + '%p</b></div>' +
        '</div>' +
        '<button class="btn btn-sm btn-primary" type="button" data-agency-act="apply">계산기에 추천 사정률 적용</button>' +
      '</div>' +
      '<div class="agency-grid">' +
        '<div><span class="k">사정률 범위</span><b>' + fmtRate(a.min) + ' ~ ' + fmtRate(a.max) + '%</b></div>' +
        '<div><span class="k">평균 낙찰률 <em>예정가격 대비</em></span><b>' + pct(a.awardRateMean) + '</b></div>' +
        '<div><span class="k">낙찰률 중앙값</span><b>' + pct(a.awardRateMedian) + '</b></div>' +
        '<div><span class="k">낙찰금액 ÷ 기초금액 평균</span><b>' + pct(a.awardRateBaseMean) + '</b></div>' +
      '</div>' +
      '<div class="table-wrap"><table class="data-table agency-table">' +
        '<thead><tr><th>공고명</th><th>개찰일</th><th>기초금액</th><th>예정가격</th><th>사정률</th><th>낙찰률</th><th>참여</th></tr></thead>' +
        '<tbody>' + recentRows + '</tbody>' +
      '</table></div>' +
      '<p class="agency-meta">' + meta.join(' · ') + '</p>' +
      '<p class="hint">사정률 = 예정가격(plnprc) ÷ 기초금액(bssamt) × 100 · 낙찰률 = 낙찰금액 ÷ 예정가격(sucsfbidRate). 95~105% 밖의 이상값은 제외했습니다.</p>' +
    '</div>';
  }

  function renderAgencyStats() {
    const html = agencyStats ? agencyResultHtml(agencyStats) : '';
    ['#agencyStatsResult', '#calcAgencyStatsResult'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.innerHTML = html;
      el.hidden = !html;
    });
    const rate = agencyStats && agencyStats.analysis && agencyStats.analysis.count > 0 ? agencyStats.analysis.recommendedRate : null;
    ['#agencyBadge', '#calcAgencyBadge'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      if (agencyBusy) { el.textContent = '분석 중…'; el.className = 'pill pill-muted'; }
      else if (rate !== null && rate !== undefined) { el.textContent = '추천 ' + fmtRate(rate) + '%'; el.className = 'pill pill-accent'; }
      else if (agencyStats) { el.textContent = '표본 없음'; el.className = 'pill pill-muted'; }
      else { el.textContent = '미분석'; el.className = 'pill pill-muted'; }
    });
  }

  async function runAgencyStats(force) {
    if (agencyBusy) return null;
    const key = getApiKey();
    if (!key) {
      toast('기본 내장 장성군 표본(' + BUILTIN_AWARDS_LABEL + ')을 쓰고 있습니다. G2B 최신 낙찰을 병합하려면 ServiceKey를 저장해 주세요. (설정 → 나라장터 API)', 4200);
      const input = $('#apiKeyInput');
      if (input) input.focus();
      return null;
    }
    agencyBusy = true;
    renderAgencyStats();
    const st = $('#agencyStatus');
    if (st) { st.textContent = 'G2B 장성군 낙찰현황을 불러와 기준 표본과 병합하는 중…'; st.className = 'hint'; }
    const btns = ['#btnAgencyStats', '#btnCalcAgencyStats', '#btnAgencyStatsRefresh'];
    btns.forEach((s) => { const b = $(s); if (b) b.disabled = true; });
    try {
      const hints = agencyHints();
      const baseRecords = agencyBaselineRecords();
      const res = await API.fetchAgencyAssessmentStats(key, AGENCY_NAME, {
        days: AGENCY_DAYS,
        proxy: getProxy(),
        force: !!force,
        agencyCodes: hints.codes,
        agencyNames: hints.names,
        expandDays: true,
        baseRecords: baseRecords,
        baseLabel: BUILTIN_AWARDS_LABEL,
        onProgress: (p) => {
          const el = $('#agencyStatus');
          if (!el) return;
          if (p.phase === 'list') el.textContent = '장성군 낙찰현황 조회 중… ' + p.index + ' / ' + p.total + '구간' + (p.attempt ? ' · ' + p.attempt : '');
          else if (p.phase === 'detail') el.textContent = '예비가격상세(예정가격·기초금액) 조회 중… ' + p.done + ' / ' + p.total + '건';
        }
      });
      agencyStats = withBuiltinBaseline(Object.assign({}, res, { updatedBy: 'api' }));
      renderAgencyStats();
      syncAgencyStatus();
      const a = agencyStats.analysis || {};
      if (st && a.count > 0) {
        st.textContent = st.textContent + (agencyStats.cached ? ' · 12시간 캐시' : '');
        st.className = 'hint ok';
      } else if (st) {
        const sum = agencyAttemptsSummary(res);
        st.textContent = res.aborted
          ? '⚠️ ' + (res.abortReason || '호출 한도로 조회를 중단했습니다.')
          : '최근 ' + AGENCY_DAYS + '일 장성군 공사 사정률 표본을 찾지 못했습니다. (낙찰 ' + (res.listCount || 0) + '건)' +
            (sum.responses ? ' · ' + sum.responses : '') + (sum.tried ? ' · 시도: ' + sum.tried : '');
        st.className = 'hint' + (res.aborted ? ' error' : '');
      }
      const newCount = Number(agencyStats.newRecordCount) || 0;
      toast(a.count > 0
        ? (newCount > 0
            ? 'G2B 신규 ' + newCount + '건 병합 · 추천 사정률 ' + fmtRate(a.recommendedRate) + '% (표본 ' + a.count + '건)'
            : 'G2B 신규 0건 · 장성군 기준 표본 ' + (agencyStats.baselineCount || BUILTIN_AWARDS_INFO.count) + '건 유지 · 추천 ' + fmtRate(a.recommendedRate) + '%')
        : '장성군 사정률 분석: 표본을 찾지 못했습니다.', 3600);
      return agencyStats;
    } catch (e) {
      console.error(e);
      if (st) { st.textContent = (e && e.message) || '장성군 사정률 분석에 실패했습니다.'; st.className = 'hint error'; }
      toast((e && e.message) || '장성군 사정률 분석에 실패했습니다.', 4200);
      return null;
    } finally {
      agencyBusy = false;
      btns.forEach((s) => { const b = $(s); if (b) b.disabled = false; });
      renderAgencyStats();
      apiReady();
    }
  }

  function currentRecommendedRate() {
    if (agencyStats && agencyStats.analysis && agencyStats.analysis.count > 0 &&
        agencyStats.analysis.recommendedRate !== null && agencyStats.analysis.recommendedRate !== undefined) {
      return agencyStats.analysis.recommendedRate;
    }
    return null;
  }

  async function applyAgencyRateToCalc(opts) {
    let rate = currentRecommendedRate();
    if (rate === null) {
      if (agencyBusy) return false;
      if (!getApiKey()) {
        toast('ServiceKey를 저장한 뒤 📊 장성군 사정률 분석을 실행해 주세요.');
        return false;
      }
      const res = await runAgencyStats(false);
      rate = res && res.analysis && res.analysis.count > 0 ? res.analysis.recommendedRate : null;
      if (rate === null) return false;
    }
    setCalc({ rate: rate, rateSource: 'agency' });
    renderCalcInputs();
    renderCalcResult();
    if (!opts || opts.silent !== true) {
      toast('장성군 추천 사정률 ' + fmtRate(rate) + '%를 적용했습니다. (낙찰하한율 ' + ensureCalc().floorRate + '%)', 3000);
    }
    return true;
  }

  async function sendNoticeToCalcRecommended(notice) {
    let rate = currentRecommendedRate();
    if (rate === null) {
      if (agencyBusy) return;
      if (!getApiKey()) {
        toast('ServiceKey를 저장한 뒤 📊 장성군 사정률 분석을 실행해 주세요.');
        return;
      }
      const res = await runAgencyStats(false);
      rate = res && res.analysis && res.analysis.count > 0 ? res.analysis.recommendedRate : null;
      if (rate === null) {
        toast('장성군 사정률 분석 표본이 없어 추천 사정률을 적용하지 못했습니다.', 3600);
        return;
      }
    }
    const c = ensureCalc();
    setCalc({
      name: notice.name || '',
      no: notice.no || '',
      agency: notice.agency || '',
      deadline: notice.deadline || '',
      base: notice.price || 0,
      aValue: notice.aValue || 0,
      floorRate: c.floorRate || db.settings.floorRate || 87.745,
      rate: rate,
      rateSource: 'agency',
      sourceId: notice.id
    });
    renderCalcInputs();
    switchTab('calc');
    renderCalcResult();
    toast('장성군 추천 사정률 ' + fmtRate(rate) + '%로 산출했습니다.', 3200);
  }

  /* ---------------------------------------------------------
     이력
     --------------------------------------------------------- */
  function historyCard(h) {
    const st = CORE.HISTORY_STATUS_LABEL[h.status] || '대기';
    const pillClass = h.status === 'win' ? 'pill-green' : h.status === 'lose' ? 'pill-red' : 'pill-muted';
    const seg = ['wait', 'win', 'lose'].map((s) =>
      '<button type="button" data-act="hstatus" data-status="' + s + '" class="' + (h.status === s ? 'is-on' : '') + '">' +
      CORE.HISTORY_STATUS_LABEL[s] + '</button>').join('');
    const resultRate = h.resultRate === null || h.resultRate === undefined ? '' : h.resultRate;
    const resultAmount = h.resultAmount ? CORE.formatNumber(h.resultAmount) : '';
    return '<div class="history-item" data-id="' + esc(h.id) + '">' +
      '<div class="history-head">' +
        '<div><div class="history-name">' + esc(h.name) + '</div>' +
        '<div class="history-sub">' + esc([h.no, h.agency].filter(Boolean).join(' · ') || '—') + '</div></div>' +
        '<span class="pill ' + pillClass + '">' + st + '</span>' +
      '</div>' +
      '<div class="history-nums">' +
        '<div><div class="k">기초금액</div><div class="v">' + esc(moneyText(h.base)) + '</div></div>' +
        '<div><div class="k">투찰금액</div><div class="v">' + esc(moneyText(h.amount)) + '</div></div>' +
        '<div><div class="k">사정률</div><div class="v">' + (h.rate ? Number(h.rate).toFixed(3) + '%' : '—') + '</div></div>' +
        '<div><div class="k">투찰률</div><div class="v">' + (h.bidRatio ? Number(h.bidRatio).toFixed(3) + '%' : '—') + '</div></div>' +
      '</div>' +
      '<div class="history-actions">' +
        '<div class="status-seg">' + seg + '</div>' +
        '<span class="history-sub">' + esc(shortDate(h.deadline) || (h.savedAt ? new Date(h.savedAt).toLocaleDateString('ko-KR') : '')) + '</span>' +
      '</div>' +
      '<details class="more" style="margin:10px 0 0">' +
        '<summary>결과 기록' + (h.resultRate || h.resultAmount ? ' ✓' : '') + '</summary>' +
        '<div class="result-form">' +
          '<div class="row2">' +
            '<div><label>실제 사정률(%)</label><input class="input" data-hfield="resultRate" type="number" step="0.001" value="' + esc(resultRate) + '" placeholder="예: 100.213"></div>' +
            '<div><label>1순위 금액(원)</label><input class="input" data-hfield="resultAmount" data-amount="1" type="text" inputmode="numeric" value="' + esc(resultAmount) + '" placeholder="0"></div>' +
          '</div>' +
          '<div><label>메모</label><textarea class="input" data-hfield="memo" rows="2" placeholder="예: 1순위 ○○건설, 12개사 참여">' + esc(h.memo || '') + '</textarea></div>' +
          '<div class="btn-row">' +
            '<button class="btn btn-sm" type="button" data-act="hsave">저장</button>' +
            '<button class="btn btn-sm btn-quiet" type="button" data-act="hcalc">계산기로</button>' +
            '<button class="btn btn-sm btn-danger" type="button" data-act="hdelete">삭제</button>' +
          '</div>' +
        '</div>' +
      '</details>' +
    '</div>';
  }

  function renderHistory() {
    const stats = CORE.historyStats(db.history);
    $('#historyStats').innerHTML =
      '<div class="stat"><div class="k">총 건수</div><div class="v">' + stats.total + '<small></small></div></div>' +
      '<div class="stat"><div class="k">대기</div><div class="v">' + stats.wait + '</div></div>' +
      '<div class="stat"><div class="k">낙찰</div><div class="v" style="color:var(--green)">' + stats.win + '</div></div>' +
      '<div class="stat"><div class="k">평균 사정률</div><div class="v">' + (stats.avgRate ? stats.avgRate.toFixed(3) : '—') + '<small>' + (stats.avgRate ? '%' : '') + '</small></div></div>';

    const list = db.history.filter((h) => historyFilter === 'all' || h.status === historyFilter);
    $('#historyEmpty').hidden = db.history.length > 0;
    $('#historyList').innerHTML = list.map(historyCard).join('');
    updateHeaderSub();
  }

  function saveHistoryItem(item) {
    const rateInput = $('[data-hfield="resultRate"]', item);
    const amountInput = $('[data-hfield="resultAmount"]', item);
    const memoInput = $('[data-hfield="memo"]', item);
    const target = db.history.filter((h) => h.id === item.dataset.id)[0];
    if (!target) return;
    const rate = Number(rateInput.value);
    target.resultRate = rateInput.value === '' || !isFinite(rate) ? null : rate;
    target.resultAmount = CORE.amountFromInput(amountInput.value);
    target.memo = memoInput.value.trim();
    save();
    renderHistory();
    toast('결과를 저장했습니다.');
  }

  function exportHistory() {
    if (!db.history.length) { toast('내보낼 이력이 없습니다.'); return; }
    if (!window.XLSX) { toast('엑셀 라이브러리를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'); return; }
    const header = ['공고명', '공고번호', '발주처', '기초금액', 'A값', '낙찰하한율(%)', '사정률(%)', '투찰금액', '기초금액대비투찰률(%)', '마감일시', '상태', '실제사정률(%)', '1순위금액', '메모', '저장일'];
    const rows = db.history.map((h) => [
      h.name, h.no, h.agency, h.base || '', h.aValue || '', h.floorRate || '', h.rate || '', h.amount || '',
      h.bidRatio ? Number(h.bidRatio).toFixed(3) : '', h.deadline || '',
      CORE.HISTORY_STATUS_LABEL[h.status] || '대기',
      h.resultRate === null || h.resultRate === undefined ? '' : h.resultRate,
      h.resultAmount || '', h.memo || '',
      h.savedAt ? new Date(h.savedAt).toLocaleString('ko-KR') : ''
    ]);
    const ws = window.XLSX.utils.aoa_to_sheet([header].concat(rows));
    ws['!cols'] = header.map((h) => ({ wch: Math.max(10, Math.min(34, String(h).length * 2 + 6)) }));
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '투찰이력');
    const d = new Date();
    const name = '투찰이력_' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.xlsx';
    window.XLSX.writeFile(wb, name);
    toast('엑셀로 내보냈습니다.');
  }

  /* ---------------------------------------------------------
     API
     --------------------------------------------------------- */
  function apiReady() {
    const key = getApiKey();
    const badge = $('#apiBadge');
    if (badge) {
      badge.textContent = key ? '키 연결됨' : '키 미등록';
      badge.className = 'pill ' + (key ? 'pill-green' : 'pill-muted');
    }
    const usage = API.readUsage();
    const usageBadge = $('#apiUsageBadge');
    if (usageBadge) usageBadge.textContent = '오늘 ' + usage.count + '회 호출';
    const status = $('#apiStatus');
    if (status && key && !status.dataset.filled) {
      status.textContent = '키가 저장되어 있습니다. 기간을 고르고 공고를 불러와 보세요.';
      status.className = 'hint';
    }
  }

  function apiStatus(message, cls) {
    const el = $('#apiStatus');
    el.textContent = message;
    el.className = 'hint' + (cls ? ' ' + cls : '');
    // 사용자에게 보여 준 상태 문구가 apiReady() 의 기본 안내로 덮이지 않게 표시해 둔다
    if (el) el.dataset.filled = '1';
  }

  function setApiKey(key) {
    const cred = loadCred();
    cred.serviceKey = key;
    saveCred(cred);
    const input = $('#apiKeyInput');
    const setInput = $('#setApiKey');
    if (input) input.value = '';
    if (setInput) setInput.value = '';
    apiReady();
  }

  async function fetchApiNotices() {
    if (busy) return;
    const key = getApiKey();
    if (!key) {
      toast('ServiceKey를 먼저 저장해 주세요.');
      const input = $('#apiKeyInput');
      if (input) { input.focus(); }
      return;
    }
    const btn = $('#apiFetch');
    busy = true;
    setBusy(btn, true, '불러오는 중…');
    apiStatus('나라장터에서 공사 공고를 불러오는 중입니다…');
    try {
      const wantSolo = $('#apiFilterSolo').checked;
      const wantRgn = $('#apiFilterRgn').checked;
      const res = await API.fetchNotices({
        key: key,
        proxy: getProxy(),
        days: apiDays,
        wantIndustry: wantSolo,
        verifyEligibility: wantSolo,
        wantRegion: wantRgn,
        maxVerify: 60,
        concurrency: 4,
        onProgress: (p) => {
          if (p && p.phase === 'verify') {
            apiStatus('면허·지역 확인 중… ' + p.done + ' / ' + p.total + '건');
          } else if (p) {
            apiStatus('불러오는 중… ' + p.loaded + (p.totalCount ? ' / ' + p.totalCount : '') + '건');
          }
        }
      });
      const mapped = res.items.map(CORE.mapApiNotice).filter((n) => n.name && n.name !== '(공고명 없음)');
      const industryApplied = !!res.industryApplied;
      // '철콘 단독 투찰만'(기본 ON): 면허제한정보·참가가능지역정보로 확인한 soloEligible === true 만 남긴다.
      // 끄면 예전처럼 업종 조건 없이 전체를 보여 준다.
      const filtered = mapped.filter((n) => {
        if (wantSolo && n.soloEligible !== true) return false;
        if (wantRgn && !CORE.noticeRegionMatch(n, 'eligible')) return false;
        return true;
      });
      const notes = [];
      if (wantSolo) {
        notes.push('철콘 단독 가능 ' + (res.verifyEligible || 0) + '건');
        if (res.verifyComplex) notes.push('복합면허 ' + res.verifyComplex + '건');
        if (res.verifyUnknown) notes.push('미확인 ' + res.verifyUnknown + '건');
        if (res.verifySkipped) notes.push('확인 대상 초과 ' + res.verifySkipped + '건');
        if (res.verifyAborted) notes.push('호출 한도로 일부 중단');
        if (!industryApplied) notes.push('업종검색 안 됨 — 받은 공고 전체를 확인');
      }
      if (!res.closeExcluded) notes.push('마감 공고 포함');
      if (res.jangseongAdded > 0) notes.push('장성군 보완 ' + res.jangseongAdded + '건 추가');
      if (res.jangseongError) notes.push('장성군 보완 조회 실패');
      apiStatus('불러왔습니다 · 전체 ' + mapped.length + '건 / ' + (wantSolo ? '철콘 단독 일치 ' : '조건 일치 ') + filtered.length + '건' +
        (notes.length ? ' · ' + notes.join(' · ') : ''), 'ok');
      apiReady();
      showApiPreview(mapped, filtered, res.totalCount || mapped.length, {
        wantSolo: wantSolo, wantRgn: wantRgn, industryApplied: industryApplied, closeExcluded: !!res.closeExcluded,
        jangseongAdded: res.jangseongAdded || 0, jangseongError: res.jangseongError || '',
        verifyEligible: res.verifyEligible || 0, verifyComplex: res.verifyComplex || 0,
        verifyOther: res.verifyOther || 0, verifyUnknown: res.verifyUnknown || 0,
        verifySkipped: res.verifySkipped || 0, verifyAborted: !!res.verifyAborted,
        verifyTotal: res.verifyTotal || 0
      });
    } catch (e) {
      console.error(e);
      apiStatus(e.message || '불러오지 못했습니다.', 'error');
      toast('공고를 불러오지 못했습니다. 설정에서 키·프록시를 확인해 주세요.', 4000);
    } finally {
      busy = false;
      setBusy(btn, false);
    }
  }

  function showApiPreview(all, filtered, totalCount, meta) {
    const m = meta || {};
    const cond = [];
    if (m.wantSolo) cond.push('철콘 단독 투찰');
    if (m.wantRgn) cond.push('장성군 투찰 가능');
    const sample = CORE.sortNoticesJangseongFirst(filtered.length ? filtered : all).slice(0, 6);
    const listHtml = sample.map((n) => {
      const elig = eligibilityLine(n);
      return '<li><span class="k">' + (CORE.isJangseongNotice(n) ? '📍 ' : '') + esc(n.name) +
        (elig ? '<br><small class="pv-elig ' + elig.cls + '">' + esc(elig.text) + '</small>' : '') +
        '</span><span class="v">' + esc(moneyText(n.price)) + '</span></li>';
    }).join('');
    const jangCount = filtered.filter((n) => CORE.isJangseongNotice(n)).length;
    const hint = [];
    if (!all.length) hint.push('조회된 공고가 없습니다. 기간을 늘리거나 마감 포함 여부를 확인해 보세요.');
    if (m.wantSolo) {
      const parts = [];
      if (m.verifyEligible) parts.push('✅ 철콘 단독 ' + m.verifyEligible + '건');
      if (m.verifyComplex) parts.push('⚠️ 복합면허·타업종 ' + m.verifyComplex + '건');
      if (m.verifyOther) parts.push('⛔ 철콘 아님 ' + m.verifyOther + '건');
      if (m.verifyUnknown) parts.push('❔ 미확인 ' + m.verifyUnknown + '건');
      if (parts.length) hint.push('공고별 면허제한·참가가능지역 확인 결과 — ' + parts.join(' · ') + '.');
      if (m.verifySkipped) hint.push('확인 대상(60건)을 넘은 ' + m.verifySkipped + '건은 미확인으로 남겼습니다.');
      if (m.verifyAborted) hint.push('호출 한도·인증 오류로 일부 공고는 확인을 중단했습니다.');
      hint.push('복합면허·미확인 공고는 목록의 ‘복합면허·미확인 포함’ 토글을 켜면 볼 수 있습니다.');
    }
    if (jangCount) hint.push('장성군 공고 ' + jangCount + '건은 목록 맨 위에 고정됩니다.');
    if (m.jangseongAdded) hint.push('업종·지역 조건에서 빠질 수 있는 장성군 공고 ' + m.jangseongAdded + '건을 수요기관으로 한 번 더 찾아 더했습니다.');
    if (m.jangseongError) hint.push('장성군 보완 조회는 실패했지만 위 결과는 정상입니다.');
    if (m.wantSolo && !m.industryApplied) hint.push('나라장터 업종검색이 되지 않아 철콘 조건 없이 받은 공고 전체를 면허확인했습니다.');
    openModal({
      title: '실시간 공고 불러오기',
      body:
        '<ul class="modal-list" style="margin-bottom:12px">' +
          '<li><span class="k">API 전체</span><span class="v">' + totalCount + '건</span></li>' +
          '<li><span class="k">받은 공고</span><span class="v">' + all.length + '건</span></li>' +
          '<li><span class="k">조건 일치' + (cond.length ? '(' + esc(cond.join('·')) + ')' : '') + '</span><span class="v">' + filtered.length + '건</span></li>' +
        '</ul>' +
        (sample.length ? '<p class="modal-note" style="margin-bottom:6px"><b>미리보기</b></p><ul class="modal-list">' + listHtml + '</ul>' : '') +
        (hint.length ? '<p class="modal-note" style="margin-top:8px">' + esc(hint.join(' ')) + '</p>' : ''),
      actions:
        '<button class="btn" type="button" data-close>취소</button>' +
        '<button class="btn" type="button" id="pvAll"' + (all.length ? '' : ' disabled') + '>전체 ' + all.length + '건 추가</button>' +
        '<button class="btn btn-primary" type="button" id="pvFiltered"' + (filtered.length ? '' : ' disabled') + '>' + (m.wantSolo ? '철콘 단독 ' : '조건 일치 ') + filtered.length + '건 추가</button>'
    });
    const add = (list, label) => {
      const res = upsertNotices(list);
      save();
      renderNotices();
      closeModal();
      toast(label + ' — ' + res.added + '건 추가' + (res.updated ? ', ' + res.updated + '건 갱신' : '') + '했습니다.');
    };
    const btnAll = $('#pvAll');
    const btnFiltered = $('#pvFiltered');
    if (btnAll) btnAll.addEventListener('click', () => add(all, '전체'));
    if (btnFiltered) btnFiltered.addEventListener('click', () => add(filtered, '조건 일치'));
  }

  async function lookupBsis(notice) {
    const key = getApiKey();
    if (!key) { toast('ServiceKey를 먼저 저장해 주세요.'); return; }
    toast('기초금액을 조회하는 중…', 1500);
    try {
      const r = await API.fetchBsisAmount({ key: key, proxy: getProxy() }, notice);
      if (r.ok && r.amount) {
        notice.price = r.amount;
        notice.priceType = '기초금액';
        save();
        renderNotices();
        const extra = [];
        if (r.lowRate !== null && r.highRate !== null) extra.push('예비가격범위 ' + r.lowRate + '~' + r.highRate + '%');
        if (r.openDt) extra.push('공개 ' + r.openDt);
        toast('기초금액 ' + CORE.formatWon(r.amount) + (extra.length ? ' · ' + extra.join(' · ') : ''), 3600);
      } else {
        toast(r.error || '기초금액 정보를 찾지 못했습니다.', 3600);
      }
    } catch (e) {
      console.error(e);
      toast(e.message || '기초금액을 조회하지 못했습니다.', 3600);
    } finally {
      apiReady();
    }
  }

  async function lookupResult(notice) {
    const key = getApiKey();
    if (!key) { toast('ServiceKey를 먼저 저장해 주세요.'); return; }
    openModal({
      title: '개찰결과 조회',
      body: '<p class="modal-note">나라장터에서 개찰결과와 낙찰현황을 가져오는 중입니다…</p>'
    });
    try {
      const r = await API.fetchResult({ key: key, proxy: getProxy() }, notice);
      renderResultModal(notice, r);
    } catch (e) {
      console.error(e);
      openModal({
        title: '개찰결과 조회',
        body: '<p class="modal-note" style="color:#d92d20">' + esc(e.message || '조회하지 못했습니다.') + '</p>' +
          '<p class="modal-note" style="margin-top:8px">아직 개찰 전이거나, 낙찰정보서비스 활용신청이 필요할 수 있습니다.</p>',
        actions: '<button class="btn btn-primary" type="button" data-close>확인</button>'
      });
    } finally {
      apiReady();
    }
  }

  function renderResultModal(notice, r) {
    const rows = [];
    if (r.progress) rows.push(['진행상태', esc(r.progress)]);
    if (r.openDt) rows.push(['개찰일시', esc(r.openDt)]);
    if (r.prtcpt !== null) rows.push(['참가업체수', r.prtcpt + '개사']);
    if (r.first) rows.push(['1순위 업체', esc(r.first.name) + (r.first.amount ? ' · <b>' + esc(CORE.formatNumber(r.first.amount)) + '원</b>' : '')]);
    if (r.winCorp) rows.push(['낙찰업체', esc(r.winCorp)]);
    if (r.winAmount) rows.push(['낙찰금액', esc(CORE.formatNumber(r.winAmount)) + '원']);
    if (r.winRate !== null) rows.push(['낙찰률(예정가격 대비)', Number(r.winRate).toFixed(3) + '%']);
    if (r.estimate) rows.push(['예정가격(도출)', esc(CORE.formatNumber(r.estimate)) + '원']);
    if (r.derivedRate) rows.push(['사정률(도출)', '<b>' + Number(r.derivedRate).toFixed(3) + '%</b>']);
    if (r.preparRate) rows.push(['예비가격 평균 사정률', Number(r.preparRate).toFixed(3) + '% (15개 평균)']);

    const listHtml = rows.length
      ? '<ul class="modal-list">' + rows.map((row) => '<li><span class="k">' + row[0] + '</span><span class="v">' + row[1] + '</span></li>').join('') + '</ul>'
      : '<p class="modal-note">개찰 전이거나 결과가 아직 등록되지 않았습니다. 개찰 후 다시 조회해 보세요.</p>';

    const hasHistory = db.history.some((h) => h.no && h.no === notice.no);
    let actions = '<button class="btn" type="button" data-close>닫기</button>';
    if (r.derivedRate) actions += '<button class="btn btn-primary" type="button" id="resToCalc">사정률 계산기에 넣기</button>';
    if (hasHistory && (r.winAmount || r.winCorp)) actions += '<button class="btn" type="button" id="resToHistory">이력에 반영</button>';

    openModal({ title: '개찰결과', body: listHtml + (r.errors && r.errors.length ? '<p class="modal-note" style="margin-top:8px">일부 조회 실패: ' + esc(r.errors.join(' / ')) + '</p>' : ''), actions: actions });

    const toCalc = $('#resToCalc');
    if (toCalc) {
      toCalc.addEventListener('click', () => {
        setCalc({
          name: notice.name, no: notice.no, agency: notice.agency,
          deadline: notice.deadline, base: notice.price || 0, aValue: notice.aValue || 0,
          rate: Math.round(r.derivedRate * 1000) / 1000, rateSource: '', sourceId: notice.id
        });
        renderCalcInputs();
        closeModal();
        switchTab('calc');
        toast('도출된 사정률을 계산기에 넣었습니다.');
      });
    }
    const toHistory = $('#resToHistory');
    if (toHistory) {
      toHistory.addEventListener('click', () => {
        const target = db.history.filter((h) => h.no && h.no === notice.no)[0];
        if (target) {
          target.resultRate = r.derivedRate ? Math.round(r.derivedRate * 1000) / 1000 : target.resultRate;
          target.resultAmount = r.winAmount || (r.first && r.first.amount) || target.resultAmount;
          target.status = r.winCorp ? 'win' : 'lose';
          if (r.winCorp && !target.memo) target.memo = '낙찰 ' + r.winCorp;
          save();
          renderHistory();
          closeModal();
          toast('이력에 개찰결과를 반영했습니다.');
        }
      });
    }
  }

  /* ---------------------------------------------------------
     설정
     --------------------------------------------------------- */
  function renderSettings() {
    const s = db.settings;
    $('#setIndustry').value = s.industry || 'solo';
    $('#setRegion').value = s.region || 'eligible';
    $('#setFloor').value = Number(s.floorRate || 87.745).toFixed(3);
    $('#setRate').value = Number(s.rate || 100).toFixed(3);
    $('#setRounding').value = s.rounding || 'round';
    const cred = loadCred();
    const keyInput = $('#setApiKey');
    keyInput.value = '';
    keyInput.placeholder = cred.serviceKey ? '저장됨 (' + maskKey(cred.serviceKey) + ')' : '공공데이터포털 일반 인증키(Decoding)';
    $('#setProxy').value = cred.proxy || '';
    const bytes = new Blob([localStorage.getItem(STORE_KEY) || '']).size;
    $('#storageInfo').textContent = '공고 ' + db.notices.length + '건 · 이력 ' + db.history.length + '건 · 약 ' + (bytes / 1024).toFixed(1) + 'KB 사용 중';
    $('#appVersion').textContent = 'v' + APP_VERSION;
    apiReady();
  }

  function maskKey(key) {
    const s = String(key || '');
    if (s.length <= 10) return '••••';
    return s.slice(0, 6) + '••••' + s.slice(-4);
  }

  function backupJson() {
    const payload = {
      app: 'bid-assistant',
      version: db.version,
      exportedAt: new Date().toISOString(),
      notices: db.notices,
      history: db.history,
      settings: db.settings
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = '입찰보조_백업_' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast('백업 파일을 저장했습니다. (API 키는 백업에 포함되지 않습니다)');
  }

  async function restoreJson(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data || (!Array.isArray(data.notices) && !Array.isArray(data.history))) {
        toast('이 앱의 백업 파일이 아닙니다.');
        return;
      }
      openModal({
        title: '백업 복원',
        body: '<p class="modal-note">공고 ' + ((data.notices || []).length) + '건, 이력 ' + ((data.history || []).length) + '건으로 <b>지금 데이터를 바꿉니다</b>. 계속할까요?</p>',
        actions: '<button class="btn" type="button" data-close>취소</button><button class="btn btn-primary" type="button" id="okRestore">복원</button>'
      });
      $('#okRestore').addEventListener('click', () => {
        db.notices = data.notices || [];
        db.history = data.history || [];
        db.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
        db.calc = null;
        calc = null;
        save();
        renderAll();
        closeModal();
        toast('복원했습니다.');
      });
    } catch (e) {
      toast('백업 파일을 읽지 못했습니다.');
    }
  }

  function resetAll() {
    openModal({
      title: '데이터 초기화',
      body: '<p class="modal-note">공고 ' + db.notices.length + '건, 투찰 이력 ' + db.history.length + '건이 모두 지워집니다. 되돌릴 수 없습니다.<br>필요하면 먼저 <b>JSON 백업</b>을 받아 두세요. (ServiceKey는 지워지지 않습니다)</p>',
      actions: '<button class="btn" type="button" data-close>취소</button><button class="btn btn-danger" type="button" id="okReset">지우기</button>'
    });
    $('#okReset').addEventListener('click', () => {
      db.notices = [];
      db.history = [];
      db.calc = null;
      calc = null;
      db.settings = Object.assign({}, DEFAULT_SETTINGS);
      save();
      renderAll();
      closeModal();
      toast('초기화했습니다.');
    });
  }

  function proxyHelp() {
    const code =
      'function doGet(e) {\n' +
      '  var url = e.parameter.url;\n' +
      '  if (!url || url.indexOf("https://apis.data.go.kr/1230000/") !== 0) {\n' +
      '    return ContentService.createTextOutput(JSON.stringify({error: "invalid url"}))\n' +
      '      .setMimeType(ContentService.MimeType.JSON);\n' +
      '  }\n' +
      '  var res = UrlFetchApp.fetch(url, {muteHttpExceptions: true});\n' +
      '  return ContentService.createTextOutput(res.getContentText())\n' +
      '    .setMimeType(ContentService.MimeType.JSON);\n' +
      '}';
    openModal({
      title: '프록시 (Apps Script)',
      body:
        '<p class="modal-note" style="margin-bottom:8px">이 주소(GitHub Pages)에서는 apis.data.go.kr 을 <b>직접 호출해도 CORS 문제가 없습니다.</b> 회사 PC·다른 브라우저·사내망에서 막힐 때만 아래 프록시를 쓰세요.</p>' +
        '<ol class="plain-list" style="margin-bottom:10px">' +
          '<li>1. script.google.com → 새 프로젝트</li>' +
          '<li>2. 아래 코드를 붙여넣고 저장</li>' +
          '<li>3. 배포 → 새 배포 → 유형 <b>웹 앱</b> → 실행: 나 / 액세스: 모든 사용자</li>' +
          '<li>4. 배포 URL(...exec)을 설정의 프록시 URL에 붙여넣기</li>' +
        '</ol>' +
        '<pre class="code-box" id="proxyCode">' + esc(code) + '</pre>',
      actions: '<button class="btn" type="button" data-close>닫기</button><button class="btn btn-primary" type="button" id="copyProxy">코드 복사</button>'
    });
    $('#copyProxy').addEventListener('click', () => copyText(code, '프록시 코드를 복사했습니다.'));
  }

  async function testApiConnection() {
    const keyInput = $('#setApiKey');
    const key = (keyInput.value || '').trim() || getApiKey();
    if (!key) { toast('ServiceKey를 입력해 주세요.'); return; }
    const btn = $('#btnTestApi');
    setBusy(btn, true, '테스트 중…');
    try {
      const res = await API.testKey({ key: key, proxy: $('#setProxy').value.trim() || getProxy() });
      if (keyInput.value.trim()) {
        const cred = loadCred();
        cred.serviceKey = keyInput.value.trim();
        saveCred(cred);
        keyInput.value = '';
        keyInput.placeholder = '저장됨 (' + maskKey(key) + ')';
        apiReady();
      }
      toast('연결 성공! 최근 1일 공고 ' + res.totalCount + '건을 확인했습니다.', 3200);
    } catch (e) {
      toast(e.message || '연결에 실패했습니다.', 4200);
    } finally {
      setBusy(btn, false);
      apiReady();
    }
  }

  /* ---------------------------------------------------------
     이벤트 연결
     --------------------------------------------------------- */
  function bindEvents() {
    // 탭
    $$('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    $('#btnRefresh').addEventListener('click', () => window.location.reload());

    // 공고 목록 이벤트 위임
    $('#noticeList').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'more') { renderLimit += 60; renderNotices(); return; }
      const card = btn.closest('.notice');
      const notice = card ? findNotice(card.dataset.id) : null;

      if (act === 'calc' && notice) sendNoticeToCalc(notice);
      if (act === 'reccalc' && notice) sendNoticeToCalcRecommended(notice);
      if (act === 'status' && notice) {
        notice.status = btn.dataset.status;
        save();
        renderNotices();
      }
      if (act === 'edit' && notice) noticeFormModal(notice);
      if (act === 'bsis' && notice) lookupBsis(notice);
      if (act === 'result' && notice) lookupResult(notice);
      if (act === 'delete' && notice) {
        openModal({
          title: '공고 삭제',
          body: '<p class="modal-note">“' + esc(notice.name) + '”을(를) 목록에서 지웁니다.</p>',
          actions: '<button class="btn" type="button" data-close>취소</button><button class="btn btn-danger" type="button" id="okDel">삭제</button>'
        });
        $('#okDel').addEventListener('click', () => {
          db.notices = db.notices.filter((n) => n.id !== notice.id);
          save();
          renderNotices();
          closeModal();
          toast('삭제했습니다.');
        });
      }
    });

    // 필터
    const rerender = () => { renderLimit = 60; syncQuickFilter(); renderNotices(); };
    $('#searchInput').addEventListener('input', (e) => { filters.q = e.target.value; rerender(); });
    $('#filterIndustry').addEventListener('change', (e) => { filters.industry = e.target.value; rerender(); });
    $('#filterRegion').addEventListener('change', (e) => { filters.region = e.target.value; rerender(); });
    $('#filterAmount').addEventListener('change', (e) => { filters.amount = e.target.value; rerender(); });
    $('#filterStatus').addEventListener('change', (e) => { filters.status = e.target.value; rerender(); });
    $('#chipJangseong').addEventListener('click', () => {
      filters.region = filters.region === 'jangseong' ? 'eligible' : 'jangseong';
      $('#filterRegion').value = filters.region;
      rerender();
    });
    $('#chipIncludeComplex').addEventListener('click', () => {
      // '철콘 단독 투찰만'(solo) ↔ '복합면허·미확인 포함'(rc) 전환
      filters.industry = filters.industry === 'rc' ? 'solo' : 'rc';
      $('#filterIndustry').value = filters.industry;
      rerender();
    });
    $('#sortSelect').addEventListener('change', (e) => { sortMode = e.target.value; renderNotices(); });
    $('#btnResetFilter').addEventListener('click', () => {
      filters = { industry: db.settings.industry || 'solo', region: db.settings.region || 'eligible', amount: 'all', status: 'all', q: '' };
      $('#searchInput').value = '';
      $('#filterIndustry').value = filters.industry;
      $('#filterRegion').value = filters.region;
      $('#filterAmount').value = 'all';
      $('#filterStatus').value = 'all';
      rerender();
    });

    // 업로드
    const dz = $('#dropZone');
    const fi = $('#fileInput');
    dz.addEventListener('click', () => fi.click());
    dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
    fi.addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });
    ['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.remove('is-over'); }));
    dz.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });

    $('#btnAddManual').addEventListener('click', () => noticeFormModal(null));
    $('#btnSample').addEventListener('click', loadSample);
    $('#btnClearNotices').addEventListener('click', () => {
      if (!db.notices.length) { toast('지울 공고가 없습니다.'); return; }
      openModal({
        title: '공고 목록 지우기',
        body: '<p class="modal-note">공고 ' + db.notices.length + '건을 모두 지웁니다. 투찰 이력은 그대로 남습니다.</p>',
        actions: '<button class="btn" type="button" data-close>취소</button><button class="btn btn-danger" type="button" id="okClear">지우기</button>'
      });
      $('#okClear').addEventListener('click', () => {
        db.notices = [];
        save();
        renderNotices();
        closeModal();
        toast('공고 목록을 지웠습니다.');
      });
    });

    // API 카드
    $('#apiKeySave').addEventListener('click', () => {
      const v = $('#apiKeyInput').value.trim();
      if (!v) { toast('ServiceKey를 입력해 주세요.'); return; }
      setApiKey(v);
      $('#apiKeyInput').value = '';
      apiStatus('키를 저장했습니다. 이제 공고를 불러올 수 있습니다.', 'ok');
      toast('ServiceKey를 저장했습니다. (이 브라우저에만)');
    });
    $('#apiDays').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      apiDays = Number(btn.dataset.days);
      $$('#apiDays .chip').forEach((b) => b.classList.toggle('is-on', b === btn));
    });
    $('#apiFetch').addEventListener('click', fetchApiNotices);

    // 장성군 사정률 분석 (v1.0.8)
    ['#btnAgencyStats', '#btnCalcAgencyStats'].forEach((sel) => {
      const b = $(sel);
      if (b) b.addEventListener('click', () => runAgencyStats(false));
    });
    $('#btnAgencyStatsRefresh').addEventListener('click', () => runAgencyStats(true));
    $('#btnApplyAgencyRate').addEventListener('click', async () => {
      const ok = await applyAgencyRateToCalc();
      if (ok) renderCalcResult();
    });
    ['#agencyStatsResult', '#calcAgencyStatsResult'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-agency-act="apply"]');
        if (!btn) return;
        const ok = await applyAgencyRateToCalc();
        if (ok && $('#panel-calc').hidden) switchTab('calc');
      });
    });

    // 계산기 입력
    const c = () => ensureCalc();
    $('#calcName').addEventListener('input', (e) => setCalc({ name: e.target.value }, { partial: ['name'] }));
    $('#calcNo').addEventListener('input', (e) => setCalc({ no: e.target.value }, { partial: ['no'] }));
    $('#calcAgency').addEventListener('input', (e) => setCalc({ agency: e.target.value }, { partial: ['agency'] }));
    $('#calcDeadline').addEventListener('change', (e) => setCalc({ deadline: fromLocalInput(e.target.value) }));

    const baseEl = $('#calcBase');
    bindAmountInput(baseEl);
    baseEl.addEventListener('input', () => {
      const v = CORE.amountFromInput(baseEl.value) || 0;
      setCalc({ base: v }, { partial: ['base'] });
    });
    baseEl.addEventListener('blur', () => {
      const v = CORE.amountFromInput(baseEl.value) || 0;
      baseEl.value = v ? CORE.formatNumber(v) : '';
      $('#calcBaseText').textContent = v ? CORE.koreanAmount(v) : '';
    });

    const aEl = $('#calcAValue');
    bindAmountInput(aEl);
    aEl.addEventListener('input', () => {
      const v = CORE.amountFromInput(aEl.value) || 0;
      setCalc({ aValue: v }, { partial: ['aValue'] });
    });
    aEl.addEventListener('blur', () => {
      const v = CORE.amountFromInput(aEl.value) || 0;
      aEl.value = v ? CORE.formatNumber(v) : '';
      $('#calcAText').textContent = v ? CORE.koreanAmount(v) : '';
    });

    $('#calcFloorChips').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      setCalc({ floorRate: Number(btn.dataset.rate) });
    });
    $('#calcFloor').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      if (isFinite(v)) setCalc({ floorRate: v }, { partial: ['floorRate'] });
    });

    const rateEl = $('#calcRate');
    const rateRange = $('#calcRateRange');
    rateEl.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      if (isFinite(v)) {
        rateRange.value = String(Math.min(110, Math.max(90, v)));
        setCalc({ rate: v, rateSource: '' }, { partial: ['rate'] });
      }
    });
    rateRange.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      rateEl.value = v.toFixed(3);
      setCalc({ rate: v, rateSource: '' }, { partial: ['rate'] });
    });
    $('#calcRateChips').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      setCalc({ rate: Number(btn.dataset.rate), rateSource: '' });
    });
    $('#calcRounding').addEventListener('change', (e) => setCalc({ rounding: e.target.value }));

    // 이력
    $('#historyFilter').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      historyFilter = btn.dataset.status;
      $$('#historyFilter .chip').forEach((b) => b.classList.toggle('is-on', b === btn));
      renderHistory();
    });

    $('#historyList').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const item = btn.closest('.history-item');
      if (!item) return;
      const id = item.dataset.id;
      const target = db.history.filter((h) => h.id === id)[0];
      if (!target) return;
      const act = btn.dataset.act;

      if (act === 'hstatus') {
        target.status = btn.dataset.status;
        save();
        renderHistory();
      }
      if (act === 'hsave') saveHistoryItem(item);
      if (act === 'hdelete') {
        openModal({
          title: '이력 삭제',
          body: '<p class="modal-note">“' + esc(target.name) + '” 이력을 지웁니다.</p>',
          actions: '<button class="btn" type="button" data-close>취소</button><button class="btn btn-danger" type="button" id="okHDel">삭제</button>'
        });
        $('#okHDel').addEventListener('click', () => {
          db.history = db.history.filter((h) => h.id !== id);
          save();
          renderHistory();
          closeModal();
          toast('삭제했습니다.');
        });
      }
      if (act === 'hcalc') {
        setCalc({
          name: target.name, no: target.no, agency: target.agency,
          deadline: target.deadline, base: target.base, aValue: target.aValue,
          floorRate: target.floorRate, rate: target.rate, rateSource: ''
        });
        renderCalcInputs();
        switchTab('calc');
      }
    });

    $('#btnExport').addEventListener('click', exportHistory);

    // 설정
    $('#setIndustry').addEventListener('change', (e) => { db.settings.industry = e.target.value; save(); });
    $('#setRegion').addEventListener('change', (e) => { db.settings.region = e.target.value; save(); });
    $('#setFloor').addEventListener('change', (e) => {
      const v = Number(e.target.value);
      if (isFinite(v) && v > 0) { db.settings.floorRate = v; e.target.value = v.toFixed(3); save(); }
    });
    $('#setRate').addEventListener('change', (e) => {
      const v = Number(e.target.value);
      if (isFinite(v) && v > 0) { db.settings.rate = v; e.target.value = v.toFixed(3); save(); }
    });
    $('#setRounding').addEventListener('change', (e) => { db.settings.rounding = e.target.value; save(); });

    $('#setApiKey').addEventListener('change', (e) => {
      const v = e.target.value.trim();
      if (!v) return;
      const cred = loadCred();
      cred.serviceKey = v;
      saveCred(cred);
      e.target.value = '';
      e.target.placeholder = '저장됨 (' + maskKey(v) + ')';
      apiReady();
      toast('ServiceKey를 저장했습니다.');
    });
    $('#setProxy').addEventListener('change', (e) => {
      const cred = loadCred();
      cred.proxy = e.target.value.trim();
      saveCred(cred);
      toast(cred.proxy ? '프록시 URL을 저장했습니다.' : '프록시를 사용하지 않습니다.');
    });
    $('#btnTestApi').addEventListener('click', testApiConnection);
    $('#btnClearApiKey').addEventListener('click', () => {
      saveCred({ serviceKey: '', proxy: loadCred().proxy });
      renderSettings();
      apiStatus('키를 삭제했습니다. 엑셀 업로드와 계산기는 그대로 쓸 수 있습니다.');
      toast('ServiceKey를 삭제했습니다.');
    });
    $('#btnProxyHelp').addEventListener('click', proxyHelp);

    $('#btnBackup').addEventListener('click', backupJson);
    $('#btnRestore').addEventListener('click', () => $('#restoreInput').click());
    $('#restoreInput').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (f) restoreJson(f);
      e.target.value = '';
    });
    $('#btnReset').addEventListener('click', resetAll);

    // 모달 공통
    $('#modalRoot').addEventListener('click', (ev) => {
      if (ev.target === $('#modalRoot') || ev.target.closest('[data-close]')) closeModal();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !$('#modalRoot').hidden) closeModal();
    });
  }

  /* ---------------------------------------------------------
     부팅
     --------------------------------------------------------- */
  function renderAll() {
    $('#filterIndustry').value = filters.industry;
    $('#filterRegion').value = filters.region;
    $('#filterAmount').value = filters.amount;
    $('#filterStatus').value = filters.status;
    renderNotices();
    renderHistory();
    renderCalcInputs();
    renderCalcResult();
    renderSettings();
    renderAgencyStats();
    apiReady();
  }

  function init() {
    db = loadDb();
    filters = { industry: db.settings.industry || 'solo', region: db.settings.region || 'eligible', amount: 'all', status: 'all', q: '' };
    ensureCalc();
    // v1.1.0: 캐시(API·업로드)가 없거나 표본이 비면 내장 67건이 바로 활성 상태가 된다
    try {
      const hit = API.readAgencyStats(AGENCY_NAME, AGENCY_DAYS);
      if (hit && hit.payload && hit.payload.analysis && Number(hit.payload.analysis.count) > 0) {
        agencyStats = withBuiltinBaseline(Object.assign({}, hit.payload, { cached: hit.fresh }));
      } else {
        agencyStats = builtinAgencyStats();
      }
    } catch (e) {
      agencyStats = builtinAgencyStats();
    }
    bindEvents();
    renderAll();
    syncAgencyStatus();
    const tab = (db.ui && db.ui.tab) || 'notices';
    switchTab(tab === 'calc' || tab === 'history' || tab === 'settings' ? tab : 'notices');
    const cred = loadCred();
    if (cred.serviceKey) $('#apiStatus').textContent = '키가 저장되어 있습니다. 기간을 고르고 공고를 불러와 보세요.';
    $('#apiKeyInput').placeholder = cred.serviceKey ? '저장된 키 사용 중 (' + maskKey(cred.serviceKey) + ')' : 'ServiceKey (Decoding 키)';
    if (['1', '3', '7'].indexOf(String(apiDays)) >= 0) {
      $$('#apiDays .chip').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.days) === apiDays));
    }
    registerServiceWorker();
  }

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; });

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              toast('새 버전이 준비되었습니다. 앱을 다시 열면 적용됩니다.', 3000);
            }
          });
        });
      }).catch((e) => console.warn('서비스워커 등록 실패', e));
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
