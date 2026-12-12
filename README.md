# HoshiPocket — Bolsillo Estelar

App instalable (PWA): una mascota estelar que te acompaña a crear hábitos y cuidar tus finanzas.

## Qué trae esta versión (service worker `v10`)

- **Mundos que siguen tu reloj:** madrugada, amanecer, día, atardecer y noche, en el fondo y en el ánimo de la mascota.
- **12 criaturas articuladas** con expresiones, perfil al caminar, tentáculos y branquias que se mueven.
- **Tres mundos con capas animadas** (agua, bosque y cielo); los peces huyen si los tocas.
- **Tienda por mundo**, pociones (color, tamaño, metamorfosis), guía visual de energía y puntos, y bestiario animado.
- **Finanzas:** gastos con categorías, ingresos con origen, exportar a CSV, importar movimientos pegando el mensaje de Yape/banco o un CSV, y pagos fijos del mes con calendario y avisos (`.ics`).
- **Validación de rutinas** con foto, resumen escrito, audio, GPS, archivo GPX/TCX, lugar o temporizador de enfoque.
- **Ahorros:** ahorro de toda la vida, alcancías con foto, hitos y ahorro compartido, pausa de 48 horas y costo por uso.

No hay conexión automática con Yape ni con bancos: hace falta un servidor y la autorización de cada banco.

## Cuentas, historial y respaldo

La app guarda en el teléfono el progreso, el historial, las fotos y los audios, y permite
descargar una copia. Para cuentas y respaldo en la nube, sigue `supabase/README.md`.
Cámara, micrófono y GPS solo funcionan abriendo la app desde un enlace `https`.

## Archivos

| Archivo | Para qué |
|---|---|
| `index.html` | La app completa (interfaz y lógica) |
| `css/app.css` | Estilos compilados con Tailwind (no editar a mano) |
| `src/input.css`, `tailwind.config.js` | Fuente de los estilos |
| `manifest.webmanifest` | Nombre, ícono, colores y atajos de la app instalada |
| `sw.js` | Service worker: la app abre sin conexión |
| `icons/` | Íconos (los `.svg` son la fuente de los `.png`) |

## Trabajar en local

```powershell
npm install
npm run build:css
python -m http.server 8123
```

Abre http://localhost:8123. La instalación y el modo sin conexión **no funcionan** abriendo `index.html` con doble clic: necesitan servirse por `http://localhost` o `https://`.

Si agregas clases de Tailwind nuevas en `index.html`, vuelve a correr `npm run build:css` (o `npm run watch:css` mientras trabajas).

## Publicar

Sube la carpeta (sin `node_modules`) a cualquier hosting estático con HTTPS: Netlify, Vercel, GitHub Pages o Cloudflare Pages. Publica siempre después de `npm run build:css`.

**Cada vez que publiques cambios**, sube el número en `VERSION` dentro de `sw.js` (por ejemplo `hoshipocket-v2`) para que los teléfonos descarguen la versión nueva.

## Instalar en el teléfono

- **Android (Chrome):** botón "📲 Instalar HoshiPocket" en Ajustes (⚙️ en Finanzas) o en "Hoy", o menú del navegador → *Instalar app*.
- **iPhone (Safari):** Compartir → *Agregar a inicio*.

Mantén presionado el ícono instalado para ver los atajos: **Hoy**, **Gasto** y **Dividir**.

## Versiones anteriores

- `prototipos/`: prototipos previos, incluida `hoshipocket_v10_pulpito_dibujado.html`, la versión del Pulpito Artista armado con las piezas dibujadas por Daphne.
- `assets/pulpito/`: esas piezas dibujadas (`.webp`), que usa esa versión.

## Datos

Todo se guarda en el navegador del teléfono (`localStorage`). No hay cuentas ni nube todavía: si se borran los datos del navegador, se pierde el progreso.
