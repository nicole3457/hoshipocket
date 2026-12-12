// Prueba de punta a punta con Playwright, sin servidor: la app se sirve desde el disco
// por intercepción y Supabase se simula en memoria. Se ejecuta con la herramienta de
// Playwright (recibe `page`). Cámara y micrófono son simulados; el GPS es emulado.
async page => {
  const ROOT = '.'; // carpeta del proyecto (ejecuta la prueba desde ahí)
  const APP = 'https://hoshipocket.test';
  const API = 'https://mock.supabase.test';
  const results = [], errors = [];
  const check = (name, ok, extra) => results.push((ok ? 'PASS ' : 'FAIL ') + name + (ok || extra === undefined ? '' : ' → ' + JSON.stringify(extra)));

  // ---------- Supabase simulado ----------
  const db = { users: new Map(), saves: new Map(), events: new Map(), files: new Map(), seq: 0 };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const json = (route, status, body) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) });
  const uidOf = req => (req.headers().authorization || '').replace('Bearer tok-', '');
  const sessionFor = u => ({ access_token: 'tok-' + u.id, refresh_token: 'ref-' + u.id, expires_in: 3600, user: { id: u.id, email: u.email } });
  async function mockApi(route) {
    const req = route.request(), url = new URL(req.url()), m = req.method(), p = url.pathname;
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    let body = {};
    if (!p.startsWith('/storage/')) { try { body = req.postDataJSON() || {}; } catch (_) {} }
    if (p === '/auth/v1/signup') {
      if (db.users.has(body.email)) return json(route, 422, { msg: 'User already registered' });
      const u = { id: '00000000-0000-4000-8000-' + String(++db.seq).padStart(12, '0'), email: body.email, pass: body.password };
      db.users.set(body.email, u);
      return json(route, 200, sessionFor(u));
    }
    if (p === '/auth/v1/token') {
      const u = [...db.users.values()].find(x => url.searchParams.get('grant_type') === 'password' ? x.email === body.email && x.pass === body.password : 'ref-' + x.id === body.refresh_token);
      return u ? json(route, 200, sessionFor(u)) : json(route, 400, { error_description: 'Invalid login credentials' });
    }
    if (p === '/auth/v1/logout') return json(route, 204);
    const uid = uidOf(req);
    if (![...db.users.values()].some(u => u.id === uid)) return json(route, 401, { message: 'JWT expired' });
    if (p === '/functions/v1/verify-proof') {
      db.aiCalls = (db.aiCalls || 0) + 1;
      return /NO/.test(body.task) ? json(route, 200, { ok: false, reason: 'No veo nada relacionado con la tarea.' }) : json(route, 200, { ok: true, reason: 'Se ve bien.' });
    }
    if (p === '/rest/v1/game_saves') return json(route, 200, db.saves.has(uid) ? [db.saves.get(uid)] : []);
    if (p === '/rest/v1/rpc/save_game') {
      const cur = db.saves.get(uid), v = cur ? cur.version : 0;
      if (body.p_base_version !== v) return json(route, 200, [{ saved_version: v, conflict: true }]);
      db.saves.set(uid, { data: body.p_data, version: v + 1, updated_at: new Date().toISOString(), device_id: body.p_device });
      return json(route, 200, [{ saved_version: v + 1, conflict: false }]);
    }
    if (p === '/rest/v1/rpc/delete_my_account') {
      for (const [k, u] of db.users) if (u.id === uid) db.users.delete(k);
      db.saves.delete(uid);
      for (const [k, e] of db.events) if (e.user_id === uid) db.events.delete(k);
      return json(route, 204);
    }
    if (p === '/rest/v1/events') {
      const mine = [...db.events.values()].filter(e => e.user_id === uid);
      if (m === 'POST') {
        if (body.user_id !== uid) return json(route, 403, { message: 'rls' });
        if (!db.events.has(body.id)) db.events.set(body.id, { ...body, created_at: new Date(Date.UTC(2026, 0, 1) + ++db.seq * 1000).toISOString() });
        return json(route, 201);
      }
      if (m === 'DELETE') { const id = url.searchParams.get('id').slice(3); if ((db.events.get(id) || {}).user_id === uid) db.events.delete(id); return json(route, 204); }
      let rows = mine.sort((a, b) => a.created_at.localeCompare(b.created_at));
      const since = url.searchParams.get('created_at');
      if (since) rows = rows.filter(r => r.created_at > since.slice(3));
      if (url.searchParams.get('select') === 'media_path') rows = rows.filter(r => r.media_path);
      return json(route, 200, rows);
    }
    if (p.startsWith('/storage/v1/object/')) {
      const key = p.replace('/storage/v1/object/', '').replace('authenticated/', '');
      if (m === 'DELETE' && key === 'proofs') { for (const k of req.postDataJSON().prefixes) db.files.delete('proofs/' + k); return json(route, 200, []); }
      if (!key.startsWith('proofs/' + uid + '/')) return json(route, 403, { message: 'rls' });
      if (m === 'POST') { db.files.set(key, { body: req.postDataBuffer(), type: req.headers()['content-type'] }); return json(route, 200, {}); }
      if (m === 'DELETE') { db.files.delete(key); return json(route, 200, {}); }
      const f = db.files.get(key);
      return f ? route.fulfill({ status: 200, headers: { ...cors, 'content-type': f.type }, body: f.body }) : json(route, 404, { message: 'not found' });
    }
    return json(route, 404, { message: 'ruta no simulada ' + p });
  }

  // ---------- Un "teléfono" ----------
  const fakeDevices = () => {
    try { Object.defineProperty(navigator, 'serviceWorker', { value: undefined, configurable: true }); delete Object.getPrototypeOf(navigator).serviceWorker; } catch (_) {}
    const md = navigator.mediaDevices;
    if (!md) return;
    window.__streams = [];
    md.getUserMedia = async c => {
      window.__gum = (window.__gum || 0) + 1;
      let stream;
      if (c.video) {
        const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
        const g = cv.getContext('2d'); let n = 0;
        const draw = () => {
          const mode = window.__cam || 'normal';
          if (mode === 'dark') { g.fillStyle = '#050505'; g.fillRect(0, 0, 640, 480); return; }
          g.fillStyle = n++ % 2 ? '#9B8BF2' : '#F58DB7'; g.fillRect(0, 0, 640, 480);
          g.fillStyle = '#fff';
          if (mode === 'other') { for (let i = 0; i < 6; i++) g.fillRect(40 + i * 100, 60 + (i % 2) * 220, 60, 160); }
          else g.fillRect(200, 150, 240, 180);
        };
        draw();
        const t = setInterval(draw, 60);
        stream = cv.captureStream(15);
        requestAnimationFrame(draw);
        stream.getTracks()[0].addEventListener('ended', () => clearInterval(t));
      } else {
        const ac = new AudioContext(), osc = ac.createOscillator(), gain = ac.createGain(), dst = ac.createMediaStreamDestination();
        gain.gain.value = window.__silent ? 0 : 1;
        osc.connect(gain); gain.connect(dst); osc.start(); ac.resume(); stream = dst.stream;
      }
      window.__streams.push(stream);
      return stream;
    };
  };
  async function device(context, cloud) {
    await context.route(APP + '/**', route => {
      let path = new URL(route.request().url()).pathname;
      if (path === '/') path = '/index.html';
      if (cloud && path === '/js/config.js') return route.fulfill({ contentType: 'text/javascript', body: `window.HP_CONFIG={supabaseUrl:'${API}',supabaseKey:'public-test-key'};` });
      return route.fulfill({ path: ROOT + decodeURIComponent(path) }).catch(() => route.fulfill({ status: 404, body: '' }));
    });
    await context.route(API + '/**', mockApi);
    await context.route(/fonts\.(googleapis|gstatic)\.com|images\.unsplash\.com/, r => r.fulfill({ status: 200, body: '' }));
    await context.addInitScript(fakeDevices);
    await context.grantPermissions(['geolocation', 'camera', 'microphone'], { origin: APP });
    await context.setGeolocation({ latitude: -12.1000, longitude: -77.0300, accuracy: 8 });
    const pg = await context.newPage();
    await pg.setViewportSize({ width: 390, height: 844 });
    pg.on('pageerror', e => errors.push(e.message));
    pg.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
    pg.on('dialog', d => d.accept());
    await pg.goto(APP + '/index.html');
    await pg.waitForFunction(() => window.HPHistory && typeof state !== 'undefined');
    return pg;
  }
  const hatch = async pg => {
    await pg.evaluate(() => { state.hatched = true; state.tourDone = true; state.creatureKey = 'water_creativo'; state.petName = 'Mochi'; saveGame(); });
    await pg.reload();
    await pg.waitForFunction(() => state.hatched);
    await pg.waitForTimeout(600);
  };
  const events = pg => pg.evaluate(async () => (await HPStore.all('events')).map(e => ({ kind: e.kind, title: e.title, detail: e.detail, amount: e.amount, media: e.media, synced: e.synced })));
  const camReady = (pg, where = 'b') => pg.waitForSelector('#proofShot:not([disabled])', { timeout: 8000 }).catch(async () => {
    results.push('DIAG ' + where + ' ' + JSON.stringify(await pg.evaluate(() => ({ modal: !document.getElementById('modalProof').classList.contains('hidden'), msg: (document.getElementById('proofCamMsg') || {}).textContent, ready: (document.getElementById('proofVideo') || {}).readyState, step: state.routines[0].title, t: Math.round(performance.now()), gum: window.__gum, streams: window.__streams.length, live: window.__streams.filter(x => x.getTracks().some(t => t.readyState === 'live')).length, token: PF.token, stream: !!PF.stream })).catch(e => 'eval ' + e.message)));
    throw new Error('cámara no lista');
  });
  const done = (pg, i) => pg.evaluate(i => state.routines[0].steps[i].done, i);
  const open = async (pg, i) => { await pg.bringToFront(); return pg.evaluate(i => openProof(state.routines[0].id, state.routines[0].steps[i].id), i); };

  const browser = page.context().browser();
  const contexts = [];
  const newContext = async () => { const c = await browser.newContext(); contexts.push(c); return c; };

  try {
    // ===================== MODO LOCAL =====================
    const a = await device(await newContext(), false);
    await hatch(a);
    await a.evaluate(() => {
      openCreateRoutine();
      document.getElementById('newRtTitle').value = 'Prueba total';
      NR.steps = [['Foto del escritorio', 'photo', ''], ['Resumen', 'text', '10'], ['Inglés', 'audio', '2'], ['Correr', 'gps', '0.05'], ['Reloj', 'gpx', '1'], ['Gimnasio', 'place', ''], ['Estudiar', 'focus', '0.05'], ['Foto repetida', 'photo', '']].map(x => ({ text: x[0], type: x[1], param: x[2] }));
      createNewRoutine();
    });

    // Foto oscura: se rechaza
    await a.evaluate(() => { window.__cam = 'dark'; });
    await open(a, 0);
    await a.waitForSelector('#proofShot:not([disabled])', { timeout: 8000 });
    await a.waitForTimeout(300);
    await a.click('#proofShot');
    await a.waitForTimeout(400);
    check('foto oscura: no valida y explica', !(await done(a, 0)) && /oscura/.test(await a.textContent('#proofStatus')), await a.textContent('#proofStatus'));
    await a.evaluate(() => { window.__cam = 'normal'; });
    await a.waitForTimeout(300);

    // Foto
    await a.click('#proofShot');
    await a.waitForFunction(() => state.routines[0].steps[0].done, null, { timeout: 5000 }).catch(() => {});
    await a.waitForTimeout(400);
    let ev = await events(a);
    const foto = ev.find(e => e.title === 'Foto del escritorio');
    check('foto: valida y guarda la imagen', (await done(a, 0)) && foto && foto.media && foto.media.type === 'image/jpeg' && foto.media.size > 500, foto);
    check('foto: la cámara se apaga', await a.evaluate(() => window.__streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));

    // Foto repetida: se rechaza; otra escena sí pasa
    await open(a, 7);
    await a.waitForSelector('#proofShot:not([disabled])', { timeout: 8000 });
    await a.waitForTimeout(300);
    await a.click('#proofShot');
    await a.waitForTimeout(500);
    check('foto repetida: no valida', !(await done(a, 7)) && /igual/.test(await a.textContent('#proofStatus')), await a.textContent('#proofStatus'));
    await a.evaluate(() => { window.__cam = 'other'; });
    await a.waitForTimeout(1200);
    await a.click('#proofShot');
    await a.waitForFunction(() => state.routines[0].steps[7].done, null, { timeout: 4000 }).catch(async () => results.push('DIAG distinta ' + await a.textContent('#proofStatus')));
    check('foto distinta: valida', await done(a, 7));
    await a.evaluate(() => { window.__cam = 'normal'; });

    // Cerrar antes de tomar la foto
    await open(a, 6);
    await a.evaluate(() => closeModal('modalProof'));
    check('cerrar la ventana no valida', !(await done(a, 6)));

    // Resumen
    await open(a, 1);
    await a.fill('#proofText', 'solo tres palabras');
    check('texto: exige el mínimo', await a.locator('#proofSend').isDisabled());
    await a.fill('#proofText', Array.from({ length: 30 }, () => 'hola hola estudie').join(' '));
    await a.click('#proofSend');
    await a.waitForTimeout(300);
    check('texto de relleno: no valida', !(await done(a, 1)) && /repit|repite/i.test(await a.textContent('#txtStatus')), await a.textContent('#txtStatus'));
    await a.fill('#proofText', Array.from({ length: 40 }, () => 'xkcd qwrt').join(' '));
    await a.click('#proofSend');
    await a.waitForTimeout(300);
    check('texto al azar: no valida', !(await done(a, 1)), await a.textContent('#txtStatus'));
    const essay = Array.from({ length: 200 }, (_, i) => 'palabra' + i).join(' ');
    await a.fill('#proofText', essay);
    await a.click('#proofSend');
    await a.waitForTimeout(400);
    ev = await events(a);
    check('texto: guarda el resumen completo', (await done(a, 1)) && (ev.find(e => e.title === 'Resumen') || { detail: {} }).detail.text === essay);

    // Audio cancelado a medias
    await open(a, 2);
    await a.click('#audBtn');
    await a.waitForTimeout(2500);
    await a.evaluate(() => closeModal('modalProof'));
    await a.waitForTimeout(600);
    check('audio: cerrar mientras graba no valida', !(await done(a, 2)));
    // Audio en silencio: no cuenta
    await a.evaluate(() => { window.__silent = true; });
    await open(a, 2);
    await a.click('#audBtn');
    await a.waitForTimeout(2600);
    await a.click('#audBtn');
    await a.waitForTimeout(700);
    check('audio en silencio: no valida', !(await done(a, 2)) && /voz 0 s/.test(await a.textContent('#audBtn')), await a.textContent('#audBtn'));
    await a.evaluate(() => { window.__silent = false; closeModal('modalProof'); });
    // Audio corto y audio completo
    await open(a, 2);
    await a.click('#audBtn');
    await a.waitForTimeout(500);
    await a.click('#audBtn');
    await a.waitForTimeout(500);
    check('audio: muy corto no valida', !(await done(a, 2)) && /de 2 s/.test(await a.textContent('#audBtn')), await a.textContent('#audBtn'));
    await a.click('#audBtn');
    await a.waitForTimeout(2600);
    await a.click('#audBtn');
    await a.waitForTimeout(900);
    ev = await events(a);
    const audio = ev.find(e => e.title === 'Inglés');
    check('audio: graba, valida y guarda el sonido', (await done(a, 2)) && audio && audio.media && /^audio\//.test(audio.media.type) && audio.media.size > 1000, audio);
    check('audio: el micrófono se apaga', await a.evaluate(() => window.__streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));

    // GPS
    await open(a, 3);
    await a.click('#gpsBtn');
    for (let i = 1; i <= 8; i++) { await a.waitForTimeout(1100); await a.context().setGeolocation({ latitude: -12.1000 + i * 0.00009, longitude: -77.0300, accuracy: 8 }); }
    await a.waitForTimeout(700);
    await a.click('#gpsBtn');
    await a.waitForTimeout(500);
    ev = await events(a);
    const gps = ev.find(e => e.title === 'Correr');
    check('GPS: mide la distancia y guarda el recorrido', (await done(a, 3)) && gps && gps.detail.km >= 0.05 && gps.detail.route.length > 3, gps && gps.detail);

    // Archivo del reloj
    const gpx = (when, pts) => '<?xml version="1.0"?><gpx><trk><trkseg>' + Array.from({ length: pts }, (_, i) => `<trkpt lat="${-12.1 + i * 0.001}" lon="-77.03"><time>${new Date(when - (pts - i) * 60000).toISOString()}</time></trkpt>`).join('') + '</trkseg></trk></gpx>';
    await open(a, 4);
    await a.setInputFiles('#gpxFile', { name: 'viejo.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx(Date.now() - 3 * 86400000, 20)) }).catch(async () => {
      await a.evaluate(t => { const dt = new DataTransfer(); dt.items.add(new File([t], 'viejo.gpx')); const i = document.getElementById('gpxFile'); i.files = dt.files; i.dispatchEvent(new Event('change')); }, gpx(Date.now() - 3 * 86400000, 20));
    });
    await a.waitForTimeout(300);
    check('reloj: rechaza una carrera antigua', (await a.locator('#gpxOk').count()) === 0);
    await a.evaluate(t => { const dt = new DataTransfer(); dt.items.add(new File([t], 'hoy.gpx')); const i = document.getElementById('gpxFile'); i.files = dt.files; i.dispatchEvent(new Event('change')); }, gpx(Date.now(), 20));
    await a.click('#gpxOk');
    await a.waitForTimeout(300);
    check('reloj: valida una carrera de hoy', await done(a, 4));

    // Lugar
    await open(a, 5);
    await a.fill('#plName', 'Mi gimnasio');
    await a.click('#plBtn');
    await a.waitForTimeout(700);
    await a.context().setGeolocation({ latitude: -12.2, longitude: -77.03, accuracy: 8 });
    await a.waitForTimeout(200);
    await a.click('#plBtn');
    await a.waitForTimeout(700);
    check('lugar: lejos no valida', !(await done(a, 5)));
    await a.context().setGeolocation({ latitude: -12.0993, longitude: -77.03, accuracy: 8 });
    await a.waitForTimeout(200);
    await a.click('#plBtn');
    await a.waitForTimeout(900);
    check('lugar: check-in en el sitio valida', await done(a, 5), await a.textContent('#plInfo').catch(() => null));

    // Enfoque
    await open(a, 6);
    await a.click('#fcBtn');
    await a.waitForFunction(() => state.routines[0].steps[6].done, null, { timeout: 9000 }).catch(() => {});
    check('enfoque: termina y valida', await done(a, 6));

    // Dinero
    await a.evaluate(() => { openTxModal('expense'); document.getElementById('txAmt').value = '23.50'; saveTransaction(); });
    await a.waitForTimeout(2600);
    ev = await events(a);
    check('gasto: entra al historial una sola vez', ev.filter(e => e.kind === 'movement').length === 1, ev.filter(e => e.kind === 'movement'));

    // Saldo real: queda registrado en el historial
    await a.evaluate(() => { openAccount(state.accounts[0].id); document.getElementById('accBal').value = '1234.50'; saveAccount(); });
    await a.waitForTimeout(300);
    ev = await events(a);
    check('saldo real: se guarda y queda en el historial', (await a.evaluate(() => state.accounts[0].balance)) === 1234.5 && ev.some(e => e.detail && e.detail.type === 'adjust' && e.amount === 1234.5), { bal: await a.evaluate(() => state.accounts.map(x => x.balance)), adj: ev.filter(e => e.detail && e.detail.type === 'adjust') });

    // Persistencia
    const before = (await events(a)).length;
    await a.reload();
    await a.waitForFunction(() => state.hatched);
    await a.waitForTimeout(2600);
    check('al recargar se conserva el progreso', await a.evaluate(() => state.routines[0].title === 'Prueba total' && state.routines[0].steps.every(s => s.done)));
    check('al recargar el historial no se duplica', (await events(a)).length === before, [before, (await events(a)).length]);
    await a.evaluate(() => HPHistory.open());
    await a.waitForSelector('#histList .hist-img', { timeout: 5000 }).catch(() => {});
    check('historial: muestra las fotos', (await a.locator('#histList .hist-img').count()) === 2);
    await a.click('#histList [data-media]');
    await a.waitForSelector('#histList audio', { timeout: 5000 }).catch(() => {});
    const dur = await a.evaluate(async () => { const el = document.querySelector('#histList audio'); if (!el) return 'sin audio'; await new Promise(r => { if (el.readyState >= 1) r(); else { el.onloadedmetadata = r; el.onerror = r; setTimeout(r, 3000); } }); return el.error ? 'error' : el.readyState; });
    check('historial: el audio se puede reproducir', typeof dur === 'number' && dur >= 1, dur);

    // Copia de seguridad
    const backup = await a.evaluate(async () => { window.__bk = await HPAccount.buildBackup(); return { ev: __bk.events.length, media: __bk.media.length }; });
    check('copia: incluye historial, fotos y audio', backup.ev === before && backup.media === 3, backup);
    check('copia: rechaza archivos ajenos', await a.evaluate(() => HPAccount.restore({ hola: 1 }).then(() => false, () => true)));

    // Nuevo día: las rutinas diarias vuelven a empezar
    const reset = await a.evaluate(() => { state.routinePeriod.daily = '2000-01-01'; state.daily.date = '2000-01-01'; ensureToday(); return state.routines[0].steps.every(s => !s.done); });
    check('al día siguiente la rutina diaria se reinicia', reset);
    await a.evaluate(() => { closeModal('modalHistory'); HPAccount.open(); });
    check('sin configurar muestra modo local', /Modo local/.test(await a.textContent('#cloudBody')));

    // ===================== CON CUENTA =====================
    const b = await device(await newContext(), true);
    await hatch(b);
    await open(b, 0).catch(() => {});
    await b.evaluate(() => { closeModal('modalProof'); openCreateRoutine(); document.getElementById('newRtTitle').value = 'Nube'; NR.steps = [{ text: 'Foto nube', type: 'photo', param: '' }]; createNewRoutine(); });
    await open(b, 0);
    await camReady(b);
    await b.click('#proofShot');
    await b.waitForTimeout(800);
    await b.evaluate(() => HPAccount.open());
    await b.fill('#acEmail', 'prueba@ejemplo.test');
    await b.fill('#acPass', 'clave-de-prueba-1');
    await b.click('button[value="up"]');
    await b.waitForFunction(() => HPCloud.info().status === 'ok', null, { timeout: 8000 }).catch(() => {});
    check('cuenta: se crea y sube el progreso', db.saves.size === 1, await b.evaluate(() => HPCloud.info()));
    check('cuenta: sube la foto y su registro', [...db.events.values()].some(e => e.title === 'Foto nube' && e.media_path) && db.files.size === 1, { ev: db.events.size, files: db.files.size });

    // Revisión con IA (simulada): rechaza una foto que no corresponde, aprueba la que sí
    await b.evaluate(() => { openCreateRoutine(); document.getElementById('newRtTitle').value = 'IA'; NR.steps = [{ text: 'Foto NO relacionada', type: 'photo', param: '' }, { text: 'Foto del libro', type: 'photo', param: '' }]; createNewRoutine(); window.__cam = 'other'; });
    await open(b, 0);
    await camReady(b);
    await b.waitForTimeout(300);
    await b.click('#proofShot');
    await b.waitForTimeout(1200);
    check('IA: rechaza la foto que no corresponde', !(await done(b, 0)) && /relacionado/.test(await b.textContent('#proofStatus')), await b.textContent('#proofStatus'));
    await b.evaluate(() => { closeModal('modalProof'); window.__cam = 'normal'; state.proofHashes = []; });
    await open(b, 1);
    await camReady(b);
    await b.waitForTimeout(300);
    await b.click('#proofShot');
    await b.waitForTimeout(1200);
    const ia = (await events(b)).find(e => e.title === 'Foto del libro');
    check('IA: aprueba y marca la prueba', (await done(b, 1)) && ia && ia.detail.verified === 'ia', ia && ia.detail);

    // Segundo teléfono nuevo
    const c = await device(await newContext(), true);
    await c.evaluate(() => { HPAccount.open(); });
    await c.evaluate(async () => { await HPCloud.signIn('prueba@ejemplo.test', 'clave-de-prueba-1'); }).catch(() => {});
    await c.waitForFunction(() => typeof state !== 'undefined' && state.hatched && window.HPCloud && HPCloud.info().status === 'ok', null, { timeout: 12000 }).catch(() => {});
    check('otro teléfono: recupera el progreso', await c.evaluate(() => state.hatched && state.routines.some(r => r.title === 'Nube')));
    await c.evaluate(() => HPHistory.open());
    await c.waitForSelector('#histList .hist-img', { timeout: 6000 }).catch(() => {});
    check('otro teléfono: descarga la foto', (await c.locator('#histList .hist-img').count()) === 1);
    await c.evaluate(() => closeModal('modalHistory'));

    // Conflicto: los dos cambian sin haberse sincronizado
    await c.evaluate(async () => { state.stardust = 777; await HPCloud.sync(); });
    await b.evaluate(async () => { state.stardust = 555; await HPCloud.sync(); });
    check('conflicto: pregunta y no pisa la nube', await b.evaluate(() => !!HPCloud.info().conflict) && [...db.saves.values()][0].data.stardust === 777, [...db.saves.values()][0].data.stardust);
    await b.evaluate(() => HPCloud.resolve('cloud'));
    await b.waitForTimeout(2500);
    check('conflicto: se puede elegir la nube', await b.evaluate(() => state.stardust === 777 && !HPCloud.info().conflict), await b.evaluate(() => [state.stardust, HPCloud.info()]));

    // Borrar del historial
    const filesBefore = db.files.size;
    await b.evaluate(async () => { const e = (await HPStore.all('events')).find(x => x.title === 'Foto nube'); await HPHistory.remove(e.id); await HPCloud.sync(); });
    check('borrar del historial borra en la nube', db.files.size === filesBefore - 1 && ![...db.events.values()].some(e => e.title === 'Foto nube'));

    // Contraseña mala
    const bad = await c.evaluate(() => HPCloud.signIn('prueba@ejemplo.test', 'mala-clave').then(() => 'entró', e => e.message));
    check('contraseña incorrecta: mensaje claro', bad === 'Correo o contraseña incorrectos.', bad);

    // Sin conexión
    await c.context().unroute(API + '/**');
    await c.context().route(API + '/**', r => r.abort());
    await c.evaluate(async () => { state.stardust = 888; await HPCloud.sync(); });
    check('sin internet: avisa y conserva la sesión', await c.evaluate(() => HPCloud.info().status === 'offline' && !!HPCloud.info().email));
    await c.context().unroute(API + '/**');
    await c.context().route(API + '/**', mockApi);

    // Borrar cuenta
    await b.evaluate(() => HPCloud.deleteAccount());
    check('borrar cuenta limpia la nube', db.users.size === 0 && db.saves.size === 0 && db.events.size === 0 && db.files.size === 0, { u: db.users.size, s: db.saves.size, e: db.events.size, f: db.files.size });
  } catch (e) {
    results.push('FAIL la prueba se detuvo → ' + e.message.slice(0, 600));
  }
  for (const c of contexts) await c.close();
  return { total: results.length, fallos: results.filter(r => !r.startsWith('PASS')), pasan: results.filter(r => r.startsWith('PASS')).length, erroresDeConsola: [...new Set(errors)].slice(0, 10) };
}
