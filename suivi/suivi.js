// Page de suivi en direct d'une rando Balise : baliserando.fr/suivi/#jeton
// Le jeton est après le « # » : il n'est jamais envoyé à l'hébergeur du site, seulement au serveur Balise.
(function () {
  'use strict';

  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var API = (LOCAL && new URLSearchParams(location.search).get('api')) || 'https://api.baliserando.fr';
  var token = decodeURIComponent(location.hash.slice(1)).trim();

  var IGN_PLAN = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
  var IGN_PHOTO = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
  var OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

  var ALERT_KINDS = { alert_no_response: 1, alert_deadline: 1, sos: 1 };
  var GOOD_KINDS = { all_clear: 1, check_ok: 1, end: 1 };

  var $ = function (id) { return document.getElementById(id); };
  var map, routeLine, trackLine, posMarker, startMarker;
  var firstFit = true, lastData = null, skew = 0, lastAlertKey = null, timer = null, expired = false, audio = null;

  // ---------- Outils ----------
  function nowServer() { return Date.now() + skew; }
  function fmtTime(ms) { return new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
  function fmtAgo(ms) {
    var s = Math.max(0, Math.round((nowServer() - ms) / 1000));
    if (s < 60) return 'à l’instant';
    var m = Math.round(s / 60);
    if (m < 60) return 'il y a ' + m + ' min';
    var h = Math.floor(m / 60);
    return 'il y a ' + h + ' h ' + String(m % 60).padStart(2, '0');
  }
  function distM(a, b) {
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function km(m) { return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km'; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function ll(p) { return [p.latitude, p.longitude]; }

  // ---------- États de la page ----------
  function setLive(ok) {
    var live = $('live'), span = live.querySelector('span');
    live.className = 'bar-live';
    if (lastData && lastData.hike.finishedAt) { live.classList.add('done'); span.textContent = 'Rando terminée'; return; }
    if (ok) span.textContent = 'En direct · ' + fmtTime(Date.now());
    else { live.classList.add('off'); span.textContent = 'Connexion perdue, nouvel essai…'; }
  }

  function showEnded() {
    expired = true;
    clearTimeout(timer);
    $('app').hidden = true;
    $('ended').hidden = false;
    var live = $('live');
    live.className = 'bar-live done';
    live.querySelector('span').textContent = 'Suivi terminé';
    document.title = 'Suivi terminé — Balise';
  }

  // ---------- Carte ----------
  function setupMap() {
    map = L.map('map', { zoomControl: true, attributionControl: true }).setView([46.6, 2.5], 6);
    var plan = L.tileLayer(IGN_PLAN, { maxNativeZoom: 18, maxZoom: 19, attribution: '© IGN' }).addTo(map);
    var photo = L.tileLayer(IGN_PHOTO, { maxNativeZoom: 19, maxZoom: 19, attribution: '© IGN' });
    var osm = L.tileLayer(OSM, { maxZoom: 19, attribution: '© OpenStreetMap' });
    L.control.layers({ 'Plan IGN': plan, 'Photo aérienne': photo, 'OpenStreetMap (hors France)': osm }, null, { position: 'topright' }).addTo(map);
    map.attributionControl.setPrefix(false);
    routeLine = L.polyline([], { color: '#3A2370', weight: 4, opacity: 0.65, dashArray: '8 9' }).addTo(map);
    trackLine = L.polyline([], { color: '#7B5CF0', weight: 5, opacity: 0.95 }).addTo(map);
  }

  function renderMap(h) {
    routeLine.setLatLngs(h.route.map(ll));
    trackLine.setLatLngs(h.track.map(ll));
    var pos = h.lastPosition;
    var cls = 'pos-marker' + (h.alert && !h.finishedAt ? ' alert' : '') + (h.finishedAt ? ' done' : '');
    var icon = L.divIcon({ className: cls, html: '<span class="ring"></span><span class="core"></span>', iconSize: [20, 20] });
    if (pos) {
      if (!posMarker) posMarker = L.marker(ll(pos), { icon: icon, keyboard: false, zIndexOffset: 1000 }).addTo(map);
      else posMarker.setLatLng(ll(pos)).setIcon(icon);
    }
    var start = h.route[0] || h.track[0];
    if (start && !startMarker) {
      startMarker = L.marker(ll(start), { icon: L.divIcon({ className: 'start-marker', iconSize: [14, 14] }), keyboard: false, title: 'Départ' }).addTo(map);
    }
    if (firstFit) {
      var pts = h.route.concat(h.track).map(ll);
      if (pos) pts.push(ll(pos));
      if (pts.length > 1) { map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 15 }); firstFit = false; }
      else if (pts.length === 1) { map.setView(pts[0], 14); firstFit = false; }
    }
  }

  // ---------- Statut ----------
  function alertTitle(kind, name) {
    if (kind === 'sos') return 'SOS : ' + name + ' demande de l’aide';
    if (kind === 'no_response') return name + ' ne répond pas';
    return name + ' n’est pas de retour à l’heure prévue';
  }

  function renderStatus(data) {
    var h = data.hike, name = data.hiker.displayName, box = $('status');
    var last = h.lastSeenAt, pos = h.lastPosition;
    var lastText = last ? 'Dernière position reçue à ' + fmtTime(last) + ' (' + fmtAgo(last) + ').' : 'Aucune position reçue pour l’instant.';
    box.textContent = '';
    box.className = 'status';

    if (h.finishedAt) {
      box.classList.add('ok');
      box.append(el('p', 'title', name + ' est de retour'), el('p', 'sub', 'Rando terminée à ' + fmtTime(h.finishedAt) + '. Tout va bien.'));
    } else if (h.alert) {
      box.classList.add('alert');
      box.append(
        el('p', 'title', alertTitle(h.alert.kind, name)),
        el('p', 'sub', (h.alert.at ? 'Alerte depuis ' + fmtTime(h.alert.at) + '. ' : '') + lastText),
        el('p', 'sub', 'Essaie d’abord de l’appeler. Si tu n’arrives pas à la joindre et que tu t’inquiètes, appelle le 112 et donne sa dernière position.')
      );
      var actions = el('div', 'actions');
      var call = el('a', 'call', 'Appeler le 112');
      call.href = 'tel:112';
      actions.append(call);
      if (pos) {
        var go = el('a', 'ghost', 'Itinéraire');
        go.href = 'https://www.google.com/maps/dir/?api=1&destination=' + pos.latitude + ',' + pos.longitude;
        go.target = '_blank';
        go.rel = 'noopener';
        var copy = el('button', 'ghost', 'Copier sa position');
        copy.type = 'button';
        copy.addEventListener('click', function () {
          var txt = pos.latitude.toFixed(5) + ', ' + pos.longitude.toFixed(5);
          (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(
            function () { copy.textContent = 'Copié : ' + txt; },
            function () { copy.textContent = txt; }
          );
        });
        actions.append(go, copy);
      }
      box.append(actions);
    } else if (h.pauseUntil && h.pauseUntil > nowServer()) {
      box.classList.add('pause');
      box.append(el('p', 'title', 'En pause jusqu’à ' + fmtTime(h.pauseUntil)), el('p', 'sub', lastText));
    } else {
      box.append(el('p', 'title', 'En rando'), el('p', 'sub', last ? 'Dernière position ' + fmtAgo(last) + ' (' + fmtTime(last) + ').' : 'En attente de la première position…'));
      if (last && nowServer() - last > 30 * 60000) {
        box.append(el('p', 'sub', 'Pas de nouvelle position depuis un moment : en montagne, c’est souvent juste le réseau. Balise préviendra si quelque chose ne va pas.'));
      }
    }
  }

  function renderStats(h) {
    var dl = $('stats');
    dl.textContent = '';
    function stat(label, value, warn) {
      var d = el('div');
      d.append(el('dt', null, label), el('dd', warn ? 'warn' : null, value));
      dl.append(d);
    }
    var walked = 0;
    for (var i = 1; i < h.track.length; i++) walked += distM(h.track[i - 1], h.track[i]);
    stat('Départ', fmtTime(h.startedAt));
    stat('Retour au plus tard', fmtTime(h.deadline), !h.finishedAt && h.deadline < nowServer());
    stat('Distance parcourue', km(walked));
    stat('Batterie', h.battery != null ? Math.round(h.battery * 100) + ' %' : '—', h.battery != null && h.battery < 0.2);
    if (h.lastPosition && h.lastPosition.altitude != null) stat('Altitude', Math.round(h.lastPosition.altitude).toLocaleString('fr-FR') + ' m');
  }

  function renderTimeline(h) {
    var ol = $('timeline');
    ol.textContent = '';
    if (!h.events.length) { ol.append(el('li', 'empty', 'Rien pour l’instant.')); return; }
    h.events.slice().reverse().forEach(function (e) {
      var li = el('li', ALERT_KINDS[e.kind] ? 'alert' : GOOD_KINDS[e.kind] ? 'good' : null);
      var t = el('time', null, fmtTime(e.t));
      t.dateTime = new Date(e.t).toISOString();
      li.append(t, el('span', 'dot'), el('span', null, e.label));
      ol.append(li);
    });
  }

  // ---------- Son en cas d'alerte (page ouverte) ----------
  function ring() {
    if (!$('sound').checked) return;
    try { navigator.vibrate && navigator.vibrate([500, 250, 500, 250, 500]); } catch (e) { /* pas de vibreur */ }
    if (!audio) return;
    var t = audio.currentTime;
    for (var i = 0; i < 3; i++) {
      var o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t + i * 0.6);
      g.gain.exponentialRampToValueAtTime(0.4, t + i * 0.6 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.6 + 0.4);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.6);
      o.stop(t + i * 0.6 + 0.45);
    }
  }
  $('sound').addEventListener('change', function () {
    if (this.checked && !audio) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audio = new Ctx();
    }
    if (this.checked && audio && audio.state === 'suspended') audio.resume();
  });

  // ---------- Notifications du navigateur (même page fermée) ----------
  var PUSH_OK = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
  var IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var PUSH_FLAG = 'balise-push-' + token;
  var pushOn = false, pushChecked = false, pushBusy = false;
  var PUSH_DEFAULT = 'Une notification si quelque chose ne va pas, et une autre au retour, même quand cette page est fermée.';

  function flag(v) {
    try { if (v === undefined) return localStorage.getItem(PUSH_FLAG) === '1'; if (v) localStorage.setItem(PUSH_FLAG, '1'); else localStorage.removeItem(PUSH_FLAG); } catch (e) { /* stockage indisponible */ }
    return false;
  }
  function b64ToBytes(b64) {
    var pad = '='.repeat((4 - (b64.length % 4)) % 4);
    var raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function sameKey(sub, key) {
    try {
      var a = new Uint8Array(sub.options.applicationServerKey), b = b64ToBytes(key);
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
      return true;
    } catch (e) { return true; }
  }
  function pushMsg(text, cls) {
    var m = $('pushMsg');
    m.className = 'form-msg' + (cls ? ' ' + cls : '');
    m.textContent = text;
  }

  function renderPush(data) {
    var card = $('pushCard'), btn = $('pushBtn'), text = $('pushText');
    if (!data.webPushKey || data.hike.finishedAt) { card.hidden = true; return; }
    if (!PUSH_OK) {
      // Sur iPhone, les notifications d'un site ne marchent qu'une fois la page ajoutée à l'écran d'accueil.
      card.hidden = !IOS;
      text.textContent = 'Sur iPhone : touche le bouton Partager de Safari, puis « Sur l’écran d’accueil ». Ouvre ensuite Balise depuis ton écran d’accueil et active les notifications ici.';
      btn.hidden = true;
      return;
    }
    card.hidden = false;
    if (Notification.permission === 'denied') {
      text.textContent = 'Les notifications sont bloquées pour ce site. Autorise-les dans les réglages du navigateur, puis recharge la page.';
      btn.hidden = true;
      return;
    }
    if (!pushChecked) {
      pushChecked = true;
      navigator.serviceWorker.getRegistration('/suivi/').then(function (reg) {
        return reg ? reg.pushManager.getSubscription() : null;
      }).then(function (sub) {
        pushOn = !!sub && flag();
        if (lastData) renderPush(lastData);
      }).catch(function () { /* pas grave */ });
    }
    btn.hidden = false;
    btn.disabled = pushBusy;
    btn.textContent = pushOn ? 'Désactiver les notifications' : 'Activer les notifications';
    btn.classList.toggle('off', pushOn);
    text.textContent = pushOn ? 'Activées sur ce téléphone. ' + PUSH_DEFAULT : PUSH_DEFAULT;
  }

  function enablePush(key) {
    return Notification.requestPermission()
      .then(function (perm) {
        if (perm !== 'granted') throw new Error('refus');
        return navigator.serviceWorker.register('/suivi/sw.js', { scope: '/suivi/' });
      })
      .then(function () { return navigator.serviceWorker.ready; })
      .then(function (reg) {
        return reg.pushManager.getSubscription()
          .then(function (sub) {
            if (sub && !sameKey(sub, key)) return sub.unsubscribe().then(function () { return null; });
            return sub;
          })
          .then(function (sub) { return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }); });
      })
      .then(function (sub) {
        return fetch(API + '/v1/share/' + encodeURIComponent(token) + '/push', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(sub.toJSON()),
        }).then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (j) {
            if (!res.ok) throw new Error(j.message || 'serveur');
          });
        });
      });
  }

  function disablePush() {
    return navigator.serviceWorker.getRegistration('/suivi/')
      .then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; })
      .then(function (sub) {
        if (!sub) return;
        return fetch(API + '/v1/share/' + encodeURIComponent(token) + '/push/stop', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
      });
  }

  $('pushBtn').addEventListener('click', function () {
    if (!lastData || !lastData.webPushKey || pushBusy) return;
    pushBusy = true;
    pushMsg('');
    renderPush(lastData);
    var wasOn = pushOn;
    (wasOn ? disablePush() : enablePush(lastData.webPushKey))
      .then(function () {
        pushOn = !wasOn;
        flag(pushOn);
        pushMsg(pushOn ? 'C’est activé : une notification de test vient d’arriver sur ce téléphone.' : 'Notifications désactivées pour cette rando.', 'ok');
      })
      .catch(function (e) {
        var why = 'Impossible d’activer les notifications sur ce navigateur. L’e-mail reste possible.';
        if (e && e.message === 'refus') why = 'Tu as refusé les notifications pour ce site.';
        else if (e && e.name === 'Error' && e.message && e.message !== 'serveur') why = e.message; // message du serveur
        pushMsg(why, 'err');
      })
      .then(function () { pushBusy = false; if (lastData) renderPush(lastData); });
  });

  // ---------- Rendu ----------
  function render(data) {
    var h = data.hike, name = data.hiker.displayName;
    $('ended').hidden = true;
    $('app').hidden = false;
    if (!map) setupMap();
    $('who').textContent = name;
    $('hikeName').textContent = h.name;
    var alertKey = h.alert && !h.finishedAt ? h.alert.kind + '-' + h.alert.at : null;
    document.title = alertKey ? '⚠ ' + alertTitle(h.alert.kind, name) + ' — Balise' : name + ' · Suivi en direct — Balise';
    if (alertKey && alertKey !== lastAlertKey) ring();
    lastAlertKey = alertKey;
    renderStatus(data);
    renderStats(h);
    renderTimeline(h);
    $('alertsCard').hidden = !(data.emailAlerts && !h.finishedAt);
    renderPush(data);
    renderMap(h);
  }

  function schedule() {
    clearTimeout(timer);
    if (!expired) timer = setTimeout(load, document.hidden ? 60000 : 15000);
  }

  function load() {
    return fetch(API + '/v1/share/' + encodeURIComponent(token), { cache: 'no-store' })
      .then(function (res) {
        if (res.status === 404) { showEnded(); return; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json().then(function (data) {
          skew = data.now - Date.now();
          lastData = data;
          render(data);
          setLive(true);
        });
      })
      .catch(function () { setLive(false); })
      .then(schedule);
  }

  // ---------- Inscription aux alertes par e-mail ----------
  $('watchForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = this, msg = $('watchMsg'), btn = form.querySelector('button');
    var email = form.email.value.trim();
    msg.className = 'form-msg';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { msg.textContent = 'Cette adresse e-mail ne semble pas valide.'; msg.classList.add('err'); return; }
    btn.disabled = true;
    fetch(API + '/v1/share/' + encodeURIComponent(token) + '/watch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email, website: form.website.value }),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (res.ok) {
            msg.textContent = 'Presque fini : ouvre l’e-mail envoyé à ' + email + ' et confirme.';
            msg.classList.add('ok');
            form.reset();
          } else {
            msg.textContent = j.message || 'Impossible pour l’instant, réessaie dans un moment.';
            msg.classList.add('err');
          }
        });
      })
      .catch(function () { msg.textContent = 'Pas de connexion, réessaie.'; msg.classList.add('err'); })
      .then(function () { btn.disabled = false; });
  });

  $('recenter').addEventListener('click', function () {
    var pos = lastData && lastData.hike.lastPosition;
    if (map && pos) map.setView(ll(pos), Math.max(map.getZoom(), 14));
  });

  document.addEventListener('visibilitychange', function () { if (!document.hidden && !expired) load(); });
  window.addEventListener('hashchange', function () { location.reload(); });
  // Rafraîchit les « il y a 5 min » entre deux chargements.
  setInterval(function () { if (lastData && !expired) { renderStatus(lastData); } }, 30000);

  if (!/^[\w-]{16,64}$/.test(token)) showEnded();
  else load();
})();
