// Pedidos desde el celular de la mesa: el cliente envía, la mesera acepta o rechaza.
(function () {
  const esc = (s) => escapeHtmlText(String(s == null ? '' : s));
  const roomRef = () => cloudDb.collection('gastropos_rooms').doc(FIRESTORE_ROOM_DOC);
  let cart = {}, cartSid = '', note = '', open = false, sending = false;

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
    const focused = document.activeElement && document.activeElement.id === 'pm-note';
    baseRender.apply(this, arguments);
    drawCart();
    if (focused) { const n = document.getElementById('pm-note'); if (n) n.focus(); }
  };

  function drawCart() {
    const footer = document.getElementById('customer-mobile-footer');
    const old = document.getElementById('pm-cart'); if (old) old.remove();
    if (!customerLockedMesaCode || !footer) return;
    const t = getCustomerTable();
    if (!t || !t.sid || t.status === 'free' || customerSessionGate(t) !== 'ok') return;
    if (cartSid !== t.sid) { cart = {}; note = ''; cartSid = t.sid; }
    const rows = Object.keys(cart).map(sku => ({ p: catalog.find(c => c.sku === sku), q: cart[sku] })).filter(r => r.p);
    const count = rows.reduce((s, r) => s + r.q, 0);
    const total = rows.reduce((s, r) => s + r.q * r.p.price, 0);
    const sent = (t.solicitudes || []).filter(s => s.sid === t.sid).slice(-3);
    const label = { wait: '⏳ Esperando a tu mesera', ok: '✅ Aceptado', no: '❌ No aceptado, pregunta a tu mesera' };
    let h = sent.map(s => `<p class="text-[11px] text-slate-300 mb-1"><b>${label[s.st]}:</b> ${s.items.map(i => i.qty + '× ' + esc(i.name)).join(', ')}</p>`).join('');
    if (!puedePedir(t)) h += '<p class="text-[11px] text-center text-amber-300 font-bold mb-1">¿Quieres agregar más? Llama a tu mesera para que lo active.</p>';
    else if (abierto(t) && !count) h += '<p class="text-[11px] text-center text-emerald-300 font-bold mb-1">Ya puedes agregar más desde el menú.</p>';
    if (count && puedePedir(t)) {
      h += `<button type="button" onclick="pmToggle()" class="w-full py-3 bg-orange-500 text-slate-950 font-black rounded-2xl text-xs">Tu pedido: ${count} · $${total.toFixed(2)} ${open ? '▾' : '▸ Revisar'}</button>`;
      if (open) h += '<div style="max-height:32vh;overflow:auto">' + rows.map(r => `<div class="flex items-center gap-2 py-1 text-xs text-white"><span class="flex-1">${esc(r.p.name)}</span><button onclick="pmAdd('${esc(r.p.sku)}',-1)" class="px-3 py-1 bg-slate-800 rounded-lg">−</button><b>${r.q}</b><button onclick="pmAdd('${esc(r.p.sku)}',1)" class="px-3 py-1 bg-slate-800 rounded-lg">+</button></div>`).join('') +
        `</div><input id="pm-note" maxlength="80" value="${esc(note)}" oninput="pmNote(this.value)" placeholder="Nota: sin cebolla, poco picante…" class="w-full my-1 p-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs">
        <button type="button" onclick="pmSend()" ${sending ? 'disabled' : ''} class="w-full py-3 bg-emerald-500 text-slate-950 font-black rounded-2xl text-xs">${sending ? 'Enviando…' : 'Enviar a la mesera'}</button>`;
    }
    if (h) footer.insertAdjacentHTML('afterbegin', `<div id="pm-cart" class="mb-2">${h}</div>`);
  }
  window.pmAdd = (sku, d) => {
    const t = getCustomerTable();
    if (!t || !t.sid || t.status === 'free') { showToast('Pide a tu mesera que abra la mesa', 'warning'); return; }
    if (!puedePedir(t)) { showToast('Llama a tu mesera para agregar más', 'warning'); return; }
    if (cartSid !== t.sid) { cart = {}; note = ''; cartSid = t.sid; }
    cart[sku] = Math.min(20, (cart[sku] || 0) + d);
    if (cart[sku] <= 0) delete cart[sku];
    if (d > 0) showToast('Agregado a tu pedido', 'success');
    drawCart();
  };
  window.pmNote = (v) => { note = v; };
  window.pmToggle = () => { open = !open; drawCart(); };
  window.pmSend = async () => {
    const t = getCustomerTable();
    if (sending || !t || !cloudDb || (window.__net && !window.__net.online)) { if (!sending) showToast('Sin internet: avisa a tu mesera', 'error'); return; }
    const items = Object.keys(cart).map(sku => { const p = catalog.find(c => c.sku === sku); return p && { sku, name: p.name, qty: cart[sku] }; }).filter(Boolean);
    if (!items.length) return;
    const req = { id: 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), sid: t.sid, st: 'wait', note: note.trim(), items };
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
      cart = {}; note = ''; open = false;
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
      <b>${esc(t.name)} quiere pedir</b>${s.items.map(i => `<div style="font-size:14px">${i.qty} × ${esc(i.name)}</div>`).join('')}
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
          kitchen.push({ sku: p.sku, name: p.name, qty: r.qty, notes: s.note || '' });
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