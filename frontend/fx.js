// fx.js – interactive visual layer (hero shader, card spotlight/tilt,
// magnetic buttons, count-up numbers, scroll progress).
// Purely decorative and fully optional: every effect checks for support,
// honours prefers-reduced-motion, and does nothing on failure, so the page
// looks and works exactly as before without it.
(function () {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  // ---------- Hero shader ----------
  // Slow, domain-warped "silk" in the brand navy with green/gold veins. The
  // cursor gently pulls the flow and adds a soft glow. Rendered at reduced
  // resolution (it's soft-focus by design) and paused whenever the hero is
  // off-screen or the tab is hidden.
  const FRAG = `
    precision mediump float;
    uniform vec2 uRes;
    uniform float uTime;
    uniform vec2 uMouse;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
    }
    float fbm(vec2 p) {
      float v = 0.0, a = 0.5;
      mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
      for (int i = 0; i < 4; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
      return v;
    }
    void main() {
      vec2 uv = gl_FragCoord.xy / uRes;
      float aspect = uRes.x / uRes.y;
      vec2 p = vec2(uv.x * aspect, uv.y);
      vec2 m = vec2(uMouse.x * aspect, uMouse.y);
      float t = uTime * 0.05;
      float d = distance(p, m);
      vec2 q = vec2(fbm(p * 1.5 + t), fbm(p * 1.5 - t + 5.2));
      vec2 r = vec2(fbm(p * 2.0 + q * 2.0 + vec2(1.7, 9.2) + t * 1.5),
                    fbm(p * 2.0 + q * 2.0 + vec2(8.3, 2.8) - t));
      r += (m - p) * exp(-d * d * 6.0) * 0.35;
      float f = fbm(p * 2.0 + r * 2.0);
      vec3 deep  = vec3(0.012, 0.090, 0.220);
      vec3 navy  = vec3(0.024, 0.208, 0.467);
      vec3 green = vec3(0.247, 0.612, 0.090);
      vec3 gold  = vec3(0.992, 0.725, 0.008);
      vec3 col = mix(deep, navy, smoothstep(0.2, 0.8, f));
      col = mix(col, green, smoothstep(0.55, 0.95, r.x) * 0.32);
      col = mix(col, gold, smoothstep(0.68, 1.0, r.y) * 0.16);
      col += vec3(0.10, 0.22, 0.16) * exp(-d * d * 10.0) * 0.5;
      col *= 0.82 + 0.18 * smoothstep(1.2, 0.2, length(uv - 0.5));
      gl_FragColor = vec4(col, 1.0);
    }`;
  const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }';

  function initHeroShader() {
    const canvas = document.getElementById('heroShader');
    if (!canvas) return;
    const host = canvas.parentElement;
    let gl;
    try { gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' }); } catch (e) { /* no WebGL */ }
    if (!gl) return;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aLoc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(aLoc);
    gl.vertexAttribPointer(aLoc, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uMouse = gl.getUniformLocation(prog, 'uMouse');

    // Soft-focus effect: half resolution is visually identical and ~4x cheaper.
    // Lowered further (and finally frozen) on devices that can't keep up.
    let scale = 0.5;
    function resize() {
      const w = Math.max(1, Math.round(canvas.clientWidth * scale));
      const h = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      gl.uniform2f(uRes, w, h);
    }

    // Spring-smoothed pointer, so the flow eases toward the cursor.
    const target = { x: 0.72, y: 0.62 };
    const mouse = { x: target.x, y: target.y };
    if (finePointer) {
      host.addEventListener('pointermove', (e) => {
        const r = host.getBoundingClientRect();
        target.x = (e.clientX - r.left) / r.width;
        target.y = 1 - (e.clientY - r.top) / r.height;
      });
    }

    const start = performance.now() - 20000; // skip the uniform-looking first seconds
    function draw(now) {
      resize();
      mouse.x += (target.x - mouse.x) * 0.06;
      mouse.y += (target.y - mouse.y) * 0.06;
      gl.uniform1f(uTime, (now - start) / 1000);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    host.classList.add('shader-on');
    if (reduceMotion) {
      draw(performance.now());
      window.addEventListener('resize', () => draw(performance.now()));
      return;
    }

    let visible = true;
    let raf = 0;
    let frozen = false;
    // The flow is slow, so 30fps looks identical to 60 at half the cost.
    // Performance guard: if a device still can't hold ~20fps, drop the
    // resolution once; if that doesn't help, freeze on the current frame so
    // the shader never makes scrolling or the rest of the page sluggish.
    const FRAME_MS = 1000 / 30;
    let last = 0, sampleStart = 0, samples = 0, downgraded = false;
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      if (now - last < FRAME_MS - 2) return;
      last = now;
      draw(now);
      if (!sampleStart) sampleStart = now;
      if (++samples === 45) {
        const avg = (now - sampleStart) / samples;
        samples = 0;
        sampleStart = now;
        if (avg > 50) {
          if (!downgraded) { downgraded = true; scale = 0.3; }
          else { frozen = true; stop(); }
        }
      }
    };
    const run = () => {
      if (!raf && !frozen && visible && !document.hidden) { sampleStart = 0; samples = 0; raf = requestAnimationFrame(loop); }
    };
    function stop() { cancelAnimationFrame(raf); raf = 0; }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        visible ? run() : stop();
      }).observe(host);
    }
    document.addEventListener('visibilitychange', () => (document.hidden ? stop() : run()));
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); stop(); host.classList.remove('shader-on'); });
    run();
  }

  // ---------- Card spotlight + tilt ----------
  // Delegated, so cards rendered later from API data (business cards,
  // provider reviews) get the effect too. Spotlight: a soft light that follows
  // the cursor across any card. Tilt: a gentle 3D lean, homepage cards only.
  const CARD_SELECTOR = '.bg-\\[var\\(--card-bg\\)\\]';
  function initCardEffects() {
    if (!finePointer) return;
    const tiltEnabled = !reduceMotion && document.body.classList.contains('glassy');
    let active = null;

    const canTilt = (el) => tiltEnabled && el.closest('main') && el.tagName !== 'FORM' &&
      el.offsetWidth < 520 && !el.querySelector('input, textarea, select');

    function leave(el) {
      el.classList.remove('fx-spot', 'is-tilting');
      el.style.transform = '';
    }

    document.addEventListener('pointermove', (e) => {
      const card = e.target.closest && e.target.closest(CARD_SELECTOR);
      if (card !== active) {
        if (active) leave(active);
        active = card;
        if (card) {
          // Don't paint over a card that already has a background image/gradient.
          if (getComputedStyle(card).backgroundImage === 'none') card.classList.add('fx-spot');
          if (canTilt(card)) card.classList.add('fx-tilt');
        }
      }
      if (!card) return;
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--mx', `${x * 100}%`);
      card.style.setProperty('--my', `${y * 100}%`);
      if (card.classList.contains('fx-tilt')) {
        card.classList.add('is-tilting');
        card.style.transform = `perspective(900px) rotateX(${(0.5 - y) * 6}deg) rotateY(${(x - 0.5) * 6}deg) translateY(-2px)`;
      }
    }, { passive: true });

    document.addEventListener('pointerleave', () => { if (active) { leave(active); active = null; } });
  }

  // ---------- Magnetic buttons ----------
  function initMagnetic() {
    if (!finePointer || reduceMotion) return;
    document.querySelectorAll('.btn-primary, #heroFindBtn').forEach((btn) => {
      btn.classList.add('fx-magnetic');
      btn.addEventListener('pointermove', (e) => {
        const r = btn.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
        const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
        btn.style.transform = `translate(${dx * 8}px, ${dy * 6}px)`;
      });
      btn.addEventListener('pointerleave', () => { btn.style.transform = ''; });
    });
  }

  // ---------- Count-up numbers ----------
  // window.fxCountUp(el, n) animates el to n the first time it is on screen.
  function countUp(el, value) {
    const fmt = (n) => Math.round(n).toLocaleString('en-NA');
    if (reduceMotion || !('IntersectionObserver' in window) || value <= 0) {
      el.textContent = fmt(value);
      return;
    }
    const animate = () => {
      let t0 = null;
      const dur = Math.min(1600, 600 + value * 15);
      // rAF timestamps can predate performance.now(), so time is measured
      // from the first frame, and the final value is guaranteed even if
      // frames stop (background tab).
      const done = setTimeout(() => { el.textContent = fmt(value); }, dur + 400);
      const step = (now) => {
        if (t0 === null) t0 = now;
        const k = Math.min(1, Math.max(0, (now - t0) / dur));
        el.textContent = fmt(value * (1 - Math.pow(1 - k, 3)));
        if (k < 1) requestAnimationFrame(step);
        else clearTimeout(done);
      };
      requestAnimationFrame(step);
    };
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { io.disconnect(); animate(); }
    }, { threshold: 0.6 });
    io.observe(el);
  }
  window.fxCountUp = countUp;

  // ---------- Scroll progress ----------
  function initScrollProgress() {
    const bar = document.createElement('div');
    bar.className = 'fx-progress';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    let ticking = false;
    const update = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
      ticking = false;
    };
    window.addEventListener('scroll', () => {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });
    update();
  }

  function init() {
    initHeroShader();
    initCardEffects();
    initMagnetic();
    initScrollProgress();
    document.querySelectorAll('[data-count]').forEach((el) => countUp(el, Number(el.dataset.count) || 0));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
