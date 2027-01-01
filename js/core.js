/*
 * KTV 猜歌趴 — pure game logic (no DOM, no network).
 * Runs in the browser as window.KTVCore and in Node for the unit tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KTVCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ LRC
  var TIME_TAG = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
  var META_TAG = /^\[([a-zA-Z#]+):([^\]]*)\]\s*$/;

  /** Parse LRC text into time-sorted { t (seconds), text } entries. Blank timed lines are kept. */
  function parseLrc(source) {
    var out = [];
    var offsetMs = 0;
    String(source || '').split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      var meta = line.match(META_TAG);
      if (meta) {
        if (meta[1].toLowerCase() === 'offset') offsetMs = parseInt(meta[2], 10) || 0;
        return;
      }
      var times = [];
      var m;
      while ((m = line.match(TIME_TAG))) {
        var frac = m[3] ? parseInt(m[3], 10) / Math.pow(10, m[3].length) : 0;
        times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
        line = line.slice(m[0].length);
      }
      if (!times.length) return;
      var text = line.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
      times.forEach(function (t) { out.push({ t: t, text: text }); });
    });
    if (offsetMs) out.forEach(function (l) { l.t = Math.max(0, Math.round((l.t - offsetMs / 1000) * 1000) / 1000); });
    out.sort(function (a, b) { return a.t - b.t; });
    return { lines: out, offsetMs: offsetMs };
  }

  // ------------------------------------------------------------ tokenising
  var RE_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;
  var RE_WORD = /[A-Za-z0-9\u00C0-\u024F]/;
  var RE_JOIN = /['’\-]/;

  /**
   * Split a line into display tokens.
   * k = 'u' : one countable unit (a CJK character, or a whole Latin word / number)
   * k = 'g' : a gap (spaces and punctuation), never at the edges, never doubled
   */
  function tokenize(text) {
    var chars = Array.from(String(text || ''));
    var tokens = [];
    var i = 0;
    function gap() {
      if (tokens.length && tokens[tokens.length - 1].k !== 'g') tokens.push({ s: ' ', k: 'g' });
    }
    while (i < chars.length) {
      var ch = chars[i];
      if (RE_CJK.test(ch)) {
        tokens.push({ s: ch, k: 'u' });
        i++;
      } else if (RE_WORD.test(ch)) {
        var word = ch;
        i++;
        while (i < chars.length) {
          if (RE_WORD.test(chars[i])) { word += chars[i]; i++; }
          else if (RE_JOIN.test(chars[i]) && i + 1 < chars.length && RE_WORD.test(chars[i + 1])) { word += chars[i] + chars[i + 1]; i += 2; }
          else break;
        }
        tokens.push({ s: word, k: 'u' });
      } else {
        gap();
        i++;
      }
    }
    if (tokens.length && tokens[tokens.length - 1].k === 'g') tokens.pop();
    return tokens;
  }

  function countUnits(text) {
    var n = 0;
    tokenize(text).forEach(function (t) { if (t.k === 'u') n++; });
    return n;
  }

  // ------------------------------------------------------- line classifying
  var RE_CREDIT = new RegExp(
    '^\\s*(作詞|作词|填詞|填词|詞曲|词曲|詞|词|作曲|曲|編曲|编曲|編|编|製作人?|制作人?|監製|监制|演唱|原唱|主唱|歌手|' +
    '合聲|和聲|和声|合音|吉他|貝斯|贝斯|鼓手?|鍵盤|键盘|鋼琴|钢琴|弦樂|弦乐|混音|錄音|录音|母帶|母带|出品|發行|发行|企劃|企划|統籌|统筹|' +
    'OP|SP|ISRC|lyrics?|lyricist|composer|composed|music|arranger|arranged|arrangement|producer|produced|written|' +
    'vocals?|guitars?|bass|drums|mix(?:ing|ed)?|master(?:ing|ed)?)(\\s+by)?\\s*[:：]', 'i');
  var RE_BRACKETED = /^[(（\[【〈《「『].*[)）\]】〉》」』]$/;
  var RE_STAGE = /^(music|instrumental|intro|outro|interlude|間奏|间奏|前奏|尾奏|過門|过门)$/i;
  var RE_SPEAKER = /^(?:[\p{Script=Han}]{1,3}|[A-Za-z.]{1,10})(?:\s*[&＆+\/、]\s*(?:[\p{Script=Han}]{1,3}|[A-Za-z.]{1,10}))*\s*[:：]\s*(?=\S)/u;

  /** Decide what a line is. Returns { kind: 'lyric' | 'credit' | 'note' | 'empty', text } with speaker labels removed. */
  function classifyLine(raw) {
    var text = String(raw || '').replace(/\u3000/g, ' ').trim();
    if (!text) return { kind: 'empty', text: '' };
    if (RE_CREDIT.test(text)) return { kind: 'credit', text: text };
    if (RE_BRACKETED.test(text) || RE_STAGE.test(text)) return { kind: 'note', text: text };
    var stripped = text.replace(RE_SPEAKER, '').trim();
    if (stripped !== text && stripped) text = stripped;
    if (countUnits(text) === 0) return { kind: 'empty', text: text };
    if (/[:：]/.test(text) || /\S\s+[-–—]\s+\S/.test(text)) return { kind: 'note', text: text };
    return { kind: 'lyric', text: text };
  }

  /**
   * Turn parsed LRC entries into the game's line list.
   * Each line: { i, t, end, text, n (unit count), kind, ok (usable as a question) }.
   */
  function buildLines(parsed, opts) {
    opts = opts || {};
    var minLen = opts.minLen == null ? 4 : opts.minLen;
    var maxLen = opts.maxLen == null ? 14 : opts.maxLen;
    var lines = [];
    var lastT = null;
    (parsed || []).forEach(function (entry, idx) {
      var c = classifyLine(entry.text);
      if (c.kind === 'empty') return;
      if (lastT !== null && Math.abs(entry.t - lastT) < 0.005) return; // translation line on the same timestamp
      lastT = entry.t;
      var end = null;
      for (var j = idx + 1; j < parsed.length; j++) {
        if (parsed[j].t > entry.t + 0.005) { end = parsed[j].t; break; }
      }
      var n = countUnits(c.text);
      lines.push({ i: lines.length, t: entry.t, end: end, text: c.text, n: n, kind: c.kind, ok: c.kind === 'lyric' && n >= minLen && n <= maxLen });
    });
    return lines;
  }

  /** Index of the line that has started most recently at lyric time t, or -1. */
  function lineIndexAt(lines, t) {
    var idx = -1;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].t <= t) idx = i; else break;
    }
    return idx;
  }

  // --------------------------------------------------------- target picking
  function eligible(lines, now, minAhead, exclude) {
    return lines.filter(function (l) { return l.ok && l.t - now >= minAhead && !(exclude && exclude.has(l.i)); });
  }

  /** First usable line that starts at least minAhead seconds after `now`. */
  function nextTarget(lines, now, opts) {
    opts = opts || {};
    var c = eligible(lines, now, opts.minAhead == null ? 2 : opts.minAhead, opts.exclude);
    return c.length ? c[0].i : -1;
  }

  /** A random usable line between minAhead and maxAhead seconds from `now` (falls back to the next one after that). */
  function pickTarget(lines, now, opts, rng) {
    opts = opts || {};
    rng = rng || Math.random;
    var minAhead = opts.minAhead == null ? 4 : opts.minAhead;
    var maxAhead = opts.maxAhead == null ? 30 : opts.maxAhead;
    var c = eligible(lines, now, minAhead, opts.exclude);
    if (!c.length && opts.exclude && opts.exclude.size) c = eligible(lines, now, minAhead, null);
    if (!c.length) return -1;
    var win = c.filter(function (l) { return l.t - now <= maxAhead; });
    if (!win.length) return c[0].i;
    return win[Math.min(win.length - 1, Math.floor(rng() * win.length))].i;
  }

  /** Video time at which to stop so that `line` is the next thing sung. offset = video time minus lyric time. */
  function pauseAt(line, offset, lead) {
    return Math.max(0, line.t + (offset || 0) - (lead || 0));
  }
  /**
   * Whether asking `line` at video time `now` means going back for it. A line whose stop is a second or more
   * ahead is reached by simply playing on, however far off it is: the music is not touched. A line already
   * sung, or within a second of its stop, is gone back for.
   */
  function pickJumps(line, offset, lead, now) {
    if (!line || line.t == null) return false;
    return pauseAt(line, offset, lead) - now < 1;
  }
  /** A wait in words: whole seconds, and minutes from a minute up ("24 秒", "1 分 24 秒", "3 分鐘"). */
  function fmtWait(seconds) {
    var s = Math.ceil(Number(seconds));
    if (!(s > 0)) return '0 秒';
    var m = Math.floor(s / 60), r = s % 60;
    return m ? m + (r ? ' 分 ' + r + ' 秒' : ' 分鐘') : s + ' 秒';
  }

  /**
   * Seconds within which a lyric record and a video count as the same cut. The list marks a
   * record as matched by whole seconds, so measured exactly the two can be up to 2 s apart.
   */
  var SAME_CUT = 2;

  /**
   * Seconds to stop earlier than usual because the lyric record is a little longer than the
   * video. The two are then the same cut with a different margin, and if the margin sits at
   * the start every line runs late by that much: a late stop lets the answer be sung. Further
   * apart than SAME_CUT they are not the same cut, and no guess is made.
   */
  function extraLead(recDur, videoDur) {
    if (!(recDur > 0) || !(videoDur > 0)) return 0;
    var over = recDur - videoDur;
    return over > 0 && over <= SAME_CUT ? over : 0;
  }

  /**
   * What the two lengths say about a lyric record's times on this video, or null when a length
   * is unknown. `by` is the difference in seconds.
   *   ok     within SAME_CUT of each other (a stray last line after the end then says nothing)
   *   past   not the same length, and the record's last line comes well after the video has
   *          ended: the words of another version
   *   short  the video is the shorter one: it may lack part of the opening
   *   long   the video is longer: an opening scene may push every line later by up to `by`
   */
  function timingOf(recDur, videoDur, lastLine) {
    if (!(recDur > 0) || !(videoDur > 0)) return null;
    var by = Math.round(Math.abs(videoDur - recDur) * 10) / 10;
    if (Math.abs(videoDur - recDur) <= SAME_CUT) return { kind: 'ok', by: by };
    if (lastLine != null && lastLine > videoDur + SAME_CUT) return { kind: 'past', by: by };
    return { kind: videoDur > recDur ? 'long' : 'short', by: by };
  }

  /** Random index that is still hidden in a revealed[] array, or -1. */
  function pickHidden(revealed, rng) {
    var hidden = [];
    revealed.forEach(function (r, i) { if (!r) hidden.push(i); });
    if (!hidden.length) return -1;
    return hidden[Math.min(hidden.length - 1, Math.floor((rng || Math.random)() * hidden.length))];
  }

  // -------------------------------------------------------- lyrics records
  /** Choose the best lyrics record for a video of the given length. */
  function chooseRecord(records, videoDur) {
    records = (records || []).filter(Boolean);
    var synced = records.filter(function (r) { return r.syncedLyrics && !r.instrumental; });
    var known = videoDur > 0;
    if (synced.length) {
      var best = synced[0];
      if (known) {
        synced.forEach(function (r) {
          if (Math.abs((r.duration || 0) - videoDur) < Math.abs((best.duration || 0) - videoDur)) best = r;
        });
      }
      return { record: best, delta: known ? Math.abs((best.duration || 0) - videoDur) : null, synced: true };
    }
    var plain = records.filter(function (r) { return r.plainLyrics && !r.instrumental; })[0];
    if (!plain) return null;
    return { record: plain, delta: known ? Math.abs((plain.duration || 0) - videoDur) : null, synced: false };
  }

  // ------------------------------------------------------------------ clock
  /** Smooths the player's coarse time reports into a continuous estimate. */
  function makeClock() {
    var lastT = 0, stamp = 0, playing = false, rate = 1;
    return {
      sample: function (t, nowMs, isPlaying, playbackRate) {
        if (Math.abs(t - lastT) > 1e-4) { lastT = t; stamp = nowMs; }
        else if (isPlaying && !playing) { stamp = nowMs; }
        playing = !!isPlaying;
        if (playbackRate > 0) rate = playbackRate;
      },
      now: function (nowMs) {
        if (!playing) return lastT;
        return lastT + Math.min(Math.max(0, (nowMs - stamp) / 1000) * rate, 0.75);
      },
    };
  }

  // --------------------------------------------------------------- YouTube
  var RE_YT_ID = /^[A-Za-z0-9_-]{11}$/;

  function parseYouTubeId(input) {
    var s = String(input || '').trim();
    if (!s) return null;
    if (RE_YT_ID.test(s)) return s;
    var url;
    try { url = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
    var host = url.hostname.replace(/^www\./, '').replace(/^m\./, '').replace(/^music\./, '');
    var id = null;
    if (host === 'youtu.be') id = url.pathname.split('/')[1];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (url.pathname === '/watch') id = url.searchParams.get('v');
      else {
        var m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
        if (m) id = m[1];
      }
    }
    return id && RE_YT_ID.test(id) ? id : null;
  }

  /** Read rows of "link | title | artist | year" (| or ｜ or tab) into song objects. */
  function parseSongLines(text) {
    var songs = [];
    String(text || '').split(/\r?\n/).forEach(function (row) {
      var parts = row.split(/[|｜\t]/).map(function (p) { return p.trim(); });
      var yt = parseYouTubeId(parts[0]);
      if (!yt) return;
      var year = parseInt(parts[3], 10);
      songs.push({ yt: yt, title: parts[1] || '', artist: parts[2] || '', year: year > 1900 && year < 2100 ? year : null });
    });
    return songs;
  }

  // ------------------------------------------------- a song from a video title
  // Pasting a bare YouTube link: the video's own title ("周杰倫 Jay Chou【告白氣球 Love Confession】Official MV")
  // is read into an artist and a song title, then checked against a music catalogue.
  var RE_CJK = /[\u3400-\u9fff\u3040-\u30ff]/;
  var RE_TAG = /official|music\s*video|lyric|\bm\/?v\b|\baudio\b|\bhd\b|\bhq\b|\b4k\b|\b\d{3,4}p\b|\blive\b|karaoke|\bktv\b|\bcover\b|官方|完整版|高畫質|高清|歌詞|字幕|首播|主題曲|片頭曲|片尾曲|插曲|演唱會|現場/i;
  var RE_TAG_WORDS = /official\s*(music\s*video|lyric\s*video|video|audio|mv)?|music\s*video|lyric\s*video|\bm\/?v\b|\baudio\b|\bhd\b|\bhq\b|\b4k\b|\b\d{3,4}p\b|獨家完整版|官方完整版|官方|完整版|獨家|高畫質|高清|首播|歌詞版|動態歌詞/ig;
  var RE_BRACKET = /[【《「『〈\[“"]([^【】《》「」『』〈〉\[\]“”"]+)[】》」』〉\]”"]/g;
  var RE_SHOW_BEFORE = /(電視劇|偶像劇|連續劇|戲劇|電影|動畫|卡通|遊戲|手遊)\s*$/;
  var RE_LABEL = /音樂|唱片|娛樂|國際|傳播|電視|頻道|music|records?|entertainment|media|\btv\b/i;

  function squash(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function dropAsides(s) { return squash(String(s || '').replace(/[（(][^（()）]*[)）]/g, ' ')); }
  function dropTags(s) { return squash(String(s || '').replace(RE_TAG_WORDS, ' ')).replace(/^[\s\-–—|｜:：,，]+|[\s\-–—|｜:：,，]+$/g, ''); }
  /** "告白氣球 Love Confession" -> "告白氣球"; "Jay Chou 周杰倫" -> "周杰倫"; text with no Chinese stays as it is. */
  function chinesePart(s) {
    s = squash(s);
    if (!RE_CJK.test(s)) return s;
    var out = [], started = false;
    s.split(' ').forEach(function (tok) {
      if (started === null) return;
      if (RE_CJK.test(tok)) { out.push(tok); started = true; }
      else if (started) started = null;   // Latin words after the Chinese ones: the translation
    });
    return out.join(' ');
  }
  /** As chinesePart, and "JJ Lin林俊傑" -> "林俊傑". */
  function artistName(s) {
    s = chinesePart(dropTags(s));
    if (RE_CJK.test(s) && /[A-Za-z]/.test(s)) {
      var runs = s.match(/[\u3400-\u9fff\u3040-\u30ff·]+/g) || [];
      runs.sort(function (a, b) { return b.length - a.length; });
      if (runs[0]) s = runs[0];
    }
    return s;
  }
  function parseVideoTitle(title, channel) {
    var raw = squash(title), chan = squash(channel);
    var c = squash(chan.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/official(\s*channel)?/ig, '').replace(/官方(專屬)?頻道|官方/g, ''));
    var chanArtist = c && !RE_LABEL.test(c) ? artistName(c) : '';
    var songTitle = '', artist = '', structured = false, m;
    RE_BRACKET.lastIndex = 0;
    while ((m = RE_BRACKET.exec(raw))) {
      var before = raw.slice(0, m.index);
      if (RE_TAG.test(m[1]) || RE_SHOW_BEFORE.test(before)) continue;   // 【完整版】, or the name of the drama the song is from
      songTitle = m[1];
      artist = artistName(dropAsides(before.replace(RE_BRACKET, ' ')));
      if (!artist) artist = artistName(dropAsides(raw.slice(m.index + m[0].length).replace(RE_BRACKET, ' ')).split(/\s+[-–—−－]\s+|\s*[｜|]\s*/)[0]);
      structured = true;
      break;
    }
    if (!structured) {
      var flat = dropAsides(raw.replace(RE_BRACKET, ' '));
      var parts = flat.split(/\s+[-–—−－]\s+|\s*[｜|]\s*/).map(dropTags).filter(function (p) { return p && !/^(電視劇|偶像劇|連續劇|電影)|主題曲|片頭曲|片尾曲|插曲/.test(p); });
      if (parts.length >= 2) { artist = artistName(parts[0]); songTitle = parts[1]; structured = true; }
      else {
        songTitle = parts[0] || dropTags(flat);
        // "王力宏 Wang Leehom 2019 福利秀 … 大城小愛": the singer's own name in front is not the song
        [c, chanArtist].forEach(function (name) { if (name && songTitle.indexOf(name) === 0 && songTitle.length > name.length) songTitle = squash(songTitle.slice(name.length)); });
      }
    }
    songTitle = chinesePart(dropTags(dropAsides(songTitle)));
    var artists = [];
    [artist, chanArtist].forEach(function (a) { if (a && artists.indexOf(a) < 0) artists.push(a); });
    return { title: songTitle, artist: artists[0] || '', artists: artists, structured: structured, text: raw + ' ' + chan };
  }

  function trackBase(name) { return squash(String(name || '').replace(/[（(\[【][^（()）\[\]【】]*[)）\]】]/g, ' ').replace(/\s+-\s+.*$/, '')); }
  function trackYear(r) { var y = parseInt(String((r && r.releaseDate) || '').slice(0, 4), 10); return y > 1900 && y < 2100 ? y : null; }
  function sameArtist(a, b) { a = plainKey(a); b = plainKey(b); return !!a && !!b && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0); }
  function knownArtist(guess, r) {
    var name = plainKey(r.artistName);
    return (guess.artists || []).some(function (a) { return sameArtist(a, r.artistName); }) || (name.length >= 2 && plainKey(guess.text).indexOf(name) >= 0);
  }
  /** The song as the catalogue names it, with the earliest year that artist released it. */
  function asSong(results, r) {
    var key = plainKey(trackBase(r.trackName)), year = null;
    results.forEach(function (x) {
      var y = trackYear(x);
      if (y && x.artistName === r.artistName && plainKey(trackBase(x.trackName)) === key && (year === null || y < year)) year = y;
    });
    return { title: trackBase(r.trackName), artist: squash(String(r.artistName || '').replace(/[（(][^（()）]*[)）]/g, ' ')), year: year };
  }
  /**
   * Among catalogue search results, the one that is the guessed song; null when none has that title.
   * needSinger: only accept a song whose singer is named in the video (used when the search had no singer in it).
   */
  function pickCatalogueTrack(results, guess, needSinger) {
    var want = plainKey(guess && guess.title);
    if (!want || !results) return null;
    var exactKnown = null, exact = null, near = null;
    results.forEach(function (r) {
      var k = plainKey(trackBase(r.trackName)), singer = plainKey(r.artistName);
      if (!k) return;
      var known = knownArtist(guess, r);
      if (k === want) { if (known && !exactKnown) exactKnown = r; if (!exact) exact = r; return; }
      if (!known || near) return;
      var lo = Math.min(k.length, want.length), hi = Math.max(k.length, want.length);
      if (want === singer + k || want === k + singer) near = r;                                   // "韋禮安 有沒有"
      else if (lo >= 2 && lo / hi >= 0.6 && (k.indexOf(want) >= 0 || want.indexOf(k) >= 0)) near = r;
    });
    var best = exactKnown || near || (needSinger ? null : exact);
    return best ? asSong(results, best) : null;
  }
  /** For a video title with no clear shape: which of the artist's own songs is named in it (the longest name wins). */
  function findTrackInTitle(results, guess) {
    if (!results || !guess) return null;
    var text = plainKey(guess.text), best = null, bestLen = 0;
    results.forEach(function (r) {
      if (!(guess.artists || []).some(function (a) { return sameArtist(a, r.artistName); })) return;
      var k = plainKey(trackBase(r.trackName));
      if (k.length < 2 || (/^[a-z0-9]+$/.test(k) && k.length < 4) || text.indexOf(k) < 0) return;
      if ((guess.artists || []).some(function (a) { return plainKey(a) === k; }) || plainKey(r.artistName) === k) return;   // a song named after the singer
      if (k.length > bestLen) { best = r; bestLen = k.length; }
    });
    return best ? asSong(results, best) : null;
  }
  function songLine(yt, info) {
    var clean = function (v) { return squash(String(v == null ? '' : v).replace(/[|｜\t]/g, '／')); };
    return 'https://youtu.be/' + yt + ' | ' + clean(info.title) + ' | ' + clean(info.artist) + ' | ' + (info.year || '');
  }

  // ------------------------------------------------ the end of a game
  /**
   * The final table. Teams by score, highest first; teams level on points keep the order they were entered in
   * and share a place (1, 2, 2, 4). `win` marks the team or teams ahead. Nobody has won while no team has a
   * point, and a team playing alone has nobody to beat.
   * Returns { rows: [{ i, name, score, place, win, used }], winners: [names], kind }, where `used` is how many
   * of its lifelines the team has spent and kind is 'win', 'tie', 'none' (no points yet) or 'solo'.
   */
  function standings(teams) {
    var rows = (teams || []).map(function (t, i) {
      var ll = (t && t.ll) || {}, score = Number(t && t.score);
      return { i: i, name: String((t && t.name) || ''), score: isFinite(score) ? score : 0, place: 1, win: false, used: ['c', 'w', 's'].filter(function (k) { return ll[k]; }).length };
    }).sort(function (a, b) { return b.score - a.score || a.i - b.i; });
    var scored = rows.some(function (r) { return r.score !== 0; });
    rows.forEach(function (r) {
      r.place = 1 + rows.filter(function (x) { return x.score > r.score; }).length;
      r.win = rows.length > 1 && scored && r.place === 1;
    });
    var winners = rows.filter(function (r) { return r.win; }).map(function (r) { return r.name; });
    return { rows: rows, winners: winners, kind: rows.length <= 1 ? 'solo' : !scored ? 'none' : winners.length > 1 ? 'tie' : 'win' };
  }

  // ------------------------------------------------ an artist's best-known songs
  // Adding an artist: a music catalogue lists the artist's best-known songs, the songs already in the list
  // are set aside, and a YouTube search (with the host's own key) finds a video for each of the others.
  /**
   * The songs in a catalogue lookup of one artist, best-known first: each song once under its plain name
   * ("(Live)" and "(feat. …)" are the same song), with the earliest year it came out.
   */
  function topSongs(results, artist, n) {
    var rows = (results || []).filter(function (r) { return r && r.wrapperType === 'track' && r.kind === 'song' && plainKey(trackBase(r.trackName)); });
    var seen = {}, out = [];
    rows.forEach(function (r) {
      var title = trackBase(r.trackName), key = plainKey(title);
      if (seen[key] || out.length >= n) return;
      seen[key] = 1;
      var year = null;
      rows.forEach(function (x) { var y = trackYear(x); if (y && plainKey(trackBase(x.trackName)) === key && (year === null || y < year)) year = y; });
      out.push({ title: title, artist: artist, year: year });
    });
    return out;
  }
  /** The song in the list with this title by this artist, or null. */
  function findInList(songs, title, artist) {
    var key = plainKey(trackBase(title));
    if (!key) return null;
    for (var i = 0; i < (songs || []).length; i++) {
      if (plainKey(trackBase(songs[i].title)) === key && sameArtist(songs[i].artist, artist)) return songs[i];
    }
    return null;
  }
  var RE_OTHER_CUT = /\blive\b|\bconcert\b|\bcover\b|\binstrumental\b|\bkaraoke\b|\bktv\b|\blyrics?\b|\breaction\b|\bremix\b|\bdj\b|\bdance\b|\btutorial\b|\bguitar\b|\bpiano\b|\bpreview\b|\bteaser\b|\bmaking\b|\bbehind\b|\bmedley\b|\bnightcore\b|\bslowed\b|sped\s*up|演唱會|現場|直播|彩排|翻唱|翻彈|改編|伴奏|卡拉|歌詞|舞蹈|教學|吉他|鋼琴|純音樂|試聽|預告|花絮|片段|合輯|串燒|抖音/i;
  var RE_OWN_VIDEO = /official|官方|\bmv\b|music\s*video/i;
  /** Text as YouTube's search sends it ("Rock &amp; Roll") back to plain characters. */
  function decodeEntities(s) {
    var named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/ig, function (whole, code) {
      code = code.toLowerCase();
      if (named[code]) return named[code];
      var n = code.charAt(1) === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    });
  }
  function isArtistChannel(channel, artist) {
    var c = plainKey(String(channel || '').replace(/official(\s*channel)?|官方(專屬)?頻道|官方|vevo\s*$|\s*-\s*topic\s*$/ig, ' ')), a = plainKey(artist);
    return !!c && !!a && (c.indexOf(a) >= 0 || (a.indexOf(c) >= 0 && c.length * 2 >= a.length));
  }
  /**
   * Among YouTube search results for "artist song", the video to play: one that names the song, names the singer
   * or sits on the singer's own channel, and is not another cut of the song (live, cover, lyric video…).
   * The one that looks most like the singer's official video wins; between equals, YouTube's own order.
   * Null when there is none, so that a wrong video is never put in the list unseen.
   */
  function pickVideo(items, title, artist) {
    var want = plainKey(title), who = plainKey(artist), best = null, bestScore = 0;
    if (!want) return null;
    (items || []).forEach(function (it) {
      var id = it && it.id && it.id.videoId, sn = (it && it.snippet) || {};
      if (!id || !RE_YT_ID.test(id)) return;
      var name = squash(decodeEntities(sn.title)), channel = squash(decodeEntities(sn.channelTitle)), key = plainKey(name);
      if (key.indexOf(want) < 0) return;
      if (RE_OTHER_CUT.test(name) && !RE_OTHER_CUT.test(title)) return;
      var own = isArtistChannel(channel, artist), names = !!who && key.indexOf(who) >= 0;
      if (!own && !names) return;
      var score = (own ? 3 : 0) + (names ? 2 : 0) + (RE_OWN_VIDEO.test(name) ? 1 : 0);
      if (score > bestScore) { bestScore = score; best = { yt: id, title: name, channel: channel }; }
    });
    return best;
  }
  /** Why YouTube refused a search, from its own answer: 'quota', 'key', 'off' (the API is not switched on for the key), 'site' or 'other'. */
  function searchProblem(status, body) {
    var err = (body && body.error) || {}, said = [err.message || '', err.status || ''];
    (err.errors || []).concat(err.details || []).forEach(function (e) { if (e && e.reason) said.push(e.reason); });
    var all = said.join(' ');
    if (/quota|rateLimit|RESOURCE_EXHAUSTED/i.test(all)) return 'quota';
    if (/REFERRER|referer|IP_ADDRESS_BLOCKED/i.test(all)) return 'site';
    if (/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(all)) return 'off';
    if (/keyInvalid|API_KEY_INVALID|API key not valid/i.test(all)) return 'key';
    return 'other';
  }
  /** The decade box of the settings a song of this year falls under; '' when the year is not known. */
  function eraKey(year) {
    if (!year) return '';
    return year <= 1999 ? 'era90' : year <= 2004 ? 'era00' : year <= 2009 ? 'eraA' : year <= 2014 ? 'eraB' : year <= 2020 ? 'eraC' : 'eraD';
  }

  // ------------------------------------------------------------------ misc
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var s = sec % 60;
    return Math.floor(sec / 60) + ':' + (s < 10 ? '0' : '') + s;
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(list, rng) {
    var a = list.slice();
    rng = rng || Math.random;
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  /**
   * The order songs are drawn in, as a list of video ids. With bestFirst, songs whose
   * lyric timing is matched to the video ("ok") come first, then the ones to check,
   * then the rest; shuffling mixes inside a group, never across groups.
   */
  function playOrder(songs, opts) {
    opts = opts || {};
    var ids = function (list) {
      var out = list.map(function (s) { return s.yt; });
      return opts.shuffle ? shuffle(out, opts.rng) : out;
    };
    if (!opts.bestFirst) return ids(songs);
    var groups = [[], [], []];
    songs.forEach(function (s) { groups[s.sync === 'ok' ? 0 : s.sync === 'check' ? 1 : 2].push(s); });
    return ids(groups[0]).concat(ids(groups[1]), ids(groups[2]));
  }

  /**
   * The order of an MV rotation, as a list of video ids. A break should not spoil the
   * questions that are coming: the songs the game draws next (`reserve` of them, 150 unless
   * given) are held back, and every other song is shuffled into one mix. Should the mix run
   * out, the held-back songs follow from the far end, and last the songs the game has used.
   */
  function jukeOrder(songs, gameOrder, played, rng, reserve) {
    var rank = {}, seen = {}, free = [], coming = [], used = [];
    (gameOrder || []).forEach(function (yt, k) { if (rank[yt] == null) rank[yt] = k; });
    var place = function (yt) { return rank[yt] == null ? -1 : rank[yt]; };
    songs.forEach(function (s) {
      if (seen[s.yt]) return;
      seen[s.yt] = 1;
      if (played && played[s.yt]) used.push(s.yt);
      else if (rank[s.yt] == null) free.push(s.yt);
      else coming.push(s.yt);
    });
    coming.sort(function (x, y) { return place(x) - place(y); });   // as the game will draw them
    var held = coming.splice(0, reserve == null ? 150 : Math.max(0, reserve));
    used.sort(function (x, y) { return place(y) - place(x); });
    return shuffle(free.concat(coming), rng).concat(held.reverse(), used);
  }

  // ------------------------------------------------------------ three choices
  /** Text reduced to what is sung: no spaces or punctuation, lower case. Used to spot repeats. */
  function plainKey(text) {
    return String(text || '').replace(/[\s\u3000，,。.!！?？、·・\-–—_'"“”‘’()（）\[\]【】《》「」〈〉~～:：\/\\|｜]/g, '').toLowerCase();
  }

  function mixIn(answer, others, rng) {
    var options = shuffle([answer].concat(others), rng);
    return { options: options, answer: options.indexOf(answer) };
  }

  /** The countable units of a text, lower-cased: one per Chinese character, one per Latin word. */
  function unitsOf(text) {
    return tokenize(text).filter(function (t) { return t.k === 'u'; }).map(function (t) { return String(t.s).toLowerCase(); });
  }

  /**
   * How alike two lines are, from 0 (nothing in common) to 1 (the same words). Words in the same
   * places count most, then runs of two words, then words shared anywhere.
   */
  function likeness(a, b) {
    return alike(unitsOf(a), unitsOf(b));
  }

  /** likeness() for two lists of units already lower-cased: 三選一 compares hundreds of them for one question. */
  function alike(x, y) {
    if (!x.length || !y.length) return 0;
    var longer = Math.max(x.length, y.length), inPlace = 0, k;
    for (k = 0; k < Math.min(x.length, y.length); k++) { if (x[k] === y[k]) inPlace++; }
    var tally = function (list) { var m = {}; list.forEach(function (u) { m[u] = (m[u] || 0) + 1; }); return m; };
    var shared = function (p, q) { var n = 0; Object.keys(p).forEach(function (u) { if (q[u]) n += Math.min(p[u], q[u]); }); return n; };
    var pairs = function (list) { var out = []; for (var i = 0; i + 1 < list.length; i++) out.push(list[i] + '\u0001' + list[i + 1]); return out; };
    var px = pairs(x), py = pairs(y);
    var runs = px.length && py.length ? 2 * shared(tally(px), tally(py)) / (px.length + py.length) : inPlace / longer;
    return 0.4 * (inPlace / longer) + 0.3 * runs + 0.3 * (shared(tally(x), tally(y)) / longer);
  }

  /**
   * Where each countable unit of a text stands: { s: the unit, a, b: its place in the string,
   * cjk: a CJK character rather than a Latin word }. These are the units of tokenize(), which
   * drops the spaces and punctuation between them; to change a word or two of a line and hand
   * the rest back exactly as it was written, the places are needed as well. The two must go on
   * following the same rules: a unit test holds them to it.
   */
  function unitSpans(text) {
    var str = String(text || ''), chars = Array.from(str), spans = [], i = 0, at = 0;
    while (i < chars.length) {
      var ch = chars[i], from = at;
      if (RE_CJK.test(ch)) {
        at += ch.length; i++;
        spans.push({ s: ch, a: from, b: at, cjk: true });
      } else if (RE_WORD.test(ch)) {
        var word = ch;
        i++;
        while (i < chars.length) {
          if (RE_WORD.test(chars[i])) { word += chars[i]; i++; }
          else if (RE_JOIN.test(chars[i]) && i + 1 < chars.length && RE_WORD.test(chars[i + 1])) { word += chars[i] + chars[i + 1]; i += 2; }
          else break;
        }
        at = from + word.length;
        spans.push({ s: word, a: from, b: at, cjk: false });
      } else {
        at += ch.length; i++;
      }
    }
    return spans;
  }

  var segmenterMaker = null, segmenterMade = null;
  /**
   * The browser's word segmenter for Chinese, or null where it has none (Firefox before 125, old Safari).
   * Looked for on every call rather than once: it costs nothing, and the unit tests take it away and
   * put their own in its place.
   */
  function wordSegmenter() {
    var maker = (typeof Intl === 'object' && Intl && Intl.Segmenter) || null;
    if (maker !== segmenterMaker) {
      segmenterMaker = maker;
      segmenterMade = null;
      if (maker) { try { segmenterMade = new maker('zh', { granularity: 'word' }); } catch (e) { segmenterMade = null; } }
    }
    return segmenterMade;
  }

  /**
   * Where the words of a line part, for its units from unitSpans(): marks[p] is true when units
   * p − 1 and p belong to different words, and at both ends of the line. Null where the browser
   * cannot tell words apart.
   */
  function wordMarks(text, spans) {
    var segmenter = wordSegmenter();
    if (!segmenter) return null;
    var ends = [], marks = [true], e = 0, p;
    try { Array.from(segmenter.segment(text)).forEach(function (part) { ends.push(part.index + part.segment.length); }); }
    catch (err) { return null; }
    for (p = 1; p < spans.length; p++) {
      // the first piece to end at or after unit p − 1: when it ends before unit p begins, the two are in different words
      while (e < ends.length && ends[e] < spans[p - 1].b) e++;
      marks.push(e >= ends.length || ends[e] <= spans[p].a);
    }
    if (spans.length) marks.push(true);
    return marks;
  }

  // How alike the rest of a line must be to the rest of the answer for the two to count as running
  // alongside each other (「我們一起走過冬天」 and 「他們也一起走過夏天」 do; sharing a 「的」 does not).
  var ALONGSIDE = 1 / 3;

  /**
   * 三選一 for a lyric question: the real line, and two copies of it in which one stretch of two
   * or three units (Chinese characters, English words) is changed: the same stretch in both.
   * The lanterns on screen show how many units the answer has, so all three must have that many,
   * or an option could be ruled out by counting; and were the two copies changed in different
   * places, the answer could be read off as the words that two of the three agree on.
   *
   * The stretch is the end of the line for choice: its last word or words where the browser can
   * tell words apart, its last two units where it cannot. Failing that the start of the line,
   * then a word inside it. What goes in is sung elsewhere in the same song: whole words wherever
   * the browser can tell (half a word reads as a slip), taken by this order:
   *   1. what stands in the same place of a line that otherwise runs alongside the answer;
   *   2. the ending of another line (its beginning, for a stretch at the start);
   *   3. any other words of another line.
   * Within 2 and 3 come first the words that follow the same word there as they will here (after
   * a 「的」, what came after a 「的」), then those that keep a unit of the words they replace
   * (「昨天」 for 「明天」), then those built like them (one word for one word), then those from
   * the line more like the answer, then from the nearer line.
   * Chinese is filled with Chinese and English with English (a Chinese ending on an English line
   * would give the answer away at a glance), an English word takes the letter case of its new
   * place, the two fillings come from two different lines while the song has two to offer, and
   * everything around the stretch, spaces and punctuation included, stays the answer's own.
   *
   * Never offered: a copy that is sung after the same words elsewhere in the song, since after
   * hearing them both would be right; a copy that says words of the answer twice; a filling that
   * is one sound over and over (「啦啦」) where the answer has words; two fillings whose shared
   * characters would point at the answer (see evenHanded below); and, while the song has endings
   * of its own to give, the line just sung.
   * Returns { options: [3 texts], answer: index }, or null when the song has fewer than two other
   * lines or cannot fill any stretch twice.
   */
  function pickChoices(lines, idx, rng) {
    var target = lines[idx];
    if (!target) return null;
    var text = String(target.text || ''), spans = unitSpans(text), n = spans.length;
    // a line of one unit has nothing that could stay; and should the two scanners ever disagree, no question beats a miscounted one
    if (n < 2 || n !== countUnits(text)) return null;
    var marks = wordMarks(text, spans);
    var low = function (unit) { return unit.s.toLowerCase(); };
    var own = spans.map(low);
    var answerKey = plainKey(text);
    var lyricBefore = function (i) { for (var k = i - 1; k >= 0; k--) { if (lines[k].kind === 'lyric') return k; } return -1; };
    var prev = lyricBefore(idx);
    var lead = prev >= 0 ? plainKey(lines[prev].text) : '';
    var twins = Object.create(null), seen = Object.create(null), sources = [];   // no inherited names: a line may be any word at all
    lines.forEach(function (l, i) {
      if (i === idx || l.kind !== 'lyric') return;
      var key = plainKey(l.text);
      if (!key) return;
      var before = lyricBefore(i);
      if (lead && before >= 0 && plainKey(lines[before].text) === lead) twins[key] = true;
      if (key === answerKey || seen[key]) return;   // a repeat, of the answer or of a line already in, has nothing new to give
      seen[key] = true;
      var str = String(l.text), units = unitSpans(str);
      sources.push({ u: units, low: units.map(low), marks: wordMarks(str, units), at: i });
    });
    if (sources.length < 2) return null;
    var same = function (list) { return list.every(function (s) { return s === list[0]; }); };

    /** Whether these units stand somewhere in the answer, in this order. */
    function inAnswer(said) {
      for (var i = 0; i + said.length <= n; i++) {
        var j = 0;
        while (j < said.length && own[i + j] === said[j]) j++;
        if (j === said.length) return true;
      }
      return false;
    }

    /**
     * A borrowed English word in the letter case of its new place: a capital that was only there because
     * the word opened its own line, or the want of one at the start of this line, would give the seam away.
     */
    function cased(word, replaced, opensHere, openedThere) {
      var capital = function (w) { return w.charAt(0) !== w.charAt(0).toLowerCase(); };
      var loud = function (w) { return w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase(); };
      if (loud(replaced) && !loud(word)) return word.toUpperCase();
      if (opensHere) return capital(replaced) && !capital(word) ? word.charAt(0).toUpperCase() + word.slice(1) : word;
      // 「I」 and 「I'm」 keep their capital anywhere, and so does a word in capitals throughout
      if (openedThere && capital(word) && !capital(replaced) && word !== word.toUpperCase() && !/^I['’]/.test(word)) return word.charAt(0).toLowerCase() + word.slice(1);
      return word;
    }

    /** The stretches that may be changed, best first: { p: first unit, k: how many }. */
    function stretches() {
      var list = [], had = {};
      var add = function (p, k) { if (!had[p + '+' + k]) { had[p + '+' + k] = true; list.push({ p: p, k: k }); } };
      var sizes = n > 3 ? [2, 3] : [n - 1];   // two or three units, yet never the whole of a short line
      var wordAt = function (at) { return !!marks && marks[at]; };
      var ends = sizes.filter(function (k) { return wordAt(n - k); });
      (ends.length ? ends : sizes.slice(0, 1)).forEach(function (k) { add(n - k, k); });
      var starts = sizes.filter(function (k) { return wordAt(k); });
      (starts.length ? starts : sizes.slice(0, 1)).forEach(function (k) { add(0, k); });
      for (var p = n - 3; p >= 1; p--) {
        for (var k = 2; k <= 3 && p + k < n; k++) {
          var whole = marks ? marks[p] && marks[p + k] : k === 2;
          for (var j = 1; marks && j < k; j++) { if (marks[p + j]) whole = false; }
          if (whole) add(p, k);
        }
      }
      return list;
    }

    /** Every copy of the answer this stretch can be changed into, best first. */
    function copies(stretch) {
      var p = stretch.p, k = stretch.k, atEnd = p + k === n, atStart = p === 0;
      var head = text.slice(0, spans[p].a), tail = text.slice(spans[p + k - 1].b);
      var rest = own.slice(0, p).concat(own.slice(p + k)), mine = own.slice(p, p + k), mineKey = plainKey(mine.join(' '));
      var found = [];
      sources.forEach(function (src) {
        var u = src.u, m = u.length, place = atEnd ? m - k : p;   // the same place in this line: counted from the end for an ending
        for (var q = 0; q + k <= m; q++) {
          var j, fits = true;
          for (j = 0; j < k; j++) { if (u[q + j].cjk !== spans[p + j].cjk) fits = false; }
          if (!fits) continue;
          if (src.marks && !(src.marks[q] && src.marks[q + k])) continue;   // half a word is no filling, however alike the line
          var said = src.low.slice(q, q + k), key = plainKey(said.join(' '));
          if (key === mineKey || inAnswer(said)) continue;   // the answer's own words, there or elsewhere in the line
          if (k > 1 && same(said) && !same(mine)) continue;    // 「啦啦」 where the answer has words: nobody would take it for the line
          // the unit before the stretch over again, or the one after it: a stutter at the seam
          if ((p > 0 && said[0] === own[p - 1]) || (p + k < n && said[k - 1] === own[p + k])) continue;
          var copy = head;
          for (j = 0; j < k; j++) {
            copy += (j ? text.slice(spans[p + j - 1].b, spans[p + j].a) : '') + (u[q + j].cjk ? u[q + j].s : cased(u[q + j].s, spans[p + j].s, p + j === 0, q + j === 0));
          }
          copy += tail;
          if (countUnits(copy) !== n) continue;   // a hyphen left before the stretch, say, would join the new word to the one before it
          var copyKey = plainKey(copy);
          if (twins[copyKey]) continue;
          var like = alike(rest, src.low.slice(0, q).concat(src.low.slice(q + k)));
          var order = q === place && like >= ALONGSIDE ? 0 : (atEnd && q + k === m) || (atStart && q === 0) ? 1 : 2;
          // neighbours it shares with the stretch; units it keeps in their place; how far its build is from that of the words it replaces
          var beside = 0, kept = 0, odd = 0;
          if (order > 0) {
            if (p > 0 && q > 0 && src.low[q - 1] === own[p - 1]) beside++;
            if (p + k < n && q + k < m && src.low[q + k] === own[p + k]) beside++;
            for (j = 0; j < k; j++) { if (said[j] === mine[j]) kept++; }
            for (j = 1; j < k; j++) {
              if (marks && src.marks && marks[p + j] !== src.marks[q + j]) odd++;
              if ((spans[p + j - 1].b < spans[p + j].a) !== (u[q + j - 1].b < u[q + j].a)) odd++;
            }
          }
          // everyone has just heard it: as an option it only beats words picked out of the middle of a line
          if (lead && copyKey === lead) order = 1.5;
          found.push({ copy: copy, said: said, key: key, order: order, beside: beside, kept: kept, odd: odd, like: like, far: Math.abs(src.at - idx), at: src.at, q: q });
        }
      });
      return found.sort(function (x, y) {
        return x.order - y.order || y.beside - x.beside || y.kept - x.kept || x.odd - y.odd || y.like - x.like || x.far - y.far || x.at - y.at || x.q - y.q;
      });
    }

    /**
     * Whether two fillings can stand side by side without what they share pointing at the answer.
     * If one kept a unit of the answer where the other changed it and the other did the same somewhere
     * else, the answer would be the only option agreeing with both of the others; and if the two agreed
     * where the answer differs, it would be the odd one out.
     */
    function evenHanded(mine, x, y) {
      var onlyX = false, onlyY = false;
      for (var j = 0; j < mine.length; j++) {
        var keepsX = x[j] === mine[j], keepsY = y[j] === mine[j];
        if (!keepsX && !keepsY && x[j] === y[j]) return false;
        if (keepsX && !keepsY) onlyX = true;
        if (keepsY && !keepsX) onlyY = true;
      }
      return !(onlyX && onlyY);
    }

    /** The best two of a stretch's copies that can be offered together, from two lines unless one line may give both. */
    function pairOf(found, stretch, oneLine) {
      var mine = own.slice(stretch.p, stretch.p + stretch.k);
      for (var first = 0; first < found.length; first++) {
        for (var second = first + 1; second < found.length; second++) {
          var x = found[first], y = found[second];
          if (y.key !== x.key && (oneLine || y.at !== x.at) && evenHanded(mine, x.said, y.said)) return [x.copy, y.copy];
        }
      }
      return null;
    }

    // every stretch is tried with two lines to borrow from before any is tried with one: a line of English
    // in a Chinese song may have only one other to turn to, and that is still better than no question
    var list = stretches(), made = [];
    for (var pass = 0; pass < 2; pass++) {
      for (var s = 0; s < list.length; s++) {
        made[s] = made[s] || copies(list[s]);
        var pair = pairOf(made[s], list[s], pass === 1);
        if (pair) return mixIn(text, pair, rng);
      }
    }
    return null;
  }

  /**
   * 三選一 for the title round: the real title and the two titles from the song list that are
   * hardest to tell from it. A title scores for being by the same artist, for having the
   * answer's length, for sharing its characters, for coming from nearby years and for being
   * in the same script; a little chance keeps the same song from always drawing the same pair.
   * When the list has two other titles of the answer's length, both wrong ones are taken from
   * those, whatever the rest score: a title must not be ruled out by counting its characters.
   * Titles are never made up, so a list without two such titles falls back on the scores alone.
   * Returns { options: [3 titles], answer: index }, or null when the list is too small.
   */
  function pickTitleChoices(songs, idx, rng) {
    var target = songs[idx];
    if (!target) return null;
    rng = rng || Math.random;
    var latin = function (t) { return /^[\u0000-\u024f]+$/.test(String(t || '')); };
    var answerKey = plainKey(target.title), len = unitsOf(target.title).length, script = latin(target.title);
    var byKey = {}, pool = [];
    songs.forEach(function (s, i) {
      if (i === idx) return;
      var key = plainKey(s.title);
      if (!key || key === answerKey) return;
      var years = target.year && s.year ? Math.abs(s.year - target.year) : 99;
      var score = (s.artist && s.artist === target.artist ? 3 : 0)
        + (unitsOf(s.title).length === len ? 2.5 : 0)
        + 3 * likeness(s.title, target.title)
        + 1.5 * Math.max(0, 1 - years / 8)
        + (latin(s.title) === script ? 1 : 0);
      var item = byKey[key];
      if (!item) { item = byKey[key] = { title: s.title, score: score, n: unitsOf(s.title).length }; pool.push(item); }
      else if (score > item.score) item.score = score;   // the same title by two artists: judged by the closer one
    });
    if (pool.length < 2) return null;
    var sameLength = pool.filter(function (p) { return p.n === len; });
    if (sameLength.length >= 2) pool = sameLength;
    pool.forEach(function (p) { p.score += 0.4 * rng(); });
    pool.sort(function (a, b) { return b.score - a.score; });
    return mixIn(target.title, [pool[0].title, pool[1].title], rng);
  }

  var SIMP_ONLY ='们这说爱时会对没来还让过样开见离个为么难听谁边远亲岁泪梦飞风云电话认识总应该双欢乐声张长门问间关东车马鸟鱼书画学习当处实现发头几后给请谢记忆题热场机变带红绿蓝丽单纯灯轻静惯坚强终于';
  var TRAD_ONLY = '們這說愛時會對沒來還讓過樣開見離個為麼難聽誰邊遠親歲淚夢飛風雲電話認識總應該雙歡樂聲張長門問間關東車馬鳥魚書畫學習當處實現發頭幾後給請謝記憶題熱場機變帶紅綠藍麗單純燈輕靜慣堅強終於';

  /** True when the text is written with Simplified Chinese characters. */
  function looksSimplified(text) {
    var s = 0, t = 0;
    Array.from(String(text || '')).forEach(function (ch) {
      if (SIMP_ONLY.indexOf(ch) >= 0) s++;
      else if (TRAD_ONLY.indexOf(ch) >= 0) t++;
    });
    return s > t;
  }

  return {
    parseLrc: parseLrc,
    tokenize: tokenize,
    countUnits: countUnits,
    classifyLine: classifyLine,
    buildLines: buildLines,
    lineIndexAt: lineIndexAt,
    nextTarget: nextTarget,
    pickTarget: pickTarget,
    pauseAt: pauseAt,
    pickJumps: pickJumps,
    fmtWait: fmtWait,
    extraLead: extraLead,
    timingOf: timingOf,
    pickHidden: pickHidden,
    chooseRecord: chooseRecord,
    makeClock: makeClock,
    parseYouTubeId: parseYouTubeId,
    parseSongLines: parseSongLines,
    parseVideoTitle: parseVideoTitle,
    pickCatalogueTrack: pickCatalogueTrack,
    findTrackInTitle: findTrackInTitle,
    songLine: songLine,
    standings: standings,
    topSongs: topSongs,
    findInList: findInList,
    pickVideo: pickVideo,
    searchProblem: searchProblem,
    eraKey: eraKey,
    fmtTime: fmtTime,
    mulberry32: mulberry32,
    shuffle: shuffle,
    playOrder: playOrder,
    jukeOrder: jukeOrder,
    unitSpans: unitSpans,
    pickChoices: pickChoices,
    pickTitleChoices: pickTitleChoices,
    likeness: likeness,
    looksSimplified: looksSimplified,
  };
});
