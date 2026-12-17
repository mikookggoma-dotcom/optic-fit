/**
 * OPTIC FIT 고객 데이터 수집기 (구글 시트 + Apps Script)
 *
 * 사용법 (처음 한 번만)
 *  1) 이 코드를 시트의 [확장 프로그램 → Apps Script]에 붙여넣고 저장
 *  2) 위쪽 함수 선택에서 setup 을 고르고 [실행] → 권한 허용
 *  3) [배포 → 새 배포 → 웹 앱] 실행: 나 / 액세스: 모든 사용자 → 배포 → 웹 앱 URL 복사
 *
 * 위젯에서 사진은 절대 오지 않습니다. 측정 수치와 고객이 선택한 성별·연령대만 저장됩니다.
 */

var SHEET_RESULTS = '측정결과';
var SHEET_CLICKS = '클릭로그';
var SHEET_DASH = '대시보드';

var RESULT_HEADERS = [
  '일시', '세션ID', '보정기준', '얼굴폭(mm)', 'PD(mm)', '콧대폭(mm)', '핏등급',
  '추천표기', '추천전면부(mm)', '캄스콜피오 핏', '얼굴형(최종)', 'AI추정 얼굴형',
  '추천1', '추천2', '추천3', '성별', '연령대', '기기', '유입상품', '유입페이지',
  '결과복사', '클릭한 모델', 'AI사용'
];
var CLICK_HEADERS = ['일시', '세션ID', '모델', '추천순위', '유입상품', '유입페이지'];
// 위젯(index.html)의 CS_PRODUCT_URLS 와 같은 16개 모델
var MODEL_NAMES = ['LITUS', 'SICCA', 'CRETA', 'SIDUS', 'LUMEN', 'MOLLIS', 'SOLIS', 'ARIDA',
                   'NOX', 'ATRA', 'SERA', 'UMBRA', 'ORBIS', 'RITSU', 'LINEA', 'FORMA'];

/** 위젯이 보내는 데이터를 받는 곳 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!data || !data.sid || String(data.sid).length > 64) return out_('bad request');
    lock.waitLock(10000);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (data.type === 'click') {
      var cs = ensureSheet_(ss, SHEET_CLICKS, CLICK_HEADERS);
      cs.appendRow([new Date(), str_(data.sid), str_(data.model, 40), num_(data.rank, 0, 10),
                    str_(data.product, 200), str_(data.page, 500)]);
      return out_('ok');
    }
    if (data.type !== 'result') return out_('ignored');

    var face = num_(data.faceWidth, 80, 220), pd = num_(data.pd, 35, 95), bridge = num_(data.bridge, 5, 40);
    if (face === '' || pd === '') return out_('out of range'); // 비정상 측정값은 저장하지 않음

    var row = [
      new Date(), str_(data.sid), str_(data.mode, 10), face, pd, bridge, str_(data.fitLabel, 30),
      str_(data.notation, 30), num_(data.frontMid, 80, 220), str_(data.csFit, 30),
      str_(data.faceTypes, 200), str_(data.aiFaceTypes, 200),
      str_(data.top1, 40), str_(data.top2, 40), str_(data.top3, 40),
      str_(data.gender, 20), str_(data.age, 20), str_(data.device, 10),
      str_(data.product, 200), str_(data.page, 500),
      data.copied ? 'Y' : '', str_(data.clicked, 200), data.aiUsed ? 'Y' : ''
    ];
    var rs = ensureSheet_(ss, SHEET_RESULTS, RESULT_HEADERS);
    // 같은 고객(세션)은 한 줄로 계속 갱신
    var found = rs.getRange('B:B').createTextFinder(String(data.sid)).matchEntireCell(true).findNext();
    if (found && found.getRow() > 1) {
      row[0] = rs.getRange(found.getRow(), 1).getValue() || row[0]; // 최초 측정 시각 유지
      rs.getRange(found.getRow(), 1, 1, row.length).setValues([row]);
    } else {
      rs.appendRow(row);
    }
    return out_('ok');
  } catch (err) {
    return out_('error');
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

/** 주소를 브라우저로 열었을 때 동작 확인용 */
function doGet() {
  return out_('OPTIC FIT 데이터 수집기가 정상 동작 중입니다.');
}

/** 처음 한 번 실행: 시트와 분석표(대시보드)를 만듭니다. 여러 번 실행해도 안전합니다. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Seoul');
  var rs = ensureSheet_(ss, SHEET_RESULTS, RESULT_HEADERS);
  var cs = ensureSheet_(ss, SHEET_CLICKS, CLICK_HEADERS);
  rs.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
  cs.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
  rs.getRange('D:F').setNumberFormat('0.0');
  buildDashboard_(ss);
  var def = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  ss.setActiveSheet(ss.getSheetByName(SHEET_DASH));
}

function buildDashboard_(ss) {
  var d = ss.getSheetByName(SHEET_DASH) || ss.insertSheet(SHEET_DASH, 0);
  d.clear();
  d.getCharts().forEach(function (c) { d.removeChart(c); });
  var R = "'" + SHEET_RESULTS + "'!", C = "'" + SHEET_CLICKS + "'!";

  d.getRange('A1').setValue('OPTIC FIT 고객 분석표').setFontSize(18).setFontWeight('bold');
  d.getRange('A2').setValue('측정결과·클릭로그 시트를 바탕으로 자동 계산됩니다. (샘플 이미지 측정은 제외)').setFontColor('#64748B');

  var kpis = [
    ['총 측정 고객 수', '=COUNTA(' + R + 'B2:B)'],
    ['최근 7일 측정', '=COUNTIFS(' + R + 'A2:A,">="&(TODAY()-7))'],
    ['추천 모델 클릭 수', '=COUNTA(' + C + 'B2:B)'],
    ['클릭 전환율', '=IFERROR(COUNTIF(' + R + 'V2:V,"?*")/COUNTA(' + R + 'B2:B),0)'],
    ['평균 얼굴 가로폭(mm)', '=IFERROR(ROUND(AVERAGE(' + R + 'D2:D),1),"-")'],
    ['평균 PD(mm)', '=IFERROR(ROUND(AVERAGE(' + R + 'E2:E),1),"-")'],
    ['결과 복사 고객 수', '=COUNTIF(' + R + 'U2:U,"Y")'],
    ['최근 7일 모델 클릭', '=COUNTIFS(' + C + 'A2:A,">="&(TODAY()-7))']
  ];
  d.getRange(4, 1, kpis.length, 2).setValues(kpis);
  d.getRange(4, 1, kpis.length, 1).setFontWeight('bold');
  d.getRange('B7').setNumberFormat('0.0%');

  var Q = function (col, extra) {
    return '=IFERROR(QUERY(' + R + col + '2:' + col + ',"select ' + col + ', count(' + col + ') where ' + col +
      " <> '' group by " + col + ' order by count(' + col + ') desc ' + (extra || '') + " label count(" + col + ") ''\",0),\"데이터 없음\")";
  };
  section_(d, 'A13', '핏 등급 분포', ['핏 등급', '고객 수']);
  d.getRange('A15').setFormula(Q('G'));

  section_(d, 'D13', '얼굴형 분포', ['얼굴형', '고객 수']);
  var faces = ['넓은 얼굴형', '둥근 얼굴형', '긴 얼굴형', '광대가 도드라진 얼굴', '각진 턱선', '중안부가 긴 얼굴'];
  faces.forEach(function (f, i) {
    d.getRange(15 + i, 4).setValue(f);
    d.getRange(15 + i, 5).setFormula('=COUNTIF(' + R + 'K2:K,"*"&D' + (15 + i) + '&"*")');
  });

  section_(d, 'G13', '1순위 추천 모델', ['모델', '추천 횟수']);
  d.getRange('G15').setFormula(Q('M', 'limit 10'));

  section_(d, 'J13', '고객이 클릭한 모델', ['모델', '클릭 수']);
  d.getRange('J15').setFormula('=IFERROR(QUERY(' + C + "C2:C,\"select C, count(C) where C <> '' group by C order by count(C) desc limit 10 label count(C) ''\",0),\"데이터 없음\")");

  // 모델별 추천(1~3순위) 대비 클릭 수: 16개 모델을 모두 보여 줘서 클릭 0인 모델도 확인 가능
  section_(d, 'N13', '모델별 추천 대비 클릭', ['모델', '추천(1~3순위)', '클릭 수', '클릭률']);
  MODEL_NAMES.forEach(function (name, i) {
    var r = 15 + i;
    d.getRange(r, 14).setValue(name);
    d.getRange(r, 15).setFormula('=COUNTIF(' + R + 'M2:O,N' + r + ')');
    d.getRange(r, 16).setFormula('=COUNTIF(' + C + 'C2:C,N' + r + ')');
    d.getRange(r, 17).setFormula('=IFERROR(P' + r + '/O' + r + ',"-")');
  });
  d.getRange(15, 17, MODEL_NAMES.length, 1).setNumberFormat('0.0%');

  section_(d, 'A30', '성별', ['성별', '고객 수']);
  d.getRange('A32').setFormula(Q('P'));

  section_(d, 'D30', '연령대', ['연령대', '고객 수']);
  d.getRange('D32').setFormula('=IFERROR(QUERY(' + R + "Q2:Q,\"select Q, count(Q) where Q <> '' group by Q order by Q label count(Q) ''\",0),\"데이터 없음\")");

  section_(d, 'G30', '기기', ['기기', '고객 수']);
  d.getRange('G32').setFormula(Q('R'));

  section_(d, 'J30', '측정이 많은 상품 페이지', ['상품', '고객 수']);
  d.getRange('J32').setFormula(Q('S', 'limit 10'));

  d.getRange('A44').setValue('연령대 × 핏 등급').setFontWeight('bold').setFontSize(12);
  d.getRange('A45').setFormula('=IFERROR(QUERY(' + R + "A2:W,\"select Q, count(B) where Q <> '' and G <> '' group by Q pivot G order by Q\",0),\"데이터 없음\")");

  d.getRange('A54').setValue('성별 × 1순위 추천 모델').setFontWeight('bold').setFontSize(12);
  d.getRange('A55').setFormula('=IFERROR(QUERY(' + R + "A2:W,\"select M, count(B) where M <> '' and P <> '' group by M pivot P order by M\",0),\"데이터 없음\")");

  d.getRange('A70').setValue('최근 30일 일별 측정 고객 수').setFontWeight('bold').setFontSize(12);
  d.getRange('A71').setFormula('=IFERROR(QUERY(' + R + "A2:A,\"select toDate(A), count(A) where A is not null group by toDate(A) order by toDate(A) desc limit 30 label toDate(A) '', count(A) ''\",0),\"데이터 없음\")");
  d.getRange('A71:A100').setNumberFormat('yyyy-mm-dd');

  d.setColumnWidths(1, 12, 120);
  d.setColumnWidth(1, 170);
  d.setColumnWidth(4, 160);
  d.setColumnWidth(10, 180);
  d.setColumnWidth(15, 110);
  d.setFrozenRows(2);

  d.insertChart(d.newChart().asPieChart().addRange(d.getRange('A15:B20'))
    .setPosition(4, 4, 0, 0).setOption('title', '핏 등급 분포').setOption('width', 420).setOption('height', 180).build());
  d.insertChart(d.newChart().asBarChart().addRange(d.getRange('D15:E20'))
    .setPosition(4, 9, 0, 0).setOption('title', '얼굴형 분포').setOption('legend', { position: 'none' })
    .setOption('width', 460).setOption('height', 180).build());
}

function section_(sheet, a1, title, headers) {
  var r = sheet.getRange(a1);
  r.setValue(title).setFontWeight('bold').setFontSize(12);
  sheet.getRange(r.getRow() + 1, r.getColumn(), 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground('#F1F5F9');
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#0F172A').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
  }
  return sh;
}

function str_(v, max) {
  if (v === null || v === undefined) return '';
  var s = String(v).replace(/[\r\n\t]+/g, ' ').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s; // 수식 주입 방지
  return s.slice(0, max || 100);
}

function num_(v, min, max) {
  var n = Number(v);
  if (!isFinite(n) || n < min || n > max) return '';
  return Math.round(n * 10) / 10;
}

function out_(text) {
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.TEXT);
}
