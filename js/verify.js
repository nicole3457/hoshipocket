// Revisión de pruebas antes de validar un paso.
// 1) En el teléfono (siempre): foto oscura, tapada o repetida; texto de relleno; audio en silencio.
// 2) Con IA (si hay nube y sesión): que la foto o el texto correspondan a la tarea.
window.HPVerify = (() => {
  // ---------- Foto ----------
  function photoStats(canvas) {
    const S = 48, c = document.createElement('canvas');
    c.width = S; c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(canvas, 0, 0, S, S);
    const d = g.getImageData(0, 0, S, S).data, lum = new Float32Array(S * S);
    let sum = 0;
    for (let i = 0; i < S * S; i++) { lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; sum += lum[i]; }
    const mean = sum / lum.length;
    let v = 0, edges = 0;
    for (let i = 0; i < lum.length; i++) v += (lum[i] - mean) ** 2;
    for (let y = 0; y < S; y++) for (let x = 1; x < S; x++) edges += Math.abs(lum[y * S + x] - lum[y * S + x - 1]);
    return { mean, std: Math.sqrt(v / lum.length), edges: edges / (S * (S - 1)) };
  }

  // Huella de 64 bits (dHash): fotos casi iguales dan huellas casi iguales
  function hash(canvas) {
    const c = document.createElement('canvas');
    c.width = 9; c.height = 8;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(canvas, 0, 0, 9, 8);
    const d = g.getImageData(0, 0, 9, 8).data, L = i => d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += L(y * 9 + x) > L(y * 9 + x + 1) ? '1' : '0';
    return BigInt('0b' + bits).toString(16).padStart(16, '0');
  }
  const distance = (a, b) => { let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; };

  function checkPhoto(canvas, recent = []) {
    const s = photoStats(canvas);
    if (s.mean < 28) return { ok: false, reason: 'La foto salió muy oscura. Busca más luz y vuelve a intentarlo.' };
    if (s.mean > 245 && s.std < 12) return { ok: false, reason: 'La foto salió quemada (toda blanca). Aléjate de la luz directa.' };
    if (s.std < 9 || s.edges < 1.2) return { ok: false, reason: 'No se distingue nada en la foto: parece tapada o de una pared lisa. Enfoca lo que hiciste.' };
    const h = hash(canvas);
    if (recent.some(r => distance(r, h) <= 5)) return { ok: false, reason: 'Esta foto es igual a una que ya usaste. Toma una nueva del momento.', hash: h };
    return { ok: true, hash: h };
  }

  // ---------- Texto ----------
  function checkText(text, need) {
    const words = (String(text).toLowerCase().match(/[\p{L}\p{N}']+/gu) || []);
    if (words.length < need) return { ok: false, reason: `Faltan ${need - words.length} palabras.` };
    const unique = new Set(words).size;
    if (words.length >= 20 && unique / words.length < 0.35) return { ok: false, reason: 'Repites mucho las mismas palabras. Escribe con tus palabras lo que aprendiste.' };
    const counts = {};
    words.forEach(w => { counts[w] = (counts[w] || 0) + 1; });
    if (Math.max(...Object.values(counts)) / words.length > 0.25 && words.length >= 20) return { ok: false, reason: 'Una misma palabra se repite demasiado.' };
    const real = words.filter(w => /[aeiouáéíóúü]/i.test(w) && w.length <= 20).length;
    if (real / words.length < 0.8) return { ok: false, reason: 'Parece texto al azar. Escribe frases de verdad.' };
    const avg = words.reduce((a, w) => a + w.length, 0) / words.length;
    if (avg < 2.5 || avg > 12) return { ok: false, reason: 'El texto no parece un resumen. Escribe frases completas.' };
    return { ok: true };
  }

  // ---------- Audio: cuenta los segundos con voz, no el silencio ----------
  function voiceMeter(analyser) {
    const buf = new Uint8Array(analyser.fftSize);
    // noise = ruido de fondo: baja rápido hacia el silencio y sube muy despacio,
    // así un ventilador constante deja de contar como voz con el tiempo
    let voiced = 0, last = performance.now(), noise = 0.01;
    return {
      tick() {
        const now = performance.now(), dt = (now - last) / 1000;
        last = now;
        analyser.getByteTimeDomainData(buf);
        let s = 0;
        for (let i = 0; i < buf.length; i++) s += ((buf[i] - 128) / 128) ** 2;
        const rms = Math.sqrt(s / buf.length);
        if (rms > Math.max(0.02, noise * 2.2)) voiced += Math.min(dt, 0.5);
        noise = rms < noise ? Math.max(rms, noise * 0.97) : noise * 1.0015 + 0.00001;
        return voiced;
      },
      get voiced() { return voiced; }
    };
  }

  // ---------- IA en el servidor ----------
  async function ai(kind, task, payload) {
    const C = window.HP_CONFIG || {};
    if (!window.HPCloud || !HPCloud.enabled || !HPCloud.userId()) return { skipped: 'sin-cuenta' };
    const token = await HPCloud.token();
    if (!token) return { skipped: 'sin-cuenta' };
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 25000);
    try {
      const res = await fetch(`${String(C.supabaseUrl).replace(/\/+$/, '')}/functions/v1/verify-proof`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: C.supabaseKey, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind, task, ...payload }),
        signal: ctrl.signal
      });
      if (res.status === 404) return { skipped: 'sin-funcion' };
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { skipped: 'error', reason: data.error || `Error ${res.status}` };
      return { ok: !!data.ok, reason: data.reason || '' };
    } catch (_) {
      return { skipped: 'sin-conexion' };
    } finally {
      clearTimeout(t);
    }
  }

  const toBase64 = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

  return { checkPhoto, checkText, voiceMeter, ai, toBase64, hash, distance };
})();
