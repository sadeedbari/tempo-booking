/*!
 * Tempo booking pop-up.
 *
 *   <script src="https://YOUR-TEMPO-DOMAIN/embed.js" data-slug="your-business" async></script>
 *   <button data-tempo-open>Book now</button>
 *   <button data-tempo-open data-tempo-service="haircut">Book a haircut</button>
 *
 * Add data-floating to the script tag for a floating "Book now" button.
 * The pop-up is frosted glass that takes its light or dark look from your page; force it with data-theme="light" or "dark".
 * JavaScript: Tempo.open({ slug, service }) / Tempo.close().
 * Fires a "tempo:booked" event on window when a booking is made.
 * The booking form pre-loads in the background (when a Book button is on screen, or on hover/touch), so the pop-up opens fast.
 * JavaScript: Tempo.preload({ slug, service }) starts that early yourself.
 *
 * Contact form ("ask a question before booking"):
 *   <button data-tempo-contact>Ask a question</button>            pop-up
 *   <div data-tempo-form></div>                                    inline, right on the page
 * Either can take data-tempo-service="slug" to pre-select a service.
 * Fires a "tempo:inquiry" event on window when a message is sent.
 */
(function () {
  if (window.Tempo && window.Tempo.__loaded) return;

  var script =
    document.currentScript ||
    (function () {
      var all = document.getElementsByTagName("script");
      for (var i = all.length - 1; i >= 0; i--) if (/\/embed\.js(\?|$)/.test(all[i].src)) return all[i];
      return null;
    })();
  if (!script || !script.src) return;

  var ORIGIN = new URL(script.src).origin;
  var DEFAULT_SLUG = script.getAttribute("data-slug") || "";
  var DEFAULT_SERVICE = script.getAttribute("data-service") || "";
  var overlay = null;
  var lastFocus = null;
  var prevOverflow = "";

  function injectStyles() {
    if (document.getElementById("tempo-embed-styles")) return;
    var GLASS = "-webkit-backdrop-filter:blur(28px) saturate(1.7);backdrop-filter:blur(34px) saturate(1.7)";
    var css =
      // the dimmer behind the pop-up: light, so the page stays recognisable and the glass has something to frost
      ".tempo-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(10,12,20,.28);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);opacity:0;transition:opacity .2s ease}" +
      ".tempo-overlay.tempo-in{opacity:1}" +
      ".tempo-overlay.tempo-warm{visibility:hidden;pointer-events:none}" +
      // the glass: translucent, blurred, with a thin bright edge; light and dark tints to match the host page
      ".tempo-modal,.tempo-inline{" + GLASS + ";background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.55);box-shadow:0 24px 70px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.6)}" +
      ".tempo-modal.tempo-dark,.tempo-inline.tempo-dark{background:rgba(26,27,32,.7);border-color:rgba(255,255,255,.16);box-shadow:0 24px 70px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.12)}" +
      ".tempo-modal{position:relative;width:min(1040px,94vw);height:min(720px,90vh);border-radius:24px;overflow:hidden;transform:translateY(12px) scale(.985);transition:transform .25s cubic-bezier(.2,.8,.2,1)}" +
      ".tempo-modal.tempo-contact{width:min(560px,94vw);height:min(700px,92vh)}" +
      ".tempo-inline{display:block;width:100%;min-height:420px;border-radius:24px}" +
      ".tempo-overlay.tempo-in .tempo-modal{transform:none}" +
      ".tempo-modal iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent}" +
      ".tempo-spin{position:absolute;left:50%;top:50%;width:28px;height:28px;margin:-14px 0 0 -14px;border:3px solid rgba(0,0,0,.12);border-top-color:rgba(0,0,0,.5);border-radius:50%;animation:tempo-rot .7s linear infinite}" +
      ".tempo-dark .tempo-spin{border-color:rgba(255,255,255,.18);border-top-color:rgba(255,255,255,.7)}" +
      "@keyframes tempo-rot{to{transform:rotate(360deg)}}" +
      // the close button is its own small piece of glass, so it shows on any page
      ".tempo-close{position:absolute;top:14px;right:18px;z-index:1;width:40px;height:40px;border:0;border-radius:50%;" + GLASS + ";background:rgba(20,22,30,.5);color:#fff;font:400 28px/1 -apple-system,system-ui,sans-serif;cursor:pointer}" +
      ".tempo-close:hover{background:rgba(20,22,30,.65)}" +
      ".tempo-float{position:fixed;bottom:20px;right:20px;z-index:2147482000;border:0;border-radius:999px;padding:14px 22px;color:#fff;font:600 15px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',Inter,sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25);transition:transform .15s ease}" +
      ".tempo-float:hover{transform:translateY(-2px)}" +
      ".tempo-float.tempo-left{right:auto;left:20px}" +
      // phones: full screen, a little more opaque so text stays easy to read
      "@media (max-width:640px){.tempo-modal{width:100%;height:100%;border-radius:0;border:0;background:rgba(255,255,255,.88)}.tempo-modal.tempo-dark{background:rgba(26,27,32,.86)}.tempo-close{top:8px;right:8px}}" +
      // browsers without backdrop-filter get a solid panel instead (nothing to frost, so keep it readable)
      "@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.tempo-modal,.tempo-inline{background:rgba(255,255,255,.98)}.tempo-modal.tempo-dark,.tempo-inline.tempo-dark{background:rgba(28,28,30,.98)}}" +
      "@media (prefers-reduced-transparency:reduce){.tempo-modal,.tempo-inline{-webkit-backdrop-filter:none;backdrop-filter:none;background:rgba(255,255,255,.98)}.tempo-modal.tempo-dark,.tempo-inline.tempo-dark{background:rgba(28,28,30,.98)}}";
    var style = document.createElement("style");
    style.id = "tempo-embed-styles";
    style.appendChild(document.createTextNode(css));
    document.head.appendChild(style);
  }

  // The host page's look: "dark" or "light". The pop-up is frosted glass over the page, so the text inside has to suit
  // what is behind it. Found from the page's own background (body, then html), then the visitor's system setting.
  // A site can force it with data-theme="light" or "dark" on the script tag.
  function channels(c) {
    var m = c && c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    var p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
    if (p.length < 3 || p.some(isNaN)) return null;
    if (p.length > 3 && p[3] === 0) return null; // transparent: look further up
    return p;
  }
  function luminance(p) {
    var l = p.slice(0, 3).map(function (v) {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  function hostTheme() {
    var forced = script.getAttribute("data-theme");
    if (forced === "light" || forced === "dark") return forced;
    try {
      var els = [document.body, document.documentElement];
      var i, cs, p;
      // 1. a plain background colour on the body, then on html
      for (i = 0; i < els.length; i++) {
        p = els[i] && channels(getComputedStyle(els[i]).backgroundColor);
        if (p) return luminance(p) < 0.4 ? "dark" : "light";
      }
      // 2. a gradient or picture background: judge it by the colours written in it
      for (i = 0; i < els.length; i++) {
        cs = els[i] && getComputedStyle(els[i]).backgroundImage;
        var found = cs ? cs.match(/rgba?\([^)]*\)/g) : null;
        if (found && found.length) {
          var sum = 0;
          var n = 0;
          found.forEach(function (c) {
            var q = channels(c);
            if (q) {
              sum += luminance(q);
              n++;
            }
          });
          if (n) return sum / n < 0.4 ? "dark" : "light";
        }
      }
      // 3. the page's text colour: light text means a dark page
      p = channels(getComputedStyle(document.body).color);
      if (p && luminance(p) > 0.6) return "dark";
      if (p && luminance(p) < 0.2 && !(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches)) return "light";
      // 4. the visitor's own setting
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch (err) {
      void err;
      return "light";
    }
  }

  function frameUrl(opts) {
    var u = ORIGIN + "/embed/" + encodeURIComponent(opts.slug) + (opts.kind === "contact" ? "/contact" : "");
    var q = [];
    if (opts.service) q.push("service=" + encodeURIComponent(opts.service));
    q.push("theme=" + hostTheme());
    return u + "?" + q.join("&");
  }

  // A pop-up that has already been built and has its booking form loading, hidden, so opening it is instant.
  var warm = null; // { url, overlay, closeBtn }
  var lastOpts = null;

  function build(opts, url, hidden) {
    var el = document.createElement("div");
    el.className = "tempo-overlay" + (hidden ? " tempo-warm" : "");
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", opts.kind === "contact" ? "Send a message" : "Book an appointment");

    var theme = hostTheme();
    var modal = document.createElement("div");
    modal.className = "tempo-modal" + (opts.kind === "contact" ? " tempo-contact" : "") + (theme === "dark" ? " tempo-dark" : "");
    var spin = document.createElement("div");
    spin.className = "tempo-spin";
    var frame = document.createElement("iframe");
    frame.src = url;
    frame.title = opts.kind === "contact" ? "Contact form" : "Booking";
    frame.style.colorScheme = theme; // same as the page inside, otherwise the browser paints a solid backdrop behind it
    if (opts.kind !== "contact") frame.setAttribute("allow", "payment");
    frame.addEventListener("load", function () {
      if (spin.parentNode) spin.parentNode.removeChild(spin);
    });
    var closeBtn = document.createElement("button");
    closeBtn.className = "tempo-close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.innerHTML = "&times;";
    closeBtn.addEventListener("click", close);

    modal.appendChild(spin);
    modal.appendChild(frame);
    el.appendChild(modal);
    el.appendChild(closeBtn);
    el.addEventListener("mousedown", function (e) {
      if (e.target === el) close();
    });
    document.body.appendChild(el);
    return { url: url, overlay: el, closeBtn: closeBtn };
  }

  function discardWarm() {
    if (warm && warm.overlay.parentNode) warm.overlay.parentNode.removeChild(warm.overlay);
    warm = null;
  }

  /** Starts loading the booking form in the background (hidden) for what a visitor is likely to open next. */
  function warmUp(opts) {
    opts = opts || {};
    opts.slug = opts.slug || DEFAULT_SLUG;
    opts.service = opts.service || "";
    if (!opts.slug || overlay || !document.body) return;
    var url = frameUrl(opts);
    if (warm && warm.url === url) return;
    discardWarm();
    injectStyles();
    warm = build(opts, url, true);
  }

  function open(opts) {
    opts = opts || {};
    opts.slug = opts.slug || DEFAULT_SLUG;
    opts.service = opts.service || "";
    if (!opts.slug) {
      console.error("[Tempo] No business set. Add data-slug to the embed script, or call Tempo.open({ slug }).");
      return;
    }
    if (overlay) return;
    injectStyles();
    lastOpts = { slug: opts.slug, service: opts.service, kind: opts.kind };
    lastFocus = document.activeElement;
    prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    var url = frameUrl(opts);
    var parts;
    if (warm && warm.url === url) {
      parts = warm; // already loaded (or loading): just show it
      warm = null;
      parts.overlay.classList.remove("tempo-warm");
    } else {
      discardWarm();
      parts = build(opts, url, false);
    }
    overlay = parts.overlay;
    requestAnimationFrame(function () {
      if (overlay) overlay.classList.add("tempo-in");
    });
    parts.closeBtn.focus();
  }

  function close() {
    if (!overlay) return;
    var el = overlay;
    overlay = null;
    el.classList.remove("tempo-in");
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 200);
    document.body.style.overflow = prevOverflow;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    if (lastOpts) {
      var again = lastOpts;
      setTimeout(function () { warmUp(again); }, 1500);
    }
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") close();
  });

  // Messages from the booking page inside the pop-up.
  window.addEventListener("message", function (e) {
    if (e.origin !== ORIGIN || !e.data || typeof e.data !== "object") return;
    if (e.data.type === "tempo:redirect" && typeof e.data.url === "string") {
      // Stripe can't load inside a frame, so the whole page goes to checkout.
      if (/^https:\/\/checkout\.stripe\.com\//.test(e.data.url)) window.location.href = e.data.url;
    } else if (e.data.type === "tempo:booked") {
      window.dispatchEvent(new CustomEvent("tempo:booked", { detail: { token: e.data.token } }));
    } else if (e.data.type === "tempo:close") {
      close();
    } else if (e.data.type === "tempo:inquiry") {
      window.dispatchEvent(new CustomEvent("tempo:inquiry"));
    } else if (e.data.type === "tempo:resize" && typeof e.data.height === "number") {
      // An inline contact form grows or shrinks to fit its content.
      var frames = document.querySelectorAll("iframe.tempo-inline");
      for (var i = 0; i < frames.length; i++) {
        if (frames[i].contentWindow === e.source) frames[i].style.height = Math.min(Math.max(Math.ceil(e.data.height), 200), 4000) + "px";
      }
    }
  });

  // Any element with data-tempo-contact opens the contact form pop-up.
  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest ? e.target.closest("[data-tempo-contact]") : null;
    if (!el) return;
    e.preventDefault();
    open({ slug: el.getAttribute("data-tempo-slug") || DEFAULT_SLUG, service: el.getAttribute("data-tempo-service") || "", kind: "contact" });
  });

  // <div data-tempo-form> becomes the contact form, right on the page.
  function mountForms() {
    var holders = document.querySelectorAll("[data-tempo-form]");
    for (var i = 0; i < holders.length; i++) {
      var h = holders[i];
      if (h.getAttribute("data-tempo-mounted")) continue;
      var slug = h.getAttribute("data-tempo-slug") || DEFAULT_SLUG;
      if (!slug) {
        console.error("[Tempo] No business set. Add data-slug to the embed script.");
        continue;
      }
      h.setAttribute("data-tempo-mounted", "1");
      injectStyles();
      var f = document.createElement("iframe");
      var theme = hostTheme();
      f.className = "tempo-inline" + (theme === "dark" ? " tempo-dark" : "");
      f.style.colorScheme = theme;
      f.title = "Contact form";
      f.loading = "lazy";
      f.src = frameUrl({ slug: slug, service: h.getAttribute("data-tempo-service") || "", kind: "contact" });
      h.appendChild(f);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountForms);
  else mountForms();

  // Any element with data-tempo-open (or data-tempo-service) opens the pop-up.
  // A plain link to the booking page also works and keeps working without JavaScript.
  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest ? e.target.closest("[data-tempo-open],[data-tempo-service]") : null;
    if (!el || el.hasAttribute("data-tempo-contact")) return;
    var slug = el.getAttribute("data-tempo-slug") || "";
    var service = el.getAttribute("data-tempo-service") || "";
    if (!slug && el.href) {
      try {
        var u = new URL(el.href);
        if (u.origin === ORIGIN) {
          slug = u.pathname.split("/")[1] || "";
          service = service || u.searchParams.get("service") || "";
        }
      } catch (err) {
        void err; // not a valid URL: fall back to the script defaults
      }
    }
    e.preventDefault();
    open({ slug: slug || DEFAULT_SLUG, service: service });
  });

  if (script.hasAttribute("data-floating")) {
    var mount = function () {
      injectStyles();
      var b = document.createElement("button");
      b.className = "tempo-float" + (script.getAttribute("data-position") === "left" ? " tempo-left" : "");
      b.style.background = script.getAttribute("data-color") || "#007AFF";
      b.textContent = script.getAttribute("data-label") || "Book now";
      b.addEventListener("click", function () {
        open({ slug: DEFAULT_SLUG, service: DEFAULT_SERVICE });
      });
      document.body.appendChild(b);
    };
    if (document.body) mount();
    else document.addEventListener("DOMContentLoaded", mount);
  }

  // ── Pre-loading. The pop-up used to start loading the booking form only when clicked, so the visitor waited for the
  // whole page. Now it starts as soon as someone shows interest, or once a Book button is on screen, and the click
  // just reveals it. Skipped on data-saver and very slow connections, where it would cost more than it saves.
  function optsFor(el) {
    var contact = el.hasAttribute("data-tempo-contact");
    var slug = el.getAttribute("data-tempo-slug") || "";
    var service = el.getAttribute("data-tempo-service") || "";
    if (!contact && !slug && el.href) {
      try {
        var u = new URL(el.href);
        if (u.origin === ORIGIN) {
          slug = u.pathname.split("/")[1] || "";
          service = service || u.searchParams.get("service") || "";
        }
      } catch (err) {
        void err;
      }
    }
    return { slug: slug || DEFAULT_SLUG, service: service, kind: contact ? "contact" : undefined };
  }
  var TRIGGERS = "[data-tempo-open],[data-tempo-service],[data-tempo-contact]";
  function onInterest(e) {
    var el = e.target && e.target.closest ? e.target.closest(TRIGGERS) : null;
    if (el) warmUp(optsFor(el));
  }
  ["pointerover", "touchstart", "focusin"].forEach(function (name) {
    document.addEventListener(name, onInterest, { passive: true });
  });
  function slowConnection() {
    var c = navigator.connection;
    return !!(c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || "")));
  }
  function warmWhenVisible() {
    if (slowConnection() || !("IntersectionObserver" in window)) return;
    var targets = document.querySelectorAll("[data-tempo-open]:not([data-tempo-contact]),.tempo-float");
    if (!targets.length) return;
    var done = false;
    var io = new IntersectionObserver(function (entries) {
      if (done) return;
      for (var i = 0; i < entries.length; i++) {
        if (!entries[i].isIntersecting) continue;
        done = true;
        io.disconnect();
        var el = entries[i].target;
        var o = el.classList.contains("tempo-float") ? { slug: DEFAULT_SLUG, service: DEFAULT_SERVICE } : optsFor(el);
        (window.requestIdleCallback || function (f) { setTimeout(f, 300); })(function () { warmUp(o); }, { timeout: 2500 });
        return;
      }
    }, { threshold: 0.1 });
    for (var i = 0; i < targets.length; i++) io.observe(targets[i]);
  }
  if (document.readyState === "complete") warmWhenVisible();
  else window.addEventListener("load", warmWhenVisible);

  window.Tempo = { __loaded: true, open: open, close: close, mount: mountForms, preload: warmUp };
})();
