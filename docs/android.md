# App Android de OmniCommander Pro

La app Android es una aplicación autónoma para teléfonos, tabletas y plegables. Empaqueta la misma interfaz de OmniCommander Pro en un APK y trabaja directamente sobre los archivos del teléfono, sin PC ni servidor. No sustituye a la app de escritorio: cubre el uso móvil y deja fuera las funciones que dependen de Windows.

La interfaz es la misma de escritorio adaptada al ancho disponible: en un teléfono se ve un panel a ancho completo con controles táctiles, y en una tableta o un plegable desplegado se pueden ver dos paneles. El proyecto vive en [`android/`](../android).

## Descargar e instalar

Cada release publica el APK firmado en la página de releases:

- [OmniCommander-Pro-1.0.61-android.apk](https://github.com/earenbaz80/omni-commander/releases/download/v1.0.61/OmniCommander-Pro-1.0.61-android.apk)

El nombre sigue el patrón `OmniCommander-Pro-<versión>-android.apk`. Para instalarlo:

1. Descarga el APK en el teléfono o desde el PC.
2. Ábrelo en el teléfono. Si el sistema lo pide, permite instalar apps de esa fuente.
3. Instálalo. Con el teléfono conectado por USB y la depuración USB activada también vale `adb install -r OmniCommander-Pro-1.0.61-android.apk`.

La app no se actualiza sola: cada versión se descarga e instala a mano. Requiere **Android 7.0 o posterior** (minSdk 24). El APK actual usa `compileSdk 36`, `targetSdk 34` y Gradle 8.13.

## Primer arranque y permisos

La app trabaja sobre todo el almacenamiento del teléfono, así que necesita el permiso de acceso a todos los archivos:

1. Al abrirla por primera vez se abre la pantalla de ajustes de Android.
2. Activa el interruptor de **OmniCommander** en «Acceso a todos los archivos».
3. Vuelve atrás.

Si el permiso no se concede, la app no puede listar ni modificar las unidades del teléfono. El menú superior permite recargar la app o volver a abrir la pantalla de permisos cuando haga falta.

## Uso en el teléfono

- **Barra superior:** muestra la unidad y la carpeta actuales (`UNIDAD`, ruta), el menú de la esquina izquierda, el botón de panel (1/2) y la búsqueda.
- **Panel 1 / Panel 2:** en un teléfono se alterna entre ambos con el botón de la barra superior o deslizando sobre la lista. En una tableta o un plegable desplegado se pueden ver los dos a la vez.
- **Barra de ruta:** permite subir, abrir el menú de unidades y carpetas, recargar y escribir una ruta concreta.
- **Selección:** toca una fila para seleccionarla y mantén pulsada para abrir el menú contextual (copiar, mover, renombrar, borrar, compartir, etc.).
- **Barra inferior:** nueva carpeta, buscar, cambiar la vista (lista, breve, miniaturas, galería) y opciones. Con archivos seleccionados aparecen copiar, mover, borrar y compartir.
- **Menú lateral:** cambia entre unidades y carpetas del teléfono, o escribe una ruta. Se abre con el botón de arriba a la izquierda o deslizando la barra superior hacia la derecha o hacia abajo.
- **Botón de opciones:** reúne diseño, ordenación, vista, ajustes, ayuda, recarga y permisos.

### Funciones disponibles

- Explorar el almacenamiento interno y la tarjeta SD.
- Crear carpetas y renombrar entradas.
- Copiar, mover y borrar archivos y carpetas.
- Previsualizar imágenes, texto, audio y vídeo.
- Crear y extraer archivos ZIP y TAR.
- Calcular hashes y consultar el uso de disco.
- Compartir archivos con el menú de Android.
- Interfaz en los siete idiomas de la app, temas y ajustes de vista.
- Ayuda integrada con una pestaña propia de Android y móvil; en el teléfono se abre en esa pestaña.

### Funciones que no están en el teléfono

Dependen de la app de escritorio o de Windows y no se ofrecen en Android:

- Compartir por red entre dispositivos.
- Mapas sin conexión.
- Archivos RAR y 7z.
- Abrir programas externos con el shell.
- Limpieza del sistema (temporales, Prefetch, etc.).
- Línea de órdenes MS-DOS y comandos Winget.

La PWA y el modo LAN son otra vía distinta: permiten abrir desde el navegador de un teléfono el servidor de un PC en la misma Wi-Fi (`OMNI_LAN=1` y código de emparejamiento). El APK no los necesita.

## Estructura en el repositorio

| Ruta | Contenido |
| --- | --- |
| `android/` | Proyecto Gradle de la app: `app/build.gradle`, `settings.gradle`, `gradlew` y el módulo `app`. |
| `android/app/src/main/assets/www` | Interfaz compilada que empaqueta el WebView; la genera `vite build --mode android`. |
| `android/app/src/main/java/com/omnicmd/mobile/LocalFsBridge.java` | Puente nativo `window.omniAndroid` con las operaciones de archivos, permisos y compartir. |
| `src/services/androidApi.ts` | Cliente TypeScript del puente nativo dentro de la interfaz. |
| `src/components/MobileShell.tsx` y `src/components/mobile/` | Shell táctil: barra superior, barra de acciones, menú lateral, hoja de opciones y textos. |
| `src/hooks/useDeviceLayout.ts` | Detecta ancho, orientación y modo táctil para elegir diseño compacto o de dos paneles. |
| `docs/screenshots/android.png` | Captura de la interfaz en modo teléfono. |

La UI se sirve desde un origen local del WebView y las operaciones de archivos pasan por el puente nativo; la app Android no habla con `server.cjs`.

## Compilar en local

Requisitos:

- Node y dependencias instaladas (`npm ci`).
- JDK 17-21 para Gradle (por ejemplo `JAVA_HOME=C:\Users\<usuario>\.jdks\jbr-21.0.11`).
- Android SDK con `compileSdk 36` instalado y `ANDROID_HOME` o `android/local.properties` apuntando a él.
- Gradle se usa a través del wrapper `android/gradlew`.

APK de depuración:

```bash
npm run build:android
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run build:android` compila la interfaz con `vite build --mode android` en `android/app/src/main/assets/www` y genera el APK de depuración en `android/app/build/outputs/apk/debug/`.

APK de release firmado (el que se adjunta a la release):

```bash
npx vite build --mode android
cd android && ./gradlew assembleRelease
# android/app/build/outputs/apk/release/app-release.apk
```

## Firma y publicación

`android/app/build.gradle` firma el release solo si existe `android/keystore.properties`, con las propiedades `storeFile`, `storePassword`, `keyAlias` y `keyPassword`. El `android/keystore.properties` y el archivo `.jks` están ignorados por Git: no se guardan en el repositorio ni en los assets de la release.

Conserva la clave de firma: Android rechaza una actualización instalada encima si está firmada con otra clave. Sin `keystore.properties`, `assembleRelease` genera un APK sin firmar que no sirve para publicar.

El APK no lo compila el workflow de CI: se compila y firma en local y se adjunta a mano a la release con el nombre `OmniCommander-Pro-<versión>-android.apk`. Al subir la versión hay que actualizar `versionName` (y `versionCode`) en `android/app/build.gradle`.

## Problemas frecuentes

- **No aparecen las unidades:** falta el permiso de acceso a todos los archivos; vuelve a abrirlo desde el menú superior.
- **Gradle falla al arrancar:** revisa que `JAVA_HOME` apunte a un JDK 17-21 y que el SDK Android tenga el paquete de `compileSdk 36`.
- **Android no deja instalar la actualización:** la firma no coincide con la versión instalada; desinstala la anterior o usa la misma clave de firma.
- **No se puede extraer un RAR o 7z:** en el teléfono solo se trabaja con ZIP y TAR; usa la app de escritorio para RAR/7z.
