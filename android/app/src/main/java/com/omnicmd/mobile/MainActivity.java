package com.omnicmd.mobile;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;

/**
 * Android shell for OmniCommander.
 *
 * The app is a WebView that loads the UI and the file API from the same
 * OmniCommander server on the user's computer (started with OMNI_LAN=1). The
 * page itself is responsive and follows the viewport as a phone folds, unfolds
 * or rotates; this activity declares those config changes so the WebView is not
 * recreated and the open folder survives the hinge moving.
 *
 * LAN mode requires pairing: the setup screen asks for the code the server
 * prints at startup (or the fixed OMNI_LAN_TOKEN), exchanges it for an HttpOnly
 * cookie through POST /api/lan/pair and stores the cookie in the WebView's jar,
 * so the page and its API calls are authenticated on every later launch.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "omnicommander";
    private static final String KEY_SERVER = "server_url";
    private static final String KEY_CODE = "pair_code";
    private static final String LAN_COOKIE = "omni-lan";
    private static final int MENU_RELOAD = 1;
    private static final int MENU_SERVER = 2;

    private WebView webView;
    private String currentUrl = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        // Lets an automated test (or a saved shortcut) hand over the server and
        // code in one launch:
        // adb shell am start ... --es omni_server http://host:3001 --es omni_code ABCDE-12345
        applyIntentExtras(getIntent(), prefs);

        String saved = prefs.getString(KEY_SERVER, "");
        String code = prefs.getString(KEY_CODE, "");
        if (saved.isEmpty()) {
            showSetup("", "", "");
        } else if (code.isEmpty()) {
            showSetup(saved, "", "");
        } else {
            attemptConnect(saved, code);
        }
    }

    /** Stores the server and pairing code carried by an intent, when present. */
    private void applyIntentExtras(Intent intent, SharedPreferences prefs) {
        if (intent == null) return;
        String extraUrl = intent.getStringExtra("omni_server");
        String extraCode = intent.getStringExtra("omni_code");
        if (extraUrl != null && !extraUrl.trim().isEmpty()) {
            String normalized = normalizeUrl(extraUrl);
            if (!normalized.isEmpty()) prefs.edit().putString(KEY_SERVER, normalized).apply();
        }
        if (extraCode != null && !extraCode.trim().isEmpty()) {
            prefs.edit().putString(KEY_CODE, normalizeCode(extraCode)).apply();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent == null) return;
        String extraUrl = intent.getStringExtra("omni_server");
        String extraCode = intent.getStringExtra("omni_code");
        boolean hasUrl = extraUrl != null && !extraUrl.trim().isEmpty();
        boolean hasCode = extraCode != null && !extraCode.trim().isEmpty();
        // A plain launcher tap sends no extras: keep the open page as it is.
        if (!hasUrl && !hasCode) return;
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        applyIntentExtras(intent, prefs);
        String saved = prefs.getString(KEY_SERVER, "");
        String code = prefs.getString(KEY_CODE, "");
        if (saved.isEmpty()) {
            showSetup("", "", "");
        } else if (code.isEmpty()) {
            showSetup(saved, "", "");
        } else {
            attemptConnect(saved, code);
        }
    }

    /** Accepts the code as the server prints it, with or without spaces or dash. */
    static String normalizeCode(String raw) {
        String value = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
        StringBuilder cleaned = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) cleaned.append(c);
        }
        return cleaned.toString();
    }

    /** Accepts what a user types: host:port, a full URL, with or without slash. */
    static String normalizeUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return "";
        if (!value.startsWith("http://") && !value.startsWith("https://")) {
            value = "http://" + value;
        }
        while (value.endsWith("/")) value = value.substring(0, value.length() - 1);
        Uri uri = Uri.parse(value);
        String host = uri.getHost();
        if (host == null || host.isEmpty()) return "";
        return value;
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
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        CookieManager.getInstance().setAcceptCookie(true);

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        String scheme = uri.getScheme();
                        if ("http".equals(scheme) || "https".equals(scheme)) return false;
                        try {
                            startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, uri));
                        } catch (Exception ignored) {
                            // No handler for this scheme on the device; stay put.
                        }
                        return true;
                    }

                    @Override
                    public void onReceivedError(
                            WebView view, WebResourceRequest request, WebResourceError error) {
                        if (!request.isForMainFrame() || currentUrl.isEmpty()) return;
                        String detail =
                                error != null && error.getDescription() != null
                                        ? String.valueOf(error.getDescription())
                                        : "";
                        view.loadDataWithBaseURL(
                                currentUrl,
                                errorPage(currentUrl, detail),
                                "text/html",
                                "utf-8",
                                null);
                    }
                });
    }

    private void showSetup(String presetUrl, String presetCode, String errorMessage) {
        buildWebView();
        webView.setVisibility(View.GONE);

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
        lead.setText("Conecta con el servidor de OmniCommander en tu PC.");
        lead.setTextColor(Color.parseColor("#e2e8f0"));
        lead.setTextSize(15);
        lead.setPadding(0, dp(8), 0, dp(16));
        root.addView(lead);

        TextView help = new TextView(this);
        help.setText(
                "1. En el PC, inicia OmniCommander con el modo LAN activado:\n"
                        + "   OMNI_LAN=1  (o define OMNI_LAN=1 en .env)\n"
                        + "2. La consola muestra la dirección y un código de emparejamiento "
                        + "(por ejemplo ABCDE-12345).\n"
                        + "3. Escribe aquí los dos datos.\n\n"
                        + "El teléfono y el PC deben estar en la misma red Wi-Fi. El código se pide "
                        + "una sola vez. No actives el modo LAN en redes públicas.");
        help.setTextColor(Color.parseColor("#94a3b8"));
        help.setTextSize(13);
        help.setLineSpacing(0f, 1.2f);
        help.setPadding(0, 0, 0, dp(20));
        root.addView(help);

        EditText urlInput = new EditText(this);
        urlInput.setHint("http://192.168.1.100:3001");
        urlInput.setHintTextColor(Color.parseColor("#64748b"));
        urlInput.setTextColor(Color.WHITE);
        urlInput.setTextSize(16);
        urlInput.setSingleLine(true);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setText(presetUrl);
        urlInput.setPadding(dp(12), dp(12), dp(12), dp(12));
        urlInput.setBackgroundColor(Color.parseColor("#1e293b"));
        root.addView(
                urlInput,
                new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        EditText codeInput = new EditText(this);
        codeInput.setHint("Código de emparejamiento (ABCDE-12345)");
        codeInput.setHintTextColor(Color.parseColor("#64748b"));
        codeInput.setTextColor(Color.WHITE);
        codeInput.setTextSize(16);
        codeInput.setSingleLine(true);
        codeInput.setInputType(
                InputType.TYPE_CLASS_TEXT
                        | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
                        | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        codeInput.setText(presetCode);
        codeInput.setPadding(dp(12), dp(12), dp(12), dp(12));
        codeInput.setBackgroundColor(Color.parseColor("#1e293b"));
        LinearLayout.LayoutParams codeParams =
                new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        codeParams.topMargin = dp(12);
        root.addView(codeInput, codeParams);

        TextView errorView = new TextView(this);
        errorView.setText(errorMessage == null ? "" : errorMessage);
        errorView.setTextColor(Color.parseColor("#f87171"));
        errorView.setTextSize(13);
        errorView.setPadding(0, dp(10), 0, 0);
        root.addView(errorView);

        Button connect = new Button(this);
        connect.setText("Conectar");
        connect.setAllCaps(false);
        connect.setTextColor(Color.BLACK);
        connect.setTextSize(16);
        connect.setBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#fbbf24")));
        LinearLayout.LayoutParams buttonParams =
                new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT);
        buttonParams.topMargin = dp(16);
        root.addView(connect, buttonParams);

        connect.setOnClickListener(
                v -> {
                    String normalized = normalizeUrl(urlInput.getText().toString());
                    if (normalized.isEmpty()) {
                        urlInput.setError("Dirección no válida. Ejemplo: http://192.168.1.100:3001");
                        return;
                    }
                    String code = normalizeCode(codeInput.getText().toString());
                    if (code.isEmpty()) {
                        codeInput.setError("Escribe el código que muestra la consola del PC");
                        return;
                    }
                    errorView.setText("");
                    connect.setEnabled(false);
                    attemptConnect(normalized, code);
                });

        setContentView(scroll);
    }

    /**
     * Exchanges the pairing code for the cookie and only then opens the UI. The
     * request runs off the main thread because Android forbids network I/O there.
     */
    private void attemptConnect(final String url, final String code) {
        new Thread(
                        () -> {
                            int status = -1;
                            String detail = "";
                            try {
                                URL target = new URL(url + "/api/lan/pair");
                                HttpURLConnection connection =
                                        (HttpURLConnection) target.openConnection();
                                connection.setConnectTimeout(8000);
                                connection.setReadTimeout(8000);
                                connection.setRequestMethod("POST");
                                connection.setDoOutput(true);
                                connection.setRequestProperty("Content-Type", "application/json");
                                connection.setRequestProperty("Accept", "application/json");
                                byte[] body =
                                        ("{\"code\":" + JSONObject.quote(code) + "}")
                                                .getBytes(StandardCharsets.UTF_8);
                                try (OutputStream out = connection.getOutputStream()) {
                                    out.write(body);
                                }
                                status = connection.getResponseCode();
                                if (status == 200) {
                                    List<String> cookies = connection.getHeaderFields().get("Set-Cookie");
                                    if (cookies == null) {
                                        cookies = connection.getHeaderFields().get("set-cookie");
                                    }
                                    CookieManager jar = CookieManager.getInstance();
                                    jar.setAcceptCookie(true);
                                    if (cookies != null) {
                                        for (String cookie : cookies) {
                                            // Keep the whole Set-Cookie header: trimming it
                                            // at the first ';' used to drop Path, Max-Age
                                            // and HttpOnly, and the WebView kept a session
                                            // cookie that died with the process.
                                            String value = cookie == null ? "" : cookie.trim();
                                            if (value.startsWith(LAN_COOKIE + "=")) {
                                                jar.setCookie(url, value);
                                            }
                                        }
                                    }
                                    jar.flush();
                                }
                                connection.disconnect();
                            } catch (Exception ex) {
                                detail = ex.getMessage() != null ? ex.getMessage() : "";
                            }
                            final int finalStatus = status;
                            final String finalDetail = detail;
                            runOnUiThread(
                                    () -> {
                                        if (finalStatus == 200) {
                                            getSharedPreferences(PREFS, MODE_PRIVATE)
                                                    .edit()
                                                    .putString(KEY_SERVER, url)
                                                    .putString(KEY_CODE, code)
                                                    .apply();
                                            showWeb(url);
                                            return;
                                        }
                                        String message;
                                        if (finalStatus == 401) {
                                            message = "Código de emparejamiento incorrecto.";
                                        } else if (finalStatus == 429) {
                                            message =
                                                    "Demasiados intentos fallidos. Espera un minuto y prueba otra vez.";
                                        } else if (finalStatus == 404) {
                                            message =
                                                    "El servidor no tiene el modo LAN activado (OMNI_LAN=1).";
                                        } else {
                                            message =
                                                    "No se pudo conectar con el servidor."
                                                            + (finalDetail.isEmpty()
                                                                    ? ""
                                                                    : " (" + finalDetail + ")");
                                        }
                                        showSetup(url, code, message);
                                    });
                        },
                        "omni-pair")
                .start();
    }

    private void showWeb(String url) {
        buildWebView();
        currentUrl = url;
        if (webView.getParent() != null) {
            ((ViewGroup) webView.getParent()).removeView(webView);
        }
        webView.setVisibility(View.VISIBLE);
        setContentView(webView);
        webView.loadUrl(url);
    }

    private String errorPage(String url, String detail) {
        String safeUrl = TextUtils.htmlEncode(url);
        String safeDetail = TextUtils.htmlEncode(detail == null ? "" : detail);
        return "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">"
                + "<style>"
                + "html,body{margin:0;height:100%;background:#0c101c;color:#e2e8f0;font-family:monospace}"
                + "body{display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}"
                + ".card{width:100%;max-width:420px;border:1px solid #334155;border-radius:10px;padding:22px;background:#111827}"
                + "h1{font-size:18px;color:#fbbf24;margin:0 0 10px}"
                + "p{font-size:13px;line-height:1.5;color:#cbd5e1;margin:0 0 14px}"
                + "code{color:#93c5fd;word-break:break-all}"
                + ".btn{display:block;text-align:center;background:#fbbf24;color:#000;text-decoration:none;font-weight:bold;padding:12px;border-radius:6px}"
                + ".hint{font-size:12px;color:#94a3b8;margin-top:14px}"
                + "</style></head><body><div class=\"card\"><h1>Sin conexión con OmniCommander</h1>"
                + "<p>No se pudo abrir <code>"
                + safeUrl
                + "</code>."
                + (safeDetail.isEmpty() ? "" : " Detalle: " + safeDetail + ".")
                + "</p><p>Comprueba que el PC tenga OmniCommander abierto con el modo LAN activado "
                + "(OMNI_LAN=1), que el teléfono esté en la misma red Wi-Fi y que el código de "
                + "emparejamiento siga siendo el mismo.</p>"
                + "<a class=\"btn\" href=\""
                + safeUrl
                + "\">Reintentar</a>"
                + "<p class=\"hint\">También puedes cambiar la dirección del servidor desde el menú "
                + "superior.</p></div></body></html>";
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(0, MENU_RELOAD, 0, "Recargar");
        menu.add(0, MENU_SERVER, 1, "Servidor");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == MENU_RELOAD) {
            if (webView != null && !currentUrl.isEmpty()) webView.reload();
            return true;
        }
        if (item.getItemId() == MENU_SERVER) {
            String savedCode = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_CODE, "");
            showSetup(currentUrl, savedCode, "");
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
            return;
        }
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
