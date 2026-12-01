/* =========================================================================
   TALISMAN — interactions
   Progressive enhancement: every feature degrades to working HTML.
   No dependencies. Ships as one file for easy wp_enqueue_script().
   ========================================================================= */
(function () {
  'use strict';

  // Tells the inline head script the enhancement layer booted, so it leaves .js on.
  window.__talismanReady = true;

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = window.matchMedia('(pointer: fine)').matches;
  var $  = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };

  /* ---- rAF-batched scroll bus -------------------------------------------- */
  var scrollFns = [], ticking = false;
  function onScroll(fn) { scrollFns.push(fn); fn(window.scrollY); }
  window.addEventListener('scroll', function () {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      var y = window.scrollY;
      for (var i = 0; i < scrollFns.length; i++) scrollFns[i](y);
      ticking = false;
    });
  }, { passive: true });

  /* ---- 1. Floating nav: transparent over dark hero, solid after ---------- */
  (function nav() {
    var el = $('.nav');
    if (!el || el.classList.contains('nav--light')) return;
    var trigger = function () {
      var hero = $('.bhero, .hero, .pagehead');
      return hero ? Math.max(hero.offsetHeight - 120, 80) : 80;
    };
    var point = trigger();
    window.addEventListener('resize', function () { point = trigger(); });
    onScroll(function (y) { el.classList.toggle('is-solid', y > point); });
  })();

  /* ---- 2. Mobile sheet ---------------------------------------------------- */
  (function sheet() {
    var toggle = $('.nav__toggle'), panel = $('.nav-sheet');
    if (!toggle || !panel) return;
    var lastFocus = null;

    function open() {
      lastFocus = document.activeElement;
      panel.classList.add('is-open');
      toggle.setAttribute('aria-expanded', 'true');
      document.body.classList.add('is-locked');
      $$('.nav-sheet__link', panel).forEach(function (a, i) {
        a.style.animationDelay = (0.06 + i * 0.05) + 's';
      });
      var first = $('.nav-sheet__close', panel);
      if (first) first.focus();
    }
    function close() {
      panel.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('is-locked');
      if (lastFocus) lastFocus.focus();
    }
    toggle.addEventListener('click', function () {
      panel.classList.contains('is-open') ? close() : open();
    });
    var closeBtn = $('.nav-sheet__close', panel);
    if (closeBtn) closeBtn.addEventListener('click', close);
    $$('a', panel).forEach(function (a) { a.addEventListener('click', close); });

    document.addEventListener('keydown', function (e) {
      if (!panel.classList.contains('is-open')) return;
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      // Focus trap
      var f = $$('a[href], button', panel).filter(function (n) { return n.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    // Sheet is desktop-irrelevant — shut it if the viewport grows
    window.addEventListener('resize', function () {
      if (window.innerWidth > 1080 && panel.classList.contains('is-open')) close();
    });
  })();

  /* ---- 3. Scroll reveals -------------------------------------------------- */
  (function reveals() {
    var els = $$('[data-reveal]');
    if (!els.length) return;
    if (reduced || !('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('is-in'); });
      return;
    }
    // Anything already on screen at load reveals immediately — no blank fold.
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        var group = e.target.parentElement;
        var sibs = group ? $$('[data-reveal]', group) : [];
        var i = sibs.indexOf(e.target);
        e.target.style.transitionDelay = (i > 0 && i < 8 ? i * 0.07 : 0) + 's';
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });

    function sweep() {
      var vh = window.innerHeight;
      els.forEach(function (el) {
        if (el.classList.contains('is-in')) return;
        var r = el.getBoundingClientRect();
        if (r.top < vh * 0.9 && r.bottom > 0) {
          el.classList.add('is-in');
          io.unobserve(el);
        }
      });
    }

    els.forEach(function (el) {
      if (el.getBoundingClientRect().top < window.innerHeight * 0.9) el.classList.add('is-in');
      else io.observe(el);
    });

    /* Deep links (#visit, #enquire) scroll the page after this script has already
       decided what was on screen, so the target section can land still hidden.
       Re-sweep once the browser has settled, and again on any hash change. */
    window.addEventListener('load', sweep);
    window.addEventListener('hashchange', function () { setTimeout(sweep, 60); });
    if (location.hash) setTimeout(sweep, 120);
  })();

  /* ---- 4. Parallax (hero + bands) ---------------------------------------- */
  (function parallax() {
    if (reduced) return;
    var hero = $('[data-parallax="hero"]');
    var bands = $$('[data-parallax="band"]');
    if (!hero && !bands.length) return;
    onScroll(function (y) {
      if (hero && y < window.innerHeight * 1.3) {
        hero.style.transform = 'translate3d(0,' + (y * 0.26) + 'px,0)';
      }
      var vh = window.innerHeight;
      bands.forEach(function (img) {
        var r = img.parentElement.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh) return;
        var p = (r.top + r.height / 2 - vh / 2) / vh;
        img.style.transform = 'translate3d(0,' + (p * -64) + 'px,0)';
      });
    });
  })();

  /* ---- 5. Pointer tilt on figures (desktop only) ------------------------- */
  (function tilt() {
    if (reduced || !fine) return;
    $$('[data-tilt]').forEach(function (el) {
      el.addEventListener('mousemove', function (ev) {
        var r = el.getBoundingClientRect();
        var x = (ev.clientX - r.left) / r.width - 0.5;
        var y = (ev.clientY - r.top) / r.height - 0.5;
        el.style.transform = 'perspective(900px) rotateY(' + (x * 4.5) + 'deg) rotateX(' + (y * -4.5) + 'deg)';
      });
      el.addEventListener('mouseleave', function () {
        el.style.transform = 'perspective(900px) rotateY(0) rotateX(0)';
      });
    });
  })();

  /* ---- 6. Menu scrollspy -------------------------------------------------- */
  (function scrollspy() {
    var links = $$('.menu-nav__link');
    if (!links.length || !('IntersectionObserver' in window)) return;
    var sections = links.map(function (a) { return $(a.getAttribute('href')); }).filter(Boolean);
    if (!sections.length) return;

    function setActive(id) {
      links.forEach(function (a) {
        var on = a.getAttribute('href') === '#' + id;
        a.classList.toggle('is-active', on);
        if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      });
    }
    var spy = new IntersectionObserver(function (entries) {
      var visible = entries.filter(function (e) { return e.isIntersecting; })
        .sort(function (a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; });
      if (visible.length) setActive(visible[0].target.id);
    }, { rootMargin: '-30% 0px -55% 0px', threshold: 0 });
    sections.forEach(function (s) { spy.observe(s); });
    setActive(sections[0].id);
  })();

  /* ---- 7. Forms: inline validation, no silent failures ------------------- */
  (function forms() {
    var patterns = {
      email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
      tel: /^[+()\d][\d\s\-().]{6,}$/
    };

    function validate(input) {
      var field = input.closest('.field');
      if (!field) return true;
      var errEl = $('.field__error', field);
      var v = input.value.trim();
      var msg = '';

      if (input.required && !v) {
        msg = (input.dataset.label || 'This field') + ' is required.';
      } else if (v && input.type === 'email' && !patterns.email.test(v)) {
        msg = 'Please enter a valid email, e.g. name@example.com';
      } else if (v && input._iti && window.intlTelInput.utils && !input._iti.isValidNumber()) {
        msg = 'Please check the number for ' + ((input._iti.getSelectedCountryData() || {}).name || 'the chosen country') + '.';
      } else if (v && input.type === 'tel' && !patterns.tel.test(v)) {
        msg = 'Please enter a reachable phone number, e.g. +254 7XX XXX XXX';
      } else if (v && input.type === 'date') {
        var d = v.split('-').map(Number), day = new Date(d[0], d[1] - 1, d[2]);
        var today = new Date(); today.setHours(0, 0, 0, 0);
        var closed = (input.dataset.closedDays || '').split(',').filter(Boolean).map(Number);
        if (isNaN(day)) msg = 'Please choose a date.';
        else if (day < today) msg = 'Please choose a date from today onwards.';
        else if (closed.indexOf(day.getDay()) !== -1) msg = input.dataset.closedMessage || 'We are closed that day. Please choose another date.';
      } else if (v && input.type === 'number') {
        var n = Number(v), min = Number(input.min || -Infinity), max = Number(input.max || Infinity);
        if (isNaN(n) || n < min || n > max) msg = 'Please enter a number between ' + input.min + ' and ' + input.max + '.';
      }

      field.classList.toggle('has-error', !!msg);
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (errEl) errEl.lastElementChild.textContent = msg;
      return !msg;
    }

    $$('form[data-validate]').forEach(function (form) {
      var inputs = $$('.field__input', form);
      var status = $('.form__status', form);

      // Phone: country picker with flag and dial code, Kenya first. The full
      // international number goes in a hidden field on submit.
      if (window.intlTelInput) {
        form.querySelectorAll('input[data-intl-tel]').forEach(function (input) {
          input._iti = window.intlTelInput(input, {
            initialCountry: 'ke',
            separateDialCode: true,
            countryOrder: ['ke', 'ug', 'tz', 'rw', 'gb', 'us'],
            strictMode: true,
            autoPlaceholder: 'aggressive',
            loadUtils: function () { return import('/assets/vendor/intl-tel-input/js/utils.js'); }
          });
          var full = document.createElement('input');
          full.type = 'hidden'; full.name = (input.name || 'phone') + '_full';
          input.insertAdjacentElement('afterend', full);
          input._itiFull = full;
          input.addEventListener('countrychange', function () {
            if (input.value.trim()) validate(input);
          });
        });
      }

      // Dates: nothing in the past; closed days (e.g. Mondays) are flagged on change.
      form.querySelectorAll('input[type="date"]').forEach(function (input) {
        var t = new Date(), pad = function (n) { return (n < 10 ? '0' : '') + n; };
        input.min = t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
        input.addEventListener('change', function () { validate(input); });
      });

      // Validate on blur, not on keystroke; re-validate live once a field is dirty.
      inputs.forEach(function (input) {
        input.addEventListener('blur', function () { validate(input); });
        input.addEventListener('input', function () {
          if (input.closest('.field').classList.contains('has-error')) validate(input);
        });
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var bad = inputs.filter(function (i) { return !validate(i); });
        if (bad.length) {
          bad[0].focus();
          bad[0].scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
          return;
        }
        inputs.forEach(function (i) { if (i._itiFull) i._itiFull.value = i._iti.getNumber(); });
        var btn = $('button[type="submit"]', form);
        var label = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.style.opacity = '.55'; btn.textContent = 'Sending…'; }

        // Save the table request, then go to the thank-you page.
        var data = {};
        new FormData(form).forEach(function (v, k) { data[k] = v; });
        if (data.phone_full) data.phone = data.phone_full;
        data.marketing = !!form.querySelector('input[name="marketing"]:checked');
        data.page = location.pathname;
        fetch('/api/book', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
          .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function () { done(); })
          .catch(function () {
            if (btn) { btn.disabled = false; btn.style.opacity = ''; btn.textContent = label; }
            if (status) {
              var tel = document.querySelector('a[href^="tel:"]');
              status.querySelector('[data-status-text]').textContent = 'We could not send that just now. Please try again, or call us' + (tel ? ' on ' + tel.textContent.trim() : '') + '.';
              status.classList.add('is-visible', 'is-error');
            }
          });
        function done() {
          if (form.dataset.redirect) { window.location.href = form.dataset.redirect; return; }
          if (status) {
            status.querySelector('[data-status-text]').textContent = form.dataset.success ||
              'Asante. We have your details and a member of our team will call you back shortly.';
            status.classList.add('is-visible');
          }
          form.reset();
          inputs.forEach(function (i) {
            i.closest('.field').classList.remove('has-error');
            i.removeAttribute('aria-invalid');
          });
          if (btn) { btn.disabled = false; btn.style.opacity = ''; btn.textContent = label; }
        }
      });
    });
  })();

  /* ---- 8. In-page menu viewer (PDF) --------------------------------------- */
  (function menuViewer() {
    var viewer = $('[data-viewer]');
    if (!viewer) return;

    var pages    = $('[data-viewer-pages]', viewer);
    var tabs     = $$('.viewer__tab', viewer);
    var stage    = $('.viewer__stage', viewer);
    var openBtns = $$('[data-menu-open]');
    var closeBtn = $('[data-menu-close]', viewer);
    if (!pages || !tabs.length) return;

    /* Menus open as the PDF itself, drawn page by page by the menu reader
       (assets/js/menu-reader.mjs) with zoom and search, so it behaves the same
       on phones that refuse inline PDFs. If the reader cannot load, the menu
       falls back to page pictures (when there are any) or a link to the PDF. */
    var reader = null, shownTab = null, ticket = 0;
    function loadReader() { return reader || (reader = import('/assets/js/menu-reader.mjs?v=20261201m')); }
    function closeReader() { if (reader) reader.then(function (m) { m.close(); }, function () {}); }

    function select(tab) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
      });
      if (stage) stage.setAttribute('aria-labelledby', tab.id);
      if (!viewer.hidden) show(tab); // drawn on open otherwise: it needs its size
    }
    function show(tab) {
      if (shownTab === tab) return;
      shownTab = tab;
      var mine = ++ticket;
      var pdf = tab.dataset.pdf;
      if (pdf && 'IntersectionObserver' in window && 'ResizeObserver' in window) {
        pages.hidden = true;
        loadReader().then(function (m) {
          if (mine !== ticket) return;
          return m.show(stage, new URL(pdf, location.href).pathname, tab.dataset.title || 'Talisman menu');
        }).catch(function () {
          if (mine !== ticket) return;
          reader = null;
          pictures(tab);
        });
        return;
      }
      pictures(tab);
    }
    function pictures(tab) {
      closeReader();
      pages.hidden = false;
      var src = tab.dataset.pdf;
      var title = tab.dataset.title || 'Talisman menu';
      var list = (tab.dataset.pages || '').split(',').filter(Boolean);
      pages.innerHTML = '';
      pages.setAttribute('data-count', list.length);
      if (!list.length && src) {
        var link = document.createElement('a');
        link.className = 'btn btn--primary viewer__open';
        link.href = src; link.target = '_blank'; link.rel = 'noopener';
        link.textContent = 'Open the ' + title.toLowerCase();
        pages.appendChild(link);
      }
      list.forEach(function (url, i) {
        var a = document.createElement('a');
        a.className = 'viewer__page';
        a.href = src; a.target = '_blank'; a.rel = 'noopener';
        a.setAttribute('aria-label', title + ', page ' + (i + 1) + ' of ' + list.length + '. Opens full size');
        var img = document.createElement('img');
        img.src = url; img.alt = ''; img.decoding = 'async';
        a.appendChild(img);
        pages.appendChild(a);
      });
      pages.scrollLeft = 0;
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () { select(tab); });
      // Roving focus, per the tablist pattern
      tab.addEventListener('keydown', function (e) {
        var i = tabs.indexOf(tab), next = null;
        if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
        else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
        else if (e.key === 'Home') next = tabs[0];
        else if (e.key === 'End') next = tabs[tabs.length - 1];
        if (!next) return;
        e.preventDefault();
        next.focus();
        select(next);
      });
    });

    var lastFocus = null;

    function open() {
      if (!viewer.hidden) return;
      lastFocus = document.activeElement;
      viewer.hidden = false;
      document.body.classList.add('is-locked');   // page must not scroll behind the dialog
      openBtns.forEach(function (b) { b.setAttribute('aria-expanded', 'true'); });
      show($('.viewer__tab[aria-selected="true"]', viewer) || tabs[0]);
      window.setTimeout(function () {
        var sel = $('.viewer__tab[aria-selected="true"]', viewer) || tabs[0];
        sel.focus({ preventScroll: true });
      }, 40);
    }
    function close() {
      if (viewer.hidden) return;
      viewer.hidden = true;
      document.body.classList.remove('is-locked');
      closeReader(); shownTab = null; ticket++;
      openBtns.forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    // Backdrop click and a focus trap, as any modal needs
    var backdrop = $('[data-viewer-backdrop]', viewer);
    if (backdrop) backdrop.addEventListener('click', close);
    viewer.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var f = $$('button:not([disabled]), a[href], input', viewer).filter(function (n) { return n.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    openBtns.forEach(function (b) { b.addEventListener('click', open); });
    if (closeBtn) closeBtn.addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !viewer.hidden) close();
    });

    // Deep links. #food and #beverages come from the nav dropdown and should
    // open the viewer already showing the right menu.
    var byHash = {
      '#menus': tabs[0], '#menu-viewer': tabs[0],
      '#food': $('#tab-main', viewer),
      '#beverages': $('#tab-wine', viewer) || $('#tab-bev', viewer),
      '#wine': $('#tab-wine', viewer),
      '#coffee': $('#tab-coffee', viewer),
      '#cocktails': $('#tab-bev', viewer),
      '#bar': $('#tab-bar', viewer)
    };

    /* Cards elsewhere on the page open the viewer already on their own tab. */
    $$('[data-menu-tab]').forEach(function (link) {
      link.addEventListener('click', function (e) {
        var tab = $('#' + link.getAttribute('data-menu-tab'), viewer);
        if (!tab) return;
        e.preventDefault();
        select(tab);
        if (viewer.hidden) open();
      });
    });
    function fromHash() {
      var tab = byHash[location.hash];
      if (!tab) return;
      select(tab);
      if (viewer.hidden) open();
    }
    fromHash();
    window.addEventListener('hashchange', fromHash);
  })();

  /* ---- 10. Nav dropdown --------------------------------------------------- */
  (function navDropdown() {
    var groups = $$('[data-nav-group]');
    if (!groups.length) return;

    groups.forEach(function (group) {
      var toggle = $('[data-nav-toggle]', group);
      var sub = $('[data-nav-sub]', group);
      if (!toggle || !sub) return;

      function open()  { group.classList.add('is-open');  toggle.setAttribute('aria-expanded', 'true'); }
      function close() { group.classList.remove('is-open'); toggle.setAttribute('aria-expanded', 'false'); }

      toggle.addEventListener('click', function (e) {
        e.stopPropagation();
        group.classList.contains('is-open') ? close() : open();
      });

      // Arrow-down from the trigger moves into the submenu
      toggle.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); open(); var f = $('a', sub); if (f) f.focus(); }
      });
      sub.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { close(); toggle.focus(); }
      });

      // CSS opens on hover/focus-within too; these keep ARIA in step with it
      group.addEventListener('mouseenter', function () { toggle.setAttribute('aria-expanded', 'true'); });
      group.addEventListener('mouseleave', function () { if (!group.classList.contains('is-open')) toggle.setAttribute('aria-expanded', 'false'); });

      document.addEventListener('click', function (e) { if (!group.contains(e.target)) close(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      $$('a', sub).forEach(function (a) { a.addEventListener('click', close); });
    });
  })();

  /* ---- 9. Numbered gallery carousel --------------------------------------- */
  (function gallery() {
    var root = $('[data-gallery]');
    if (!root) return;
    var track = $('[data-gallery-track]', root);
    var prev  = $('[data-gallery-prev]', root);
    var next  = $('[data-gallery-next]', root);
    var bar   = $('[data-gallery-bar]', root);
    if (!track) return;

    function page() {
      if (root.hasAttribute('data-gallery-auto')) return track.clientWidth * 0.8;
      // One "page" is however many items are currently visible
      var item = track.firstElementChild;
      if (!item) return track.clientWidth;
      var gap = parseFloat(getComputedStyle(track).columnGap || '0') || 0;
      var per = Math.max(1, Math.round(track.clientWidth / (item.offsetWidth + gap)));
      return per * (item.offsetWidth + gap);
    }

    // Self-moving strip: the items are repeated once so the drift can loop
    // without a jump. It pauses while hovered, touched or focused.
    var auto = root.hasAttribute('data-gallery-auto') && !reduced;
    var half = 0, pos = 0, paused = false, hold = 0, last = 0;
    // Each painting keeps its own shape, known before the file arrives.
    if (root.hasAttribute('data-gallery-auto')) {
      track.querySelectorAll('img').forEach(function (img) {
        var w = img.getAttribute('width'), h = img.getAttribute('height');
        if (w && h) img.style.aspectRatio = w + ' / ' + h;
      });
    }
    if (auto) {
      Array.prototype.slice.call(track.children).forEach(function (item) {
        var c = item.cloneNode(true);
        c.setAttribute('aria-hidden', 'true');
        track.appendChild(c);
      });
      var measure = function () { half = track.scrollWidth / 2; };
      window.addEventListener('load', measure);
      window.addEventListener('resize', measure);
      measure();
      var stop = function () { paused = true; };
      var start = function () { paused = false; pos = track.scrollLeft; };
      root.addEventListener('mouseenter', stop);
      root.addEventListener('mouseleave', start);
      root.addEventListener('focusin', stop);
      root.addEventListener('focusout', start);
      track.addEventListener('touchstart', function () { paused = true; }, { passive: true });
      track.addEventListener('touchend', function () { hold = performance.now() + 2500; paused = false; pos = track.scrollLeft; }, { passive: true });
      var tick = function (now) {
        var dt = last ? Math.min(now - last, 64) : 16;
        last = now;
        if (!paused && now > hold && half > track.clientWidth) {
          pos += dt * 0.04; // about 40px a second
          if (pos >= half) pos -= half;
          track.scrollLeft = pos;
        }
        window.requestAnimationFrame(tick);
      };
      window.requestAnimationFrame(tick);
    }

    function sync() {
      if (auto) {
        if (prev) prev.disabled = false;
        if (next) next.disabled = false;
        if (bar && half) {
          var vis = Math.min(track.clientWidth / half, 1);
          var prog = (track.scrollLeft % half) / half;
          bar.style.width = Math.max(vis * 100, 8) + '%';
          bar.style.transform = 'translateX(' + (prog / Math.max(vis, .0001)) * 100 + '%)';
        }
        return;
      }
      var max = track.scrollWidth - track.clientWidth;
      if (prev) prev.disabled = track.scrollLeft <= 2;
      if (next) next.disabled = track.scrollLeft >= max - 2;
      if (bar) {
        var visible = track.clientWidth / track.scrollWidth;
        var progress = max > 0 ? track.scrollLeft / max : 0;
        bar.style.width = Math.max(visible * 100, 8) + '%';
        bar.style.transform = 'translateX(' + (progress * ((1 / Math.max(visible, .0001)) - 1) * 100) + '%)';
      }
    }

    function go(dir) {
      if (auto) {
        hold = performance.now() + 900;
        var target = track.scrollLeft + dir * page();
        if (target < 0) { track.scrollLeft += half; target += half; }
        else if (target >= half) { track.scrollLeft -= half; target -= half; }
        track.scrollTo({ left: target, behavior: 'smooth' });
        window.setTimeout(function () { pos = track.scrollLeft; }, 900);
        return;
      }
      track.scrollBy({ left: dir * page(), behavior: reduced ? 'auto' : 'smooth' });
    }
    if (prev) prev.addEventListener('click', function () { go(-1); });
    if (next) next.addEventListener('click', function () { go(1); });
    track.addEventListener('scroll', function () {
      window.clearTimeout(track._t);
      track._t = window.setTimeout(sync, 60);
    }, { passive: true });
    window.addEventListener('resize', sync);
    sync();
  })();

  /* ---- 12. Location map (Home) ---------------------------------------------
     Light map tiles, warmed toward the brand paper in CSS, with a wine pin.
     If the map library fails to load, the "Open the map" link stays. */
  (function locationMap() {
    var el = document.getElementById('map');
    if (!el) return;
    var lat = parseFloat(el.dataset.lat), lng = parseFloat(el.dataset.lng);
    var place = 'https://www.google.com/maps/search/?api=1&query=' + lat + ',' + lng;
    var directions = 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng;

    /* Share location: the phone's own share sheet (WhatsApp, SMS…) when it
       has one, otherwise copy the map link. Works without the map library. */
    var shareBtn = $('[data-share-location]');
    var toast = $('[data-share-toast]');
    function say(msg) {
      if (!toast) return;
      toast.textContent = msg;
      window.clearTimeout(toast._t);
      toast._t = window.setTimeout(function () { toast.textContent = ''; }, 3200);
    }
    if (shareBtn) shareBtn.addEventListener('click', function () {
      var data = { title: 'The Talisman, Karen', text: 'The Talisman, Ngong Road, Karen, Nairobi', url: place };
      if (navigator.share) {
        navigator.share(data).catch(function () {});
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(place).then(function () { say('Map link copied'); },
          function () { window.open(place, '_blank', 'noopener'); });
      } else {
        window.open(place, '_blank', 'noopener');
      }
    });

    if (!window.L) return;
    // Fully interactive: drag, pinch and tap on phones. The wheel only zooms
    // once the map has been clicked, so the page still scrolls past it.
    var map = L.map(el, { scrollWheelZoom: false, zoomControl: true, attributionControl: true, tap: true })
      .setView([lat, lng], 15);
    map.on('click focus', function () { map.scrollWheelZoom.enable(); });
    map.on('mouseout blur', function () { map.scrollWheelZoom.disable(); });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    var pin = L.divIcon({
      className: 'map__pin',
      html: '<span class="map__pin-dot"></span><span class="map__pin-label">The Talisman</span>',
      iconSize: [22, 22], iconAnchor: [11, 11]
    });
    L.marker([lat, lng], { icon: pin, keyboard: false }).addTo(map)
      .bindPopup('<strong>The Talisman</strong><br>Ngong Road, Karen<br>' +
        '<a href="' + directions + '" target="_blank" rel="noopener">Get directions</a>',
        { className: 'map__popup', offset: [0, -6] });
    el.classList.add('is-ready');
  })();

  /* ---- 10b. Videos: play silently while on screen ---------------------------
     Videos autoplay muted with controls. Off screen they pause, to save data
     and battery. A video the guest paused or unmuted is left as they set it.
     With reduced motion asked for, nothing starts on its own. */
  (function () {
    var vids = $$('video[autoplay]');
    if (!vids.length) return;
    vids.forEach(function (v) {
      v.muted = true; // some browsers only honour the property, not the attribute
      v.addEventListener('pause', function () { if (!v.__auto) v.__user = true; v.__auto = false; });
      v.addEventListener('volumechange', function () { if (!v.muted) v.__user = true; });
    });
    if (reduced) { vids.forEach(function (v) { v.removeAttribute('autoplay'); v.__auto = true; v.pause(); }); return; }
    if (!('IntersectionObserver' in window)) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var v = e.target;
        if (v.__user) return;
        if (e.isIntersecting) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
        else if (!v.paused) { v.__auto = true; v.pause(); }
      });
    }, { threshold: 0.15 });
    vids.forEach(function (v) { io.observe(v); });
  })();

  /* ---- 11. Footer year ---------------------------------------------------- */
  $$('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });
})();
