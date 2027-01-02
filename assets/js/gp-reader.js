/* Read-only study reader: quick sign-in, pages drawn on canvas, comments held for approval.
   Every rule is enforced by the study-reader function. Nothing on this page opens the study by itself. */
(function () {
  'use strict';
  var root = document.querySelector('[data-study]'); if (!root) return;
  var FN = 'https://fufnvnvufmrhrzhcoeil.supabase.co/functions/v1/study-reader', KEY = root.getAttribute('data-study');
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var gate = $('.rd-gate', root), view = $('.rd-view', root), talk = $('.rd-talk'), f = $('.rd-form', root), codeBox = $('.rd-code', root), listEl = $('.rd-list'), say = $('.rd-say', root);
  var mem = {}, LS = { get: function (k) { try { var v = localStorage.getItem('gp-read:' + k); return v === null ? (k in mem ? mem[k] : null) : v; } catch (e) { return k in mem ? mem[k] : null; } },
    set: function (k, v) { mem[k] = v; try { localStorage.setItem('gp-read:' + k, v); } catch (e) { /* private window */ } },
    del: function (k) { delete mem[k]; try { localStorage.removeItem('gp-read:' + k); } catch (e) { /* private window */ } } };
  var TK = KEY + ':t', PK = KEY + ':p', me = null, pending = null, touched = false, returning = false, t0 = 0;
  var UA = navigator.userAgent || '', inApp = /LinkedInApp|FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Twitter|MicroMessenger|Snapchat|; wv\)/i.test(UA) || (/iPhone|iPad|iPod/.test(UA) && /AppleWebKit/.test(UA) && !/Safari\//.test(UA));
  function el(t, c, x) { var n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; }
  function call(a, body, extra) {
    var h = { }, t = LS.get(TK), u = FN + '?action=' + a + '&study=' + encodeURIComponent(KEY) + (extra || '');
    if (t) h['x-reader-token'] = t; if (body) h['content-type'] = 'application/json';
    return fetch(u, { method: body ? 'POST' : 'GET', headers: h, body: body ? JSON.stringify(Object.assign({ study: KEY }, body)) : undefined, cache: 'no-store', credentials: 'omit' })
      .catch(function () { throw { message: 'We couldn\u2019t connect. Please check your internet and try again.' }; });
  }
  function ask(a, body) { return call(a, body).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw { error: j.error, field: j.field, message: j.message || 'Something went wrong. Please try again.', status: r.status }; return j; }); }); }

  /* ---- checks as people type, the same as on the server ---- */
  var check = {
    name: function (v) { v = v.replace(/\s+/g, ' ').trim(); if (!v) return 'Please enter your name.'; try { if (v.length < 2 || v.length > 80 || !new RegExp("^[\\p{L}\\p{M}][\\p{L}\\p{M}\\p{Zs}\\u200C\\u200D.,'\u2018\u2019\\u02BC`()\\-]*$", 'u').test(v)) return 'Please enter your name in letters, as you\u2019d like it shown.'; } catch (e) { /* old browser: the server checks */ } return ''; },
    email: function (v) { v = v.trim(); if (!v) return 'Please enter your email.'; if (!/^[^\s@]+@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/i.test(v) || /\.\.|\.@|^\./.test(v)) return 'That email doesn\u2019t look complete. It should look like name@company.com.';
      var near = { 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.cm': 'gmail.com', 'yaho.com': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com' }[v.split('@')[1].toLowerCase()]; return near ? 'Did you mean ' + v.split('@')[0] + '@' + near + '?' : ''; },
    linkedin: function (v) { v = v.replace(/\s+/g, ''); if (!v) return ''; v = v.replace(/^https?:\/\//i, '').replace(/^([a-z]{1,3}\.)?linkedin\.com/i, 'linkedin.com'); if (/^linkedin\.com\/(company|school|showcase)\//i.test(v)) return 'That\u2019s a company page. Please use your own profile, like linkedin.com/in/your-name.'; return /^(linkedin\.com)?\/?in\/[^\/?#]{3,}([\/?#].*)?$/i.test(v) ? '' : 'That doesn\u2019t look like a LinkedIn profile. It should look like linkedin.com/in/your-name.'; }
  };
  function mark(n, msg) { var i = f.elements[n], e = $('#rd-e-' + n); if (!i) return; i.setAttribute('aria-invalid', msg ? 'true' : 'false'); e.textContent = msg || ''; i.classList.toggle('rd-ok', !msg && !!i.value.trim()); }
  ['name', 'email', 'linkedin'].forEach(function (n) {
    var i = f.elements[n], seen = false;
    i.addEventListener('blur', function () { if (i.value.trim()) { seen = true; mark(n, check[n](i.value)); } });
    i.addEventListener('input', function () { if (!t0) t0 = Date.now(); var m = check[n](i.value); if (!m) mark(n, ''); else if (seen) mark(n, i.value.trim() ? m : ''); else i.classList.remove('rd-ok'); });
  });
  f.elements.subscribe.addEventListener('change', function () { touched = true; });
  function tell(t, good) { say.textContent = t || ''; say.classList.toggle('good', !!good); }
  function busy(b, on, label) { if (on) { b.dataset.was = b.textContent; b.textContent = label; b.disabled = true; } else { b.disabled = false; if (b.dataset.was) b.textContent = b.dataset.was; } }
  function setReturning(on) { returning = on; gate.classList.toggle('is-back', on); $('.rd-back', root).textContent = on ? 'New here? Sign up' : 'Signed up before? Use just your email'; tell(''); mark('name', ''); mark('linkedin', ''); }
  $('.rd-back', root).addEventListener('click', function () { setReturning(!returning); f.elements[returning ? 'email' : 'name'].focus(); });
  function form() { return { name: returning ? '' : f.elements.name.value, email: f.elements.email.value.trim(), linkedin: returning ? '' : f.elements.linkedin.value, subscribe: f.elements.subscribe.checked, subscribeTouched: touched, returning: returning }; }
  function showErr(x) { if (x.field && x.field !== 'code' && f.elements[x.field] && !f.hidden) { mark(x.field, x.message); f.elements[x.field].focus(); tell(''); } else tell(x.message); }

  f.addEventListener('submit', function (e) {
    e.preventDefault(); var bad = null, v = form();
    (returning ? ['email'] : ['name', 'email', 'linkedin']).forEach(function (n) { var m = check[n](f.elements[n].value); if (/^Did you mean/.test(m) && f.elements[n].dataset.ok === f.elements[n].value) m = ''; if (/^Did you mean/.test(m)) f.elements[n].dataset.ok = f.elements[n].value; mark(n, m); if (m && !bad) bad = n; });
    if (bad) { f.elements[bad].focus(); return; }
    var b = $('.rd-go', root);
    if (pending && pending.need) { pending = Object.assign(pending, { name: v.name, linkedin: v.linkedin, subscribe: v.subscribe, subscribeTouched: v.subscribeTouched }); busy(b, true, 'Opening\u2026'); return verify(pending.code, b); }
    busy(b, true, 'Sending\u2026'); tell('');
    ask('start', v).then(function () { pending = Object.assign(v, { at: Date.now() }); LS.set(PK, JSON.stringify(pending)); showCode(true); }, showErr).then(function () { busy(b, false); });
  });
  function showCode(focus) {
    f.hidden = true; codeBox.hidden = false; tell(''); $('.rd-to', root).textContent = pending.email; var i = $('#rd-code'); i.value = ''; $('#rd-e-code').textContent = '';
    if (focus) i.focus(); var r = $('.rd-again', root); r.disabled = true; clearInterval(showCode.t);
    showCode.t = setInterval(function () { var s = Math.ceil((pending.at + 46e3 - Date.now()) / 1e3); if (s > 0) r.textContent = 'Send a new code in ' + s + 's'; else { clearInterval(showCode.t); r.disabled = false; r.textContent = 'Send a new code'; } }, 500);
  }
  function showForm() { f.hidden = false; codeBox.hidden = true; clearInterval(showCode.t); tell(''); }
  $('.rd-again', root).addEventListener('click', function () { var r = this; r.disabled = true; ask('start', pending).then(function () { pending.at = Date.now(); LS.set(PK, JSON.stringify(pending)); showCode(true); tell('A new code is on its way.', true); }, function (x) { tell(x.message); r.disabled = false; }); });
  $('.rd-change', root).addEventListener('click', function () { pending = null; LS.del(PK); showForm(); f.elements.email.focus(); });
  $('#rd-code').addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 6); $('#rd-e-code').textContent = ''; if (this.value.length === 6) verify(this.value, $('.rd-open', root)); });
  codeBox.addEventListener('submit', function (e) { e.preventDefault(); verify($('#rd-code').value, $('.rd-open', root)); });
  var checking = false;
  function verify(code, b) {
    if (checking) return; checking = true; var was = b.disabled; if (!was) busy(b, true, 'Checking\u2026');
    ask('verify', Object.assign({}, pending, { code: code })).then(function (j) {
      if (j.need === 'name') { pending.need = true; pending.code = code; setReturning(false); showForm(); f.elements.email.readOnly = true; $('.rd-go', root).dataset.was = 'Open the report'; tell('That\u2019s your email checked. Just add your name and you\u2019re in.', true); f.elements.name.focus(); return; }
      enter(j);
    }, function (x) { if (!codeBox.hidden) { $('#rd-e-code').textContent = x.message; $('#rd-code').select(); } else { if (x.error === 'expired') { pending = null; f.elements.email.readOnly = false; } showErr(x); } }).then(function () { checking = false; busy(b, false); });
  }

  /* ---- Google, through the sign-in the site already has; hidden inside apps that block it ---- */
  var gBtn = $('.rd-google', root), fb = null;
  function load(src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
  function firebaseReady() {
    if (fb) return fb; var v = 'https://www.gstatic.com/firebasejs/10.7.1/firebase-';
    fb = load(v + 'app-compat.js').then(function () { return load(v + 'auth-compat.js'); }).then(function () {
      var app = firebase.initializeApp({ apiKey: 'AIzaSyDBiZl1CSAbqLQiqZJucrycWlxqbdeV_8w', authDomain: 'gccpros-9aadb.firebaseapp.com', projectId: 'gccpros-9aadb', appId: '1:764592723192:web:002a03f217b57d47f0570d' }, 'study-reader'), a = app.auth();
      /* in memory only, so this never touches how someone is signed in elsewhere on the site */
      return a.setPersistence(firebase.auth.Auth.Persistence.NONE).then(function () { return a; }); });
    fb.catch(function () { $('.rd-g', root).hidden = true; }); return fb;
  }
  var auth = null;
  if (!inApp) { $('.rd-g', root).hidden = false; if ('IntersectionObserver' in window) { var io = new IntersectionObserver(function (e) { if (e[0].isIntersecting && !me) { io.disconnect(); firebaseReady().then(function (a) { auth = a; }); } }, { rootMargin: '400px' }); io.observe(gate); } else firebaseReady().then(function (a) { auth = a; }); }
  gBtn.addEventListener('click', function () {
    var m = check.linkedin(f.elements.linkedin.value); if (m && !returning) { mark('linkedin', m); f.elements.linkedin.focus(); return; }
    if (!auth) { tell('Google is still loading. Please tap again in a second.'); firebaseReady().then(function (a) { auth = a; tell(''); }); return; }
    var p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); gBtn.disabled = true; tell('');
    auth.signInWithPopup(p).then(function (r) { return r.user.getIdToken(); }).then(function (t) { var v = form(); tell('Opening\u2026', true); return ask('google', { idToken: t, name: check.name(v.name) ? '' : v.name, linkedin: v.linkedin, subscribe: v.subscribe, subscribeTouched: v.subscribeTouched }); }).then(function (j) { auth.signOut(); enter(j); })
      .catch(function (x) { if (/popup-closed|cancelled-popup/.test(x.code || '')) tell(''); else tell(x.code ? 'Google sign-in isn\u2019t working in this browser. Please use an emailed code.' : x.message); }).then(function () { gBtn.disabled = false; });
  });

  /* ---- signed in ---- */
  function enter(j) { LS.set(TK, j.token); LS.del(PK); pending = null; if (t0) root.dataset.seconds = Math.round((Date.now() - t0) / 1e3); tell(''); open(true); }
  function out(msg) { me = null; LS.del(TK); blobs = {}; view.hidden = true; $('.rd-pages', root).textContent = ''; gate.hidden = false; showForm(); f.elements.email.readOnly = false; talkState(); if (msg) tell(msg); }
  $('.rd-out', root).addEventListener('click', function () { ask('signout', {}).catch(function () { }).then(function () { out(); gate.scrollIntoView({ block: 'center' }); }); });
  function open(jump) {
    return ask('me').then(function (j) {
      me = j.reader; gate.hidden = true; view.hidden = false; $('.rd-who', root).textContent = me.email; talkState();
      var tabs = $('.rd-tabs', root); tabs.textContent = '';
      j.docs.forEach(function (d, i) { var b = el('button', 'rd-tab', d.title); b.type = 'button'; b.setAttribute('aria-pressed', String(!i)); b.addEventListener('click', function () { [].forEach.call(tabs.children, function (x) { x.setAttribute('aria-pressed', String(x === b)); }); show(d); }); tabs.appendChild(b); });
      if (j.docs.length) show(j.docs[0]); else $('.rd-pages', root).appendChild(el('p', 'rd-wait', 'The pages are being added. Please come back in a few minutes.'));
      if (jump) { view.scrollIntoView({ block: 'start' }); $('.rd-tabs button', root) && $('.rd-tabs button', root).focus({ preventScroll: true }); }
    }, function (x) { if (x.status === 401) out(); else { tell(x.message); } });
  }

  /* ---- pages: fetched one by one as they come near, drawn with the reader's email across them ---- */
  var blobs = {}, near = null, seen = null, zoom = 1, doc = null;
  function show(d) {
    doc = d; var box = $('.rd-pages', root); box.textContent = ''; if (near) { near.disconnect(); seen.disconnect(); }
    near = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) draw(e.target); else { var c = $('canvas', e.target); if (c && c.width) { c.width = c.height = 0; e.target.dataset.on = ''; } } }); }, { rootMargin: '1400px 0px' });
    seen = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) $('.rd-n', root).textContent = 'Page ' + e.target.dataset.n + ' of ' + d.pages; }); }, { rootMargin: '-45% 0px -45% 0px' });
    $('.rd-n', root).textContent = 'Page 1 of ' + d.pages;
    for (var n = 1; n <= d.pages; n++) { var p = el('div', 'rd-page'); p.dataset.n = n; p.dataset.d = d.doc_key; p.setAttribute('role', 'group'); p.setAttribute('aria-label', d.title + ', page ' + n + ' of ' + d.pages); var c = el('canvas'); c.width = c.height = 0; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Page ' + n); p.appendChild(c); p.appendChild(el('span', 'rd-wait', 'Loading page ' + n + '\u2026')); box.appendChild(p); near.observe(p); seen.observe(p); }
  }
  function get(d, n) {
    var k = d + n; if (!blobs[k]) { blobs[k] = call('page', null, '&doc=' + d + '&n=' + n).then(function (r) { if (r.status === 401) { out('Please sign in again to keep reading.'); throw { quiet: 1 }; } if (!r.ok) throw {}; return r.arrayBuffer(); }); blobs[k].catch(function () { delete blobs[k]; }); } return blobs[k];
  }
  function picture(buf) {
    /* each page is a picture, then the links on it as JSON, then four bytes with the JSON's length */
    var v = new DataView(buf), n = v.getUint32(buf.byteLength - 4), end = buf.byteLength - 4 - n, links = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, end, n)));
    return new Promise(function (ok, no) { var u = URL.createObjectURL(new Blob([new Uint8Array(buf, 0, end)], { type: 'image/webp' })), i = new Image(); i.onload = function () { ok({ i: i, links: links }); setTimeout(function () { URL.revokeObjectURL(u); }, 0); }; i.onerror = no; i.src = u; });
  }
  function draw(p) {
    if (p.dataset.on) return; p.dataset.on = '1'; var w = $('.rd-wait', p);
    get(p.dataset.d, +p.dataset.n).then(picture).then(function (r) {
      if (!me || !p.isConnected) return; var c = $('canvas', p), i = r.i, x; c.width = i.naturalWidth; c.height = i.naturalHeight; x = c.getContext('2d'); x.drawImage(i, 0, 0);
      x.save(); x.font = '600 24px system-ui,sans-serif'; x.fillStyle = 'rgba(39,71,125,.13)'; x.translate(c.width / 2, c.height / 2); x.rotate(-.5); var t = me.email, s = x.measureText(t).width + 150, H = c.height, W = c.width;
      for (var y = -H, k = 0; y < H; y += 210, k++) for (var z = -W - (k % 2 ? s / 2 : 0); z < W; z += s) x.fillText(t, z, y); x.restore();
      if (w) w.remove();
      if (!$('a', p)) r.links.forEach(function (l) { if (!/^https?:\/\//.test(l[4])) return; var a = el('a', 'rd-link'); a.href = l[4]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-label', 'Source: ' + l[4]); a.style.cssText = 'left:' + l[0] * 100 + '%;top:' + l[1] * 100 + '%;width:' + l[2] * 100 + '%;height:' + l[3] * 100 + '%'; p.appendChild(a); });
    }).catch(function (e) { p.dataset.on = ''; if (e && e.quiet || !w || !w.isConnected) return; w.textContent = ''; var b = el('button', 'btn btn--ghost btn--sm', 'This page didn\u2019t load. Try again'); b.type = 'button'; b.addEventListener('click', function () { w.textContent = 'Loading\u2026'; draw(p); }); w.appendChild(b); });
  }
  [].forEach.call(root.querySelectorAll('[data-zoom]'), function (b) { b.addEventListener('click', function () { zoom = Math.min(2.5, Math.max(1, zoom + .5 * b.getAttribute('data-zoom'))); $('.rd-pages', root).style.setProperty('--z', zoom); }); });
  $('.rd-pages', root).addEventListener('contextmenu', function (e) { if (e.target.tagName !== 'A') e.preventDefault(); });
  $('.rd-pages', root).addEventListener('dragstart', function (e) { e.preventDefault(); });

  /* ---- comments: text only, shown once approved ---- */
  function talkState() { if (!talk) return; $('.rd-cform', talk).hidden = !me; $('.rd-csign', talk).hidden = !!me; if (me) $('.rd-cname', talk).textContent = me.name; }
  function loadComments() { if (!talk) return; ask('comments').then(function (j) { listEl.textContent = ''; $('.rd-none', talk).hidden = j.comments.length > 0; j.comments.forEach(function (c) { var n = el('li'), h = el('p', 'rd-by'); h.appendChild(el('strong', '', c.display_name)); h.appendChild(document.createTextNode(' \u00b7 ' + new Date(c.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }))); n.appendChild(h); n.appendChild(el('p', 'rd-body', c.body)); listEl.appendChild(n); }); }, function () { }); }
  if (talk) {
    var cf = $('.rd-cform', talk), cs = $('.rd-csay', talk);
    cf.addEventListener('submit', function (e) { e.preventDefault(); var b = $('button', cf), t = cf.elements.body; cs.textContent = ''; if (t.value.trim().length < 2) { cs.textContent = 'Please write your comment first.'; t.focus(); return; } busy(b, true, 'Sending\u2026');
      ask('comment', { body: t.value }).then(function () { t.value = ''; cs.textContent = 'Thank you. Your comment will show here once we\u2019ve read it.'; }, function (x) { if (x.status === 401) out('Please sign in again to comment.'); else cs.textContent = x.message; }).then(function () { busy(b, false); }); });
  }

  /* ---- start ---- */
  [].forEach.call(document.querySelectorAll('[data-read]'), function (a) { a.addEventListener('click', function () { var d = a.getAttribute('data-read'); if (me) { var t = [].filter.call(root.querySelectorAll('.rd-tab'), function (x) { return x.textContent === d; })[0]; if (t) t.click(); } else setTimeout(function () { f.hidden || f.elements[returning ? 'email' : 'name'].focus({ preventScroll: true }); }, 500); }); });
  ask('hello').then(function (j) { if (!touched) f.elements.subscribe.checked = !!j.preticked; }, function () { });
  talkState(); loadComments();
  if (LS.get(TK)) open(false);
  else { try { var p = JSON.parse(LS.get(PK) || 'null'); if (p && Date.now() - p.at < 6e5) { pending = p; touched = p.subscribeTouched; ['name', 'email', 'linkedin'].forEach(function (n) { f.elements[n].value = p[n] || ''; }); f.elements.subscribe.checked = p.subscribe; if (p.returning) setReturning(true); showCode(false); } } catch (e) { /* ignore */ } }
})();
