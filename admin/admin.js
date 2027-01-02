// InstaNews admin. All checks happen in the newsroom-admin Edge Function;
// this page holds no secret, only the session it hands out.
(function () {
  'use strict';

  var API = 'https://tabbqnjagvddphmlvmut.supabase.co/functions/v1/newsroom-admin';
  var NAMES = { local: 'Local', stock: 'Stock', sports: 'Sports', movies: 'Movies', tech: 'Tech', jobs: 'Jobs' };
  var $ = function (id) { return document.getElementById(id); };
  var session = localStorage.getItem('instanews-admin');
  var state = null;      // last status answer
  var clockSkew = 0;     // server time minus this device's time
  var run = null;        // { since: Date } while an update started here is running
  var timer = null;

  // -- Server ---------------------------------------------------------------

  async function api(action, data) {
    var response;
    try {
      response = await fetch(API, {
        method: 'POST',
        headers: Object.assign({ 'content-type': 'application/json' }, session ? { authorization: 'Bearer ' + session } : {}),
        body: JSON.stringify(Object.assign({ action: action }, data))
      });
    } catch (e) {
      throw new Error('No connection. Check the internet and try again.');
    }
    var answer = await response.json().catch(function () { return {}; });
    if (response.ok) return answer;
    if (response.status === 401 && action !== 'login') signOut(answer.error);
    throw new Error(answer.error || 'Something went wrong. Try again.');
  }

  // -- Words ----------------------------------------------------------------

  var now = function () { return Date.now() + clockSkew; };
  function minutes(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return m + ' min';
    if (m < 1440) return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
    return Math.floor(m / 1440) + ' days';
  }
  function stories(n) { return n + (n === 1 ? ' story' : ' stories'); }
  function clock(iso) {
    var d = new Date(iso);
    var time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' + time;
  }
  function note(id, text, kind) {
    $(id).textContent = text || '';
    $(id).className = 'note' + (kind ? ' ' + kind : '');
  }

  // -- Screens --------------------------------------------------------------

  function signOut(message) {
    session = null;
    localStorage.removeItem('instanews-admin');
    clearTimeout(timer);
    run = null;
    $('panel').hidden = true;
    $('login').hidden = false;
    note('login-note', message, 'bad');
  }

  function open() {
    $('login').hidden = true;
    $('panel').hidden = false;
    refresh();
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      state = await api('status');
      clockSkew = Date.parse(state.now) - Date.now();
      show();
    } catch (e) {
      if (!session) return;
      if (!state) note('fetch-note', e.message, 'bad');
    }
    if (session) timer = setTimeout(refresh, run ? 5000 : 30000);
  }

  function showTimes() {
    if (!state) return;
    $('last').textContent = state.lastUpdate ? minutes(now() - Date.parse(state.lastUpdate)) + ' ago' : 'Never';
    $('last-detail').textContent = state.lastUpdate
      ? clock(state.lastUpdate) + ', ' + state.lastUpdateCount + (state.lastUpdateCount === 1 ? ' story' : ' stories') : '';
    var left = state.nextUpdate ? Date.parse(state.nextUpdate) - now() : 0;
    $('next').textContent = !state.connected ? 'Backup only' : left > 30000 ? 'in ' + minutes(left) : 'Starting now';
    $('next-detail').textContent = !state.connected ? 'GitHub key not connected' : state.nextUpdate ? clock(state.nextUpdate) : '';
  }

  function show() {
    showTimes();

    var feed = $('feed');
    feed.replaceChildren();
    Object.keys(NAMES).forEach(function (key) {
      var item = document.createElement('span');
      var count = document.createElement('b');
      count.textContent = state.feed[key];
      item.append(NAMES[key] + ' ', count);
      feed.append(item);
    });

    $('phones').textContent = state.phones === 0
      ? 'No phone has turned on alerts yet. People with the app open still see it.'
      : 'Goes to ' + state.phones + (state.phones === 1 ? ' phone' : ' phones') + ' with alerts on, and to everyone with the app open.';

    showDrafts();
    showReports();
    showStories();

    var runs = $('runs');
    runs.replaceChildren();
    state.runs.forEach(function (r) {
      var row = document.createElement('li');
      var when = document.createElement('span');
      var how = document.createElement('span');
      when.textContent = clock(r.startedAt);
      how.className = 'sub';
      how.textContent = r.status !== 'completed' ? 'Running' : r.conclusion === 'success' ? 'Done' : 'Failed';
      row.append(when, how);
      runs.append(row);
    });
    if (!state.runs.length) {
      var empty = document.createElement('li');
      empty.textContent = 'The list is not available right now.';
      runs.append(empty);
    }

    $('fetch').disabled = !state.connected || !!run;
    if (!state.connected) note('fetch-note', 'Connect the GitHub key to use this button.');
    if (run) follow();
  }

  /** Reports on the update that was started with the button. */
  function follow() {
    var mine = state.runs.find(function (r) { return Date.parse(r.startedAt) >= run.since - 60000; });
    var ready = state.drafts.filter(function (d) { return Date.parse(d.added_at) > run.since; }).length;
    if (mine && mine.status === 'completed') {
      run = null;
      $('fetch').disabled = false;
      if (mine.conclusion !== 'success') note('fetch-note', 'The update failed. Try again in a few minutes.', 'bad');
      else if (ready) {
        note('fetch-note', stories(ready) + ' ready. Check them below, then publish.', 'good');
        $('review').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      else note('fetch-note', 'Checked: there are no new stories right now.', 'good');
    } else if (now() - run.since > 15 * 60000) {
      run = null;
      $('fetch').disabled = false;
      note('fetch-note', 'This is taking unusually long. See Recent runs below.', 'bad');
    } else {
      note('fetch-note', mine && mine.status === 'in_progress' ? 'Agents are collecting and writing news. This takes 1 to 3 minutes.' : 'Starting the news agents.', 'busy');
    }
  }

  // -- Drafts ---------------------------------------------------------------

  var unticked = {};     // ids the admin does not want; survives refreshes
  function ticked() {
    return state.drafts.filter(function (d) { return !unticked[d.id]; }).map(function (d) { return d.id; });
  }
  function countDrafts() {
    var n = ticked().length;
    $('publish').textContent = n ? 'Publish ' + stories(n) : 'Publish news';
    $('publish').disabled = $('discard').disabled = !n;
  }
  function showDrafts() {
    $('review').hidden = !state.drafts.length;
    var list = $('drafts');
    // Redrawing would close an open summary, so only when the list changed.
    var ids = state.drafts.map(function (d) { return d.id; }).join();
    if (list.dataset.ids !== ids) {
      list.dataset.ids = ids;
      list.replaceChildren.apply(list, state.drafts.map(draftRow));
    }
    countDrafts();
  }
  function draftRow(d) {
    var row = document.createElement('li');
    var label = document.createElement('label');
    var box = document.createElement('input');
    var text = document.createElement('div');
    var title = document.createElement('b');
    var category = document.createElement('span');
    box.type = 'checkbox';
    box.checked = !unticked[d.id];
    box.addEventListener('change', function () {
      if (box.checked) delete unticked[d.id]; else unticked[d.id] = true;
      countDrafts();
    });
    label.append(box);
    if (d.image_url) {
      var photo = document.createElement('img');
      photo.src = d.image_url;
      photo.alt = '';
      photo.loading = 'lazy';
      label.append(photo);
    }
    title.textContent = d.headline;
    category.className = 'sub';
    category.textContent = NAMES[d.category] || d.category;
    // Not from the news agents: check the facts and the photo before publishing.
    if (d.source_tag === 'User Submitted') {
      category.textContent += (d.location ? ', ' + d.location : '') + '. Sent by reader ' + d.author_name + ' (' + d.author_handle + ')';
    }
    text.append(title, category);
    label.append(text);

    var more = document.createElement('details');
    var summary = document.createElement('summary');
    summary.textContent = 'Read the story';
    more.append(summary, d.summary);
    if (/^https?:/.test(d.source_url || '')) {
      var link = document.createElement('a');
      link.href = d.source_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Source';
      more.append(' ', link);
    }
    row.append(label, more);
    return row;
  }

  async function settle(action, doing, done) {
    $('publish').disabled = $('discard').disabled = true;
    note('review-note', doing, 'busy');
    try {
      var result = await api(action, { ids: ticked() });
      note('review-note', '');
      note('fetch-note', '');
      $('published-note').textContent = stories(result.count) + ' ' + done;
      $('published-note').hidden = false;
      edited = false;
      await refresh();
    } catch (e) {
      note('review-note', e.message, 'bad');
      countDrafts();
    }
  }
  $('publish').addEventListener('click', function () {
    settle('publish', 'Publishing', 'published. Readers can see them in the app now.');
  });
  $('discard').addEventListener('click', function () {
    if (confirm('Discard ' + stories(ticked().length) + '? They will not be fetched again.')) {
      settle('discard', 'Discarding', 'discarded.');
    }
  });

  // -- Reports ----------------------------------------------------------------

  var REASONS = {
    'false': 'False or misleading', photo: 'Wrong photo', abuse: 'Hate or abuse', adult: 'Violent or sexual',
    spam: 'Spam', copyright: 'Copied', other: 'Something else'
  };
  function showReports() {
    var reports = state.reports || [];
    $('reported').hidden = !reports.length;
    var list = $('reports');
    // Redrawing would lose the keyboard focus, so only when something changed.
    var key = JSON.stringify(reports);
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.replaceChildren.apply(list, reports.map(reportRow));
  }
  function reportRow(r) {
    var row = document.createElement('li');
    var words = document.createElement('b');
    var about = document.createElement('p');
    var why = document.createElement('p');
    words.textContent = r.content;
    about.className = 'sub';
    about.textContent = (r.type === 'post' ? 'Story by ' : 'Comment by ') + r.author + '. ' +
      r.count + (r.count === 1 ? ' report' : ' reports') + ', last ' + clock(r.latest) + '. ';
    var link = document.createElement('a');
    link.href = 'https://instanews.live/?news=' + encodeURIComponent(r.cardId);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = r.type === 'post' ? 'Open story' : 'Open its story';
    about.append(link);
    why.textContent = Object.keys(r.reasons).map(function (k) {
      return (REASONS[k] || k) + (r.reasons[k] > 1 ? ' (' + r.reasons[k] + ')' : '');
    }).join(', ');
    row.append(words, about, why);
    r.details.forEach(function (text) {
      var said = document.createElement('p');
      said.className = 'sub';
      said.textContent = '\u201C' + text + '\u201D';
      row.append(said);
    });
    var actions = document.createElement('div');
    actions.className = 'actions';
    [['Remove', true], ['Keep', false]].forEach(function (choice) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'plain' + (choice[1] ? ' remove' : '');
      button.textContent = choice[0];
      button.addEventListener('click', function () { settleReport(r, choice[1], actions); });
      actions.append(button);
    });
    row.append(actions);
    return row;
  }
  async function settleReport(r, remove, actions) {
    if (remove && !confirm('Remove this ' + (r.type === 'post' ? 'story' : 'comment') + ' for everyone?\n\n' + r.content)) return;
    actions.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    note('report-note', 'Saving', 'busy');
    try {
      await api('settle-report', { type: r.type, id: r.id, remove: remove });
      note('report-note', '');
      await refresh();
    } catch (e) {
      note('report-note', e.message, 'bad');
      actions.querySelectorAll('button').forEach(function (b) { b.disabled = false; });
    }
  }

  // -- Notification form ----------------------------------------------------

  var edited = false;
  function chosen() {
    return state && state.stories.find(function (s) { return s.id === $('story').value; });
  }
  function showStories() {
    var select = $('story');
    var keep = edited ? select.value : null;
    select.replaceChildren();
    state.stories.forEach(function (s) {
      select.add(new Option((NAMES[s.category] || s.category) + ': ' + s.headline, s.id));
    });
    select.add(new Option('No story, just open the app', ''));
    if (keep !== null) select.value = keep;
    if (!edited) fill();
  }
  function fill() {
    var s = chosen();
    $('title').value = s ? s.headline : '';
    var first = s ? (s.summary.match(/^.{40,}?[.!?](?=\s|$)/) || [s.summary])[0] : '';
    $('body').value = first.slice(0, 240);
    preview();
  }
  function preview() {
    $('preview-title').textContent = $('title').value || 'Title';
    $('preview-body').textContent = $('body').value;
  }
  $('story').addEventListener('change', function () { edited = true; fill(); });
  ['title', 'body'].forEach(function (id) {
    $(id).addEventListener('input', function () { edited = true; preview(); });
  });

  $('notify').addEventListener('submit', async function (event) {
    event.preventDefault();
    if (!confirm('Send this to everyone now?\n\n' + $('title').value)) return;
    $('send').disabled = true;
    note('notify-note', 'Sending', 'busy');
    try {
      var result = await api('notify', { title: $('title').value, body: $('body').value, cardId: $('story').value || null });
      note('notify-note', 'Sent to ' + result.sent + (result.sent === 1 ? ' phone' : ' phones') + ' and to open apps.' +
        (result.failed ? ' ' + result.failed + ' could not be reached.' : ''), 'good');
      edited = false;
      refresh();
    } catch (e) {
      note('notify-note', e.message, 'bad');
    }
    $('send').disabled = false;
  });

  // -- Buttons --------------------------------------------------------------

  $('fetch').addEventListener('click', async function () {
    $('fetch').disabled = true;
    $('published-note').hidden = true;
    note('fetch-note', 'Starting the news agents.', 'busy');
    var since = now();
    try {
      await api('fetch-news', { perCategory: Number($('count').value) });
      run = { since: since };
      refresh();
    } catch (e) {
      note('fetch-note', e.message, 'bad');
      $('fetch').disabled = false;
    }
  });

  $('login').addEventListener('submit', async function (event) {
    event.preventDefault();
    var button = $('login').querySelector('[type=submit]');
    button.disabled = true;
    note('login-note', 'Signing in', 'busy');
    try {
      session = (await api('login', { username: $('username').value, password: $('password').value })).token;
      localStorage.setItem('instanews-admin', session);
      $('password').value = '';
      note('login-note', '');
      open();
    } catch (e) {
      note('login-note', e.message, 'bad');
    }
    button.disabled = false;
  });

  $('show').addEventListener('click', function () {
    var hidden = $('password').type === 'password';
    $('password').type = hidden ? 'text' : 'password';
    $('show').textContent = hidden ? 'Hide' : 'Show';
    $('show').setAttribute('aria-pressed', String(hidden));
  });
  $('logout').addEventListener('click', function () { signOut(''); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && session) refresh();
  });
  setInterval(showTimes, 15000);

  if (session) open(); else $('login').hidden = false;
})();
