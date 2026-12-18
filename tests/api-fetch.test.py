"""app-api.js fetchNotices 동작 검증 (가짜 fetch 로 응답을 흉내낸다)

- 업종 후보가 모두 0건이면 업종 없이 재조회하는지
- 업종 후보가 결과를 주면 그 후보로 페이지를 끝까지 받는지
- PPSSrch02 오퍼레이션과 파라미터(bidClseExcpYn, indstrytyNm)가 실제 URL에 실리는지
"""
import json
import sys
from py_mini_racer import MiniRacer

ctx = MiniRacer()

prelude = r"""
var __logs = [];
var console = { log: function (m) { __logs.push(String(m)); }, error: function (m) { __logs.push(String(m)); }, warn: function () {} };
var __store = {};
var localStorage = {
  getItem: function (k) { return __store[k] === undefined ? null : __store[k]; },
  setItem: function (k, v) { __store[k] = String(v); },
  removeItem: function (k) { delete __store[k]; }
};
function URLSearchParams(init) {
  var items = [];
  this.set = function (k, v) {
    for (var i = 0; i < items.length; i++) { if (items[i][0] === k) { items[i][1] = String(v); return; } }
    items.push([k, String(v)]);
  };
  this.get = function (k) { for (var i = 0; i < items.length; i++) { if (items[i][0] === k) return items[i][1]; } return null; };
  this.toString = function () {
    return items.map(function (p) {
      return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]).replace(/%20/g, '+');
    }).join('&');
  };
}
function AbortController() { this.signal = {}; this.abort = function () {}; }
function setTimeout(fn) { if (typeof fn === 'function') fn(); return 0; }
function clearTimeout() {}

var __calls = [];
var __route = function () { return null; };
function __setRoute(fn) { __route = fn; }
function fetch(url, opts) {
  __calls.push(decodeURIComponent(url));
  var r = __route(decodeURIComponent(url)) || {};
  var body = r.body === undefined
    ? '{"response":{"header":{"resultCode":"00","resultMsg":"NORMAL SERVICE."},"body":{"items":"","totalCount":0,"pageNo":1,"numOfRows":500}}}'
    : r.body;
  return Promise.resolve({ status: r.status || 200, text: function () { return Promise.resolve(body); } });
}
function __reset() { __calls = []; }
function __callList() { return JSON.stringify(__calls); }
"""

ctx.eval(prelude)
ctx.eval(open('bid-assistant/app-core.js', encoding='utf-8').read())
ctx.eval(open('bid-assistant/app-api.js', encoding='utf-8').read())

FAIL = []


def check(name, cond, extra=''):
    print(('ok   ' if cond else 'FAIL ') + name + ('' if cond else ' — ' + str(extra)))
    if not cond:
        FAIL.append(name)


def run(route_js, options_js):
    """route_js: function(url){...} 소스, options_js: fetchNotices 인자 소스"""
    ctx.eval('__reset(); __setRoute(' + route_js + '); __result = null; __error = null;')
    ctx.eval(
        'NaraApi.fetchNotices(' + options_js + ').then(function (r) { __result = r; })'
        '.catch(function (e) { __error = String(e && e.message || e); });'
    )
    for _ in range(50):
        raw = ctx.eval('__result === null && __error === null')
        if not raw:
            break
        ctx.eval('0;')  # 마이크로태스크 한 번 더 돌리기
    return (
        json.loads(ctx.eval('JSON.stringify(__result)')),
        ctx.eval('__error'),
        json.loads(ctx.eval('__callList()')),
    )


def run_agency(route_js, call_js):
    """run() 과 같지만 fetchAgencyAssessmentStats 를 호출한다"""
    ctx.eval('__reset(); __setRoute(' + route_js + '); __result = null; __error = null;')
    ctx.eval(
        'NaraApi.fetchAgencyAssessmentStats(' + call_js + ').then(function (r) { __result = r; })'
        '.catch(function (e) { __error = String(e && e.message || e); });'
    )
    for _ in range(500):
        raw = ctx.eval('__result === null && __error === null')
        if not raw:
            break
        ctx.eval('0;')
    return (
        json.loads(ctx.eval('JSON.stringify(__result)')),
        ctx.eval('__error'),
        json.loads(ctx.eval('__callList()')),
    )


def body(items, total):
    payload = {
        'response': {
            'header': {'resultCode': '00', 'resultMsg': 'NORMAL SERVICE.'},
            'body': {'items': {'item': items} if items else '', 'totalCount': total, 'pageNo': 1, 'numOfRows': 500},
        }
    }
    return json.dumps(payload, ensure_ascii=False)


ITEM_A = {'bidNtceNo': 'R26BK01911993', 'bidNtceOrd': '000', 'bidNtceNm': '덕진초 특별교실 증축공사',
          'mainCnsttyNm': '건축공사업', 'cnstrtsiteRgnNm': '전남광주', 'presmptPrce': '422810910',
          'bidClseDt': '2026-12-23 10:00:00', 'opengDt': '2026-12-23 13:10:00'}
ITEM_B = {'bidNtceNo': 'R26BK01903974', 'bidNtceOrd': '000', 'bidNtceNm': '국도19호선 모아(상) 곡선반경축소 개선공사',
          'mainCnsttyNm': '토목공사업', 'cnstrtsiteRgnNm': '전남광주', 'presmptPrce': '224857000',
          'bidClseDt': '2026-12-21 10:00:00'}

# 1) 업종 후보가 모두 0건 → 업종 없이(마감제외) 재조회 후 그 결과 사용
route_all_empty_industry = r"""
function (url) {
  if (url.indexOf('indstrytyNm=') >= 0) {
    return { body: '{"response":{"header":{"resultCode":"00"},"body":{"items":"","totalCount":0}}}' };
  }
  if (url.indexOf('bidClseExcpYn=Y') >= 0) {
    return { body: %s };
  }
  return null;
}
""" % json.dumps(body([ITEM_A, ITEM_B], 2), ensure_ascii=False)

res, err, calls = run(route_all_empty_industry, "{key:'KEY', days:7, wantIndustry:true, numOfRows:500}")
check('업종 후보 0건이면 업종 없이 재조회', err is None and res and len(res['items']) == 2, (err, res and len(res['items'])))
check('업종 검색 미적용으로 표시', res and res['industryApplied'] is False and res['mode'] == 'all-open', res and res['mode'])
check('모든 호출이 PPSSrch02', calls and all('getBidPblancListInfoCnstwkPPSSrch02' in c for c in calls), calls[:2])
check('업종 후보 3개를 차례로 시도', sum(1 for c in calls if 'indstrytyNm=' in c) == 3, [c[:160] for c in calls])
check('첫 후보는 철근ㆍ콘크리트공사업 + 마감제외', 'indstrytyNm=철근ㆍ콘크리트공사업' in calls[0] and 'bidClseExcpYn=Y' in calls[0], calls[0])
check('Cnstwk02 는 더 이상 부르지 않음', not any('getBidPblancListInfoCnstwk02' in c for c in calls), [c for c in calls if 'Cnstwk02' in c])

# 2) 첫 업종 후보가 결과를 주면 그대로 사용 (클라이언트 재필터 없이)
route_industry_ok = r"""
function (url) {
  if (url.indexOf('indstrytyNm=철근ㆍ콘크리트공사업') >= 0) {
    return { body: %s };
  }
  return { body: '{"response":{"header":{"resultCode":"00"},"body":{"items":"","totalCount":0}}}' };
}
""" % json.dumps(body([ITEM_A], 1), ensure_ascii=False)

res2, err2, calls2 = run(route_industry_ok, "{key:'KEY', days:3, wantIndustry:true, numOfRows:500}")
check('업종 후보가 결과를 주면 채택', err2 is None and res2 and len(res2['items']) == 1, (err2,))
check('업종 검색 적용으로 표시', res2 and res2['industryApplied'] is True and res2['mode'] == 'industry', res2 and res2['mode'])
check('업종 후보를 채택하면 메인 조회는 1회만(보완 조회 별도)', len(calls2) == 2 and 'dminsttNm=' not in calls2[0], [c[:120] for c in calls2])

# 3) 파라미터 오류(코드 10, XML) 응답도 방어적으로 다음 후보로 넘어감
xml_err = '<?xml version="1.0" encoding="UTF-8"?><OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>잘못된 요청 파라미터</returnAuthMsg><returnReasonCode>10</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>'
route_err_then_ok = r"""
function (url) {
  if (url.indexOf('indstrytyNm=') >= 0) { return { body: %s }; }
  return { body: %s };
}
""" % (json.dumps(xml_err, ensure_ascii=False), json.dumps(body([ITEM_B], 1), ensure_ascii=False))

res3, err3, calls3 = run(route_err_then_ok, "{key:'KEY', days:7, wantIndustry:true, numOfRows:500}")
check('업종 파라미터 오류 시에도 결과를 받음', err3 is None and res3 and len(res3['items']) == 1, (err3, res3 and res3['items']))
check('업종 미적용으로 표시', res3 and res3['industryApplied'] is False, res3 and res3['industryApplied'])

# 4) 기간은 7일을 넘지 않게
res4, err4, calls4 = run(route_industry_ok, "{key:'KEY', days:30, wantIndustry:false, numOfRows:500}")
check('조회기간 7일 제한', 'inqryBgnDt=' in calls4[0], calls4[0][:300])
import re
m = re.search(r'inqryBgnDt=(\d{12})', calls4[0]), re.search(r'inqryEndDt=(\d{12})', calls4[0])
span_days = None
if m[0] and m[1]:
    from datetime import datetime
    a = datetime.strptime(m[0].group(1), '%Y%m%d%H%M')
    b = datetime.strptime(m[1].group(1), '%Y%m%d%H%M')
    span_days = (b - a).total_seconds() / 86400
check('기간 7일 초과 요청이 7일로 줄어듦', span_days is not None and 6.9 <= span_days <= 7.1, span_days)

# 5) 페이지네이션: 서버가 요청보다 적게(400행) 줘도 totalCount(1200) 만큼 받는다
route_pages = r"""
function (url) {
  var m = /pageNo=(\d+)/.exec(url);
  var p = m ? Number(m[1]) : 1;
  if (p > 3) { return { body: '%s' }; }
  var items = [];
  for (var i = 0; i < 400; i++) {
    items.push({ bidNtceNo: 'R' + p + '_' + i, bidNtceOrd: '000', bidNtceNm: '공고 ' + p + '-' + i, mainCnsttyNm: '건축공사업', cnstrtsiteRgnNm: '전남광주', presmptPrce: '1000000' });
  }
  return { body: JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: items }, totalCount: 1200, pageNo: p, numOfRows: 500 } } }) };
}
""" % json.dumps(body([], 1200), ensure_ascii=False)

res5, err5, calls5 = run(route_pages, "{key:'KEY', days:7, wantIndustry:true, numOfRows:500}")
main_calls5 = [c for c in calls5 if 'dminsttNm=' not in c]
check('totalCount 만큼 페이지를 넘겨 받는다', err5 is None and res5 and len(res5['items']) == 1200, (err5, res5 and len(res5['items'])))
check('메인 조회는 필요한 만큼만 호출(3회)', len(main_calls5) == 3, len(main_calls5))
check('페이지마다 같은 조건 유지', all('getBidPblancListInfoCnstwkPPSSrch02' in c and 'indstrytyNm=' in c for c in main_calls5), [c[:120] for c in main_calls5])

# 6) 장성군 보완 조회: 수요기관(dminsttNm=장성군)으로 한 번 더 받아 중복 없이 병합
ITEM_C = {'bidNtceNo': 'R26BK01920001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 북하면 농로 정비공사',
          'dminsttNm': '장성군', 'mainCnsttyNm': '토목공사업', 'cnstrtsiteRgnNm': '전남광주', 'presmptPrce': '180000000',
          'bidClseDt': '2026-12-24 10:00:00'}

route_jangseong = r"""
function (url) {
  if (url.indexOf('dminsttNm=') >= 0) {
    return { body: %s };
  }
  return { body: %s };
}
""" % (json.dumps(body([ITEM_A, ITEM_C], 2), ensure_ascii=False),
        json.dumps(body([ITEM_A], 1), ensure_ascii=False))

res6, err6, calls6 = run(route_jangseong, "{key:'KEY', days:7, wantIndustry:true, numOfRows:500}")
check('장성군 보완 조회를 별도로 1회 호출', err6 is None and any('dminsttNm=장성군' in c for c in calls6), [c[:160] for c in calls6])
check('장성군 보완 호출도 PPSSrch02 + 마감제외', any('dminsttNm=장성군' in c and 'getBidPblancListInfoCnstwkPPSSrch02' in c and 'bidClseExcpYn=Y' in c for c in calls6), [c for c in calls6 if 'dminsttNm=' in c])
check('보완 조회 결과를 중복 없이 병합', res6 and len(res6['items']) == 2, res6 and [i.get('bidNtceNo') for i in res6['items']])
check('이미 받은 공고는 한 번만', res6 and sum(1 for i in res6['items'] if i.get('bidNtceNo') == ITEM_A['bidNtceNo']) == 1, res6 and res6['items'])
check('보완으로 더해진 건수 보고', res6 and res6['jangseongAdded'] == 1 and res6['jangseongCount'] == 2, res6 and (res6['jangseongAdded'], res6['jangseongCount']))
main_call6 = [c for c in calls6 if 'dminsttNm=' not in c][0]
jang_call6 = [c for c in calls6 if 'dminsttNm=' in c][0]
mb = re.search(r'inqryBgnDt=(\d{12})', main_call6)
jb = re.search(r'inqryBgnDt=(\d{12})', jang_call6)
check('보완 조회는 메인과 같은 기간으로 요청', bool(mb and jb and mb.group(1) == jb.group(1)), (mb and mb.group(1), jb and jb.group(1)))

# 7) 보완 조회가 실패해도 메인 결과는 그대로
route_jangseong_error = r"""
function (url) {
  if (url.indexOf('dminsttNm=') >= 0) { return { body: %s }; }
  return { body: %s };
}
""" % (json.dumps(xml_err, ensure_ascii=False), json.dumps(body([ITEM_A, ITEM_B], 2), ensure_ascii=False))

res7, err7, calls7 = run(route_jangseong_error, "{key:'KEY', days:7, wantIndustry:true, numOfRows:500}")
check('장성군 보완 실패해도 메인 결과 유지', err7 is None and res7 and len(res7['items']) == 2, (err7, res7 and len(res7['items'])))
check('보완 실패는 오류 메시지로만 남김', res7 and bool(res7['jangseongError']) and res7['jangseongAdded'] == 0, res7 and res7['jangseongError'])

# 8) 메인 조회가 0건이어도 장성군 보완 결과가 있으면 보여 준다
route_main_empty = r"""
function (url) {
  if (url.indexOf('dminsttNm=') >= 0) { return { body: %s }; }
  return { body: '{"response":{"header":{"resultCode":"00"},"body":{"items":"","totalCount":0}}}' };
}
""" % json.dumps(body([ITEM_C], 1), ensure_ascii=False)

res8, err8, calls8 = run(route_main_empty, "{key:'KEY', days:7, wantIndustry:true, numOfRows:500}")
check('메인 0건이어도 장성군 공고는 살린다', err8 is None and res8 and len(res8['items']) == 1 and res8['mode'] == 'jangseong', (err8, res8 and (len(res8['items']), res8['mode'])))

# 9) 장성군 보완 조회도 페이지 끝까지 받아 오는지 (보완 전용 응답)
route_jangseong_pages = r"""
function (url) {
  if (url.indexOf('dminsttNm=') < 0) {
    return { body: %s };
  }
  var m = /pageNo=(\d+)/.exec(url);
  var p = m ? Number(m[1]) : 1;
  if (p > 2) { return { body: '{"response":{"header":{"resultCode":"00"},"body":{"items":"","totalCount":600}}}' }; }
  var items = [];
  for (var i = 0; i < 400; i++) {
    items.push({ bidNtceNo: 'J' + p + '_' + i, bidNtceOrd: '000', bidNtceNm: '장성 공고 ' + p + '-' + i });
  }
  return { body: JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: items }, totalCount: 600, pageNo: p, numOfRows: 500 } } }) };
}
""" % json.dumps(body([ITEM_A], 1), ensure_ascii=False)

res9, err9, calls9 = run(route_jangseong_pages, "{key:'KEY', days:7, wantIndustry:true, numOfRows:500}")
jang_calls9 = [c for c in calls9 if 'dminsttNm=' in c]
check('장성군 보완도 totalCount 만큼(넘을 때까지) 받는다', err9 is None and res9 and len(res9['items']) == 801, (err9, res9 and len(res9['items'])))
check('보완 페이지네이션 호출 2회', len(jang_calls9) == 2, len(jang_calls9))
check('보완 페이지도 같은 조건 유지', all('dminsttNm=장성군' in c and 'bidClseExcpYn=Y' in c for c in jang_calls9), [c[:200] for c in jang_calls9])

print()

# ============================================================================
# v1.0.7 — 2단계 면허제한(LicenseLimit02)·참가가능지역(PrtcptPsblRgn02) 확인
# ============================================================================

EMPTY_BODY_JSON = '{"response":{"header":{"resultCode":"00"},"body":{"items":"","totalCount":0}}}'

# 10) verifyEligibility:true — 지역 통과 후보만 LicenseLimit02/PrtcptPsblRgn02 호출, 결과를 붙임
V_ITEM_A = {'bidNtceNo': 'R26BK09000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 농로 정비공사',
            'mainCnsttyNm': '철근ㆍ콘크리트공사업', 'cnstrtsiteRgnNm': '전남광주', 'presmptPrce': '180000000',
            'bidClseDt': '2026-12-30 10:00:00'}
V_ITEM_B = {'bidNtceNo': 'R26BK09000002', 'bidNtceOrd': '000', 'bidNtceNm': '국도19호선 개선공사',
            'mainCnsttyNm': '토목공사업', 'cnstrtsiteRgnNm': '전남광주', 'presmptPrce': '224857000',
            'bidClseDt': '2026-12-30 10:00:00'}
V_ITEM_C = {'bidNtceNo': 'R26BK09000003', 'bidNtceOrd': '000', 'bidNtceNm': '부산 항만 보수공사',
            'mainCnsttyNm': '철근ㆍ콘크리트공사업', 'cnstrtsiteRgnNm': '부산광역시', 'presmptPrce': '95000000',
            'bidClseDt': '2026-12-30 10:00:00'}

V_LIC_A = [{'bidNtceNo': 'R26BK09000001', 'bidNtceOrd': '000', 'lmtGrpNo': '1', 'lmtSno': '1',
            'lcnsLmtNm': '철근ㆍ콘크리트공사업/4994', 'permsnIndstrytyList': '', 'indstrytyMfrcFldList': ''}]
V_LIC_B = [{'bidNtceNo': 'R26BK09000002', 'bidNtceOrd': '000', 'lmtGrpNo': '1', 'lmtSno': '1',
            'lcnsLmtNm': '토목공사업/0001', 'permsnIndstrytyList': '', 'indstrytyMfrcFldList': ''},
           {'bidNtceNo': 'R26BK09000002', 'bidNtceOrd': '000', 'lmtGrpNo': '1', 'lmtSno': '2',
            'lcnsLmtNm': '철근ㆍ콘크리트공사업/4994', 'permsnIndstrytyList': '', 'indstrytyMfrcFldList': ''}]
V_RGN_A = [{'lmtSno': '1', 'prtcptPsblRgnNm': '전라남도'}]
V_RGN_B = [{'lmtSno': '1', 'prtcptPsblRgnNm': '부산광역시'}]

route_verify = r"""
function (url) {
  if (url.indexOf('getBidPblancListInfoLicenseLimit02') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK09000001') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK09000002') >= 0) return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('getBidPblancListInfoPrtcptPsblRgn02') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK09000001') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK09000002') >= 0) return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('dminsttNm=') >= 0) return { body: '%s' };
  return { body: %s };
}
""" % (json.dumps(body(V_LIC_A, 1), ensure_ascii=False), json.dumps(body(V_LIC_B, 2), ensure_ascii=False),
        EMPTY_BODY_JSON, json.dumps(body(V_RGN_A, 1), ensure_ascii=False), json.dumps(body(V_RGN_B, 1), ensure_ascii=False),
        EMPTY_BODY_JSON, EMPTY_BODY_JSON, json.dumps(body([V_ITEM_A, V_ITEM_B, V_ITEM_C], 3), ensure_ascii=False))

res10, err10, calls10 = run(route_verify, "{key:'KEY', days:3, wantIndustry:true, verifyEligibility:true, wantRegion:true, numOfRows:500, concurrency:2}")
lic_calls10 = [c for c in calls10 if 'getBidPblancListInfoLicenseLimit02' in c]
rgn_calls10 = [c for c in calls10 if 'getBidPblancListInfoPrtcptPsblRgn02' in c]
check('2단계: 후보 공고마다 LicenseLimit02 호출', err10 is None and len(lic_calls10) == 2, (err10, len(lic_calls10)))
check('2단계: LicenseLimit02 는 inqryDiv=2 + bidNtceNo + bidNtceOrd', bool(lic_calls10) and all('inqryDiv=2' in c and 'bidNtceNo=' in c and 'bidNtceOrd=000' in c for c in lic_calls10), lic_calls10[:1])
check('2단계: PrtcptPsblRgn02 도 같은 형식으로 호출', bool(rgn_calls10) and len(rgn_calls10) == 2 and all('inqryDiv=2' in c and 'bidNtceOrd=000' in c for c in rgn_calls10), rgn_calls10[:1])
check('2단계: 지역(광주·전남) 아닌 후보는 호출하지 않음', not any('R26BK09000003' in c for c in lic_calls10 + rgn_calls10), [c[:160] for c in lic_calls10])
items10 = {i['bidNtceNo']: i for i in res10['items']} if res10 else {}
check('2단계: 철콘 단독 공고 → soloEligible true / eligible', bool(items10) and items10['R26BK09000001'].get('soloEligible') is True and items10['R26BK09000001'].get('soloStatus') == 'eligible', items10.get('R26BK09000001'))
check('2단계: 면허 요약·지역 정보를 붙임(전라남도 → jangseongOk true)', bool(items10) and '철근ㆍ콘크리트공사업' in (items10['R26BK09000001'].get('licenseSummary') or '') and items10['R26BK09000001'].get('regionOk') is True and items10['R26BK09000001'].get('regionSummary') == '전라남도' and items10['R26BK09000001'].get('jangseongOk') is True, items10.get('R26BK09000001'))
check('2단계: 같은 그룹 복합면허 공고 → soloEligible false / complex', bool(items10) and items10['R26BK09000002'].get('soloEligible') is False and items10['R26BK09000002'].get('soloStatus') == 'complex', items10.get('R26BK09000002'))
check('2단계: 참가가능지역 불일치 → regionOk false·jangseongOk false', bool(items10) and items10['R26BK09000002'].get('regionOk') is False and items10['R26BK09000002'].get('regionSummary') == '부산광역시' and items10['R26BK09000002'].get('jangseongOk') is False, items10.get('R26BK09000002'))
check('2단계: 확인하지 않은 공고는 unknown', bool(items10) and items10['R26BK09000003'].get('soloStatus') == 'unknown' and items10['R26BK09000003'].get('soloEligible') is None, items10.get('R26BK09000003'))
check('2단계: 결과 요약(eligible/complex) 반환', res10 and res10.get('verifyApplied') is True and res10.get('verifyTotal') == 2 and res10.get('verifyEligible') == 1 and res10.get('verifyComplex') == 1 and res10.get('verifyAborted') is False, res10 and (res10.get('verifyTotal'), res10.get('verifyEligible'), res10.get('verifyComplex')))

# 11) 캐시: 같은 공고를 다시 불러오면 LicenseLimit02/PrtcptPsblRgn02 를 재호출하지 않는다
res11, err11, calls11 = run(route_verify, "{key:'KEY', days:3, wantIndustry:true, verifyEligibility:true, wantRegion:true, numOfRows:500, concurrency:2}")
lic_calls11 = [c for c in calls11 if 'getBidPblancListInfoLicenseLimit02' in c or 'getBidPblancListInfoPrtcptPsblRgn02' in c]
items11 = {i['bidNtceNo']: i for i in res11['items']} if res11 else {}
check('캐시: 재조회 때 면허·지역 API 를 다시 부르지 않음', err11 is None and len(lic_calls11) == 0, (err11, len(lic_calls11)))
check('캐시: 저장된 결과로 판별을 복원', bool(items11) and items11['R26BK09000001'].get('soloEligible') is True and items11['R26BK09000002'].get('soloStatus') == 'complex' and res11.get('verifyCached') == 2, items11.get('R26BK09000001'))

# 12) 확인 대상 상한(maxVerify) + 우선순위(장성군 → 철콘 → 마감임박)
M_ITEMS = [
    {'bidNtceNo': 'R26BK09000011', 'bidNtceOrd': '000', 'bidNtceNm': '전남 비철콘 공고', 'mainCnsttyNm': '토목공사업', 'cnstrtsiteRgnNm': '전라남도', 'bidClseDt': '2026-12-29 10:00:00'},
    {'bidNtceNo': 'R26BK09000012', 'bidNtceOrd': '000', 'bidNtceNm': '광주 철콘 공고', 'mainCnsttyNm': '철근ㆍ콘크리트공사업', 'cnstrtsiteRgnNm': '광주광역시', 'bidClseDt': '2026-12-29 10:00:00'},
    {'bidNtceNo': 'R26BK09000013', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 소규모 공사', 'dminsttNm': '장성군', 'mainCnsttyNm': '건축공사업', 'cnstrtsiteRgnNm': '전라남도 장성군', 'bidClseDt': '2026-12-29 10:00:00'}
]
M_LIC = [{'lmtGrpNo': '1', 'lmtSno': '1', 'lcnsLmtNm': '철근ㆍ콘크리트공사업/4994', 'permsnIndstrytyList': '', 'indstrytyMfrcFldList': ''}]
M_RGN = [{'lmtSno': '1', 'prtcptPsblRgnNm': '전국'}]
route_max = r"""
function (url) {
  if (url.indexOf('getBidPblancListInfoLicenseLimit02') >= 0) return { body: %s };
  if (url.indexOf('getBidPblancListInfoPrtcptPsblRgn02') >= 0) return { body: %s };
  if (url.indexOf('dminsttNm=') >= 0) return { body: '%s' };
  return { body: %s };
}
""" % (json.dumps(body(M_LIC, 1), ensure_ascii=False), json.dumps(body(M_RGN, 1), ensure_ascii=False),
        EMPTY_BODY_JSON, json.dumps(body(M_ITEMS, 3), ensure_ascii=False))
res12, err12, calls12 = run(route_max, "{key:'KEY', days:3, wantIndustry:true, verifyEligibility:true, wantRegion:true, maxVerify:1, concurrency:2, numOfRows:500}")
lic_calls12 = [c for c in calls12 if 'getBidPblancListInfoLicenseLimit02' in c]
check('상한: maxVerify 만큼만 확인(1건)', err12 is None and len(lic_calls12) == 1, (err12, len(lic_calls12)))
check('상한: 장성군 공고를 우선 확인', len(lic_calls12) == 1 and 'R26BK09000013' in lic_calls12[0], lic_calls12[:1])
check('상한: 남은 후보는 verifySkipped 로 보고', res12 and res12.get('verifyTotal') == 1 and res12.get('verifySkipped') == 2, res12 and (res12.get('verifyTotal'), res12.get('verifySkipped')))

# 13) 호출 한도(코드 22) 오류 시 남은 확인을 중단하고 items 는 그대로 반환
T_ITEMS = [
    {'bidNtceNo': 'R26BK09000021', 'bidNtceOrd': '000', 'bidNtceNm': '전남 공고 1', 'mainCnsttyNm': '철근ㆍ콘크리트공사업', 'cnstrtsiteRgnNm': '전라남도', 'bidClseDt': '2026-12-29 10:00:00'},
    {'bidNtceNo': 'R26BK09000022', 'bidNtceOrd': '000', 'bidNtceNm': '전남 공고 2', 'mainCnsttyNm': '철근ㆍ콘크리트공사업', 'cnstrtsiteRgnNm': '전라남도', 'bidClseDt': '2026-12-30 10:00:00'}
]
json_limit = json.dumps({'response': {'header': {'resultCode': '22', 'resultMsg': '요청 제한을 초과했습니다.'}, 'body': {'items': '', 'totalCount': 0}}}, ensure_ascii=False)
route_limit = r"""
function (url) {
  if (url.indexOf('getBidPblancListInfoLicenseLimit02') >= 0) return { body: %s };
  if (url.indexOf('getBidPblancListInfoPrtcptPsblRgn02') >= 0) return { body: '%s' };
  if (url.indexOf('dminsttNm=') >= 0) return { body: '%s' };
  return { body: %s };
}
""" % (json.dumps(json_limit, ensure_ascii=False), EMPTY_BODY_JSON, EMPTY_BODY_JSON, json.dumps(body(T_ITEMS, 2), ensure_ascii=False))
res13, err13, calls13 = run(route_limit, "{key:'KEY', days:3, wantIndustry:true, verifyEligibility:true, wantRegion:true, maxVerify:5, concurrency:1, numOfRows:500}")
lic_calls13 = [c for c in calls13 if 'getBidPblancListInfoLicenseLimit02' in c]
rgn_calls13 = [c for c in calls13 if 'getBidPblancListInfoPrtcptPsblRgn02' in c]
check('한도: 코드22 를 만나면 예외 없이 items 반환', err13 is None and res13 and len(res13['items']) == 2, (err13, res13 and len(res13['items'])))
check('한도: 남은 공고 확인을 중단(호출 1회)', len(lic_calls13) == 1 and len(rgn_calls13) == 0, (len(lic_calls13), len(rgn_calls13)))
check('한도: verifyAborted true · 공고는 unknown', res13 and res13.get('verifyAborted') is True and all(i.get('soloStatus') == 'unknown' and i.get('soloEligible') is None for i in res13['items']), res13 and [i.get('soloStatus') for i in res13['items']])

# 14) HTTP 429 도 호출 한도 오류로 중단
H_ITEM = {'bidNtceNo': 'R26BK09000031', 'bidNtceOrd': '000', 'bidNtceNm': '전남 공고 429', 'mainCnsttyNm': '철근ㆍ콘크리트공사업', 'cnstrtsiteRgnNm': '전라남도', 'bidClseDt': '2026-12-29 10:00:00'}
route_429 = r"""
function (url) {
  if (url.indexOf('getBidPblancListInfoLicenseLimit02') >= 0) return { status: 429, body: '' };
  if (url.indexOf('getBidPblancListInfoPrtcptPsblRgn02') >= 0) return { body: '%s' };
  if (url.indexOf('dminsttNm=') >= 0) return { body: '%s' };
  return { body: %s };
}
""" % (EMPTY_BODY_JSON, EMPTY_BODY_JSON, json.dumps(body([H_ITEM], 1), ensure_ascii=False))
res14, err14, calls14 = run(route_429, "{key:'KEY', days:3, wantIndustry:true, verifyEligibility:true, wantRegion:true, maxVerify:5, concurrency:1, numOfRows:500}")
check('429: HTTP 429 를 만나면 예외 없이 중단', err14 is None and res14 and res14.get('verifyAborted') is True and res14['items'][0].get('soloStatus') == 'unknown', (err14, res14 and res14.get('verifyAborted')))

# 15) LicenseLimit02 응답이 비면(면허 정보 없음) soloStatus unknown, 참가가능지역은 반영
U_ITEM = {'bidNtceNo': 'R26BK09000041', 'bidNtceOrd': '000', 'bidNtceNm': '전남 공고 미확인', 'mainCnsttyNm': '토목공사업', 'cnstrtsiteRgnNm': '전라남도', 'bidClseDt': '2026-12-29 10:00:00'}
U_RGN = [{'lmtSno': '1', 'prtcptPsblRgnNm': '전국'}]
route_unknown = r"""
function (url) {
  if (url.indexOf('getBidPblancListInfoLicenseLimit02') >= 0) return { body: '%s' };
  if (url.indexOf('getBidPblancListInfoPrtcptPsblRgn02') >= 0) return { body: %s };
  if (url.indexOf('dminsttNm=') >= 0) return { body: '%s' };
  return { body: %s };
}
""" % (EMPTY_BODY_JSON, json.dumps(body(U_RGN, 1), ensure_ascii=False), EMPTY_BODY_JSON, json.dumps(body([U_ITEM], 1), ensure_ascii=False))
res15, err15, calls15 = run(route_unknown, "{key:'KEY', days:3, wantIndustry:true, verifyEligibility:true, wantRegion:true, maxVerify:5, concurrency:1, numOfRows:500}")
check('미확인: 면허 정보가 없으면 soloStatus unknown', err15 is None and res15 and res15['items'][0].get('soloStatus') == 'unknown' and res15['items'][0].get('soloEligible') is None, (err15, res15 and res15['items'][0].get('soloStatus')))
check('미확인: 참가가능지역(전국)은 반영', bool(res15) and res15['items'][0].get('regionOk') is True and res15['items'][0].get('regionSummary') == '전국', res15 and res15['items'][0].get('regionSummary'))
check('미확인: verifyUnknown 1건으로 보고', bool(res15) and res15.get('verifyUnknown') == 1 and res15.get('verifyEligible') == 0, res15 and res15.get('verifyUnknown'))

# ============================================================================
# v1.0.8 — 발주처(장성군) 사정률·낙찰률 분석 fetchAgencyAssessmentStats
# ============================================================================
import re
from datetime import datetime

ctx.eval('NaraApi.clearAgencyStatsCache();')

AG_NOW = "'2026-12-18T20:30:00'"
NO_DATA_JSON = '{"response":{"header":{"resultCode":"03","resultMsg":"NOPE"}}}'

AW_1 = [
    {'bidNtceNo': 'R26BK88000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 삼계면 농로 정비공사',
     'dminsttNm': '장성군', 'sucsfbidAmt': '88100000', 'sucsfbidRate': '88.1',
     'rlOpengDt': '2026-12-16 11:00:00', 'prtcptCnum': '12'},
    {'bidNtceNo': 'R26BK88000002', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 황룡면 배수로 보수공사',
     'dminsttNm': '전남광주통합특별시 장성군', 'sucsfbidAmt': '175920000', 'sucsfbidRate': '87.9',
     'rlOpengDt': '2026-12-15 11:00:00', 'prtcptCnum': '8'},
    {'bidNtceNo': 'R26BK99990009', 'bidNtceOrd': '000', 'bidNtceNm': '나주시 다른기관 공사',
     'dminsttNm': '나주시', 'sucsfbidAmt': '100000000', 'sucsfbidRate': '88.0',
     'rlOpengDt': '2026-12-16 10:00:00', 'prtcptCnum': '5'},
]
AW_2 = [
    {'bidNtceNo': 'R26BK88000003', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 북이면 교량 보수공사',
     'dminsttNm': '장성군', 'sucsfbidAmt': '132840000', 'sucsfbidRate': '88.3',
     'rlOpengDt': '2026-12-08 11:00:00', 'prtcptCnum': '15'},
    # 구간 경계에 걸쳐 같은 공고가 두 번 내려와도 한 번만 센다
    {'bidNtceNo': 'R26BK88000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 삼계면 농로 정비공사',
     'dminsttNm': '장성군', 'sucsfbidAmt': '88100000', 'sucsfbidRate': '88.1',
     'rlOpengDt': '2026-12-16 11:00:00', 'prtcptCnum': '12'},
]


def prepar_rows(no, pln, bss):
    return [{'bidNtceNo': no, 'bidNtceOrd': '000', 'bidNtceNm': '예비가격',
             'plnprc': str(pln), 'bssamt': str(bss), 'bsisPlnprc': str(bss),
             'totRsrvtnPrceNum': '15', 'compnoRsrvtnPrceSno': str(i), 'drwtYn': 'N'}
            for i in range(1, 16)]


ROUTE_AGENCY = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (bgn === '202612112030') return { body: %s };
    if (bgn === '202612042030') return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK88000001') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK88000002') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK88000003') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return null;
}
""" % (
    json.dumps(body(AW_1, 3), ensure_ascii=False),
    json.dumps(body(AW_2, 2), ensure_ascii=False),
    NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK88000001', 100100000, 100000000), 15), ensure_ascii=False),
    json.dumps(body(prepar_rows('R26BK88000002', 200200000, 200000000), 15), ensure_ascii=False),
    json.dumps(body(prepar_rows('R26BK88000003', 150450000, 150000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
)


def span_minutes(url):
    b = re.search(r'inqryBgnDt=(\d{12})', url).group(1)
    e = re.search(r'inqryEndDt=(\d{12})', url).group(1)
    f = '%Y%m%d%H%M'
    return int((datetime.strptime(e, f) - datetime.strptime(b, f)).total_seconds() // 60)


def qparam(url, name):
    m = re.search(r'[?&]' + re.escape(name) + r'=([^&]*)', url)
    return m.group(1).replace('+', ' ') if m else None


# 20) 28일 = 7일×4구간 조회 → 장성군 필터 → 예비가격상세(plnprc/bssamt) 조인 → 분석
res20, err20, calls20 = run_agency(ROUTE_AGENCY, "'KEY', '장성군', {now: " + AG_NOW + "}")
list20 = [c for c in calls20 if 'getScsbidListSttusCnstwkPPSSrch' in c]
det20 = [c for c in calls20 if 'getOpengResultListInfoCnstwkPreparPcDetail' in c]
check('v1.0.8: 장성군 사정률 분석 성공', err20 is None and res20 and res20.get('ok') is True, err20)
check('v1.0.8: 낙찰현황(PPSSrch)을 7일×4구간으로 조회', len(list20) == 4 and all('getScsbidListSttusCnstwkPPSSrch' in c for c in list20), len(list20))
check('v1.0.9: 코드 없으면 공식 명칭 전남광주통합특별시 장성군부터 inqryDiv=2·as/ScsbidInfoService 로 4구간 조회',
      all('inqryDiv=2' in c and qparam(c, 'dminsttNm') == '전남광주통합특별시 장성군' and 'as/ScsbidInfoService' in c for c in list20), [c[:200] for c in list20[:1]])
check('v1.0.9: 첫 시도에서 찾으면 다른 명칭은 시도하지 않는다(attempts 1개·dminsttNm 폴백 없음)',
      bool(res20) and len(res20.get('attempts', [])) == 1 and res20['attempts'][0].get('kind') == 'name' and res20.get('mode') == 'search-name',
      res20 and (res20.get('mode'), len(res20.get('attempts', []))))
spans20 = [span_minutes(c) for c in list20]
check('v1.0.8: 각 구간은 7일(정확히 7×24h)', len(spans20) == 4 and all(s == 7 * 24 * 60 for s in spans20), spans20)
bg20 = [re.search(r'inqryBgnDt=(\d{12})', c).group(1) for c in list20]
ed20 = [re.search(r'inqryEndDt=(\d{12})', c).group(1) for c in list20]
check('v1.0.8: 4구간이 최근 28일을 빈틈·겹침 없이 나눔',
      bg20 == ['202612112030', '202612042030', '202611272030', '202611202030'] and
      ed20 == ['202612182030', '202612112030', '202612042030', '202611272030'], (bg20, ed20))
check('v1.0.8: 타 기관(나주시) 낙찰은 제외하고 중복 공고는 한 번만',
      bool(res20) and res20.get('listCount') == 3 and
      [r['noticeNo'] for r in res20['records']] == ['R26BK88000001', 'R26BK88000002', 'R26BK88000003'],
      res20 and [r['noticeNo'] for r in res20['records']])
check('v1.0.8: 예비가격상세는 장성군 낙찰 건마다 1회(inqryDiv=2·bidNtceNo)',
      len(det20) == 3 and all('inqryDiv=2' in c and 'bidNtceNo=R26BK88' in c for c in det20) and
      not any('R26BK99990009' in c for c in det20), [c[:160] for c in det20])
a20 = res20 and res20.get('analysis')
check('v1.0.8: 사정률 분석 count=3, mean=100.167, median=100.1, 범위 100.1~100.3, 추천=100.117',
      bool(a20) and a20['count'] == 3 and a20['mean'] == 100.167 and a20['median'] == 100.1 and
      a20['min'] == 100.1 and a20['max'] == 100.3 and a20['recommendedRate'] == 100.117,
      a20 and (a20['count'], a20['mean'], a20['median'], a20['recommendedRate']))
check('v1.0.8: 낙찰률 평균·중앙값(예정가격 대비)',
      bool(a20) and a20['awardRateMean'] == 88.1 and a20['awardRateMedian'] == 88.1,
      a20 and (a20['awardRateMean'], a20['awardRateMedian']))
check('v1.0.8: 최근 개찰 내역(최신순·기초금액·예정가격·사정률·낙찰률·참여업체수)',
      bool(a20) and [r['noticeNo'] for r in a20['recent']] == ['R26BK88000001', 'R26BK88000002', 'R26BK88000003'] and
      a20['recent'][0]['bssamt'] == 100000000 and a20['recent'][0]['plnprc'] == 100100000 and
      a20['recent'][0]['assessmentRate'] == 100.1 and a20['recent'][0]['awardRate'] == 88.1 and
      a20['recent'][0]['prtcptCnum'] == 12, a20 and a20['recent'][:1])
check('v1.0.8: detailCount=3·detailTargets=3', bool(res20) and res20.get('detailCount') == 3 and res20.get('detailTargets') == 3,
      res20 and (res20.get('detailCount'), res20.get('detailTargets')))
check('v1.0.8: agencyNameMatches 는 광역명칭이 붙어도 장성군을 잡는다',
      ctx.eval("NaraApi.agencyNameMatches('전남광주통합특별시 장성군', '장성군')") is True and
      ctx.eval("NaraApi.agencyNameMatches('장성군', '장성군')") is True and
      ctx.eval("NaraApi.agencyNameMatches('나주시', '장성군')") is False)

# 21) 12시간 캐시(bidassistant.agencyStats.v2)
res21, err21, calls21 = run_agency(ROUTE_AGENCY, "'KEY', '장성군', {now: " + AG_NOW + "}")
check('v1.0.8 캐시: 12시간 안 재호출은 API 0회 + cached:true', err21 is None and res21 and res21.get('cached') is True and len(calls21) == 0, (err21, len(calls21)))
check('v1.0.8 캐시: 저장된 분석값 유지', bool(res21) and res21['analysis']['recommendedRate'] == 100.117, res21 and res21['analysis']['recommendedRate'])
cache_raw = json.loads(ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')") or '{}')
check('v1.0.9 캐시: 예전 v1 캐시 키(bidassistant.agencyStats.v1)는 남아 있지 않다', ctx.eval("localStorage.getItem('bidassistant.agencyStats.v1')") is None)
check('v1.0.9 캐시: localStorage 키 bidassistant.agencyStats.v2 / 장성군|28 (v1 키는 제거)',
      '장성군|28' in cache_raw and bool(cache_raw['장성군|28'].get('at')) and
      bool(cache_raw['장성군|28'].get('payload', {}).get('analysis')), list(cache_raw.keys()))
res21f, err21f, calls21f = run_agency(ROUTE_AGENCY, "'KEY', '장성군', {now: " + AG_NOW + ", force: true}")
check('v1.0.8 캐시: force:true 는 새로 조회(cached:false)',
      err21f is None and res21f and res21f.get('cached') is False and
      len([c for c in calls21f if 'getScsbidListSttusCnstwkPPSSrch' in c]) == 4, (err21f, len(calls21f)))
# 12시간이 지난 캐시는 다시 조회한다
ctx.eval("(function(){ var m = JSON.parse(localStorage.getItem('bidassistant.agencyStats.v2')); m['장성군|28'].at = Date.now() - 13*3600*1000; localStorage.setItem('bidassistant.agencyStats.v2', JSON.stringify(m)); })()")
res21e, err21e, calls21e = run_agency(ROUTE_AGENCY, "'KEY', '장성군', {now: " + AG_NOW + "}")
check('v1.0.8 캐시: 12시간 지나면 다시 조회(cached:false)',
      err21e is None and res21e and res21e.get('cached') is False and
      len([c for c in calls21e if 'getScsbidListSttusCnstwkPPSSrch' in c]) == 4, (err21e, len(calls21e)))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 22) maxDetails 상한 — 최신 개찰 순으로 상한만큼만 예비가격상세 조회
MX_AW = [
    {'bidNtceNo': 'R26BK77000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 1', 'dminsttNm': '장성군', 'sucsfbidRate': '88', 'rlOpengDt': '2026-12-13 11:00:00', 'prtcptCnum': '4'},
    {'bidNtceNo': 'R26BK77000002', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 2', 'dminsttNm': '장성군', 'sucsfbidRate': '88', 'rlOpengDt': '2026-12-14 11:00:00', 'prtcptCnum': '4'},
    {'bidNtceNo': 'R26BK77000003', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 3', 'dminsttNm': '장성군', 'sucsfbidRate': '88', 'rlOpengDt': '2026-12-15 11:00:00', 'prtcptCnum': '4'},
    {'bidNtceNo': 'R26BK77000004', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 4', 'dminsttNm': '장성군', 'sucsfbidRate': '88', 'rlOpengDt': '2026-12-16 11:00:00', 'prtcptCnum': '4'},
    {'bidNtceNo': 'R26BK77000005', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 5', 'dminsttNm': '장성군', 'sucsfbidRate': '88', 'rlOpengDt': '2026-12-17 11:00:00', 'prtcptCnum': '4'},
]
ROUTE_MAXD = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (bgn === '202612112030') return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) return { body: %s };
  return null;
}
""" % (json.dumps(body(MX_AW, 5), ensure_ascii=False), NO_DATA_JSON,
       json.dumps(body(prepar_rows('X', 100000000, 100000000), 15), ensure_ascii=False))
res22, err22, calls22 = run_agency(ROUTE_MAXD, "'KEY', '장성군', {now: " + AG_NOW + ", maxDetails: 2, concurrency: 1}")
det22 = [c for c in calls22 if 'getOpengResultListInfoCnstwkPreparPcDetail' in c]
check('v1.0.8 상한: maxDetails=2 만큼만 예비가격상세 조회', err22 is None and len(det22) == 2, (err22, len(det22)))
check('v1.0.8 상한: 최신 개찰 순(12-17 → 12-16)으로 고른다',
      len(det22) == 2 and 'R26BK77000005' in det22[0] and 'R26BK77000004' in det22[1], [c[:130] for c in det22])
check('v1.0.8 상한: detailTargets=2, listCount=5', bool(res22) and res22.get('listCount') == 5 and res22.get('detailTargets') == 2, res22 and (res22.get('listCount'), res22.get('detailTargets')))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 23) 예비가격상세 조회 중 HTTP 429 → 남은 조회를 중단하고 부분 결과
P_AW = [
    {'bidNtceNo': 'R26BK66000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 A', 'dminsttNm': '장성군', 'sucsfbidRate': '88.1', 'rlOpengDt': '2026-12-16 11:00:00', 'prtcptCnum': '10'},
    {'bidNtceNo': 'R26BK66000002', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 B', 'dminsttNm': '장성군', 'sucsfbidRate': '87.9', 'rlOpengDt': '2026-12-15 11:00:00', 'prtcptCnum': '9'},
]
ROUTE_429_DETAIL = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (bgn === '202612112030') return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK66000001') >= 0) return { body: %s };
    return { status: 429, body: '' };
  }
  return null;
}
""" % (json.dumps(body(P_AW, 2), ensure_ascii=False), NO_DATA_JSON,
       json.dumps(body(prepar_rows('R26BK66000001', 100100000, 100000000), 15), ensure_ascii=False))
res23, err23, calls23 = run_agency(ROUTE_429_DETAIL, "'KEY', '장성군', {now: " + AG_NOW + ", concurrency: 1}")
a23 = res23 and res23.get('analysis')
check('v1.0.8 429(상세): 예외 없이 부분 결과(aborted:true) 반환', err23 is None and res23 and res23.get('ok') is True and res23.get('aborted') is True, (err23, res23 and res23.get('aborted')))
check('v1.0.8 429(상세): 성공한 1건만 분석에 반영(count=1·추천 100.1)', bool(a23) and a23['count'] == 1 and a23['recommendedRate'] == 100.1 and res23.get('detailCount') == 1, a23 and (a23['count'], a23['recommendedRate']))
check('v1.0.8 429(상세): 429 난 공고 이후로는 호출하지 않는다', len([c for c in calls23 if 'PreparPcDetail' in c]) == 2, len([c for c in calls23 if 'PreparPcDetail' in c]))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 24) 낙찰현황 목록 조회 중 HTTP 429 → 남은 구간·예비가격 조회 중단
ROUTE_429_LIST = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (bgn === '202612112030') return { body: %s };
    return { status: 429, body: '' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    return { body: %s };
  }
  return null;
}
""" % (json.dumps(body(P_AW[:1], 1), ensure_ascii=False),
       json.dumps(body(prepar_rows('R26BK66000001', 100100000, 100000000), 15), ensure_ascii=False))
res24, err24, calls24 = run_agency(ROUTE_429_LIST, "'KEY', '장성군', {now: " + AG_NOW + "}")
check('v1.0.8 429(목록): 부분 결과 반환(aborted:true·listCount=1)', err24 is None and res24 and res24.get('ok') is True and res24.get('aborted') is True and res24.get('listCount') == 1, (err24, res24 and res24.get('aborted')))
check('v1.0.8 429(목록): 구간 조회 2회에서 멈추고 예비가격은 부르지 않는다',
      len([c for c in calls24 if 'getScsbidListSttusCnstwkPPSSrch' in c]) == 2 and
      len([c for c in calls24 if 'PreparPcDetail' in c]) == 0, [c[:120] for c in calls24])
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 25) 모든 조회가 코드 03(조회 결과 없음) → 방어 체인을 끝까지 돌고 오류 없이 빈 분석
ROUTE_NODATA = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) return { body: '%s' };
  return null;
}
""" % NO_DATA_JSON
res25, err25, calls25 = run_agency(ROUTE_NODATA, "'KEY', '장성군', {now: " + AG_NOW + ", expandDays: false}")
a25 = res25 and res25.get('analysis')
check('v1.0.9 빈 결과: 코드 03 은 오류가 아니라 표본 없음', err25 is None and res25 and res25.get('ok') is True and res25.get('listCount') == 0 and bool(a25) and a25['count'] == 0 and a25['recommendedRate'] is None, (err25, res25 and res25.get('listCount')))
pp25 = [c for c in calls25 if 'getScsbidListSttusCnstwkPPSSrch' in c]
fb25 = [c for c in calls25 if '/getScsbidListSttusCnstwk?' in c]
og25 = [c for c in calls25 if 'getOpengResultListInfoCnstwkPPSSrch' in c]
check('v1.0.10 빈 결과: PPSSrch inqryDiv=2 12회(명칭3×4구간) + inqryDiv=1 12회(명칭3×4구간) = 24회',
      len(pp25) == 24 and
      [qparam(c, 'dminsttNm') for c in pp25 if qparam(c, 'inqryDiv') == '2'][::4] == ['전남광주통합특별시 장성군', '전라남도 장성군', '장성군'] and
      [qparam(c, 'dminsttNm') for c in pp25 if qparam(c, 'inqryDiv') == '1'][::4] == ['전남광주통합특별시 장성군', '전라남도 장성군', '장성군'] and
      pp25[:12] == [c for c in pp25 if qparam(c, 'inqryDiv') == '2'] and
      pp25[12:] == [c for c in pp25 if qparam(c, 'inqryDiv') == '1'],
      [qparam(c, 'dminsttNm') + '/' + qparam(c, 'inqryDiv') for c in pp25[::4]])
check('v1.0.10 빈 결과: getScsbidListSttusCnstwk 는 inqryDiv=1 로 14일 2구간 + 첫 구간이 0건이라 inqryDiv=2 확인 1회(같은 구간)',
      len(fb25) == 3 and
      qparam(fb25[0], 'inqryDiv') == '1' and qparam(fb25[1], 'inqryDiv') == '2' and qparam(fb25[2], 'inqryDiv') == '1' and
      qparam(fb25[0], 'inqryBgnDt') == qparam(fb25[1], 'inqryBgnDt') == '202612112030' and
      all(qparam(c, 'dminsttNm') is None and qparam(c, 'dminsttCd') is None and qparam(c, 'numOfRows') == '500' for c in fb25) and
      sorted(span_minutes(c) for c in fb25) == [7 * 24 * 60, 7 * 24 * 60, 7 * 24 * 60],
      [c[:200] for c in fb25])
check('v1.0.10 빈 결과: 개찰결과 PPSSrch 폴백은 inqryDiv=2 12회 + inqryDiv=1 12회(명칭3×4구간) = 24회',
      len(og25) == 24 and
      [qparam(c, 'dminsttNm') for c in og25 if qparam(c, 'inqryDiv') == '2'][::4] == ['전남광주통합특별시 장성군', '전라남도 장성군', '장성군'] and
      [qparam(c, 'dminsttNm') for c in og25 if qparam(c, 'inqryDiv') == '1'][::4] == ['전남광주통합특별시 장성군', '전라남도 장성군', '장성군'],
      len(og25))
check('v1.0.10 빈 결과: 예비가격 호출 없음·시도 기록 13개(명칭3+div1명칭3+fallback+개찰결과6) 남김',
      len([c for c in calls25 if 'PreparPcDetail' in c]) == 0 and bool(res25) and len(res25.get('attempts', [])) == 13 and res25.get('mode') == 'empty' and
      [a.get('op') for a in res25.get('attempts', [])].count('getOpengResultListInfoCnstwkPPSSrch') == 6,
      res25 and (len(res25.get('attempts', [])), res25.get('mode')))
check('v1.0.9 빈 결과: 표본 0건은 캐시하지 않는다', ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')") in (None, '{}'),
      ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')"))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 26) 예비가격상세가 비어 있는 건은 제외되고 나머지로 분석
ROUTE_NOPREPAR = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (bgn === '202612112030') return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK55000001') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return null;
}
""" % (
    json.dumps(body([
        {'bidNtceNo': 'R26BK55000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 1', 'dminsttNm': '장성군', 'sucsfbidRate': '88.0', 'sucsfbidAmt': '88100000', 'rlOpengDt': '2026-12-16 11:00:00'},
        {'bidNtceNo': 'R26BK55000002', 'bidNtceOrd': '000', 'bidNtceNm': '장성 공사 2', 'dminsttNm': '장성군', 'sucsfbidRate': '88.0', 'sucsfbidAmt': '88000000', 'rlOpengDt': '2026-12-15 11:00:00'},
    ], 2), ensure_ascii=False),
    NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK55000001', 100100000, 100000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
)
res26, err26, calls26 = run_agency(ROUTE_NOPREPAR, "'KEY', '장성군', {now: " + AG_NOW + "}")
a26 = res26 and res26.get('analysis')
check('v1.0.8 예비가격 없음: 상세가 빈 건은 제외(count=1, excluded=1)', err26 is None and bool(a26) and a26['count'] == 1 and a26['excluded'] == 1, (err26, a26 and (a26['count'], a26['excluded'])))
check('v1.0.8 예비가격 없음: 분석 성공·오류로 세지 않음(detailErrors=0)', bool(res26) and res26.get('detailErrors') == 0 and res26.get('detailCount') == 1, res26 and (res26.get('detailErrors'), res26.get('detailCount')))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 27) 코드 30(등록되지 않은 키) → 명확한 오류
json_keyerr = json.dumps({'response': {'header': {'resultCode': '30', 'resultMsg': 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR'}, 'body': {'items': '', 'totalCount': 0}}}, ensure_ascii=False)
ROUTE_KEYERR = r"""
function (url) { return { body: %s }; }
""" % json.dumps(json_keyerr, ensure_ascii=False)
res27, err27, calls27 = run_agency(ROUTE_KEYERR, "'KEY', '장성군', {now: " + AG_NOW + "}")
check('v1.0.8 잘못된 키: 결과 없이 ServiceKey 오류를 던진다', res27 is None and err27 and ('ServiceKey' in err27 or '등록되지 않은' in err27), (res27, err27))
ctx.eval('NaraApi.clearAgencyStatsCache();')


# ============================================================================
# v1.0.9 — 수요기관코드·명칭 폴백 체인, 0건 캐시 미저장, 56일 확장
# ============================================================================
ctx.eval('NaraApi.clearAgencyStatsCache();')

CD_AW = [
    {'bidNtceNo': 'R26BK44000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 남면 녹진리 마산마을 옹벽 설치공사',
     'dminsttCd': '4680000', 'dminsttNm': '전남광주통합특별시 장성군',
     'sucsfbidAmt': '88100000', 'sucsfbidRate': '88.1',
     'rlOpengDt': '2026-12-17 11:00:00', 'prtcptCnum': '12'},
]

# 28) dminsttCd(수요기관코드)를 우선 조회하고, 첫 시도에서 찾으면 다른 명칭은 부르지 않는다
ROUTE_CODE = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    if (url.indexOf('dminsttCd=4680000') >= 0) {
      var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
      if (bgn === '202612112030') return { body: %s };
      return { body: '%s' };
    }
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK44000001') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return null;
}
""" % (
    json.dumps(body(CD_AW, 1), ensure_ascii=False),
    NO_DATA_JSON,
    NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK44000001', 100100000, 100000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
)
res28, err28, calls28 = run_agency(
    ROUTE_CODE,
    "'KEY', '장성군', {now: " + AG_NOW + ", agencyCodes: ['4680000'], agencyNames: ['전남광주통합특별시 장성군'], expandDays: false, concurrency: 1}"
)
pp28 = [c for c in calls28 if 'getScsbidListSttusCnstwkPPSSrch' in c]
check('v1.0.9 코드 우선: dminsttCd=4680000 로 7일×4구간 조회(다른 명칭 시도 없음)',
      err28 is None and bool(res28) and len(pp28) == 4 and
      all(qparam(c, 'dminsttCd') == '4680000' and qparam(c, 'dminsttNm') is None and qparam(c, 'inqryDiv') == '2' for c in pp28),
      (err28, [c[:200] for c in pp28[:1]]))
check('v1.0.9 코드 우선: 결과·모드·시도기록(mode=search-code, attempts 1개, matchedSource.kind=code)',
      bool(res28) and res28.get('listCount') == 1 and res28['analysis']['count'] == 1 and
      res28['analysis']['recommendedRate'] == 100.1 and res28.get('mode') == 'search-code' and
      len(res28.get('attempts', [])) == 1 and res28['attempts'][0].get('kind') == 'code' and
      res28['attempts'][0].get('value') == '4680000' and res28['attempts'][0].get('status') == 'ok' and
      res28.get('matchedSource', {}).get('kind') == 'code',
      res28 and (res28.get('mode'), res28.get('attempts')))
check('v1.0.9 코드 우선: 예비가격상세 조회·사정률 분석까지 연결',
      len([c for c in calls28 if 'PreparPcDetail' in c]) == 1 and bool(res28) and res28['records'][0]['noticeNo'] == 'R26BK44000001',
      res28 and res28.get('detailCount'))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 29) 코드가 0건이면 명칭 폴백: 전남광주통합특별시 장성군 → 전라남도 장성군 → 장성군 순
FB_AW = [
    {'bidNtceNo': 'R26BK44000002', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 황룡면 배수로 보수공사',
     'dminsttCd': '4680000', 'dminsttNm': '전라남도 장성군',
     'sucsfbidAmt': '175920000', 'sucsfbidRate': '87.9',
     'rlOpengDt': '2026-12-16 11:00:00', 'prtcptCnum': '8'},
]
ROUTE_NAME_CHAIN = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    if (url.indexOf('dminsttCd=') >= 0) return { body: '%s' };
    if (url.indexOf('dminsttNm=전남광주통합특별시+장성군') >= 0) return { body: '%s' };
    if (url.indexOf('dminsttNm=전라남도+장성군') >= 0) {
      var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
      if (bgn === '202612112030') return { body: %s };
      return { body: '%s' };
    }
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK44000002') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return null;
}
""" % (
    NO_DATA_JSON,
    NO_DATA_JSON,
    json.dumps(body(FB_AW, 1), ensure_ascii=False),
    NO_DATA_JSON,
    NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK44000002', 200200000, 200000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
)
res29, err29, calls29 = run_agency(
    ROUTE_NAME_CHAIN,
    "'KEY', '장성군', {now: " + AG_NOW + ", agencyCodes: ['4680000'], agencyNames: ['전남광주통합특별시 장성군'], expandDays: false, concurrency: 1}"
)
pp29 = [c for c in calls29 if 'getScsbidListSttusCnstwkPPSSrch' in c]
seq29 = [(qparam(c, 'dminsttCd') or qparam(c, 'dminsttNm'), qparam(c, 'inqryDiv')) for c in pp29]
check('v1.0.9 명칭 폴백 순서: 코드(4) → 전남광주통합특별시 장성군(4) → 전라남도 장성군(4) 에서 멈춤(장성군 단독은 시도 안 함)',
      err29 is None and len(pp29) == 12 and
      seq29[:4] == [('4680000', '2')] * 4 and
      seq29[4:8] == [('전남광주통합특별시 장성군', '2')] * 4 and
      seq29[8:12] == [('전라남도 장성군', '2')] * 4,
      (err29, seq29))
check('v1.0.9 명칭 폴백: 시도 기록에 코드→명칭2건이 순서대로 남고 matchedSource 는 전라남도 장성군',
      bool(res29) and res29['analysis']['count'] == 1 and res29.get('listCount') == 1 and
      [a.get('kind') for a in res29.get('attempts', [])] == ['code', 'name', 'name'] and
      [a.get('value') for a in res29.get('attempts', [])] == ['4680000', '전남광주통합특별시 장성군', '전라남도 장성군'] and
      res29.get('matchedSource', {}).get('value') == '전라남도 장성군',
      res29 and (res29.get('attempts'), res29.get('matchedSource')))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 30) 코드·명칭이 모두 0건이면 inqryDiv=1(공고일시)로 한 번 더 시도
DIV1_AW = [
    {'bidNtceNo': 'R26BK44000003', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 북이면 교량 보수공사',
     'dminsttCd': '4680000', 'dminsttNm': '전남광주통합특별시 장성군',
     'sucsfbidAmt': '132840000', 'sucsfbidRate': '88.3',
     'rlOpengDt': '2026-12-10 11:00:00', 'prtcptCnum': '15'},
]
ROUTE_DIV1 = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    if (url.indexOf('inqryDiv=1') >= 0 && url.indexOf('dminsttCd=4680000') >= 0) {
      var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
      if (bgn === '202612112030') return { body: %s };
      return { body: '%s' };
    }
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK44000003') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return null;
}
""" % (
    json.dumps(body(DIV1_AW, 1), ensure_ascii=False),
    NO_DATA_JSON,
    NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK44000003', 150450000, 150000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
)
res30, err30, calls30 = run_agency(
    ROUTE_DIV1,
    "'KEY', '장성군', {now: " + AG_NOW + ", agencyCodes: ['4680000'], agencyNames: ['전남광주통합특별시 장성군'], expandDays: false, concurrency: 1}"
)
pp30 = [c for c in calls30 if 'getScsbidListSttusCnstwkPPSSrch' in c]
div2_30 = [c for c in pp30 if qparam(c, 'inqryDiv') == '2']
div1_30 = [c for c in pp30 if qparam(c, 'inqryDiv') == '1']
check('v1.0.9 inqryDiv=1 폴백: inqryDiv=2 조회(코드+명칭3개=16회) 뒤에 inqryDiv=1 4구간을 코드로 시도',
      err30 is None and len(div2_30) == 16 and len(div1_30) == 4 and pp30[-4:] == div1_30 and
      all(qparam(c, 'dminsttCd') == '4680000' for c in div1_30),
      (err30, len(div2_30), len(div1_30), [c[:160] for c in pp30[-1:]]))
check('v1.0.9 inqryDiv=1 폴백: mode=search-div1·matchedSource.inqryDiv=1·시도기록 마지막이 inqryDiv=1',
      bool(res30) and res30['analysis']['count'] == 1 and res30.get('mode') == 'search-div1' and
      res30.get('matchedSource', {}).get('inqryDiv') == 1 and
      res30.get('attempts', [])[-1].get('inqryDiv') == 1 and res30['attempts'][-1].get('status') == 'ok',
      res30 and (res30.get('mode'), res30.get('attempts', [])[-1:]))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 31) PPSSrch 가 계속 0건이면 getScsbidListSttusCnstwk(지역 제한 없음, 14일) 로 받아 장성 건만 필터
FB_ITEMS = [
    {'bidNtceNo': 'R26BK33000001', 'bidNtceOrd': '000', 'bidNtceNm': '남면 공사', 'dminsttCd': '4680000',
     'dminsttNm': '전남광주통합특별시 장성군', 'sucsfbidAmt': '88100000', 'sucsfbidRate': '88.1',
     'rlOpengDt': '2026-12-17 11:00:00', 'prtcptCnum': '10'},
    {'bidNtceNo': 'R26BK33000002', 'bidNtceOrd': '000', 'bidNtceNm': '황룡면 공사', 'dminsttCd': '9999999',
     'dminsttNm': '전라남도교육청', 'ntceInsttNm': '전라남도 장성군', 'sucsfbidAmt': '175920000', 'sucsfbidRate': '87.9',
     'rlOpengDt': '2026-12-16 11:00:00', 'prtcptCnum': '8'},
    {'bidNtceNo': 'R26BK33000003', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 체육시설 보수공사', 'dminsttCd': '7777777',
     'dminsttNm': '전남광주통합특별시교육청', 'sucsfbidAmt': '132840000', 'sucsfbidRate': '88.3',
     'rlOpengDt': '2026-12-15 11:00:00', 'prtcptCnum': '15'},
    {'bidNtceNo': 'R26BK99990009', 'bidNtceOrd': '000', 'bidNtceNm': '나주시 다른기관 공사', 'dminsttCd': '5555555',
     'dminsttNm': '나주시', 'ntceInsttNm': '나주시', 'sucsfbidAmt': '100000000', 'sucsfbidRate': '88.0',
     'rlOpengDt': '2026-12-16 10:00:00', 'prtcptCnum': '5'},
]
ROUTE_FALLBACK = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) return { body: '%s' };
  if (url.indexOf('/getScsbidListSttusCnstwk?') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (bgn === '202612112030') return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK33000001') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK33000002') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK33000003') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return null;
}
""" % (
    NO_DATA_JSON,
    json.dumps(body(FB_ITEMS, 4), ensure_ascii=False),
    EMPTY_BODY_JSON,
    json.dumps(body(prepar_rows('R26BK33000001', 100100000, 100000000), 15), ensure_ascii=False),
    json.dumps(body(prepar_rows('R26BK33000002', 200200000, 200000000), 15), ensure_ascii=False),
    json.dumps(body(prepar_rows('R26BK33000003', 150450000, 150000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
)
res31, err31, calls31 = run_agency(ROUTE_FALLBACK, "'KEY', '장성군', {now: " + AG_NOW + ", expandDays: false, concurrency: 1}")
fb31 = [c for c in calls31 if '/getScsbidListSttusCnstwk?' in c]
det31 = [c for c in calls31 if 'PreparPcDetail' in c]
check('v1.0.10 지역무제한 폴백: getScsbidListSttusCnstwk(inqryDiv=1·최근 14일 7일×2·numOfRows=500·기관조건 없음, 첫 구간에 응답 있어 div2 확인 없음)',
      err31 is None and len(fb31) == 2 and
      all(qparam(c, 'inqryDiv') == '1' and qparam(c, 'numOfRows') == '500' and
          qparam(c, 'dminsttNm') is None and qparam(c, 'dminsttCd') is None for c in fb31) and
      sorted(span_minutes(c) for c in fb31) == [7 * 24 * 60, 7 * 24 * 60],
      (err31, [c[:220] for c in fb31]))
check('v1.0.9 지역무제한 폴백: dminsttNm·ntceInsttNm·bidNtceNm 에 장성 포함된 3건만 남기고 나주시 제외',
      bool(res31) and res31.get('mode') == 'fallback-list' and res31.get('listCount') == 3 and
      [r['noticeNo'] for r in res31.get('records', [])] == ['R26BK33000001', 'R26BK33000002', 'R26BK33000003'] and
      len(det31) == 3 and not any('R26BK99990009' in c for c in det31),
      res31 and (res31.get('mode'), res31.get('listCount'), [r['noticeNo'] for r in res31.get('records', [])]))
check('v1.0.10 지역무제한 폴백: 사정률 분석(세 건 100.1/100.1/100.3 → 추천 100.117)과 시도기록(fallback·ok·반환 4건 중 일치 3건)',
      bool(res31) and res31['analysis']['count'] == 3 and res31['analysis']['recommendedRate'] == 100.117 and
      res31.get('attempts', [])[-1].get('kind') == 'fallback' and res31['attempts'][-1].get('status') == 'ok' and
      res31['attempts'][-1].get('matched') == 3 and res31['attempts'][-1].get('items') == 4 and
      res31['attempts'][-1].get('inqryDiv') == 1,
      res31 and (res31['analysis']['count'], res31['analysis']['recommendedRate'], res31.get('attempts', [])[-1:]))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 32) 14일 폴백도 0건이면 days=56(8주)까지 자동 확장해 최소 표본 확보
EXP_AW = [
    {'bidNtceNo': 'R26BK22000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 삼계면 농로 정비공사',
     'dminsttCd': '4680000', 'dminsttNm': '전남광주통합특별시 장성군',
     'sucsfbidAmt': '88100000', 'sucsfbidRate': '88.1',
     'rlOpengDt': '2026-12-01 11:00:00', 'prtcptCnum': '12'},
]
ROUTE_EXPAND = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) return { body: '%s' };
  if (url.indexOf('/getScsbidListSttusCnstwk?') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (bgn === '202611272030') return { body: %s };
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK22000001') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return null;
}
""" % (
    NO_DATA_JSON,
    json.dumps(body(EXP_AW, 1), ensure_ascii=False),
    EMPTY_BODY_JSON,
    json.dumps(body(prepar_rows('R26BK22000001', 100200000, 100000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
)
res32, err32, calls32 = run_agency(ROUTE_EXPAND, "'KEY', '장성군', {now: " + AG_NOW + ", concurrency: 1}")
fb32 = [c for c in calls32 if '/getScsbidListSttusCnstwk?' in c]
fb32_div1 = [c for c in fb32 if qparam(c, 'inqryDiv') == '1']
fb32_div2 = [c for c in fb32 if qparam(c, 'inqryDiv') == '2']
fb32_bgns = sorted(set(qparam(c, 'inqryBgnDt') for c in fb32))
check('v1.0.10 56일 확장: inqryDiv=1 14일(2구간) 0건→inqryDiv=2 확인 1회→56일 6구간도 inqryDiv=1(총 9회·8구간, 가장 오래된 구간 202610232030)',
      err32 is None and len(fb32) == 9 and len(fb32_div1) == 8 and len(fb32_div2) == 1 and
      qparam(fb32_div2[0], 'inqryBgnDt') == '202612112030' and
      len(fb32_bgns) == 8 and fb32_bgns[0] == '202610232030',
      (err32, len(fb32), len(fb32_div1), len(fb32_div2), fb32_bgns[:2], fb32_bgns[-2:]))
check('v1.0.9 56일 확장: 확장 구간에서 찾은 1건으로 분석·days=56·expanded=true·mode=fallback-list-expand',
      bool(res32) and res32.get('expanded') is True and res32.get('days') == 56 and res32.get('requestedDays') == 28 and
      res32.get('mode') == 'fallback-list-expand' and res32['analysis']['count'] == 1 and
      res32['analysis']['recommendedRate'] == 100.2 and res32.get('listCount') == 1,
      res32 and (res32.get('expanded'), res32.get('days'), res32.get('mode'), res32['analysis']['count']))
check('v1.0.9 56일 확장: 시도기록에 fallback(14일·0건) 뒤 fallback-expand(56일·1건·ok) 가 남는다',
      bool(res32) and [a.get('kind') for a in res32.get('attempts', [])[-2:]] == ['fallback', 'fallback-expand'] and
      res32['attempts'][-2].get('matched') == 0 and res32['attempts'][-1].get('matched') == 1 and
      res32['attempts'][-1].get('days') == 56 and res32['attempts'][-1].get('status') == 'ok',
      res32 and res32.get('attempts', [])[-2:])
check('v1.0.9 56일 확장: 결과는 캐시(v2·장성군|28)에 저장', ctx.eval("!!JSON.parse(localStorage.getItem('bidassistant.agencyStats.v2') || '{}')['장성군|28']") is True)
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 33) v1.0.8 의 0건 캐시(v1)는 무시하고 지운다 · 표본 0건 결과는 v2 에도 저장하지 않는다
ctx.eval("localStorage.setItem('bidassistant.agencyStats.v1', JSON.stringify({'장성군|28': {at: Date.now(), payload: {ok:true, days:28, listCount:0, analysis:{count:0, recommendedRate:null}}}}))")
res33, err33, calls33 = run_agency(ROUTE_AGENCY, "'KEY', '장성군', {now: " + AG_NOW + "}")
check('v1.0.9 0건 캐시: 레거시 v1 의 0건 캐시는 무시하고 새로 조회(cached:false·count=3)',
      err33 is None and res33 and res33.get('cached') is False and res33['analysis']['count'] == 3 and
      len([c for c in calls33 if 'getScsbidListSttusCnstwkPPSSrch' in c]) == 4,
      (err33, res33 and res33.get('cached')))
check('v1.0.9 0건 캐시: 레거시 v1 키는 제거된다', ctx.eval("localStorage.getItem('bidassistant.agencyStats.v1')") is None)
ctx.eval('NaraApi.clearAgencyStatsCache();')
res34, err34, calls34 = run_agency(ROUTE_NODATA, "'KEY', '장성군', {now: " + AG_NOW + ", expandDays: false}")
check('v1.0.9 0건 캐시: 표본 0건이면 v2 캐시에 저장하지 않는다',
      bool(res34) and res34['analysis']['count'] == 0 and
      ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')") in (None, '{}'),
      ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')"))
res34b, err34b, calls34b = run_agency(ROUTE_AGENCY, "'KEY', '장성군', {now: " + AG_NOW + "}")
check('v1.0.9 0건 캐시: 0건 조회 직후 같은 조건 재분석은 캐시 대신 다시 조회해 표본을 얻는다',
      err34b is None and res34b and res34b.get('cached') is False and res34b['analysis']['count'] == 3 and
      len([c for c in calls34b if 'getScsbidListSttusCnstwkPPSSrch' in c]) == 4,
      (err34b, res34b and res34b.get('cached')))
ctx.eval("NaraApi.writeAgencyStatsCache({'장성군|28': {at: Date.now(), payload: {ok:true, analysis:{count:0, recommendedRate:null}}}})")
check('v1.0.9 0건 캐시: writeAgencyStatsCache 도 0건 payload 는 걸러 저장하지 않는다',
      ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')") in (None, '{}'),
      ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')"))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# ============================================================================
# v1.0.10 — getScsbidListSttusCnstwk inqryDiv=1, PPSSrch inqryDiv=1 전체 후보, 개찰결과 폴백
# ============================================================================
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 35) 지역무제한 폴백(inqryDiv=1) 첫 구간이 0건이면 inqryDiv=2 로 같은 구간을 한 번 확인 → 응답이 있으면 남은 구간도 inqryDiv=2
FB2_AW_1 = [
    {'bidNtceNo': 'R26BK11000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 남면 배수로 정비공사',
     'dminsttCd': '4680000', 'dminsttNm': '장성군', 'sucsfbidAmt': '88100000', 'sucsfbidRate': '88.1',
     'rlOpengDt': '2026-12-17 11:00:00', 'prtcptCnum': '12'},
    {'bidNtceNo': 'R26BK11000002', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 황룡면 농로 보수공사',
     'dminsttCd': '4680000', 'dminsttNm': '전남광주통합특별시 장성군', 'sucsfbidAmt': '175920000', 'sucsfbidRate': '87.9',
     'rlOpengDt': '2026-12-16 11:00:00', 'prtcptCnum': '8'},
    {'bidNtceNo': 'R26BK11999999', 'bidNtceOrd': '000', 'bidNtceNm': '나주시 다른기관 공사',
     'dminsttCd': '5555555', 'dminsttNm': '나주시', 'sucsfbidAmt': '100000000', 'sucsfbidRate': '88.0',
     'rlOpengDt': '2026-12-16 10:00:00', 'prtcptCnum': '5'},
]
FB2_AW_2 = [
    {'bidNtceNo': 'R26BK11000003', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 북이면 교량 보수공사',
     'dminsttCd': '4680000', 'dminsttNm': '전라남도 장성군', 'sucsfbidAmt': '132840000', 'sucsfbidRate': '88.3',
     'rlOpengDt': '2026-12-09 11:00:00', 'prtcptCnum': '15'},
]
ROUTE_FB_DIV2 = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) return { body: '%s' };
  if (url.indexOf('/getScsbidListSttusCnstwk?') >= 0) {
    var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
    if (url.indexOf('inqryDiv=2') >= 0) {
      if (bgn === '202612112030') return { body: %s };
      if (bgn === '202612042030') return { body: %s };
    }
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK11000001') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK11000002') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK11000003') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return { body: '%s' };
}
""" % (
    NO_DATA_JSON,
    json.dumps(body(FB2_AW_1, 3), ensure_ascii=False),
    json.dumps(body(FB2_AW_2, 1), ensure_ascii=False),
    EMPTY_BODY_JSON,
    json.dumps(body(prepar_rows('R26BK11000001', 100100000, 100000000), 15), ensure_ascii=False),
    json.dumps(body(prepar_rows('R26BK11000002', 200200000, 200000000), 15), ensure_ascii=False),
    json.dumps(body(prepar_rows('R26BK11000003', 150450000, 150000000), 15), ensure_ascii=False),
    NO_DATA_JSON,
    EMPTY_BODY_JSON,
)
res35, err35, calls35 = run_agency(ROUTE_FB_DIV2, "'KEY', '장성군', {now: " + AG_NOW + ", expandDays: false, concurrency: 1}")
fb35 = [c for c in calls35 if '/getScsbidListSttusCnstwk?' in c]
seq35 = [(qparam(c, 'inqryBgnDt'), qparam(c, 'inqryDiv')) for c in fb35]
check('v1.0.10 폴백 div2 확인: inqryDiv=1 첫 구간이 0건이면 같은 구간을 inqryDiv=2 로 1회 확인하고, 응답이 있으면 남은 구간도 inqryDiv=2',
      err35 is None and len(fb35) == 3 and seq35 == [('202612112030', '1'), ('202612112030', '2'), ('202612042030', '2')],
      (err35, seq35))
check('v1.0.10 폴백 div2 확인: mode=fallback-list·matchedSource.inqryDiv=2·시도기록 inqryDiv=2·div2Probe={items:3,matched:2}',
      bool(res35) and res35.get('mode') == 'fallback-list' and res35.get('matchedSource', {}).get('inqryDiv') == 2 and
      res35.get('attempts', [])[-1].get('inqryDiv') == 2 and
      res35['attempts'][-1].get('div2Probe') == {'items': 3, 'matched': 2} and
      res35.get('listCount') == 3 and res35['analysis']['count'] == 3 and res35['analysis']['recommendedRate'] == 100.117,
      res35 and (res35.get('mode'), res35.get('matchedSource'), res35.get('attempts', [])[-1:], res35.get('listCount')))
check('v1.0.10 폴백 div2 확인: 나주시 제외·예비가격 3건 조인·fallback 시도기록 items=4(반환 3+1건) matched=3',
      bool(res35) and [r['noticeNo'] for r in res35.get('records', [])] == ['R26BK11000001', 'R26BK11000002', 'R26BK11000003'] and
      len([c for c in calls35 if 'PreparPcDetail' in c]) == 3 and
      not any('R26BK11999999' in c for c in calls35) and
      res35['attempts'][-1].get('items') == 4 and res35['attempts'][-1].get('matched') == 3,
      res35 and (res35.get('attempts', [])[-1:], [r['noticeNo'] for r in res35.get('records', [])]))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 36) PPSSrch inqryDiv=1 은 첫 대상만이 아니라 코드→명칭 후보 전체를 시도
D1_AW = [
    {'bidNtceNo': 'R26BK12000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 삼서면 배수로 공사',
     'dminsttCd': '4680000', 'dminsttNm': '전라남도 장성군', 'sucsfbidAmt': '88100000', 'sucsfbidRate': '88.1',
     'rlOpengDt': '2026-12-15 11:00:00', 'prtcptCnum': '10'},
]
ROUTE_PP_DIV1_ALL = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) {
    if (url.indexOf('inqryDiv=1') >= 0 && url.indexOf('dminsttNm=전라남도+장성군') >= 0) {
      var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
      if (bgn === '202612112030') return { body: %s };
    }
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK12000001') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return { body: '%s' };
}
""" % (
    json.dumps(body(D1_AW, 1), ensure_ascii=False), NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK12000001', 100100000, 100000000), 15), ensure_ascii=False),
    NO_DATA_JSON, EMPTY_BODY_JSON,
)
res36, err36, calls36 = run_agency(
    ROUTE_PP_DIV1_ALL,
    "'KEY', '장성군', {now: " + AG_NOW + ", agencyCodes: ['4680000'], agencyNames: ['전남광주통합특별시 장성군'], expandDays: false, concurrency: 1}"
)
pp36 = [c for c in calls36 if 'getScsbidListSttusCnstwkPPSSrch' in c]
div2_36 = [c for c in pp36 if qparam(c, 'inqryDiv') == '2']
div1_36 = [c for c in pp36 if qparam(c, 'inqryDiv') == '1']
check('v1.0.10 PPSSrch inqryDiv=1 전체 후보: div2 4개 대상(16회) 0건 뒤 div1 도 코드→명칭3개 순서로 시도(명칭 2번째에서 멈춤=12회)',
      err36 is None and len(div2_36) == 16 and len(div1_36) == 12 and
      [qparam(c, 'dminsttCd') or qparam(c, 'dminsttNm') for c in div1_36][::4] == ['4680000', '전남광주통합특별시 장성군', '전라남도 장성군'],
      (err36, len(div2_36), len(div1_36), [qparam(c, 'dminsttCd') or qparam(c, 'dminsttNm') for c in div1_36][::4]))
check('v1.0.10 PPSSrch inqryDiv=1 전체 후보: mode=search-div1·matchedSource.value=전라남도 장성군·시도기록 마지막이 div1 명칭 후보 ok',
      bool(res36) and res36.get('mode') == 'search-div1' and res36.get('matchedSource', {}).get('value') == '전라남도 장성군' and
      res36.get('matchedSource', {}).get('inqryDiv') == 1 and res36['analysis']['count'] == 1 and
      res36.get('attempts', [])[-1].get('value') == '전라남도 장성군' and res36['attempts'][-1].get('inqryDiv') == 1 and
      res36['attempts'][-1].get('status') == 'ok' and res36['attempts'][-1].get('matched') == 1,
      res36 and (res36.get('mode'), res36.get('matchedSource'), res36.get('attempts', [])[-1:]))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 37) 낙찰현황이 모두 0건이면 개찰결과(검색조건) 폴백: 개찰완료 건만 모아 PreparPcDetail 과 조인
def openg_item(no, nm, dminstt_nm, cd, dt, prog, cnt):
    return {'bidNtceNo': no, 'bidNtceOrd': '000', 'bidNtceNm': nm, 'dminsttCd': cd, 'dminsttNm': dminstt_nm,
            'opengDt': dt, 'prtcptCnum': str(cnt), 'progrsDivCdNm': prog}

OG_ITEMS = [
    openg_item('R26BK99000001', '장성군 개찰완료 공사 1', '전남광주통합특별시 장성군', '4680000', '2026-12-16 11:00:00', '개찰완료', 9),
    openg_item('R26BK99000002', '장성군 개찰완료 공사 2', '장성군', '4680000', '2026-12-15 11:00:00', '개찰완료', 7),
    openg_item('R26BK99000003', '장성군 유찰 공사', '장성군', '4680000', '2026-12-15 10:00:00', '유찰', 1),
    openg_item('R26BK99000004', '나주시 개찰 공사', '나주시', '5555555', '2026-12-15 09:00:00', '개찰완료', 5),
]
ROUTE_OPENG_DIV2 = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) return { body: '%s' };
  if (url.indexOf('/getScsbidListSttusCnstwk?') >= 0) return { body: '%s' };
  if (url.indexOf('getOpengResultListInfoCnstwkPPSSrch') >= 0) {
    if (url.indexOf('inqryDiv=2') >= 0 && url.indexOf('dminsttNm=전남광주통합특별시+장성군') >= 0) {
      var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
      if (bgn === '202612112030') return { body: %s };
    }
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK99000001') >= 0) return { body: %s };
    if (url.indexOf('bidNtceNo=R26BK99000002') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return { body: '%s' };
}
""" % (
    NO_DATA_JSON, EMPTY_BODY_JSON,
    json.dumps(body(OG_ITEMS, 4), ensure_ascii=False), NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK99000001', 100100000, 100000000), 15), ensure_ascii=False),
    json.dumps(body(prepar_rows('R26BK99000002', 200200000, 200000000), 15), ensure_ascii=False),
    NO_DATA_JSON, EMPTY_BODY_JSON,
)
res37, err37, calls37 = run_agency(ROUTE_OPENG_DIV2, "'KEY', '장성군', {now: " + AG_NOW + ", expandDays: false, concurrency: 1}")
og37 = [c for c in calls37 if 'getOpengResultListInfoCnstwkPPSSrch' in c]
det37 = [c for c in calls37 if 'PreparPcDetail' in c]
check('v1.0.10 개찰결과 폴백: 낙찰현황이 모두 0건이면 getOpengResultListInfoCnstwkPPSSrch(inqryDiv=2·dminsttNm) 로 개찰완료 건 수집',
      err37 is None and len(og37) == 4 and all(qparam(c, 'inqryDiv') == '2' and qparam(c, 'dminsttNm') == '전남광주통합특별시 장성군' for c in og37),
      (err37, len(og37), [c[:200] for c in og37[:1]]))
check('v1.0.10 개찰결과 폴백: 유찰·타 기관 제외하고 개찰완료 장성 2건만(mode=openg-search-div2·시도기록 개찰결과 ok·반환 4건 중 일치 2건)',
      bool(res37) and res37.get('mode') == 'openg-search-div2' and res37.get('listCount') == 2 and
      [r['noticeNo'] for r in res37.get('records', [])] == ['R26BK99000001', 'R26BK99000002'] and
      res37.get('matchedSource', {}).get('op') == 'getOpengResultListInfoCnstwkPPSSrch' and
      res37.get('matchedSource', {}).get('inqryDiv') == 2 and
      res37.get('attempts', [])[-1].get('op') == 'getOpengResultListInfoCnstwkPPSSrch' and
      res37['attempts'][-1].get('label', '').startswith('개찰결과 ') and
      res37['attempts'][-1].get('items') == 4 and res37['attempts'][-1].get('matched') == 2 and
      res37['attempts'][-1].get('status') == 'ok',
      res37 and (res37.get('mode'), res37.get('listCount'), res37.get('matchedSource'), res37.get('attempts', [])[-1:]))
check('v1.0.10 개찰결과 폴백: PreparPcDetail 로 예정가격·기초금액 조인 → 사정률 2건·추천 100.1·낙찰률 없음',
      bool(res37) and res37.get('detailCount') == 2 and len(det37) == 2 and
      not any('R26BK99000003' in c or 'R26BK99000004' in c for c in det37) and
      res37['analysis']['count'] == 2 and res37['analysis']['recommendedRate'] == 100.1 and
      res37['analysis']['awardRateMean'] is None and res37['analysis']['awardRateMedian'] is None,
      res37 and (res37.get('detailCount'), res37.get('analysis')))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 38) 개찰결과 폴백도 inqryDiv=2 가 0건이면 inqryDiv=1 로 코드→명칭 후보 전체를 시도
OG1_ITEMS = [
    openg_item('R26BK98000001', '장성군 삼계면 개찰완료 공사', '장성군', '4680000', '2026-12-14 11:00:00', '개찰완료', 6),
]
ROUTE_OPENG_DIV1 = r"""
function (url) {
  if (url.indexOf('getScsbidListSttusCnstwkPPSSrch') >= 0) return { body: '%s' };
  if (url.indexOf('/getScsbidListSttusCnstwk?') >= 0) return { body: '%s' };
  if (url.indexOf('getOpengResultListInfoCnstwkPPSSrch') >= 0) {
    if (url.indexOf('inqryDiv=1') >= 0 && url.indexOf('dminsttNm=장성군') >= 0) {
      var bgn = (/inqryBgnDt=(\d+)/.exec(url) || [])[1];
      if (bgn === '202612112030') return { body: %s };
    }
    return { body: '%s' };
  }
  if (url.indexOf('getOpengResultListInfoCnstwkPreparPcDetail') >= 0) {
    if (url.indexOf('bidNtceNo=R26BK98000001') >= 0) return { body: %s };
    return { body: '%s' };
  }
  return { body: '%s' };
}
""" % (
    NO_DATA_JSON, EMPTY_BODY_JSON,
    json.dumps(body(OG1_ITEMS, 1), ensure_ascii=False), NO_DATA_JSON,
    json.dumps(body(prepar_rows('R26BK98000001', 150450000, 150000000), 15), ensure_ascii=False),
    NO_DATA_JSON, EMPTY_BODY_JSON,
)
res38, err38, calls38 = run_agency(
    ROUTE_OPENG_DIV1,
    "'KEY', '장성군', {now: " + AG_NOW + ", agencyCodes: ['4680000'], agencyNames: ['전남광주통합특별시 장성군'], expandDays: false, concurrency: 1}"
)
og38 = [c for c in calls38 if 'getOpengResultListInfoCnstwkPPSSrch' in c]
og38_d2 = [c for c in og38 if qparam(c, 'inqryDiv') == '2']
og38_d1 = [c for c in og38 if qparam(c, 'inqryDiv') == '1']
check('v1.0.10 개찰결과 폴백 inqryDiv=1 전체 후보: div2 4개 대상(16회) 0건 뒤 div1 도 코드→명칭3개 순서로 시도(16회·마지막 명칭에서 발견)',
      err38 is None and len(og38_d2) == 16 and len(og38_d1) == 16 and
      [qparam(c, 'dminsttCd') or qparam(c, 'dminsttNm') for c in og38_d2][::4] == ['4680000', '전남광주통합특별시 장성군', '전라남도 장성군', '장성군'] and
      [qparam(c, 'dminsttCd') or qparam(c, 'dminsttNm') for c in og38_d1][::4] == ['4680000', '전남광주통합특별시 장성군', '전라남도 장성군', '장성군'],
      (err38, len(og38_d2), len(og38_d1), [qparam(c, 'dminsttCd') or qparam(c, 'dminsttNm') for c in og38_d1][::4]))
check('v1.0.10 개찰결과 폴백 inqryDiv=1 전체 후보: mode=openg-search-div1·matchedSource.inqryDiv=1·label에 inqryDiv=1·사정률 100.3',
      bool(res38) and res38.get('mode') == 'openg-search-div1' and res38.get('matchedSource', {}).get('inqryDiv') == 1 and
      res38.get('matchedSource', {}).get('value') == '장성군' and 'inqryDiv=1' in res38.get('matchedSource', {}).get('label', '') and
      res38['analysis']['count'] == 1 and res38['analysis']['recommendedRate'] == 100.3 and
      res38.get('attempts', [])[-1].get('inqryDiv') == 1 and res38['attempts'][-1].get('value') == '장성군',
      res38 and (res38.get('mode'), res38.get('matchedSource'), res38.get('analysis'), res38.get('attempts', [])[-1:]))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 39) v1.1.0: 내장 기준 표본(baseRecords)을 G2B API 결과와 bidNtceNo 기준으로 병합
ctx.eval('NaraApi.clearAgencyStatsCache();')
BASE_RECS = [
    {'bidNtceNo': 'R26BK70000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 기준 표본 공사 1',
     'dminsttNm': '장성군', 'rlOpengDt': '2026-12-10 11:00', 'bssamt': '100000000', 'plnprc': '100200000',
     'winAmt': '90000000', 'prtcptCnum': '5'},
    # API 결과(AW_1)와 같은 공고 — API 값으로 덮어써져야 한다
    {'bidNtceNo': 'R26BK88000001', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 삼계면 농로 정비공사',
     'dminsttNm': '장성군', 'rlOpengDt': '2026-12-16 11:00', 'bssamt': '100000000', 'plnprc': '100000000',
     'winAmt': '88000000', 'prtcptCnum': '10'},
    {'bidNtceNo': 'R26BK70000003', 'bidNtceOrd': '000', 'bidNtceNm': '장성군 기준 표본 공사 3',
     'dminsttNm': '장성군', 'rlOpengDt': '2026-12-05 11:00', 'bssamt': '200000000', 'plnprc': '200800000',
     'winAmt': '180000000', 'prtcptCnum': '7'}
]
BASE_RECS_JS = json.dumps(BASE_RECS, ensure_ascii=False)
res39, err39, calls39 = run_agency(
    ROUTE_AGENCY,
    "'KEY', '장성군', {now: " + AG_NOW + ", baseRecords: " + BASE_RECS_JS + ", baseLabel: '2026년 장성군 철콘 실제 개찰 67건 · 2026-12-18 기준'}"
)
check('v1.1.0 병합: 기준 표본 3건 + API 신규 2건 = 5건(겹치는 1건은 한 번만)',
      err39 is None and bool(res39) and len(res39.get('records', [])) == 5 and res39['analysis']['count'] == 5,
      (err39, res39 and len(res39.get('records', [])), res39 and res39.get('analysis', {}).get('count')))
check('v1.1.0 병합: newRecordCount 2 · apiRecordCount 3 · baselineCount 3 · hasBaseline·baselineLabel',
      bool(res39) and res39.get('newRecordCount') == 2 and res39.get('apiRecordCount') == 3 and
      res39.get('baselineCount') == 3 and res39.get('hasBaseline') is True and
      res39.get('baselineLabel') == '2026년 장성군 철콘 실제 개찰 67건 · 2026-12-18 기준',
      res39 and (res39.get('newRecordCount'), res39.get('apiRecordCount'), res39.get('baselineCount'), res39.get('baselineLabel')))
rec39 = {r['noticeNo']: r for r in (res39 or {}).get('records', [])}
check('v1.1.0 병합: 겹치는 R26BK88000001 은 API 값(사정률 100.1)으로, 기준 표본 2건은 그대로 유지',
      rec39.get('R26BK88000001', {}).get('assessmentRate') == 100.1 and
      rec39.get('R26BK70000001', {}).get('assessmentRate') == 100.2 and
      rec39.get('R26BK70000003', {}).get('assessmentRate') == 100.4 and
      rec39.get('R26BK88000002', {}).get('assessmentRate') == 100.1 and
      rec39.get('R26BK88000003', {}).get('assessmentRate') == 100.3,
      res39 and [(r['noticeNo'], r['assessmentRate']) for r in res39.get('records', [])])
v2_39 = json.loads(ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')") or '{}')
check('v1.1.0 병합: 캐시에도 병합 결과(5건·hasBaseline·newRecordCount 2)를 저장',
      '장성군|28' in v2_39 and v2_39['장성군|28']['payload'].get('hasBaseline') is True and
      len(v2_39['장성군|28']['payload'].get('records', [])) == 5 and
      v2_39['장성군|28']['payload'].get('newRecordCount') == 2,
      v2_39.get('장성군|28', {}).get('payload', {}).get('newRecordCount'))
ctx.eval('NaraApi.clearAgencyStatsCache();')

# 40) v1.1.0: G2B API가 0건을 돌려줘도 기준 표본(내장 67건 등)은 유지된다
res40, err40, calls40 = run_agency(
    ROUTE_NODATA,
    "'KEY', '장성군', {now: " + AG_NOW + ", expandDays: false, baseRecords: " + BASE_RECS_JS + ", baseLabel: '2026년 장성군 철콘 실제 개찰 67건 · 2026-12-18 기준'}"
)
check('v1.1.0 G2B 0건: 기준 표본 3건 유지·newRecordCount 0·apiRecordCount 0·mode empty',
      err40 is None and bool(res40) and res40.get('mode') == 'empty' and
      res40['analysis']['count'] == 3 and res40['analysis']['recommendedRate'] == 100.175 and
      len(res40.get('records', [])) == 3 and res40.get('newRecordCount') == 0 and
      res40.get('apiRecordCount') == 0 and res40.get('baselineCount') == 3 and res40.get('hasBaseline') is True,
      (err40, res40 and (res40.get('mode'), res40.get('analysis'), res40.get('newRecordCount'), res40.get('baselineCount'))))
check('v1.1.0 G2B 0건: 기준 표본 3건 모두 그대로(내장 67건이 지워지지 않음)',
      bool(res40) and [r['noticeNo'] for r in res40.get('records', [])] == ['R26BK70000001', 'R26BK88000001', 'R26BK70000003'],
      res40 and [r['noticeNo'] for r in res40.get('records', [])])
v2_40 = json.loads(ctx.eval("localStorage.getItem('bidassistant.agencyStats.v2')") or '{}')
check('v1.1.0 G2B 0건: 병합 결과(기준 3건)가 캐시에 남고 0건으로 지워지지 않는다',
      '장성군|28' in v2_40 and v2_40['장성군|28']['payload']['analysis']['count'] == 3 and
      v2_40['장성군|28']['payload'].get('newRecordCount') == 0,
      v2_40.get('장성군|28', {}).get('payload', {}).get('analysis'))
ctx.eval('NaraApi.clearAgencyStatsCache();')

print()
print('FAILED:', FAIL if FAIL else 'none')
sys.exit(1 if FAIL else 0)