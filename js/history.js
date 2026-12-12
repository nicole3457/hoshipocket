// Historial: registra lo que haces (validaciones, dinero, recuerdos, ánimo) y lo muestra.
window.HPHistory = (() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
  const KINDS = { proof: ['✅', 'Validaciones'], movement: ['💸', 'Dinero'], memory: ['📖', 'Recuerdos'], mood: ['💗', 'Ánimo'] };
  const UI = { filter: 'all', limit: 30, urls: [] };
  let ready = false;

  async function add({ kind, title, detail = {}, amount = null, blob = null, at = null }) {
    const id = HPStore.uuid();
    const ev = {
      id, kind, title: clip(title || 'Sin título', 160), detail,
      amount: amount == null || !isFinite(amount) ? null : Math.round(amount * 100) / 100,
      at: at || new Date().toISOString(),
      media: blob ? { type: (blob.type || '').split(';')[0], size: blob.size } : null,
      mediaPath: null, owner: window.HPCloud ? HPCloud.userId() : null, synced: 0
    };
    try {
      if (blob) await HPStore.put('media', { id, blob });
      await HPStore.put('events', ev);
    } catch (e) {
      // Sin espacio: se guarda el registro aunque el archivo no quepa
      try { ev.media = null; await HPStore.put('events', ev); } catch (_) {}
      if (window.showToast) showToast('Tu teléfono no tiene espacio para guardar el archivo', '⚠️');
    }
    if (window.HPCloud) HPCloud.queue();
    return id;
  }

  // ---- Detecta movimientos, recuerdos y ánimo nuevos, vengan de donde vengan ----
  function scan(log = true) {
    if (typeof state === 'undefined') return;
    (state.movements || []).forEach(m => {
      if (m.hid) return;
      m.hid = 1;
      if (log) add({ kind: 'movement', title: m.note || 'Movimiento', amount: m.amount, detail: { type: m.type, dir: m.dir || '', account: clip(m.acc, 60), emoji: m.emoji || '' } });
    });
    (state.postcards || []).forEach(p => {
      if (p.hid) return;
      p.hid = 1;
      if (log) add({ kind: 'memory', title: p.title, detail: { text: clip(p.desc, 600), emoji: p.emoji || '' } });
    });
    (state.moodLog || []).forEach(m => {
      const key = `${m.level}`;
      if (m.hid === key) return;
      m.hid = key;
      if (log) add({ kind: 'mood', title: 'Cómo te sentiste', detail: { level: m.level, day: m.date } });
    });
  }

  function init() { if (ready) return; scan(false); ready = true; }

  async function remove(id) {
    const ev = await HPStore.get('events', id);
    if (!ev) return;
    await HPStore.del('events', id);
    await HPStore.del('media', id);
    if (window.HPCloud) HPCloud.forget(ev);
  }

  async function media(ev) {
    const local = await HPStore.get('media', ev.id);
    if (local) return local.blob;
    if (ev.mediaPath && window.HPCloud) {
      const blob = await HPCloud.download(ev.mediaPath);
      if (blob) { try { await HPStore.put('media', { id: ev.id, blob }); } catch (_) {} return blob; }
    }
    return null;
  }

  function summary(ev) {
    const d = ev.detail || {}, parts = [];
    if (ev.kind === 'proof') {
      if (d.routine) parts.push(d.routine);
      if (d.words) parts.push(`${d.words} palabras`);
      if (d.km) parts.push(`${d.km} km`);
      if (d.seconds) parts.push(`${Math.floor(d.seconds / 60)}:${String(Math.round(d.seconds % 60)).padStart(2, '0')} min`);
      if (d.place) parts.push(d.place);
      if (d.verified === 'ia') parts.push('✓ revisada con IA');
    } else if (ev.kind === 'movement' && d.type === 'adjust') {
      parts.push(`Saldo real: ${window.fmtPEN ? fmtPEN(ev.amount || 0) : ev.amount}`);
    } else if (ev.kind === 'movement') {
      const sign = d.type === 'income' || d.dir === 'out' ? '+' : d.type === 'saving' ? '→' : '−';
      parts.push(`${sign} ${window.fmtPEN ? fmtPEN(ev.amount || 0) : ev.amount}`);
      if (d.account) parts.push(d.account);
    } else if (ev.kind === 'mood') {
      parts.push(`Nivel ${d.level}`);
    }
    return parts.join(' · ');
  }

  async function render() {
    const box = document.getElementById('histList');
    if (!box) return;
    UI.urls.forEach(u => URL.revokeObjectURL(u));
    UI.urls = [];
    const all = (await HPStore.all('events')).filter(e => visible(e)).sort((a, b) => b.at.localeCompare(a.at));
    const week = Date.now() - 7 * 864e5;
    const count = k => all.filter(e => e.kind === k && Date.parse(e.at) > week).length;
    document.getElementById('histStats').innerHTML = [['proof', 'validaciones'], ['movement', 'movimientos'], ['memory', 'recuerdos']]
      .map(([k, l]) => `<div class="hist-stat"><b>${count(k)}</b><span>${l} esta semana</span></div>`).join('');
    document.getElementById('histFilters').innerHTML = [['all', 'Todo'], ...Object.entries(KINDS).map(([k, v]) => [k, v[1]])]
      .map(([k, l]) => `<button type="button" class="chip chip--sm ${UI.filter === k ? 'is-on' : ''}" onclick="HPHistory.filter('${k}')">${l}</button>`).join('');
    const list = all.filter(e => UI.filter === 'all' || e.kind === UI.filter);
    let day = '';
    box.innerHTML = list.slice(0, UI.limit).map(ev => {
      const date = new Date(ev.at);
      const label = date.toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' });
      const head = label !== day ? `<p class="hist-day">${esc(label)}</p>` : '';
      day = label;
      const d = ev.detail || {};
      const hasImg = ev.media && ev.media.type.startsWith('image/'), hasAudio = ev.media && ev.media.type.startsWith('audio/');
      return `${head}<article class="hist-item">
        <div class="hist-ico">${esc(d.emoji || KINDS[ev.kind][0])}</div>
        <div class="flex-1 min-w-0">
          <p class="hist-t">${esc(ev.title)}</p>
          <p class="hist-s">${esc(date.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }))}${summary(ev) ? ' · ' + esc(summary(ev)) : ''}</p>
          ${d.text ? `<p class="hist-text">${esc(d.text)}</p>` : ''}
          ${hasImg ? `<button type="button" class="hist-photo" data-media="${ev.id}">Cargando foto…</button>` : ''}
          ${hasAudio ? `<button type="button" class="mini-btn mt-1.5" data-media="${ev.id}">▶ Escuchar audio</button>` : ''}
        </div>
        <button type="button" class="hist-del" onclick="HPHistory.ask('${ev.id}', this)" aria-label="Borrar del historial">✕</button>
      </article>`;
    }).join('') || '<p class="text-center text-[12px] text-[#8A7F9E] py-8">Todavía no hay nada aquí. Completa un paso de tu rutina o registra un gasto.</p>';
    if (list.length > UI.limit) box.insertAdjacentHTML('beforeend', '<button type="button" class="btn-light" onclick="HPHistory.more()">Ver más</button>');

    for (const el of box.querySelectorAll('[data-media]')) {
      const ev = list.find(e => e.id === el.dataset.media);
      if (ev.media.type.startsWith('image/')) show(ev, el);
      else el.onclick = () => show(ev, el);
    }
  }

  async function show(ev, el) {
    let blob = null;
    try { blob = await media(ev); } catch (_) {}
    if (!blob) { el.textContent = 'El archivo está en otro teléfono o sin conexión'; return; }
    const url = URL.createObjectURL(blob);
    UI.urls.push(url);
    const node = document.createElement(ev.media.type.startsWith('image/') ? 'img' : 'audio');
    node.src = url;
    node.className = node.tagName === 'IMG' ? 'hist-img' : 'w-full mt-1.5';
    if (node.tagName === 'AUDIO') { node.controls = true; node.autoplay = true; } else { node.alt = ev.title; }
    el.replaceWith(node);
  }

  // Con sesión iniciada solo se ve lo propio (y lo que aún no tiene dueño)
  function visible(e) {
    const uid = window.HPCloud ? HPCloud.userId() : null;
    return !e.owner || !uid || e.owner === uid;
  }

  return {
    add, scan, init, remove, media, render, visible,
    open() { UI.limit = 30; openModal('modalHistory'); render(); },
    filter(k) { UI.filter = k; UI.limit = 30; render(); },
    more() { UI.limit += 30; render(); },
    ask(id, btn) {
      if (btn.dataset.sure) { remove(id).then(render); return; }
      btn.dataset.sure = '1';
      btn.textContent = '¿Borrar?';
      btn.classList.add('is-sure');
      setTimeout(() => { delete btn.dataset.sure; btn.textContent = '✕'; btn.classList.remove('is-sure'); }, 3000);
    }
  };
})();
