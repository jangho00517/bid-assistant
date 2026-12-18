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
check('채택되면 추가 호출 없음(1회)', len(calls2) == 1, calls2)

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
  var m = /pageNo=(\\d+)/.exec(url);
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
check('totalCount 만큼 페이지를 넘겨 받는다', err5 is None and res5 and len(res5['items']) == 1200, (err5, res5 and len(res5['items'])))
check('필요한 만큼만 호출(3회)', len(calls5) == 3, len(calls5))
check('페이지마다 같은 조건 유지', all('getBidPblancListInfoCnstwkPPSSrch02' in c and 'indstrytyNm=' in c for c in calls5), [c[:120] for c in calls5])

print()
print('FAILED:', FAIL if FAIL else 'none')
sys.exit(1 if FAIL else 0)
