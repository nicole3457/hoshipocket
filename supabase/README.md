# Backend de HoshiPocket (Supabase)

Sin configurar, la app está en **modo local**: todo funciona y se guarda en el teléfono
(progreso, historial, fotos, audios y copia de seguridad en archivo). Con estos pasos se
añaden cuentas y respaldo en la nube.

## 1. Crear el proyecto (lo haces tú, es tu cuenta)

1. Entra a <https://supabase.com>, crea tu cuenta y un proyecto nuevo (plan gratuito).
2. Abre **SQL Editor**, pega todo `migrations/0001_hoshipocket.sql` y pulsa **Run**.

## 2. Conectar la app

1. En **Project Settings → API** copia la *Project URL* y la clave **anon / publishable**.
2. Pégalas en `js/config.js`.

La clave anon es pública: la seguridad la dan las reglas por fila del SQL.
**Nunca** pongas en la app la clave `service_role` ni tu contraseña.

## 3. Publicar (necesario para cámara, micrófono y GPS)

El navegador solo permite cámara, micrófono y GPS en direcciones `https`.
Publica la carpeta en Netlify, Vercel o GitHub Pages y abre ese enlace en el celular.

En Supabase, **Authentication → URL Configuration**, pon ese enlace en *Site URL* y en
*Redirect URLs* (así funcionan los correos de confirmación y de contraseña).

El envío de correos incluido en Supabase es muy limitado; para usuarias reales configura
un SMTP propio en **Authentication → Emails**.

## Qué se guarda

| Dónde | Qué |
|---|---|
| `profiles` | una fila por cuenta |
| `game_saves` | el progreso completo, con número de versión |
| `events` | historial: validaciones, dinero, recuerdos y ánimo |
| Storage `proofs` | fotos y audios privados, una carpeta por persona |

Cada persona solo puede leer y escribir lo suyo (RLS).

## Límites que conviene saber

- Las validaciones se comprueban **en el teléfono**. Sirven como compromiso personal, no
  como prueba a prueba de trampas; si algún día hay premios reales, habrá que verificarlas
  en el servidor.
- Borrar un registro en un teléfono no lo borra de otro que ya lo había descargado.
- No hay conexión automática con bancos, Yape ni relojes.

## Pruebas

- `bash tests/run.sh` prueba el SQL en un PostgreSQL local. Las comprobaciones de
  aislamiento entre cuentas necesitan un servidor, no el modo de un solo usuario.
- `../tests/e2e.js` prueba la app completa con Playwright (Supabase simulado).
