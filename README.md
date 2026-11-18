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
- Lista personal guardada en el almacenamiento local del navegador.
- Diseño responsive con navegación inferior en móvil.

El catálogo, las cuentas, las calificaciones personales, las temporadas y la actividad social aún usan contenido de muestra; todavía no hay una base de datos ni inicio de sesión.
