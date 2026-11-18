# CaBeFlix

Prototipo visual para la biblioteca audiovisual de Benja y Cata. Está hecho como una web estática, con enfoque móvil y sin dependencias de instalación.

## Vista local

Con Python 3 disponible, ejecuta desde esta carpeta:

```sh
python3 -m http.server 4173 --directory dist
```

Luego abre `http://127.0.0.1:4173`.

## Incluido en este avance

- Catálogo de ejemplo con películas, series y anime.
- Búsqueda por título, género, tipo, plataforma y año.
- Filtros por estado, plataforma, género y año.
- Fichas de título con sinopsis y calificación de muestra.
- Lista personal con progreso guardado localmente y sincronización opcional entre integrantes.
- Diseño responsive con navegación inferior en móvil.

## Activar cuentas y biblioteca compartida

La sincronización usa Supabase Auth y Postgres con políticas Row Level Security. Sin proyecto configurado, CaBeFlix sigue funcionando en modo local.

1. Crea un proyecto en [Supabase](https://supabase.com/dashboard/projects).
2. En su SQL Editor, ejecuta el contenido de `supabase/schema.sql`.
3. En la publicación de Cloudflare, configura `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en Variables and Secrets. CaBeFlix las obtiene automáticamente de `/api/config`; no hace falta pegarlas en la app ni en cada dispositivo. Nunca uses `service_role` ni una clave secreta en el navegador.
4. Cada persona crea su cuenta desde el perfil. La primera crea la biblioteca compartida y envía el código de invitación; la segunda inicia sesión y se une con ese código.

Al crear o unirse por primera vez, los títulos reales de TMDB que ya estén guardados en el navegador se copian al espacio compartido. Los datos de ejemplo no se importan. Cada persona conserva su propio estado, plataforma, nota y progreso por episodios; ambas pueden consultar el progreso compartido.

## Catálogo compartido con Cloudflare

La app incluye Cloudflare Pages Functions en `functions/api/config.js` y `functions/api/tmdb/[[path]].js`. La primera entrega la URL y la clave publicable de Supabase al cliente (esa clave está diseñada para publicarse y protegida por Auth/RLS). La segunda acepta solo consultas de lectura necesarias para búsqueda, fichas y recomendaciones; valida la sesión de CaBeFlix y usa `TMDB_ACCESS_TOKEN` desde el servidor. El token de TMDB nunca se envía al navegador.

Al crear el proyecto de Cloudflare Pages, conecta este repositorio y configura la carpeta de salida como `dist`. Cloudflare detecta la carpeta `functions` en la raíz. En **Settings → Variables and Secrets**, configura:

- Secret `TMDB_ACCESS_TOKEN`: API Read Access Token de TMDB.
- Variable `SUPABASE_URL`: URL del proyecto de Supabase.
- Variable `SUPABASE_PUBLISHABLE_KEY`: clave publicable/anon del mismo proyecto.

Para probar Pages Functions en local, crea `.dev.vars` con esas tres variables (usa `dev.vars.example` como referencia) y ejecuta `npx wrangler pages dev dist`. No subas `.dev.vars` ni pegues el token de TMDB en el código.

El servidor proxy requiere iniciar sesión en CaBeFlix. Cuando el sitio esté publicado, Benja y Cata podrán usar el mismo catálogo compartido con sus propias cuentas.
