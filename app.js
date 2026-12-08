'use strict';

/* =========================================================
 * 깜빡 — 외출 체크리스트
 * 프레임워크 없이 순수 JavaScript로 작성한 단일 페이지 앱
 *
 *  1. 상수 / 상태
 *  2. 유틸리티 (날짜, 문자열)
 *  3. 데이터 저장/불러오기 (localStorage)
 *  4. 날씨 (Geolocation + Open-Meteo)
 *  5. 오늘 목록 계산
 *  6. 사용자 동작 (체크, 완료, 까먹음, 아이템 추가/삭제)
 *  7. 렌더링
 *  8. 화면 전환 / 팝업 / 안내 메시지
 *  9. 이벤트 연결 / 초기화
 * ========================================================= */


/* ---------- 1. 상수 / 상태 ---------- */

// localStorage에 쓰는 키 (다른 사이트 데이터와 섞이지 않도록 접두어 사용)
const STORAGE_KEYS = {
  items: 'kkambbak.items',
  checks: 'kkambbak.checks',
  forgets: 'kkambbak.forgets',
  initialized: 'kkambbak.initialized',
};

const DEFAULT_LOCATION = { lat: 37.5665, lon: 126.978, label: '서울 (기본 위치)' };
const RAIN_THRESHOLD = 50;  // 강수확률(%)이 이 값 이상이면 우산 추가
const COLD_THRESHOLD = 5;   // 최저기온(°C)이 이 값 이하면 장갑/목도리 추가
const WARNING_COUNT = 3;    // 이 횟수 이상 까먹은 아이템은 ⚠ 표시 + 섹션 맨 위
const RECENT_LOG_LIMIT = 20;

const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토']; // Date.getDay() 순서
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];                          // 화면 표시 순서(월~일)

const TYPE_INFO = {
  always: { label: '항상', icon: '🔁' },
  weekly: { label: '요일별', icon: '📅' },
  once:   { label: '일회성', icon: '1️⃣' },
};

// 앱 전체 상태 (화면은 항상 이 값으로부터 다시 그린다)
const state = {
  items: [],                                  // 사용자가 등록한 아이템
  checks: { date: '', checked: [] },          // 오늘 체크한 아이템 id 목록
  forgets: [],                                // 까먹음 기록 [{ itemId, name, date }]
  weather: { status: 'loading', data: null, locationLabel: '' },
  modalOpen: false,
  lastToggledId: null,                        // 방금 체크한 항목 (애니메이션용)
  currentDateKey: '',                         // 지금 화면이 기준으로 삼는 날짜
};


/* ---------- 2. 유틸리티 ---------- */

/** Date를 로컬 시간 기준 'YYYY-MM-DD' 문자열로 변환 */
function toDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 사용자 입력을 HTML에 안전하게 넣기 위해 특수문자를 이스케이프 */
function escapeHTML(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, ch => map[ch]);
}

/** 요일 번호 배열 → '월·수·금' 형태 문자열 (월요일부터 정렬) */
function formatDays(days) {
  return DAY_ORDER.filter(d => days.includes(d)).map(d => WEEKDAY_NAMES[d]).join('·');
}

/** ISO 시간 문자열 → '12월 9일 (수) 08:12' */
function formatDateTime(iso) {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAY_NAMES[d.getDay()]}) ${hh}:${mm}`;
}

/** 간단한 고유 ID 생성 */
function createId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}


/* ---------- 3. 데이터 저장/불러오기 ---------- */

/** localStorage에서 JSON을 읽는다. 없거나 깨져 있으면 fallback 반환 */
function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.warn(`[깜빡] ${key} 불러오기 실패`, err);
    return fallback;
  }
}

/** 값을 JSON으로 localStorage에 저장 (저장 공간 부족 등 오류는 콘솔에만 기록) */
function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`[깜빡] ${key} 저장 실패`, err);
  }
}

/** 처음 실행할 때 넣어 둘 예시 아이템 */
function createSampleItems() {
  return [
    { id: createId(), name: '지갑', type: 'always', days: [] },
    { id: createId(), name: '열쇠', type: 'always', days: [] },
    { id: createId(), name: '휴대폰 충전기', type: 'always', days: [] },
    { id: createId(), name: '운동복', type: 'weekly', days: [1, 3, 5] },
  ];
}

/** 앱 시작 시 저장된 데이터를 모두 불러온다 (최초 실행이면 예시 데이터 생성) */
function loadData() {
  if (!loadJSON(STORAGE_KEYS.initialized, false)) {
    state.items = createSampleItems();
    saveItems();
    saveJSON(STORAGE_KEYS.initialized, true);
  } else {
    const items = loadJSON(STORAGE_KEYS.items, []);
    state.items = Array.isArray(items) ? items : [];
  }

  const checks = loadJSON(STORAGE_KEYS.checks, null);
  state.checks = checks && Array.isArray(checks.checked) ? checks : { date: '', checked: [] };

  const forgets = loadJSON(STORAGE_KEYS.forgets, []);
  state.forgets = Array.isArray(forgets) ? forgets : [];

  resetChecksIfNewDay();
}

function saveItems()   { saveJSON(STORAGE_KEYS.items, state.items); }
function saveChecks()  { saveJSON(STORAGE_KEYS.checks, state.checks); }
function saveForgets() { saveJSON(STORAGE_KEYS.forgets, state.forgets); }

/** 저장된 체크 상태가 오늘 것이 아니면 초기화한다. 초기화했으면 true */
function resetChecksIfNewDay() {
  const today = toDateKey();
  if (state.checks.date !== today) {
    state.checks = { date: today, checked: [] };
    saveChecks();
    return true;
  }
  return false;
}


/* ---------- 4. 날씨 ---------- */

/** Open-Meteo 날씨 코드(WMO) → 이모지 아이콘과 설명 */
function getWeatherIcon(code) {
  if (code === 0) return { icon: '☀️', text: '맑음' };
  if (code <= 2) return { icon: '🌤️', text: '구름 조금' };
  if (code === 3) return { icon: '☁️', text: '흐림' };
  if (code === 45 || code === 48) return { icon: '🌫️', text: '안개' };
  if (code >= 51 && code <= 57) return { icon: '🌦️', text: '이슬비' };
  if (code >= 61 && code <= 67) return { icon: '🌧️', text: '비' };
  if (code >= 71 && code <= 77) return { icon: '❄️', text: '눈' };
  if (code >= 80 && code <= 82) return { icon: '🌧️', text: '소나기' };
  if (code === 85 || code === 86) return { icon: '🌨️', text: '눈 소나기' };
  if (code >= 95) return { icon: '⛈️', text: '뇌우' };
  return { icon: '🌡️', text: '' };
}

/**
 * 브라우저 Geolocation으로 현재 위치를 얻는다.
 * 거부·실패·응답 없음(10초)이면 서울 좌표로 대신한다. 항상 resolve 되므로 앱이 멈추지 않는다.
 */
function getPosition() {
  return new Promise(resolve => {
    if (!('geolocation' in navigator)) {
      resolve(DEFAULT_LOCATION);
      return;
    }
    let settled = false;
    const finish = loc => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(loc);
    };
    // 권한 팝업을 사용자가 계속 무시하는 경우 대비
    const timer = setTimeout(() => finish(DEFAULT_LOCATION), 10000);

    navigator.geolocation.getCurrentPosition(
      pos => finish({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: '현재 위치' }),
      () => finish(DEFAULT_LOCATION),
      { timeout: 8000, maximumAge: 30 * 60 * 1000 }
    );
  });
}

/** Open-Meteo API에서 오늘 날씨(현재 기온, 최저/최고, 강수확률)를 가져온다 */
async function fetchWeather(loc) {
  const params = new URLSearchParams({
    latitude: loc.lat.toFixed(4),
    longitude: loc.lon.toFixed(4),
    current: 'temperature_2m,weather_code',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto',
    forecast_days: '1',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();

    const data = {
      temp: json.current?.temperature_2m,
      code: json.current?.weather_code,
      max: json.daily?.temperature_2m_max?.[0],
      min: json.daily?.temperature_2m_min?.[0],
      rainProb: json.daily?.precipitation_probability_max?.[0],
    };
    if (typeof data.temp !== 'number' || typeof data.min !== 'number') {
      throw new Error('날씨 응답 형식이 올바르지 않음');
    }
    if (typeof data.rainProb !== 'number') data.rainProb = 0;
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 테스트용 가짜 날씨: 주소에 ?rain=70&min=2 처럼 붙이면 API 대신 이 값을 사용한다.
 * (날씨 규칙이 제대로 동작하는지 맑은 날에도 확인하기 위한 기능)
 */
function getMockWeather() {
  const params = new URLSearchParams(location.search);
  if (!params.has('rain') && !params.has('min')) return null;
  const rainProb = Number(params.get('rain') ?? 0);
  const min = Number(params.get('min') ?? 10);
  return {
    temp: min + 3,
    code: rainProb >= RAIN_THRESHOLD ? 61 : 1,
    max: min + 8,
    min,
    rainProb,
  };
}

/** 위치 → 날씨 순서로 불러와 state에 반영한다. 실패해도 오류 메시지만 표시 */
async function loadWeather() {
  state.weather = { status: 'loading', data: null, locationLabel: '' };
  renderWeather();

  const mock = getMockWeather();
  if (mock) {
    state.weather = { status: 'ok', data: mock, locationLabel: '테스트 날씨' };
  } else {
    try {
      const loc = await getPosition();
      const data = await fetchWeather(loc);
      state.weather = { status: 'ok', data, locationLabel: loc.label };
    } catch (err) {
      console.warn('[깜빡] 날씨 불러오기 실패', err);
      state.weather = { status: 'error', data: null, locationLabel: '' };
    }
  }

  renderWeather();
  renderToday(); // 날씨 규칙 아이템(우산 등) 반영
}


/* ---------- 5. 오늘 목록 계산 ---------- */

/** 오늘 날씨에 따라 자동으로 추가할 아이템 목록 (날씨 정보가 없으면 빈 배열) */
function getWeatherItems() {
  const { status, data } = state.weather;
  if (status !== 'ok' || !data) return [];

  const list = [];
  if (data.rainProb >= RAIN_THRESHOLD) {
    list.push({ id: 'weather-umbrella', name: '☂️ 우산', type: 'weather', reason: `강수확률 ${data.rainProb}%` });
  }
  if (data.min <= COLD_THRESHOLD) {
    list.push({ id: 'weather-warm', name: '🧤 장갑/목도리', type: 'weather', reason: `최저기온 ${Math.round(data.min)}°C` });
  }
  return list;
}

/** 까먹음 기록을 아이템 id별로 묶어 { id: { itemId, name, count, last } } 형태로 반환 */
function getForgetStats() {
  const stats = {};
  state.forgets.forEach(f => {
    if (!stats[f.itemId]) stats[f.itemId] = { itemId: f.itemId, name: f.name, count: 0, last: f.date };
    const s = stats[f.itemId];
    s.count += 1;
    s.name = f.name;           // 가장 최근 이름으로 표시
    if (f.date > s.last) s.last = f.date;
  });
  return stats;
}

/** 각 아이템에 까먹은 횟수를 붙이고, 3회 이상인 아이템을 맨 위로 정렬 (나머지 순서는 유지) */
function sortByWarning(list) {
  const stats = getForgetStats();
  return list
    .map((item, index) => ({ ...item, forgetCount: stats[item.id]?.count || 0, order: index }))
    .sort((a, b) => {
      const aWarn = a.forgetCount >= WARNING_COUNT ? 1 : 0;
      const bWarn = b.forgetCount >= WARNING_COUNT ? 1 : 0;
      return bWarn - aWarn || a.order - b.order;
    });
}

/**
 * 오늘 화면에 보여줄 목록을 계산한다.
 *  - extra: 오늘만 추가된 것 (요일별 중 오늘 해당 + 일회성 + 날씨 규칙)
 *  - daily: 매일 챙기는 것 (항상)
 */
function getTodayList(date = new Date()) {
  const dow = date.getDay();
  const extra = [];

  state.items.forEach(item => {
    if (item.type === 'weekly' && item.days.includes(dow)) {
      extra.push({ ...item, reason: `📅 ${formatDays(item.days)}` });
    } else if (item.type === 'once') {
      extra.push({ ...item, reason: '1️⃣ 이번 한 번만' });
    }
  });
  extra.push(...getWeatherItems());

  const daily = state.items.filter(item => item.type === 'always').map(item => ({ ...item, reason: '' }));

  return { extra: sortByWarning(extra), daily: sortByWarning(daily) };
}


/* ---------- 6. 사용자 동작 ---------- */

/** 항목 체크/해제 */
function toggleCheck(id) {
  resetChecksIfNewDay();
  const checked = state.checks.checked;
  const index = checked.indexOf(id);
  if (index >= 0) {
    checked.splice(index, 1);
  } else {
    checked.push(id);
  }
  saveChecks();
  state.lastToggledId = id;
  renderToday();
}

/**
 * "다 챙겼어요" 처리
 *  - 모든 항목이 체크되어 있어야만 동작
 *  - 일회성 아이템 삭제 → 체크 초기화 → 완료 화면 표시
 */
function completeOuting() {
  const { extra, daily } = getTodayList();
  const all = [...extra, ...daily];
  const checked = new Set(state.checks.checked);
  if (all.length === 0 || all.some(item => !checked.has(item.id))) return;

  const onceItems = state.items.filter(item => item.type === 'once');
  state.items = state.items.filter(item => item.type !== 'once');
  saveItems();

  state.checks = { date: toDateKey(), checked: [] };
  saveChecks();

  closeModal();
  renderAll();
  showDoneOverlay(onceItems);
}

/** "까먹었어요" — 해당 아이템의 까먹은 횟수 +1, 날짜 기록 */
function recordForget(id) {
  const { extra, daily } = getTodayList();
  const item = [...extra, ...daily].find(i => i.id === id);
  if (!item) return;

  state.forgets.push({ itemId: id, name: item.name, date: new Date().toISOString() });
  saveForgets();

  const count = getForgetStats()[id].count;
  const warn = count >= WARNING_COUNT ? ' ⚠ 맨 위로 올릴게요' : '';
  showToast(`'${item.name}' 까먹음 기록 (총 ${count}회)${warn}`);
  renderToday();
  renderHistory();
}

/** 새 아이템 추가. 입력값이 잘못되면 오류 메시지 문자열을, 성공하면 null을 반환 */
function addItem(name, type, days) {
  const trimmed = name.trim();
  if (!trimmed) return '이름을 입력해 주세요.';
  if (!TYPE_INFO[type]) return '종류를 선택해 주세요.';
  if (type === 'weekly' && days.length === 0) return '요일별 아이템은 요일을 하나 이상 골라 주세요.';

  state.items.push({
    id: createId(),
    name: trimmed,
    type,
    days: type === 'weekly' ? days : [],
  });
  saveItems();
  renderAll();
  return null;
}

/** 아이템 삭제 (확인 후) */
function deleteItem(id) {
  const item = state.items.find(i => i.id === id);
  if (!item) return;
  if (!confirm(`'${item.name}'을(를) 삭제할까요?`)) return;

  state.items = state.items.filter(i => i.id !== id);
  state.checks.checked = state.checks.checked.filter(cid => cid !== id);
  saveItems();
  saveChecks();
  renderAll();
  showToast(`'${item.name}' 삭제했어요`);
}

/** 까먹음 기록 전체 삭제 */
function clearHistory() {
  if (state.forgets.length === 0) return;
  if (!confirm('까먹은 기록을 모두 지울까요?')) return;
  state.forgets = [];
  saveForgets();
  renderAll();
  showToast('기록을 모두 지웠어요');
}


/* ---------- 7. 렌더링 ---------- */

/** 오늘 날짜와 요일 표시 */
function renderHeader() {
  const now = new Date();
  document.getElementById('today-date').textContent = `${now.getMonth() + 1}월 ${now.getDate()}일`;
  document.getElementById('today-weekday').textContent = `${WEEKDAY_NAMES[now.getDay()]}요일`;
}

/** 날씨 요약 영역 표시 (불러오는 중 / 실패 / 성공) */
function renderWeather() {
  const el = document.getElementById('weather');
  const { status, data, locationLabel } = state.weather;

  if (status === 'loading') {
    el.innerHTML = '<span class="weather-msg">⏳ 날씨 불러오는 중…</span>';
    return;
  }
  if (status === 'error' || !data) {
    el.innerHTML = '<span class="weather-msg">⚠️ 날씨 정보를 불러올 수 없음</span>';
    return;
  }

  const { icon, text } = getWeatherIcon(data.code);
  const rainClass = data.rainProb >= RAIN_THRESHOLD ? 'weather-rain' : '';
  el.innerHTML = `
    <div class="weather-main">
      <span class="weather-icon" title="${escapeHTML(text)}">${icon}</span>
      <span class="weather-temp">${Math.round(data.temp)}°</span>
    </div>
    <div class="weather-detail">
      ${Math.round(data.min)}° / ${Math.round(data.max)}° ·
      <span class="${rainClass}">☔ ${data.rainProb}%</span>
    </div>
    <div class="weather-loc">${escapeHTML(locationLabel)}</div>`;
}

/** 체크 항목 하나의 HTML */
function renderCheckItemHTML(item, checkedSet) {
  const isChecked = checkedSet.has(item.id);
  const isWarn = item.forgetCount >= WARNING_COUNT;
  const classes = ['check-item'];
  if (isChecked) classes.push('checked');
  if (item.id === state.lastToggledId) classes.push('pop');

  const reasons = [];
  if (isWarn) reasons.push(`<span class="warn-badge">⚠ ${item.forgetCount}번 까먹음</span>`);
  if (item.reason) reasons.push(escapeHTML(item.reason));

  return `
    <li class="${classes.join(' ')}">
      <button class="check-main" type="button" data-action="toggle" data-id="${escapeHTML(item.id)}"
              aria-pressed="${isChecked}">
        <span class="check-box" aria-hidden="true">✓</span>
        <span class="check-text">
          <span class="check-name">${isWarn ? '⚠ ' : ''}${escapeHTML(item.name)}</span>
          ${reasons.length ? `<span class="check-reason">${reasons.join(' · ')}</span>` : ''}
        </span>
      </button>
      <button class="forget-btn" type="button" data-action="forget" data-id="${escapeHTML(item.id)}"
              aria-label="${escapeHTML(item.name)} 까먹었어요">까먹었어요</button>
    </li>`;
}

/** 섹션(제목 + 항목 목록) HTML */
function renderSectionHTML(title, kind, list, checkedSet) {
  const done = list.filter(item => checkedSet.has(item.id)).length;
  return `
    <section class="section section-${kind}">
      <div class="section-head">
        <h3 class="section-title">${title}</h3>
        <span class="section-count">${done}/${list.length}</span>
      </div>
      <ul class="check-list">
        ${list.map(item => renderCheckItemHTML(item, checkedSet)).join('')}
      </ul>
    </section>`;
}

/** 오늘의 체크리스트 전체 HTML (메인 화면과 외출 팝업에서 함께 사용) */
function renderChecklistHTML() {
  const { extra, daily } = getTodayList();
  const all = [...extra, ...daily];
  const checkedSet = new Set(state.checks.checked);

  if (all.length === 0) {
    return `
      <div class="empty-state">
        <span class="big">🫙</span>
        챙길 물건이 아직 없어요.<br>아이템 관리 탭에서 추가해 보세요.
      </div>`;
  }

  const remaining = all.filter(item => !checkedSet.has(item.id)).length;
  const percent = Math.round(((all.length - remaining) / all.length) * 100);
  let html = '';

  if (extra.length) {
    html += renderSectionHTML('✨ 오늘 추가된 것', 'extra', extra, checkedSet);
  } else {
    html += '<p class="same-as-usual">👌 오늘은 평소와 같아요</p>';
  }
  if (daily.length) {
    html += renderSectionHTML('🎒 매일 챙기는 것', 'daily', daily, checkedSet);
  }

  html += `
    <div class="done-bar">
      <div class="progress" aria-hidden="true"><div class="progress-fill" style="width:${percent}%"></div></div>
      <button class="btn-done" type="button" data-action="done" ${remaining > 0 ? 'disabled' : ''}>
        다 챙겼어요 ${remaining > 0 ? '' : '✨'}
        ${remaining > 0 ? `<small>${remaining}개 남았어요</small>` : ''}
      </button>
    </div>`;
  return html;
}

/** 오늘의 체크 화면(그리고 열려 있다면 외출 팝업)을 다시 그린다 */
function renderToday() {
  const html = renderChecklistHTML();
  document.getElementById('today-list').innerHTML = html;
  if (state.modalOpen) {
    document.getElementById('modal-list').innerHTML = html;
  }
  state.lastToggledId = null; // 애니메이션은 한 번만
}

/** 아이템 관리 화면: 종류별로 묶어서 목록 표시 */
function renderManage() {
  const el = document.getElementById('manage-list');
  el.innerHTML = Object.entries(TYPE_INFO).map(([type, info]) => {
    const list = state.items.filter(item => item.type === type);
    const rows = list.map(item => `
      <li class="manage-item">
        <span class="manage-name">
          ${escapeHTML(item.name)}
          ${type === 'weekly' ? `<span class="manage-days">${formatDays(item.days)}</span>` : ''}
        </span>
        <button class="btn-delete" type="button" data-action="delete-item" data-id="${escapeHTML(item.id)}"
                aria-label="${escapeHTML(item.name)} 삭제">🗑️</button>
      </li>`).join('');

    return `
      <div class="card manage-group">
        <h2 class="card-title">${info.icon} ${info.label} <span class="count">${list.length}개</span></h2>
        ${list.length ? `<ul class="manage-list">${rows}</ul>` : '<p class="manage-empty">아직 없어요</p>'}
      </div>`;
  }).join('');
}

/** 기록 화면: 까먹은 횟수 막대그래프 + 최근 기록 목록 */
function renderHistory() {
  const chart = document.getElementById('forget-chart');
  const log = document.getElementById('forget-log');
  const stats = Object.values(getForgetStats()).sort((a, b) => b.count - a.count || (b.last > a.last ? 1 : -1));

  if (stats.length === 0) {
    chart.innerHTML = '<p class="history-empty">아직 까먹은 기록이 없어요 👏</p>';
  } else {
    const max = stats[0].count;
    chart.innerHTML = stats.map(s => {
      const warn = s.count >= WARNING_COUNT;
      return `
        <div class="bar-row ${warn ? 'warn' : ''}">
          <span class="bar-label" title="${escapeHTML(s.name)}">${warn ? '⚠ ' : ''}${escapeHTML(s.name)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${(s.count / max) * 100}%"></div></div>
          <span class="bar-count">${s.count}회</span>
        </div>`;
    }).join('');
  }

  const recent = state.forgets.slice(-RECENT_LOG_LIMIT).reverse();
  log.innerHTML = recent.length
    ? recent.map(f => `
        <li><span>${escapeHTML(f.name)}</span><time datetime="${escapeHTML(f.date)}">${formatDateTime(f.date)}</time></li>`).join('')
    : '<li class="history-empty">기록이 없어요</li>';

  document.getElementById('btn-clear-history').hidden = state.forgets.length === 0;
}

/** 모든 화면을 다시 그린다 */
function renderAll() {
  renderHeader();
  renderToday();
  renderManage();
  renderHistory();
}


/* ---------- 8. 화면 전환 / 팝업 / 안내 메시지 ---------- */

/** 하단 탭 전환 */
function switchTab(name) {
  document.querySelectorAll('.view').forEach(view => {
    view.classList.toggle('active', view.id === `view-${name}`);
  });
  document.querySelectorAll('.tab').forEach(tab => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  window.scrollTo({ top: 0 });
}

/** "지금 외출하기" — NFC 태그/위치 감지를 흉내 내어 체크 화면을 팝업으로 띄운다 */
function openModal() {
  state.modalOpen = true;
  document.getElementById('leave-modal').hidden = false;
  document.body.classList.add('no-scroll');
  renderToday();
  if (navigator.vibrate) navigator.vibrate([60, 40, 60]); // 지원 기기에서 진동
  document.querySelector('#leave-modal .modal-close').focus();
}

/** 외출 팝업 닫기 */
function closeModal() {
  if (!state.modalOpen) return;
  state.modalOpen = false;
  document.getElementById('leave-modal').hidden = true;
  document.getElementById('modal-list').innerHTML = '';
  document.body.classList.remove('no-scroll');
}

let doneTimer = null;

/** 완료 화면 표시 (정리한 일회성 아이템 안내 포함, 4초 뒤 자동으로 닫힘) */
function showDoneOverlay(onceItems) {
  const detail = document.getElementById('done-detail');
  detail.textContent = onceItems.length
    ? `일회성 ${onceItems.length}개(${onceItems.map(i => i.name).join(', ')})를 목록에서 정리했어요`
    : '';
  document.getElementById('done-overlay').hidden = false;
  document.body.classList.add('no-scroll');
  clearTimeout(doneTimer);
  doneTimer = setTimeout(hideDoneOverlay, 4000);
}

function hideDoneOverlay() {
  clearTimeout(doneTimer);
  document.getElementById('done-overlay').hidden = true;
  document.body.classList.remove('no-scroll');
}

let toastTimer = null;

/** 화면 아래에 잠깐 뜨는 안내 메시지 */
function showToast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}


/* ---------- 9. 이벤트 연결 / 초기화 ---------- */

/** data-action 속성을 가진 버튼 클릭을 한 곳에서 처리 (이벤트 위임) */
function handleActionClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, id } = target.dataset;

  switch (action) {
    case 'toggle':        toggleCheck(id); break;
    case 'forget':        recordForget(id); break;
    case 'done':          completeOuting(); break;
    case 'open-modal':    openModal(); break;
    case 'close-modal':   closeModal(); break;
    case 'close-done':    hideDoneOverlay(); break;
    case 'delete-item':   deleteItem(id); break;
    case 'clear-history': clearHistory(); break;
  }
}

/** 아이템 추가 폼 동작 연결 */
function setupForm() {
  const form = document.getElementById('add-form');
  const nameInput = document.getElementById('item-name');
  const dayPicker = document.getElementById('day-picker');
  const errorEl = document.getElementById('form-error');

  // 종류가 '요일별'일 때만 요일 선택 표시
  form.addEventListener('change', event => {
    if (event.target.name === 'type') {
      dayPicker.hidden = event.target.value !== 'weekly';
    }
    errorEl.textContent = '';
  });
  nameInput.addEventListener('input', () => { errorEl.textContent = ''; });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const type = form.querySelector('input[name="type"]:checked').value;
    const days = [...form.querySelectorAll('input[name="day"]:checked')].map(cb => Number(cb.value));
    const error = addItem(nameInput.value, type, days);

    if (error) {
      errorEl.textContent = `⚠️ ${error}`;
      if (!nameInput.value.trim()) nameInput.focus();
      return;
    }

    showToast(`'${nameInput.value.trim()}' 추가했어요 (${TYPE_INFO[type].label})`);
    nameInput.value = '';
    form.querySelectorAll('input[name="day"]').forEach(cb => { cb.checked = false; });
    nameInput.focus();
  });
}

/** 날짜가 바뀌었는지 확인하고, 바뀌었으면 체크 초기화 + 화면/날씨 갱신 */
function checkDateChange() {
  const today = toDateKey();
  if (today === state.currentDateKey) return;
  state.currentDateKey = today;
  resetChecksIfNewDay();
  renderAll();
  loadWeather();
}

/** 이벤트 연결 */
function setupEvents() {
  document.addEventListener('click', handleActionClick);

  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  // 팝업 바깥(어두운 배경) 클릭 시 닫기
  document.getElementById('leave-modal').addEventListener('click', event => {
    if (event.target.id === 'leave-modal') closeModal();
  });
  document.getElementById('done-overlay').addEventListener('click', event => {
    if (event.target.id === 'done-overlay') hideDoneOverlay();
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      hideDoneOverlay();
      closeModal();
    }
  });

  // 앱을 켜 둔 채 자정이 지나거나, 다음 날 다시 열었을 때 체크 초기화
  setInterval(checkDateChange, 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkDateChange();
  });

  setupForm();
}

/** 앱 시작 */
function init() {
  loadData();
  state.currentDateKey = toDateKey();
  setupEvents();
  renderAll();
  loadWeather();
}

document.addEventListener('DOMContentLoaded', init);
