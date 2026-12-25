package de.foxproxy.app;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.webkit.CookieManagerCompat;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Seiten von Anbietern: Fenster zum Anmelden mit eigener, bleibender Sitzung je Anbieter, spaeter unsichtbar neu laden.
 * Gelesen wird mit finder.js + anbieter.js (res/raw/anbieter.js), die in der Seite laufen. Das Passwort sieht nur die Seite selbst.
 * Alles hier laeuft auf dem Haupt-Faden.
 */
class SiteBrowser {
    private static final int ORANGE = Color.parseColor("#E8640C"), GREY = Color.parseColor("#ECE6DE"), INK = Color.parseColor("#1C1A17");
    private static final int MAX = 5 * 1024 * 1024;

    private final Activity act;
    private final Handler h = new Handler(Looper.getMainLooper());
    private String code = null;
    private Dialog dialog = null;
    private Quiet quiet = null; // laeuft gerade unsichtbar

    SiteBrowser(Activity a) { act = a; }

    boolean busy() { return dialog != null || quiet != null; }

    // ------------------------------------------------------------ Sitzung

    private static boolean own() { return WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE); }

    private String code() throws IOException {
        if (code == null) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            try (InputStream is = act.getResources().openRawResource(R.raw.anbieter)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
            }
            code = new String(b.toByteArray(), StandardCharsets.UTF_8);
        }
        return code;
    }

    private static CookieManager cookies(WebView wv) { return own() ? WebViewCompat.getProfile(wv).getCookieManager() : CookieManager.getInstance(); }

    /** Aeltere WebView kennt keine eigenen Profile: Dort haelt die Anmeldung nur, bis der Proxy-Browser aufraeumt. */
    private WebView make(String id) throws IOException {
        WebView wv = new WebView(act);
        if (own()) {
            ProfileStore.getInstance().getOrCreateProfile("anb-" + id);
            WebViewCompat.setProfile(wv, "anb-" + id);
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) WebViewCompat.addDocumentStartJavaScript(wv, code(), Collections.singleton("*"));
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        cookies(wv).setAcceptThirdPartyCookies(wv, true); // manche Anmeldungen laufen ueber eine zweite Adresse
        return wv;
    }

    /** WebView ohne Start-Skript: so frueh wie moeglich nachreichen */
    private void early(WebView wv, Set<String> seen) {
        String u = wv.getUrl();
        if (u != null && u.startsWith("http") && seen.size() < 40) seen.add(u);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) && u != null && u.startsWith("http")) try { wv.evaluateJavascript(code(), null); } catch (IOException ignored) {}
    }

    /** Ohne „angemeldet bleiben“ waere die Anmeldung nach dem Beenden der App weg: Sitzungs-Cookies 30 Tage behalten */
    private static void keepLogin(WebView wv, Set<String> seen) {
        CookieManager cm = cookies(wv);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)) for (String u : seen) for (String c : CookieManagerCompat.getCookieInfo(cm, u)) {
            String l = c.toLowerCase(Locale.ROOT);
            if (!l.contains("expires=") && !l.contains("max-age=")) cm.setCookie(u, c + "; Max-Age=2592000");
        }
        cm.flush();
    }

    private static void close(WebView wv, Set<String> seen) {
        try {
            wv.stopLoading();
            keepLogin(wv, seen);
            ViewGroup p = (ViewGroup) wv.getParent();
            if (p != null) p.removeView(wv);
        } catch (Throwable ignored) {}
        try { wv.destroy(); } catch (Throwable ignored) {}
    }

    void forget(String id) {
        if (!own()) { CookieManager.getInstance().removeAllCookies(null); CookieManager.getInstance().flush(); return; }
        ProfileStore ps = ProfileStore.getInstance();
        Profile p = ps.getProfile("anb-" + id);
        if (p != null) {
            p.getCookieManager().removeAllCookies(null);
            p.getCookieManager().flush();
            p.getWebStorage().deleteAllData();
        }
        try { ps.deleteProfile("anb-" + id); } catch (Exception ignored) {} // geht erst nach einem Neustart der App: dann raeumt keep() auf
    }

    /** Beim Start: Anmeldungen entfernter Anbieter loeschen */
    void keep(Set<String> ids) {
        if (!own()) return;
        ProfileStore ps = ProfileStore.getInstance();
        for (String n : new ArrayList<>(ps.getAllProfileNames())) if (n.startsWith("anb-") && !ids.contains(n.substring(4))) try { ps.deleteProfile(n); } catch (Exception ignored) {}
    }

    // ------------------------------------------------------------ Was hat die Seite gefunden?

    private static class State {
        final LinkedHashMap<String, JSONObject> found = new LinkedHashMap<>();
        final Set<String> seen = new LinkedHashSet<>(); // besuchte Seiten, fuer die Cookies
        String url = "";
        int rev = -1, n;
        boolean login, ready;

        void take(JSONObject o) throws Exception {
            rev = o.optInt("rev");
            n = o.optInt("n");
            url = o.optString("url");
            login = o.optBoolean("login");
            ready = o.optBoolean("ready");
            JSONArray a = o.optJSONArray("items");
            for (int i = 0; a != null && i < a.length(); i++) found.put(a.getJSONObject(i).optString("k"), a.getJSONObject(i));
        }

        int masked() { int c = 0; for (JSONObject x : found.values()) if (x.optInt("mask") > 0) c++; return c; }

        JSObject result() {
            JSObject o = new JSObject();
            JSONArray a = new JSONArray();
            for (JSONObject x : found.values()) a.put(x);
            o.put("items", a);
            o.put("url", url);
            o.put("login", login);
            return o;
        }
    }

    /** Fragt die Seite nach ihrem Stand. Fehlt das Skript (sehr alte WebView), kommt es jetzt hinein. */
    private void ask(final WebView wv, final State st, final Runnable then) {
        wv.evaluateJavascript("window.__foxAnb?__foxAnb(" + st.rev + "):0", v -> {
            try {
                if ("0".equals(v)) {
                    String u = wv.getUrl();
                    if (u != null && u.startsWith("http")) wv.evaluateJavascript(code(), null);
                } else if (v != null && v.startsWith("\"")) {
                    st.take(new JSONObject((String) new JSONTokener(v).nextValue()));
                    then.run();
                }
            } catch (Exception ignored) {}
        });
    }

    // ------------------------------------------------------------ Fenster zum Anmelden

    void open(final PluginCall call, final String id, String start, String name) throws IOException {
        if (busy()) stopQuiet();
        if (dialog != null) { call.reject("Es ist schon eine Seite offen"); return; }
        final State st = new State();
        final boolean[] done = {false};
        final Dialog d = new Dialog(act, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout root = new LinearLayout(act);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        root.setFocusableInTouchMode(true); // sonst springt der Fokus beim Oeffnen ins Adressfeld

        LinearLayout bar = new LinearLayout(act);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(6), dp(6), dp(6), dp(6));
        bar.setBackgroundColor(Color.parseColor("#F7F5F2"));
        TextView close = btn("✕", "Schließen"), back = btn("‹", "Zurück"), reload = btn("↻", "Neu laden");
        final EditText url = new EditText(act);
        url.setSingleLine(true);
        url.setTextSize(15);
        url.setSelectAllOnFocus(true);
        url.setImeOptions(EditorInfo.IME_ACTION_GO);
        url.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        url.setText(start);
        bar.addView(close);
        bar.addView(back);
        bar.addView(url, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(reload);

        TextView via = new TextView(act);
        via.setText(name + " · direkt verbunden, ohne Proxy");
        via.setTextSize(12);
        via.setTextColor(Color.WHITE);
        via.setBackgroundColor(Color.parseColor("#F57C1F"));
        via.setTypeface(Typeface.DEFAULT_BOLD);
        via.setPadding(dp(12), dp(4), dp(12), dp(4));
        via.setSingleLine(true);
        via.setEllipsize(TextUtils.TruncateAt.END);

        final ProgressBar prog = new ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal);
        prog.setMax(100);
        prog.setVisibility(View.INVISIBLE);

        LinearLayout foot = new LinearLayout(act);
        foot.setOrientation(LinearLayout.VERTICAL);
        foot.setPadding(dp(14), dp(10), dp(14), dp(12));
        foot.setBackgroundColor(Color.parseColor("#F7F5F2"));
        final TextView msg = new TextView(act);
        msg.setTextSize(14);
        msg.setTextColor(INK);
        msg.setPadding(0, 0, 0, dp(8));
        final TextView take = new TextView(act);
        take.setTextSize(16);
        take.setTypeface(Typeface.DEFAULT_BOLD);
        take.setGravity(Gravity.CENTER);
        take.setMinHeight(dp(48));
        final GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(14));
        take.setBackground(shape);
        foot.addView(msg);
        foot.addView(take, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        st.login = true;
        show(st, msg, take, shape);

        final WebView wv = make(id);
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String sc = req.getUrl().getScheme();
                return !("http".equals(sc) || "https".equals(sc));
            }

            @Override
            public void onPageStarted(WebView view, String u, android.graphics.Bitmap f) { early(view, st.seen); if (!url.hasFocus()) url.setText(u); }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail g) { d.dismiss(); return true; }
        });
        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int n) {
                prog.setProgress(n);
                prog.setVisibility(n < 100 ? View.VISIBLE : View.INVISIBLE);
            }
        });
        wv.setDownloadListener((u, ua, cd, mime, len) -> download(wv, u, ua, msg));
        url.setOnEditorActionListener((v, a, ev) -> {
            String u = url.getText().toString().trim();
            if (u.isEmpty()) return true;
            if (!u.matches("^[a-zA-Z]+://.*")) u = u.contains(".") && !u.contains(" ") ? "https://" + u : "https://www.google.com/search?q=" + Uri.encode(u);
            wv.loadUrl(u);
            wv.requestFocus();
            return true;
        });
        back.setOnClickListener(v -> { if (wv.canGoBack()) wv.goBack(); });
        reload.setOnClickListener(v -> wv.reload());
        close.setOnClickListener(v -> d.dismiss());
        d.setOnKeyListener((di, k, ev) -> {
            if (k != KeyEvent.KEYCODE_BACK || ev.getAction() != KeyEvent.ACTION_UP || !wv.canGoBack()) return false;
            wv.goBack();
            return true;
        });
        final Runnable poll = new Runnable() {
            @Override
            public void run() {
                if (done[0]) return;
                ask(wv, st, () -> { if (!done[0]) show(st, msg, take, shape); });
                h.postDelayed(this, 700);
            }
        };
        take.setOnClickListener(v -> {
            if (st.found.size() == st.masked() || done[0]) return;
            done[0] = true;
            call.resolve(st.result());
            d.dismiss();
        });
        d.setOnDismissListener(di -> {
            h.removeCallbacks(poll);
            dialog = null;
            close(wv, st.seen);
            if (done[0]) return;
            done[0] = true;
            JSObject o = new JSObject(); // geschlossen, ohne etwas zu uebernehmen
            o.put("items", new JSONArray());
            o.put("url", st.url);
            call.resolve(o);
        });

        root.addView(bar);
        root.addView(via);
        root.addView(prog, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        root.addView(wv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        root.addView(foot);
        d.setContentView(root);
        Window w = d.getWindow();
        if (w != null) {
            bars(w);
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE); // Tastatur verdeckt weder Passwortfeld noch Knopf
        }
        dialog = d;
        d.show();
        wv.loadUrl(start);
        h.postDelayed(poll, 700);
    }

    private void show(State st, TextView msg, TextView take, GradientDrawable shape) {
        int n = st.found.size(), mask = st.masked(), gut = n - mask;
        String host = String.valueOf(Uri.parse(st.url).getHost());
        set(msg, n > 0 ? (mask > 0 ? (mask == 1 ? "Bei einem" : "Bei " + mask) + " ist das Passwort verdeckt. Zeig es auf der Seite an oder kopiere es dort, dann erkennt Fox Proxy es."
                : "Gefunden! Hast du mehrere Listen oder Seiten? Öffne sie nacheinander, Fox Proxy sammelt mit.")
                : host.startsWith("accounts.google.") ? "Google lässt die Anmeldung in Apps oft nicht zu. Nimm dann E-Mail und Passwort. Über „Passwort vergessen“ beim Anbieter bekommst du eins."
                : st.login ? "Melde dich an und öffne dann die Seite mit deinen Proxys. Fox Proxy merkt sich nur die Anmeldung, nicht dein Passwort."
                : "Auf dieser Seite sind noch keine Proxys. Öffne die Seite mit deiner Proxy-Liste.");
        if (!set(take, gut > 0 ? (gut == 1 ? "1 Proxy" : gut + " Proxys") + " übernehmen" : n > 0 ? "Passwort fehlt noch" : "Noch keine Proxys")) return;
        take.setTextColor(gut > 0 ? Color.WHITE : Color.parseColor("#6F685F"));
        shape.setColor(gut > 0 ? ORANGE : GREY);
        take.setEnabled(gut > 0);
    }

    /** Nur bei Aenderung anfassen, sonst meldet Android die Leiste alle 0,7 Sekunden als neu (Vorlese-Funktion) */
    private static boolean set(TextView v, String t) {
        if (t.contentEquals(v.getText())) return false;
        v.setText(t);
        return true;
    }

    /** Liste als Datei: selbst holen (mit der Anmeldung dieser Seite) und lesen, statt sie irgendwo abzulegen */
    private void download(final WebView wv, final String u, final String ua, final TextView msg) {
        if (!u.startsWith("http")) return; // blob: und data: liest schon das Skript in der Seite
        final String cookie = cookies(wv).getCookie(u), from = wv.getUrl();
        ProxyCore.io.execute(() -> {
            String t = "", err = "";
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
                c.setConnectTimeout(20000);
                c.setReadTimeout(30000);
                c.setRequestProperty("User-Agent", ua);
                if (cookie != null) c.setRequestProperty("Cookie", cookie);
                if (from != null) c.setRequestProperty("Referer", from);
                try {
                    if (c.getResponseCode() != 200) throw new IOException();
                    ProxyCore.Sink b = new ProxyCore.Sink(MAX);
                    try (InputStream is = c.getInputStream()) { ProxyCore.copy(is, b, MAX); }
                    t = new String(b.out.toByteArray(), StandardCharsets.UTF_8);
                } finally {
                    c.disconnect();
                }
                if (t.indexOf('\0') >= 0) { t = ""; err = "Diese Datei kann Fox Proxy nicht lesen. Nimm TXT oder CSV."; }
            } catch (Exception e) {
                err = "Die Datei ließ sich nicht laden.";
            }
            final String text = t, fehler = err;
            h.post(() -> {
                if (dialog == null) return;
                if (!fehler.isEmpty()) msg.setText(fehler);
                else wv.evaluateJavascript("window.__foxAnb&&__foxAnb.text(" + JSONObject.quote(text) + ")", null);
            });
        });
    }

    // ------------------------------------------------------------ Unsichtbar neu laden

    /** Laedt die Seiten nacheinander hinter der App, bis etwas gefunden ist und sich nichts mehr tut. */
    private class Quiet {
        final PluginCall call;
        final List<String> urls;
        final WebView wv;
        final State st = new State();
        long t0, rest;
        int n;
        String err = "";
        boolean over;

        Quiet(PluginCall call, String id, List<String> urls) throws IOException {
            this.call = call;
            this.urls = urls;
            wv = make(id);
            wv.setFocusable(false);
            wv.setFocusableInTouchMode(false);
            wv.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            wv.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                    String sc = req.getUrl().getScheme();
                    return !("http".equals(sc) || "https".equals(sc));
                }

                @Override
                public void onPageStarted(WebView view, String u, android.graphics.Bitmap f) { early(view, st.seen); }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError e) { if (req.isForMainFrame()) err = "Seite nicht erreichbar"; }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail g) { err = "Die Seite ist abgestürzt"; end(); return true; }
            });
            wv.setWebChromeClient(new WebChromeClient() { // Meldungen der Seite nicht in die App lassen
                @Override
                public boolean onJsAlert(WebView v, String u, String m, JsResult r) { r.cancel(); return true; }

                @Override
                public boolean onJsConfirm(WebView v, String u, String m, JsResult r) { r.cancel(); return true; }

                @Override
                public boolean onJsPrompt(WebView v, String u, String m, String d, JsPromptResult r) { r.cancel(); return true; }

                @Override
                public boolean onJsBeforeUnload(WebView v, String u, String m, JsResult r) { r.confirm(); return true; }
            });
            ((ViewGroup) act.findViewById(android.R.id.content)).addView(wv, 0, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        void next() {
            if (over) return;
            if (urls.isEmpty()) { end(); return; }
            t0 = rest = System.currentTimeMillis();
            n = 0;
            st.n = 0;
            st.login = st.ready = false;
            err = "";
            final String u = urls.remove(0);
            wv.loadUrl("about:blank"); // sonst zaehlt die vorige Seite mit, bis die neue da ist
            h.postDelayed(() -> { if (!over) wv.loadUrl(u); }, 250);
            h.postDelayed(this::tick, 900);
        }

        void tick() {
            if (over) return;
            ask(wv, st, () -> {});
            long now = System.currentTimeMillis();
            if (st.n != n) { n = st.n; rest = now; }
            if (n == 0 && st.login && st.ready && now - t0 > 5000) { end(); return; } // Anmeldung abgelaufen
            if (!err.isEmpty() || (n > 0 && st.ready && now - rest > 2500) || now - t0 > 30000) { next(); return; }
            h.postDelayed(this::tick, 500);
        }

        void end() {
            if (over) return;
            over = true;
            quiet = null;
            if (st.found.isEmpty() && !err.isEmpty()) call.reject(err);
            else call.resolve(st.result());
            close(wv, st.seen);
        }
    }

    void load(PluginCall call, String id, List<String> urls) throws IOException {
        if (busy()) { call.reject("Es wird gerade eine andere Seite geladen"); return; }
        quiet = new Quiet(call, id, urls);
        quiet.next();
    }

    /** Sofort abbrechen, z. B. weil gleich alles ueber einen Proxy laeuft */
    void stopQuiet() {
        if (quiet == null) return;
        quiet.err = "Abgebrochen";
        quiet.st.found.clear();
        quiet.end();
    }

    // ------------------------------------------------------------

    /** Heller Kopf mit dunklen Zeichen: sonst sind Uhr und Akku weiss auf weiss */
    static void bars(Window w) {
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        if (Build.VERSION.SDK_INT < 23) { w.setStatusBarColor(Color.parseColor("#111114")); return; }
        w.setStatusBarColor(Color.parseColor("#F7F5F2"));
        w.getDecorView().setSystemUiVisibility(w.getDecorView().getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
    }

    private int dp(int v) { return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, act.getResources().getDisplayMetrics())); }

    private TextView btn(String t, String what) {
        TextView b = new TextView(act);
        b.setText(t);
        b.setContentDescription(what);
        b.setTextSize(22);
        b.setTextColor(INK);
        b.setGravity(Gravity.CENTER);
        b.setMinWidth(dp(44));
        b.setPadding(dp(6), dp(4), dp(6), dp(4));
        return b;
    }
}
