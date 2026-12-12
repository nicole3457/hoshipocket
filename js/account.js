// Pantalla "Mi cuenta y respaldo".
window.HPAccount = (() => {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const UI = { msg: '', ok: false, busy: false, sure: false };
  const $ = id => document.getElementById(id);

  function note(msg, ok = false) { UI.msg = msg; UI.ok = ok; render(); }

  function statusText(i) {
    if (i.status === 'syncing') return 'Sincronizando…';
    if (i.status === 'offline') return 'Sin conexión: se subirá al volver el internet.';
    if (i.status === 'error') return i.error;
    if (!i.lastSync) return 'Aún no se sincroniza.';
    const min = Math.round((Date.now() - i.lastSync) / 60000);
    return min < 1 ? 'Todo guardado en la nube.' : `Guardado en la nube hace ${min} min.`;
  }

  function cloudSection() {
    const i = HPCloud.info();
    if (!i.enabled) {
      return `<div class="snd-card"><p class="snd-t">Modo local</p><p class="snd-s">Tu progreso, fotos y audios se guardan solo en este teléfono. Para tener cuenta y respaldo en la nube falta conectar Supabase (pasos en supabase/README.md).</p></div>`;
    }
    if (i.conflict) {
      const when = new Date(i.conflict.remote.updated_at).toLocaleString('es-PE');
      const line = d => `${esc(d.petName || 'Mascota')} · ${Number(d.stardust) || 0} ✨ · racha ${(d.streak && Number(d.streak.count)) || 0}`;
      return `<div class="snd-card space-y-2"><p class="snd-t">Hay dos versiones de tu progreso</p><p class="snd-s">Elige cuál conservar. La otra queda como copia de seguridad en este teléfono.</p>
        <button type="button" class="btn-dark" onclick="HPCloud.resolve('cloud')">La de la nube<br><small>${line(i.conflict.remote.data)} · ${esc(when)}</small></button>
        <button type="button" class="btn-light" onclick="HPCloud.resolve('phone')">La de este teléfono<br><small>${line(i.conflict.local)}</small></button></div>`;
    }
    if (i.recovery) {
      return `<form class="snd-card space-y-2" onsubmit="HPAccount.newPassword(event)"><p class="snd-t">Elige tu nueva contraseña</p><input id="acNew" type="password" class="f-input" minlength="6" required autocomplete="new-password" placeholder="Mínimo 6 caracteres"/><button class="btn-dark" ${UI.busy ? 'disabled' : ''}>Guardar contraseña</button></form>`;
    }
    if (i.email) {
      return `<div class="snd-card space-y-2"><p class="snd-t">${esc(i.email)}</p><p class="snd-s">${esc(statusText(i))}</p>
        <button type="button" class="btn-dark" onclick="HPCloud.sync()">Sincronizar ahora</button>
        <button type="button" class="btn-light" onclick="HPAccount.out()">Cerrar sesión</button>
        <button type="button" class="w-full text-xs font-bold text-[#C2406A] py-2" onclick="HPAccount.remove()">${UI.sure ? 'Toca otra vez para borrar tu cuenta y la nube' : 'Borrar mi cuenta'}</button></div>`;
    }
    return `<form class="snd-card space-y-2" onsubmit="HPAccount.submit(event)"><p class="snd-t">Guarda tu progreso en la nube</p><p class="snd-s">Entra desde otro teléfono y sigue donde te quedaste.</p>
      <input id="acEmail" type="email" class="f-input" required autocomplete="email" placeholder="Tu correo"/>
      <input id="acPass" type="password" class="f-input" minlength="6" autocomplete="current-password" placeholder="Contraseña (mínimo 6)"/>
      <button class="btn-dark" name="mode" value="in" ${UI.busy ? 'disabled' : ''}>Entrar</button>
      <button class="btn-light" name="mode" value="up" ${UI.busy ? 'disabled' : ''}>Crear cuenta</button>
      <button class="w-full text-xs font-bold text-[#6E5E7E] py-1" name="mode" value="forgot" formnovalidate>Olvidé mi contraseña</button></form>`;
  }

  function render() {
    const box = $('cloudBody');
    if (!box || $('modalCloud').classList.contains('hidden')) return;
    // No redibujar mientras la persona escribe
    const typing = box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && !UI.msg;
    if (typing) return;
    const email = $('acEmail') ? $('acEmail').value : '';
    box.innerHTML = `${cloudSection()}
      ${UI.msg ? `<div class="tx-banner ${UI.ok ? 'tx-banner--ok' : 'tx-banner--bad'}">${esc(UI.msg)}</div>` : ''}
      <button type="button" class="btn-light" onclick="closeModal('modalCloud');HPHistory.open()">Ver mi historial</button>
      <div class="snd-card space-y-2"><p class="snd-t">Copia de seguridad</p><p class="snd-s">Un archivo con tu progreso, historial, fotos y audios. Guárdalo en un lugar privado.</p>
        <button type="button" class="btn-light" onclick="HPAccount.exportData()">Descargar copia</button>
        <label class="btn-light cursor-pointer text-center block">Restaurar desde archivo<input type="file" accept=".json,application/json" class="hidden" onchange="HPAccount.importData(this.files[0])"/></label></div>`;
    if (email && $('acEmail')) $('acEmail').value = email;
  }

  async function guard(fn) {
    UI.busy = true; UI.msg = ''; render();
    try { await fn(); } catch (e) { UI.msg = e.message; UI.ok = false; }
    UI.busy = false;
    if (document.activeElement) document.activeElement.blur();
    render();
  }

  const toDataUrl = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
  const fromDataUrl = url => {
    const [head, data] = url.split(',');
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    return new Blob([bytes], { type: head.slice(5).split(';')[0] });
  };

  async function buildBackup() {
    const data = { ...state };
    delete data.audioCtx; delete data.ambientTimer;
    const events = (await HPStore.all('events')).filter(HPHistory.visible);
    const media = [];
    for (const ev of events) {
      const item = await HPStore.get('media', ev.id);
      if (item) media.push({ id: ev.id, data: await toDataUrl(item.blob) });
    }
    return { app: 'hoshipocket', format: 1, exportedAt: new Date().toISOString(), state: data, events, media };
  }

  async function restore(backup) {
    if (!backup || backup.app !== 'hoshipocket' || !backup.state || typeof backup.state !== 'object' || !backup.state.hatched || !Array.isArray(backup.events)) {
      throw new Error('Ese archivo no es una copia de HoshiPocket.');
    }
    for (const ev of backup.events) {
      if (!ev || typeof ev.id !== 'string' || typeof ev.at !== 'string' || !['proof', 'movement', 'memory', 'mood'].includes(ev.kind)) continue;
      await HPStore.put('events', { ...ev, owner: null, mediaPath: null, synced: 0 });
    }
    for (const m of backup.media || []) {
      if (m && typeof m.data === 'string' && /^data:(image|audio)\//.test(m.data)) await HPStore.put('media', { id: m.id, blob: fromDataUrl(m.data) });
    }
    window.HP_FREEZE = true;
    localStorage.setItem('hoshipocket_v2_save', JSON.stringify(backup.state));
  }

  window.addEventListener('hp:cloud', render);

  return {
    render, buildBackup, restore,
    open() { UI.msg = ''; UI.sure = false; openModal('modalCloud'); $('cloudBody').innerHTML = ''; render(); },
    submit(e) {
      e.preventDefault();
      const mode = e.submitter ? e.submitter.value : 'in';
      const email = $('acEmail').value.trim(), pass = $('acPass').value;
      if (mode === 'forgot') return guard(async () => { await HPCloud.recover(email); UI.msg = 'Si ese correo tiene cuenta, te llegará un enlace.'; UI.ok = true; });
      if (pass.length < 6) return note('La contraseña necesita al menos 6 caracteres.');
      guard(async () => {
        if (mode === 'up') {
          if (await HPCloud.signUp(email, pass) === 'confirm') { UI.msg = 'Te enviamos un correo. Ábrelo para confirmar y luego toca “Entrar”.'; UI.ok = true; }
        } else {
          await HPCloud.signIn(email, pass);
        }
      });
    },
    newPassword(e) {
      e.preventDefault();
      const pass = $('acNew').value;
      guard(async () => { await HPCloud.setPassword(pass); UI.msg = 'Contraseña actualizada.'; UI.ok = true; });
    },
    out() { guard(() => HPCloud.signOut()); },
    remove() {
      if (!UI.sure) { UI.sure = true; render(); setTimeout(() => { UI.sure = false; render(); }, 5000); return; }
      UI.sure = false;
      guard(async () => { await HPCloud.deleteAccount(); UI.msg = 'Cuenta borrada. Lo de este teléfono se conserva.'; UI.ok = true; });
    },
    exportData() {
      guard(async () => {
        const blob = new Blob([JSON.stringify(await buildBackup())], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `hoshipocket-copia-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        UI.msg = 'Copia lista.'; UI.ok = true;
      });
    },
    importData(file) {
      if (!file) return;
      if (!confirm('Restaurar la copia reemplaza el progreso actual de este teléfono. ¿Continuar?')) return;
      guard(async () => {
        let parsed;
        try { parsed = JSON.parse(await file.text()); } catch (_) { throw new Error('No pude leer ese archivo.'); }
        await restore(parsed);
        location.reload();
      });
    }
  };
})();
