// Pedidos desde el celular de la mesa: el cliente envía, la mesera acepta o rechaza.
(function () {
  const esc = (s) => escapeHtmlText(String(s == null ? '' : s));
  const roomRef = () => cloudDb.collection('gastropos_rooms').doc(FIRESTORE_ROOM_DOC);
  let cart = {}, cartSid = '', notes = {}, open = false, sending = false;

  // El primer pedido es libre; para agregar más, la mesera tiene que activarlo
  const abierto = (t) => !!(t.abrirMas && t.abrirMas.sid === t.sid && t.abrirMas.on);
  const puedePedir = (t) => !!t && (!(t.items || []).length || abierto(t));

  // --- Sincronización: ningún dispositivo borra las solicitudes de otro (lo ya resuelto gana) ---
  function union(win, a, b) {
    if (!win) return win;
    const map = {};
    [a, b].forEach(t => ((t && t.solicitudes) || []).forEach(s => {
      if (s.sid === win.sid && (!map[s.id] || map[s.id].st === 'wait')) map[s.id] = s;
    }));
    const list = Object.values(map);
    if (list.length || win.solicitudes) win.solicitudes = list;
    const m = [a, b].map(t => t && t.abrirMas).filter(x => x && x.sid === win.sid).sort((x, y) => y.at - x.at)[0];
    if (m) win.abrirMas = m;
    return win;
  }
  ['mergeTablesByStamp', 'mergeIncomingTables'].forEach(name => {
    const base = window[name];
    window[name] = function (x, y) {
      const incoming = name === 'mergeIncomingTables';
      const A = incoming ? tables : x, B = incoming ? x : y;
      return base.apply(this, arguments).map(w => union(w, (A || []).find(t => t.id === w.id), (B || []).find(t => t.id === w.id)));
    };
  });

  // --- CLIENTE ---
  const baseCard = customerMenuCardHtml;
  customerMenuCardHtml = function (p) {
    const html = baseCard(p);
    if (!customerLockedMesaCode || !isItemAvailable(p) || !puedePedir(getCustomerTable())) return html;
    const i = html.lastIndexOf('</div>');
    return html.slice(0, i) + `<button type="button" onclick="pmAdd('${esc(p.sku)}',1)" class="w-full py-2.5 bg-orange-500 text-slate-950 text-xs font-black">+ Agregar</button>` + html.slice(i);
  };

  const baseRender = renderCustomerView;
  renderCustomerView = function () {
    const a = document.activeElement;
    const id = a && a.id && a.id.indexOf('pm-note-') === 0 ? a.id : '';
    const desde = id ? a.selectionStart : 0, hasta = id ? a.selectionEnd : 0;
    baseRender.apply(this, arguments);
    drawCart();
    const n = id && document.getElementById(id); // sigue escribiendo en la misma nota
    if (n) { n.focus({ preventScroll: true }); n.setSelectionRange(desde, hasta); }
  };

  function drawCart() {
    const footer = document.getElementById('customer-mobile-footer');
    const old = document.getElementById('pm-cart');
    const lista = document.getElementById('pm-list'), subido = lista ? lista.scrollTop : 0;
    if (old) old.remove();
    if (!customerLockedMesaCode || !footer) return;
    const t = getCustomerTable();
    if (!t || !t.sid || t.status === 'free' || customerSessionGate(t) !== 'ok') return;
    if (cartSid !== t.sid) { cart = {}; notes = {}; cartSid = t.sid; }
    const rows = Object.keys(cart).map(sku => ({ p: catalog.find(c => c.sku === sku), q: cart[sku] })).filter(r => r.p);
    const count = rows.reduce((s, r) => s + r.q, 0);
    const total = rows.reduce((s, r) => s + r.q * r.p.price, 0);
    const sent = (t.solicitudes || []).filter(s => s.sid === t.sid).slice(-3);
    const label = { wait: '⏳ Esperando a tu mesera', ok: '✅ Aceptado', no: '❌ No aceptado, pregunta a tu mesera' };
    let h = sent.map(s => `<p class="text-[11px] text-slate-300 mb-1"><b>${label[s.st]}:</b> ${s.items.map(i => i.qty + '× ' + esc(i.name) + (i.note ? ' (' + esc(i.note) + ')' : '')).join(', ')}</p>`).join('');
    if (!puedePedir(t)) h += '<p class="text-[11px] text-center text-amber-300 font-bold mb-1">¿Quieres agregar más? Llama a tu mesera para que lo active.</p>';
    else if (abierto(t) && !count) h += '<p class="text-[11px] text-center text-emerald-300 font-bold mb-1">Ya puedes agregar más desde el menú.</p>';
    if (count && puedePedir(t)) {
      h += `<button type="button" onclick="pmToggle()" class="w-full py-3 bg-orange-500 text-slate-950 font-black rounded-2xl text-xs">Tu pedido: ${count} · $${total.toFixed(2)} ${open ? '▾' : '▸ Revisar'}</button>`;
      if (open) h += '<div id="pm-list" style="max-height:40vh;overflow:auto">' + rows.map(r => `<div class="py-1.5 border-b border-slate-800"><div class="flex items-center gap-2 text-xs text-white"><span class="flex-1">${esc(r.p.name)}</span><button onclick="pmAdd('${esc(r.p.sku)}',-1)" class="px-3 py-1 bg-slate-800 rounded-lg">−</button><b>${r.q}</b><button onclick="pmAdd('${esc(r.p.sku)}',1)" class="px-3 py-1 bg-slate-800 rounded-lg">+</button></div>
        <input id="pm-note-${esc(r.p.sku)}" maxlength="80" value="${esc(notes[r.p.sku] || '')}" oninput="pmNote('${esc(r.p.sku)}',this.value)" placeholder="Nota para este: sin cebolla…" class="w-full mt-1 p-2 rounded-lg bg-slate-950 border border-slate-700 text-amber-200 text-base"></div>`).join('') + `</div>
        <button type="button" onclick="pmSend()" ${sending ? 'disabled' : ''} class="w-full py-3 bg-emerald-500 text-slate-950 font-black rounded-2xl text-xs">${sending ? 'Enviando…' : 'Enviar a la mesera'}</button>`;
    }
    if (h) footer.insertAdjacentHTML('afterbegin', `<div id="pm-cart" class="mb-2">${h}</div>`);
    const nueva = document.getElementById('pm-list'); if (nueva) nueva.scrollTop = subido;
  }
  window.pmAdd = (sku, d) => {
    const t = getCustomerTable();
    if (!t || !t.sid || t.status === 'free') { showToast('Pide a tu mesera que abra la mesa', 'warning'); return; }
    if (!puedePedir(t)) { showToast('Llama a tu mesera para agregar más', 'warning'); return; }
    if (cartSid !== t.sid) { cart = {}; notes = {}; cartSid = t.sid; }
    cart[sku] = Math.min(20, (cart[sku] || 0) + d);
    if (cart[sku] <= 0) { delete cart[sku]; delete notes[sku]; }
    if (d > 0) showToast('Agregado a tu pedido', 'success');
    drawCart();
  };
  window.pmNote = (sku, v) => { notes[sku] = v; };
  window.pmToggle = () => { open = !open; drawCart(); };
  window.pmSend = async () => {
    const t = getCustomerTable();
    if (sending || !t || !cloudDb || (window.__net && !window.__net.online)) { if (!sending) showToast('Sin internet: avisa a tu mesera', 'error'); return; }
    const items = Object.keys(cart).map(sku => { const p = catalog.find(c => c.sku === sku); return p && { sku, name: p.name, qty: cart[sku], note: (notes[sku] || '').trim() }; }).filter(Boolean);
    if (!items.length) return;
    const req = { id: 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), sid: t.sid, st: 'wait', items };
    sending = true; drawCart();
    try {
      await cloudDb.runTransaction(async (tx) => {
        const snap = await tx.get(roomRef());
        let found = false;
        const arr = ((snap.data() || {}).tables || []).map(x => {
          if (x.id !== t.id || x.sid !== req.sid || !puedePedir(x)) return x;
          found = true;
          return { ...x, solicitudes: (x.solicitudes || []).filter(s => s.sid === x.sid).concat(req) };
        });
        if (!found) throw new Error('cerrada');
        tx.update(roomRef(), { tables: arr, updatedAt: new Date().toISOString() });
      });
      t.solicitudes = (t.solicitudes || []).filter(s => s.id !== req.id).concat(req);
      cart = {}; notes = {}; open = false;
      showToast('Pedido enviado. Tu mesera lo va a confirmar', 'success');
    } catch (e) { showToast('No se pudo enviar. Intenta de nuevo o llama a tu mesera', 'error'); }
    sending = false; renderCustomerView();
  };

  // --- MESERA / ADMIN ---
  const seen = new Set();
  let lastHtml = '', busy = false;
  function drawInbox() {
    let box = document.getElementById('pm-inbox');
    const staff = !customerLockedMesaCode && !window.__LLEVAR && (currentRole === 'waitress' ? !!(currentWaitressSession || isAdminUnlocked) : currentRole === 'admin' && isAdminUnlocked);
    const list = [];
    if (staff) tables.forEach(t => { if (t.status !== 'free' && canViewTable(t)) (t.solicitudes || []).forEach(s => { if (s.st === 'wait' && s.sid === t.sid) list.push({ t, s }); }); });
    list.forEach(({ s }) => { if (!seen.has(s.id)) { seen.add(s.id); playUiSound('confirm'); } });
    const html = list.map(({ t, s }) => `<div style="background:#0f172a;border:2px solid #f97316;border-radius:16px;padding:12px;margin-top:8px;color:#fff">
      <b>${esc(t.name)} quiere pedir</b>${s.items.map(i => `<div style="font-size:14px">${i.qty} × ${esc(i.name)}</div>${i.note ? `<div style="color:#fcd34d;font-size:13px;margin-left:12px">📝 ${esc(i.note)}</div>` : ''}`).join('')}
      ${s.note ? `<div style="color:#fcd34d;font-size:13px">Nota: ${esc(s.note)}</div>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px"><button onclick="pmAnswer(${t.id},'${esc(s.id)}',false)" style="flex:1;padding:10px;border-radius:10px;background:#334155;font-weight:800">Rechazar</button>
      <button onclick="pmAnswer(${t.id},'${esc(s.id)}',true)" style="flex:2;padding:10px;border-radius:10px;background:#10b981;color:#022c22;font-weight:800">Aceptar y mandar a cocina</button></div></div>`).join('');
    if (html === lastHtml) return;
    lastHtml = html;
    if (!box) { box = document.createElement('div'); box.id = 'pm-inbox'; box.style.cssText = 'position:fixed;right:10px;left:10px;bottom:10px;max-width:420px;margin-left:auto;max-height:60vh;overflow:auto;z-index:9000'; document.body.appendChild(box); }
    box.innerHTML = html;
  }
  window.pmAnswer = async (tableId, id, accept) => {
    if (busy) return;
    if (waitressSupervising() && !viewPass.waitress) { showToast('Estás en solo vista: desbloquea para aceptar', 'warning'); return; }
    busy = true;
    try {
      const find = () => tables.find(x => x.id === tableId);
      let t = find(), folio = null;
      if (accept && t && (!(t.folioN > 0) || t.folioDay !== localDayKey())) { rolloverKitchenSeqIfNewDay(); folio = await reserveFolio(); t = find(); }
      const s = t && (t.solicitudes || []).find(x => x.id === id && x.st === 'wait');
      if (!s) return;
      if (accept) {
        const kitchen = [];
        s.items.forEach(r => {
          const p = catalog.find(c => c.sku === r.sku);
          if (!p || !isItemAvailable(p)) { showToast(r.name + ' está agotado, no se agregó', 'warning'); return; }
          let it = t.items.find(i => i.sku === r.sku);
          if (!it) { it = { sku: p.sku, name: p.name, price: p.price, notes: '', qty: 0, confirmedQty: 0 }; t.items.push(it); }
          const confirmed = getConfirmedQty(it);
          it.qty += r.qty; it.confirmedQty = confirmed + r.qty;
          kitchen.push({ sku: p.sku, name: p.name, qty: r.qty, notes: r.note || s.note || '' });
        });
        if (kitchen.length) { t.orderRounds = (t.orderRounds || 0) + 1; t.lastConfirmedAt = new Date().toISOString(); queueKitchenTicket(t, kitchen, 'order', 'Pedido desde la mesa', folio); }
        s.st = kitchen.length ? 'ok' : 'no';
      } else s.st = 'no';
      if (s.st === 'ok' && !t.solicitudes.some(x => x.st === 'wait' && x.sid === t.sid)) t.abrirMas = { sid: t.sid, on: false, at: Date.now() };
      saveData();
      refreshAllTableViews();
    } finally { busy = false; drawInbox(); }
  };
  function drawToggle() {
    const anchor = document.getElementById('waitress-comanda-scroll');
    let btn = document.getElementById('pm-more');
    const t = tables.find(x => x.id === activeWaitressTableId);
    if (!anchor || !t || !t.sid || !(t.items || []).length || customerLockedMesaCode || currentRole !== 'waitress') { if (btn) btn.remove(); return; }
    if (!btn) { btn = document.createElement('button'); btn.id = 'pm-more'; btn.type = 'button'; anchor.parentNode.insertBefore(btn, anchor); }
    btn.onclick = () => window.pmMore(t.id);
    const on = abierto(t);
    btn.style.cssText = 'width:100%;padding:12px;border-radius:12px;font-weight:800;font-size:13px;flex-shrink:0;' + (on ? 'background:#10b981;color:#022c22' : 'background:#0ea5e9;color:#02131f');
    const text = on ? 'El cliente ya puede agregar más (tocar para cerrar)' : 'Permitir que el cliente agregue más';
    if (btn.textContent !== text) btn.textContent = text;
  }
  window.pmMore = (tableId) => {
    const t = tables.find(x => x.id === tableId);
    if (!t) return;
    if (waitressSupervising() && !viewPass.waitress) { showToast('Estás en solo vista: desbloquea para activarlo', 'warning'); return; }
    const on = !abierto(t);
    t.abrirMas = { sid: t.sid, on, at: Date.now() };
    if (on) t.calling = false;
    saveData();
    refreshAllTableViews();
    drawToggle();
  };
  setInterval(() => { try { drawInbox(); drawToggle(); } catch (e) {} }, 1200);
})();

// ===== Animación al tocar: cada cosa con su movimiento y su color =====
(function () {
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const TOCABLE = 'button, a[href], label, summary, select, [onclick], [role="button"], input[type="button"], input[type="submit"], input[type="checkbox"], input[type="radio"], .mon-card, .fp-t, .stf-card, .caja-card, .mon-stat';

  function buscar(el) {
    for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (el.matches(TOCABLE) || typeof el.onclick === 'function') {
        const solo = (el.getAttribute('onclick') || '').trim();
        if (/^event\.stopPropagation\(\);?$/.test(solo)) return null; // fondo de una ventana, no es botón
        return el;
      }
    }
    return null;
  }

  // --- Que nada se quede marcado alrededor después de tocar o mantener apretado ---
  const estilo = document.createElement('style');
  estilo.textContent = `
    button, a, label, summary, [onclick], [role="button"], .mon-card, .fp-t, .stf-card, .caja-card, .mon-stat {
      -webkit-tap-highlight-color: transparent; -webkit-touch-callout: none; }
    button, [role="button"], .mon-card, .fp-t { -webkit-user-select: none; user-select: none; }
    .pm-sin-marca { outline-color: transparent !important; filter: none !important; translate: 0 0 !important; }
    .pm-sin-marca:hover { box-shadow: none !important; transform: none !important; }
    @media (hover: none) { .mon-card:hover, .stf-card:hover, .fp-t:hover { transform: none !important; } }`;
  document.head.appendChild(estilo);
  function desmarcar(el) {
    el.classList.add('pm-sin-marca');
    el.addEventListener('pointerleave', () => el.classList.remove('pm-sin-marca'), { once: true });
    if (el.matches('button, a, [role="button"], .fp-t')) el.blur();
  }

  // --- El color sale de la misma cosa que se toca ---
  function vivo(c) { // devuelve "r,g,b" solo si es un color de verdad (no gris, blanco ni transparente)
    const m = String(c || '').match(/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)(?:[,\/ ]+([\d.]+))?/);
    if (!m) return null;
    const v = [+m[1], +m[2], +m[3]];
    if (m[4] !== undefined && +m[4] < 0.1) return null;
    return Math.max(...v) - Math.min(...v) > 70 && Math.max(...v) > 110 ? v.join(',') : null;
  }
  function hex(h) {
    const m = String(h || '').trim().match(/^#([0-9a-f]{6})$/i);
    return m ? [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16)).join(',') : null;
  }
  function colorDe(el) {
    const cs = getComputedStyle(el);
    if (el.matches('.mon-card')) { const a = cs.getPropertyValue('--acc').trim(); return hex(a) || vivo(a) || '16,185,129'; }
    if (el.matches('.fp-t')) return vivo(cs.color) || vivo(cs.borderTopColor) || '16,185,129';
    const icono = el.querySelector('i');
    return vivo(cs.backgroundColor) || vivo(cs.backgroundImage) || vivo(cs.color) ||
      (icono && vivo(getComputedStyle(icono).color)) || vivo(cs.borderTopColor) || '255,162,31';
  }

  function capa(r, radio, extra) {
    const d = document.createElement('div');
    d.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:${radio};box-sizing:border-box;pointer-events:none;z-index:2147483000;${extra}`;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 750);
    return d;
  }

  function onda(el, r, x, y, c) {
    const radio = getComputedStyle(el).borderRadius;
    const caja = capa(r, radio, 'overflow:hidden');
    const d = 2 * Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y));
    const gota = document.createElement('div');
    gota.style.cssText = `position:absolute;left:${x - d / 2}px;top:${y - d / 2}px;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.5) 0%,rgba(${c},.55) 45%,rgba(${c},0) 72%)`;
    caja.appendChild(gota);
    gota.animate([{ transform: 'scale(0)', opacity: 1 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: 600, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' });
  }

  // --- Cada icono se mueve según lo que hace ---
  const R = (...g) => g.map(v => ({ rotate: v + 'deg' }));
  const T = (...p) => p.map(v => ({ translate: v }));
  const MOVIMIENTOS = [
    [/trash|xmark|ban/, [...T('0', '-5px', '5px', '-4px', '4px', '0')]],                 // borrar: tiembla
    [/plus|rotate|sync|arrows-spin|gear|moon|sun/, R(0, 360)],                            // agregar / ajustes: gira
    [/bell/, R(0, -28, 24, -18, 12, 0)],                                                  // campana: suena
    [/check|dollar|money|cash|receipt|credit/, [{ scale: 1 }, { scale: 1.8 }, { scale: .85 }, { scale: 1 }]], // cobrar / listo: salta
    [/print|download|file/, T('0', '0 6px', '0 -4px', '0 2px', '0')],                     // imprimir / bajar: rebota hacia abajo
    [/arrow|chevron|paper-plane/, T('0', '9px -3px', '-3px 0', '0')],                     // enviar / avanzar: se desliza
    [/fire|utensils|bowl|fish|shrimp|martini|mug|glass/, R(0, -22, 22, -12, 0)]           // cocina y comida: se menea
  ];
  function icono(el) {
    const i = el.querySelector('i[class*="fa-"]');
    if (!i || i.classList.contains('fa-spin')) return;
    const clases = i.className.replace(/fa-(solid|regular|brands)/g, '');
    const m = MOVIMIENTOS.find(x => x[0].test(clases));
    const antes = i.style.display;
    if (getComputedStyle(i).display === 'inline') { i.style.display = 'inline-block'; setTimeout(() => { i.style.display = antes; }, 600); }
    i.animate(m ? m[1] : [{ rotate: '0deg', scale: 1 }, { rotate: '-16deg', scale: 1.35 }, { rotate: '12deg', scale: 1.15 }, { rotate: '0deg', scale: 1 }], { duration: 550, easing: 'ease-in-out' });
  }

  // --- Las mesas: la mesa late y las sillas se abren ---
  function mesa(el) {
    const top = el.querySelector('.mesa-top');
    if (!top) return;
    top.animate([{ scale: 1 }, { scale: .86 }, { scale: 1.13 }, { scale: .97 }, { scale: 1 }], { duration: 600, easing: 'ease-out' });
    el.querySelectorAll('.mesa-chair').forEach(s => s.animate([{ scale: 1 }, { scale: 1.28 }, { scale: .95 }, { scale: 1 }], { duration: 600, easing: 'ease-out' }));
  }

  document.addEventListener('click', (e) => {
    const el = buscar(e.target);
    if (!el || el.disabled || !el.animate) return;
    if (!e.clientX && !e.clientY && el.tagName === 'INPUT' && el.closest('label')) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.width * r.height > innerWidth * innerHeight * 0.5) return;
    const porTeclado = !e.clientX && !e.clientY;
    if (!porTeclado) desmarcar(el);
    const c = colorDe(el);
    onda(el, r, porTeclado ? r.width / 2 : e.clientX - r.left, porTeclado ? r.height / 2 : e.clientY - r.top, c);

    const f = r.width > 220 ? 0.4 : 1;
    el.animate([{ scale: 1 }, { scale: 1 - 0.09 * f, offset: .25 }, { scale: 1 + 0.06 * f, offset: .6 }, { scale: 1 - 0.015 * f, offset: .82 }, { scale: 1 }], { duration: 420, easing: 'ease-out' });

    if (el.querySelector('.mesa-top')) mesa(el); else icono(el);
  }, true);
})();


// ===== Cliente: la barra de categorías se queda donde la dejó (no regresa a "Todos") =====
(function () {
  const barra = () => document.querySelector('#customer-menu-body > div:first-child');
  let pos = 0;
  ['refreshCustomerMenuBody', 'renderCustomerView'].forEach(nombre => {
    const base = window[nombre];
    if (typeof base !== 'function') return;
    window[nombre] = function () {
      const antes = barra();
      if (antes && antes.clientWidth) pos = antes.scrollLeft;
      const res = base.apply(this, arguments);
      const ahora = barra();
      if (ahora) ahora.scrollLeft = pos;
      return res;
    };
  });
})();