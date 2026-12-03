# CaBeFlix 🍿

Biblioteca audiovisual personal para dos: un catálogo de películas, series y anime donde cada título tiene su estado, su plataforma, su nota y el avance episodio por episodio, y donde ambas personas ven la misma biblioteca desde sus propias cuentas.

Sin frameworks: HTML, CSS y JavaScript puro. Supabase aporta cuentas y datos compartidos (opcional); Cloudflare Pages la sirve.

## Qué hace

| | |
| --- | --- |
| **Catálogo** | Películas, series y anime con carátula, sinopsis y calificación |
| **Búsqueda y filtros** | Por título, género, tipo, plataforma, año y estado (pendiente · viendo · terminada) |
| **Ficha de título** | Sinopsis, metadatos y progreso por episodios |
| **Progreso personal** | Cada persona guarda su estado, su nota y su avance; nada se pisa entre cuentas |
| **Biblioteca compartida** | Sincronización entre integrantes mediante un código de invitación |
| **Funciona sin cuenta** | En local todo vive en el navegador; Supabase es opcional |
| **Responsive** | Navegación inferior en móvil y layout de escritorio |

## Cómo está hecha

| Pieza | Implementación |
| --- | --- |
| Frontend | HTML + CSS + JavaScript (sin build, sin dependencias) |
| Cuentas | Supabase Auth |
| Datos compartidos | PostgreSQL con políticas Row Level Security por usuario |
| Metadatos de títulos | API de TMDB, siempre a través de un proxy propio |
| Funciones de servidor | Cloudflare Pages Functions (`functions/`) |
| Configuración | El endpoint `/api/config` entrega al cliente solo lo publicable |

El token de lectura de TMDB **nunca** llega al navegador: el cliente llama a `/api/tmdb/...`, la función valida la sesión de CaBeFlix y consulta TMDB desde el servidor. Del lado del cliente solo existe la clave publicable de Supabase, que está protegida por RLS.

## Estructura

```
index.html            App completa (markup + vistas)
app.js                Lógica de interfaz, búsqueda, filtros y estado local
library.js            Catálogo de títulos de muestra
supabase-sync.js      Autenticación y sincronización de la biblioteca compartida
supabase-config.js    URL y clave publicable en el navegador (vacías en el repo)
styles.css            Estilos base
overrides.css         Ajustes de diseño
functions/api/config.js         Entrega la configuración pública al cliente
functions/api/tmdb/[[path]].js  Proxy de TMDB (token solo en el servidor)
supabase/schema.sql             Esquema, tablas y políticas RLS
supabase/migrations/            Migraciones incrementales
dev.vars.example                Variables para desarrollo local
```

## Correrlo localmente

Sin Supabase (modo local, sin cuentas):

```bash
python3 -m http.server 4173
```

Abre <http://127.0.0.1:4173>. El catálogo y el progreso se guardan en `localStorage`.

Con Functions y Supabase (biblioteca compartida):

```bash
cp dev.vars.example .dev.vars   # completa TMDb, SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY
npx wrangler pages dev .
```

## Activar cuentas y biblioteca compartida

1. Crea un proyecto en [Supabase](https://supabase.com/dashboard/projects).
2. Ejecuta en el SQL Editor el contenido de `supabase/schema.sql`.
3. Define `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en el entorno del sitio; el cliente las recibe desde `/api/config`, así que no hay que pegarlas en la app ni en cada dispositivo.
4. Cada persona crea su cuenta desde el perfil. La primera genera la biblioteca compartida y obtiene el código de invitación; la segunda inicia sesión y se une con ese código.

Al crear o unirse por primera vez, los títulos reales que ya estaban guardados en el navegador se copian al espacio compartido. Los datos de ejemplo no se importan. Cada persona conserva su propio estado, plataforma, nota y progreso; ambas pueden consultar el progreso compartido.

## Desplegar en Cloudflare Pages

1. Conecta este repositorio en Cloudflare Pages.
2. **Sin comando de build** y con la **carpeta de salida en la raíz del repositorio** (el sitio es estático; no hay paso de compilación).
3. En *Settings → Variables and Secrets*, define:
   - `TMDB_ACCESS_TOKEN` (secreto): API Read Access Token de TMDB.
   - `SUPABASE_URL` (variable): URL del proyecto de Supabase.
   - `SUPABASE_PUBLISHABLE_KEY` (variable): clave publicable/anon del mismo proyecto.

Cloudflare detecta la carpeta `functions/` en la raíz y publica el proxy de TMDB. Nunca uses `service_role` ni subas `.dev.vars` al repositorio.

## Alcance

- El catálogo de ejemplo (`library.js`) son datos de muestra; los títulos reales se agregan desde la interfaz.
- La sinopsis y la carátula dependen de TMDB; si el proxy no está configurado, la app sigue funcionando con los datos locales.
- Pensada para dos personas, no para uso público masivo: no hay moderación ni cuotas por usuario.

## Autor

Benjamín Solís · [github.com/Benjamin-solis](https://github.com/Benjamin-solis)

Datos y carteles de películas y series © TMDB. Este proyecto no está avalado por TMDB.
