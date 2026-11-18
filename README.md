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
3. En CaBeFlix, abre el perfil o la tarjeta «Benja & Cata», pega la URL del proyecto y su clave **publishable/anon**. Nunca uses `service_role` ni una clave secreta en el navegador.
4. Crea tu cuenta, confirma el correo si Supabase lo solicita y crea la biblioteca compartida.
5. En el otro dispositivo, configura el mismo proyecto, crea la segunda cuenta y únete usando el código de invitación.

Al crear o unirse por primera vez, los títulos reales de TMDB que ya estén guardados en el navegador se copian al espacio compartido. Los datos de ejemplo no se importan. Cada persona conserva su propio estado, plataforma, nota y progreso por episodios; ambas pueden consultar el progreso compartido.

Para usar el token de TMDB en varios dispositivos, ejecuta también `supabase/migrations/002_private_user_settings.sql` en el SQL Editor. Luego inicia sesión con la misma cuenta de CaBeFlix en cada dispositivo. El token se guarda en una tabla privada con RLS que solo permite acceder a su dueño; no se comparte con otros integrantes ni se sube a GitHub. Si no inicias sesión, la casilla «Recordar token» lo conserva solo en ese navegador. Antes de abrir CaBeFlix a más personas, conviene mover la credencial a un servidor.
