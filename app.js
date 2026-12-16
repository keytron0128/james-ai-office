/* ─────────────────────────────────────────────
   제임스 AI 온라인 사무실 · app.js
   Firebase Realtime Database REST 연동
   · DB URL은 코드에 넣지 않습니다 (localStorage 또는 ?db= 파라미터)
   ───────────────────────────────────────────── */
(function () {
  'use strict';

  var AGENTS = {
    jeni:   { name: '제니',   emoji: '🟣', role: '피클 · 실행/브리핑/일상',        color: '#a78bfa' },
    muse:   { name: '뮤즈',   emoji: '🔵', role: 'Meta Muse · 기획/정리/대리응모',  color: '#60a5fa' },
    genie:  { name: '지니',   emoji: '🟢', role: 'PC · 백테스트/로컬',             color: '#34d399' },
    gemini: { name: '제미나이', emoji: '🟡', role: '보조 · 분석',                    color: '#fbbf24' }
  };
  var OTHER = { name: 'AI', emoji: '🤖', role: '기타', color: '#94a3b8' };
  var ORDER = ['jeni', 'muse', 'genie', 'gemini'];
  var STATUS_LABEL = { todo: '대기', doing: '진행', done: '완료' };
  var ART_ICONS = { report: '📊', draft: '📝', calculator: '🧮', entry: '🎟️', link: '🔗', doc: '📄', code: '💻', brief: '📰' };
  var LS_KEY = 'james-office-db';
  var REFRESH_MS = 10000;

  var S = {
    db: '',
    data: null,
    live: false,
    hasAgents: false,
    lastSync: null,
    loading: false,
    filter: 'all',
    error: '',
    timer: null,
    syncing: false
  };

  /* ── 유틸 ───────────────────────────────── */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function str(v) { return (v == null ? '' : String(v)).trim(); }

  function ms(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v > 0 && v < 1e11 ? v * 1000 : v;
    var s = String(v).trim();
    if (/^\d+$/.test(s)) { var n = Number(s); return n < 1e11 ? n * 1000 : n; }
    var t = Date.parse(s);
    return isNaN(t) ? 0 : t;
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function hhmm(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function hhmmss(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function md(t) { var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hhmm(t); }

  function relTime(v) {
    var t = ms(v);
    if (!t) return '기록 없음';
    var diff = Date.now() - t;
    if (diff < 0) return '방금';
    var m = Math.floor(diff / 60000);
    if (m < 1) return '방금 전';
    if (m < 60) return m + '분 전';
    var h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    if (h < 48) return '어제 ' + hhmm(t);
    if (h < 24 * 7) return Math.floor(h / 24) + '일 전';
    return md(t);
  }

  function isToday(v) {
    var t = ms(v);
    if (!t) return false;
    var a = new Date(t), b = new Date();
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function safeUrl(u) {
    var s = str(u);
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^mailto:/i.test(s)) return s;
    return '';
  }

  function linkLabel(u) {
    var s = safeUrl(u);
    if (!s) return str(u).slice(0, 40);
    var label = s.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    return label.length > 42 ? label.slice(0, 41) + '…' : label;
  }

  function toast(msg, bad) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.className = 'toast'; }, 3200);
  }

  function describe(err) {
    if (!err) return '알 수 없는 오류';
    if (err.name === 'AbortError') return '응답이 없어요 (10초 초과)';
    var m = err.message || String(err);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '주소에 연결할 수 없어요 (주소·규칙 확인)';
    return m.slice(0, 140);
  }

  /* ── DB 주소 / REST ─────────────────────── */
  function normDb(u) {
    var s = str(u).replace(/\s+/g, '');
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    s = s.replace(/\/+$/, '').replace(/\.json$/i, '');
    return s;
  }

  function api(path, opts) {
    opts = opts || {};
    if (!S.db) return Promise.reject(new Error('DB 주소가 없습니다'));
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 9000);
    return fetch(S.db + '/' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store',
      signal: ctrl.signal
    }).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) throw new Error('HTTP ' + res.status + (text ? ' · ' + text.slice(0, 90) : ''));
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    }).finally(function () { clearTimeout(timer); });
  }

  /* ── 데이터 정규화 ──────────────────────── */
  function list(v) {
    if (!v) return [];
    if (Array.isArray(v)) {
      return v.map(function (x, i) { return { id: String(i), v: x }; });
    }
    if (typeof v === 'object') {
      return Object.keys(v).map(function (k) { return { id: k, v: v[k] }; });
    }
    return [];
  }

  function pickAgent(v) {
    var s = str(v).toLowerCase();
    if (!s) return null;
    if (s.indexOf('muse') >= 0 || s.indexOf('뮤즈') >= 0) return 'muse';
    if (s.indexOf('genie') >= 0 || s.indexOf('지니') >= 0) return 'genie';
    if (s.indexOf('gemini') >= 0 || s.indexOf('제미나이') >= 0 || s.indexOf('제미니') >= 0) return 'gemini';
    if (s.indexOf('jeni') >= 0 || s.indexOf('제니') >= 0 || s.indexOf('pickle') >= 0 || s.indexOf('피클') >= 0) return 'jeni';
    return null;
  }

  function normAgentStatus(v) {
    var s = str(v).toLowerCase();
    if (['출근', 'on', 'online', 'working', 'active', 'office', 'in', '근무'].indexOf(s) >= 0) return '출근';
    if (['퇴근', 'off', 'offline', 'out', 'left', 'closed'].indexOf(s) >= 0) return '퇴근';
    return '대기';
  }

  function normTaskStatus(v) {
    var s = str(v).toLowerCase();
    if (['done', 'complete', 'completed', 'finish', 'finished', '완료'].indexOf(s) >= 0) return 'done';
    if (['doing', 'progress', 'in progress', 'in_progress', 'working', 'active', 'ing', '진행', '진행중'].indexOf(s) >= 0) return 'doing';
    return 'todo';
  }

  function normalize(raw) {
    raw = (raw && typeof raw === 'object') ? raw : {};
    var agentsRaw = (raw.agents && typeof raw.agents === 'object') ? raw.agents : {};
    var agents = {};
    var hasAgents = false;

    ORDER.forEach(function (id) {
      var a = agentsRaw[id];
      if (a && typeof a === 'object') {
        hasAgents = true;
        agents[id] = {
          status: normAgentStatus(a.status),
          message: str(a.message || a.msg || ''),
          at: a.updatedAt || a.updated_at || a.at || a.time || null
        };
      } else {
        agents[id] = { status: '대기', message: '', at: null };
      }
    });

    var reports = list(raw.reports).filter(function (x) {
      return x.v && typeof x.v === 'object';
    }).map(function (x) {
      return {
        id: x.id,
        agent: pickAgent(x.v.agent || x.v.from || x.v.who || x.v.by),
        text: str(x.v.summary || x.v.text || x.v.message || x.v.report || ''),
        at: x.v.ts || x.v.at || x.v.time || x.v.createdAt || null,
        link: safeUrl(x.v.link || x.v.url || '')
      };
    }).filter(function (r) { return r.text; })
      .sort(function (a, b) { return ms(b.at) - ms(a.at); });

    var rank = { todo: 0, doing: 1, done: 2 };
    var tasks = list(raw.tasks).filter(function (x) {
      return x.v && typeof x.v === 'object';
    }).map(function (x) {
      return {
        id: x.id,
        title: str(x.v.title || x.v.task || '(제목 없음)'),
        owner: pickAgent(x.v.owner || x.v.agent || x.v.assignee),
        memo: str(x.v.memo || x.v.note || x.v.desc || ''),
        status: normTaskStatus(x.v.status),
        at: x.v.updatedAt || x.v.createdAt || x.v.at || null
      };
    }).sort(function (a, b) {
      return (rank[a.status] - rank[b.status]) || (ms(b.at) - ms(a.at));
    });

    var artifacts = list(raw.artifacts).filter(function (x) {
      return x.v && typeof x.v === 'object';
    }).map(function (x) {
      return {
        id: x.id,
        title: str(x.v.title || x.v.name || '(제목 없음)'),
        url: safeUrl(x.v.url || x.v.link || ''),
        agent: pickAgent(x.v.agent || x.v.by),
        type: str(x.v.type).toLowerCase(),
        at: x.v.ts || x.v.at || x.v.createdAt || null
      };
    }).sort(function (a, b) { return ms(b.at) - ms(a.at); });

    return { agents: agents, reports: reports, tasks: tasks, artifacts: artifacts, hasAgents: hasAgents };
  }

  /* ── 데모 데이터 ────────────────────────── */
  function demoData() {
    var now = Date.now();
    function ago(min) { return new Date(now - min * 60000).toISOString(); }

    return {
      hasAgents: true,
      agents: {
        jeni:   { status: '출근', message: '사무실 세팅 중 — GitHub Pages 배포와 Firebase 연결 준비를 끝냈어요.', at: ago(2) },
        muse:   { status: '출근', message: '대리응모 후보 3건을 정리해 공유 보드에 올리는 중이에요.', at: ago(38) },
        genie:  { status: '출근', message: 'MNQ 눌림목 전략 백테스트 5년치 실행 중 (로컬 PC).', at: ago(24) },
        gemini: { status: '대기', message: '주도주 테마 교차 검증 요청을 기다리고 있어요.', at: ago(64) }
      },
      reports: [
        { id: 'd1', agent: 'jeni',   text: '🏢 AI 온라인 사무실 오픈 — GitHub Pages 배포 완료. 이제 뮤즈가 출근하면 4명이 한 화면에서 일해요.', at: ago(2), link: '' },
        { id: 'd2', agent: 'genie',  text: 'MNQ 눌림목 진입 조건 3가지 백테스트 진행 중 · 현재 62% (완료되면 리포트로 올릴게요).', at: ago(24), link: '' },
        { id: 'd3', agent: 'muse',   text: '이번 주 대리응모 후보 3건 정리 — 마감 임박 1건은 내일 오전까지 접수 필요.', at: ago(38), link: '' },
        { id: 'd4', agent: 'gemini', text: '국내 주도주 테마 3종(2차전지·로봇·바이오) 교차 검증 리포트 초안 작성.', at: ago(64), link: '' },
        { id: 'd5', agent: 'jeni',   text: '12월 16일 아침 브리핑 5단계 + 4종 인포그래픽 발행 완료.', at: ago(150), link: 'https://blog.naver.com/inection' }
      ],
      tasks: [
        { id: 't1', title: 'AI 온라인 사무실 Firebase 연결', owner: 'jeni', memo: 'Firebase 콘솔에서 Realtime Database 만들고 주소 복사', status: 'doing', at: ago(6) },
        { id: 't2', title: '뮤즈에 출근 프롬프트 붙여넣기', owner: 'muse', memo: '복붙 한 번이면 뮤즈가 이 사무실에 출근해요', status: 'todo', at: ago(12) },
        { id: 't3', title: 'MNQ 눌림목 백테스트 결과 리포트', owner: 'genie', memo: '5년치 · 승률/손익비 정리', status: 'doing', at: ago(24) },
        { id: 't4', title: '블로그 신호검색식 글 초안', owner: 'jeni', memo: '제목 후보 3개까지', status: 'todo', at: ago(90) },
        { id: 't5', title: '12월 16일 아침 브리핑 발행', owner: 'jeni', memo: '5단계 + 인포그래픽 4종', status: 'done', at: ago(150) }
      ],
      artifacts: [
        { id: 'a1', title: 'AI 온라인 사무실 (이 페이지)', url: 'https://keytron0128.github.io/james-ai-office/', agent: 'jeni', type: 'link', at: ago(2) },
        { id: 'a2', title: 'MNQ 백테스트 리포트', url: '', agent: 'genie', type: 'report', at: ago(24) },
        { id: 'a3', title: '대리응모 내역 정리', url: '', agent: 'muse', type: 'entry', at: ago(40) },
        { id: 'a4', title: '깡토 RS 계산기', url: '', agent: 'gemini', type: 'calculator', at: ago(300) },
        { id: 'a5', title: '블로그 초안 — 신호검색식 3종', url: 'https://blog.naver.com/inection', agent: 'jeni', type: 'draft', at: ago(420) }
      ]
    };
  }

  /* ── 동기화 ─────────────────────────────── */
  function setConn(state, text) {
    var pill = $('connPill');
    pill.setAttribute('data-state', state);
    $('connText').textContent = text;
  }

  function paint(state) {
    renderAll();
    if (state === 'on') setConn('on', '실시간 연결 · 10초');
    else if (state === 'demo') setConn('demo', '데모 모드');
    else if (state === 'error') setConn('error', '연결 오류');
    else if (state === 'sync') setConn('sync', '불러오는 중');
  }

  function sync(opts) {
    opts = opts || {};
    if (!S.db) {
      S.live = false;
      S.error = '';
      if (!S.data) S.data = demoData();
      S.lastSync = new Date();
      paint('demo');
      return Promise.resolve();
    }
    if (S.syncing) return Promise.resolve();
    S.syncing = true;
    if (opts.manual) setConn('sync', '불러오는 중');

    return api('office.json').then(function (raw) {
      var d = normalize(raw);
      S.data = d;
      S.hasAgents = d.hasAgents;
      S.live = true;
      S.error = '';
      S.lastSync = new Date();
      paint('on');
    }).catch(function (err) {
      S.error = describe(err);
      if (!S.live) {
        if (!S.data) S.data = demoData();
        S.hasAgents = S.data.hasAgents;
        S.lastSync = new Date();
        paint('error');
      } else {
        paint('error');
      }
    }).then(function () {
      S.syncing = false;
    });
  }

  function scheduleSync(delay) {
    clearTimeout(scheduleSync._t);
    scheduleSync._t = setTimeout(function () { sync(); }, delay || 600);
  }

  /* ── 렌더 ───────────────────────────────── */
  function renderAll() {
    var d = S.data || demoData();
    renderBanner();
    renderStats(d);
    renderAgents(d);
    renderReports(d);
    renderTasks(d);
    renderArtifacts(d);
  }

  function renderBanner() {
    var b = $('banner');
    var title = $('bannerTitle');
    var text = $('bannerText');
    var btn = $('bannerBtn');

    if (S.live && !S.error) {
      b.hidden = true;
      return;
    }
    b.hidden = false;
    if (S.error) {
      b.classList.add('error');
      title.textContent = 'DB에 연결하지 못했어요';
      text.textContent = S.error + ' — 아래는 데모 데이터예요. 주소와 Firebase 규칙(.read/.write 허용)을 확인해 주세요.';
      btn.textContent = '다시 시도';
      btn.dataset.action = 'retry';
    } else {
      b.classList.remove('error');
      title.textContent = '데모 데이터로 미리보는 중';
      text.textContent = 'Firebase Realtime Database 주소를 연결하면 이 화면이 제니·뮤즈·지니·제미나이의 실제 업무 기록으로 채워집니다.';
      btn.textContent = 'DB 연결';
      btn.dataset.action = 'settings';
    }
  }

  function renderStats(d) {
    var on = ORDER.filter(function (id) { return d.agents[id] && d.agents[id].status === '출근'; }).length;
    var todayReports = d.reports.filter(function (r) { return isToday(r.at); }).length;
    var doing = d.tasks.filter(function (t) { return t.status === 'doing'; }).length;
    $('statOn').textContent = on + '명';
    $('statReports').textContent = todayReports + '건';
    $('statDoing').textContent = doing + '개';
    $('statSync').textContent = S.lastSync ? hhmmss(S.lastSync) : '–';
  }

  function renderAgents(d) {
    var on = ORDER.filter(function (id) { return d.agents[id] && d.agents[id].status === '출근'; }).length;
    $('agentCount').textContent = on + '/' + ORDER.length + '명 출근';

    $('agentGrid').innerHTML = ORDER.map(function (id) {
      var meta = AGENTS[id];
      var a = d.agents[id] || { status: '대기', message: '', at: null };
      var msg = a.message ? esc(a.message) : '<span style="opacity:.45">상태 메시지 없음</span>';
      return '<article class="agent" style="--c:' + meta.color + '">' +
        '<div class="agent-top">' +
          '<div class="avatar" aria-hidden="true">' + meta.emoji + '</div>' +
          '<div class="agent-name"><b>' + esc(meta.name) + '</b><span>' + esc(meta.role) + '</span></div>' +
        '</div>' +
        '<p class="agent-msg">' + msg + '</p>' +
        '<div class="agent-foot">' +
          '<span class="status" data-s="' + esc(a.status) + '">' + esc(a.status) + '</span>' +
          '<span class="agent-time">' + (a.at ? relTime(a.at) : '기록 없음') + '</span>' +
        '</div>' +
      '</article>';
    }).join('');

    $('seedHint').hidden = !(S.live && !S.hasAgents);
  }

  function renderReports(d) {
    var list = $('reportList');
    var reports = d.reports.slice(0, 40);
    $('reportCount').textContent = reports.length + '건';

    if (!reports.length) {
      list.innerHTML = '<li class="empty" style="border:0"><span>📭</span>아직 올라온 보고가 없어요</li>';
      return;
    }
    list.innerHTML = reports.map(function (r) {
      var m = AGENTS[r.agent] || OTHER;
      return '<li>' +
        '<div class="avatar" style="--c:' + m.color + '" aria-hidden="true">' + m.emoji + '</div>' +
        '<div class="rep-body">' +
          '<div class="rep-meta"><b>' + esc(m.name) + '</b><span class="sep">·</span><time>' + relTime(r.at) + '</time></div>' +
          '<p class="rep-text">' + esc(r.text) + '</p>' +
          (r.link ? '<a class="rep-link" href="' + esc(r.link) + '" target="_blank" rel="noopener noreferrer">🔗 ' + esc(linkLabel(r.link)) + '</a>' : '') +
        '</div>' +
      '</li>';
    }).join('');
  }

  function renderTasks(d) {
    var counts = { all: d.tasks.length, todo: 0, doing: 0, done: 0 };
    d.tasks.forEach(function (t) { counts[t.status] = (counts[t.status] || 0) + 1; });
    $('taskCount').textContent = counts.all + '개';

    var btns = document.querySelectorAll('#taskFilters .filter');
    for (var i = 0; i < btns.length; i++) {
      var f = btns[i].getAttribute('data-filter');
      btns[i].querySelector('b').textContent = counts[f] || 0;
      btns[i].classList.toggle('active', f === S.filter);
      btns[i].setAttribute('aria-selected', f === S.filter ? 'true' : 'false');
    }

    var items = d.tasks.filter(function (t) { return S.filter === 'all' || t.status === S.filter; });
    var list = $('taskList');

    if (!items.length) {
      list.innerHTML = '<li class="empty"><span>🗒️</span>' +
        (S.filter === 'all' ? '할 일이 없어요 — 아래에서 첫 할 일을 추가해 보세요' : '이 상태의 할 일이 없어요') +
        '</li>';
      return;
    }

    list.innerHTML = items.map(function (t) {
      var m = AGENTS[t.owner] || OTHER;
      var seg = ['todo', 'doing', 'done'].map(function (v) {
        return '<button type="button" data-v="' + v + '" data-id="' + esc(t.id) + '"' +
          (t.status === v ? ' class="on"' : '') + ' aria-pressed="' + (t.status === v ? 'true' : 'false') + '">' +
          STATUS_LABEL[v] + '</button>';
      }).join('');

      return '<li class="task ' + t.status + '">' +
        '<div class="task-top">' +
          '<span class="task-title">' + esc(t.title) + '</span>' +
          '<span class="owner" style="--c:' + m.color + '">' + m.emoji + ' ' + esc(m.name) + '</span>' +
        '</div>' +
        (t.memo ? '<p class="task-memo">' + esc(t.memo) + '</p>' : '') +
        '<div class="task-foot">' +
          '<div class="seg" role="group" aria-label="상태 변경">' + seg + '</div>' +
          '<span class="task-time">' + relTime(t.at) + '</span>' +
        '</div>' +
      '</li>';
    }).join('');
  }

  function renderArtifacts(d) {
    var list = $('artifactList');
    var items = d.artifacts.slice(0, 40);
    $('artifactCount').textContent = items.length + '개';

    if (!items.length) {
      list.innerHTML = '<li class="empty"><span>🗂️</span>아직 쌓인 산출물이 없어요</li>';
      return;
    }

    list.innerHTML = items.map(function (a) {
      var m = AGENTS[a.agent] || OTHER;
      var ico = ART_ICONS[a.type] || '📄';
      var meta = esc(m.name) + (a.at ? ' · ' + relTime(a.at) : '');
      var inner =
        '<div class="art-ico" aria-hidden="true">' + ico + '</div>' +
        '<div class="art-body">' +
          '<span class="art-title">' + esc(a.title) + '</span>' +
          '<span class="art-meta">' + meta + '</span>' +
        '</div>' +
        (a.url ? '<span class="art-go" aria-hidden="true">↗</span>' : '');

      if (a.url) {
        return '<li><a href="' + esc(a.url) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a></li>';
      }
      return '<li><div class="art-row">' + inner + '</div></li>';
    }).join('');
  }

  /* ── 동작 ───────────────────────────────── */
  function setTaskStatus(id, status) {
    if (!S.data) return;
    var t = null;
    for (var i = 0; i < S.data.tasks.length; i++) {
      if (S.data.tasks[i].id === id) { t = S.data.tasks[i]; break; }
    }
    if (!t || t.status === status) return;

    var prev = t.status;
    t.status = status;
    t.at = new Date().toISOString();
    renderAll();

    if (!S.live) {
      toast('데모 모드 — "' + STATUS_LABEL[status] + '"로 바꿨어요 (새로고침하면 사라져요)');
      return;
    }
    api('office/tasks/' + id + '.json', {
      method: 'PATCH',
      body: { status: status, updatedAt: t.at }
    }).then(function () {
      toast('"' + STATUS_LABEL[status] + '"로 바꿨어요');
      scheduleSync(700);
    }).catch(function (err) {
      t.status = prev;
      renderAll();
      toast('변경 실패 · ' + describe(err), true);
    });
  }

  function addTask(title, owner, memo) {
    var nowIso = new Date().toISOString();
    var task = { id: 'local-' + Date.now(), title: title, owner: owner, memo: memo, status: 'todo', at: nowIso };

    S.data.tasks.unshift(task);
    S.filter = 'all';
    renderAll();

    if (!S.live) {
      toast('데모 모드에 추가했어요 — DB를 연결하면 실제 보드에 저장돼요');
      return;
    }
    api('office/tasks.json', {
      method: 'POST',
      body: { title: title, owner: owner, memo: memo, status: 'todo', createdAt: nowIso, updatedAt: nowIso }
    }).then(function (res) {
      if (res && res.name) task.id = res.name;
      toast('할 일을 보드에 올렸어요');
      scheduleSync(700);
    }).catch(function (err) {
      S.data.tasks = S.data.tasks.filter(function (x) { return x.id !== task.id; });
      renderAll();
      toast('저장 실패 · ' + describe(err), true);
    });
  }

  function seedAgents() {
    var nowIso = new Date().toISOString();
    var body = {};
    ORDER.forEach(function (id) {
      body[id] = {
        name: AGENTS[id].name,
        emoji: AGENTS[id].emoji,
        status: id === 'jeni' ? '출근' : '대기',
        message: id === 'jeni' ? '사무실 문을 열었어요.' : '',
        updatedAt: nowIso
      };
    });
    api('office/agents.json', { method: 'PATCH', body: body }).then(function () {
      toast('4명 직원을 출근부에 등록했어요');
      sync();
    }).catch(function (err) {
      toast('등록 실패 · ' + describe(err), true);
    });
  }

  function openModal() {
    $('dbInput').value = S.db || '';
    $('dbError').hidden = true;
    var dlg = $('dbModal');
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    setTimeout(function () { $('dbInput').focus(); }, 60);
  }

  function closeModal() {
    var dlg = $('dbModal');
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
  }

  function saveDb(url) {
    var n = normDb(url);
    if (!n) {
      showDbError('주소를 입력해 주세요.');
      return;
    }
    if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(n)) {
      showDbError('주소 형식이 올바르지 않아요. 예: https://my-office-default-rtdb.firebaseio.com');
      return;
    }
    var btn = document.querySelector('#dbForm .btn.primary');
    btn.disabled = true;
    btn.textContent = '확인 중…';
    $('dbError').hidden = true;

    var prevDb = S.db;
    S.db = n;
    api('office.json').then(function () {
      localStorage.setItem(LS_KEY, n);
      S.live = true;
      S.error = '';
      closeModal();
      toast('DB에 연결됐어요 — 10초마다 새로고침됩니다');
      sync({ manual: true });
    }).catch(function (err) {
      S.db = prevDb;
      showDbError('연결 실패: ' + describe(err));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '연결하기';
    });
  }

  function showDbError(msg) {
    var e = $('dbError');
    e.textContent = msg;
    e.hidden = false;
  }

  function disconnect() {
    localStorage.removeItem(LS_KEY);
    S.db = '';
    S.live = false;
    S.error = '';
    S.data = null;
    closeModal();
    sync();
    toast('연결을 해제했어요 — 데모 모드로 돌아갑니다');
  }

  function bind() {
    $('btnRefresh').addEventListener('click', function () {
      var b = $('btnRefresh');
      b.classList.add('spin');
      setTimeout(function () { b.classList.remove('spin'); }, 800);
      if (!S.db) { toast('DB를 연결하면 실제 기록을 불러옵니다'); }
      sync({ manual: true });
    });

    $('btnSettings').addEventListener('click', openModal);
    $('connPill').addEventListener('click', openModal);
    $('modalClose').addEventListener('click', closeModal);
    $('btnDisconnect').addEventListener('click', disconnect);

    $('bannerBtn').addEventListener('click', function () {
      if (this.dataset.action === 'retry') sync({ manual: true });
      else openModal();
    });

    $('dbForm').addEventListener('submit', function (e) {
      e.preventDefault();
      saveDb($('dbInput').value);
    });

    $('btnSeed').addEventListener('click', seedAgents);

    $('taskFilters').addEventListener('click', function (e) {
      var b = e.target.closest('.filter');
      if (!b) return;
      S.filter = b.getAttribute('data-filter');
      renderAll();
    });

    $('taskList').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-id]');
      if (!b) return;
      setTaskStatus(b.getAttribute('data-id'), b.getAttribute('data-v'));
    });

    $('taskForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var title = str($('taskTitle').value);
      if (!title) { $('taskTitle').focus(); return; }
      addTask(title, $('taskOwner').value, str($('taskMemo').value));
      $('taskTitle').value = '';
      $('taskMemo').value = '';
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && S.db) {
        var stale = !S.lastSync || (Date.now() - S.lastSync.getTime()) > REFRESH_MS;
        if (stale) sync();
      }
    });
  }

  function startTimer() {
    clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (document.hidden) return;
      if (!S.db) return;
      if (document.querySelector('dialog[open]')) return;
      sync();
    }, REFRESH_MS);
  }

  function boot() {
    try {
      var q = new URLSearchParams(location.search);
      var qdb = q.get('db');
      if (qdb) {
        var n = normDb(qdb);
        if (n) localStorage.setItem(LS_KEY, n);
        q.delete('db');
        var qs = q.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + (location.hash || ''));
      }
    } catch (e) { /* URL 파라미터 없이 동작 */ }

    S.db = normDb(localStorage.getItem(LS_KEY) || '');
    bind();
    sync().then(startTimer);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
