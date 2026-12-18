// Liste d'attente : envoie l'adresse au serveur de Balise.
(function () {
  var API = 'https://api.baliserando.fr/v1/waitlist';

  // Lien Instagram : renseigne l'adresse du compte ici, le bouton apparaît alors sur la page.
  var INSTAGRAM = '';
  if (INSTAGRAM) {
    var link = document.getElementById('insta-link');
    if (link) {
      link.href = INSTAGRAM;
      link.parentNode.hidden = false;
    }
  }

  var forms = document.querySelectorAll('form.waitlist');
  Array.prototype.forEach.call(forms, function (form) {
    var input = form.querySelector('input[type=email]');
    var trap = form.querySelector('input[name=website]');
    var button = form.querySelector('button');
    var msg = form.querySelector('.msg');

    function say(text, kind) {
      msg.textContent = text;
      msg.className = 'msg ' + (kind || '');
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = (input.value || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        say('Cette adresse e-mail ne semble pas valide.', 'err');
        input.focus();
        return;
      }
      button.disabled = true;
      button.textContent = 'Envoi…';
      say('');
      fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email, website: trap ? trap.value : '' })
      })
        .then(function (res) {
          if (res.ok) {
            form.classList.add('done');
            say('C’est noté ! On te prévient dès que Balise est disponible.', 'ok');
            return;
          }
          if (res.status === 429) throw new Error('Trop d’essais d’un coup. Réessaie dans quelques minutes.');
          return res.json().then(
            function (j) { throw new Error((j && j.message) || 'Une erreur est survenue. Réessaie un peu plus tard.'); },
            function () { throw new Error('Une erreur est survenue. Réessaie un peu plus tard.'); }
          );
        })
        .catch(function (err) {
          var text = err && err.message && err.message !== 'Failed to fetch' && err.message.indexOf('NetworkError') < 0
            ? err.message
            : 'Impossible de joindre le serveur. Vérifie ta connexion et réessaie.';
          say(text, 'err');
        })
        .then(function () {
          button.disabled = false;
          button.textContent = 'M’inscrire';
        });
    });
  });
})();
