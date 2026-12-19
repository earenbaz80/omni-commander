package com.omnicmd.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Standalone Android shell for OmniCommander.
 *
 * The whole UI is packaged into the APK under assets/www and served to the
 * WebView from a local https origin through shouldInterceptRequest, so the app
 * never needs a server on a PC. File operations go through LocalFsBridge,
 * exposed to JavaScript as window.omniAndroid.
 *
 * The page stays responsive when a phone folds, unfolds or rotates because the
 * activity declares those config changes and keeps the same WebView alive.
 */
public class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.omnicommander.local";
    private static final String START_URL = "https://" + APP_HOST + "/index.html";
    private static final int MENU_RELOAD = 1;
    private static final int MENU_PERMISSIONS = 2;
    private static final int REQUEST_STORAGE = 41;

    private WebView webView;
    private LocalFsBridge bridge;
    private boolean pageLoaded = false;
    private TextView permissionStatus;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        bridge = new LocalFsBridge(this);
        buildWebView();
        if (hasStoragePermission()) {
            showWeb();
        } else {
            showPermissionScreen(false);
        }
    }

    private boolean hasStoragePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private void buildWebView() {
        if (webView != null) return;
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0c101c"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        webView.addJavascriptInterface(bridge, "omniAndroid");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        if (uri == null || !APP_HOST.equals(uri.getHost())) return null;
                        if ("/api/media".equals(uri.getPath())) {
                            return serveMedia(uri, request.getRequestHeaders());
                        }
                        return serveAsset(uri.getPath());
                    }

                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        if (uri != null && APP_HOST.equals(uri.getHost())) return false;
                        String scheme = uri == null ? "" : String.valueOf(uri.getScheme());
                        if ("http".equals(scheme) || "https".equals(scheme)) {
                            try {
                                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                            } catch (Exception ignored) {
                                // No browser installed; keep the app page.
                            }
                            return true;
                        }
                        return true;
                    }
                });
    }

    private void showWeb() {
        buildWebView();
        if (permissionStatus != null) permissionStatus = null;
        if (webView.getParent() != null) {
            ((ViewGroup) webView.getParent()).removeView(webView);
        }
        webView.setVisibility(View.VISIBLE);
        setContentView(webView);
        if (!pageLoaded) {
            pageLoaded = true;
            webView.loadUrl(START_URL);
        }
    }

    private void showPermissionScreen(boolean denied) {
        buildWebView();
        if (webView.getParent() != null) {
            ((ViewGroup) webView.getParent()).removeView(webView);
        }
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#0c101c"));
        scroll.setFillViewport(true);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_VERTICAL);
        root.setPadding(dp(24), dp(24), dp(24), dp(24));
        scroll.addView(
                root,
                new ScrollView.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView title = new TextView(this);
        title.setText("OmniCommander");
        title.setTextColor(Color.parseColor("#fbbf24"));
        title.setTextSize(26);
        title.setTypeface(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD);
        root.addView(title);

        TextView lead = new TextView(this);
        lead.setText("Administra los archivos de este teléfono.");
        lead.setTextColor(Color.parseColor("#e2e8f0"));
        lead.setTextSize(16);
        lead.setPadding(0, dp(8), 0, dp(14));
        root.addView(lead);

        TextView help = new TextView(this);
        help.setText(
                "OmniCommander funciona solo en el teléfono: no necesita servidor ni PC.\n\n"
                        + "Para ver y gestionar tus carpetas y archivos, concede el permiso de acceso "
                        + "a todos los archivos. En la pantalla que se abrirá, activa el interruptor "
                        + "de OmniCommander y vuelve atrás.");
        help.setTextColor(Color.parseColor("#94a3b8"));
        help.setTextSize(14);
        help.setLineSpacing(0f, 1.2f);
        help.setPadding(0, 0, 0, dp(20));
        root.addView(help);

        Button grant = new Button(this);
        grant.setText("Permitir acceso a archivos");
        grant.setAllCaps(false);
        grant.setTextColor(Color.BLACK);
        grant.setTextSize(16);
        grant.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.parseColor("#fbbf24")));
        root.addView(
                grant,
                new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        grant.setOnClickListener(v -> requestStorageAccess());

        Button retry = new Button(this);
        retry.setText("Ya lo permití, reintentar");
        retry.setAllCaps(false);
        retry.setTextColor(Color.parseColor("#e2e8f0"));
        retry.setTextSize(14);
        LinearLayout.LayoutParams retryParams =
                new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        retryParams.topMargin = dp(10);
        root.addView(retry, retryParams);
        retry.setOnClickListener(
                v -> {
                    if (hasStoragePermission()) showWeb();
                    else showPermissionScreen(true);
                });

        permissionStatus = new TextView(this);
        permissionStatus.setText(
                denied
                        ? "Todavía falta el permiso. Activa \"Acceso a todos los archivos\" para OmniCommander."
                        : "");
        permissionStatus.setTextColor(Color.parseColor("#f87171"));
        permissionStatus.setTextSize(13);
        permissionStatus.setPadding(0, dp(12), 0, 0);
        root.addView(permissionStatus);

        setContentView(scroll);
    }

    private void requestStorageAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                Intent intent =
                        new Intent(
                                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                                Uri.parse("package:" + getPackageName()));
                startActivity(intent);
            } catch (Exception first) {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                } catch (Exception second) {
                    Toast.makeText(this, "No se pudo abrir los ajustes de permisos", Toast.LENGTH_LONG).show();
                }
            }
        } else {
            requestPermissions(
                    new String[] {
                        Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE
                    },
                    REQUEST_STORAGE);
        }
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_STORAGE) return;
        if (hasStoragePermission()) showWeb();
        else showPermissionScreen(true);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse(
                "text/plain",
                "utf-8",
                404,
                "Not Found",
                new HashMap<String, String>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse serveAsset(String rawPath) {
        String path = rawPath == null ? "/" : rawPath;
        String relative = path.startsWith("/") ? path.substring(1) : path;
        if (relative.isEmpty() || relative.endsWith("/")) relative += "index.html";
        if (relative.contains("..") || relative.contains("\\")) return notFound();
        AssetManager assets = getAssets();
        String chosen = "www/" + relative;
        InputStream stream = null;
        try {
            String mime = LocalFsBridge.mimeForName(relative);
            if (mime == null) mime = "application/octet-stream";
            stream = assets.open(chosen);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            String encoding = mime.startsWith("text/") || mime.equals("application/javascript") || mime.equals("application/json") || mime.equals("image/svg+xml")
                    ? "utf-8"
                    : null;
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (IOException missing) {
            if (relative.contains(".") && !relative.endsWith("index.html")) return notFound();
            try {
                InputStream index = assets.open("www/index.html");
                return new WebResourceResponse("text/html", "utf-8", 200, "OK", new HashMap<String, String>(), index);
            } catch (IOException noIndex) {
                return notFound();
            }
        }
    }

    private static final class BoundedInputStream extends FilterInputStream {
        private long remaining;

        BoundedInputStream(InputStream in, long limit) {
            super(in);
            this.remaining = limit;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int value = super.read();
            if (value >= 0) remaining--;
            return value;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (remaining <= 0) return -1;
            int wanted = (int) Math.min(length, remaining);
            int read = super.read(buffer, offset, wanted);
            if (read > 0) remaining -= read;
            return read;
        }
    }

    /**
     * Streams a phone file to <img>, <video> or <audio>. Range requests are
     * supported so the video player can seek without loading the whole file.
     */
    private WebResourceResponse serveMedia(Uri uri, Map<String, String> headers) {
        String target = uri.getQueryParameter("path");
        java.io.File file = bridge.resolveAllowedFile(target);
        if (file == null) return notFound();
        String mime = LocalFsBridge.mimeForName(file.getName());
        long length = file.length();
        long start = 0;
        long end = length > 0 ? length - 1 : 0;
        boolean rangeRequest = false;
        String range = headers == null ? null : headers.get("Range");
        if (range == null && headers != null) range = headers.get("range");
        if (range != null && range.startsWith("bytes=")) {
            String spec = range.substring("bytes=".length()).split(",")[0].trim();
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String left = spec.substring(0, dash);
                String right = spec.substring(dash + 1);
                try {
                    if (left.isEmpty()) {
                        long suffix = Long.parseLong(right);
                        start = Math.max(0, length - suffix);
                    } else {
                        start = Long.parseLong(left);
                        if (!right.isEmpty()) end = Math.min(end, Long.parseLong(right));
                    }
                    if (start < 0 || start >= length || end < start) {
                        return new WebResourceResponse(
                                "text/plain",
                                "utf-8",
                                416,
                                "Range Not Satisfiable",
                                new HashMap<String, String>(),
                                new ByteArrayInputStream(new byte[0]));
                    }
                    rangeRequest = true;
                } catch (NumberFormatException ignored) {
                    start = 0;
                    end = length > 0 ? length - 1 : 0;
                }
            }
        }
        long count = length <= 0 ? 0 : end - start + 1;
        try {
            java.io.FileInputStream stream = new java.io.FileInputStream(file);
            long skipped = 0;
            while (skipped < start) {
                long step = stream.skip(start - skipped);
                if (step <= 0) break;
                skipped += step;
            }
            Map<String, String> responseHeaders = new HashMap<>();
            responseHeaders.put("Accept-Ranges", "bytes");
            responseHeaders.put("Content-Length", String.valueOf(count));
            responseHeaders.put("Cache-Control", "no-store");
            if (rangeRequest) {
                responseHeaders.put("Content-Range", "bytes " + start + "-" + end + "/" + length);
            }
            InputStream bounded = new BoundedInputStream(stream, count);
            return new WebResourceResponse(
                    mime,
                    null,
                    rangeRequest ? 206 : 200,
                    rangeRequest ? "Partial Content" : "OK",
                    responseHeaders,
                    bounded);
        } catch (IOException error) {
            return notFound();
        }
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(0, MENU_RELOAD, 0, "Recargar");
        menu.add(0, MENU_PERMISSIONS, 1, "Permisos");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == MENU_RELOAD) {
            if (webView != null && pageLoaded) webView.reload();
            return true;
        }
        if (item.getItemId() == MENU_PERMISSIONS) {
            if (hasStoragePermission()) {
                Toast.makeText(this, "Acceso a archivos concedido", Toast.LENGTH_SHORT).show();
            } else {
                requestStorageAccess();
            }
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    public void onBackPressed() {
        if (webView == null || webView.getParent() == null || !pageLoaded) {
            super.onBackPressed();
            return;
        }
        // Let the page close its drawer, sheet, modal or go to the parent folder
        // before Android leaves the app. The page answers '1' when it handled it.
        webView.evaluateJavascript(
                "(function(){try{return window.omniHandleBack && window.omniHandleBack() ? '1' : '0';}catch(e){return '0';}})()",
                value -> {
                    if (!"\"1\"".equals(value) && !"1".equals(value)) {
                        runOnUiThread(this::handleSystemBack);
                    }
                });
    }

    private void handleSystemBack() {
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        if (hasStoragePermission()) {
            if (!pageLoaded || permissionStatus != null) showWeb();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
