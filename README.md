# OmniCommander Pro

Administrador de archivos de doble panel: dos listados lado a lado, barra de teclas de función y línea de órdenes, con una interfaz de terminal pensada para manejarse desde el teclado. La UI es React + Vite, las operaciones sobre el sistema de archivos real pasan por un servidor Express local (`server.cjs`) y la app de escritorio se empaqueta con Electron.

## Capturas

Escritorio (Windows y Linux):

![OmniCommander Pro en escritorio](docs/screenshots/desktop.png)

Android (teléfono y plegables):

![OmniCommander Pro en Android](docs/screenshots/android.png)

## Plataforma

OmniCommander Pro tiene dos apps:

- **Escritorio:** la app completa de doble panel, pensada para Windows, donde la interfaz se empaqueta con Electron y las operaciones sobre el sistema de archivos pasan por el servidor Express local (`server.cjs`). Los paneles se direccionan por letra de unidad (`C:\`), la línea de órdenes ejecuta verbos de DOS (`dir`, `cls`, `vol`) y el servidor se apoya en el shell de Windows para la papelera, los accesos directos `.lnk`, los App Paths del registro, las propiedades de archivo y la elevación con UAC. macOS no es un objetivo.
- **Android:** una app autónoma para teléfonos, tabletas y plegables que empaqueta la misma interfaz en un APK y trabaja directamente sobre los archivos del teléfono, sin PC ni servidor. Se instala desde el APK publicado en cada release y necesita Android 7.0 o posterior (minSdk 24). La guía completa está en [docs/android.md](docs/android.md).

El empaquetado de escritorio produce un instalador NSIS y un portable para Windows, con `latest.yml` como canal de actualización. Además se publican paquetes AppImage y `.deb` para Linux x64, con su propio canal `latest-linux.yml`: el `.deb` se actualiza con `DebUpdater` (`dpkg`/`apt` bajo sudo) y el AppImage solo se reemplaza cuando se lo abre como AppImage. Linux sigue siendo un puerto en progreso, no una plataforma con soporte completo; su diseño y su estado viven en [docs/portability/linux.md](docs/portability/linux.md). La app Android no usa ese servidor ni comparte el actualizador de escritorio: cada APK se instala a mano.

En la práctica eso significa:

- Para el escritorio, el producto que se distribuye y se prueba a diario es el de Windows; el puerto Linux avanza por su cuenta y sus paquetes se publican como portabilidad en progreso.
- La app Android es la vía para usar OmniCommander fuera del PC: explorar el almacenamiento del teléfono y la tarjeta SD, previsualizar archivos, copiar, mover, borrar y trabajar con ZIP/TAR sin depender de una máquina encendida. Lo que depende de Windows (compartir por red, mapas sin conexión, RAR/7z, abrir programas externos, limpieza del sistema) sigue siendo solo del escritorio.

## Requisitos

- Node.js `^22.22.2 || ^24.15.0 || >=26.0.0` y npm. Es lo que declara `engines` en [package.json](package.json), y el CI lo comprueba en tres versiones: el suelo de ese rango, que lee del propio fichero; la última 22.x (hoy 22.23.4), que es la que empaqueta las releases; y la última 24.x (hoy 24.22.2). La 26.x que el rango también admite todavía no está en la matriz. npm solo avisa si no se cumple: no bloquea la instalación.
- Windows para desarrollar y empaquetar la app de escritorio, y JDK 17-21 más el SDK Android (compileSdk 36) para compilar el APK; ver [Plataforma](#plataforma) y [docs/android.md](docs/android.md). El APK corre en Android 7.0 o posterior y no necesita Node en el teléfono.

El suelo no lo pone el código propio sino las dependencias: `jsdom` 30, el DOM de los tests, pide 22.22.2 en la línea 22 y 24.15 en la 24; `eslint` 10 pide 22.13 y `vitest` 5, 22.12. Por eso ni 22.20 ni 23.x valen.

## Puesta en marcha

```bash
npm install
npm run dev     # UI en http://localhost:3000
npm run server  # API de archivos en http://127.0.0.1:3001
```

`npm run dev` sirve solo la UI: Vite proxya `/api` al servidor local, así que sin `npm run server` la interfaz arranca pero las operaciones de archivos fallan.

El servidor prefiere el 3001 (`PORT` lo cambia) y, si está ocupado, avanza hasta encontrar un puerto libre: el que acabe usando se publica como `OMNI_API_PORT`, que es lo que lee el proxy de Vite.

`npm install` ejecuta `prepare`, que activa los hooks de Git (ver más abajo).

## Android, teléfonos y plegables

La interfaz se adapta sola al dispositivo: en pantallas estrechas (teléfono vertical o plegable cerrado) muestra un solo panel a tamaño completo con un selector de panel arriba; al desplegar un plegable usa los dos segmentos de la pantalla, en columnas si la bisagra es vertical y en filas si es horizontal. Respeta las áreas seguras (muesca y barra de gestos), usa filas y botones táctiles de 44 px, abre el menú contextual con una pulsación larga y oculta las columnas secundarias en teléfonos. El escritorio conserva su diseño de doble panel.

La app Android (`android/`) es autónoma: la interfaz se empaqueta dentro del APK y trabaja directamente sobre los archivos del teléfono, sin servidor ni PC. El APK firmado de cada versión se publica en la página de releases como `OmniCommander-Pro-<versión>-android.apk`; el de la 1.0.61 es [OmniCommander-Pro-1.0.61-android.apk](https://github.com/earenbaz80/omni-commander/releases/download/v1.0.61/OmniCommander-Pro-1.0.61-android.apk). Se instala abriendo el archivo en el teléfono o con `adb install -r ...`, y no se actualiza solo: cada versión se instala a mano. La guía completa de uso, permisos, compilación y firma está en [docs/android.md](docs/android.md).

Para compilarla en local:

```bash
npm run build:android            # UI en assets/www + APK de depuración en android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/debug/app-debug.apk

# APK de release firmado (el que se adjunta a la release):
npx vite build --mode android
cd android && ./gradlew assembleRelease   # android/app/build/outputs/apk/release/
```

La firma de release se activa sola cuando existe `android/keystore.properties`, que junto con el `.jks` está ignorado por Git; conserva esa clave porque Android rechaza una actualización firmada con otra.

- **App Android** (`android/`, WebView nativa): al abrirla por primera vez pide el permiso de acceso a todos los archivos; en la pantalla de Ajustes que se abre, activa el interruptor de OmniCommander y vuelve atrás. La app muestra las unidades del teléfono (almacenamiento interno y tarjeta SD) y permite explorar, previsualizar imágenes, texto, audio y vídeo, crear carpetas, renombrar, copiar, mover, borrar, crear y extraer ZIP/TAR, calcular hashes y ver el uso de disco. El menú superior permite recargar o abrir los permisos. La UI se genera con `vite build --mode android` en `android/app/src/main/assets/www` y el WebView la sirve desde un origen local; las operaciones de archivos pasan por el puente nativo `window.omniAndroid` (`LocalFsBridge.java` y `src/services/androidApi.ts`). Las funciones que dependen de un PC (compartir por red, mapas sin conexión, RAR/7z, abrir programas externos y limpieza del sistema) no están disponibles en el teléfono. El proyecto usa el SDK Android (compileSdk 36, minSdk 24) y Gradle 8.13; en Windows necesita un JDK 17-21 para Gradle (por ejemplo `JAVA_HOME=C:\\Users\\<usuario>\\.jdks\\jbr-21.0.11`).
- **PWA y modo LAN (opcional en el PC)**: la PWA se instala desde Chrome Android abriendo la URL del servidor del PC en la misma Wi-Fi. Para ello el servidor del PC debe arrancarse con `OMNI_LAN=1` (y la UI compilada con `npm run build`): la primera vez muestra una página de emparejamiento donde se escribe el código de la consola, guardado en una cookie `HttpOnly` durante 30 días. Esto no es necesario para la app Android.

**Emparejamiento y aviso de seguridad (solo PWA/modo LAN):** con `OMNI_LAN=1` el servidor atiende en toda la red local, pero toda petición que no venga de `127.0.0.1` o `localhost` exige el código de emparejamiento: por la cabecera `x-omni-token`, por la cookie que deja `POST /api/lan/pair` o por `?t=` en imágenes y vídeo. Sin código la API responde `401` y una navegación a la página muestra el formulario de emparejamiento. El código se genera al azar en cada arranque y se imprime en la consola; define `OMNI_LAN_TOKEN` para usar siempre el mismo. Los intentos fallidos se limitan a 5 por minuto y dirección. Aun así, úsalo solo en una red de confianza y nunca en Wi-Fi pública: el emparejamiento protege la API, pero el código y los archivos viajan sin cifrar por HTTP. Sin `OMNI_LAN` el servidor sigue escuchando solo en `127.0.0.1`.

## Extraer archivos comprimidos

Extraer pregunta qué hacer cuando el destino ya tiene una entrada con ese nombre. El aviso es el mismo de copiar y mover: enseña las dos rutas, los dos tamaños y la fecha, y ofrece omitir, conservar ambos, sobrescribir, sobrescribir si es distinto o renombrar el archivo viejo. La respuesta vale para ese miembro y, si se marca la casilla de siempre, para los siguientes; una extracción nueva vuelve a preguntar. Mientras el aviso está abierto no se escribe nada: el fichero que ya estaba sigue entero, y cerrar el aviso cancela la extracción en lugar de dejarla parada.

Sobrescribir tampoco escribe encima: el servidor redirige la escritura a un temporal que solo toma el nombre definitivo al terminar, y solo se salta su negativa cuando la petición se lo pide expresamente, que es lo que hace esta respuesta. Cuando la extracción la lanza algo que no puede preguntar —la copia de una entrada montada, una prueba—, el nombre ocupado se sigue rechazando con «El destino ya existe: nota.txt».

La comprobación es por entrada y no hay marcha atrás: si el choque está en el tercer miembro, los dos primeros ya están en disco, y omitirlo o cancelar deja el resto sin escribir sin deshacer lo anterior.

## Variables de entorno

Todas son opcionales. Para no repetirlas en cada orden, copia [.env.example](.env.example) a `.env`: lo cargan `npm run dev` (vía `loadEnv` de Vite) y `npm run server` (`node --env-file-if-exists`), y lo que ya esté exportado en la shell gana sobre el fichero. La app empaquetada con Electron no lo lee —arranca el servidor dentro de su propio proceso—, así que `.env` configura el flujo local, no la distribución.

| Variable         | Defecto | Qué hace                                                                                                                                                                                                                            | La lee                                                                         |
| ---------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `PORT`           | `3001`  | Puerto preferido del servidor. Si está ocupado avanza hasta 25 más (`3001`-`3025`); vacío, `0` o no numérico caen al defecto.                                                                                                       | `server.cjs` y el proxy de Vite                                                |
| `OMNI_API_PORT`  | —       | Puerto real donde escucha el servidor. Lo publica `server.cjs` al arrancar; fíjalo solo si necesitas que Vite o Playwright apunten a un puerto concreto. Fijarlo para Playwright implica reutilizar el servidor que ya escuche ahí. | [vite.config.ts](vite.config.ts), [playwright.config.ts](playwright.config.ts) |
| `E2E_UI_PORT`    | —       | Puerto de la UI en `npm run test:e2e`. Fíjalo (junto a `OMNI_API_PORT`) para que la suite use los servidores que ya tengas levantados en vez de arrancar los suyos.                                                                 | [playwright.config.ts](playwright.config.ts)                                   |
| `OMNI_DEBUG`     | vacío   | Log de depuración del servidor en stderr con prefijo `[omni]`: sondeos de unidades, WMI, cola de trabajos. Cualquier valor no vacío lo activa, **incluido `0`**.                                                                    | `server.cjs`                                                                   |
| `OMNI_LAN`       | vacío   | `1`, `true` o `yes` escucha en `0.0.0.0` y acepta el mismo origen desde la IP del PC, para la PWA en la misma Wi-Fi. Exige el código de emparejamiento a todo dispositivo que no sea el propio PC.                                  | `server.cjs`                                                                   |
| `OMNI_LAN_TOKEN` | vacío   | Código de emparejamiento fijo del modo LAN (solo letras y números; guiones y espacios se ignoran). Vacío: el servidor genera uno aleatorio en cada arranque y lo muestra en la consola.                                             | `server.cjs`                                                                   |
| `DISABLE_HMR`    | vacío   | `true` apaga solo la recarga en vivo de Vite. El servidor sigue vigilando los ficheros, así que recargar el navegador siempre trae el código actual.                                                                                | [vite.config.ts](vite.config.ts)                                               |

Para un valor puntual, sin `.env`:

```bash
PORT=3100 npm run server        # bash
```

```powershell
$env:PORT=3100; npm run server  # PowerShell
```

Hay variables que pone el propio proceso y no se configuran a mano: `OMNI_SESSION_TOKEN` (32 bytes aleatorios que [electron/main.cjs](electron/main.cjs) genera en cada arranque y exige en toda mutación y en las lecturas que describen el disco o la máquina —listados, árboles de tamaño, hashes, trabajos, unidades, procesos, tarjetas de red y carga del sistema—; sin token, como al lanzar el servidor a mano, todo se permite para no romper el flujo local), `E2E_RESERVED_PORTS` (el par de puertos que reserva la corrida de `test:e2e` y que comparten sus procesos), `PORTABLE_EXECUTABLE_FILE` y `TEMP` (Windows y electron-builder) y `OMNI_TEST_SERVER_CJS` (solo tests).

## Comandos

| Comando                         | Qué hace                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run dev`                   | Vite en el puerto 3000 (`strictPort`: falla si está ocupado).                                          |
| `npm run server`                | Servidor Express local que habla con el sistema de archivos.                                           |
| `npm run build`                 | Build de producción en `dist/`.                                                                        |
| `npm run preview`               | Sirve el contenido de `dist/`.                                                                         |
| `npm run clean`                 | Borra `dist/` y `dev-dist/`.                                                                           |
| `npm run electron:dev`          | Abre el shell de Electron sobre el proyecto.                                                           |
| `npm run build:electron`        | Build de Vite para Electron.                                                                           |
| `npm run electron:build`        | Build + `electron-builder`; Windows, AppImage y `.deb` en `release/`.                                  |
| `npm run build:android`         | Compila el APK de depuración de la app Android en `android/app/build/outputs/apk/debug/`.              |
| `npm test`                      | Suite unitaria (Vitest).                                                                               |
| `npm run test:e2e`              | Playwright; arranca `dev` y `server` en puertos que pide al sistema, y los para al acabar.             |
| `npm run test:counts`           | Reescribe el recuento de la suite y el commit medido en la nota (`--doc`, `--write`).                  |
| `npm run verify:image-surfaces` | Cinco pasadas de miniaturas, visor, bytes y CSP contra la app empaquetada (`--app` o `OMNI_APP_PATH`). |
| `npm run lint`                  | `tsc --noEmit` (tipos).                                                                                |
| `npm run lint:eslint`           | ESLint sobre `src` con `--max-warnings 0`.                                                             |
| `npm run typecheck:strict`      | Tipos con `strict` y avisos de código muerto, que el tsconfig base no activa.                          |
| `npm run check:links`           | Falla si un enlace relativo o un ancla de la documentación no resuelve.                                |
| `npm run format`                | Prettier sobre todo el repositorio, escribiendo.                                                       |
| `npm run format:check`          | Prettier en modo comprobación (la compuerta del CI).                                                   |
| `npm run storybook`             | Storybook en el puerto 6006.                                                                           |
| `npm run build-storybook`       | Build estático de Storybook.                                                                           |
| `npm run prepare`               | Instala los hooks de Git; lo lanza `npm install` solo.                                                 |

### Puertos de la suite e2e

`npm run test:e2e` no toma prestados el 3000 ni el 3001: pide dos puertos al sistema operativo, levanta ahí sus propios `dev` y `server` y los para al acabar. De ahí que ya no pueda probar por error la aplicación que estuviera escuchando en el 3000, y que un puerto ocupado entre la reserva y el arranque sea un error claro en vez de un servidor en otro sitio.

Fija `E2E_UI_PORT` y `OMNI_API_PORT` para lo contrario: apuntar la suite a servidores que ya tengas levantados, que entonces reutiliza.

### Qué prueba que el arranque terminó

La cabecera, la barra de menús, la toolbar y el chrome de las ventanas montan antes de que el arranque resuelva, y el pill de unidad puede salir de la caché de la sesión anterior: esperar cualquiera de ellos prueba que el shell pintó, no que el sondeo de unidades respondiera. Lo que sí lo prueba es la fila de un fichero (`[data-name]`), que solo existe cuando el servidor confirmó una unidad y listó una carpeta. Por eso los specs que arrancan esperan esa fila con el presupuesto de [e2e/support/boot.ts](e2e/support/boot.ts) —90 s, frente a los 63 s que puede gastar un arranque que agota sus reintentos—, y el caso que usa la compuerta sube su propio `test.setTimeout` por encima de ella: el default de Playwright son 30 s, así que una espera de 90 s dentro de un caso de 30 s se corta y culpa a la aserción.

## La suite y el antivirus

`npm test` crea un jsdom por fichero de test —147 de los 179 de hoy; los otros 32 piden `@vitest-environment node`— porque el aislamiento da a cada uno un registro de módulos nuevo, y jsdom son 949 módulos que hay que volver a leer del disco cada vez. En un equipo con el antivirus escaneando en tiempo real, esa lectura se paga cara. Aquí, abrir y cerrar un fichero de 55 bytes cuesta **0,68 ms** con el escaneo activo y **0,06 ms** con la carpeta excluida, mientras que un `stat` del mismo fichero son 0,05 ms: el peaje está en abrir contenido, no en mirar metadatos. Y no es cosa de la carpeta, porque una copia idéntica en `%TEMP%` lo paga igual.

Multiplicado por 147 ficheros, la diferencia no es cosmética:

| Medida                                    | Sin exclusión       | Con exclusión         |
| ----------------------------------------- | ------------------- | --------------------- |
| Abrir y cerrar un fichero de 55 B         | 0,68 ms             | 0,06 ms               |
| Leer los 663 ficheros de `jsdom/lib`      | 2,0–2,6 ms cada uno | 0,25–0,38 ms cada uno |

Lo que está medido en el mismo instante es la lectura de ficheros: la misma arboleda, excluida y sin excluir, de 5 a 10 veces más rápida. El reloj de pared no se puede emparejar así. Las dos filas de tiempo completo que había aquí —166–344 s y 187–234 s sin exclusión, 115–124 s y 104–127 s con ella— describían el árbol anterior a la paralelización y se han ido con ella: con dos workers la suite entera mide 40,4 s hoy. Volver a separar ese par pediría leer y cambiar las exclusiones de Defender, y eso necesita una consola de administrador.

Así que en una máquina nueva la suite puede tardar el doble sin que nada esté roto. Para que no parezca que algo se ha estropeado, añade la carpeta del proyecto a las exclusiones del antivirus, desde una consola de administrador:

```powershell
Add-MpPreference -ExclusionPath 'C:\ruta\al\proyecto'
(Get-MpPreference).ExclusionPath   # comprobar que está
```

El precio es el que se espera: esa carpeta deja de escanearse en tiempo real. Para deshacerlo, `Remove-MpPreference -ExclusionPath '<ruta>'`. Y en Linux o macOS este peaje no se paga igual: el coste de abrir un fichero ahí es una fracción de esto.

## Hooks de Git

Los hooks viven en `.githooks/` y se activan con `core.hooksPath` (lo hace `scripts/install-git-hooks.cjs` desde `prepare`). Son una comodidad para no llegar al CI con el trabajo ya hecho; la compuerta real sigue siendo el CI.

- **pre-commit** — pasa Prettier solo por los ficheros que entran en el commit y vuelve a prepararlos. Salta los ficheros que además tienen cambios sin preparar (prepararlos enteros colaría trabajo en curso en el commit) y avisa sin bloquear si `node_modules` no está instalado.
- **pre-push** — `npm run check:links`, después `npm run lint` y después `npm test`. Los enlaces van primero porque cuestan un segundo y no necesitan compilar: uno roto corta en el acto. Corta también en los tipos, así que un error de compilación no espera al minuto de suite. Los borrados de rama remota no lo disparan.

Se saltan con `git commit --no-verify` / `git push --no-verify`. Para desactivarlos del todo: `git config --unset core.hooksPath`; para reinstalarlos: `npm run prepare`.

## Ramas y limpieza

`master` es la única rama que vive para siempre: el trabajo entra por pull request, y GitHub borra la rama de origen en cuanto se fusiona, porque el repositorio tiene activado `delete_branch_on_merge`. El ajuste solo alcanza a las ramas que viven aquí: si el PR llega desde un fork, su rama se queda en el fork, que no es de este repositorio.

Cada clon tiene que hacer su parte una sola vez:

```bash
git config fetch.prune true
```

Con eso un `git fetch` normal elimina las referencias `origin/*` de ramas que ya no existen en el remoto, sin acordarse de `--prune`. No toca las ramas locales: Git no puede distinguir una rama terminada de una que vas a retomar, así que borrarlas sigue siendo decisión tuya.

```bash
git checkout master
git fetch                    # ya poda solo, por el ajuste de arriba
git branch --merged master   # las que ya están dentro de master
git branch -d <rama>         # sin forzar: si no está fusionada, se niega
```

`git branch --merged master` lista también `master`, que no hay que borrar. Para hacerlo en un solo paso está el alias `git prune-merged`: enseña lo que va a borrar, pide confirmación, y nunca toca `master` ni la rama en la que estás. Ese alias vive en `~/.gitconfig`, no en el repositorio, así que en un clon nuevo no existe.

Si hay que borrar una rama remota a mano —el caso del fork, o una que se quedó atrás—, `git push origin --delete <rama>` funciona sin `--no-verify`: el hook `pre-push` distingue un borrado por sus shas a cero y no corre tipos ni tests, porque no hay árbol que verificar.

## CI

[.github/workflows/release.yml](.github/workflows/release.yml) tiene nueve jobs:

1. **engines** — en `windows-latest`, lee el suelo de `engines.node` con [scripts/engines-floor.cjs](scripts/engines-floor.cjs) y lo publica como salida para la matriz. Así la versión que se prueba sale del propio `package.json` en vez de estar copiada en el workflow; si el rango no tiene una forma de la que se pueda leer un mínimo, el job falla en vez de adivinar.
2. **github-access** — en `ubuntu-latest`, en cada push a `master` y en cada pull request (los PRs desde forks lo saltan): [scripts/check-github-access.cjs](scripts/check-github-access.cjs) consulta la API de GitHub y falla si aparece un contributor, collaborator o invitación pendiente fuera de [.github/allowed-contributors.json](.github/allowed-contributors.json). Usa `GITHUB_TOKEN` para contributors y collaborators y el secreto `ACCESS_AUDIT_TOKEN`, con permiso de administración, para leer las invitaciones pendientes; si el secreto falta o la API lo rechaza, el job falla.
3. **verify** — en `windows-latest`, en cada push a `master` y en cada pull request, en una matriz de tres versiones de Node (el suelo que devuelve `engines`, la última 22.x, hoy
22.23.4, y la última 24.x, hoy 24.22.2): instalación con `npm ci --engine-strict` (un Node fuera de `engines.node` rompe aquí en vez de solo avisar; el job `build` usa el mismo flag), enlaces de la documentación (`check:links`), formato (`format:check`), tipos (`lint`), lint (`lint:eslint`) y tests (`npm test -- --maxWorkers=2`). Las tres ramas se reportan por separado, así que un suelo roto se ve aunque las otras dos estén en verde.
4. **e2e** — en `windows-latest`, tras `verify`: instala Chromium y corre `npm run test:e2e`, los 28 ficheros y 95 casos actuales de Playwright; el recuento sale de la propia suite, porque `npx playwright test --list` termina con `Total: 95 tests in 28 files`, y el JSON de cada corrida lo confirma —la del 10 de noviembre, con los 84 casos de entonces, los lista cada uno con un solo intento; el que se sumó después es el del tema visual, que comprueba en la ventana que los glifos del listado salen de la paleta—. Es la única forma de que una rotura en el navegador no pase por verde. La suite es serial a propósito: en las siete corridas del job `e2e` del 9 y 10 de noviembre va de 4 min 05 s a 5 min 51 s de punta a punta, mediana 5 min 35 s, y de ese total la suite en sí ocupa entre 3 min 02 s y 4 min 42 s en las cinco que dejan ver el desglose —las tres de entonces y las dos del 10 de noviembre por la tarde, que tardaron de punta a punta 4 min 04 s y 6 min 11 s, y de suite 3 min 03 s y 4 min 42 s—. En local, con los 84 casos de entonces, una corrida limpia del 10 de noviembre tardó 5 min 19 s de pared (5,3 min de reloj de Playwright); dos intentos previos, con la máquina cargada por otros procesos, dieron 4,5 y 5,0 min y no pasaron —un poll de 5 s que se agotó y un worker que murió al arrancar (`0xC0000142`)—, porque ese reloj mide el equipo además de la suite. Ese JSON queda como artefacto aunque la corrida salga verde, y cuando un caso solo pasa al reintento —`retries: 1` deja el job en verde— el resumen del job lo nombra y la corrida queda con un aviso; si falla, sube además el trace para saber qué spec y qué página. El caso de pantalla completa nativa se salta en el navegador; el mismo job lo corre después en Electron contra la app de Windows empaquetada sin instalador, con `OMNI_PACKAGED_APP`.
5. **builds** — en `windows-latest`, tras `verify`: `npm run build` y `npm run build-storybook`, para que una config rota no se descubra recién en la etiqueta.
6. **linux-packages** — en `ubuntu-latest`, solo en tags `v*`: compila con `npm run build:electron` y empaqueta con `electron-builder --linux AppImage deb --publish never` —no hay build cruzado de un
`.deb` desde Windows—, comprueba que los nombres son los que declara `build.linux.artifactName` y que el control del paquete dice la versión de `package.json`, y deja los dos ficheros como artefacto de la corrida.
7. **notes-preview** — en `windows-latest`, solo con `workflow_dispatch`: escribe en el resumen y en el log el cuerpo que generaría `scripts/release-notes.cjs` para la etiqueta pedida, sin instalar dependencias ni tocar ninguna release.
8. **build** — en `windows-latest`, solo en tags `v*`, y depende de `verify`, de `e2e`, de `builds`, de `linux-packages` y de `github-access`: si alguno falla, el job no empaqueta Windows ni publica la release. Empaqueta Windows, baja el `.deb` y el AppImage del job de Linux y solo entonces comprueba que la etiqueta coincide con `version` en `package.json`; si no coincide, falla antes de renombrar, comprimir o publicar. Sube los seis ficheros de Windows —siete si la versión lleva sufijo— y, del mismo `release/`, el `.deb` y el AppImage; `linux-channel` adjunta después los canales Linux. El APK Android no lo construye este workflow: se compila y firma en local y se adjunta a la release como `OmniCommander-Pro-<versión>-android.apk`.
9. **linux-channel** — en `ubuntu-latest`, solo en tags `v*` y después de publicar: baja el
`.deb` y el AppImage servidos por la release —cotejados contra el tamaño y el `digest` que registra GitHub—, escribe `latest-linux.yml` —y `<canal>-linux.yml` si la versión lleva sufijo— con lo que esos ficheros pesan y hashean, los verifica y los adjunta.

Un tag corre todo el workflow salvo `notes-preview`: `engines`, `github-access`, `verify`, `e2e`, `builds`, `linux-packages`, `build` y `linux-channel`. `github-access` y `builds` ya corren en cada push; `linux-packages`, `build` y `linux-channel` solo existen con una etiqueta.

Los dos jobs de Linux existen porque hasta la 1.0.52 la release publicaba sólo Windows y los dos paquetes se adjuntaban después a mano.

El port Linux tiene su propio workflow, [`.github/workflows/linux-preflight.yml`](.github/workflows/linux-preflight.yml), manual o en la rama `linux-port`. Corre los checks estáticos y el build, empaqueta el AppImage y el `.deb` con `--publish never`, comprueba que el `.deb` declara la versión de `package.json`, los sube como artefactos de la corrida y abre el AppImage bajo Xvfb: primero comprueba que lista un montaje, y después que abre una carpeta, copia un fichero entre los dos paneles, borra otro sin papelera y, con la papelera encendida, manda uno a la papelera XDG —con su `.trashinfo`— y lo restaura, leyendo las carpetas y la papelera de disco en vez de la lista que dibuja la ventana. Además instala el `.deb` con `apt` y le pasa ese mismo humo a la copia que el paquete deja en `/opt`, de modo que no sólo se comprueba que se genera: también que se instala y arranca. Un segundo job, `clean-ubuntu-install`, repite la instalación en un contenedor `ubuntu:24.04` limpio —`apt install ./paquete.deb`, `ldd` sobre el binario y arranque bajo Xvfb— para que una dependencia mal declarada no quede tapada por las librerías que ya trae el runner. Ese job encontró las dos que faltaban —`libgbm.so.1` y `libasound.so.2`—, que `build.deb.depends` ahora declara. Un tercero, `released-deb-install`, no recompila nada: baja el asset publicado de `v<versión>`, lo coteja con el `digest` y el tamaño que registra GitHub y lo instala en el mismo contenedor limpio hasta que abre el lanzador que deja el paquete, porque el fichero que alguien descarga no es el que compila una corrida posterior. Un cuarto, `released-appimage-boot`, repite ese cotejo con el AppImage publicado y lo abre en el mismo contenedor tras instalar las librerías que el `.deb` declara, porque el AppImage no declara ninguna: se arranca con `--appimage-extract-and-run`, que es la ruta que toma un escritorio sin FUSE. Además, el preflight corre la suite e2e de Playwright contra el AppImage con `playwright.packaged.config.ts`: los mismos specs del run de desarrollo, pero con la ventana de Electron en lugar de una pestaña del servidor de Vite, un arranque del paquete por test (perfil, servidor y localStorage propios) y `page.goto('/')` convertido en la recarga de esa ventana. De la suite quedan fuera tres specs que el paquete no puede satisfacer: `dashboard-click` navega a la página `__jobs` que la ventana rechaza, `a11y.axe` pide una pestaña nueva que el puerto de depuración de Electron no abre, y `settings-updates` intercepta un feed de actualización que vive en el proceso principal. Ese run no se dispara con etiquetas y no crea ninguna release.

Esa compuerta no se mide en segundos, y las patas ni siquiera ejecutan lo mismo: la de la última
22.x mide con `test:coverage` y las del suelo y la 24 corren `Unit tests`, porque repetir la suite entera solo para medirla costaría una corrida más.
En las seis corridas más recientes de `master` que se midieron, `Unit tests` tarda 33–48 s (mediana 45) y la variante con cobertura 50–79 s (mediana 72): unos 27 s de diferencia estructurales, que no dicen nada del código.
A eso se le suma cada host, que mueve la pata entera: la diferencia entre dos patas de un mismo commit fue de 23 a 66 s, y en una corrida salió al revés —la del suelo tardó 157 s contra 124 s de la que mide cobertura—, que es justo la prueba de que el número no habla del proyecto.

### Dependabot

[`.github/dependabot.yml`](.github/dependabot.yml) revisa el repositorio cada día laborable y, cuando hay algo nuevo, abre un pull request en vez de esperar a que alguien haga push. Vigila dos cosas: las dependencias de `package.json` y las acciones del workflow, que van fijadas por SHA con su versión en el comentario.

Los PRs llegan agrupados a propósito. Primero `majors`, y después `production` y `development` con sus saltos de minor y patch revueltos; las acciones tienen su grupo aparte. La razón de separar el major no es el orden: un PR de parches se revisa leyendo el diff del lockfile, y uno que cambia de major se revisa leyendo las notas de la librería, que es otro trabajo.

**Minor y patch.** No piden ceremonia: el job `verify` ya corrió formato, tipos, tipos estrictos, eslint y la suite en el PR, y el `e2e` detrás. Basta con mirar que esté en verde, comprobar que el diff no toca nada fuera de `package.json` y `package-lock.json`, y fusionar. La suite son unos 40 s con dos workers, así que repetirla a mano añade poco.

**Major.** La pregunta no es «¿compila?» sino «¿lo soportan las herramientas que lo leen?». Hay un caso medido en este repositorio: TypeScript 7.0.2 deja los dos chequeos de tipos en **cero errores**, y aun así no se puede adoptar, porque `typescript-eslint` 8 se niega a cargar —«does not support TS 7.0»—: TS 7.0 solo publica el binario `tsc`, sin API de compilador. El puente oficial existe (`typescript` apuntando a `@typescript/typescript6`, el compilador nativo en paralelo) y funciona, pero cambia una dependencia por dos alias y un binario más; mientras la API no llegue en 7.1 y la herramienta no la soporte, ese PR se cierra diciendo exactamente eso.

La lista, en orden:

1. Lee las notas de la versión, no el número: breaking changes, requisitos de Node, cambios de API.
2. Mira los `peerDependencies` de quien la consume. Que compile solo no basta si el lint, el empaquetador o el plugin de turno declaran un rango que no incluye la versión nueva.
3. Reproduce en local con el lockfile que trae el PR: `npm ci`, y después `npm run lint`, `npm run typecheck:strict`, `npm run lint:eslint` y `npm test -- --maxWorkers=2`.
4. Si el paquete es de runtime —los siete de `dependencies` viajan dentro del instalador— mira también el tamaño del bundle; y si toca el shell de Electron, `npm run electron:build` y abrir la app, porque `libarchive.js` y `node-unrar-js` van fuera del asar y un salto de major ahí se nota al extraer, no al compilar.
5. Si sale bien, el commit lo dice; si se aplaza, se cierra el PR con el motivo (o se añade un `ignore` con su comentario). Un PR de major abierto durante meses es ruido que tapa al siguiente.

**Lo que no se hace.** Fusionar en rojo para vaciar la cola, ni `npm audit fix --force`. Hoy `npm audit` no encuentra ninguna vulnerabilidad y [.github/audit-exceptions.json](.github/audit-exceptions.json) no tiene ninguna entrada: un aviso alto o crítico sin parche se acepta ahí por id, con fecha de revisión y de vencimiento, en vez de bajar el nivel del gate. El CI bloquea con `npm audit --omit=dev` —producción limpia, que es lo que se distribuye— y corre el árbol completo con [scripts/audit-gate.cjs](scripts/audit-gate.cjs): el script lee `npm audit --json`, falla ante cualquier aviso alto o crítico que no cubra una excepción viva y ante una excepción vencida que siga cubriendo un aviso, y no gatea los avisos bajos ni moderados.

**Las alertas no las enciende el fichero.** `dependabot.yml` gobierna las actualizaciones de versión; las alertas y los *security updates* se activan en **Settings → Code security**. Esos PRs ignoran el horario y el cooldown de tres días que sí tienen los de versión, y llegan el día que se publica el advisory: se tratan como urgentes, con la misma comprobación pero sin esperar turno.

## Actualizaciones y releases

La copia instalada no se actualiza sola a ciegas: `electron-updater` lee el canal que electron-builder escribe dentro del paquete y comprueba si hay una versión más nueva en el repositorio. El updater existe en la instalación NSIS y en los paquetes de Linux —un `npm run dev` o el portable, que se descomprime en un temporal en cada arranque, no tienen copia que reemplazar—, y nada se descarga hasta que se pulsa el botón: la comprobación es automática, la descarga es una decisión.

### El canal de Linux

Un `.deb` instalado no lee `latest.yml`: en Linux x64 `electron-updater` pide `latest-linux.yml`, y el paquete declara `resources/package-type` (`deb`), así que el updater que corre es `DebUpdater`. Ese archivo lo escribe `scripts/publish-linux-channel.cjs` con los paquetes ya publicados —nombre, tamaño y sha512 de cada uno, la misma lista que el cliente verifica antes de instalar— y lo adjunta; la release y el preflight invocan el mismo script, así que no hay dos copias de los pasos que puedan separarse. En la etiqueta, un paso más levanta `DebUpdater` contra el feed recién publicado —el canal lo deriva de la versión, `beta` para una prerelease— y exige que nombre los dos paquetes; el preflight conserva su propio job para repetirlo a mano sobre una versión ya cortada. No se genera desde la compilación: un rebuild del mismo árbol tiene otros bytes y el canal describiría ficheros que nadie puede descargar. Una versión sin ese archivo no ofrece ninguna actualización en Linux, aunque los paquetes estén en la página.

El mismo probe se corre a mano para repetir la prueba: `node scripts/probe-linux-updater.cjs` levanta `DebUpdater` con un adaptador mínimo, sin Electron, y lee el feed publicado; necesita `npm ci` hecho, porque importa el `electron-updater` del árbol. `--version` es el corte que el feed tiene que ofrecer, y `--installed` es la copia que pregunta. Sin `--installed` los dos son el mismo número y el probe exige que el feed ofrezca exactamente `package.json`, que es lo que usa la etiqueta para saber si el árbol es el último corte. El tercer flag es `--channel`, y casi nunca hace falta: el canal sale del sufijo de `--version` —`beta` para una prerelease, ninguno para una estable—, porque la copia que pregunta lo deriva de su propio número y un canal escrito aparte podría no ser el del build que escribió el feed. Cuando se pasa, manda: el probe pide ese `beta-linux.yml` aunque `--version` sea estable, y el guard de más abajo compara la copia simulada contra ese canal y no contra el que implica la versión. Con `--installed 1.0.52` la pregunta es la que importa a quien todavía no actualizó: `node scripts/probe-linux-updater.cjs --version 1.0.53 --installed 1.0.52` imprime `a copy at 1.0.52 is offered 1.0.53` y las dos entradas con su `sha512`, y falla si el canal no nombra los dos paquetes. `--installed` tiene que ser del mismo canal que `--version`, porque una copia lee el fichero de su canal y nunca el del otro: un número estable contra un corte beta describiría a un cliente al que ese feed no le llega. El probe lo rechaza antes de pedir nada, nombrando los dos ficheros —`--installed 1.0.53 reads latest-linux.yml while this probe asks for beta-linux.yml; a copy on one channel is never offered a cut on another`—, en vez de contestar con el error de versión, que culparía al árbol por un argumento mal puesto. Cuenta el canal que pide la corrida, no el que sugiere el sufijo: un `--channel` explícito que apunte al otro feed también se rechaza. No descarga nada —la descarga automática está apagada—: bajar e instalar es trabajo de los jobs que lo hacen.

Ese número no se escribe en ningún workflow. `node scripts/previous-release.cjs --current 1.0.53` lee la lista de releases y devuelve el release más nuevo del mismo canal que no es ese corte, saltando borradores —que no están en la página—: para un corte estable, el último estable; con `--current 1.0.54-beta.1`, la última beta. El canal se lee del sufijo de la versión, igual que en el probe, porque una copia estable pide `latest-linux.yml` y nunca `beta-linux.yml`: simulada contra un corte beta preguntaría un feed que no le corresponde, y la respuesta no describiría a ningún cliente. Sin ningún release del mismo canal devuelve nada, que es el caso del primer corte de cada canal. El preflight y el job de la etiqueta lo llaman así, toman esa salida como `--installed`, y cuando viene vacía lo avisan en el resumen y siguen en vez de fallar.

### Sin credenciales

El repositorio es público, así que comprobar actualizaciones no necesita ninguna credencial: `electron-updater` lee el canal de la última release (`latest.yml` en Windows, `latest-linux.yml` en Linux) por la misma URL anónima que usaría cualquiera, y el destino sale del `app-update.yml` que electron-builder deja en el paquete. Hubo una época en que no era así: con el repositorio privado esa URL contestaba `404` y la app pedía un token de solo lectura que el usuario tenía que crear a mano. Al abrirlo desaparecieron el campo del token, `OMNI_UPDATE_TOKEN`, el fichero `update-token` y la fecha de caducidad anotada. Si una copia antigua conserva `%APPDATA%\omnicommander-pro\update-token`, se puede borrar: ya nada lo lee.

### Cuando GitHub falla

La comprobación no se queda en error por un fallo pasajero del servidor. Un **5xx** —el `HttpError: 504` con que el proveedor envuelve el fallo, un cuerpo `504 Gateway Time-out` que llega en lugar del manifiesto, o un `Response code 502` del descargador— se reintenta solo, con 30 s, 60 s y 120 s entre intentos; después deja de insistir y el error queda a la vista hasta el siguiente parte automático. La escalera se reinicia en cuanto una comprobación llega a una respuesta —haya actualización o no— y también cuando el usuario pulsa comprobar o descargar, que es la forma de cancelar un reintento pendiente. Un **404** no se reintenta: el feed no tiene lo que la app busca, y repetirlo da el mismo 404 dentro de un minuto. Tampoco se reintenta un fallo de red local, para no despertar a una máquina sin conexión a fallar otra vez. La decisión vive en [electron/updateRetry.cjs](electron/updateRetry.cjs), aparte de `main.cjs` para poder probarla sin arrancar Electron.

#### Cómo se repite la prueba

En `npm run dev` el updater no existe y en el portable tampoco, así que verlo reintentar pide un paquete de verdad y un feed que falle a voluntad. Un paquete sin instalador basta y tarda menos:

```bash
npm run build:electron
npx electron-builder --win --dir     # deja release/win-unpacked/
```

Ese modo no escribe `app-update.yml`, así que se pone uno en `release/win-unpacked/resources/` que apunte a un servidor local. Es lo único que se toca: el ejecutable, el `asar` y el updater son los del paquete.

```yaml
provider: generic
url: http://127.0.0.1:8123/
updaterCacheDirName: omnicommander-pro-updater
```

El servidor contesta lo que diga un fichero de modo y apunta cada petición con su hora, que es lo que se va a mirar después:

```js
// feed.cjs — node feed.cjs 8123, con '503' o '404' escrito en feed.mode
const http = require('node:http');
const fs = require('node:fs');
http
  .createServer((req, res) => {
    const mode = fs.readFileSync('feed.mode', 'utf8').trim();
    fs.appendFileSync('feed.log', `${new Date().toISOString()} ${mode} ${req.url}\n`);
    res.writeHead(Number(mode), { 'content-type': 'text/html' });
    res.end(`<html><body><h1>${mode}</h1></body></html>`);
  })
  .listen(8123, '127.0.0.1');
```

Se arranca con un `userData` aparte para no mezclarlo con el perfil de la máquina, y con el puerto de depuración para poder preguntarle el estado sin tocar la ventana:

```bash
"./release/win-unpacked/OmniCommander Pro.exe" \
  --remote-debugging-port=9333 --user-data-dir="$PWD/.git/omni-work/userdata"
```

A los ocho segundos de arrancar sale el primer chequeo por su propio temporizador, sin pulsar nada. Lo que se lee es `feed.log`: con `503` hay cuatro líneas separadas por 30, 60 y 120 s y ninguna más; con `404`, una sola, y en los cincuenta segundos siguientes no vuelve. El estado sale por el mismo IPC que usan los botones, así que desde la pestaña de depuración basta `window.electronAPI.getUpdateState()` para ver el mensaje que se le enseña al usuario. Al terminar, cerrar las instancias por su ruta —no por nombre, que la copia instalada se llama igual— y retirar el `app-update.yml` puesto a mano.

Un matiz que conviene no olvidar al leer el resultado: el 5xx es de ese servidor local, no de GitHub, así que lo probado es la decisión sobre el mensaje y la espera, no la CDN del proveedor.

### El canal beta

Las versiones de prueba se publican como **prerelease** de GitHub, y el canal estable no las ve nunca: electron-updater pregunta a `/releases/latest`, que las excluye por definición. Para recibirlas hay que pedirlo, con la casilla **Ajustes → Seguridad → Recibir versiones beta**. Marcarla escribe `beta` en `%APPDATA%\omnicommander-pro\update-channel`; desmarcarla borra el fichero, y sin fichero el canal es el estable. El cambio se aplica al momento y lanza una comprobación nueva, porque un interruptor que deja en pantalla el veredicto del feed anterior parece que no hizo nada.

Lo que hace la casilla es poner `allowPrerelease` en el updater: la librería deja de preguntar a `/releases/latest` y recorre la lista de releases, que sí incluye las prereleases, quedándose con la primera entrada — la más reciente, sea beta o estable. Con la copia en una versión estable elige esa entrada sin más filtro; con una beta ya instalada solo acepta betas iguales o mejores, para que nadie retroceda de canal. Dentro de la release pide el fichero de su canal (`beta.yml`) y, si no existe, cae a `latest.yml`; el workflow publica los dos, así que la beta se encuentra en el primer intento y no en el segundo. Cualquier valor que no sea exactamente `beta` se trata como estable, incluido un fichero editado a mano o a medio escribir: una nota ilegible no debe llevar versiones de prueba a quien no las pidió.

Volver al canal estable no degrada la copia instalada. Si tienes una beta más nueva que la última estable, sigues en ella —el updater nunca baja de versión— hasta que salga una estable superior.

### Cortar una release

El job `build` solo se dispara con una etiqueta `v*` y exige que la etiqueta coincida con `version` en [package.json](package.json); si no coinciden, falla después de empaquetar Windows y bajar los paquetes de Linux, y antes de renombrar, comprimir o publicar. Así se cortó la 1.0.41:

```bash
npm version 1.0.41 --no-git-tag-version    # sube package.json y package-lock.json
git commit -am "chore(release): cut 1.0.41"
git push origin master

git tag v1.0.41                            # sobre la punta de master, ya en verde
git push origin v1.0.41                    # solo la etiqueta
```

El commit del *bump* toca dos ficheros y seis líneas: la versión en `package.json` y sus dos entradas del lockfile. La etiqueta no tiene que ir encima de él, y en la 1.0.41 no fue así: se puso 25 commits más tarde, sobre un merge de Dependabot que seguía declarando `1.0.41`, porque el job compara ese campo y no mira la historia. Etiquetar la punta de `master` es lo que se hizo, y así el instalador sale de lo último que ya pasó el CI.

El push de la etiqueta empaqueta el NSIS y el portable, espera el `.deb` y el AppImage del job de Linux, renombra los artefactos sin espacios —GitHub los reescribe al subirlos y `latest.yml` dejaría de encontrarlos—, comprueba que `latest.yml` apunta a un fichero que existe y con el tamaño declarado, y publica la release de una vez en lugar de dejarla en borrador. La release lleva los dos `.exe`, sus `.zip`, el `.blockmap`, `latest.yml`, el `.deb` y el AppImage; después, `linux-channel` baja esos dos paquetes ya publicados, escribe `latest-linux.yml` —y `<canal>-linux.yml` si la versión lleva sufijo— con su tamaño y `sha512`, y los adjunta. Una versión con sufijo añade además `<canal>.yml`, y las copias instaladas los leen sin credencial alguna. El APK Android se compila y firma aparte y se adjunta a la release como `OmniCommander-Pro-<versión>-android.apk`; el workflow no lo genera. De punta a punta, la 1.0.41 tardó 12 min 47 s desde el push de la etiqueta hasta la release publicada: 15 s para comprobar el suelo de Node, las tres patas de `verify` de 2 min 40 s, 3 min 1 s y 1 min 37 s —en paralelo—, 1 min 17 s de `Build app and Storybook`, 4 min 48 s de `e2e` y 4 min 34 s del job que empaqueta y publica.

**Cortada la 1.0.42 (8-nov-2026).** La etiqueta fue sobre el commit del *bump* (`ee1eae1`) y no sobre la punta de `master`, que un commit después solo añadía una sección de este documento. Moverla habría pedido borrar el tag de una release ya publicada y resubir sus seis assets con otro `sha512` para entregar el mismo instalador, porque el README no entra en `build.files`. La release salió publicada, marcada Latest, con sus seis ficheros: el instalador de 125 570 671 bytes, su `.blockmap` de 132 157, los dos `.zip` de 125 573 692 y 113 202 362, el portable de 113 188 849 y un `latest.yml` de 366 que declara el tamaño del instalador y coincide con el que sirve GitHub. Los pasos 6 y 7 de la checklist —instalar en una máquina limpia y que una copia de la 1.0.41 vea la 1.0.42— siguen sin ejercerse.

**Cortada la 1.0.43 (9-nov-2026).** Etiqueta sobre la punta de `master` (`ced4612`), con el CI ya en verde sobre ese mismo commit, y release publicada, marcada Latest, con sus seis ficheros. La justifican dos arreglos y nada más: el updater que perdía una descarga terminada cuando una comprobación posterior volvía a ofrecer la misma versión (`a70a9bf`) y la ventana que se quedaba muerta cuando su renderer se caía, que ahora escribe el motivo en `omnicommander-renderer.log` y se recarga hasta tres veces (`0315c6e`). El camino no fue el de la 1.0.42: `Build and publish` falló dos veces en `Package Windows artifacts` con `Response code 504 (Gateway Time-out)` —la primera al llegar a las herramientas de NSIS, la segunda al relanzar los jobs fallidos veinte minutos después—, y no era el paquete sino GitHub devolviendo 504 también en su web; el tercer intento empaquetó y publicó a las 05:48:59 UTC, veintinueve minutos después del push de la etiqueta. Los números, medidos descargando: el instalador pesa 125 572 341 bytes y su `sha512` en base64 coincide carácter por carácter con el del `latest.yml` de 366 bytes, que declara ese mismo tamaño; el `.blockmap` pesa 132 210, el `.zip` del instalador 125 575 538 y el portable 113 190 552. Con esa descarga quedan cerrados el paso 3 —`git tag --list 'v1.0.43*'` vacío en local y en el remoto antes de cortar— y el paso 5. El 7 se ejerció después desde la copia instalada, con la misma app de la 1.0.41 y sus propios botones: la comprobación devolvió `available 1.0.43` y la descarga `downloaded 100%`, con 125 572 341 bytes en `pending/` y el mismo `sha512` en su `update-info.json`. Antes de eso, una veintena de comprobaciones se quedaron en error porque GitHub contestaba 504 al `latest.yml` de la release; la primera que encontró el manifiesto bueno pasó sin tocar nada más. El paso 6 sigue abierto: instalar en una máquina limpia, porque aquí el UAC no deja pasar y la copia continúa en 1.0.41.

**Cortada la 1.0.44 (9-nov-2026).** Etiqueta sobre la punta de `master` (`b67d990`, con el CI en verde sobre ese mismo commit) y release publicada, marcada Latest, con sus seis ficheros. La justifica un arreglo y nada más: el updater que ahora reintenta una comprobación que topó con un 5xx (`da6fb47`), con su escalera probada en vuelo sobre un paquete de esta misma versión. El camino fue el más terco hasta la fecha: `Build and publish` falló tres veces seguidas en `Package Windows artifacts` —el primer intento murió a los diez minutos con `Response code 504 (Gateway Time-out)` de GitHub al empaquetar, y los dos siguientes en ese mismo paso, aunque de esos dos no se abrió el log y no se afirma que fuera el mismo 504—, y el cuarto empaquetó y publicó a las 08:22:46 UTC, cincuenta y un minutos después del push de la etiqueta. Los números, medidos descargando: el instalador pesa 125 572 974 bytes y su `sha512` en base64 coincide carácter por carácter con el del `latest.yml` de 366 bytes, que declara ese mismo tamaño; el `.blockmap` pesa 132 135, el `.zip` del instalador 125 576 260, el `.zip` del portable 113 203 830 y el portable 113 190 837. Con esa descarga quedan cerrados el paso 3 —`git tag --list 'v1.0.44*'` vacío en local y en el remoto antes de cortar— y el paso 5. El 6 sigue abierto, y se ha mirado por qué no se puede cerrar desde esta máquina: no hay ninguna limpia donde instalarlo y aquí tampoco cabría, con el detalle al final de «Instalar el build para comprobarlo». El 7 sí se ejerció después, con la copia instalada en `C:\Program Files\OmniCommander Pro` —que seguía en 1.0.41, saltándose la 1.0.43— y sus propios botones: su primera comprobación devolvió `available 1.0.44` y la descarga terminó en `downloaded 100%`, con 125 572 974 bytes en `pending/` y el `sha512` del manifiesto en su `update-info.json`, comprobado hasheando el fichero descargado.

**Cortada la 1.0.45 (9-nov-2026).** Etiqueta sobre la punta de `master` (`aaec8c3`, con el CI en verde sobre ese mismo commit, run 42628022325) y release publicada, marcada Latest, con sus seis ficheros. La justifica un arreglo visible y nada más: Atrás y Adelante escribían `currentPath` directamente en la pestaña y entraban en una carpeta protegida sin pedir su contraseña, mientras que abrirla desde la lista, el árbol o la barra de ruta sí la pedían. Ahora los dos botones comparten un solo paso que hace la misma comprobación que la navegación, deja la pestaña y su índice quietos y abre el modal de desbloqueo (`04e3f2c`), con cuatro tests nuevos en `src/hooks/usePanels.history.test.tsx` —retroceso, avance, paso sin protección y los dos extremos del historial— que fallan sobre la implementación anterior: con el `usePanels.ts` de `e39cf86` fallan los dos de carpeta protegida y con el arreglo pasan los cuatro. El commit está en `master` con el CI en verde sobre él —«CI and Release» número 252, id 42623464583, de las 13:12:41 a las 13:25:17 UTC del 9-nov—, con `Node floor`, las tres matrices de tipos/lint/tests, el *build* de la app y Storybook y el `e2e` en verde, y `Build and publish` saltado por no haber etiqueta; la suite queda en 149 ficheros y 1115 tests. Los números, medidos descargando: el instalador pesa 125 573 068 bytes y su `sha512` en base64 coincide carácter por carácter con el del `latest.yml` de 366 bytes, que declara ese mismo tamaño; el `.blockmap` pesa 132 300, el `.zip` del instalador 125 576 325, el `.zip` del portable 113 205 081 y el portable 113 191 948. El run de la etiqueta —«CI and Release» número 254, id 42629696006, de las 13:55:10 a las 14:07:21 UTC— pasó entero y publicó a las 14:06:48. Con esa descarga quedan cerrados el paso 3 —`git tag --list 'v1.0.45*'` vacío en local y en el remoto antes de cortar— y el 5. El 6 sigue en el mismo bloqueo de máquina limpia que la release anterior. El 7 sí se ha ejercido después con la copia instalada —en `C:\Program Files\OmniCommander Pro`, todavía en 1.0.41— y sus propios IPC: su primera comprobación devolvió `available 1.0.45` y la descarga terminó en `downloaded 100%`, con los 125 573 068 bytes en `pending/` y el `sha512` del manifiesto en su `update-info.json`, comprobado hasheando el fichero descargado; el instalador de la 1.0.44 que estaba ahí desde la mañana quedó sustituido. Falta la instalación en sí, que aquí pide contestar al UAC.

**Cortada la 1.0.47 (14-nov-2026).** Etiqueta anotada `v1.0.47` sobre la punta de `master` (`44f8850`, «chore(release): cut 1.0.47») y release publicada, marcada Latest, con sus seis ficheros. No hay ningún cambio de producto que la justifique: el commit sube el número en `package.json` y en sus dos entradas del lockfile, y su único cometido es que la etiqueta caiga sobre un árbol que el CI ya ha verificado. El head anterior (`1979da5`) estaba en verde con las siete comprobaciones, y el run de la etiqueta volvió a pasar el árbol entero. Los dos push —el de la rama y el de la etiqueta— pasaron además el hook completo por separado: `check:links`, `lint`, `typecheck:strict`, 1302 tests y los 5 e2e de humo, en verde las dos veces. El run de la etiqueta —«CI and Release» número 391, id 43573250058, del 14-nov— arrancó a las 07:54:12 UTC y publicó a las 08:07:17, **13 min 05 s**, con el suelo de Node, las tres patas de tipos/lint/tests, el `e2e`, `Build app and Storybook` y `Build and publish` en verde. Los números, medidos descargando: el instalador pesa 125 603 189 bytes y su `sha512` en base64 coincide carácter por carácter con el del `latest.yml` de 366 bytes, que declara ese mismo tamaño; el `.blockmap` pesa 132 138, el `.zip` del instalador 125 606 372, el `.zip` del portable 113 229 866 y el portable 113 215 956. Con esa descarga quedan cerrados el paso 3 —`git tag --list 'v1.0.47*'` vacío en local y en el remoto antes de cortar—, el 4 y el 5. El 6 sigue abierto por el bloqueo de siempre: no hay una máquina limpia donde instalarlo, y esta ya lleva una copia desde el 8-nov. Del 7 queda abierto lo que no llegó a pulsarse, no lo que faltó por comprobar: con la copia instalada —que estaba en **1.0.46**, no en la 1.0.41 que dan por hecha las entradas anteriores— y la casilla beta desmarcada, **Ajustes → Seguridad → Actualizaciones → Buscar actualizaciones** devolvió «Versión 1.0.47 disponible» y el chip `v1.0.47` en la cabecera; la descarga dejó los 125 603 189 bytes en `pending/` con el `sha512` del manifiesto en su `update-info.json`, y el instalador se aplicó al cerrarse la ventana por `autoInstallOnAppQuit` en vez de por el chip **Instalar**, porque la descarga se adelantó y no llegó a pulsarse. La copia relanzada se identifica con 1.0.47 en las tres fuentes —`navigator.userAgent`, `FileVersion` del `.exe` y la entrada de desinstalación del registro—, y su siguiente comprobación contesta «Ya tienes la última versión». Lo que queda abierto del 7 es el consentimiento de UAC, que `C:\Program Files` pide para aceptar los ficheros nuevos y que se contestó fuera de la sesión que conducía la prueba.

Una versión con sufijo en `package.json` (`1.0.42-beta.1`) se publica **sola** como prerelease: el paso de publicación marca `prerelease` cuando el número lleva un guion, así que una beta no aparece como Latest ni llega a las copias que no han marcado la casilla de arriba. La etiqueta sigue teniendo que coincidir con esa versión (`v1.0.42-beta.1`), y la release lleva su `latest.yml` como cualquier otra más un `beta.yml` copiado de él —el fichero que el updater pide primero dentro de la release elegida—, así que ambos apuntan al mismo instalador.

### Ensayar el release sin publicar una versión

Cortar una etiqueta sobre la versión que ya está en `package.json` no es una prueba: `build` no distingue un ensayo de un release, así que publicaría la versión pendiente como **Latest** y las copias instaladas la verían en la siguiente comprobación del updater. Para ejercer el flujo entero —empaquetado, nombres de artefactos, `latest.yml`, canal beta y publicación— sin tocar el feed estable se usa la misma ruta que un canal beta: una versión con sufijo, en un commit que no llega a `master`.

```bash
git switch -c release-smoke-test
npm version 1.0.46-beta.1 --no-git-tag-version   # sube package.json y package-lock.json
git commit -am "chore: bump to a beta version for a release smoke test"
git tag v1.0.46-beta.1
git push origin v1.0.46-beta.1                   # solo la etiqueta; la rama se queda local
git switch master
git branch -D release-smoke-test
```

El push de la etiqueta corre el workflow entero —las tres patas de `verify`, el `e2e`, `github-access`, `builds`, `linux-packages`, `build` y `linux-channel`— y publica una **prerelease** con sus once ficheros: siete de Windows —los dos `.exe`, sus dos `.zip`, el `.blockmap`, `latest.yml` y el `beta.yml` que el updater de una copia beta pide primero— y cuatro de Linux —el `.deb`, el AppImage, `latest-linux.yml` y `beta-linux.yml`. La medición de 8-nov-2026, con una `1.0.42-beta.1` y una release que todavía no llevaba Linux, dio doce minutos de punta a punta, de los cuales el job de publicación tardó 3 min 51 s, con artefactos de 113 MB y 125 MB.

Dos detalles que ahorran una sorpresa. El número tiene que ser distinto del que se piense publicar después, y por eso el ejemplo salta a `1.0.46-beta.1` en lugar de quedarse en la `1.0.45`, que es la siguiente que toca publicar: una etiqueta `v1.0.45` sobre esa versión publicaría la real, no una prueba. El sufijo conviene que sea el de un canal que ya exista (`beta.1`), porque el job copia `latest.yml` a `<canal>.yml` tomando el sufijo como nombre de canal. Y el commit se queda fuera de `master` a propósito: no hay nada que revertir, y `package.json` sigue con la versión que va a publicarse.

Leída la ejecución, se retira entero y empezando por la release: borrar solo la etiqueta deja una prerelease publicada apuntando a una etiqueta que ya no existe, y una copia en canal beta la seguiría viendo.

```bash
# Releases → la beta → Delete   (o: gh release delete v1.0.46-beta.1 --yes)
git push origin --delete v1.0.46-beta.1
git tag -d v1.0.46-beta.1
```

Queda comprobado con `git tag --list 'v1.0.46*'` vacío en local y en el remoto, y con que `…/releases/tags/v1.0.46-beta.1` contesta `404`. Antes de cortar la primera release detrás de un cambio en el workflow, este ensayo es el que dice si el `build` sigue en pie sin gastar un número de versión.

### Retirar una versión publicada por error

Borrar la release no desinstala nada: la copia instalada conserva su versión, y `allowDowngrade` sigue en `false` —nada en `electron/main.cjs` lo toca—, así que `isUpdateAvailable` descarta cualquier número menor y el updater no baja nunca. Lo que cambia es el feed: sin esa release, `/releases/latest` —la URL por la que el proveedor de GitHub resuelve el canal estable— pasa a apuntar a la anterior que no sea borrador ni prerelease, y una copia en la versión retirada se queda donde está, sin nada que instalar hasta que salga una superior.

De ahí las dos reglas. La release se borra **antes** que la etiqueta: al revés queda una release publicada colgando de una etiqueta inexistente, y `/releases/latest` no la distingue de una buena. Y si alguien llegó a instalarla, borrarla no lo arregla —no hay marcha atrás—, así que la corrección es publicar una versión **más alta**, no reetiquetar la misma: una copia ya en `1.0.41` no volvería a instalar otra `1.0.41`, porque `isUpdateAvailable` compara igualdad y contesta que no hay nada.

```bash
gh release delete v1.0.41 --yes     # o Releases → la versión → Delete release
git push origin --delete v1.0.41
git tag -d v1.0.41
```

Se comprueba al final: `git ls-remote --tags origin 'v1.0.41*'` vacío, `gh release view v1.0.41` contestando que no existe, y `…/releases/latest` devolviendo la `1.0.40`. Si el número no se va a reutilizar, `gh release delete v1.0.41 --yes --cleanup-tag` hace los dos pasos de una vez; a mano se separan porque el orden importa.

Lo que **no** arregla el problema, y por qué:

- **Ponerla en borrador o marcarla prerelease.** Saca la versión del canal estable en el acto y conserva los ficheros, así que sirve de freno mientras se decide; pero no devuelve a nadie a la anterior, y marcarla prerelease la deja visible para las copias con la casilla beta, que eligen la primera entrada del feed sin filtrar.
- **Editar a mano el `latest.yml` de la release.** Un manifiesto que declara un número menor no produce marcha atrás: el updater lo compara y lo ignora. Y si su `sha512` o su `size` dejan de coincidir con el fichero, quien sí tenga una versión anterior ve un error de comprobación en vez de una actualización.
- **Resubir un instalador recompilado con el mismo número.** Nadie que ya tenga esa versión lo recibe, y quien esté descargando en ese momento puede acabar con los bytes de uno y el hash del otro.
- **Borrar todas las estables.** El canal estable se resuelve por `…/releases/latest` y sin ninguna el updater falla con `ERR_UPDATER_LATEST_VERSION_NOT_FOUND`; la anterior es justo la que hay que dejar en pie.
- **Borrar solo la etiqueta.** La release sigue publicada y el feed la sigue sirviendo: es el caso que deja la versión viva sin código detrás.

Si nadie llegó a descargarla, el borrado es limpio y no hay nada más que hacer. El contador de descargas de cada asset —o `gh release view v1.0.41 --json assets`— dice si alguien la cogió; no dice si la instaló, porque instalar no deja rastro en el repositorio, y una descarga de más se resuelve igual con una versión nueva.

### Firma y SmartScreen

**Hoy no hay firma.** `package.json` no declara `certificateSubjectName` ni `signingHashAlgorithms`, el workflow no define `CSC_LINK`, y no hay ningún paso de `signtool` en el repositorio: electron-builder empaqueta el NSIS y el portable sin firmar. La consecuencia es la de cualquier binario sin reputación — la primera vez que alguien ejecuta el instalador, SmartScreen muestra «Windows protegió su PC» y hay que pasar por *Más información → Ejecutar de todas formas*. No es un fallo del build ni algo que se arregle con una opción: un certificado de firma de código con reputación se compra, y uno autofirmado no cambia ese aviso, solo lo hace aparecer con otro nombre.

El día que haya certificado, el cambio es una línea en `build.win` (`certificateSubjectName`) más el secreto con el fichero `.pfx` que lea el job de build; nada más del flujo depende de ello, porque los artefactos ya se renombran sin espacios y `latest.yml` ya se comprueba.

**El APK Android se firma aparte.** `android/app/build.gradle` firma el release con `android/keystore.properties` y el `.jks` local, ambos ignorados por Git; el APK de la 1.0.61 está firmado con esa clave. Igual que con Windows, no se guarda ninguna clave en el repositorio, y perderla impide publicar actualizaciones que Android acepte encima de la instalada. Los detalles están en [docs/android.md](docs/android.md).

### Instalar el build para comprobarlo

`build.nsis` declara `oneClick: false` y `perMachine: false`, y eso no significa «instalar solo para el usuario actual»: significa que el instalador no obliga a instalar para todos y muestra la página que pregunta si es para todos los usuarios o solo para el actual. Quien lo ejecuta en silencio no ve esa página, y el resultado tampoco es la carpeta del usuario. Medido el 8-nov-2026 instalando la 1.0.40 con `Setup.exe /S`: quedó en `C:\Program Files\OmniCommander Pro` —404 MB—, con la entrada de desinstalación en `HKLM`, `DisplayVersion 1.0.40` y el desinstalador con `/allusers`. `perMachine: false` no impide esa instalación para todos los usuarios; solo evita que sea la única opción.

Tampoco sirve `/D=` para elegir carpeta cuando se instala así. En la misma prueba el destino se pidió con `/D=G:\temp\oc-app` como último argumento y sin comillas, que es la forma que exige NSIS, y el fichero acabó igualmente en `C:\Program Files`. El script sí trae su propio lector de `/D=` —`GetDParameter`, en `multiUser.nsh`—, pero aquí no llegó a aplicarse: la copia quedó donde decide el modo de instalación, no donde decía el argumento. Para elegir carpeta está la página del instalador gráfico; en silencio el destino no se negocia, y lo que queda es desinstalar al terminar:

```bash
"C:\Program Files\OmniCommander Pro\Uninstall OmniCommander Pro.exe" /allusers /S
```

Ese orden es el de la checklist: el paso 6 se cierra instalando en una máquina que se pueda tirar o desinstalando lo que se instaló, y la copia sirve sobre todo para el paso 7, porque el updater solo existe en la instalación NSIS. Una copia que se queda en `C:\Program Files` no daña nada, pero ocupa sitio y sale en «Aplicaciones instaladas» de todos los usuarios de la máquina.

### Actualizar las cifras de una nota

La sección «Tests» de una nota de release no se escribe a mano: `npm run test:counts` corre la suite y reescribe sólo los números que la nota ya cita —el total de la frase y los `N casos` de cada fichero nombrado— junto con el commit donde se midieron. El sello sólo se mueve cuando cambió algún recuento o algún `.test.ts` desde esa medición: un commit que sólo toca documentación no envejece la nota. La prosa, la lista de ficheros y las tablas se quedan como están, y un fichero nuevo, ampliado o renombrado no entra solo: hay que nombrarlo en la nota primero. Para que no se quede fuera sin que nadie lo note, la corrida compara la lista con los `.test.ts` añadidos, ampliados o renombrados entre la etiqueta anterior a la versión de la nota y el commit donde la nota dice que se midieron —o `HEAD`, que es el que `--write` va a sellar—; si la versión ya tiene etiqueta, la nota está cerrada y la ventana termina en esa etiqueta, y avisa de cada uno que cuenta y la nota no nombra —`unnamed scripts/test-counts.test.ts: 23 casos, changed since v1.0.53 and not named in docs/releases/1.0.54.md`—; es un aviso y no un fallo, porque la lista sigue siendo de quien escribe la nota. Así una nota publicada no se mueve con los tests del release siguiente, y sin una etiqueta anterior a su versión la corrida lo dice en vez de callarse.

```bash
npm run test:counts -- --doc docs/releases/1.0.53.md          # qué cambiaría
npm run test:counts -- --doc docs/releases/1.0.53.md --write  # lo escribe
npm run test:counts                                           # el recuento, sin doc
```

Sin `--write` el fichero no se toca: imprime una línea `would change` por cada número que cambiaría, `kept` por cada uno que ya coincide, y termina con `already quotes these numbers` cuando no hay nada que hacer. Con `--write` escribe el fichero y deja las mismas líneas con `changed` como registro de lo que movió. Sobre una nota cerrada no escribe: sólo comprueba la lista contra la etiqueta y termina. Cuando el sello se mueve, sale de `git rev-parse --short=7 HEAD`, y por eso la corrida se niega a empezar si hay algún `.test.ts` modificado o sin seguimiento —`uncommitted test changes: …`—: los números vendrían del árbol de trabajo y el sha de un commit que no los contiene. El orden es commitear el trabajo, medir y commitear la nota con ese sha.

Dos cosas más cortan la corrida antes de escribir nada: una suite que no pasa (`the suite did not pass`), porque el recuento de un rojo no describe nada, y un fichero que la nota cuenta y la corrida no produjo (`the run has no results for …`), que es el caso en que la nota y los tests se separaron y reescribir el número taparía el hueco. Los fallos salen como `::error::…` y el proceso termina con estado 1, así que el script se puede correr tal cual en un workflow.

### Checklist de una release

1. La rama está en verde: formato, tipos, lint, tests y e2e en el CI, no solo en local.
2. `version` en `package.json` es la que va a publicarse y la etiqueta `v` coincide con ella (el job `build` falla si no). Para Android, `versionName` y `versionCode` en `android/app/build.gradle` ya son los de esa versión.
3. `git tag` no existe ya con ese número, ni en local ni en el remoto.
4. Cuando termine el workflow de la etiqueta —incluido `linux-channel`—: la release no está en borrador y lleva los dos `.exe`, sus `.zip`, el `.blockmap`, `latest.yml`, el `.deb`, el AppImage y `latest-linux.yml`; una versión con sufijo añade además `<canal>.yml` y `<canal>-linux.yml` (por ejemplo, `beta.yml` y `beta-linux.yml`). El workflow no genera el APK Android: se compila y firma en local (ver [docs/android.md](docs/android.md)) y se adjunta a la release como `OmniCommander-Pro-<versión>-android.apk`.
5. `latest.yml` apunta a un fichero que existe en la release y con el tamaño declarado; `latest-linux.yml` apunta al `.deb` y al AppImage, con sus tamaños y `sha512`.
6. Se ha descargado el instalador de la release y se ha instalado en una máquina limpia: abre, encuentra la versión y el updater ve la siguiente.
7. Una copia instalada de la versión **anterior** ve la nueva: con la casilla beta desmarcada, **Ajustes → Seguridad → Actualizaciones → Buscar actualizaciones** ofrece el número que acaba de publicarse, y después de instalarla la app se identifica con ese número. Es el único paso que ejerce el feed de verdad —`/releases/latest` y el `latest.yml` que va dentro de la release— en vez de la API de GitHub: si la versión no aparece, el fallo está en el manifiesto o en el flag de prerelease, no en la descarga, y la comprobación del paso 5 no lo habría visto porque mira los ficheros, no lo que el updater pregunta. El mensaje del error dice de quién es la culpa, y no siempre por el código: `/releases/latest` envuelve cualquier fallo en `ERR_UPDATER_LATEST_VERSION_NOT_FOUND` y deja el estado dentro del texto, así que un `504 Gateway Time-out` —o cualquier otro `5xx`— es GitHub caído, y le pasa igual a cualquier repositorio en ese momento, mientras que un `404` en esa URL sí es nuestro y significa que no queda ninguna estable publicada, solo borradores o prereleases. Un `404` al pedir el `latest.yml` de la release es siempre nuestro —la release existe pero le falta el manifiesto— y sale como `ERR_UPDATER_CHANNEL_FILE_NOT_FOUND`; cualquier otro estado al pedir ese fichero se relanza tal cual como `HTTP_ERROR_<código>`.
8. El APK Android firmado está adjunto a la release con su versión en el nombre y se ha instalado en un teléfono Android 7.0 o posterior: arranca, pide el permiso de acceso a todos los archivos y lista el almacenamiento interno y la tarjeta SD.
9. Los volcados `.txt` de la raíz y las builds viejas de `release/` se borran cuando ya no hacen falta; un `release/` con versiones de varias semanas ocupa más de un giga y no lo usa nadie.

**El paso 6 no se ha podido ejercer desde esta máquina, y el 9-nov-2026 se miró en vez de darlo por hecho.** Instalar en limpio pide una máquina que no haya visto nunca OmniCommander, y esta no lo es: lleva una 1.0.41 desde el 8-nov en `C:\Program Files\OmniCommander Pro`, con su entrada de desinstalación en `HKLM`, así que cualquier cosa que se instale encima hereda ese perfil y no prueba el caso. Tampoco hay una segunda: es Windows 10 Pro 2009 sin `WindowsSandbox.exe` —el estado de la característica ni siquiera se puede consultar sin elevación—, sin los cmdlets de Hyper-V y sin Docker. E instalar en silencio aquí no sustituye la prueba: `Setup.exe /S` acaba en `C:\Program Files`, como quedó medido el 8-nov, y escribir ahí pide elevación, que este proceso no tiene (`elevado: False`, `ConsentPromptBehaviorAdmin: 2`), de modo que el aviso de UAC se quedaría sin respuesta. Lo que sí queda comprobado del artefacto que se habría instalado: `Get-AuthenticodeSignature` sobre el `Setup` descargado lo da `NotSigned`, y eso encaja con lo que dice «Firma y SmartScreen» —en una máquina limpia el aviso saldrá y habrá que pasar por *Más información → Ejecutar de todas formas*, que es el comportamiento esperado mientras no haya certificado, no un fallo de esta release—; sus 125 572 974 bytes y su `sha512` son los del `latest.yml`, que es lo que el updater compara antes de instalar. Cerrarlo pide una máquina o máquina virtual de Windows donde alguien pueda contestar a SmartScreen y al UAC: ejecutar el instalador, pasar el aviso, ver que la app abre, que **Ajustes → Seguridad → Actualizaciones** dice 1.0.44 y que buscar actualizaciones contesta que no hay ninguna más nueva.

El orden que hace que la beta llegue antes es el del propio flujo: se publica primero la beta (`1.0.22-beta.1`), se deja rodar, y cuando toca se publica la estable (`1.0.22`). Una copia con la casilla marcada ve la beta en cuanto se publica, porque su lista de releases incluye las prereleases; una copia sin marcar sigue mirando `latest.yml` y no ve la beta ni cuando ya existe, porque `/releases/latest` excluye por definición todo lo que no es la última estable.

## Formato

[.prettierrc](.prettierrc): punto y coma, comillas simples, 120 columnas y fin de línea LF. [.prettierignore](.prettierignore) deja fuera el lockfile, el bundle vendorizado de `public/` y la documentación. [.gitattributes](.gitattributes) fuerza LF en el checkout para que la comprobación de formato dé lo mismo en Windows que en el CI. Y como Prettier no mira este fichero, sus tablas las vigila [README.tables.test.ts](README.tables.test.ts): falla si una columna deja de estar alineada, si una fila pierde una celda o si el separador no cubre su columna.
