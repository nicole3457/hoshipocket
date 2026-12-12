// Cuenta y sincronización con Supabase, sin librerías externas.
// La app sigue funcionando sin conexión: primero guarda en el teléfono y luego sube.
window.HPCloud = (() => {
  const cfg = window.HP_CONFIG || {};
  const URL_ = String(cfg.supabaseUrl || '').replace(/\/+$/, '');
  const KEY = String(cfg.supabaseKey || '');
  const enabled = !!(URL_ && KEY);
  const META = 'hp_cloud';
  const SAVE = 'hoshipocket_v2_save';
  // Cambian solos o son de este aparato: no cuentan como "progreso nuevo"
  const VOLATILE = ['audioCtx', 'ambientTimer', 'lastSavedAt', 'daylight', 'fullWorld', 'petBusyUntil', 'hatching', 'selectedScanSample', 'pendingPhotoStep', 'activeScanTab', 'qIndex'];
  const S = { meta: load(), busy: false, conflict: null, status: enabled ? 'idle' : 'local', error: '', recovery: false, timer: null, booted: false };

  function load() {
    try { return JSON.parse(localStorage.getItem(META)) || {}; } catch (_) { return {}; }
  }
  function keep() {
    try { localStorage.setItem(META, JSON.stringify(S.meta)); } catch (_) {}
  }
  if (!S.meta.device) { S.meta.device = 'd-' + HPStore.uuid().slice(0, 8); keep(); }

  const session = () => S.meta.session || null;
  const userId = () => (session() ? session().user.id : null);
  const changed = () => window.dispatchEvent(new CustomEvent('hp:cloud'));

  const MESSAGES = {
    'Invalid login credentials': 'Correo o contraseña incorrectos.',
    'Email not confirmed': 'Primero confirma tu correo (revisa tu bandeja).',
    'User already registered': 'Ese correo ya tiene cuenta. Toca “Entrar”.',
    'Password should be at least 6 characters.': 'La contraseña necesita al menos 6 caracteres.'
  };

  async function raw(path, { method = 'GET', body, headers = {}, token, blob = false } = {}) {
    const isBlob = body instanceof Blob;
    let res;
    try {
      res = await fetch(URL_ + path, {
        method,
        headers: {
          apikey: KEY,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body && !isBlob ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        body: body ? (isBlob ? body : JSON.stringify(body)) : undefined,
        cache: 'no-store'
      });
    } catch (_) {
      const e = new Error('Sin conexión. Tus datos siguen guardados en este teléfono.');
      e.offline = true;
      throw e;
    }
    if (!res.ok) {
      let info = {};
      try { info = await res.json(); } catch (_) {}
      const msg = info.msg || info.error_description || info.message || info.error || `Error ${res.status}`;
      const e = new Error(MESSAGES[msg] || msg);
      e.status = res.status;
      throw e;
    }
    if (blob) return res.blob();
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  function setSession(data) {
    S.meta.session = {
      access: data.access_token,
      refresh: data.refresh_token,
      expires: Date.now() + (data.expires_in || 3600) * 1000,
      user: { id: data.user.id, email: data.user.email }
    };
    keep();
  }

  let refreshing = null;
  function refresh() {
    if (!refreshing) {
      refreshing = raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session().refresh } })
        .then(setSession)
        .catch(e => {
          // Sin señal se conserva la sesión; solo se cierra si el servidor la rechaza
          if (!e.offline && e.status >= 400 && e.status < 500) { delete S.meta.session; keep(); changed(); }
          throw e;
        })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function api(path, opts = {}) {
    if (!session()) throw new Error('Inicia sesión para sincronizar.');
    if (session().expires - Date.now() < 60000) await refresh();
    try {
      return await raw(path, { ...opts, token: session().access });
    } catch (e) {
      if (e.status !== 401) throw e;
      await refresh();
      return raw(path, { ...opts, token: session().access });
    }
  }

  // ---- Progreso ----
  function snapshot() {
    const data = { ...state };
    delete data.audioCtx;
    delete data.ambientTimer;
    return JSON.parse(JSON.stringify(data));
  }
  function fingerprint(data) {
    const clean = {};
    Object.keys(data).sort().forEach(k => { if (!VOLATILE.includes(k)) clean[k] = data[k]; });
    const s = JSON.stringify(clean);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return `${s.length}:${h >>> 0}`;
  }
  const fetchRemote = async () => (await api('/rest/v1/game_saves?select=data,version,updated_at,device_id'))[0] || null;

  async function backup(label) {
    try { await HPStore.put('kv', { id: 'backup', label, at: new Date().toISOString(), data: localStorage.getItem(SAVE) }); } catch (_) {}
  }

  function applyRemote(remote) {
    window.HP_FREEZE = true;
    try {
      localStorage.setItem(SAVE, JSON.stringify(remote.data));
    } catch (e) {
      window.HP_FREEZE = false;
      throw new Error('No hay espacio en el teléfono para bajar tu progreso.');
    }
    S.meta.owner = userId();
    S.meta.base = remote.version;
    S.meta.print = fingerprint(remote.data);
    keep();
    location.reload();
  }

  async function push() {
    if (!state.hatched || S.conflict) return;
    const data = snapshot(), print = fingerprint(data);
    if (S.meta.owner === userId() && print === S.meta.print) return;
    const rows = await api('/rest/v1/rpc/save_game', { method: 'POST', body: { p_data: data, p_base_version: S.meta.owner === userId() ? S.meta.base || 0 : 0, p_device: S.meta.device } });
    const r = rows[0];
    if (r.conflict) { await reconcile(); return; }
    S.meta.owner = userId();
    S.meta.base = r.saved_version;
    S.meta.print = print;
    keep();
  }

  async function reconcile() {
    const uid = userId();
    const remote = await fetchRemote();
    const otherPerson = S.meta.owner && S.meta.owner !== uid;

    if (otherPerson) {
      // El progreso de otra cuenta nunca se sube a esta
      await backup('cuenta anterior');
      await HPStore.clear('events');
      await HPStore.clear('media');
      S.meta.pulled = null;
      S.meta.tombs = [];
      if (remote) return applyRemote(remote);
      window.HP_FREEZE = true;
      localStorage.removeItem(SAVE);
      S.meta.owner = uid; S.meta.base = 0; S.meta.print = null;
      keep();
      return location.reload();
    }
    if (!remote) {
      S.meta.base = 0; S.meta.print = null; S.meta.owner = null; keep();
      return push();
    }
    if (S.meta.owner === uid && remote.version === S.meta.base) return push();

    const localData = state.hatched ? snapshot() : null;
    const localPrint = localData ? fingerprint(localData) : null;
    if (localData && localPrint === fingerprint(remote.data)) {
      S.meta.owner = uid; S.meta.base = remote.version; S.meta.print = localPrint; keep();
      return;
    }
    const localChanged = localData && (S.meta.owner !== uid || localPrint !== S.meta.print);
    if (!localChanged) return applyRemote(remote);
    S.conflict = { remote, local: localData };
    changed();
    if (window.HPAccount) HPAccount.open();
  }

  async function resolve(choice) {
    const c = S.conflict;
    if (!c) return;
    S.conflict = null;
    if (choice === 'cloud') {
      await backup('versión del teléfono');
      return applyRemote(c.remote);
    }
    S.meta.owner = userId(); S.meta.base = c.remote.version; S.meta.print = null; keep();
    await sync();
  }

  // ---- Historial y archivos ----
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/wav': 'wav' };

  async function syncEvents() {
    const uid = userId();

    // 1) borrados pendientes
    for (const t of [...(S.meta.tombs || [])]) {
      if (t.owner && t.owner !== uid) continue;
      if (t.path) await api(`/storage/v1/object/proofs/${t.path}`, { method: 'DELETE' }).catch(e => { if (e.offline) throw e; });
      await api(`/rest/v1/events?id=eq.${encodeURIComponent(t.id)}`, { method: 'DELETE' });
      S.meta.tombs = S.meta.tombs.filter(x => x.id !== t.id); keep();
    }

    // 2) subir lo nuevo (si un registro falla, los demás siguen)
    for (const ev of await HPStore.all('events')) {
      if (ev.synced || (ev.owner && ev.owner !== uid)) continue;
      try {
        let path = ev.mediaPath;
        if (ev.media && !path) {
          const item = await HPStore.get('media', ev.id);
          const type = ev.media.type, ext = EXT[type];
          if (item && ext) {
            path = `${uid}/${ev.id}.${ext}`;
            await api(`/storage/v1/object/proofs/${path}`, { method: 'POST', body: new Blob([item.blob], { type }), headers: { 'Content-Type': type, 'x-upsert': 'true' } });
          }
        }
        await api('/rest/v1/events?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: { id: ev.id, user_id: uid, kind: ev.kind, title: ev.title, detail: ev.detail || {}, amount: ev.amount, media_path: path, media_type: ev.media ? ev.media.type : null, occurred_at: ev.at }
        });
        await HPStore.put('events', { ...ev, owner: uid, mediaPath: path, synced: 1 });
      } catch (e) {
        if (e.offline || e.status === 401) throw e;
        S.error = `No se pudo subir “${ev.title}”: ${e.message}`;
      }
    }

    // 3) bajar lo que se registró en otros teléfonos
    for (;;) {
      const since = S.meta.pulled ? `&created_at=gt.${encodeURIComponent(S.meta.pulled)}` : '';
      const rows = await api(`/rest/v1/events?select=*&order=created_at.asc&limit=500${since}`);
      for (const r of rows) {
        if ((S.meta.tombs || []).some(t => t.id === r.id) || await HPStore.get('events', r.id)) continue;
        await HPStore.put('events', {
          id: r.id, kind: r.kind, title: r.title, detail: r.detail, amount: r.amount == null ? null : Number(r.amount),
          at: r.occurred_at, media: r.media_path ? { type: r.media_type || '', size: 0 } : null,
          mediaPath: r.media_path, owner: uid, synced: 1
        });
      }
      if (rows.length) { S.meta.pulled = rows[rows.length - 1].created_at; keep(); }
      if (rows.length < 500) break;
    }
  }

  // ---- Orquestación ----
  async function sync() {
    if (!enabled || !session() || S.busy || S.conflict) return;
    S.busy = true; S.status = 'syncing'; S.error = ''; changed();
    try {
      await reconcile();
      if (!S.conflict) await syncEvents();
      S.meta.lastSync = Date.now(); keep();
      S.status = 'ok';
    } catch (e) {
      S.status = e.offline ? 'offline' : 'error';
      S.error = e.message;
    } finally {
      S.busy = false; changed();
    }
  }
  function queue() {
    if (!enabled || !session()) return;
    clearTimeout(S.timer);
    S.timer = setTimeout(sync, 3000);
  }

  function boot() {
    if (!enabled || S.booted) return;
    S.booted = true;
    // Enlace del correo (confirmar cuenta o recuperar contraseña)
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get('access_token')) {
      const token = hash.get('access_token');
      raw('/auth/v1/user', { token }).then(user => {
        setSession({ access_token: token, refresh_token: hash.get('refresh_token'), expires_in: Number(hash.get('expires_in')), user });
        S.recovery = hash.get('type') === 'recovery';
        history.replaceState(null, '', location.pathname + location.search);
        if (window.HPAccount) HPAccount.open();
        sync();
      }).catch(() => {});
    } else {
      sync();
    }
    setInterval(() => { if (!document.hidden) sync(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) sync(); });
    window.addEventListener('online', sync);
  }

  return {
    enabled, userId, sync, queue, resolve, boot,
    // Token vigente para llamar a funciones del servidor (null si no hay sesión)
    async token() {
      if (!session()) return null;
      try { if (session().expires - Date.now() < 60000) await refresh(); } catch (_) { return null; }
      return session() ? session().access : null;
    },
    info: () => ({ enabled, status: S.status, error: S.error, email: session() ? session().user.email : null, lastSync: S.meta.lastSync || 0, conflict: S.conflict, recovery: S.recovery }),

    async signUp(email, password) {
      const data = await raw(`/auth/v1/signup?redirect_to=${encodeURIComponent(location.origin + location.pathname)}`, { method: 'POST', body: { email, password } });
      if (!data.access_token) return 'confirm';
      setSession(data); changed(); await sync();
      return 'ok';
    },
    async signIn(email, password) {
      setSession(await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
      changed(); await sync();
    },
    recover: email => raw(`/auth/v1/recover?redirect_to=${encodeURIComponent(location.origin + location.pathname)}`, { method: 'POST', body: { email } }),
    async setPassword(password) {
      await api('/auth/v1/user', { method: 'PUT', body: { password } });
      S.recovery = false; changed();
    },
    async signOut() {
      await sync();
      try { await api('/auth/v1/logout?scope=local', { method: 'POST' }); } catch (_) {}
      delete S.meta.session; S.conflict = null; S.status = 'idle'; keep(); changed();
    },
    // Borra la cuenta y todo lo guardado en la nube. Lo del teléfono se conserva.
    async deleteAccount() {
      const uid = userId();
      const rows = await api('/rest/v1/events?select=media_path&media_path=not.is.null&limit=10000');
      const paths = rows.map(r => r.media_path);
      for (let i = 0; i < paths.length; i += 100) await api('/storage/v1/object/proofs', { method: 'DELETE', body: { prefixes: paths.slice(i, i + 100) } });
      await api('/rest/v1/rpc/delete_my_account', { method: 'POST', body: {} });
      for (const ev of await HPStore.all('events')) if (ev.owner === uid) await HPStore.put('events', { ...ev, owner: null, mediaPath: null, synced: 0 });
      S.meta = { device: S.meta.device }; S.status = 'idle'; keep(); changed();
    },
    async download(path) {
      if (!enabled || !session()) return null;
      return api(`/storage/v1/object/authenticated/proofs/${path}`, { blob: true });
    },
    forget(ev) {
      if (!ev.synced) return;
      S.meta.tombs = [...(S.meta.tombs || []), { id: ev.id, path: ev.mediaPath, owner: ev.owner }];
      keep(); queue();
    }
  };
})();
