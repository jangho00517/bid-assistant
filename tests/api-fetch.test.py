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
check('2단계: 면허 요약·지역 정보를 붙임', bool(items10) and '철근ㆍ콘크리트공사업' in (items10['R26BK09000001'].get('licenseSummary') or '') and items10['R26BK09000001'].get('regionOk') is True and items10['R26BK09000001'].get('regionSummary') == '전라남도', items10.get('R26BK09000001'))
check('2단계: 같은 그룹 복합면허 공고 → soloEligible false / complex', bool(items10) and items10['R26BK09000002'].get('soloEligible') is False and items10['R26BK09000002'].get('soloStatus') == 'complex', items10.get('R26BK09000002'))
check('2단계: 참가가능지역 불일치 → regionOk false', bool(items10) and items10['R26BK09000002'].get('regionOk') is False and items10['R26BK09000002'].get('regionSummary') == '부산광역시', items10.get('R26BK09000002'))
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

print()
print('FAILED:', FAIL if FAIL else 'none')
sys.exit(1 if FAIL else 0)