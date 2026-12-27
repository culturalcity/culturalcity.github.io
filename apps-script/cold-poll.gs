// ═══════════════════════════════════════════════════════════════
// 閱大安 低溫關懷提醒 Polling（Apps Script）
// ═══════════════════════════════════════════════════════════════
//
// 與 heat-poll.gs 對稱：偵測 CWA「低溫特報」(W28) 臺北燈號，
// 命中就建 Google Calendar 全天事件給總幹事，提示「貼 X 燈低溫圖卡
// 到住戶公告群組 ＋ 關心獨居長輩」。
//
// ── 為什麼低溫＝高溫的鏡像 ──
//   CWA 低溫特報(W28) 自 108/11 起與高溫資訊(W29) 用同一套黃/橙/紅
//   三色燈號、同樣以鄉鎮為單位發布，資料結構一致，故本檔幾乎照搬
//   heat-poll.gs，只把 W29 換成 W28。
//
// ── 官方燈號門檻（臺北站觀測・平地，海拔 200m 以下）──
//   🟡 黃：氣溫 ≤ 10°C
//   🟠 橙：≤ 6°C，或 ≤10°C 且連續 24h ≤12°C
//   🔴 紅：連續 24h ≤ 6°C
//   （來源：CWA W28 低溫特報。馬祖門檻各減 4°C，與本社區無關。）
//
// ── 圖卡內容主軸（與高溫不對稱，刻意如此）──
//   低溫致死的關鍵是「感覺不到的危險」：一氧化碳中毒 ＋ 心血管/夜間猝倒。
//   圖卡別主打「多穿衣服」（那是身體自己會處理的）。三燈遞進詳見社區
//   圖卡素材（Drive：公告圖卡 / 低溫提醒）。
//
// ⚠️ 部署/驗證注意：
//   1. 安裝：用 culturalcity85 登入 script.google.com，貼進新專案，跑 setup() 一次。
//   2. 本檔在「夏季無低溫特報」期間寫成，W28 的 Warning_Taiwan.js / Warning_Content.js
//      實際 JSON 結構是「比照 W29」推定的。**第一次真的發低溫特報時（入冬）請驗一次**
//      detectTaipeiLevel() 是否正確命中，再放心交給它跑。
//
// ── 檢查時段與事件日期（2026-12-27 改）──
//   低溫特報常在前一天 16:30／22:30 發布、有效到隔天，也可能盤中才把臺北納入。
//   舊版只在 06:00–09:05 檢查、只認「有效至＝今天」的特報，會漏掉
//   「前一晚已預告」與「白天才發」兩種情況，事後也看不出寒流是何時預告的。
//   現在：全天每 30 分鐘檢查一次；特報涵蓋的每一天（今天到有效至那天）各建一筆
//   全天事件；同一天燈色升級就地更新既有事件（比照 heat-poll）。
//
// 設定步驟：
//   1) Apps Script Editor → ⏰ Triggers → Add Trigger:
//      直接跑 setup() 建每 5 分鐘 trigger（程式內再節流成每 30 分鐘做一次事）
//   2) 第一次執行會要求授權 Calendar / UrlFetch；同意。

// ── 常數 ──────────────────────────────────────────

var CALENDAR_ID = 'culturalcity85@gmail.com';
var CWA_W28_BASE = 'https://www.cwa.gov.tw/Data/js/warn';
var TAIPEI_CODE = '63';

var W28_LEVELS = {
  '1': { zh: '黃', en: 'Yellow', ja: '黄', num: '1', color: 'YELLOW' },
  '2': { zh: '橙', en: 'Orange', ja: '橙', num: '2', color: 'ORANGE' },
  '3': { zh: '紅', en: 'Red',    ja: '赤', num: '3', color: 'RED'    }
};

// 行事曆事件去重用的標記字串（夾在 title 內、不隨措辭微調而變）
var COLD_EVENT_MARKER = '低溫圖卡';

// ── Helpers ────────────────────────────────────────

function todayTaipei() {
  var taipeiMs = new Date().getTime() + 8 * 60 * 60 * 1000;
  return new Date(taipeiMs).toISOString().substring(0, 10);
}

function taipeiHourMin() {
  var taipeiMs = new Date().getTime() + 8 * 60 * 60 * 1000;
  var t = new Date(taipeiMs);
  return { h: t.getUTCHours(), m: t.getUTCMinutes() };
}

// ── CWA W28 偵測（比照 heat-poll 的 W29 邏輯）──────────

function detectTaipeiLevel() {
  var taiwanJs = UrlFetchApp.fetch(CWA_W28_BASE + '/Warning_Taiwan.js').getContentText();
  var WarnTown = (new Function(taiwanJs + '; return typeof WarnTown !== "undefined" ? WarnTown : null;'))();
  if (!WarnTown) throw new Error('Warning_Taiwan.js parse failed');

  var taipeiEntry = WarnTown[TAIPEI_CODE];
  if (!taipeiEntry) return null;

  var w28Code = null;
  var keys = Object.keys(taipeiEntry);
  for (var i = 0; i < keys.length; i++) {
    var codes = taipeiEntry[keys[i]] || [];
    for (var j = 0; j < codes.length; j++) {
      if (typeof codes[j] === 'string' && codes[j].indexOf('W28-') === 0) {
        w28Code = codes[j]; break;
      }
    }
    if (w28Code) break;
  }
  if (!w28Code) return null;

  var levelNum = w28Code.split('-')[1];
  var level = W28_LEVELS[levelNum];
  if (!level) throw new Error('Unknown W28 level: ' + w28Code);

  var contentJs = UrlFetchApp.fetch(CWA_W28_BASE + '/Warning_Content.js').getContentText();
  var WarnContent = (new Function(contentJs + '; return typeof WarnContent !== "undefined" ? WarnContent : null;'))();
  var w28 = WarnContent && WarnContent.W28 && WarnContent.W28.C;
  if (!w28) throw new Error('W28.C not found');

  var validto = w28.validto || '';
  var validtoDate = validto.substring(0, 10).replace(/\//g, '-');
  var today = todayTaipei();

  // 已過期的特報不理；有效至今天或之後的都算（含前一晚預告隔天的）
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validtoDate) || validtoDate < today) {
    Logger.log('W28 validto (' + validtoDate + ') < today (' + today + '), skip');
    return null;
  }

  return {
    zh: level.zh, en: level.en, ja: level.ja, num: level.num, color: level.color,
    content: w28.content || '', issued: w28.issued || '', validto: validto,
    validtoDate: validtoDate
  };
}

// ── Calendar Event ────────────────────────────────

// 從既有事件標題讀出燈色等級（0=讀不到）
function titleLevelNum(title) {
  if (title.indexOf('紅燈') >= 0) return 3;
  if (title.indexOf('橙燈') >= 0) return 2;
  if (title.indexOf('黃燈') >= 0) return 1;
  return 0;
}

// 'YYYY-MM-DD' 起到 'YYYY-MM-DD' 止（含）的每一天；最多 4 天防呆
function datesBetween(from, to) {
  var out = [];
  var d = new Date(from + 'T00:00:00Z');
  var end = new Date(to + 'T00:00:00Z');
  while (d <= end && out.length < 4) {
    out.push(d.toISOString().substring(0, 10));
    d = new Date(d.getTime() + 24 * 60 * 60 * 1000);
  }
  return out;
}

function ensureCalendarEvent(level, day, today) {
  var cal = CalendarApp.getCalendarById(CALENDAR_ID);
  if (!cal) { Logger.log('Calendar not found: ' + CALENDAR_ID); return; }

  var date = new Date(day + 'T00:00:00+08:00');
  var events = cal.getEventsForDay(date);
  var existing = null;
  for (var i = 0; i < events.length; i++) {
    if (events[i].getTitle().indexOf(COLD_EVENT_MARKER) >= 0) { existing = events[i]; break; }
  }

  // 既有事件燈色 >= 新燈色 → 不動；比較低 → 就地升級
  var oldNum = existing ? titleLevelNum(existing.getTitle()) : 0;
  if (existing && oldNum >= Number(level.num)) {
    Logger.log(day + ' event exists: ' + existing.getTitle());
    return;
  }

  // 待辦字面＝明確動作（總幹事一看就能照做），與高溫對稱
  var title = '❄️ 臺北' + level.zh + '燈・貼' + level.zh + '燈低溫圖卡到公告群組＋關心獨居長輩';
  var lead = (day === today)
    ? '中央氣象署今日臺北市發布低溫特報・' + level.zh + '色燈號。'
    : '中央氣象署已預告：' + day.substring(5).replace('-', '/') + ' 臺北市低溫特報・' + level.zh + '色燈號（' + today.substring(5).replace('-', '/') + ' 先發布）。';
  var desc =
    lead + '\n\n' +
    '【請總幹事處理】\n' +
    '1. 到住戶公告群組張貼「' + level.zh + '燈・低溫提醒」圖卡\n' +
    '   圖卡位置 → Drive：公告圖卡 / 低溫提醒\n' +
    '2. 關心社區獨居長輩，確認狀況\n\n' +
    '【圖卡重點（低溫真正的危險是感覺不到的那兩段）】\n' +
    '・🔥 瓦斯熱水器／暖爐保持通風，嚴防一氧化碳中毒\n' +
    '・🫀 夜間清晨起身放慢、心血管病史者備藥；非「多穿衣服」\n\n' +
    'CWA 發布時間：' + level.issued + '\n有效至：' + level.validto + '\n\n' +
    '--- CWA 原文 ---\n' + level.content + '\n\n' +
    '📌 由 Apps Script cold-poll 自動建立';

  var LEVEL_ZH = { 1: '黃', 2: '橙', 3: '紅' };
  var event;
  if (existing) {
    desc += '\n📌 燈色升級自動更新（' + (LEVEL_ZH[oldNum] || '?') + '燈→' + level.zh + '燈）';
    existing.setTitle(title);
    existing.setDescription(desc);
    event = existing;
    Logger.log(day + ' upgraded: ' + title);
  } else {
    event = cal.createAllDayEvent(title, date, { description: desc });
    Logger.log(day + ' created: ' + title);
  }
  if (CalendarApp.EventColor[level.color]) event.setColor(CalendarApp.EventColor[level.color]);
}

// ── 主函數（trigger 呼叫） ────────────────────────

function checkColdAlert() {
  // 全天檢查，trigger 每 5 分鐘一班，只在每小時 :00–:04、:30–:34 那班做事
  //（＝每 30 分鐘一次；CWA 約 04:30／10:30／16:30／22:30 更新，最慢半小時內抓到）
  var hm = taipeiHourMin();
  if (hm.m % 30 >= 5) return;

  var today = todayTaipei();
  Logger.log('checkColdAlert: ' + today + ' ' + hm.h + ':' + hm.m);

  var level;
  try {
    level = detectTaipeiLevel();
  } catch (e) {
    Logger.log('CWA detection error: ' + e.message);
    return;
  }

  if (!level) {
    Logger.log('No W28 advisory for Taipei today');
    return;
  }

  Logger.log('Detected: Taipei 低溫 ' + level.zh + ' level, validto ' + level.validto);
  var days = datesBetween(today, level.validtoDate);
  for (var k = 0; k < days.length; k++) ensureCalendarEvent(level, days[k], today);
}

// ── Setup（跑一次即可） ───────────────────────────

function setup() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'checkColdAlert') {
      ScriptApp.deleteTrigger(triggers[i]);
      Logger.log('Deleted existing trigger');
    }
  }
  ScriptApp.newTrigger('checkColdAlert')
    .timeBased()
    .everyMinutes(5)
    .create();
  Logger.log('Created trigger: checkColdAlert every 5 minutes');
}
