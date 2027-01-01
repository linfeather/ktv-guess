/*
 * KTV 猜歌趴 — the big screen ("stage") and the host console.
 *
 * One page, two roles:
 *   index.html            the stage: owns the YouTube player and the game state
 *   index.html?view=host  the host console: a remote control that also shows the answers
 * The two windows talk through a BroadcastChannel, so they must be open in the same browser.
 */
(function () {
  'use strict';

  var C = window.KTVCore;
  var VIEW = document.body.dataset.view === 'host' ? 'host' : 'stage';
  var MUTED = new URLSearchParams(location.search).get('mute') === '1'; // ?mute=1 : silent run-through for testing
  var CHANNEL = 'ktv-guess-v1';
  var LYRICS_API = 'https://lrclib.net';
  var TEAM_COLORS = ['#e0242b', '#fff4d6', '#ffc93c', '#19b3a6', '#5aa9ff', '#c08cff'];   // red, white, then the rest
  var DEFAULT_SET = {
    lead: 0.6,         // seconds the music stops before the line starts
    leadSet: false,    // true once the host has chosen a lead of their own
    minLen: 4,         // shortest line that can be asked (characters)
    maxLen: 14,        // longest line that can be asked
    minAhead: 4,       // a random question is at least this far ahead (seconds)
    maxAhead: 30,      // ... and at most this far ahead
    autoplay: true,
    shuffle: true,
    toTrad: true,
    showPrev: true,
    sfx: true,
    coverArmed: false,
    karaoke: false,
    nye: true,
    autoSkip: true,    // a video that cannot play is skipped by itself
    onlySynced: false,
    bestFirst: true,   // songs whose lyric timing is matched to the video are drawn first
    sosSecs: 30,       // 求救親友: seconds on the countdown
    lifelines: true,   // each team's three lifelines are shown on the big screen
    adShow: true,      // show the picture while YouTube plays an advert, so that it can be skipped
    era90: true, era00: true, eraA: true, eraB: true, eraC: true, eraD: true,   // 1990–99, 2000–04, 2005–09, 2010–14, 2015–20, 2021–25
  };
  var YT_ERR = {
    2: '影片代碼有誤',
    5: '瀏覽器播不了這支影片',
    100: '影片不存在，或已設為私人',
    101: '上傳者不允許在其他網站播放',
    150: '上傳者不允許在其他網站播放',
    153: 'YouTube 要求從 http://localhost 開啟（不能直接點兩下 index.html）',
  };
  var KEYS = {
    ' ': ['space'], 'Enter': ['enter'], 'Escape': ['lyricCancel'], 'Backspace': ['undo'], 'Delete': ['undo'],
    'n': ['next'], 'p': ['prev'], 'r': ['reveal'], 'v': ['peek'],
    '1': ['hint', { k: 'y' }], '2': ['hint', { k: 'a' }], '3': ['hint', { k: 'n' }],
    'l': ['lyricRandom'], 'k': ['lyricNext'], 'h': ['lyricHint'],
    'q': ['choices'], 'w': ['lyricHint2'], 'e': ['sos'],
    'ArrowLeft': ['seekBy', { d: -5 }], 'ArrowRight': ['seekBy', { d: 5 }],
    'ArrowUp': ['volBy', { d: 5 }], 'ArrowDown': ['volBy', { d: -5 }],
    '0': ['restart'], 's': ['scoresToggle'], 't': ['offsetTap'], 'f': ['fullscreen'], 'm': ['juke'],
    '[': ['offsetBy', { d: -0.25 }], ']': ['offsetBy', { d: 0.25 }],
    'b': ['lyricReplay', { s: 10 }],
  };

  // ------------------------------------------------------------- helpers
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
  function setHTML(node, html) { if (node && node.__html !== html) { node.__html = html; node.innerHTML = html; } }
  function setAttr(node, name, value) { if (node && node.getAttribute(name) !== value) node.setAttribute(name, value); }
  var store = {
    get: function (key, fallback) { try { var v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set: function (key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } },
    del: function (key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } },
  };
  /**
   * Saved settings over the defaults. Every install saved 0.35 as its stop lead while that was the
   * default; unless the host chose it, such a value follows the default, which is now longer.
   */
  function loadSet() {
    var saved = store.get('ktv.set.v1', {});
    if (saved.lead === 0.35 && !saved.leadSet) delete saved.lead;
    return Object.assign({}, DEFAULT_SET, saved);
  }
  /** Why a song is not asked by the clock, in the host's words. `l` is the lyric state the big screen keeps. */
  function whyNot(l) {
    var secs = Math.round((l.tim && l.tim.by) || 0);
    return l.why === 'past' ? '這份歌詞比影片還長，應該是別的版本'
      : l.why === 'long' ? '這支 MV 比歌詞長 ' + secs + ' 秒，前面多的那段會讓每一句都晚'
      : l.why === 'short' ? '這支影片比歌詞短 ' + secs + ' 秒，可能少了一段前奏，每一句都會提早'
      : '這首的歌詞時間還沒對過';
  }
  var chan = null;
  try { chan = new BroadcastChannel(CHANNEL); } catch (e) { chan = null; }
  function post(msg) { if (chan) { try { chan.postMessage(msg); } catch (e) { /* ignore */ } } }

  /** One box per countable unit; hidden boxes carry no text, so the answer never sits in the page. */
  function tilesHTML(tokens, revealed) {
    var u = 0;
    return tokens.map(function (tok) {
      if (tok.k !== 'u') return '<span class="gap"></span>';
      var word = /^[A-Za-z0-9]/.test(tok.s || '') && (tok.s || '').length > 1;
      var shown = revealed && revealed[u] && tok.s;
      u++;
      return shown ? '<span class="u shown' + (word ? ' word' : '') + '">' + esc(tok.s) + '</span>'
        : '<span class="u hid' + (word ? ' word' : '') + '"></span>';
    }).join('');
  }
  /** The console's copy of the line, one button per countable unit: the host clicks the ones the big screen should show. */
  function picksHTML(ch) {
    var u = -1;
    return '<span class="picks">' + ch.tokens.map(function (tok) {
      if (tok.k !== 'u') return '<span class="gap"></span>';
      u++;
      var on = !!(ch.rev && ch.rev[u]);
      return '<button type="button" class="pk' + (on ? ' on' : '') + '" data-cmd="lyricRevealAt" data-arg=\'{"i":' + u + '}\' data-i="' + u + '" aria-pressed="' + on + '"' +
        ' title="' + (on ? '電視上已經亮出來，點一下收回去' : '點一下，電視亮出這個字') + '">' + esc(tok.s) + '</button>';
    }).join('') + '</span>';
  }

  /** 三選一 as three lettered rows; the right one is marked, in words too, only when asked to. */
  function optsHTML(opts, mark) {
    return opts.list.map(function (o, k) {
      var right = mark && k === opts.ans;
      var cls = mark ? (right ? ' right' : ' wrong') : '';
      return '<div class="opt' + cls + '"><b>' + 'ABC'.charAt(k) + '</b><span class="tx">' + esc(o) + '</span>' + (right ? '<i class="mk">✔ 正確</i>' : '') + '</div>';
    }).join('');
  }
  /** The three lifelines of 百萬大歌星: key, mark on the big screen, name. */
  var LIFELINES = [['c', '三', '三選一'], ['w', '二', '兩個字'], ['s', '友', '求救親友']];

  /**
   * Which shortcut a key press means. With a Chinese input method on, the letter keys type
   * something else (Zhuyin: N types ㄙ) or report "Process", so the physical key decides then.
   */
  var CODE_KEYS = { Space: ' ', Enter: 'Enter', NumpadEnter: 'Enter', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', BracketLeft: '[', BracketRight: ']' };
  function shortcutKey(e) {
    var key = e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (KEYS[key]) return key;
    var code = e.code || '';
    if (/^Key[A-Z]$/.test(code)) return code.charAt(3).toLowerCase();
    if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.charAt(code.length - 1);
    return CODE_KEYS[code] || key;
  }

  function bindKeys(run) {
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      var tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      if (document.querySelector('dialog[open]')) return;
      var m = KEYS[shortcutKey(e)];
      if (!m) return;
      e.preventDefault();
      if (tag === 'BUTTON') t.blur();
      run(m[0], m[1] || {});
    });
    // a clicked button must not keep the focus, or the space bar would "click" it again
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button');
      if (b && !b.closest('dialog')) b.blur();
    });
  }

  if (VIEW === 'stage') initStage(); else initHost();

  // =================================================================== STAGE
  function initStage() {
    var hostRoot = $('#host');
    if (hostRoot) hostRoot.remove();

    var saved = store.get('ktv.game.v1', {});
    var S = {
      apiReady: false, apiFail: false, started: false, ended: false,
      fin: null,         // the host has put the results up: what of the game to put back on 回到遊戲 ({ lp, ch, playing })
      cur: -1, round: 0, total: 0,
      rev: false, lp: '', peek: null, hints: { y: false, a: false, n: false },
      ps: -1, t: 0, dur: 0, vol: store.get('ktv.vol', 100), err: null, blocked: false,
      lyr: { status: 'idle' }, off: 0, line: -1,
      ch: null, used: [], cap: null, topts: null, sos: null, ad: false,
      juke: null, jukeAsk: false,
      rp: null,   // while the run-up to a question is played again: { to: where the music stops again, end: true once it has been told to stop }
      teams: Array.isArray(saved.teams) && saved.teams.length ? saved.teams : [{ name: '紅隊', score: 0 }, { name: '白隊', score: 0 }],
      showScores: saved.showScores !== false,
      played: saved.played || {},
      set: loadSet(),
      songsVer: 0, linesVer: 0, toast: null,
    };
    S.teams.forEach(function (t) { if (!t.ll) t.ll = {}; });
    var songs = [];
    var lines = [];
    var loadAt = 0, adLast = 0, adRise = 0;
    var order = Array.isArray(saved.order) ? saved.order : [];
    var hist = Array.isArray(saved.hist) ? saved.hist : [];
    var overrides = store.get('ktv.ov.v1', {});
    var badMap = store.get('ktv.bad.v1', {});   // videos that refused to play on this computer
    var errStreak = 0;
    var skipTimer = null;
    var clock = C.makeClock();
    var player = null;
    var ready = false;
    var dirty = true;
    var lastPost = 0;
    var lastFull = '';
    var blockTimer = null;
    var seekGuard = null;
    var toastId = 0;
    var lyrToken = 0;
    var convPromise = null;
    var actx = null;
    var prevScores = '';

    var wake = null;
    /** Keep the display on while the game is up: a long question must not send the TV to sleep. */
    function keepAwake() {
      try {
        if (!navigator.wakeLock || wake) return;
        navigator.wakeLock.request('screen').then(function (w) {
          wake = w;
          w.addEventListener('release', function () { wake = null; });
        }).catch(function () { /* the browser said no: nothing else to do */ });
      } catch (e) { /* ignore */ }
    }
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && S.started) keepAwake(); });

    function markDirty() { dirty = true; }
    function toast(msg, kind) { S.toast = { id: ++toastId, msg: msg, kind: kind || 'info' }; markDirty(); }

    // One step back. Before every command the part of the round that a host can change by
    // mistake is copied; "undo" puts the newest copy back. A new song or music that has
    // moved on empties the pile, because there is nothing sensible to go back to.
    var undoStack = [];
    var undoWipe = false;
    var UNDO_WHAT = {   // only these commands are steps a host can take back
      reveal: '公布歌名', hint: '提示', choices: '三選一', lyricRandom: '出歌詞題', lyricNext: '出歌詞題', lyricPick: '出歌詞題', lyricManual: '自己出題',
      lyricCancel: '取消題目', lyricHint: '提示一個字', lyricHint2: '提示兩個字', lyricRevealAt: '選的字', sos: '求救親友', lifeline: '求救', lyricReveal: '公布答案', enter: '公布答案',
      score: '分數', scoresReset: '分數歸零', finish: '結束遊戲',
      lyricPickNow: '出這句',
    };
    function undoWhat(name, a) {
      if (name === 'hint') return { y: '年份提示', a: '歌手提示', n: '字數提示' }[a.k] || '提示';
      if (name === 'score') return Number(a.d) > 0 ? '加分' : '扣分';
      if (name === 'finish') return S.ended ? '結束遊戲' : '回到遊戲';
      return UNDO_WHAT[name];
    }
    /** Scores and tokens only: a name typed later is not something to take back. */
    function roundSnap() {
      return JSON.stringify({ rev: S.rev, hints: S.hints, topts: S.topts, toptsOff: S.toptsOff || null, lp: S.lp, ch: S.ch, sos: S.sos, ended: S.ended, fin: S.fin,
        teams: S.teams.map(function (t) { return { score: t.score, ll: t.ll || {} }; }) });
    }
    function putTeams(list) { (list || []).forEach(function (t, i) { if (S.teams[i]) { S.teams[i].score = t.score; S.teams[i].ll = t.ll || {}; } }); }
    function clearUndo() { undoStack = []; S.undo = ''; }
    function saveGame() { store.set('ktv.game.v1', { played: S.played, teams: S.teams, showScores: S.showScores, order: order, hist: hist }); }
    function saveOv() { store.set('ktv.ov.v1', overrides); }
    function ov(yt) { if (!overrides[yt]) overrides[yt] = {}; return overrides[yt]; }
    function curSong() { return S.cur >= 0 ? songs[S.cur] : null; }
    function indexOfYt(yt) { for (var i = 0; i < songs.length; i++) if (songs[i].yt === yt) return i; return -1; }

    // ---------------------------------------------------------------- songs
    function normSong(o) {
      if (!o) return null;
      var yt = C.parseYouTubeId(o.yt || o.id || o.url || '');
      if (!yt) return null;
      return {
        yt: yt,
        title: String(o.title || '').trim() || '（未命名）',
        artist: String(o.artist || '').trim(),
        year: o.year ? Number(o.year) : null,
        start: Number(o.start) || 0,
        lrc: o.lrc ? Number(o.lrc) : null,
        off: Number(o.off) || 0,
        sync: o.sync || '',
        user: !!o.user,
        on: true,
      };
    }
    function loadSongs() {
      var keep = curSong() ? curSong().yt : null;
      var base = (window.KTV_SONGS || []).map(normSong).filter(Boolean);
      var added = store.get('ktv.songs.add.v1', []).map(function (o) { var s = normSong(o); if (s) s.user = true; return s; }).filter(Boolean);
      var off = store.get('ktv.songs.off.v1', {});
      var seen = {};
      songs = [];
      base.concat(added).forEach(function (s) {
        if (seen[s.yt]) return;
        seen[s.yt] = 1;
        s.on = !off[s.yt];
        s.bad = !!badMap[s.yt];
        songs.push(s);
      });
      if (keep) S.cur = indexOfYt(keep);
      S.songsVer++;
      refreshCounts();
    }
    function eraOk(s) { var box = C.eraKey(s.year); return !box || S.set[box]; }
    function eligible(s) { return s.on && !s.bad && eraOk(s) && (!S.set.onlySynced || s.sync === 'ok'); }
    function refreshCounts() { S.total = songs.filter(eligible).length; markDirty(); }
    function buildOrder() {
      order = C.playOrder(songs.filter(eligible), { shuffle: S.set.shuffle, bestFirst: S.set.bestFirst });
    }
    /**
     * The order a game was dealt can be older than the list: the built-in list is updated in
     * the middle of a party, or a song is switched back on. Such a song would come up only after
     * everything dealt before it, so the songs still to come are dealt afresh, with it among them.
     */
    function dealInMissing() {
      if (!order.length) return;
      var dealt = {};
      order.forEach(function (yt) { dealt[yt] = 1; });
      if (songs.some(function (s) { return eligible(s) && !S.played[s.yt] && !dealt[s.yt]; })) order = [];
    }
    function findNext() {
      if (!order.length) buildOrder();
      var k, i;
      for (k = 0; k < order.length; k++) {
        i = indexOfYt(order[k]);
        if (i >= 0 && i !== S.cur && !S.played[order[k]] && eligible(songs[i])) return i;
      }
      for (i = 0; i < songs.length; i++) {
        if (i !== S.cur && eligible(songs[i]) && !S.played[songs[i].yt] && order.indexOf(songs[i].yt) < 0) return i;
      }
      return -1;
    }

    // --------------------------------------------------------------- player
    function initPlayer() {
      window.onYouTubeIframeAPIReady = function () {
        player = new window.YT.Player('yt', {
          width: '100%', height: '100%',
          playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0, origin: location.origin },
          events: {
            onReady: function () {
              ready = true; S.apiReady = true; S.apiFail = false;
              try { player.setVolume(S.vol); if (MUTED) player.mute(); } catch (e) { /* ignore */ }
              markDirty();
            },
            onStateChange: function (e) {
              S.ps = e.data;
              if (e.data === 1 && holdAtResults) { holdAtResults = false; if (S.ended) { try { player.pauseVideo(); } catch (err0) { /* ignore */ } } }
              if (e.data === 1) { S.err = null; S.blocked = false; errStreak = 0; clearTimeout(blockTimer); }
              if (e.data === 1 && !MUTED && S.vol > 0) { try { if (player.isMuted()) player.unMute(); } catch (err) { /* ignore */ } }   // the console's small screen is muted: should a browser pass that on to this player, the song is still heard
              if (e.data !== -1) S.ad = false;   // the advert is over: cover the song again at once
              if (e.data === 0 && S.juke && performance.now() - loadAt > 1500) { exec('next'); return; }   // an MV is over: on to the next
              markDirty();
              frame();
            },
            onError: function (e) {
              var song = curSong();
              var gone = e.data === 100 || e.data === 101 || e.data === 150;
              S.err = e.data;
              clearTimeout(blockTimer);
              clearTimeout(skipTimer);
              errStreak++;
              if (song && gone) {
                badMap[song.yt] = e.data; store.set('ktv.bad.v1', badMap);
                song.bad = true; S.songsVer++; refreshCounts();
              }
              var auto = S.set.autoSkip && gone && errStreak < 3 && !S.ended;
              toast((song ? '「' + song.title + '」' : '') + (YT_ERR[e.data] || '影片播放錯誤') + '（代碼 ' + e.data + '）' + (auto ? '，自動換下一首' : ''), 'err');
              if (auto) skipTimer = setTimeout(function () { exec('next'); }, 1600);
              frame();
            },
          },
        });
      };
      var tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = function () { S.apiFail = true; markDirty(); };
      document.head.appendChild(tag);
      setTimeout(function () { if (!S.apiReady) { S.apiFail = true; markDirty(); } }, 12000);
    }
    function seek(t) {
      t = clamp(t, 0, S.dur > 0 ? S.dur : 36000);
      player.seekTo(t, true);
      var now = performance.now();
      seekGuard = { t: t, until: now + 900 };
      clock = C.makeClock();
      clock.sample(t, now, S.ps === 1);
      S.t = t;
    }
    function startOf(song) { var o = overrides[song.yt] || {}; return o.start != null ? o.start : song.start; }
    /** Put a song on. `at`: where to start instead of the song's usual start; `cue`: load it without playing. */
    function loadSong(i, at, cue) {
      var song = songs[i];
      if (!song || !ready) return;
      var juke = !!S.juke;   // an MV of the rotation: shown, named, and none of the game's book-keeping
      var from = at != null ? at : startOf(song);
      clearUndo();
      S.rp = null;
      S.cur = i; S.ended = false; S.fin = null; holdAtResults = false; S.rev = juke; S.lp = ''; S.peek = null;
      S.hints = { y: false, a: false, n: false };
      S.topts = null; S.toptsOff = null; S.sos = null; S.ad = false; adLast = 0; adRise = 0; loadAt = performance.now();
      S.err = null; S.blocked = false; S.ch = null; S.used = []; S.cap = null; S.line = -1; S.t = 0; S.dur = 0;
      lines = []; S.linesVer++;
      if (!juke) {
        S.played[song.yt] = 1;
        if (hist[hist.length - 1] !== song.yt) hist.push(song.yt);
        S.round = Object.keys(S.played).length;
      }
      var o = overrides[song.yt] || {};
      S.off = o.off != null ? o.off : song.off;
      clock = C.makeClock();
      seekGuard = null;
      clearTimeout(blockTimer);
      clearTimeout(skipTimer);
      if (juke || (S.set.autoplay && !cue)) {
        player.loadVideoById({ videoId: song.yt, startSeconds: from });
        blockTimer = setTimeout(function () {
          if (S.cur === i && S.err == null && S.ps !== 1 && S.ps !== 2 && S.ps !== 3 && !S.ad) { S.blocked = true; markDirty(); }
        }, 4500);
      } else {
        player.cueVideoById({ videoId: song.yt, startSeconds: from });
      }
      if (juke) { lyrToken++; S.lyr = { status: 'idle' }; }   // no questions here, so no lyrics either
      else { saveGame(); loadLyrics(song, false); }
      refreshCounts();
    }

    // ---------------------------------------------------------- MV rotation
    // For when no game is on: whole videos, one after another. It borrows the player and the
    // song sign, but nothing shown here counts as played, so the game can still draw it.
    var jukeQueue = [], jukeHist = [], jukeBack = null, jukeAsked = 0;
    function jukeOk(song) { return !!song && song.on && !song.bad && eraOk(song); }
    function jukeFill() {
      if (!order.length) buildOrder();
      jukeQueue = C.jukeOrder(songs.filter(jukeOk), order, S.played);
    }
    /** Position in the queue of the next MV that can be shown, or -1. */
    function jukeAhead() {
      for (var k = 0; k < jukeQueue.length; k++) {
        var i = indexOfYt(jukeQueue[k]);
        if (i >= 0 && i !== S.cur && jukeOk(songs[i])) return k;
      }
      return -1;
    }
    /** Take the next MV off the queue: its song index, or -1 when there is no other song. */
    function jukePick() {
      var k = jukeAhead();
      if (k < 0) { jukeFill(); k = jukeAhead(); }
      if (k < 0) return -1;
      var i = indexOfYt(jukeQueue[k]);
      jukeQueue.splice(0, k + 1);
      return i;
    }
    /** Show song i as the MV now on; the one it replaces can be reached again with P. */
    function jukeShow(i) {
      var was = curSong();
      if (was && was !== songs[i]) { jukeHist.push(was.yt); if (jukeHist.length > 60) jukeHist.shift(); }
      loadSong(i, 0);
    }
    function jukeNext() {
      var i = jukePick();
      if (i >= 0) { jukeShow(i); return; }
      if (curSong() && ready) { seek(0); player.playVideo(); }   // the only song there is: once more
      else toast('歌單裡沒有可以播的歌', 'err');
    }
    function jukePrev() {
      while (jukeHist.length) {
        var i = indexOfYt(jukeHist.pop());
        if (i < 0 || i === S.cur) continue;
        var was = curSong();
        if (was) jukeQueue.unshift(was.yt);   // N comes back to it
        loadSong(i, 0);
        return;
      }
      toast('前面沒有別支 MV 了', 'err');
    }
    /** No song on: the lobby, or the end screen. */
    function clearSong() {
      S.cur = -1; S.rev = false; S.lp = ''; S.ch = null; S.cap = null; S.peek = null;
      S.rp = null;
      S.hints = { y: false, a: false, n: false };
      S.topts = null; S.toptsOff = null; S.sos = null; S.ad = false; S.err = null; S.blocked = false;
      S.used = []; S.line = -1; S.t = 0; S.dur = 0;
      lines = []; S.linesVer++; lyrToken++; S.lyr = { status: 'idle' };
      clearTimeout(blockTimer); clearTimeout(skipTimer);
      try { if (ready) player.stopVideo(); } catch (e) { /* ignore */ }
    }
    function jukeStart() {
      var song = curSong(), wasEnded = S.ended;
      var back = { ended: wasEnded };
      if (song && !wasEnded) {   // a game song is on: remember all of it, to put it back afterwards
        back.song = song.yt; back.t = S.t; back.used = S.used.slice();
        if (S.rp) back.t = S.rp.to;   // in the middle of a replay: come back to where the question was held, not to wherever the replay had got to
        back.s = JSON.stringify({ rev: S.rev, hints: S.hints, topts: S.topts, toptsOff: S.toptsOff || null, lp: S.lp, ch: S.ch });
      }
      // what the game has used since the last rotation goes to the back of the queue
      jukeQueue = jukeQueue.filter(function (yt) { return !S.played[yt]; }).concat(jukeQueue.filter(function (yt) { return S.played[yt]; }));
      var i = jukePick();
      if (i < 0) { toast('歌單裡沒有可以播的歌', 'err'); return; }
      jukeBack = back; jukeHist = [];
      jukeAsked = 0; S.jukeAsk = false;
      S.juke = { on: true };
      undoWipe = true;
      loadSong(i, 0);
      toast('MV 輪播開始。N 下一支，P 上一支，再按 M 回到遊戲。');
    }
    function jukeEnd() {
      var back = jukeBack || {};
      S.juke = null; jukeBack = null; jukeHist = [];
      jukeAsked = 0; S.jukeAsk = false;
      undoWipe = true;
      var i = back.song ? indexOfYt(back.song) : -1;
      if (i < 0) {
        clearSong();
        S.ended = !!back.ended;
        toast('MV 輪播結束。' + (S.ended ? '' : (S.round > 0 ? '按 N 播下一首。' : '按 N 開始第一首。')));
        return;
      }
      var s = JSON.parse(back.s);
      loadSong(i, back.t, true);
      S.rev = !!s.rev; S.hints = s.hints; S.topts = s.topts; S.toptsOff = s.toptsOff; S.lp = s.lp; S.ch = s.ch; S.used = back.used || [];
      S.t = back.t;
      toast('MV 輪播結束，回到剛才那首歌，先暫停著。按空白鍵繼續，或按 N 下一首。');
    }

    // --------------------------------------------------------------- lyrics
    function getConverters() {
      if (convPromise) return convPromise;
      convPromise = new Promise(function (resolve) {
        function make() {
          try { return { toTrad: window.OpenCC.Converter({ from: 'cn', to: 'tw' }), toSimp: window.OpenCC.Converter({ from: 'tw', to: 'cn' }) }; } catch (e) { return null; }
        }
        if (window.OpenCC) { resolve(make()); return; }
        var tag = document.createElement('script');
        tag.src = 'vendor/opencc-full.js';
        tag.onload = function () { resolve(make()); };
        tag.onerror = function () { resolve(null); };
        document.head.appendChild(tag);
        setTimeout(function () { resolve(null); }, 8000);
      });
      return convPromise;
    }
    function lrcFetch(path) {
      var tries = 0;
      function go() {
        return fetch(LYRICS_API + path).then(function (r) {
          if (r.status === 404) return null;
          if (r.status === 429 && tries++ < 3) return wait(2500).then(go);
          if (!r.ok) throw new Error('歌詞服務回應 ' + r.status);
          return r.json();
        });
      }
      return go();
    }
    function waitDuration(ms) {
      var until = performance.now() + ms;
      return new Promise(function (resolve) {
        (function poll() {
          var d = ready ? (player.getDuration() || 0) : 0;
          if (d > 0 || performance.now() > until) resolve(d);
          else setTimeout(poll, 150);
        })();
      });
    }
    function searchRecords(song) {
      return getConverters().then(function (cv) {
        var combos = [[song.title, song.artist]];
        if (cv) {
          var ts = cv.toSimp(song.title), as = cv.toSimp(song.artist);
          if (ts !== song.title || as !== song.artist) combos.push([ts, as]);
        }
        var all = {};
        var chain = Promise.resolve();
        combos.forEach(function (c) {
          chain = chain.then(function () {
            var p = new URLSearchParams({ track_name: c[0] });
            if (c[1]) p.set('artist_name', c[1]);
            return lrcFetch('/api/search?' + p.toString()).then(function (arr) { (arr || []).forEach(function (r) { all[r.id] = r; }); });
          });
        });
        return chain.then(function () {
          var list = Object.keys(all).map(function (k) { return all[k]; });
          if (list.length) return list;
          return lrcFetch('/api/search?' + new URLSearchParams({ q: (song.title + ' ' + song.artist).trim() }).toString()).then(function (arr) { return arr || []; });
        });
      });
    }
    function fetchLyrics(song, force) {
      var o = overrides[song.yt] || {};
      if (o.text && !force) return Promise.resolve({ id: null, dur: null, lrc: o.text, src: 'manual' });
      var want = o.lrc || song.lrc || null;
      var cached = force ? null : store.get('ktv.lrc.' + song.yt, null);
      if (cached && (!want || cached.id === want)) return Promise.resolve(cached);
      var byId = want ? lrcFetch('/api/get/' + want) : Promise.resolve(null);
      return byId.then(function (rec) {
        if (rec) return rec;
        return waitDuration(4000).then(function (dur) {
          return searchRecords(song).then(function (list) {
            var pick = C.chooseRecord(list, dur);
            return pick ? pick.record : null;
          });
        });
      }).then(function (rec) {
        if (!rec) return { none: true };
        var out = { id: rec.id, dur: rec.duration || null, lrc: rec.syncedLyrics || null, plain: rec.syncedLyrics ? null : (rec.plainLyrics || null), src: 'lrclib' };
        store.set('ktv.lrc.' + song.yt, out);
        return out;
      });
    }
    function plainLines(entries) {
      var out = [];
      entries.forEach(function (e) {
        var c = C.classifyLine(e.text);
        if (c.kind === 'empty') return;
        out.push({ i: out.length, t: null, end: null, text: c.text, n: C.countUnits(c.text), kind: c.kind, ok: false });
      });
      return out;
    }
    function applyLyrics(res, token) {
      if (res.none) { lines = []; S.linesVer++; S.lyr = { status: 'none' }; markDirty(); return null; }
      var parsed = res.lrc ? C.parseLrc(res.lrc).lines : [];
      var synced = parsed.length > 0;
      if (!synced) {
        parsed = String(res.plain || res.lrc || '').split(/\r?\n/).map(function (s) { return { t: 0, text: s.trim() }; }).filter(function (p) { return p.text; });
      }
      var need = S.set.toTrad && C.looksSimplified(parsed.map(function (p) { return p.text; }).join(''));
      return (need ? getConverters() : Promise.resolve(null)).then(function (cv) {
        if (token !== lyrToken) return;
        if (need && cv) parsed.forEach(function (p) { p.text = cv.toTrad(p.text); });
        lines = synced ? C.buildLines(parsed, { minLen: S.set.minLen, maxLen: S.set.maxLen }) : plainLines(parsed);
        S.linesVer++;
        S.lyr = {
          status: lines.length ? 'ok' : 'none', id: res.id || null, synced: synced, n: lines.length,
          ask: lines.filter(function (l) { return l.ok; }).length,
          recDur: res.dur || null, delta: res.dur && S.dur > 0 ? Math.abs(res.dur - S.dur) : null, src: res.src || 'lrclib',
          last: lines.reduce(function (m, l) { return l.kind === 'lyric' && l.t != null && l.t > m ? l.t : m; }, 0) || null,
        };
        judgeTiming();
        markDirty();
      });
    }
    function loadLyrics(song, force) {
      var token = ++lyrToken;
      S.lyr = { status: 'loading' };
      markDirty();
      fetchLyrics(song, force).then(function (res) {
        if (token !== lyrToken) return null;
        return applyLyrics(res, token);
      }).catch(function (e) {
        if (token !== lyrToken) return;
        lines = []; S.linesVer++;
        S.lyr = { status: 'error', note: String((e && e.message) || e) };
        markDirty();
      });
    }

    // ----------------------------------------------------------- challenges
    function makeChallenge(text, extra) {
      var tokens = C.tokenize(text).map(function (t) { return { s: t.s, k: t.k }; });
      var n = tokens.filter(function (t) { return t.k === 'u'; }).length;
      var rev = [];
      for (var i = 0; i < n; i++) rev.push(false);
      return Object.assign({ i: -1, t: null, text: text, tokens: tokens, n: n, rev: rev, prev: '', stopAt: null, manual: false }, extra);
    }
    /** During an MV rotation nothing of the game can start; says so and returns true. */
    function jukeSaysNo() {
      if (!S.juke) return false;
      toast('MV 輪播中，這個功能先不能用。按 M 結束輪播，回到遊戲。', 'err');
      return true;
    }
    function canAsk() {
      if (S.cur < 0 || !ready || jukeSaysNo()) return false;
      if (S.lyr.status !== 'ok' || !S.lyr.synced) {
        toast(S.lyr.status === 'loading' ? '歌詞還在載入，等一下再按' : '這首沒有可以自動出題的歌詞，請用「自己出題」', 'err');
        return false;
      }
      return true;
    }
    /** Seconds before a line at which the music stops: the host's lead, and more when the record's times may run late. */
    function leadNow() { return S.set.lead + C.extraLead(S.lyr && S.lyr.recDur, S.dur); }
    /**
     * Whether the lyric times can be trusted to stop the music by the clock, and if not, why:
     *   past   the record's last line comes after the video has ended: another version
     *   long   the video is longer than the record: an opening scene may push every line later
     *   short  the video is shorter: it may lack part of the opening, and every line comes earlier
     *   mark   the lengths agree, but the list says this record's times were never confirmed
     * A song with a timing of its own, set by the host on this computer or given in the list, is trusted.
     */
    function judgeTiming() {
      var l = S.lyr;
      if (!l || l.status !== 'ok') return;
      var song = curSong(), o = song ? overrides[song.yt] : null;
      l.tim = l.synced ? C.timingOf(l.recDur, S.dur, l.last) : null;
      l.own = !!((o && o.off != null) || (song && song.off));
      l.why = l.own || !l.synced ? '' : l.tim && l.tim.kind !== 'ok' ? l.tim.kind : song && song.sync === 'check' ? 'mark' : '';
      l.byClock = !l.why;
    }
    function byClock() {
      judgeTiming();
      if (S.lyr.byClock !== false) return true;
      if (S.lyr.why === 'past') { toast(whyNot(S.lyr) + '。按「換歌詞…」換一份，或用「自己出題」', 'err'); return false; }
      // the host wanted a question about now: hold the music here, so that choosing the line is not a race
      try { player.pauseVideo(); } catch (e) { /* ignore */ }
      toast('音樂先停在這裡。' + whyNot(S.lyr) + '：在右邊點下一句要唱的那一句「出這句」', 'err');
      return false;
    }
    function challengeFor(idx, stopAt) {
      var line = lines[idx], prev = '';
      for (var k = idx - 1; k >= 0; k--) { if (lines[k].kind === 'lyric') { prev = lines[k].text; break; } }
      return makeChallenge(line.text, { i: idx, t: line.t, prev: prev, stopAt: stopAt });
    }
    function arm(idx, jump) {
      var line = lines[idx];
      if (!line) return;
      S.ch = challengeFor(idx, C.pauseAt(line, S.off, leadNow()));
      S.lp = 'armed'; S.peek = null; S.cap = null;
      if (jump) seek(Math.max(0, S.ch.stopAt - 7));
      if (S.ps !== 1) player.playVideo();
    }
    /** A question put back (by ⌫, or with the game after the results) that waits for a line: is that line still ahead? */
    var holdAtResults = false;   // the results are up and the player was not at rest when they went up: it is stopped the moment it plays
    function armedStill() {
      if (S.lp !== 'armed' || !S.ch) return;
      if (S.ch.i >= 0 && lines[S.ch.i]) S.ch.stopAt = C.pauseAt(lines[S.ch.i], S.off, leadNow());   // the timing may have been nudged since
      if (S.ch.stopAt != null && S.ch.stopAt <= S.t + 0.5) { S.lp = ''; S.ch = null; }                // that line has been sung already
    }
    function enterAsk() {
      S.lp = 'ask'; S.peek = null;
      // Where the music was held, by the clock that stopped it: 再聽一次 plays up to this moment again.
      // The player's own reading is no better at this instant: it is coarse and a little behind.
      if (S.ch) S.ch.held = S.t;
      sfx('stop');
      markDirty();
    }

    // ------------------------------------------------------------- commands
    function requireStart() {
      if (!S.started) { toast('請先在大螢幕視窗按「開始」', 'err'); return false; }
      if (!ready) { toast('YouTube 播放器還沒準備好', 'err'); return false; }
      return true;
    }
    function setOffset(v) {
      if (S.juke) return;   // nothing to time against
      S.off = Math.round(clamp(v, -600, 600) * 100) / 100;
      var song = curSong();
      if (song) { ov(song.yt).off = S.off; saveOv(); }
      if (S.lp === 'armed' && S.ch && S.ch.i >= 0 && lines[S.ch.i]) S.ch.stopAt = C.pauseAt(lines[S.ch.i], S.off, leadNow());
      judgeTiming();
    }
    /**
     * While the run-up to a question is played again, skipping ahead must not land in the
     * answer: the player would sing a moment of it before `tick` could stop it. Half a second
     * short of the stop also gives the clock time to settle after the jump.
     */
    function shortOfReplayEnd(t) { return S.rp ? Math.min(t, Math.max(0, S.rp.to - 0.5)) : t; }
    var CMD = {
      start: function () { S.started = true; initAudio(); keepAwake(); },
      toggle: function () {
        if (S.cur < 0 || !ready) return;
        holdAtResults = false;   // the host decides now
        if (S.ps === 1) player.pauseVideo(); else player.playVideo();
      },
      space: function () {
        if (S.lp === 'ask' || S.lp === 'answer') { CMD.lyricContinue(); return; }
        if (S.cur < 0 && S.started) { CMD.next(); return; }
        CMD.toggle();
      },
      enter: function () {
        if (S.lp === 'ask') CMD.lyricReveal();
        else if (S.lp === 'answer') CMD.lyricContinue();
      },
      seekBy: function (a) { if (S.cur >= 0 && ready) seek(shortOfReplayEnd(S.t + (Number(a.d) || 0))); },
      seekTo: function (a) { if (S.cur >= 0 && ready) seek(shortOfReplayEnd(Number(a.t) || 0)); },
      restart: function () { var song = curSong(); if (!song || !ready) return; S.rp = null; seek(startOf(song)); player.playVideo(); },
      vol: function (a) {
        S.vol = clamp(Math.round(Number(a.v) || 0), 0, 100);
        store.set('ktv.vol', S.vol);
        if (ready) { try { player.setVolume(S.vol); if (S.vol > 0 && player.isMuted && player.isMuted()) player.unMute(); } catch (e) { /* ignore */ } }
      },
      volBy: function (a) { CMD.vol({ v: S.vol + (Number(a.d) || 0) }); },
      next: function () {
        if (!requireStart()) return;
        if (S.juke) { jukeNext(); return; }
        var i = findNext();
        if (i < 0) {
          undoWipe = true;
          S.ended = true; S.lp = ''; S.ch = null; S.cap = null;
          try { player.pauseVideo(); } catch (e) { /* ignore */ }
          sfx('reveal');
          return;
        }
        loadSong(i);
      },
      prev: function () {
        if (S.juke) { if (requireStart()) jukePrev(); return; }
        if (!requireStart() || hist.length < 2) return;
        hist.pop();
        var i = indexOfYt(hist[hist.length - 1]);
        if (i >= 0) loadSong(i);
      },
      load: function (a) {
        if (!requireStart()) return;
        var i = Number(a.i);
        if (!S.juke) { loadSong(i); return; }
        if (!songs[i]) return;   // asked for by name during the rotation: that MV now, and not again soon
        jukeQueue = jukeQueue.filter(function (yt) { return yt !== songs[i].yt; });
        jukeShow(i);
      },
      /** MV rotation on or off. In the middle of a song the first press only asks: M sits next to N. */
      juke: function () {
        if (S.juke) { jukeEnd(); return; }
        if (!requireStart()) return;
        if (S.cur >= 0 && !S.ended && Date.now() - jukeAsked > 5000) {
          jukeAsked = Date.now(); S.jukeAsk = true;
          toast('再按一次 M 就開始 MV 輪播。這首歌會先停在這裡，結束輪播後可以接著玩。');
          return;
        }
        jukeStart();
      },
      reveal: function () {
        if (S.cur < 0 || S.rev) return;
        S.rev = true; S.peek = null;
        sfx('reveal');
      },
      peek: function () { if (S.cur >= 0) S.peek = coverOn(); },
      hint: function (a) {
        if (S.cur < 0 || S.rev) return;
        if (a.k === 'y' || a.k === 'a' || a.k === 'n') S.hints[a.k] = !S.hints[a.k];   // pressed again: take the hint back
      },
      lyricRandom: function () {
        if (!canAsk() || !byClock()) return;
        var idx = C.pickTarget(lines, S.t - S.off, { minAhead: S.set.minAhead, maxAhead: S.set.maxAhead, exclude: new Set(S.used) });
        if (idx < 0) { toast('後面沒有可以出題的歌詞了，可以在歌詞清單點某一句的「出題」', 'err'); return; }
        arm(idx, false);
      },
      lyricNext: function () {
        if (!canAsk() || !byClock()) return;
        var idx = C.nextTarget(lines, S.t - S.off, { minAhead: Math.max(1, leadNow() + 0.6), exclude: new Set(S.used) });
        if (idx < 0) { toast('後面沒有可以出題的歌詞了', 'err'); return; }
        arm(idx, false);
      },
      lyricPick: function (a) {
        if (!canAsk() || !byClock()) return;
        var line = lines[Number(a.i)];
        if (!line || line.t == null) return;
        // A line still ahead is reached by playing on, however far off: the music is not touched.
        // Only a line already sung (its button says 跳回出題) is gone back for.
        arm(line.i, C.pickJumps(line, S.off, leadNow(), S.t));
      },
      /**
       * 出這句, for a song whose lyric times cannot be trusted: the host presses it when the line
       * before has been sung. The music stops here and this line is asked; and since a stop for
       * this line belongs exactly here, the moment also gives the song its timing.
       */
      lyricPickNow: function (a) {
        if (!canAsk()) return;
        var line = lines[Number(a.i)];
        if (!line || line.kind !== 'lyric' || line.t == null) return;
        try { player.pauseVideo(); } catch (e) { /* ignore */ }
        setOffset(S.t - line.t + leadNow());
        S.ch = challengeFor(line.i, S.t);
        S.peek = null; S.cap = null;
        enterAsk();
        toast('這首的歌詞時間已經用這一句對好');
      },
      lyricManual: function (a) {
        if (S.cur < 0 || !ready || jukeSaysNo()) return;
        var input = String(a.input || '').trim();
        if (!input) return;
        var text = input;
        if (/^\d{1,2}$/.test(input)) {
          var n = clamp(parseInt(input, 10), 1, 40);
          S.ch = makeChallenge('', { manual: true });
          S.ch.tokens = []; S.ch.rev = [];
          for (var k = 0; k < n; k++) { S.ch.tokens.push({ s: '', k: 'u' }); S.ch.rev.push(false); }
          S.ch.n = n;
        } else {
          S.ch = makeChallenge(text, { manual: true });
          if (!S.ch.n) { S.ch = null; toast('這一句沒有可以算字數的字', 'err'); return; }
        }
        try { player.pauseVideo(); } catch (e) { /* ignore */ }
        enterAsk();
      },
      lyricCancel: function () {
        if (!S.lp) return;
        S.lp = ''; S.ch = null; S.peek = null;
        S.rp = null;   // heard again at this moment: the music simply plays on
      },
      lyricHint: function () {
        if (S.lp !== 'ask' || !S.ch) return;
        var units = S.ch.tokens.filter(function (t) { return t.k === 'u'; });
        var hiddenOnes = S.ch.rev.map(function (r, i) { return r || !units[i].s; });
        var idx = C.pickHidden(hiddenOnes);
        if (idx >= 0) S.ch.rev[idx] = true;
      },
      lyricHint2: function () {
        if (S.lp !== 'ask' || !S.ch) { toast('「提示兩個字」要在歌詞題進行中才能用', 'err'); return; }
        CMD.lyricHint(); CMD.lyricHint();
        sfx('point');
      },
      /** The host chooses a character in the console: it shows on the big screen, or hides again if it was showing. */
      lyricRevealAt: function (a) {
        if (S.lp !== 'ask' || !S.ch) return;
        var i = Number(a.i);
        var units = S.ch.tokens.filter(function (t) { return t.k === 'u'; });
        if (i !== Math.floor(i) || i < 0 || i >= units.length || !units[i].s) return;   // a question given only as a number has nothing to show
        S.ch.rev[i] = !S.ch.rev[i];
        if (S.ch.rev[i]) sfx('point');
      },
      choices: function () {
        var c;
        if (S.lp === 'ask' && S.ch) {
          if (S.ch.opts) { S.ch.optsOff = S.ch.opts; S.ch.opts = null; return; }                      // pressed again: put them away
          if (S.ch.optsOff) { S.ch.opts = S.ch.optsOff; S.ch.optsOff = null; sfx('point'); return; }   // the same three as before
          c = S.ch.i >= 0 ? C.pickChoices(lines, S.ch.i) : null;
          if (!c) { toast('這一題沒辦法三選一：這首可用的歌詞太少，或是自己出的題', 'err'); return; }
          S.ch.opts = { list: c.options, ans: c.answer };
        } else if (S.cur >= 0 && !S.rev && !S.lp && !S.ended) {
          if (S.topts) { S.toptsOff = S.topts; S.topts = null; return; }
          if (S.toptsOff) { S.topts = S.toptsOff; S.toptsOff = null; sfx('point'); return; }
          c = C.pickTitleChoices(songs, S.cur);
          if (!c) { toast('歌單太少，沒辦法三選一', 'err'); return; }
          S.topts = { list: c.options, ans: c.answer };
        } else { toast('「三選一」要在猜歌名或歌詞題進行中才能用', 'err'); return; }
        sfx('point');
      },
      sos: function () {
        if (S.sos) { S.sos = null; return; }
        if (S.cur < 0 || S.ended || jukeSaysNo()) return;
        var secs = clamp(Math.round(Number(S.set.sosSecs) || 30), 1, 600);
        S.sos = { end: Date.now() + secs * 1000, left: secs };
        sfx('point');
      },
      lifeline: function (a) {
        var team = S.teams[Number(a.i)], k = a.k;
        if (!team || !/^[cws]$/.test(k)) return;
        if (!team.ll) team.ll = {};
        if (team.ll[k]) { team.ll[k] = false; saveGame(); return; }   // clicked by mistake: give it back
        if (jukeSaysNo()) return;
        var inAsk = S.lp === 'ask' && !!S.ch, inTitle = S.cur >= 0 && !S.rev && !S.lp && !S.ended;
        if (k === 'w' ? !inAsk : (k === 'c' ? !(inAsk || inTitle) : S.cur < 0)) { toast('現在沒有題目，這個求救先留著', 'err'); return; }
        team.ll[k] = true;
        saveGame();
        if (k === 'c') { if (!(inAsk ? S.ch.opts : S.topts)) CMD.choices(); }   // already showing: leave them
        else if (k === 'w') toast('已記在「' + team.name + '」：在「這一題」點要亮的兩個字，想隨機就按 W');   // which two is the host's call
        else if (!S.sos) CMD.sos();
      },
      lyricReveal: function () {
        if (S.lp !== 'ask' || !S.ch) return;
        S.ch.rev = S.ch.rev.map(function () { return true; });
        S.lp = 'answer';
        sfx('reveal');
      },
      lyricContinue: function () {
        if ((S.lp !== 'ask' && S.lp !== 'answer') || !S.ch) return;
        undoWipe = true;   // the music moves on: this question is over
        var line = S.ch.i >= 0 ? lines[S.ch.i] : null;
        if (S.ch.i >= 0) S.used.push(S.ch.i);
        if (S.ch.text) {
          var len = line && line.end != null ? clamp(line.end - line.t, 2.5, 9) : 5;
          var sungFrom = S.rp ? Math.max(S.t, S.rp.to) : S.t;   // heard again at this moment: the line comes only after the place the music was held
          S.cap = { text: S.ch.text, until: sungFrom + len + 0.8 };
        }
        S.lp = ''; S.ch = null; S.peek = null;
        S.rp = null;   // heard again at this moment: nothing stops the music at the old place now
        if (ready) player.playVideo();
      },
      /**
       * 再聽一次: the audience wants the run-up to the question once more. The music goes back
       * `s` seconds from where the question was held and plays; `tick` stops it at that place
       * again. Pressed while it is playing again, it goes back another `s` seconds from where
       * the music has got to, so that two presses of ten make twenty.
       * The question itself is not touched, and this is not a step for ⌫ to take back.
       */
      lyricReplay: function (a) {
        if ((S.lp !== 'ask' && S.lp !== 'answer') || !S.ch || !ready) { toast('「再聽一次」要在歌詞題進行中才能用', 'err'); return; }
        var s = clamp(Number(a.s) || 10, 5, 60);
        var held = S.ch.held != null ? S.ch.held : (S.rp ? S.rp.to : S.t);
        if (held < 0.5) { toast('這一題就在歌的開頭，前面沒有可以再聽的', 'err'); return; }
        var from = Math.max(0, (S.rp ? Math.min(S.t, held) : held) - s);
        S.rp = { to: held };
        seek(from);
        player.playVideo();
      },
      undo: function () {
        var e = undoStack.pop();
        if (!e) { toast('沒有可以回上一步的動作', 'err'); return; }
        var s = JSON.parse(e.s);
        if (e.song) {   // 下一首 pressed by mistake: back to the song before, where it was
          var back = indexOfYt(e.song), skipped = curSong();
          if (back < 0) { toast('回不去上一首了', 'err'); return; }
          if (skipped) { delete S.played[skipped.yt]; if (hist[hist.length - 1] === skipped.yt) hist.pop(); }
          loadSong(back, e.t);
          S.rev = !!s.rev; S.hints = s.hints; S.topts = s.topts; S.toptsOff = s.toptsOff;
          saveGame();
          toast('已回到上一首');
          return;
        }
        S.rev = !!s.rev; S.hints = s.hints; S.topts = s.topts; S.toptsOff = s.toptsOff; S.lp = s.lp; S.ch = s.ch; S.peek = null;
        putTeams(s.teams);
        if (e.timing && curSong() && curSong().yt === e.timing.yt) {   // 出這句 also set the song's timing: that goes back too
          setOffset(e.timing.off);
          if (!e.timing.own) { delete ov(e.timing.yt).off; saveOv(); judgeTiming(); }
        }
        S.sos = s.sos && s.sos.end > Date.now() ? s.sos : null;
        armedStill();
        var wasEnded = S.ended, finWas = S.fin;
        S.ended = !!s.ended; S.fin = s.fin || null;
        if (wasEnded && !S.ended) { holdAtResults = false; if (finWas && finWas.playing && ready) { try { player.playVideo(); } catch (e2) { /* ignore */ } } }   // the results are taken back: the music that was playing plays on
        else if (!wasEnded && S.ended) { holdAtResults = S.ps !== 2 && S.ps !== 0; try { if (ready) player.pauseVideo(); } catch (e3) { /* ignore */ } }                         // back on the results
        saveGame();
        toast('已回上一步：收回「' + e.what + '」');
      },
      offsetBy: function (a) { setOffset(S.off + (Number(a.d) || 0)); },
      offsetSet: function (a) { setOffset(Number(a.v) || 0); },
      offsetSyncLine: function (a) {
        var line = lines[Number(a.i)];
        if (!line || line.t == null) return;
        setOffset(S.t - line.t);
        toast('已對時：這一句從現在開始唱');
      },
      offsetTap: function () {
        if (!S.lyr.synced || !lines.length) return;
        var lt = S.t - S.off, best = null;
        lines.forEach(function (l) {
          if (l.kind !== 'lyric') return;
          if (!best || Math.abs(l.t - lt) < Math.abs(best.t - lt)) best = l;
        });
        if (!best || Math.abs(best.t - lt) > 6) { toast('附近沒有歌詞可以對時，請在歌詞清單按某一句的「對時」', 'err'); return; }
        setOffset(S.t - best.t);
        toast('已對時到「' + best.text.slice(0, 10) + '」');
      },
      score: function (a) {
        var team = S.teams[Number(a.i)];
        if (!team) return;
        team.score = clamp(team.score + (Number(a.d) || 0), -999, 9999);
        if (a.d > 0) sfx('point');
        saveGame();
      },
      teamName: function (a) { var team = S.teams[Number(a.i)]; if (team) { team.name = String(a.name || '').slice(0, 12) || '隊伍'; saveGame(); } },
      teamAdd: function () { undoWipe = true; if (S.teams.length < 6) { S.teams.push({ name: '第 ' + (S.teams.length + 1) + ' 隊', score: 0, ll: {} }); saveGame(); } },
      teamRemove: function (a) { undoWipe = true; if (S.teams.length > 1) { S.teams.splice(Number(a.i), 1); saveGame(); } },
      scoresReset: function () { S.teams.forEach(function (t) { t.score = 0; t.ll = {}; }); saveGame(); },
      scoresToggle: function () { S.showScores = !S.showScores; saveGame(); },
      setting: function (a) {
        if (!(a.k in DEFAULT_SET)) return;
        S.set[a.k] = typeof DEFAULT_SET[a.k] === 'number' ? Number(a.v) : !!a.v;
        if (a.k === 'lead') S.set.leadSet = true;
        store.set('ktv.set.v1', S.set);
        if (a.k === 'minLen' || a.k === 'maxLen') {
          lines.forEach(function (l) { l.ok = l.kind === 'lyric' && l.t != null && l.n >= S.set.minLen && l.n <= S.set.maxLen; });
          if (S.lyr.status === 'ok') S.lyr.ask = lines.filter(function (l) { return l.ok; }).length;
          S.linesVer++;
        }
        if (/^era|onlySynced|shuffle|bestFirst/.test(a.k)) { order = []; refreshCounts(); saveGame(); }
      },
      songsAdd: function (a) {
        var list = C.parseSongLines(a.text || '');
        var added = store.get('ktv.songs.add.v1', []);
        var n = 0, named = 0;
        list.forEach(function (s) {
          var mine = null;
          added.forEach(function (x) { if (C.parseYouTubeId(x.yt || x.id || x.url || '') === s.yt) mine = x; });
          if (mine) {   // pasted before: a name given now fills in or corrects what is stored
            if (s.title && (mine.title !== s.title || (s.artist && mine.artist !== s.artist) || (s.year && mine.year !== s.year))) {
              mine.title = s.title;
              if (s.artist) mine.artist = s.artist;
              if (s.year) mine.year = s.year;
              named++;
            }
            return;
          }
          if (indexOfYt(s.yt) >= 0) return;
          added.push(s); n++;
        });
        store.set('ktv.songs.add.v1', added);
        loadSongs();
        if (n) order = [];
        var said = [];
        if (n) said.push('已加入 ' + n + ' 首');
        if (named) said.push('已補上 ' + named + ' 首的歌名');
        toast(said.length ? said.join('，') : '沒有加入新歌：連結看不懂，或歌單裡已經有了', said.length ? 'info' : 'err');
      },
      songToggle: function (a) {
        var off = store.get('ktv.songs.off.v1', {});
        if (badMap[a.yt]) { delete badMap[a.yt]; store.set('ktv.bad.v1', badMap); delete off[a.yt]; }
        else if (off[a.yt]) delete off[a.yt]; else off[a.yt] = 1;
        store.set('ktv.songs.off.v1', off);
        songs.forEach(function (s) { s.on = !off[s.yt]; s.bad = !!badMap[s.yt]; });
        S.songsVer++;
        dealInMissing();
        refreshCounts();
      },
      songsReset: function () {
        store.del('ktv.songs.add.v1'); store.del('ktv.songs.off.v1');
        loadSongs(); order = [];
        toast('已還原成內建歌單');
      },
      lyricsRefetch: function () {
        var song = curSong();
        if (!song) return;
        var o = ov(song.yt);
        delete o.text; delete o.lrc; saveOv();
        store.del('ktv.lrc.' + song.yt);
        loadLyrics(song, true);
      },
      lyricsPaste: function (a) {
        var song = curSong();
        var text = String(a.text || '').trim();
        if (!song || !text) return;
        ov(song.yt).text = text; saveOv();
        loadLyrics(song, false);
        toast('已改用貼上的歌詞');
      },
      startHere: function () {
        var song = curSong();
        if (!song) return;
        ov(song.yt).start = Math.round(S.t * 10) / 10; saveOv();
        toast('以後這首會從 ' + C.fmtTime(S.t) + ' 開始播');
      },
      gameReset: function () {
        undoWipe = true;
        S.juke = null; jukeBack = null; jukeHist = []; jukeQueue = [];
        S.played = {}; hist = []; order = []; S.ended = false; S.fin = null; S.cur = -1; S.round = 0; S.toptsOff = null;
        S.lp = ''; S.ch = null; S.rev = false; S.cap = null; S.err = null; lines = []; S.linesVer++; S.lyr = { status: 'idle' };
        S.teams.forEach(function (t) { t.score = 0; t.ll = {}; });
        S.topts = null; S.sos = null; S.ad = false;
        try { if (ready) player.stopVideo(); } catch (e) { /* ignore */ }
        saveGame(); refreshCounts();
        toast('已重新開始：分數歸零，所有歌都可以再出一次');
      },
      /**
       * 結束遊戲，公布成績: the results go up on the TV and the music stops. The game underneath is kept, so
       * that the same button (now 回到遊戲), ⌫ or 下一首 carries on with it; the scores stay as they are.
       */
      finish: function () {
        if (!S.started) { toast('請先在大螢幕視窗按「開始」', 'err'); return; }
        if (S.juke) { toast('MV 輪播中：先按 M 結束輪播，再公布成績', 'err'); return; }
        if (S.ended) {
          var f = S.fin;
          if (!f) return;   // every song has been sung: there is no game to go back to
          S.ended = false; S.fin = null; S.lp = f.lp; S.ch = f.ch;
          holdAtResults = false;
          armedStill();
          if (f.playing && ready) { try { player.playVideo(); } catch (e) { /* ignore */ } }
          return;
        }
        S.fin = { lp: S.lp, ch: S.ch, playing: S.ps === 1 || S.ps === 3 || (S.ps === -1 && S.cur >= 0) };   // 3: fetching more of the video; -1: an advert before the song
        S.ended = true; S.lp = ''; S.ch = null; S.cap = null; S.sos = null; S.rp = null; S.peek = null;
        holdAtResults = S.ps !== 2 && S.ps !== 0;   // a player that cannot be stopped this instant (still fetching, or in an advert) is stopped when it plays
        try { if (ready) player.pauseVideo(); } catch (e) { /* ignore */ }
        sfx('reveal');
      },
      fullscreen: function () {
        try {
          if (document.fullscreenElement) document.exitFullscreen();
          else document.documentElement.requestFullscreen();
        } catch (e) { /* ignore */ }
      },
    };
    function exec(name, args) {
      var fn = CMD[name];
      if (!fn) return;
      args = args || {};
      var before = name === 'undo' ? null : roundSnap(), curBefore = S.cur, tBefore = S.t;
      var songBefore = curSong(), ovBefore = songBefore && overrides[songBefore.yt];
      var timing = name === 'lyricPickNow' && songBefore ? { yt: songBefore.yt, off: S.off, own: !!(ovBefore && ovBefore.off != null) } : null;
      undoWipe = false;
      if (name !== 'juke') { jukeAsked = 0; S.jukeAsk = false; }   // an M that was a slip is forgotten
      try { fn(args); } catch (e) { toast('出了點問題：' + ((e && e.message) || e), 'err'); if (window.console) console.error(e); }
      if (before !== null) {
        if (name === 'next' && curBefore >= 0 && S.cur >= 0 && S.cur !== curBefore) {
          undoStack = [{ what: '下一首', song: songs[curBefore].yt, t: tBefore, s: before }];
        } else if (undoWipe || S.cur !== curBefore) {
          undoStack = [];
        } else if ((UNDO_WHAT[name] || name === 'space') && roundSnap() !== before) {
          undoStack.push({ what: undoWhat(name, args) || '剛才那一步', s: before, timing: timing });
          if (undoStack.length > 40) undoStack.shift();
        }
      }
      if (S.juke) undoStack = [];   // the rotation keeps no steps: M is its own way back
      S.undo = undoStack.length ? undoStack[undoStack.length - 1].what : '';
      markDirty();
      frame();
    }

    // ----------------------------------------------------------------- sfx
    function initAudio() {
      try {
        actx = actx || new (window.AudioContext || window.webkitAudioContext)();
        if (actx.state === 'suspended') actx.resume();
      } catch (e) { actx = null; }
    }
    function tone(freq, at, len, gain) {
      var osc = actx.createOscillator(), g = actx.createGain();
      osc.type = 'triangle'; osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(gain || 0.18, at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, at + len);
      osc.connect(g); g.connect(actx.destination);
      osc.start(at); osc.stop(at + len + 0.05);
    }
    function sfx(name) {
      if (!S.set.sfx || !actx) return;
      try {
        var t = actx.currentTime + 0.02;
        if (name === 'stop') { tone(880, t, 0.14); tone(660, t + 0.14, 0.14); tone(440, t + 0.28, 0.35); }
        else if (name === 'reveal') { tone(523, t, 0.12); tone(659, t + 0.1, 0.12); tone(784, t + 0.2, 0.12); tone(1047, t + 0.3, 0.4); }
        else if (name === 'point') { tone(988, t, 0.1); tone(1319, t + 0.09, 0.3); }
      } catch (e) { /* ignore */ }
    }

    // --------------------------------------------------------------- render
    function phaseOf() {
      if (S.ended) return 'end';
      if (!S.started || S.cur < 0) return 'lobby';
      if (S.juke) return 'juke';
      if (S.lp === 'ask') return 'ask';
      if (S.lp === 'answer') return 'answer';
      if (S.lp === 'armed') return 'armed';
      return S.rev ? 'revealed' : 'title';
    }
    /**
     * 準備出題時就先遮住影片 covers the picture for the last stretch before the stop only: a line may have
     * been chosen minutes ahead, and the picture should not be gone all that while.
     */
    var ARMED_COVER = 10, nearWas = false;
    function armedNear() { return !S.ch || S.ch.stopAt == null || S.ch.stopAt - S.t <= ARMED_COVER; }
    function coverOn() {
      if (S.cur < 0 || S.ended) return true;
      if (S.ad && S.set.adShow) return false;   // an advert: show it, its Skip button is inside the picture
      if (S.peek != null) return !S.peek;
      if (S.lp === 'ask' || S.lp === 'answer') return true;
      if (S.lp === 'armed' && S.set.coverArmed && armedNear()) return true;
      return !S.rev;
    }
    var dom = {};
    ['startOverlay', 'roundNo', 'modeLabel', 'scores', 'cTitle', 'cArtist', 'cYear', 'subLead', 'subMain', 'subCount', 'subCountN', 'subCountNote', 'subOpts', 'sos', 'sosLeft', 'stageMsg', 'lobbySub', 'endScreen', 'endTitle', 'endHead', 'endScores', 'endFoot', 'nyeChip', 'nyeBanner', 'startNote'].forEach(function (id) { dom[id] = document.getElementById(id); });

    function teamsHTML() {
      return S.teams.map(function (t, i) {
        var ll = t.ll || {};
        var marks = S.set.lifelines ? '<span class="lls">' + LIFELINES.map(function (p) { return '<i class="ll' + (ll[p[0]] ? ' used' : '') + '" data-k="' + p[0] + '">' + p[1] + '</i>'; }).join('') + '</span>' : '';
        return '<div class="team" data-i="' + i + '" style="--tc:' + TEAM_COLORS[i % TEAM_COLORS.length] + '"><span class="nm">' + esc(t.name) + '</span>' + marks + '<span class="pts">' + t.score + '</span></div>';
      }).join('');
    }
    function renderStage() {
      var ph = phaseOf();
      var body = document.body;
      var song = curSong();
      setAttr(body, 'data-phase', ph);
      setAttr(body, 'data-cover', coverOn() ? 'on' : 'off');
      setAttr(body, 'data-playing', S.ps === 1 ? '1' : '0');
      setAttr(body, 'data-opts', ((ph === 'ask' || ph === 'answer') && S.ch && S.ch.opts) || (ph === 'title' && S.topts) ? '1' : '0');
      dom.startOverlay.hidden = S.started;
      setText(dom.startNote, S.apiFail && !S.apiReady ? '連不上 YouTube。請確認網路，並用 http://localhost 開啟這個頁面。' : (S.apiReady ? '' : '正在連接 YouTube…'));

      setHTML(dom.roundNo, song && ph !== 'lobby' && ph !== 'end' && ph !== 'juke' ? '第<b>' + S.round + '</b>首<span>／共 ' + S.total + ' 首</span>' : '');
      setText(dom.modeLabel, ph === 'juke' ? 'MV 輪播' : (ph === 'title' ? '猜歌名' : (ph === 'ask' || ph === 'answer' ? '接下一句' : '')));

      var scoreKey = S.teams.map(function (t) { return t.score; }).join(',');
      setHTML(dom.scores, S.showScores && S.started && ph !== 'end' && ph !== 'juke' ? teamsHTML() : '');
      if (prevScores && prevScores !== scoreKey) {
        var before = prevScores.split(',');
        S.teams.forEach(function (t, i) {
          if (String(t.score) === before[i]) return;
          var node = $('#scores .team[data-i="' + i + '"]');
          if (node) { node.classList.remove('bump'); void node.offsetWidth; node.classList.add('bump'); }
        });
      }
      prevScores = scoreKey;

      if (song) {
        if (S.rev) { setHTML(dom.cTitle, esc(song.title)); dom.cTitle.className = 'v'; }
        else if (S.hints.n) { setHTML(dom.cTitle, tilesHTML(C.tokenize(song.title), null)); dom.cTitle.className = 'v'; }
        else { setHTML(dom.cTitle, '？？？'); dom.cTitle.className = 'v q'; }
        var showA = S.rev || S.hints.a, showY = S.rev || S.hints.y;
        setHTML(dom.cArtist, showA ? esc(song.artist || '—') + (ph === 'juke' && song.year ? '<span class="yr">' + esc(song.year) + '</span>' : '') : '？？？');
        dom.cArtist.className = 'v' + (showA ? (S.rev ? '' : ' hint') : ' q');
        setHTML(dom.cYear, showY ? esc(song.year || '—') : '？？？？');
        dom.cYear.className = 'v' + (showY ? (S.rev ? '' : ' hint') : ' q');
      }

      if ((ph === 'ask' || ph === 'answer') && S.ch) {
        var gaps = S.ch.tokens.filter(function (t) { return t.k !== 'u'; }).length;
        var words = S.ch.tokens.filter(function (t) { return t.k === 'u' && /^[A-Za-z0-9]/.test(t.s || '') && t.s.length > 1; }).length;
        var cols = S.ch.n * 1.46 + gaps * 0.7 + words * 0.82;   // lantern pitch in em: see .u in app.css
        dom.subMain.style.setProperty('--fs', 'min(15vh, ' + (86 / Math.max(cols, 4)).toFixed(2) + 'vw)');
        setHTML(dom.subLead, '<b>接下一句！</b>' + (S.set.showPrev && S.ch.prev ? '<span class="prev">' + esc(S.ch.prev) + '</span>' : ''));
        setHTML(dom.subMain, tilesHTML(S.ch.tokens, S.ch.rev));
        dom.subCount.hidden = false;
        setText(dom.subCountN, String(S.ch.n));
        setText(dom.subCountNote, words ? '英文一個單字算一格' : '');
      } else {
        dom.subCount.hidden = true;
        setHTML(dom.subLead, ph === 'title' && S.topts ? '<b>三選一</b><span class="prev">歌名是哪一個？</span>' : '');
        var cap = '';
        if (S.cap) cap = S.cap.text;
        else if (S.set.karaoke && S.rev && !S.lp && S.line >= 0 && lines[S.line] && lines[S.line].kind === 'lyric') {
          var l = lines[S.line], lt = S.t - S.off;
          if (lt < (l.end != null ? l.end + 0.3 : l.t + 6)) cap = l.text;
        }
        setHTML(dom.subMain, cap ? '<span class="cap">' + esc(cap) + '</span>' : '');
      }

      var opts = null;
      if ((ph === 'ask' || ph === 'answer') && S.ch && S.ch.opts) opts = S.ch.opts;
      else if (ph === 'title' && S.topts) opts = S.topts;
      dom.subOpts.hidden = !opts;
      setHTML(dom.subOpts, opts ? optsHTML(opts, ph === 'answer') : '');
      dom.sos.hidden = !S.sos;
      setText(dom.sosLeft, S.sos ? String(S.sos.left) : '');

      var msg = '';
      if (S.apiFail && !S.apiReady) msg = '連不上 YouTube，請檢查網路後重新整理';
      else if (S.err != null) msg = '這首播不出來，換下一首';
      else if (S.ad) msg = '廣告時間，歌曲馬上開始';
      else if (S.blocked) msg = '請在這個視窗點一下，讓瀏覽器播放聲音';
      setText(dom.stageMsg, msg);
      setText(dom.lobbySub, S.started ? (S.round > 0 ? '主持人按 N 播下一首' : '主持人按 N 開始第一首（共 ' + S.total + ' 首）') : '');

      dom.endScreen.hidden = ph !== 'end';
      if (ph === 'end') {
        // the results: who won, then every team by place
        var st = C.standings(S.teams), ranked = st.kind === 'win' || st.kind === 'tie';
        setText(dom.endHead, st.kind === 'win' ? '冠軍：' + st.winners[0] : st.kind === 'tie' ? '平手！' + st.winners.join('、') + ' 並列冠軍'
          : st.kind === 'none' ? '這一場還沒有人得分' : st.rows.length ? st.rows[0].name + ' 拿到 ' + st.rows[0].score + ' 分' : '');
        setAttr(dom.endScreen, 'data-n', String(st.rows.length));
        setHTML(dom.endScores, st.rows.map(function (r) {
          var label = r.win ? (st.kind === 'tie' ? '並列冠軍' : '冠軍') : ranked ? '第 ' + r.place + ' 名' : '';
          return '<div class="team' + (r.win ? ' win' : '') + '" style="--tc:' + TEAM_COLORS[r.i % TEAM_COLORS.length] + '">' +
            (label ? '<div class="place' + (r.win ? ' crown' : '') + '">' + label + '</div>' : '') +
            '<div class="nm">' + esc(r.name) + '</div><div class="pts">' + r.score + '</div>' +
            '<div class="ll">' + (r.used ? '用了 ' + r.used + ' 次求救' : '沒用求救') + '</div></div>';
        }).join(''));
        setText(dom.endFoot, (S.fin ? '' : '全部唱完了。') + (S.round > 0 ? '這一場唱了 ' + S.round + ' 首歌' : '這一場還沒開始唱'));
      }
    }

    function peekNext() {
      var i, k;
      if (S.juke) { k = jukeAhead(); i = k >= 0 ? indexOfYt(jukeQueue[k]) : -1; }
      else i = findNext();
      return i >= 0 ? { title: songs[i].title, artist: songs[i].artist } : null;
    }
    function broadcast(force) {
      var now = performance.now();
      lastPost = now;
      post({ type: 'state', s: S, song: curSong(), next: S.started ? peekNext() : null, cover: coverOn(), phase: phaseOf() });
      var key = S.songsVer + ':' + S.linesVer;
      if (force || key !== lastFull) {
        lastFull = key;
        post({ type: 'full', songsVer: S.songsVer, linesVer: S.linesVer, songs: songs, lines: lines });
      }
    }

    // ----------------------------------------------------------------- loop
    function frame() {
      if (dirty) { dirty = false; renderStage(); broadcast(false); }
      else if (performance.now() - lastPost > 200) broadcast(false);
    }
    function tick() {
      if (ready && S.cur >= 0) {
        var now = performance.now();
        var raw = 0;
        try { raw = player.getCurrentTime() || 0; } catch (e) { raw = S.t; }
        var playing = S.ps === 1;
        if (S.ps === -1 && S.err == null) {
          // "unstarted" while the clock runs is a pre-roll advert; a stalled player's clock stands still
          if (!S.ad) {
            if (adLast > 0 && raw > adLast + 0.05 && raw < adLast + 2) adRise++;
            if (adRise >= 2 && now - loadAt > 1200) { S.ad = true; S.blocked = false; clearTimeout(blockTimer); markDirty(); }
          }
          adLast = raw;
        } else if (S.ad) { S.ad = false; markDirty(); }
        if (seekGuard) {
          if (now > seekGuard.until || Math.abs(raw - seekGuard.t) < 2) seekGuard = null;
        }
        if (!seekGuard) clock.sample(raw, now, playing);
        var est = seekGuard ? seekGuard.t : clock.now(now);
        if (Math.abs(est - S.t) > 0.005) S.t = est;

        var d = 0;
        try { d = player.getDuration() || 0; } catch (e) { d = 0; }
        if (d > 0 && Math.abs(d - S.dur) > 0.5) {
          S.dur = d;
          if (S.lyr && S.lyr.recDur) S.lyr.delta = Math.abs(S.lyr.recDur - d);
          judgeTiming();
          markDirty();
        }

        if (S.lp === 'armed' && S.ch && S.ch.stopAt != null && playing && !seekGuard) {
          if (est > S.ch.stopAt + 1.5) {
            S.lp = ''; S.ch = null;
            toast('那一句已經唱過了，已取消出題', 'err');
          } else if (est >= S.ch.stopAt - 0.02) {
            player.pauseVideo();
            enterAsk();
          }
        }
        var near = S.lp === 'armed' && armedNear();   // the moment the picture is to be covered needs a redraw of its own
        if (near !== nearWas) { nearWas = near; if (S.set.coverArmed) markDirty(); }

        // 再聽一次: the run-up to a question is playing again and has to stop where the question
        // was held. Stopping on the mark itself always lands a little late, and every replay
        // would then creep nearer the answer. So the music stops a little short of it, and is
        // then put on the mark exactly.
        if (S.rp) {
          if ((S.lp !== 'ask' && S.lp !== 'answer') || !S.ch) { S.rp = null; markDirty(); }   // the question was taken back meanwhile: nothing to stop for
          else {
            if (playing && !seekGuard && est >= S.rp.to - 0.15) { S.rp.end = true; player.pauseVideo(); }
            // only once the player reports that it has stopped: it stays stopped through a jump then, and would play on from any other state
            if (S.rp.end && S.ps === 2) { seek(S.rp.to); S.rp = null; markDirty(); }
          }
        }

        var li = S.lyr.synced && lines.length && !S.ad ? C.lineIndexAt(lines, est - S.off) : -1;
        if (li !== S.line) { S.line = li; markDirty(); }
        if (S.cap && est > S.cap.until) { S.cap = null; markDirty(); }
      }
      if (S.jukeAsk && Date.now() - jukeAsked > 5000) { S.jukeAsk = false; markDirty(); }
      if (S.sos) {
        var left = Math.max(0, Math.ceil((S.sos.end - Date.now()) / 1000));
        if (left !== S.sos.left) { S.sos.left = left; markDirty(); }
        if (left <= 0) { S.sos = null; sfx('stop'); markDirty(); }
      }
      frame();
    }

    // ------------------------------------------------------------- new year
    function nyeTick() {
      var now = new Date();
      var chip = '';
      var banner = '';
      if (S.set.nye) {
        if (now.getMonth() === 0 && now.getDate() === 1 && now.getHours() === 0 && now.getMinutes() === 0 && now.getSeconds() < 25) {
          banner = '<div class="yr">' + now.getFullYear() + '</div><div class="hny">新年快樂</div>';
        } else {
          var target = new Date(now.getFullYear() + 1, 0, 1, 0, 0, 0);
          var left = Math.floor((target - now) / 1000);
          if (left > 0 && left <= 12 * 3600) {
            var h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
            chip = '距離 ' + target.getFullYear() + ' 還有 <b>' + (h ? h + ':' : '') + (m < 10 && h ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s + '</b>';
          }
        }
      }
      dom.nyeChip.hidden = !chip;
      setHTML(dom.nyeChip, chip);
      dom.nyeBanner.hidden = !banner;
      setHTML(dom.nyeBanner, banner);
    }

    // ------------------------------------------------------------------ boot
    function openHost() { window.open(location.pathname + '?view=host', 'ktv-host', 'width=1280,height=900'); }
    var eq = $('#eq');
    if (eq) {
      var bars = '';
      for (var b = 0; b < 28; b++) bars += '<i style="animation-duration:' + (0.55 + ((b * 37) % 11) / 10).toFixed(2) + 's;animation-delay:-' + (((b * 53) % 17) / 10).toFixed(2) + 's"></i>';
      eq.innerHTML = bars;
    }
    // tested in Chrome only: other engines may refuse sound that a different window asked for
    var browserNote = $('#browserNote');
    if (browserNote) browserNote.hidden = /Chrome|Chromium|CriOS|Edg\//.test(navigator.userAgent);
    $('#startBtn').addEventListener('click', function () { exec('start'); });
    $('#openHostBtn').addEventListener('click', openHost);
    $('#barHost').addEventListener('click', openHost);
    $('#bar').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-cmd]');
      if (!btn) return;
      exec(btn.dataset.cmd, btn.dataset.arg ? JSON.parse(btn.dataset.arg) : {});
    });
    var stageRoot = $('#stage');
    var barTimer = null;
    stageRoot.addEventListener('mousemove', function () {
      stageRoot.classList.add('show-bar');
      clearTimeout(barTimer);
      barTimer = setTimeout(function () { stageRoot.classList.remove('show-bar'); }, 2600);
    });
    stageRoot.addEventListener('click', function () {
      if (S.blocked && ready) { S.blocked = false; player.playVideo(); markDirty(); }
    });
    bindKeys(exec);
    if (chan) {
      chan.onmessage = function (ev) {
        var m = ev.data || {};
        if (m.type === 'cmd') exec(m.name, m.args);
        else if (m.type === 'hello') { broadcast(true); }
      };
    }
    loadSongs();
    dealInMissing();
    S.round = Object.keys(S.played).length;
    initPlayer();
    setInterval(tick, 40);
    setInterval(nyeTick, 1000);
    nyeTick();
    renderStage();

    window.__ktv = { S: S, exec: exec, songs: function () { return songs; }, lines: function () { return lines; }, player: function () { return player; } };
  }

  // ==================================================================== HOST
  function initHost() {
    var stageRoot = $('#stage');
    if (stageRoot) stageRoot.remove();
    document.title = 'KTV 猜歌趴 — 主持人後台';

    var H = { s: null, song: null, next: null, cover: true, phase: 'lobby', songs: [], lines: [], songsVer: -1, linesVer: -1, last: 0, filter: '', seeking: false, toastId: 0, asked: 0, teamsKey: '', overLines: false };
    var d = {};
    ['hConn', 'hErr', 'hToast', 'hRound', 'hTitle', 'hArtist', 'hYear', 'hBadges', 'hGuide', 'hTopts', 'hNext', 'hMain', 'hUndo', 'hJuke', 'hPlay', 'hTime', 'hSeek', 'hVol', 'hPeek', 'hLyrStatus', 'hChBox', 'hChState', 'hCh', 'hTeams', 'hFinish', 'hOff', 'hLines', 'hSongs', 'hSongCount', 'hFilter', 'hManual', 'hManualForm', 'hScoresToggle', 'songsMsg'].forEach(function (id) { d[id] = document.getElementById(id); });

    function send(name, args) { post({ type: 'cmd', name: name, args: args || {} }); }
    var toastTimer = null;
    function showToast(msg) {
      d.hToast.textContent = msg; d.hToast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { d.hToast.hidden = true; }, 4200);
    }

    function badge(text, cls) { return '<span class="badge ' + (cls || '') + '">' + esc(text) + '</span>'; }
    function lyrStatus(s) {
      var l = s.lyr || {};
      if (s.cur < 0) return ['', ''];
      if (s.juke) return ['MV 輪播中，不出歌詞題，也不載入歌詞。', ''];
      if (l.status === 'loading' || l.status === 'idle') return ['歌詞載入中…', ''];
      if (l.status === 'none') return ['歌詞庫裡找不到這首。可以用下面的「自己出題」，或按「換歌詞…」貼上歌詞。', 'warn'];
      if (l.status === 'error') return ['連不上歌詞庫（' + (l.note || '網路問題') + '）。先用「自己出題」，或稍後按「換歌詞…」重新抓。', 'bad'];
      if (!l.synced) return ['這份歌詞沒有時間標記，不能自動停。請用「自己出題」。', 'warn'];
      var text = '共 ' + l.n + ' 句，可出題 ' + l.ask + ' 句。';
      if (l.why === 'past') return [whyNot(l) + '。按「換歌詞…」換一份，或用「自己出題」。', 'bad'];
      if (l.why) return [text + whyNot(l) + '，所以不自動停。聽到上一句唱完，點右邊下一句的「出這句」：音樂馬上停、出題，這首也順便對好時間。', 'warn'];
      if (l.own && ((l.tim && l.tim.kind !== 'ok') || (H.song && H.song.sync === 'check'))) return [text + '這首已經對過時間。', ''];
      return [text, ''];
    }
    /** One line telling the host what to press next. */
    function guide(s) {
      if (!s.started) return '先到大螢幕視窗按「開始」。';
      if (H.phase === 'end' && s.fin) return '電視正在公布成績。分數還可以在右邊改，電視會跟著變。要繼續玩：按「回到遊戲」回到剛才那裡，或按 N 下一首。按錯了按 ⌫。要開新的一場：設定 → 重新開始這一場。';
      if (H.phase === 'end') return '全部播完了，電視正在公布成績。要再玩一輪：設定 → 重新開始這一場。';
      if (s.cur < 0) return s.round > 0 ? '按「下一首」（N）繼續玩。還不玩的話，按 M 讓電視輪播 MV。' : '按「下一首」（N）播第一首。還沒要開始的話，按 M 讓電視先輪播 MV。';
      if (s.ad) return 'YouTube 廣告中：等它播完，或到大螢幕點影片上的「略過」。';
      if (H.phase === 'juke') return 'MV 輪播中：電視一支接一支播完整 MV。N 下一支，P 上一支，空白鍵暫停；點右邊歌單裡的歌，就改播那一支。要回到遊戲按 M。';
      if (H.phase === 'title') return '大家猜歌名。提示：1 年份、2 歌手、3 字數、Q 三選一，再按一次就收回。猜到了按 R 公布歌名。';
      if (H.phase === 'revealed' && s.lyr && s.lyr.byClock === false) {
        return s.lyr.why === 'past' ? '歌名已公布。這份歌詞是別的版本：要玩接歌詞，先按「換歌詞…」，或用「自己出題」。不玩就按 N 下一首。'
          : '歌名已公布。這首的歌詞時間還沒對過：聽到上一句唱完，在右邊歌詞點下一句的「出這句」。不玩就按 N 下一首。';
      }
      if (H.phase === 'revealed') return '歌名已公布。玩接歌詞：按 L 隨機出題，或 K 下一句就出題。不玩就按 N 下一首。';
      if (H.phase === 'armed') {
        return '題目選好了：音樂照常播，' + (s.ch && s.ch.stopAt != null ? '還有 ' + C.fmtWait(s.ch.stopAt - s.t) + '到那一句，' : '') +
          '到了會自己停。想換一句，直接點右邊歌詞的另一句；不要這題按 Esc。';
      }
      if (H.phase === 'ask') return '等大家接唱。求救：Q 三選一、W 兩個字、E 求救親友。按錯了按 ⌫ 收回。好了按 Enter 公布答案。';
      if (H.phase === 'answer') return '答對的隊伍按 +1。按空白鍵繼續播放，或 N 下一首。按錯了按 ⌫ 回上一步。';
      return '';
    }
    /** The one big button: whatever comes next in the round. */
    var MAIN = { juke: ['juke', '結束輪播，回到遊戲', 'M'], title: ['reveal', '公布歌名', 'R'], revealed: ['lyricRandom', '出歌詞題', 'L'], armed: ['lyricCancel', '取消這題', 'Esc'], ask: ['lyricReveal', '公布答案', 'Enter'], answer: ['lyricContinue', '繼續播放', '空白鍵'] };
    var PHASE_LABEL = { lobby: '還沒開始', juke: 'MV 輪播中', title: '猜歌名中', revealed: '歌名已公布', armed: '歌詞題準備中', ask: '歌詞題：等大家回答', answer: '歌詞答案已公布', end: '全部播完' };

    /**
     * The line being asked, in the top card where the host is looking: one tile a character, the ones the TV
     * already shows filled in, each a button that lights or hides its character. The same tiles also stand in
     * 這一題 further down, which a laptop-sized window only shows after scrolling.
     */
    var nowPicks = $('#hNowPicks');
    function drawNowPicks(s) {
      var ch = s.ch, html = '';
      if (ch && ch.tokens && (s.lp === 'ask' || s.lp === 'answer')) {
        var units = ch.tokens.filter(function (t) { return t.k === 'u'; });
        var label = '<span class="np-label">這一題</span>';
        if (!units.some(function (t) { return t.s; })) {
          html = label + '<span class="np-count">只給了字數：' + units.length + ' 個字，沒有字可以亮</span>';      // a question typed as a number
        } else if (s.lp === 'answer') {
          html = label + '<span class="picks">' + ch.tokens.map(function (t) { return t.k === 'u' ? '<span class="pk on">' + esc(t.s) + '</span>' : '<span class="gap"></span>'; }).join('') + '</span>' +
            '<span class="np-count">答案已公布</span>';
        } else {
          var lit = units.filter(function (t, i) { return ch.rev && ch.rev[i]; }).length;
          html = label + picksHTML(ch) + '<span class="np-count">已亮 ' + lit + '／' + units.length + ' 個字</span>' +
            '<span class="np-hint">金底的字電視上已經亮出來。點一下亮，再點一下收回。</span>';
        }
      }
      setHTML(nowPicks, html);
      nowPicks.hidden = !html;
    }

    function render() {
      var s = H.s;
      if (!s) return;
      var song = H.song;
      // banners
      var err = '';
      if (!s.started) err = '大螢幕視窗還在開始畫面。請到那個視窗按「開始」。';
      else if (s.err != null) err = '這首播不出來：' + (YT_ERR[s.err] || '播放錯誤') + '（代碼 ' + s.err + '）。<button data-act="errNext" class="btn-primary">換下一首</button>';
      else if (s.ad) err = 'YouTube 正在播廣告，播完會自動開始這首歌。想略過：到大螢幕點影片上的「略過」。';
      else if (s.blocked) err = '還沒開始播。如果大螢幕是廣告，等它播完；不是的話，到大螢幕視窗點一下畫面。';
      else if (s.apiFail && !s.apiReady) err = '大螢幕連不上 YouTube，請檢查網路。';
      setHTML(d.hErr, err);
      d.hErr.hidden = !err;
      if (s.toast && s.toast.id !== H.toastId) { H.toastId = s.toast.id; showToast(s.toast.msg); }

      // now playing
      setText(d.hRound, H.phase === 'juke' ? 'MV 輪播中（不算在遊戲裡）' : (song && H.phase !== 'end' ? '第 ' + s.round + ' 首／共 ' + s.total + ' 首' : (H.phase === 'end' ? (s.fin ? '這一場唱了 ' + s.round + ' 首' : '全部播完了') : '共 ' + s.total + ' 首')));
      setText(d.hTitle, song ? song.title : '還沒開始');
      setText(d.hArtist, song ? song.artist : '按「下一首」開始第一首');
      setText(d.hYear, song && song.year ? String(song.year) : '');
      var badges = badge(H.phase === 'end' && s.fin ? '成績公布中' : PHASE_LABEL[H.phase] || H.phase, H.phase === 'ask' || H.phase === 'armed' || H.phase === 'juke' ? 'live' : '');
      if (song) {
        var hs = s.hints || {};
        var given = [hs.y ? '年份' : '', hs.a ? '歌手' : '', hs.n ? '字數' : ''].filter(Boolean);
        if (given.length && !s.rev) badges += badge('已提示：' + given.join('、'));
        badges += badge(H.cover ? '大螢幕：影片遮住' : '大螢幕：影片顯示中', H.cover ? '' : 'ok');
        if (!s.juke && song.sync === 'ok') badges += badge('歌詞已同步', 'ok');
        else if (!s.juke && song.sync === 'check') badges += badge('歌詞需對時', 'warn');
      }
      if (s.sos) badges += badge('求救親友倒數 ' + s.sos.left + ' 秒', 'live');
      setHTML(d.hBadges, badges);
      drawNowPicks(s);
      setText(d.hGuide, guide(s));
      var main = H.phase === 'end' ? (s.fin ? ['finish', '回到遊戲', ''] : null) : s.ad || s.err != null ? null : MAIN[H.phase];
      d.hMain.hidden = !main;
      if (d.hJuke) {
        setHTML(d.hJuke, (s.juke ? '結束 MV 輪播' : (s.jukeAsk ? '再按一次，開始 MV 輪播' : 'MV 輪播')) + ' <kbd>M</kbd>');
        d.hJuke.classList.toggle('on', !!s.juke);
      }
      if (d.hUndo) { d.hUndo.disabled = !s.undo; setHTML(d.hUndo, '↩ 回上一步' + (s.undo ? '：' + esc(s.undo) : '') + ' <kbd>⌫</kbd>'); }
      if (main) { setAttr(d.hMain, 'data-cmd', main[0]); setHTML(d.hMain, main[1] + (main[2] ? ' <kbd>' + main[2] + '</kbd>' : '')); }
      if (d.hFinish) {   // one button both ways: the results up, and back to the game
        setText(d.hFinish, H.phase !== 'end' ? '結束遊戲，公布成績' : s.fin ? '回到遊戲' : '成績已公布');
        d.hFinish.disabled = H.phase === 'end' && !s.fin;
        d.hFinish.classList.toggle('on', H.phase === 'end' && !!s.fin);
      }
      setHTML(d.hTopts, s.topts && !s.rev ? optsHTML(s.topts, true) : '');
      setText(d.hNext, H.next ? '下一首：' + H.next.title + '／' + H.next.artist : (s.started ? '後面沒有歌了' : ''));

      // transport
      var playLabel = s.lp === 'ask' || s.lp === 'answer' ? '繼續播放' : (s.ps === 1 ? '暫停' : '播放');
      setHTML(d.hPlay, playLabel + ' <kbd>空白鍵</kbd>');
      setText(d.hTime, C.fmtTime(s.t) + ' / ' + C.fmtTime(s.dur));
      if (!H.seeking) d.hSeek.value = s.dur > 0 ? String(Math.round(s.t / s.dur * 1000)) : '0';
      if (document.activeElement !== d.hVol) d.hVol.value = String(s.vol);
      setHTML(d.hPeek, (H.cover ? '顯示影片' : '遮住影片') + ' <kbd>V</kbd>');
      setText(d.hScoresToggle, s.showScores ? '大螢幕顯示中' : '大螢幕已隱藏');

      // lyrics round
      var ls = lyrStatus(s);
      setText(d.hLyrStatus, ls[0]);
      d.hLyrStatus.className = 'h-status ' + ls[1];
      setAttr(d.hChBox, 'data-lp', s.lp || '');
      var ch = s.ch;
      if (!ch) { setText(d.hChState, '還沒出題'); setHTML(d.hCh, ''); }
      else {
        var state = '';
        if (s.lp === 'armed') state = '已選好這一句：音樂照常播，還有 ' + C.fmtWait(ch.stopAt - s.t) + '，到了會自己停';
        else if (s.lp === 'ask') state = '音樂已停，大螢幕顯示 ' + ch.n + ' 顆星';
        else if (s.lp === 'answer') state = '答案已公布，按空白鍵繼續播';
        if (s.rp) state = '重聽中，音樂會在 ' + Math.max(0, s.rp.to - s.t).toFixed(1) + ' 秒後停在原本的地方';   // 音樂已停 would not be true now
        setText(d.hChState, state);
        var line = !ch.text ? '（只給字數：' + ch.n + ' 個字）'
          : s.lp === 'ask' ? picksHTML(ch) + '<small class="pk-note">共 ' + ch.n + ' 個字。點哪個字，電視就亮哪個字；再點一次收回去。</small>'
          : esc(ch.text) + '<small>' + ch.n + ' 個字</small>';
        setHTML(d.hCh, line + (ch.opts ? '<div class="opts">' + optsHTML(ch.opts, true) + '</div>' : ''));
      }
      setText(d.hOff, (s.off > 0 ? '+' : '') + Number(s.off || 0).toFixed(2));

      // teams (do not rebuild while a name is being typed)
      var key = s.teams.map(function (t) { var ll = t.ll || {}; return t.name + ':' + t.score + ':' + LIFELINES.map(function (p) { return ll[p[0]] ? 1 : 0; }).join(''); }).join('|');
      if (key !== H.teamsKey && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#hTeams'))) {
        H.teamsKey = key;
        d.hTeams.innerHTML = s.teams.map(function (t, i) {
          return '<div class="tm" data-i="' + i + '" style="--tc:' + TEAM_COLORS[i % TEAM_COLORS.length] + '">' +
            '<input type="text" value="' + esc(t.name) + '" maxlength="12" aria-label="隊名">' +
            '<button data-act="minus" aria-label="扣一分">−1</button><span class="pts">' + t.score + '</span><button data-act="plus" class="btn-strong" aria-label="加一分">+1</button>' +
            '<span class="lls">' + LIFELINES.map(function (p) { var used = (t.ll || {})[p[0]]; return '<button data-act="ll" data-k="' + p[0] + '" class="btn-mini ll' + (used ? ' used' : '') + '" title="' + (used ? '已用過，點一下還回去' : '使用「' + p[2] + '」') + '">' + p[2] + '</button>'; }).join('') + '</span>' +
            (s.teams.length > 1 ? '<button data-act="rm" class="btn-mini" aria-label="移除這一隊">移除</button>' : '') + '</div>';
        }).join('');
      } else if (key !== H.teamsKey) {
        s.teams.forEach(function (t, i) { var p = $('.tm[data-i="' + i + '"] .pts', d.hTeams); if (p) setText(p, String(t.score)); });
      }

      markLines();
      markSongs();
    }

    function renderLines() {
      var synced = H.s && H.s.lyr && H.s.lyr.synced;
      d.hLines.innerHTML = H.lines.map(function (l) {
        return '<div class="ln' + (l.ok ? '' : ' no') + '" data-i="' + l.i + '"' + (l.t != null ? ' data-t="' + l.t + '"' : '') + '>' +
          '<span class="tt">' + (l.t != null ? C.fmtTime(l.t) : '') + '</span>' +
          '<span class="tx">' + esc(l.text) + '</span><span class="nn">' + (l.kind === 'lyric' ? l.n + ' 字' : '') + '</span>' +
          (synced && l.kind === 'lyric' ? '<button data-act="ask" title="' + ASK_TITLE[0] + '">出題</button><button data-act="askNow" class="btn-strong" title="聽到上一句唱完時按：音樂馬上停，用這一句出題，並對好這首的時間">出這句</button><button data-act="sync">對時</button>'
            : (l.kind === 'lyric' ? '<button data-act="manual">出題</button>' : '')) + '</div>';
      }).join('');
      markLines();
    }
    // 出題 on a line still ahead lets the music play on to it; on a line already sung it has to go back, and says so
    var ASK_TITLE = ['音樂照常播，不會跳；唱到這一句前面會自己停下來出題', '這一句已經唱過：音樂會跳回這一句前面幾秒，再停下來出題'];
    function markLines() {
      var s = H.s;
      if (!s) return;
      var lead = ((s.set && s.set.lead) || 0) + C.extraLead(s.lyr && s.lyr.recDur, s.dur);
      setAttr(d.hLines, 'data-trust', s.lyr && s.lyr.byClock === false ? 'no' : 'yes');   // 'no': each line offers 出這句 in place of 出題
      var rows = d.hLines.children;
      var used = s.used || [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i], idx = Number(row.dataset.i);
        var cur = idx === s.line, tgt = !!(s.ch && s.ch.i === idx), usedRow = used.indexOf(idx) >= 0;
        if (row.classList.contains('cur') !== cur) {
          row.classList.toggle('cur', cur);
          if (cur && !H.overLines) d.hLines.scrollTop = row.offsetTop - d.hLines.offsetTop - d.hLines.clientHeight / 2 + row.clientHeight / 2;
        }
        if (row.classList.contains('tgt') !== tgt) row.classList.toggle('tgt', tgt);
        if (row.classList.contains('used') !== usedRow) row.classList.toggle('used', usedRow);
        var ask = row.__ask === undefined ? (row.__ask = row.querySelector('[data-act="ask"]')) : row.__ask;
        if (ask) {
          var back = C.pickJumps({ t: Number(row.dataset.t) }, s.off, lead, s.t);
          if ((ask.dataset.back === '1') !== back) { ask.dataset.back = back ? '1' : '0'; ask.textContent = back ? '跳回出題' : '出題'; ask.title = ASK_TITLE[back ? 1 : 0]; }
        }
      }
    }
    function renderSongs() {
      var q = H.filter.trim().toLowerCase();
      var shown = 0;
      d.hSongs.innerHTML = H.songs.map(function (sg, i) {
        if (q && (sg.title + ' ' + sg.artist + ' ' + (sg.year || '')).toLowerCase().indexOf(q) < 0) return '';
        shown++;
        return '<div class="sg' + (sg.on && !sg.bad ? '' : ' off') + '" data-i="' + i + '" data-yt="' + esc(sg.yt) + '" title="點一下就播這首">' +
          '<span class="dot ' + (sg.bad ? 'bad' : esc(sg.sync || '')) + '" title="' + (sg.bad ? '這台電腦播不了這支影片' : sg.sync === 'ok' ? '歌詞已同步' : sg.sync === 'check' ? '歌詞需對時' : '歌詞現場查') + '"></span>' +
          '<span class="st"><b>' + esc(sg.title) + '</b><span>' + esc(sg.artist) + (sg.year ? '　' + sg.year : '') + '</span></span>' +
          '<button data-act="toggleSong">' + (sg.bad ? '再試一次' : sg.on ? '停用' : '啟用') + '</button></div>';
      }).join('');
      setText(d.hSongCount, q ? '符合 ' + shown + ' 首' : '共 ' + H.songs.length + ' 首');
      markSongs();
    }
    function markSongs() {
      var s = H.s;
      if (!s) return;
      var rows = d.hSongs.children;
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var cur = Number(row.dataset.i) === s.cur && !s.ended;
        var played = !!(s.played && s.played[row.dataset.yt]);
        if (row.classList.contains('cur') !== cur) row.classList.toggle('cur', cur);
        if (row.classList.contains('played') !== played) row.classList.toggle('played', played);
      }
    }

    // ---------------------------------------------------------- small screen
    // A second player in the console, always silent, that follows the big screen: same video, same place,
    // playing or stopped with it. The host sees the video while the TV still has it covered. It plays only
    // while it is in sight, which YouTube asks of players that start by themselves.
    var PV = { on: store.get('ktv.host.pv', true) !== false, api: false, player: null, ready: false, seen: true, yt: '', bad: false, moved: 0, kicked: 0 };
    var pv = { box: $('#hPv'), screen: $('#hPvScreen'), say: $('#hPvSay'), sw: $('#hPvOn') };
    function pvSay() {
      var s = H.s, text = s && s.started && s.ended ? '電視上是成績畫面' : '還沒有歌在播', live = false;
      if (s && s.started && H.song && !s.ended) {
        if (PV.bad) text = '小螢幕播不了這支影片';
        else if (H.cover) text = '電視上蓋住，觀眾看不到';
        else { text = '電視上正在播出'; live = true; }
      }
      setText(pv.say, text);
      setAttr(pv.say, 'data-live', live ? '1' : '0');
    }
    function pvMake() {
      PV.player = new window.YT.Player('pvYt', {
        width: '100%', height: '100%',
        playerVars: { autoplay: 0, mute: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: function () { PV.ready = true; pvQuiet(); pvFollow(); },
          onStateChange: function (e) { if (e.data === 1 || e.data === 3) pvQuiet(); },   // silent every time it starts, whatever else changed the sound
          onError: function () { PV.bad = true; pvSay(); },
        },
      });
    }
    function pvQuiet() { try { PV.player.mute(); } catch (e) { /* ignore */ } }
    function pvStart() {
      if (PV.api) return;
      PV.api = true;
      window.onYouTubeIframeAPIReady = pvMake;
      var tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    }
    /** Brings the small screen in step with the big one. Called a few times a second. */
    function pvFollow() {
      pvSay();
      if (!PV.ready) return;
      var s = H.s, p = PV.player, now = Date.now();
      var want = PV.on && s && s.started && H.song && !s.ended ? H.song.yt : '';
      // only a big screen that is on the song itself, playing or stopped, is followed: while it loads, or shows
      // an advert (whose clock is not the song's), this one waits
      var sure = !!want && !s.ad && (s.ps === 1 || s.ps === 2);
      var rolling = sure && s.ps === 1 && PV.seen;
      var at = !want ? 0 : sure ? Math.max(0, s.t || 0) : H.song.start || 0;
      if (want !== PV.yt) {
        PV.yt = want; PV.bad = false; PV.moved = now;
        if (!want) { try { p.stopVideo(); } catch (e) { /* ignore */ } return; }
        pvQuiet();
        if (rolling) p.loadVideoById({ videoId: want, startSeconds: at }); else p.cueVideoById({ videoId: want, startSeconds: at });
        return;
      }
      if (!want || PV.bad) return;
      var mine = p.getPlayerState();
      if (!sure) { if (s.ps !== 3 && (mine === 1 || mine === 3)) p.pauseVideo(); return; }
      var gap = Math.abs((p.getCurrentTime() || 0) - at);
      if (rolling) {
        if (mine === 1 || mine === 3) { if (gap > 1.5 && now - PV.moved > 2000) { p.seekTo(at, true); PV.moved = now; } }
        else if (now - PV.kicked > 1200) {
          // stopped or only cued: go to the place and play. Unstarted (-1) may be an advert of its own: just ask it to play
          PV.kicked = now; PV.moved = now;
          if ((mine === 2 || mine === 5) && gap > 1.5) p.seekTo(at, true);
          p.playVideo();
        }
      } else if (mine === 1 || mine === 3) p.pauseVideo();
      else if (PV.seen && s.ps === 2 && gap > 0.5 && now - PV.moved > 800) {
        PV.moved = now;
        if (mine === 2) p.seekTo(at, true);
        else if (mine === 5) p.cueVideoById({ videoId: want, startSeconds: at });   // seeking a video that is only cued would start it
      }
    }
    function pvSwitch(on) {
      PV.on = on;
      store.set('ktv.host.pv', on);
      pv.sw.checked = on;
      setAttr(pv.box, 'data-on', on ? '1' : '0');
      if (on) pvStart();
      pvFollow();
    }
    pv.sw.addEventListener('change', function () { pvSwitch(pv.sw.checked); pv.sw.blur(); });   // the switch must not keep the keyboard: Space is play and pause
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (seen) { PV.seen = seen[seen.length - 1].intersectionRatio >= 0.5; }, { threshold: [0, 0.5, 1] }).observe(pv.screen);
    }
    pvSwitch(PV.on);
    setInterval(pvFollow, 400);

    // ---------------------------------------------------------------- events
    function twoStep(btn, fn) {
      if (btn.dataset.armed === '1') { btn.dataset.armed = ''; btn.textContent = btn.dataset.label; fn(); return; }
      btn.dataset.label = btn.textContent; btn.dataset.armed = '1'; btn.textContent = '再按一次確認';
      setTimeout(function () { if (btn.dataset.armed === '1') { btn.dataset.armed = ''; btn.textContent = btn.dataset.label; } }, 3000);
    }
    function syncSettings() {
      if (!H.s) return;
      $$('[data-set]').forEach(function (inp) {
        var v = H.s.set[inp.dataset.set];
        if (inp.type === 'checkbox') inp.checked = !!v; else inp.value = String(v);
      });
    }
    document.addEventListener('click', function (e) {
      var t = e.target;
      var cmdBtn = t.closest('[data-cmd]');
      if (cmdBtn) { send(cmdBtn.dataset.cmd, cmdBtn.dataset.arg ? JSON.parse(cmdBtn.dataset.arg) : {}); return; }
      var actBtn = t.closest('[data-act]');
      if (actBtn) {
        var act = actBtn.dataset.act;
        var lineRow = actBtn.closest('.ln'), songRow = actBtn.closest('.sg'), teamRow = actBtn.closest('.tm');
        if (act === 'openStage') window.open(location.pathname, 'ktv-stage');
        else if (act === 'dlg') { var dlg = document.getElementById(actBtn.dataset.dlg); if (dlg) { syncSettings(); dlg.showModal(); dlg.scrollTop = 0; } }   // the browser scrolls to the first button, which is at the end
        else if (act === 'errNext') send('next');
        else if (act === 'ask' && lineRow) send('lyricPick', { i: Number(lineRow.dataset.i) });
        else if (act === 'askNow' && lineRow) send('lyricPickNow', { i: Number(lineRow.dataset.i) });
        else if (act === 'sync' && lineRow) send('offsetSyncLine', { i: Number(lineRow.dataset.i) });
        else if (act === 'manual' && lineRow) send('lyricManual', { input: H.lines[Number(lineRow.dataset.i)].text });
        else if (act === 'toggleSong' && songRow) send('songToggle', { yt: songRow.dataset.yt });
        else if (act === 'plus' && teamRow) send('score', { i: Number(teamRow.dataset.i), d: 1 });
        else if (act === 'minus' && teamRow) send('score', { i: Number(teamRow.dataset.i), d: -1 });
        else if (act === 'll' && teamRow) send('lifeline', { i: Number(teamRow.dataset.i), k: actBtn.dataset.k });
        else if (act === 'rm' && teamRow) twoStep(actBtn, function () { H.teamsKey = ''; send('teamRemove', { i: Number(teamRow.dataset.i) }); });
        else if (act === 'scoresReset') twoStep(actBtn, function () { send('scoresReset'); });
        else if (act === 'gameReset') twoStep(actBtn, function () { send('gameReset'); });
        else if (act === 'songsReset') twoStep(actBtn, function () { send('songsReset'); });
        else if (act === 'songsAdd') addSongs();
        else if (act === 'songsExport') exportSongs();
        else if (act === 'lyricsPaste') { send('lyricsPaste', { text: $('#lyrText').value }); $('#lyrDlg').close(); }
        else if (act === 'lyricsRefetch') { send('lyricsRefetch'); $('#lyrDlg').close(); }
        return;
      }
      var row = t.closest('.sg');
      if (row) send('load', { i: Number(row.dataset.i) });
    });
    // ------------------------------------------------ names for pasted links
    // A bare YouTube link is enough: the video's own title is read into artist and song,
    // then a music catalogue supplies the proper spelling and the year.
    var NO_NAME = '（未命名）', LOOKUP_GAP = 2000;
    var lookupBusy = false, lookedUp = {};
    function getJson(url) {
      return fetch(url).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    }
    function catalogue(query) {
      return getJson('https://itunes.apple.com/search?country=tw&media=music&entity=song&' + query).then(function (j) { return j && j.results ? j.results : null; });
    }
    /** { title, artist, year } for a video, or null when YouTube does not know it or does not let other sites play it. */
    function lookupSong(yt) {
      var link = encodeURIComponent('https://www.youtube.com/watch?v=' + yt);
      return getJson('https://www.youtube.com/oembed?format=json&url=' + link).then(function (meta) {
        if (!meta || !meta.title) return null;
        var g = C.parseVideoTitle(meta.title, meta.author_name || '');
        var asRead = { title: g.title || meta.title, artist: g.artist, year: null };
        if (!g.title) return asRead;
        return catalogue('limit=25&term=' + encodeURIComponent((g.artist ? g.artist + ' ' : '') + g.title)).then(function (found) {
          var hit = found && C.pickCatalogueTrack(found, g);
          if (hit || !found) return hit || asRead;
          // no luck with "singer song": try the title alone, then the singer's own songs
          var tries = g.structured || !g.artist ? [] : [function () {
            return catalogue('limit=25&term=' + encodeURIComponent(g.title)).then(function (r) { return r && C.pickCatalogueTrack(r, g, true); });
          }];
          g.artists.slice(0, 2).forEach(function (name) {
            tries.push(function () {
              return catalogue('limit=200&attribute=artistTerm&term=' + encodeURIComponent(name)).then(function (r) { return r && C.findTrackInTitle(r, g); });
            });
          });
          var next = function (k) {
            if (k >= tries.length) return asRead;
            return wait(LOOKUP_GAP).then(tries[k]).then(function (song) { return song || next(k + 1); });
          };
          return next(0);
        });
      });
    }
    /** Looks the links up one after another, politely spaced. Resolves to { lines, missed }. */
    function lookupLinks(ids, onStep) {
      lookupBusy = true;
      var lines = [], missed = [];
      function step(k) {
        if (k >= ids.length) return Promise.resolve();
        if (onStep) onStep(k);
        lookedUp[ids[k]] = 1;
        return lookupSong(ids[k]).then(function (info) {
          if (info && info.title) lines.push(C.songLine(ids[k], info)); else missed.push(ids[k]);
        }).then(function () { return k + 1 < ids.length ? wait(LOOKUP_GAP) : null; }).then(function () { return step(k + 1); });
      }
      var done = function () { lookupBusy = false; return { lines: lines, missed: missed }; };
      return step(0).then(done, done);
    }
    function addSongs() {
      if (lookupBusy) return;
      var box = $('#songsAddText'), named = [], bare = [];
      box.value.split(/\r?\n/).forEach(function (row) {
        var song = C.parseSongLines(row)[0];
        if (!song) return;
        if (song.title) named.push(row); else if (bare.indexOf(song.yt) < 0) bare.push(song.yt);
      });
      if (!named.length && !bare.length) { setText(d.songsMsg, '沒有看到 YouTube 連結。一行貼一個連結就可以。'); return; }
      if (!bare.length) { send('songsAdd', { text: named.join('\n') }); box.value = ''; setText(d.songsMsg, ''); return; }
      lookupLinks(bare, function (k) { setText(d.songsMsg, '正在查第 ' + (k + 1) + '／' + bare.length + ' 首的歌名、歌手和年份…'); }).then(function (res) {
        var text = named.concat(res.lines).join('\n');
        if (text) send('songsAdd', { text: text });
        box.value = res.missed.map(function (yt) { return 'https://youtu.be/' + yt; }).join('\n');
        setText(d.songsMsg, '查到 ' + res.lines.length + ' 首，已加進歌單。' + (res.missed.length ? '有 ' + res.missed.length + ' 首 YouTube 查不到，或不允許在別的網站播放，連結還留在上面。' : ''));
      });
    }
    /** Songs pasted earlier as a bare link are named as soon as the console sees them. */
    function nameTheNameless() {
      if (lookupBusy) return;
      var ids = H.songs.filter(function (s) { return s.user && s.title === NO_NAME && !lookedUp[s.yt]; }).map(function (s) { return s.yt; });
      if (!ids.length) return;
      lookupLinks(ids).then(function (res) { if (res.lines.length) send('songsAdd', { text: res.lines.join('\n') }); });
    }

    // ------------------------------------------------------------ add an artist
    // 歌單管理 → 加一位歌手. A music catalogue lists the artist's best-known songs; the ones already in the
    // list are set aside; a video for each of the others comes from a YouTube search made with the host's own
    // key, or from a link the host pastes. The key stays in this browser: it is not part of what the two
    // windows send each other, nor of the exported list.
    var KEY_STORE = 'ktv.ytkey.v1', AR_MAX = 50, AR_GAP = 250;   // AR_MAX: the longest list the count box offers
    var AR_WHY = {
      quota: '今天的 YouTube 搜尋次數用完了（每天 100 次）。剩下的可以一首一首貼連結，或明天再找。',
      key: 'YouTube 不接受這把金鑰。到下面「想讓它自動找影片」把金鑰重新貼一次。',
      off: '這把金鑰還沒有啟用 YouTube Data API v3。到 Google Cloud 把它啟用再試。',
      site: '這把金鑰不允許在這個網址使用。到 Google Cloud 把這個網址加進金鑰的網站限制裡。',
      other: 'YouTube 搜尋現在沒有回應。剩下的可以一首一首貼連結。',
    };
    var AR = { busy: false, id: 0, name: '', cands: [], all: [], rows: [], note: '', seen: '' };   // all: every song fetched; rows: as many of them as the count box asks for
    var ar = { name: $('#arName'), msg: $('#arMsg'), others: $('#arOthers'), list: $('#arList'), actions: $('#arActions'), add: $('[data-ar="add"]'), find: $('[data-ar="find"]'), key: $('#arKey'), keyMsg: $('#arKeyMsg'),
      count: $('#arCount'), tools: $('#arTools'), seek: $('[data-ar="seek"]') };
    function arBusy(on) { AR.busy = on; ar.find.disabled = on; }
    function arIdle() { arBusy(false); arDraw(); }
    function arCount() { return Number(ar.count.value) || 5; }
    /** A song the host could add and has ticked. */
    function arWanted(r) { return r.on && !arHave(r); }
    /** A ticked song a YouTube search could still help: no video yet, and not looked for already. */
    function arToSeek(r) { return arWanted(r) && !r.yt && !r.sought; }
    /** What the list already holds for a row: the same song, or the very video found for it. */
    function arHave(r) {
      var same = C.findInList(H.songs, r.title, r.artist);
      if (same) return { song: same, sameVideo: false };
      for (var i = 0; r.yt && i < H.songs.length; i++) if (H.songs[i].yt === r.yt) return { song: H.songs[i], sameVideo: true };
      return null;
    }
    function arStamp() { var set = (H.s && H.s.set) || {}; return H.songsVer + '|' + ['era90', 'era00', 'eraA', 'eraB', 'eraC', 'eraD'].map(function (k) { return set[k] === false ? 0 : 1; }).join(''); }
    function arDraw() {
      AR.seen = arStamp();
      var have = 0, got = 0, need = 0, unticked = 0, eraOff = 0, ready = 0;
      var html = AR.rows.map(function (r, i) {
        var held = arHave(r), state = held ? 'have' : r.yt ? 'found' : 'need', doing;
        var boxOff = !!(r.year && H.s && H.s.set[C.eraKey(r.year)] === false);
        if (boxOff) eraOff++;
        if (held) {
          have++;
          doing = '<span class="ar-tag">' + (held.sameVideo ? '這支影片已經在歌單裡' : '歌單裡已經有' + (held.song.on === false ? '（目前停用）' : '')) + '</span>';
        } else if (r.yt) {
          if (r.on) { got++; ready++; } else unticked++;
          doing = '<span class="ar-tag">找到影片</span><a class="ar-see" href="https://www.youtube.com/watch?v=' + esc(r.yt) + '" target="_blank" rel="noopener">看一下</a>' +
            '<button type="button" data-ar="drop">不是這支</button>' + (r.vtitle ? '<span class="ar-vid">' + esc(r.vtitle) + '</span>' : '');
        } else {
          if (r.on) need++; else unticked++;
          doing = r.searching ? '<span class="ar-tag">正在找影片…</span>'
            : '<a class="ar-go" href="https://www.youtube.com/results?search_query=' + encodeURIComponent(r.artist + ' ' + r.title) + '" target="_blank" rel="noopener">到 YouTube 找</a>' +
              '<input type="text" class="ar-link" placeholder="把影片連結貼在這裡" aria-label="' + esc(r.title) + ' 的影片連結" value="' + esc(r.typed || '') + '">' +
              (r.note ? '<span class="ar-note">' + esc(r.note) + '</span>' : '');
        }
        return '<li class="ar-row" data-i="' + i + '" data-state="' + state + '"' + (held ? '' : ' data-on="' + (r.on ? 1 : 0) + '"') + '>' +
          '<input type="checkbox" class="ar-on"' + (held ? ' disabled aria-label="' + esc(r.title) + '（歌單裡已經有）"' : ' aria-label="匯入 ' + esc(r.title) + '"' + (r.on ? ' checked' : '')) + '>' +
          '<span class="ar-rank" title="熱門程度第 ' + (i + 1) + ' 名">' + (i + 1) + '</span>' +
          '<span class="ar-song"><b>' + esc(r.title) + '</b><span>' + (r.year || '') + '</span>' +
          (boxOff ? '<em class="ar-era">年代沒勾</em>' : '') + '</span><span class="ar-do">' + doing + '</span></li>';
      }).join('');
      // a redraw must not take the link box or the tick away from under the host's fingers
      var at = document.activeElement, inRow = at && at.classList && ar.list.contains(at) && at.closest('.ar-row');
      var kind = !inRow ? '' : at.classList.contains('ar-link') ? 'ar-link' : at.classList.contains('ar-on') ? 'ar-on' : '';
      var where = kind ? [inRow.dataset.i, kind === 'ar-link' ? at.selectionStart : 0, kind === 'ar-link' ? at.selectionEnd : 0] : null;
      setHTML(ar.list, html);
      if (where) {
        var box = ar.list.querySelector('.ar-row[data-i="' + where[0] + '"] .' + kind);
        if (box && box !== document.activeElement && !box.disabled) { box.focus(); if (kind === 'ar-link') try { box.setSelectionRange(where[1], where[2]); } catch (e) { /* ignore */ } }
      }
      var toSeek = AR.rows.filter(arToSeek).length;
      ar.list.hidden = !AR.rows.length;
      ar.tools.hidden = !AR.rows.length;
      ar.actions.hidden = !AR.rows.length;
      ar.add.disabled = !ready;
      setText(ar.add, '加入勾選的 ' + ready + ' 首');
      ar.seek.hidden = !store.get(KEY_STORE, '');
      ar.seek.disabled = AR.busy || !toSeek;
      setText(ar.seek, toSeek ? '替勾選的 ' + toSeek + ' 首找影片' : '沒有要找影片的歌');
      ar.seek.classList.toggle('btn-strong', toSeek > 0);   // the next thing to press, while there is something to look for
      var others = AR.cands.filter(function (c) { return c.artistId !== AR.id; }).slice(0, 4);
      setHTML(ar.others, others.length ? '不是這位？' + others.map(function (c) {
        return '<button type="button" data-ar="pick" data-id="' + esc(c.artistId) + '" title="' + esc(c.primaryGenreName || '') + '">' + esc(c.artistName) + '</button>';
      }).join('') : '');
      ar.others.hidden = !others.length;
      if (!AR.rows.length) return;
      var parts = [];
      if (have) parts.push(have + ' 首歌單裡已經有');
      if (got) parts.push(got + ' 首找到影片');
      if (need) parts.push(need + ' 首還缺影片');
      if (unticked) parts.push(unticked + ' 首沒勾');
      setText(ar.msg, AR.name + '：' + (AR.all.length < arCount() ? '音樂目錄裡只有 ' + AR.rows.length + ' 首' : '最紅的 ' + AR.rows.length + ' 首') + '。' + parts.join('，') + '。' +
        (eraOff ? '其中 ' + eraOff + ' 首的年代在「設定」裡沒有勾，加了也抽不到。' : '') + AR.note);
    }
    /**
     * With the host's key, asks YouTube for each ticked song that still needs a video; stops at the first refusal.
     * A song unticked, or dropped from view by a shorter count, before its turn is passed over: a search costs
     * one of the day's hundred.
     */
    function arSearchAll() {
      var key = store.get(KEY_STORE, '');
      var todo = key ? AR.rows.filter(arToSeek) : [];
      function step(k) {
        while (k < todo.length && !(AR.rows.indexOf(todo[k]) >= 0 && arToSeek(todo[k]))) k++;
        if (k >= todo.length) { AR.note = ''; arDraw(); return null; }
        var r = todo[k];
        r.searching = true;
        AR.note = '正在替第 ' + (k + 1) + '／' + todo.length + ' 首找影片…';
        arDraw();
        return fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8&q=' + encodeURIComponent(r.artist + ' ' + r.title) + '&key=' + encodeURIComponent(key))
          .then(function (res) { return res.json().then(null, function () { return null; }).then(function (body) { return { ok: res.ok, status: res.status, body: body }; }); }, function () { return { ok: false, status: 0, body: null }; })
          .then(function (ans) {
            r.searching = false;
            if (!ans.ok) { AR.note = AR_WHY[C.searchProblem(ans.status, ans.body)]; arDraw(); return null; }
            var v = C.pickVideo(ans.body && ans.body.items, r.title, r.artist);
            r.sought = true;
            if (v) { r.yt = v.yt; r.vtitle = v.title + (v.channel ? '｜' + v.channel : ''); r.note = ''; }
            else r.note = '自動找不到歌手自己的版本，請貼連結。';
            arDraw();
            return wait(AR_GAP).then(function () { return step(k + 1); });
          });
      }
      return Promise.resolve(step(0));
    }
    function arFind(pick) {
      if (AR.busy) return;
      var typed = ar.name.value.replace(/\s+/g, ' ').trim();
      if (!pick && !typed) { setText(ar.msg, '先寫歌手的名字。'); return; }
      arBusy(true);
      AR.all = []; AR.rows = []; AR.note = '';
      if (!pick) AR.cands = [];
      arDraw();
      setText(ar.msg, '正在找「' + (pick ? pick.artistName : typed) + '」最紅的歌…');
      var down = function () { setText(ar.msg, '音樂目錄現在連不上，等一下再試。'); return null; };
      var chosen = pick ? Promise.resolve(pick) : getJson('https://itunes.apple.com/search?country=tw&media=music&entity=musicArtist&limit=6&term=' + encodeURIComponent(typed)).then(function (j) {
        if (!j || !j.results) return down();
        AR.cands = j.results.filter(function (c) { return c && c.artistId && c.artistName; });
        if (!AR.cands.length) setText(ar.msg, '音樂目錄裡找不到「' + typed + '」。換個寫法試試，例如中文名或英文名。');
        return AR.cands[0] || null;
      });
      chosen.then(function (artist) {
        if (!artist) return null;
        return getJson('https://itunes.apple.com/lookup?country=tw&entity=song&limit=200&id=' + encodeURIComponent(artist.artistId)).then(function (j) {
          if (!j || !j.results) return down();
          AR.id = artist.artistId;
          AR.name = String(artist.artistName).replace(/\s+/g, ' ').trim();
          AR.all = C.topSongs(j.results, AR.name, AR_MAX).map(function (s) { return { title: s.title, artist: s.artist, year: s.year, on: true, yt: '', vtitle: '', note: '', typed: '', tried: '', searching: false, sought: false }; });
          AR.rows = AR.all.slice(0, arCount());
          arDraw();
          if (!AR.rows.length) setText(ar.msg, '音樂目錄裡沒有「' + AR.name + '」的歌。');
          return null;   // no search yet: the host ticks first, so that no search is spent on a song they do not want
        });
      }).then(arIdle, arIdle);
    }
    /** A link the host pasted for a row: taken when YouTube knows the video and lets other sites play it. */
    function arPaste(li, text) {
      var r = li && AR.rows[Number(li.dataset.i)];
      text = String(text || '').trim();
      if (!r || r.yt || r.tried === text) return;
      r.typed = text; r.tried = text;
      var yt = C.parseYouTubeId(text);
      if (!yt) { r.note = text ? '這不是 YouTube 影片的連結。' : ''; arDraw(); return; }
      r.note = '正在確認這支影片…';
      arDraw();
      getJson('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + yt)).then(function (meta) {
        if (r.tried !== text) return;   // the host has typed something else since
        if (meta && meta.title) { r.yt = yt; r.vtitle = meta.title + (meta.author_name ? '｜' + meta.author_name : ''); r.note = ''; r.typed = ''; }
        else r.note = 'YouTube 查不到這支影片，或它不允許在別的網站播放。';
        arDraw();
      });
    }
    function arKeySaid(said) {
      var key = store.get(KEY_STORE, '');
      setText(ar.keyMsg, said || (key ? '已記住金鑰（結尾是 …' + String(key).slice(-4) + '）。' : ''));
    }
    function arKeySave() {
      var key = ar.key.value.trim();
      if (!key) { arKeySaid('先把金鑰貼在框裡。'); return; }
      if (!store.set(KEY_STORE, key)) { arKeySaid('這個瀏覽器不讓網頁存東西，金鑰記不住。'); return; }
      ar.key.value = '';
      arKeySaid();
      arDraw();   // the search button appears; nothing is searched until it is pressed
    }
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-ar]');
      if (!btn) return;
      var what = btn.dataset.ar, li = btn.closest('.ar-row'), r = li && AR.rows[Number(li.dataset.i)];
      if (what === 'find') arFind();
      else if (what === 'pick') AR.cands.forEach(function (c) { if (String(c.artistId) === btn.dataset.id) arFind(c); });
      else if (what === 'drop' && r) { r.yt = ''; r.vtitle = ''; r.note = ''; r.tried = ''; r.sought = true; arDraw(); }   // sought: a second search would only bring the same video back
      else if (what === 'all' || what === 'none') { AR.rows.forEach(function (x) { x.on = what === 'all'; }); arDraw(); }
      else if (what === 'seek') { if (!AR.busy && AR.rows.some(arToSeek)) { arBusy(true); arDraw(); arSearchAll().then(arIdle, arIdle); } }
      else if (what === 'add') {
        var lines = AR.rows.filter(function (x) { return x.yt && arWanted(x); }).map(function (x) { return C.songLine(x.yt, x); });
        if (lines.length) send('songsAdd', { text: lines.join('\n') });
      }
      else if (what === 'keySave') arKeySave();
      else if (what === 'keyClear') { store.del(KEY_STORE); ar.key.value = ''; arKeySaid('金鑰已清掉。'); arDraw(); }
    });
    // Enter in these boxes must act, not close the dialog they sit in
    ar.name.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); arFind(); } });
    ar.key.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); arKeySave(); } });
    ar.list.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.classList.contains('ar-link')) { e.preventDefault(); arPaste(e.target.closest('.ar-row'), e.target.value); } });
    ar.list.addEventListener('change', function (e) {
      if (e.target.classList.contains('ar-link')) arPaste(e.target.closest('.ar-row'), e.target.value);
      else if (e.target.classList.contains('ar-on')) { var r = AR.rows[Number(e.target.closest('.ar-row').dataset.i)]; if (r) { r.on = e.target.checked; arDraw(); } }
    });
    ar.count.addEventListener('change', function () {
      setText(ar.find, '找最紅的 ' + arCount() + ' 首');
      if (AR.all.length) { AR.rows = AR.all.slice(0, arCount()); arDraw(); }   // the songs are already here: show more or fewer of them
    });
    ar.list.addEventListener('paste', function (e) { var box = e.target; if (box.classList.contains('ar-link')) setTimeout(function () { if (box.isConnected) arPaste(box.closest('.ar-row'), box.value); }, 0); });
    ar.list.addEventListener('input', function (e) {
      var li = e.target.classList.contains('ar-link') && e.target.closest('.ar-row'), r = li && AR.rows[Number(li.dataset.i)];
      if (r) r.typed = e.target.value;
    });
    arKeySaid();
    setInterval(function () { if (AR.rows.length && AR.seen !== arStamp()) arDraw(); }, 400);   // the list or the decade boxes changed

    function exportSongs() {
      var rows = H.songs.map(function (s) { return { yt: s.yt, title: s.title, artist: s.artist, year: s.year, start: s.start || undefined, lrc: s.lrc || undefined, off: s.off || undefined, sync: s.sync || undefined }; });
      var blob = new Blob(['window.KTV_SONGS = ' + JSON.stringify(rows, null, 1) + ';\n'], { type: 'text/javascript' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'songs.js';
      document.body.appendChild(a); a.click(); a.remove();
      setText(d.songsMsg, '已下載 songs.js。用它換掉資料夾裡的同名檔案，就會變成新的內建歌單。');
    }
    d.hTeams.addEventListener('change', function (e) {
      var row = e.target.closest('.tm');
      if (row && e.target.tagName === 'INPUT') { H.teamsKey = ''; send('teamName', { i: Number(row.dataset.i), name: e.target.value }); }
    });
    d.hSeek.addEventListener('input', function () { H.seeking = true; });
    d.hSeek.addEventListener('change', function () {
      if (H.s && H.s.dur > 0) send('seekTo', { t: Number(d.hSeek.value) / 1000 * H.s.dur });
      setTimeout(function () { H.seeking = false; }, 400);
    });
    d.hVol.addEventListener('input', function () { send('vol', { v: Number(d.hVol.value) }); });
    d.hManualForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (d.hManual.value.trim()) { send('lyricManual', { input: d.hManual.value }); d.hManual.value = ''; d.hManual.blur(); }
    });
    d.hFilter.addEventListener('input', function () { H.filter = d.hFilter.value; renderSongs(); });
    d.hLines.addEventListener('mouseenter', function () { H.overLines = true; });
    d.hLines.addEventListener('mouseleave', function () { H.overLines = false; });
    document.addEventListener('change', function (e) {
      var inp = e.target;
      if (!inp.dataset || !inp.dataset.set) return;
      send('setting', { k: inp.dataset.set, v: inp.type === 'checkbox' ? inp.checked : Number(inp.value) });
    });
    bindKeys(send);

    if (chan) {
      chan.onmessage = function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') {
          H.s = m.s; H.song = m.song; H.next = m.next; H.cover = m.cover; H.phase = m.phase; H.last = Date.now();
          if ((H.songsVer !== m.s.songsVer || H.linesVer !== m.s.linesVer) && Date.now() - H.asked > 600) { H.asked = Date.now(); post({ type: 'hello' }); }
          render();
        } else if (m.type === 'full') {
          var songsChanged = H.songsVer !== m.songsVer, linesChanged = H.linesVer !== m.linesVer;
          H.songs = m.songs; H.lines = m.lines; H.songsVer = m.songsVer; H.linesVer = m.linesVer;
          if (songsChanged) { renderSongs(); nameTheNameless(); }
          if (linesChanged) renderLines();
        }
      };
    } else {
      d.hErr.hidden = false;
      d.hErr.textContent = '這個瀏覽器不支援視窗互傳訊息（BroadcastChannel），請改用 Chrome 或 Edge。';
    }
    post({ type: 'hello' });
    setInterval(function () {
      var ok = Date.now() - H.last < 1500;
      setAttr(d.hConn, 'data-ok', ok ? '1' : '0');
      setText(d.hConn, ok ? '已連到大螢幕' : '尚未連到大螢幕');
      if (!ok) post({ type: 'hello' });
    }, 500);
  }
})();
