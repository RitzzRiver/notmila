# notmila

Moodboards e ideas en un lienzo infinito, al estilo Milanote, que corre **en tu ordenador**. Sin cuentas, sin nube: todo se guarda en una base de datos SQLite local y las imágenes se copian a una carpeta propia.

La función estrella es **importar una carpeta**: eliges una carpeta del disco y cada subcarpeta se convierte automáticamente en una board hija, con sus imágenes y archivos colocados sobre el lienzo.

```
notmila/
├─ data/                 # se crea sola: notmila.db + uploads/
├─ server/               # Express + SQLite (node:sqlite) + importador
├─ src/                  # React 19 + TypeScript + Vite
└─ dist/                 # build de producción
```

## Requisitos

- **Node.js 22.5 o superior** (usa `node:sqlite`, incluido en Node). Probado con Node 24.
- npm.

## Puesta en marcha

```bash
cd notmila
npm install
npm run dev
```

Abre **http://127.0.0.1:4321**.

La primera vez se crea `data/notmila.db` y se siembra un espacio de ejemplo («Mi espacio») con un par de boards y tarjetas para que veas cómo funciona. Puedes borrarlo todo y crear el tuyo.

### Producción

```bash
npm run build     # genera dist/
npm start         # sirve la app y la API en el puerto 4321
```

Variables de entorno útiles:

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `PORT` | `4321` | Puerto del servidor |
| `HOST` | `127.0.0.1` | Interfaz de escucha |
| `NOTMILA_DATA` | `./data` | Carpeta donde viven la base de datos y los uploads |

## Cómo se usa

- **Boards anidadas**: la barra lateral muestra el árbol. Crea sub-boards con el botón `+` de la sección, renómbralas con doble clic y usa los botones de cada fila para renombrar o borrar.
- **Tarjetas**: nota, título, tarea (checklist), imagen, enlace con vista previa, archivo, color, board y sección. Se crean desde la barra inferior del lienzo.
- **Lienzo infinito**: arrastra el fondo para desplazarte, rueda del ratón (o pellizco) para hacer zoom, y usa los botones de zoom de la esquina.
- **Mover y redimensionar**: arrastra una tarjeta para moverla; usa el tirador de la esquina inferior derecha para cambiar su tamaño. Con tarjetas seleccionadas, las flechas del teclado las mueven (con `Shift`, píxel a píxel).
- **Color**: el botón de paleta de cada tarjeta cambia su color; en las tarjetas de board cambia el color de la board (y su punto en la barra lateral).
- **Imágenes**: doble clic para verlas a pantalla completa; el botón de la esquina alterna entre recortar (cover) y ver la imagen completa (contain).
- **Selección múltiple**: arrastra un rectángulo sobre el fondo, o `Ctrl/Cmd + A`. `Supr`/`Retroceso` manda lo seleccionado a la papelera.
- **Atajos**: `Ctrl/Cmd + K` busca en todo el espacio, `Esc` cierra diálogos y limpia la selección. Doble clic en el fondo crea una nota rápida.
- **Soltar archivos**: arrastra imágenes o archivos del explorador al lienzo, o pega una imagen desde el portapapeles. También puedes pegar una URL.
- **Papelera**: lo borrado se puede restaurar o eliminar definitivamente desde el diálogo de la papelera. Al restaurar una board vuelven también sus sub-boards y las tarjetas que la enlazaban.

## Importar una carpeta (la clave)

Desde la barra lateral: **Importar carpeta**.

1. Escribe la **ruta absoluta** de una carpeta local, por ejemplo `/home/tu-usuario/referencias` o `C:\Users\tu-usuario\referencias`.
2. Pulsa **Analizar** para ver un resumen: cuántas subcarpetas hay y cuántos archivos/imágenes contiene cada una.
3. Elige la **board de destino** (por defecto la que tengas abierta) y la **profundidad** de subcarpetas a recorrer.
4. Opciones:
   - **Crear una board por subcarpeta** (activado por defecto): cada subcarpeta de primer nivel se convierte en una board hija de la destino, y sus archivos se colocan dentro. Los archivos sueltos en la raíz van a la board de destino.
   - **Solo imágenes**: ignora documentos y otros archivos.
5. Pulsa **Importar**. Al terminar se abre la primera board creada.

Los archivos se **copian** a `data/uploads`, así que puedes mover o borrar la carpeta original sin romper el tablero. Las imágenes se detectan por su contenido real (no solo por la extensión) y se respeta su orientación.

> El servidor debe poder leer la ruta indicada. Como la app corre en tu máquina, esto funciona con rutas locales normales; no está pensada para exponerse a internet.

## Dónde están tus datos

- `data/notmila.db` — boards, tarjetas, metadatos de archivos y papelera.
- `data/uploads/` — copia de imágenes y archivos subidos o importados.

Para hacer una copia de seguridad, copia la carpeta `data/` completa con la app parada. Para empezar de cero, bórrala y vuelve a arrancar.

## API (resumen)

Todo vive bajo `/api`:

| Método | Ruta | Qué hace |
| --- | --- | --- |
| `GET` | `/health` | Estado y carpeta de datos |
| `GET` | `/boards` | Árbol plano de boards |
| `POST` | `/boards` | Crear board (`parentId`, `title`, `color`) |
| `GET` | `/boards/:id` | Board + sus tarjetas |
| `PATCH` | `/boards/:id` | Renombrar / recolorear / mover |
| `DELETE` | `/boards/:id` | Enviar board a la papelera |
| `POST` | `/cards` | Crear tarjeta |
| `PATCH` | `/cards/:id` | Mover, redimensionar o editar datos |
| `DELETE` | `/cards/:id` | Enviar tarjeta a la papelera |
| `POST` | `/cards/:id/duplicate` | Duplicar tarjeta |
| `POST` | `/upload` | Subir un archivo (`multipart/form-data`, campo `file`) |
| `GET` | `/assets/:id` | Servir un archivo subido |
| `GET` | `/trash` | Contenido de la papelera |
| `POST` | `/trash/restore` | Restaurar (`{ kind, id }`) |
| `DELETE` | `/trash/:kind/:id` | Borrado definitivo |
| `GET` | `/search?q=` | Buscar boards y tarjetas |
| `POST` | `/import/scan` | Analizar una carpeta (`path`, `depth`) |
| `POST` | `/import` | Importar (`path`, `boardId`, `createBoards`, `depth`, `imagesOnly`, `maxFiles`) |
| `GET` | `/link-preview?url=` | Título, descripción e imagen de un enlace |

## Limitaciones conocidas

- Es una app **local y mono-usuario**: no hay autenticación ni sincronización entre dispositivos.
- El importador recorre como máximo 300 archivos por importación y unas pocas carpetas de profundidad para no bloquearse; puedes repetir la importación o subir el límite en `server/importer.ts`.
- La vista previa de enlaces depende de que el sitio permita ser leído desde el servidor; algunos bloquearán la petición y la tarjeta se crea solo con la URL.
- En móvil/tablet la interfaz funciona, pero el lienzo está pensado para ratón y pantalla grande.
- No hay historial de versiones ni edición colaborativa.

## Stack

React 19 · TypeScript · Vite 7 · Express 4 · multer · `node:sqlite` · CSS a mano, sin framework de UI.
