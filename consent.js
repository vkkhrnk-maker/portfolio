/* Cookie consent, and the mode Clarity runs in.

   The site's own counter (Cloudflare) is cookieless: it counts everyone
   without asking and needs no permission. Clarity records how a page is
   actually used. It has two modes. Without an answer it runs in its
   no-consent mode: no cookies, a fresh id on every page view, so the pages
   of one visit cannot be joined into one recording. With consent it keeps
   a cookie and follows the visit from page to page. Clarity therefore starts
   on the first page either way, and this plate asks for the cookies that
   join the pages (19 Dec 2026; before that nothing ran until a yes).

   The build injects window.__clarityId, and only into the published site.
   Pages opened from disk have no id, so no plate appears and no session
   is recorded while the site is being worked on — the same reason the
   Cloudflare beacon is injected at build time rather than kept in source. */
(function () {
  var id = window.__clarityId;
  if (!id) return;

  var KEY = 'consent';
  var ru = (document.documentElement.lang || '').toLowerCase().indexOf('ru') === 0;

  /* One line, in the first person like the rest of the site: the plate
     names what the cookies are for and nothing else. */
  var TEXT = ru ? {
    body: 'Куки помогают мне понять, как вы смотрите мои работы',
    yes: 'Разрешить',
    no: 'Не надо',
    link: 'Куки'
  } : {
    body: 'Cookies help me understand how you explore my work',
    yes: 'Allow',
    no: 'No thanks',
    link: 'Cookies'
  };

  var saved = read();
  startClarity(saved === 'granted');
  addFooterLink();
  if (!saved) showAfterFirstScroll();

  /* localStorage throws outright in some privacy modes, so every touch is
     wrapped. A visitor whose browser refuses to remember the answer is
     asked again next time — annoying, but the alternative is keeping a
     cookie for someone who never agreed. */
  function read() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }

  function write(value) {
    try { localStorage.setItem(KEY, value); } catch (e) {}
  }

  /* Once per page. The consent call goes in right behind the tag, before
     it has loaded: the snippet queues calls until then, so Clarity knows the
     answer before it could set a cookie. */
  var clarityStarted = false;
  function startClarity(granted) {
    if (clarityStarted) return;
    clarityStarted = true;
    (function (c, l, a, r, i, t, y) {
      c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
      t = l.createElement(r); t.async = 1;
      t.src = 'https://www.clarity.ms/tag/' + i;
      y = l.getElementsByTagName(r)[0];
      y.parentNode.insertBefore(t, y);
    })(window, document, 'clarity', 'script', id);
    tellConsent(granted);

    /* Clarity takes its referrer from the page it starts on. visit-source.js
       keeps where the visit began; it goes in as the "source" tag, which the
       dashboard can filter by. */
    try {
      var source = sessionStorage.getItem('visit-source');
      if (source) window.clarity('set', 'source', source);
    } catch (e) {}
  }

  function tellConsent(granted) {
    window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: granted ? 'granted' : 'denied' });
  }

  /* The plate waits for the first scroll. Pinned to the foot of the screen,
     it used to open over the name on the homepage cover and over the first
     lines of every case; once the visitor has moved half a screen down they
     have seen what they came for, and the plate lands under content they
     have already read. A page restored mid-scroll is already past, so it
     asks at once. Nothing is lost by waiting: Clarity runs without cookies
     meanwhile. */
  function showAfterFirstScroll() {
    if (past()) { showBanner(); return; }
    window.addEventListener('scroll', onScroll, { passive: true });

    function onScroll() {
      if (!past()) return;
      window.removeEventListener('scroll', onScroll);
      if (!read() && !document.querySelector('.consent')) showBanner();
    }

    function past() {
      return (window.scrollY || window.pageYOffset || 0) > window.innerHeight / 2;
    }
  }

  function showBanner() {
    var box = document.createElement('div');
    box.className = 'consent';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', ru ? 'Согласие на куки' : 'Cookie consent');

    var text = document.createElement('p');
    text.className = 'consent__text';
    text.textContent = TEXT.body;

    var row = document.createElement('div');
    row.className = 'consent__row';
    row.appendChild(button(TEXT.yes, 'btn btn--dark', 'granted'));
    row.appendChild(button(TEXT.no, 'btn btn--light', 'denied'));

    box.appendChild(text);
    box.appendChild(row);
    document.body.appendChild(box);
    return box;

    function button(label, className, choice) {
      var el = document.createElement('button');
      el.type = 'button';
      el.className = className;
      el.textContent = label;
      el.addEventListener('click', function () { decide(choice, box); });
      return el;
    }
  }

  function decide(choice, box) {
    var had = read();
    write(choice);
    if (box) box.remove();

    /* A first answer is passed to the running tag: on a yes Clarity sets
       its cookie and follows the visit from here. Changing an earlier
       answer needs the page rebuilt, not patched: going from yes to no
       drops the cookies and reloads, so the page starts over in the
       no-consent mode; going from no to yes reloads so the visit is joined
       from a clean page. */
    if (had && had !== choice) {
      if (choice === 'denied') forgetClarityCookies();
      location.reload();
      return;
    }
    if (!had) tellConsent(choice === 'granted');
  }

  /* Clarity writes _clck/_clsk on the parent domain (.victoriakukharenko.com),
     and a cookie only goes when it is expired with the domain it was set
     with. Expiring host-only, as this used to, left them in place after a
     "no". So each name is expired every way it can have been written. */
  function forgetClarityCookies() {
    var host = location.hostname.replace(/^www\./, '');
    var scopes = ['', '; domain=' + host, '; domain=.' + host];
    var names = document.cookie.split(';');
    for (var i = 0; i < names.length; i++) {
      var name = names[i].split('=')[0].trim();
      if (name.indexOf('_cl') !== 0) continue;
      for (var j = 0; j < scopes.length; j++) {
        document.cookie = name + '=; max-age=0; path=/' + scopes[j];
      }
    }
  }

  /* The answer has to be changeable, or it is not consent. The control is
     the footer's right end, the year its left one: a two-end row on purpose.
     It is there before the first answer too, so the corner is never empty;
     with the plate already open, it moves focus to the plate. */
  function addFooterLink() {
    var row = document.querySelector('.footer__row');
    if (!row || row.querySelector('.consent__link')) return;

    var cell = document.createElement('p');
    cell.className = 'footer__cookies';

    var link = document.createElement('button');
    link.type = 'button';
    link.className = 'consent__link';
    link.textContent = TEXT.link;
    link.addEventListener('click', function () {
      var box = document.querySelector('.consent') || showBanner();
      box.querySelector('button').focus();
    });

    cell.appendChild(link);
    row.appendChild(cell);
  }
})();
