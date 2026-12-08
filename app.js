'use strict';

/* =========================================================
 * 깜빡 — 외출 체크리스트
 * 프레임워크 없이 순수 JavaScript로 작성한 단일 페이지 앱
 *
 *  1. 상수 / 상태
 *  2. 유틸리티 (날짜, 문자열)
 *  3. 데이터 저장/불러오기 (localStorage, 사용자별)
 *  4. 로그인 / 회원가입
 *  5. 별자리 / 행운의 아이템
 *  6. 날씨 (Geolocation + Open-Meteo)
 *  7. 오늘 목록 계산
 *  8. 사용자 동작 (체크, 완료, 까먹음, 아이템 추가/삭제)
 *  9. 렌더링
 * 10. 화면 전환 / 팝업 / 확인 창 / 안내 메시지
 * 11. 이벤트 연결 / 초기화
 * ========================================================= */


/* ---------- 1. 상수 / 상태 ---------- */

// 모든 사용자가 함께 쓰는 키
const GLOBAL_KEYS = {
  users: 'kkambbak.users',      // { 아이디(소문자): { id, salt, hash, birth, createdAt } }
  session: 'kkambbak.session',  // 로그인한 아이디(소문자)
};

// 로그인 기능이 생기기 전 버전에서 쓰던 키 (첫 회원가입 때 그 사용자에게 옮겨 준다)
const LEGACY_KEYS = {
  items: 'kkambbak.items',
  checks: 'kkambbak.checks',
  forgets: 'kkambbak.forgets',
  initialized: 'kkambbak.initialized',
};

const ID_PATTERN = /^[A-Za-z0-9_]{4,20}$/;
const PASSWORD_MIN = 6;

/*
 * 서양 별자리: 시작 날짜(월, 일) 순서 + 행운의 아이템 후보
 * (재미 요소이므로 아이템 목록은 자유롭게 바꿔도 된다)
 */
const ZODIAC_SIGNS = [
  { name: '물병자리', symbol: '♒', start: [1, 20],
    items: ['하늘색 손수건', '보조배터리', '민트 사탕', '작은 수첩', '은색 액세서리', '무선 이어폰'] },
  { name: '물고기자리', symbol: '♓', start: [2, 19],
    items: ['텀블러', '핸드크림', '파란색 볼펜', '립밤', '손거울', '좋아하는 향수'] },
  { name: '양자리', symbol: '♈', start: [3, 21],
    items: ['빨간 머리끈', '편한 운동화', '초콜릿', '선글라스', '에너지바', '스포츠 양말'] },
  { name: '황소자리', symbol: '♉', start: [4, 20],
    items: ['핸드크림', '초록색 펜', '견과류 간식', '면 손수건', '동전지갑', '향 좋은 립밤'] },
  { name: '쌍둥이자리', symbol: '♊', start: [5, 21],
    items: ['읽을 책 한 권', '노란 포스트잇', '껌', '유선 이어폰', '볼펜 두 자루', '카드지갑'] },
  { name: '게자리', symbol: '♋', start: [6, 22],
    items: ['물티슈', '가족 사진', '티백 하나', '은색 반지', '손거울', '쿠키'] },
  { name: '사자자리', symbol: '♌', start: [7, 23],
    items: ['선글라스', '금색 액세서리', '향수', '오렌지 사탕', '모자', '빗'] },
  { name: '처녀자리', symbol: '♍', start: [8, 23],
    items: ['물티슈', '메모장', '안경닦이', '비타민', '손소독제', '다이어리'] },
  { name: '천칭자리', symbol: '♎', start: [9, 23],
    items: ['향수', '분홍색 소품', '립밤', '손거울', '예쁜 손수건', '꽃무늬 파우치'] },
  { name: '전갈자리', symbol: '♏', start: [10, 23],
    items: ['검은색 볼펜', '다크초콜릿', '보조배터리', '열쇠고리', '와인색 소품', '립밤'] },
  { name: '사수자리', symbol: '♐', start: [11, 23],
    items: ['접이식 장바구니', '보라색 볼펜', '간식', '책갈피', '편한 운동화', '여행용 파우치'] },
  { name: '염소자리', symbol: '♑', start: [12, 22],
    items: ['손목시계', '다이어리', '갈색 카드지갑', '견과류', '텀블러', '계획 메모'] },
];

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
  user: null,                                 // 로그인한 사용자 { id, birth, ... }
  authMode: 'login',                          // 'login' | 'signup'
  weatherStarted: false,                      // 날씨는 앱을 연 뒤 한 번만 불러온다
  items: [],                                // 사용자가 등록한 아이템
  checks: { date: '', checked: [] },          // 외출 체크리스트에서 체크한 아이템 id 목록
  picks: { date: '', ids: [] },               // 오늘의 추천에서 '목록에 추가'한 아이템 id 목록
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

/** 사용자별 저장 키: 'kkambbak.u.<아이디>.<이름>' (사용자마다 아이템·기록이 따로 저장됨) */
function userKey(name, userKeyId = state.user.key) {
  return `kkambbak.u.${userKeyId}.${name}`;
}

/** 로그인한 사용자의 데이터를 모두 불러온다 (처음이면 예시 데이터 생성) */
function loadData() {
  if (!loadJSON(userKey('initialized'), false)) {
    state.items = createSampleItems();
    state.forgets = [];
    state.checks = { date: '', checked: [] };
    saveItems();
    saveForgets();
    saveJSON(userKey('initialized'), true);
  } else {
    const items = loadJSON(userKey('items'), []);
    state.items = Array.isArray(items) ? items : [];

    const forgets = loadJSON(userKey('forgets'), []);
    state.forgets = Array.isArray(forgets) ? forgets : [];
  }

  const checks = loadJSON(userKey('checks'), null);
  state.checks = checks && Array.isArray(checks.checked) ? checks : { date: '', checked: [] };

  const picks = loadJSON(userKey('picks'), null);
  state.picks = picks && Array.isArray(picks.ids) ? picks : { date: '', ids: [] };

  // 예전 버전에서 만든 일회성 아이템에는 날짜가 없으므로 오늘 추가한 것으로 본다
  let changed = false;
  state.items.forEach(item => {
    if (item.type === 'once' && !item.createdDate) {
      item.createdDate = toDateKey();
      changed = true;
    }
  });
  if (changed) saveItems();

  resetDailyIfNewDay();
}

function saveItems()   { saveJSON(userKey('items'), state.items); }
function saveChecks()  { saveJSON(userKey('checks'), state.checks); }
function saveForgets() { saveJSON(userKey('forgets'), state.forgets); }
function savePicks()   { saveJSON(userKey('picks'), state.picks); }

/**
 * 날짜가 바뀌었으면 하루 단위 데이터를 정리한다.
 *  - 외출 체크 상태 초기화
 *  - 오늘의 추천에서 목록에 추가한 것 초기화
 *  - 오늘이 아닌 날 추가한 일회성 아이템 자동 삭제
 */
function resetDailyIfNewDay() {
  const today = toDateKey();
  if (state.checks.date !== today) {
    state.checks = { date: today, checked: [] };
    saveChecks();
  }
  if (state.picks.date !== today) {
    state.picks = { date: today, ids: [] };
    savePicks();
  }
  const before = state.items.length;
  state.items = state.items.filter(item => item.type !== 'once' || item.createdDate === today);
  if (state.items.length !== before) saveItems();
}

/**
 * 로그인 기능이 생기기 전에 쓰던 데이터가 있으면 새로 가입한 사용자에게 옮긴다.
 * (기존에 쓰던 아이템·기록이 사라지지 않도록, 처음 가입하는 한 명에게만 적용)
 */
function migrateLegacyData(userKeyId) {
  if (localStorage.getItem(LEGACY_KEYS.items) === null) return;
  ['items', 'checks', 'forgets'].forEach(name => {
    const raw = localStorage.getItem(LEGACY_KEYS[name]);
    if (raw !== null) localStorage.setItem(userKey(name, userKeyId), raw);
  });
  saveJSON(userKey('initialized', userKeyId), true);
  Object.values(LEGACY_KEYS).forEach(key => localStorage.removeItem(key));
}


/* ---------- 4. 로그인 / 회원가입 ---------- */
/*
 * 백엔드가 없으므로 계정은 이 브라우저의 localStorage에만 저장된다.
 * 비밀번호는 원문 대신 "무작위 salt + SHA-256 해시"로 저장한다.
 */

function loadUsers() {
  const users = loadJSON(GLOBAL_KEYS.users, {});
  return users && typeof users === 'object' ? users : {};
}

/** 바이트 배열 → 16진수 문자열 */
function toHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** 무작위 salt 생성 (같은 비밀번호라도 사용자마다 다른 해시가 나오게 함) */
function createSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

/** 비밀번호 해시. Web Crypto(SHA-256)를 쓰고, 지원하지 않는 환경에서만 간단한 해시로 대신한다 */
async function hashPassword(password, salt) {
  const text = `${salt}:${password}`;
  if (window.crypto && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return toHex(new Uint8Array(digest));
  }
  // 대체용 (FNV-1a 변형): 보안용으로는 약하지만 원문 저장은 피한다
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 16777619);
    h2 = Math.imul(h2 + text.charCodeAt(i), 2246822519);
  }
  return `weak-${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

/** 생년월일 검사: 올바른 날짜이고, 1900년 이후 ~ 오늘 이전인지 */
function validateBirth(birth) {
  if (!birth) return '생년월일을 입력해 주세요.';
  const date = new Date(`${birth}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '생년월일 형식이 올바르지 않아요.';
  if (birth < '1900-01-01' || birth > toDateKey()) return '생년월일을 다시 확인해 주세요.';
  return null;
}

/** 회원가입. 성공하면 사용자 객체, 실패하면 { error } */
async function signup(id, password, birth) {
  if (!ID_PATTERN.test(id)) return { error: '아이디는 영문·숫자·_ 4~20자로 만들어 주세요.' };
  if (password.length < PASSWORD_MIN) return { error: `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.` };
  const birthError = validateBirth(birth);
  if (birthError) return { error: birthError };

  const users = loadUsers();
  const key = id.toLowerCase();
  if (users[key]) return { error: '이미 있는 아이디예요. 로그인해 주세요.' };

  const salt = createSalt();
  const user = { id, key, salt, hash: await hashPassword(password, salt), birth, createdAt: new Date().toISOString() };
  users[key] = user;
  saveJSON(GLOBAL_KEYS.users, users);
  migrateLegacyData(key);
  return { user };
}

/** 로그인. 성공하면 사용자 객체, 실패하면 { error } */
async function login(id, password) {
  if (!id || !password) return { error: '아이디와 비밀번호를 입력해 주세요.' };
  const user = loadUsers()[id.toLowerCase()];
  // 아이디가 없는지 비밀번호가 틀렸는지 구분하지 않고 같은 메시지를 보여준다
  if (!user || (await hashPassword(password, user.salt)) !== user.hash) {
    return { error: '아이디 또는 비밀번호가 맞지 않아요.' };
  }
  return { user };
}

/** 로그인 처리 후 앱 화면으로 전환 */
function startSession(user) {
  saveJSON(GLOBAL_KEYS.session, user.key);
  state.user = user;
  state.modalOpen = false;
  loadData();
  state.currentDateKey = toDateKey();

  document.getElementById('auth-screen').hidden = true;
  document.querySelector('.app').hidden = false;
  switchTab('today');
  renderAll();

  if (!state.weatherStarted) {
    state.weatherStarted = true;
    loadWeather();
  }
}

/** 로그아웃: 세션을 지우고 로그인 화면으로 */
function logout() {
  localStorage.removeItem(GLOBAL_KEYS.session);
  closeModal();
  state.user = null;
  state.items = [];
  state.forgets = [];
  state.checks = { date: '', checked: [] };
  showAuthScreen();
  showToast('로그아웃했어요');
}

/** 로그인/회원가입 화면 표시 */
function showAuthScreen() {
  document.querySelector('.app').hidden = true;
  document.getElementById('auth-screen').hidden = false;
  document.getElementById('auth-form').reset();
  document.getElementById('zodiac-preview').textContent = '';
  setAuthMode('login');
}

/** 로그인 ↔ 회원가입 탭 전환 */
function setAuthMode(mode) {
  state.authMode = mode;
  const isSignup = mode === 'signup';
  document.querySelectorAll('.auth-tab').forEach(tab => {
    const active = tab.dataset.authMode === mode;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  document.getElementById('birth-field').hidden = !isSignup;
  document.getElementById('auth-pw').autocomplete = isSignup ? 'new-password' : 'current-password';
  document.getElementById('auth-submit').textContent = isSignup ? '가입하고 시작하기' : '로그인';
  document.getElementById('auth-error').textContent = '';
}

/** 지난번에 로그인한 사용자가 있으면 그대로 이어서 쓴다 */
function restoreSession() {
  const key = loadJSON(GLOBAL_KEYS.session, null);
  const user = key ? loadUsers()[key] : null;
  if (user) {
    startSession(user);
  } else {
    showAuthScreen();
  }
}


/* ---------- 5. 별자리 / 행운의 아이템 ---------- */

/** 생년월일('YYYY-MM-DD') → 별자리 정보 */
function getZodiac(birth) {
  const [, month, day] = birth.split('-').map(Number);
  const md = month * 100 + day;
  // 1월 1일~1월 19일은 시작 날짜가 앞선 별자리가 없으므로 염소자리
  let sign = ZODIAC_SIGNS[ZODIAC_SIGNS.length - 1];
  ZODIAC_SIGNS.forEach(s => {
    if (md >= s.start[0] * 100 + s.start[1]) sign = s;
  });
  return sign;
}

/** 문자열 → 0 이상의 정수 (같은 입력이면 항상 같은 값) */
function hashString(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/**
 * 오늘의 행운의 아이템: 별자리 후보 중 하나를 날짜에 따라 고른다.
 * 하루 동안은 같은 아이템이고, 날짜가 바뀌면 달라진다.
 */
function getLuckyItem(date = new Date()) {
  if (!state.user || !state.user.birth) return null;
  const sign = getZodiac(state.user.birth);
  const pick = sign.items[hashString(`${toDateKey(date)}|${sign.name}`) % sign.items.length];
  return {
    id: `lucky:${pick}`,
    name: `🍀 ${pick}`,
    type: 'lucky',
    reason: `${sign.symbol} ${sign.name} 행운의 아이템`,
  };
}



/* ---------- 6. 날씨 ---------- */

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


/* ---------- 7. 오늘 목록 계산 ---------- */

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

/** 오늘의 추천 후보: 날씨 규칙 아이템 + 별자리 행운의 아이템 */
function getRecommendationCandidates(date = new Date()) {
  const candidates = [...getWeatherItems()];
  const lucky = getLuckyItem(date);
  if (lucky) candidates.push(lucky);
  return candidates;
}

/**
 * 오늘 화면에 보여줄 목록을 계산한다.
 *  - list: 오늘의 목록 (외출할 때 체크할 물건)
 *      · 항상 아이템
 *      · 요일별 아이템 중 오늘 요일에 해당하는 것 (자동)
 *      · 오늘 추가한 일회성 아이템 (자동, 날짜가 바뀌면 삭제됨)
 *      · 오늘의 추천에서 '목록에 추가'한 것
 *  - recommendations: 오늘의 추천 중 아직 목록에 추가하지 않은 것
 */
function getTodayList(date = new Date()) {
  const dow = date.getDay();
  const today = toDateKey(date);
  const picked = new Set(state.picks.ids);
  const candidates = getRecommendationCandidates(date);

  // 평소와 다른 물건(요일별·일회성·추천에서 추가)은 앞쪽에 강조해서 보여준다
  const special = [];
  state.items.forEach(item => {
    if (item.type === 'weekly' && item.days.includes(dow)) {
      special.push({ ...item, reason: `📅 ${formatDays(item.days)}` });
    } else if (item.type === 'once' && item.createdDate === today) {
      special.push({ ...item, reason: '1️⃣ 오늘만' });
    }
  });
  candidates
    .filter(item => picked.has(item.id))
    .forEach(item => special.push({ ...item, picked: true }));

  const always = state.items
    .filter(item => item.type === 'always')
    .map(item => ({ ...item, reason: '' }));

  return {
    list: sortByWarning([...special, ...always]),
    recommendations: candidates.filter(item => !picked.has(item.id)),
  };
}


/* ---------- 8. 사용자 동작 ---------- */

/** 오늘의 추천에서 '목록에 추가' */
function pickRecommendation(id) {
  resetDailyIfNewDay();
  const item = getRecommendationCandidates().find(i => i.id === id);
  if (!item) return;
  if (!state.picks.ids.includes(id)) state.picks.ids.push(id);
  savePicks();
  state.lastToggledId = id;
  renderToday();
  showToast(`'${item.name}' 오늘의 목록에 추가했어요`);
}

/** 추천에서 추가했던 아이템을 오늘의 목록에서 빼기 (다시 추천으로 돌아감) */
function unpickRecommendation(id) {
  state.picks.ids = state.picks.ids.filter(pid => pid !== id);
  state.checks.checked = state.checks.checked.filter(cid => cid !== id);
  savePicks();
  saveChecks();
  renderToday();
}

/** 외출 체크리스트에서 항목 체크/해제 */
function toggleCheck(id) {
  resetDailyIfNewDay();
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
 *  - 오늘의 목록이 모두 체크되어 있어야만 동작
 *  - 체크 초기화 → 팝업 닫기 → 완료 화면 표시
 *  (일회성 아이템은 그날 하루 동안 유지되고, 날짜가 바뀌면 자동 삭제된다)
 */
function completeOuting() {
  const { list } = getTodayList();
  const checked = new Set(state.checks.checked);
  if (list.length === 0 || list.some(item => !checked.has(item.id))) return;

  state.checks = { date: toDateKey(), checked: [] };
  saveChecks();

  closeModal();
  renderAll();
  showDoneOverlay(list.length);
}

/** "까먹었어요" — 해당 아이템의 까먹은 횟수 +1, 날짜 기록 */
function recordForget(id) {
  const item = getTodayList().list.find(i => i.id === id);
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

  const item = { id: createId(), name: trimmed, type, days: type === 'weekly' ? days : [] };
  if (type === 'once') item.createdDate = toDateKey(); // 이 날짜에만 오늘의 목록에 표시
  state.items.push(item);
  saveItems();
  renderAll();
  return null;
}

/**
 * 아이템 삭제 (앱 안의 확인 창을 거친 뒤)
 * ※ 브라우저 기본 confirm()은 일부 브라우저·앱 내장 브라우저에서 창을 띄우지 않고
 *   바로 '취소'를 돌려줘서 삭제가 안 되는 문제가 있었기 때문에 직접 만든 확인 창을 쓴다.
 */
async function deleteItem(id) {
  const item = state.items.find(i => i.id === id);
  if (!item) return;
  if (!(await askConfirm(`'${item.name}'을(를) 삭제할까요?`, '삭제'))) return;

  state.items = state.items.filter(i => i.id !== id);
  state.checks.checked = state.checks.checked.filter(cid => cid !== id);
  saveItems();
  saveChecks();
  renderAll();
  showToast(`'${item.name}' 삭제했어요`);
}

/** 까먹음 기록 전체 삭제 */
async function clearHistory() {
  if (state.forgets.length === 0) return;
  if (!(await askConfirm('까먹은 기록을 모두 지울까요?', '모두 지우기'))) return;
  state.forgets = [];
  saveForgets();
  renderAll();
  showToast('기록을 모두 지웠어요');
}


/* ---------- 9. 렌더링 ---------- */

/** 오늘 날짜·요일과 헤더의 사용자 정보(아이디 + 별자리) 표시 */
function renderHeader() {
  const now = new Date();
  document.getElementById('today-date').textContent = `${now.getMonth() + 1}월 ${now.getDate()}일`;
  document.getElementById('today-weekday').textContent = `${WEEKDAY_NAMES[now.getDay()]}요일`;

  const chip = document.getElementById('user-chip');
  if (state.user) {
    const sign = getZodiac(state.user.birth);
    chip.textContent = `${sign.symbol} ${state.user.id}`;
    chip.title = `${state.user.id}님 · ${sign.name}`;
  }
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

/** 항목 아래에 붙는 사유 문구 (⚠ 까먹은 횟수 + 요일·일회성·날씨·별자리 사유) */
function renderReasonHTML(item, className) {
  const reasons = [];
  if (item.forgetCount >= WARNING_COUNT) {
    reasons.push(`<span class="warn-badge">⚠ ${item.forgetCount}번 까먹음</span>`);
  }
  if (item.reason) reasons.push(escapeHTML(item.reason));
  return reasons.length ? `<span class="${className}">${reasons.join(' · ')}</span>` : '';
}

/** 오늘의 목록 한 줄 (체크박스 없이 보기만, 추천에서 추가한 것은 '빼기' 버튼) */
function renderListItemHTML(item) {
  const isWarn = item.forgetCount >= WARNING_COUNT;
  const classes = ['list-item'];
  if (item.reason) classes.push('special');
  if (item.id === state.lastToggledId) classes.push('added');

  return `
    <li class="${classes.join(' ')}">
      <span class="list-text">
        <span class="list-name">${isWarn ? '⚠ ' : ''}${escapeHTML(item.name)}</span>
        ${renderReasonHTML(item, 'list-reason')}
      </span>
      ${item.picked ? `<button class="btn-unpick" type="button" data-action="unpick" data-id="${escapeHTML(item.id)}"
              aria-label="${escapeHTML(item.name)} 목록에서 빼기">빼기</button>` : ''}
    </li>`;
}

/** 오늘의 추천 한 줄 ('목록에 추가' 버튼) */
function renderRecommendationHTML(item) {
  return `
    <li class="rec-item">
      <span class="list-text">
        <span class="list-name">${escapeHTML(item.name)}</span>
        <span class="list-reason">${escapeHTML(item.reason)}</span>
      </span>
      <button class="btn-pick" type="button" data-action="pick" data-id="${escapeHTML(item.id)}"
              aria-label="${escapeHTML(item.name)} 오늘의 목록에 추가">＋ 목록에 추가</button>
    </li>`;
}

/** '오늘의 체크' 탭 HTML: 오늘의 목록 + 오늘의 추천 + 지금 외출하기 버튼 */
function renderTodayHTML() {
  const { list, recommendations } = getTodayList();

  const listHTML = list.length
    ? `<ul class="plain-list">${list.map(renderListItemHTML).join('')}</ul>`
    : `<div class="empty-state">
         <span class="big">🫙</span>
         오늘 챙길 물건이 없어요.<br>아이템 관리에서 추가하거나 아래 추천에서 골라 보세요.
       </div>`;

  let recHTML;
  if (recommendations.length) {
    recHTML = `<ul class="plain-list">${recommendations.map(renderRecommendationHTML).join('')}</ul>`;
  } else if (state.weather.status === 'loading') {
    recHTML = '<p class="rec-empty">⏳ 날씨를 확인하고 있어요…</p>';
  } else if (state.picks.ids.length) {
    recHTML = '<p class="rec-empty">👍 추천을 모두 목록에 담았어요</p>';
  } else {
    recHTML = '<p class="rec-empty">오늘은 추천할 물건이 없어요</p>';
  }

  return `
    <section class="section section-list">
      <div class="section-head">
        <h3 class="section-title">📋 오늘의 목록</h3>
        <span class="section-count">${list.length}개</span>
      </div>
      ${listHTML}
    </section>

    <section class="section section-rec">
      <div class="section-head">
        <h3 class="section-title">✨ 오늘의 추천</h3>
        <span class="section-count">날씨 · 별자리</span>
      </div>
      ${recHTML}
    </section>

    <div class="done-bar">
      <button class="btn-done" type="button" data-action="open-modal">
        🚪 지금 외출하기
        <small>${list.length ? `${list.length}개 챙겼는지 확인하기` : '현관 NFC 태그 시뮬레이션'}</small>
      </button>
    </div>`;
}

/** 외출 체크리스트의 체크 항목 하나 */
function renderCheckItemHTML(item, checkedSet) {
  const isChecked = checkedSet.has(item.id);
  const isWarn = item.forgetCount >= WARNING_COUNT;
  const classes = ['check-item'];
  if (item.reason) classes.push('special');
  if (isChecked) classes.push('checked');
  if (item.id === state.lastToggledId) classes.push('pop');

  return `
    <li class="${classes.join(' ')}">
      <button class="check-main" type="button" data-action="toggle" data-id="${escapeHTML(item.id)}"
              aria-pressed="${isChecked}">
        <span class="check-box" aria-hidden="true">✓</span>
        <span class="check-text">
          <span class="check-name">${isWarn ? '⚠ ' : ''}${escapeHTML(item.name)}</span>
          ${renderReasonHTML(item, 'check-reason')}
        </span>
      </button>
      <button class="forget-btn" type="button" data-action="forget" data-id="${escapeHTML(item.id)}"
              aria-label="${escapeHTML(item.name)} 까먹었어요">까먹었어요</button>
    </li>`;
}

/** '지금 외출하기' 팝업의 체크리스트 HTML (오늘의 목록을 하나씩 체크) */
function renderChecklistHTML() {
  const { list } = getTodayList();
  const checkedSet = new Set(state.checks.checked);

  if (list.length === 0) {
    return `
      <div class="empty-state">
        <span class="big">🫙</span>
        오늘의 목록이 비어 있어요.<br>닫고 오늘의 추천이나 아이템 관리에서 추가해 보세요.
      </div>`;
  }

  const remaining = list.filter(item => !checkedSet.has(item.id)).length;
  const done = list.length - remaining;
  const percent = Math.round((done / list.length) * 100);

  return `
    <section class="section">
      <div class="section-head">
        <h3 class="section-title">🎒 챙겼는지 하나씩 눌러 보세요</h3>
        <span class="section-count">${done}/${list.length}</span>
      </div>
      <ul class="check-list">
        ${list.map(item => renderCheckItemHTML(item, checkedSet)).join('')}
      </ul>
    </section>

    <div class="done-bar">
      <div class="progress" aria-hidden="true"><div class="progress-fill" style="width:${percent}%"></div></div>
      <button class="btn-done" type="button" data-action="done" ${remaining > 0 ? 'disabled' : ''}>
        다 챙겼어요 ${remaining > 0 ? '' : '✨'}
        ${remaining > 0 ? `<small>${remaining}개 남았어요</small>` : ''}
      </button>
    </div>`;
}

/** 오늘의 체크 탭(그리고 열려 있다면 외출 체크리스트 팝업)을 다시 그린다 */
function renderToday() {
  document.getElementById('today-list').innerHTML = renderTodayHTML();
  if (state.modalOpen) {
    document.getElementById('modal-list').innerHTML = renderChecklistHTML();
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


/* ---------- 10. 화면 전환 / 팝업 / 확인 창 / 안내 메시지 ---------- */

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

/** 완료 화면 표시 (챙긴 개수 안내, 4초 뒤 자동으로 닫힘) */
function showDoneOverlay(count) {
  document.getElementById('done-detail').textContent = `오늘의 목록 ${count}개를 모두 챙겼어요`;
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

let confirmResolver = null;

/**
 * 앱 안에서 띄우는 확인 창. 사용자가 고른 결과를 true/false로 돌려준다.
 * 사용 예: if (await askConfirm('삭제할까요?', '삭제')) { ... }
 */
function askConfirm(message, okLabel = '확인') {
  closeConfirm(false); // 혹시 열려 있던 창은 '취소'로 정리
  document.getElementById('confirm-msg').textContent = message;
  const okButton = document.getElementById('confirm-ok');
  okButton.textContent = okLabel;
  document.getElementById('confirm-dialog').hidden = false;
  okButton.focus();
  return new Promise(resolve => { confirmResolver = resolve; });
}

/** 확인 창을 닫고 결과를 전달 */
function closeConfirm(result) {
  if (!confirmResolver) return;
  const resolve = confirmResolver;
  confirmResolver = null;
  document.getElementById('confirm-dialog').hidden = true;
  resolve(result);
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


/* ---------- 11. 이벤트 연결 / 초기화 ---------- */

/** data-action 속성을 가진 버튼 클릭을 한 곳에서 처리 (이벤트 위임) */
function handleActionClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, id } = target.dataset;

  switch (action) {
    case 'pick':          pickRecommendation(id); break;
    case 'unpick':        unpickRecommendation(id); break;
    case 'toggle':        toggleCheck(id); break;
    case 'forget':        recordForget(id); break;
    case 'done':          completeOuting(); break;
    case 'open-modal':    openModal(); break;
    case 'close-modal':   closeModal(); break;
    case 'close-done':    hideDoneOverlay(); break;
    case 'delete-item':   deleteItem(id); break;
    case 'clear-history': clearHistory(); break;
    case 'logout':        logout(); break;
  }
}

/** 로그인/회원가입 폼 동작 연결 */
function setupAuthForm() {
  const form = document.getElementById('auth-form');
  const idInput = document.getElementById('auth-id');
  const pwInput = document.getElementById('auth-pw');
  const birthInput = document.getElementById('auth-birth');
  const errorEl = document.getElementById('auth-error');
  const preview = document.getElementById('zodiac-preview');
  const submit = document.getElementById('auth-submit');

  document.querySelectorAll('.auth-tab').forEach(tab => {
    tab.addEventListener('click', () => setAuthMode(tab.dataset.authMode));
  });

  // 생년월일을 고르면 바로 별자리를 보여준다
  birthInput.max = toDateKey();
  birthInput.addEventListener('input', () => {
    const valid = !validateBirth(birthInput.value);
    const sign = valid ? getZodiac(birthInput.value) : null;
    preview.textContent = sign ? `${sign.symbol} ${sign.name}예요! 매일 행운의 아이템을 추천해 드릴게요.` : '';
  });

  form.addEventListener('input', () => { errorEl.textContent = ''; });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const id = idInput.value.trim();
    const password = pwInput.value;

    submit.disabled = true;
    const result = state.authMode === 'signup'
      ? await signup(id, password, birthInput.value)
      : await login(id, password);
    submit.disabled = false;

    if (result.error) {
      errorEl.textContent = `⚠️ ${result.error}`;
      return;
    }
    const welcome = state.authMode === 'signup' ? '가입을 환영해요' : '다시 만나서 반가워요';
    startSession(result.user);
    showToast(`${result.user.id}님, ${welcome} 👋`);
  });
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
  if (!state.user) return;
  const today = toDateKey();
  if (today === state.currentDateKey) return;
  state.currentDateKey = today;
  resetDailyIfNewDay();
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

  // 확인 창: 버튼 또는 바깥 클릭
  document.getElementById('confirm-dialog').addEventListener('click', event => {
    const button = event.target.closest('[data-confirm]');
    if (button) closeConfirm(button.dataset.confirm === 'yes');
    else if (event.target.id === 'confirm-dialog') closeConfirm(false);
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (confirmResolver) {      // 확인 창이 열려 있으면 그것만 닫는다
      closeConfirm(false);
      return;
    }
    hideDoneOverlay();
    closeModal();
  });

  // 앱을 켜 둔 채 자정이 지나거나, 다음 날 다시 열었을 때 체크 초기화
  setInterval(checkDateChange, 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkDateChange();
  });

  setupForm();
  setupAuthForm();
}

/** 앱 시작: 이벤트를 연결하고, 로그인 상태에 따라 앱 또는 로그인 화면을 보여준다 */
function init() {
  setupEvents();
  restoreSession();
}

document.addEventListener('DOMContentLoaded', init);
