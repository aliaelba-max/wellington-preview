/* Small runtime that renders the Wellington page templates in any browser. */
(function () {
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) {
      Object.assign(this.state, typeof patch === 'function' ? patch(this.state) : patch);
      if (this.__render) this.__schedule();
    }
  }
  window.DCLogic = DCLogic;

  const EXPR = /\{\{([\s\S]*?)\}\}/g;
  function evalExpr(src, scope) {
    src = src.trim();
    if (/^[A-Za-z_$][\w$]*(\.[\w$]+)*$/.test(src)) {
      return src.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope);
    }
    try { return Function('scope', 'with (scope) { return (' + src + '); }')(scope); } catch (e) { return undefined; }
  }
  function interp(text, scope) {
    const whole = text.match(/^\s*\{\{([\s\S]*?)\}\}\s*$/);
    if (whole) return evalExpr(whole[1], scope);
    return text.replace(EXPR, (_, e) => { const v = evalExpr(e, scope); return v == null ? '' : String(v); });
  }

  function build(tpl, scope, out, imports) {
    for (const node of tpl.childNodes) {
      if (node.nodeType === 3) {
        out.push(document.createTextNode(node.data.includes('{{') ? interp(node.data, scope) : node.data));
        continue;
      }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toLowerCase();
      if (tag === 'sc-for') {
        const list = interp(node.getAttribute('list') || '', scope) || [];
        const as = node.getAttribute('as') || 'item';
        list.forEach((item, i) => build(node, Object.assign(Object.create(scope), { [as]: item, $index: i }), out, imports));
        continue;
      }
      if (tag === 'sc-if') {
        if (interp(node.getAttribute('value') || '', scope)) build(node, scope, out, imports);
        continue;
      }
      if (tag === 'dc-import') {
        const props = {};
        for (const a of node.attributes) if (a.name !== 'name' && !a.name.startsWith('hint-')) props[a.name] = a.value;
        out.push(imports(node.getAttribute('name'), props));
        continue;
      }
      const el = document.createElement(tag === 'svg' || node.namespaceURI !== 'http://www.w3.org/1999/xhtml' ? tag : tag);
      const real = node.namespaceURI && node.namespaceURI !== 'http://www.w3.org/1999/xhtml'
        ? document.createElementNS(node.namespaceURI, node.tagName) : el;
      real.__h = {};
      for (const a of node.attributes) {
        if (a.name.startsWith('hint-') || a.name.startsWith('data-dc')) continue;
        if (!a.value.includes('{{')) { real.setAttribute(a.name, a.value); continue; }
        const v = interp(a.value, scope);
        if (/^on[a-z]/i.test(a.name)) { if (typeof v === 'function') real.__h[a.name.slice(2).toLowerCase()] = v; continue; }
        if (v === false || v == null) continue;
        real.setAttribute(a.name, v === true ? '' : String(v));
      }
      const kids = [];
      build(node, scope, kids, imports);
      kids.forEach((k) => real.appendChild(k));
      out.push(real);
    }
  }

  const EVENTS = ['click', 'mousemove', 'input', 'change', 'submit', 'keydown', 'mouseenter', 'mouseleave'];
  function wire(el) {
    if (el.nodeType !== 1 || el.__wired) return;
    el.__wired = true;
    for (const ev of EVENTS) el.addEventListener(ev, (e) => { const f = el.__h && el.__h[ev]; if (f) f(e); });
  }
  function wireAll(root) { wire(root); root.querySelectorAll && root.querySelectorAll('*').forEach(wire); }

  function resolve(node) {
    if (node.__box) return node.__box;
    if (node.querySelectorAll) node.querySelectorAll('dc-slot').forEach((ph) => ph.replaceWith(ph.__box));
    return node;
  }
  // patch an existing DOM node to match a freshly built one, so animations and typed input survive
  function patch(old, neu) {
    if (neu.__box) { if (old !== neu.__box) old.replaceWith(neu.__box); return neu.__box; }
    if (old.nodeType !== neu.nodeType || old.nodeName !== neu.nodeName) {
      neu = resolve(neu); wireAll(neu); old.replaceWith(neu); return neu;
    }
    if (old.nodeType === 3) { if (old.data !== neu.data) old.data = neu.data; return old; }
    if (old.nodeType !== 1) return old;
    for (const a of [...old.attributes]) if (!neu.hasAttribute(a.name)) old.removeAttribute(a.name);
    for (const a of neu.attributes) {
      let v = a.value;
      if (a.name === 'class') { const keep = (old.getAttribute('class') || '').split(/\s+/).filter((c) => c === 'in' || c === 'flipped'); if (keep.length) v = v + ' ' + keep.join(' '); }
      if (old.getAttribute(a.name) !== v) old.setAttribute(a.name, v);
    }
    old.__h = neu.__h;
    const on = [...old.childNodes], nn = [...neu.childNodes];
    nn.forEach((n, i) => { if (i < on.length) patch(on[i], n); else { n = resolve(n); wireAll(n); old.appendChild(n); } });
    for (let i = nn.length; i < on.length; i++) on[i].remove();
    return old;
  }

  function parse(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const x = doc.querySelector('x-dc');
    const helmet = x.querySelector('helmet');
    const head = helmet ? helmet.innerHTML : '';
    if (helmet) helmet.remove();
    const tpl = document.createElement('template');
    tpl.innerHTML = x.innerHTML;
    const script = doc.querySelector('script[data-dc-script]');
    return { head, tpl: tpl.content, src: script ? script.textContent : 'class Component extends DCLogic { renderVals() { return {}; } }' };
  }
  const CLASSES = {};
  function klass(name, src) {
    if (!CLASSES[name]) CLASSES[name] = Function('DCLogic', src + '\n;return Component;')(DCLogic);
    return CLASSES[name];
  }

  function mount(def, name, props, host, defs) {
    const C = klass(name, def.src);
    const inst = new C(props);
    const cache = {};
    const imports = (n, p) => {
      const key = n + JSON.stringify(p);
      if (!cache[key]) {
        const d = defs[n];
        const box = document.createElement('div');
        box.style.display = 'contents';
        if (d) mount(d, n, p, box, defs);
        cache[key] = box;
      }
      const ph = document.createElement('dc-slot');
      ph.__box = cache[key];
      return ph;
    };
    let pending = false;
    const render = () => {
      pending = false;
      const vals = inst.renderVals ? inst.renderVals() : {};
      const scope = Object.assign(Object.create(null), inst.state, vals, { props: inst.props });
      const out = [];
      build(def.tpl, scope, out, imports);
      const frag = document.createElement('div');
      out.forEach((n) => frag.appendChild(n));
      if (!host.__mounted) out.length = 0, [...frag.childNodes].forEach((n) => out.push(n));
      if (!host.__mounted) {
        out.forEach((n) => { n = resolve(n); host.appendChild(n); wireAll(n); });
        host.__mounted = true;
      } else {
        const on = [...host.childNodes], nn = [...frag.childNodes];
        nn.forEach((n, i) => { if (i < on.length) patch(on[i], n); else { n = resolve(n); wireAll(n); host.appendChild(n); } });
        for (let i = nn.length; i < on.length; i++) on[i].remove();
      }
    };
    inst.__render = render;
    inst.__schedule = () => { if (!pending) { pending = true; requestAnimationFrame(render); } };
    render();
    if (inst.componentDidMount) inst.componentDidMount();
  }

  // scroll reveal for browsers without scroll-driven animations (Safari, Firefox), and tap-to-flip on touch screens
  function enhance() {
    const touch = matchMedia('(hover: none)').matches;
    if (touch) {
      document.addEventListener('click', (e) => { const f = e.target.closest && e.target.closest('.flip'); if (f) f.classList.toggle('flipped'); });
      const swap = () => document.querySelectorAll('.flip p').forEach((p) => { if (p.textContent.trim() === 'HOVER TO READ') p.textContent = 'TAP TO READ'; });
      swap(); setTimeout(swap, 800);
    }
    const scrollAnims = window.CSS && CSS.supports && CSS.supports('animation-timeline: view()');
    if (scrollAnims || !('IntersectionObserver' in window)) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const st = document.createElement('style');
    st.textContent = '.rv{opacity:0;transform:translateY(32px);transition:opacity .9s cubic-bezier(.2,.7,.2,1),transform .9s cubic-bezier(.2,.7,.2,1)}.rv.in{opacity:1;transform:none}';
    document.head.appendChild(st);
    const io = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { rootMargin: '0px 0px -8% 0px' });
    const watch = () => document.querySelectorAll('.rv:not(.in)').forEach((el) => { if (!el.__io) { el.__io = 1; io.observe(el); } });
    watch();
    new MutationObserver(watch).observe(document.getElementById('app'), { childList: true, subtree: true });
  }

  window.DCLite = {
    start(pageName, defs) {
      const parsed = {};
      for (const k in defs) parsed[k] = parse(defs[k]);
      const heads = [parsed[pageName].head, ...Object.keys(parsed).filter((k) => k !== pageName).map((k) => parsed[k].head)];
      heads.forEach((h) => { const t = document.createElement('template'); t.innerHTML = h; document.head.appendChild(t.content); });
      const host = document.getElementById('app');
      mount(parsed[pageName], pageName, {}, host, parsed);
      enhance();
      if (location.hash) setTimeout(() => { const t = document.querySelector(location.hash); if (t) t.scrollIntoView(); }, 300);
    }
  };
})();
