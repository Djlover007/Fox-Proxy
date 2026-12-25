package de.foxproxy.app;

import android.Manifest;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Bruecke zwischen Oberflaeche und Proxy-Pruefung, plus Browser ueber Proxy,
 * Hintergrund-Waechter, Teilen-Ziel und Kleinkram.
 */
@CapacitorPlugin(name = "Proxy")
public class ProxyPlugin extends Plugin implements ProxyRunner.Ui {

    private static ProxyPlugin inst;
    private String sharedText = null;
    private Dialog browser = null;
    private LocalRelay relay = null;
    private int proxySeq = 0;
    private volatile boolean proxyOn = false; // gilt in Android fuer alle WebViews dieser App
    private SiteBrowser site = null;

    private static void bg(PluginCall call, ProxyCore.Job<JSONObject> job) {
        ProxyCore.io.execute(() -> {
            try {
                JSONObject o = job.run(null, null);
                call.resolve(o == null ? new JSObject() : JSObject.fromJSONObject(o));
            } catch (Throwable t) {
                call.reject(ProxyCore.fehler(t));
            }
        });
    }

    // ------------------------------------------------------------ Testlauf (laeuft auch ohne sichtbare Oberflaeche weiter)

    @PluginMethod
    public void runStart(PluginCall call) { bg(call, (c, h) -> ProxyRunner.I.start(call.getData())); }

    @PluginMethod
    public void runStop(PluginCall call) { bg(call, (c, h) -> { ProxyRunner.I.stop(); return null; }); }

    @PluginMethod
    public void runState(PluginCall call) { bg(call, (c, h) -> ProxyRunner.I.status(call.getInt("since", 0), call.getBoolean("keys", false))); }

    @PluginMethod
    public void runAck(PluginCall call) { bg(call, (c, h) -> { ProxyRunner.I.ack(call.getString("id", "")); return null; }); }

    @Override
    public void run(JSONObject ev) {
        try { notifyListeners("run", JSObject.fromJSONObject(ev)); } catch (Exception ignored) {}
    }

    @Override
    protected void handleOnStart() { super.handleOnStart(); inst = this; ProxyRunner.I.show(getContext(), this); }

    @Override
    protected void handleOnStop() { ProxyRunner.I.hide(this); super.handleOnStop(); }

    @Override
    protected void handleOnDestroy() {
        ProxyRunner.I.hide(this);
        if (inst == this) inst = null;
        if (browser != null) try { browser.dismiss(); } catch (Exception ignored) {}
        super.handleOnDestroy();
    }

    /** Der Waechter ist fertig: Ergebnis gleich anzeigen, wenn die App offen ist. */
    static void watchDone(boolean offline) {
        ProxyPlugin p = inst;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("offline", offline);
        try { p.notifyListeners("watchDone", o); } catch (Exception ignored) {}
    }

    @PluginMethod
    public void speed(PluginCall call) {
        JSObject d = call.getData();
        bg(call, (c, h) -> ProxyCore.speed(new ProxyCore.Ctx(null), ProxyCore.px(d), d.optInt("bytes", 1000000), d.optBoolean("plain", false)));
    }

    // ------------------------------------------------------------ Browser ueber Proxy

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getContext().getResources().getDisplayMetrics());
    }

    @PluginMethod
    public void openBrowser(final PluginCall call) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            call.reject("Dein Android-WebView kann das nicht. Bitte „Android System WebView“ im Play Store aktualisieren.");
            return;
        }
        final ProxyCore.Px p = ProxyCore.px(call.getData());
        final String start = call.getString("url", "https://www.google.com/");
        String scheme = p.type.startsWith("socks5") ? "socks5://" : p.type.startsWith("socks4") ? "socks4://" : "http://";
        String direct = scheme + (p.host.contains(":") ? "[" + p.host + "]" : p.host) + ":" + p.port;
        if (relay != null) { relay.stop(); relay = null; }
        if (!p.user.isEmpty()) {
            // Mit Anmeldung geht es ueber die eigene Zwischenstation: SOCKS kann WebView gar nicht, und das
            // Proxy-Passwort soll nie bei einer Webseite landen, die selbst nach einem Passwort fragt
            try {
                relay = new LocalRelay(p);
                direct = "http://127.0.0.1:" + relay.port();
            } catch (Exception e) {
                call.reject("Zwischenstation ließ sich nicht starten: " + e.getMessage());
                return;
            }
        }
        final String rule = direct;
        getActivity().runOnUiThread(() -> {
            try {
                proxySeq++;
                if (site != null) site.stopQuiet(); // die Seite eines Anbieters darf nie ueber den Proxy laufen
                proxyOn = true;
                ProxyConfig cfg;
                try {
                    cfg = new ProxyConfig.Builder().addProxyRule(rule).build();
                } catch (Exception e) {
                    cfg = new ProxyConfig.Builder().addProxyRule(rule.replace("socks5://", "socks://").replace("socks4://", "socks://")).build();
                }
                ProxyController.getInstance().setProxyOverride(cfg, Runnable::run, () -> getActivity().runOnUiThread(() -> showBrowser(p, start)));
                call.resolve();
            } catch (Exception e) {
                call.reject("Proxy ließ sich nicht setzen: " + e.getMessage());
            }
        });
    }

    /** Aeltere WebView ohne eigene Profile: beim ersten Besuch in dieser Sitzung alten Speicher der Seite leeren. */
    private static final String FRESH = "(function(){try{if(sessionStorage.getItem('__fox'))return;sessionStorage.setItem('__fox','1');localStorage.clear();}catch(e){}})();";

    private String noRtc() throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        try (InputStream is = getContext().getResources().openRawResource(R.raw.no_rtc)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
        }
        return new String(b.toByteArray(), StandardCharsets.UTF_8);
    }

    /** Reste frueherer Sitzungen im Proxy-Browser loeschen: Cookies und Speicher der Seiten, nie die eigenen Einstellungen. */
    private void wipeOld() {
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                ProfileStore ps = ProfileStore.getInstance();
                for (String n : new ArrayList<>(ps.getAllProfileNames())) if (n.startsWith("fox-")) try { ps.deleteProfile(n); } catch (Exception ignored) {}
            }
        } catch (Throwable ignored) {}
        SharedPreferences sp = getContext().getSharedPreferences(ProxyWorker.PREFS, Context.MODE_PRIVATE);
        if (sp.getBoolean("wiped", false)) return;
        wipeShared(); // aus Version 7 oder aelter, dort blieb alles liegen
        sp.edit().putBoolean("wiped", true).apply();
    }

    private void wipeShared() {
        try {
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
            final WebStorage ws = WebStorage.getInstance();
            ws.getOrigins(m -> {
                if (m != null) for (Object o : m.keySet()) if (!String.valueOf(o).matches("^(https?|capacitor)://localhost(:\\d+)?/?$")) ws.deleteOrigin(String.valueOf(o));
            });
        } catch (Throwable ignored) {}
    }

    /** Aeltere WebView ohne eigene Profile: den Speicher jeder besuchten Seite leeren (ohne sie zu laden), dann schliessen. */
    private void cleanUp(final WebView wv, final List<String> seen) {
        final Handler h = new Handler(Looper.getMainLooper());
        final boolean[] done = {false};
        final Runnable end = () -> {
            if (done[0]) return;
            done[0] = true;
            try { wv.destroy(); } catch (Throwable ignored) {}
        };
        final Runnable next = () -> {
            if (done[0]) return;
            if (seen.isEmpty()) end.run();
            else wv.loadDataWithBaseURL(seen.remove(0) + "/", "<script>try{localStorage.clear()}catch(e){}</script>", "text/html", "utf-8", null);
        };
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String u) { h.postDelayed(next, 30); }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail g) { end.run(); return true; }
        });
        h.postDelayed(end, 8000);
        next.run();
    }

    private void showBrowser(final ProxyCore.Px p, String start) {
        final LocalRelay station = relay;
        relay = null;
        final String guard;
        try { guard = noRtc(); } catch (IOException e) { return; }
        if (browser != null) { try { browser.dismiss(); } catch (Exception ignored) {} }
        final Context c = getActivity();
        final int brand = Color.parseColor("#F57C1F");
        Dialog d = new Dialog(c, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout root = new LinearLayout(c);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);

        LinearLayout bar = new LinearLayout(c);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(6), dp(6), dp(6), dp(6));
        bar.setBackgroundColor(Color.parseColor("#F7F5F2"));

        TextView close = btn(c, "✕");
        TextView back = btn(c, "‹");
        final EditText url = new EditText(c);
        url.setSingleLine(true);
        url.setTextSize(15);
        url.setSelectAllOnFocus(true);
        url.setImeOptions(EditorInfo.IME_ACTION_GO);
        url.setInputType(android.text.InputType.TYPE_TEXT_VARIATION_URI);
        url.setText(start);
        TextView reload = btn(c, "↻");
        bar.addView(close);
        bar.addView(back);
        bar.addView(url, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(reload);

        TextView via = new TextView(c);
        String auth = p.user.isEmpty() ? "" : " · mit Anmeldung";
        via.setText("Über Proxy " + p.type.toUpperCase() + " " + p.host + ":" + p.port + auth);
        via.setTextSize(12);
        via.setTextColor(Color.WHITE);
        via.setBackgroundColor(brand);
        via.setTypeface(Typeface.DEFAULT_BOLD);
        via.setPadding(dp(12), dp(4), dp(12), dp(4));
        via.setEllipsize(TextUtils.TruncateAt.END);
        via.setSingleLine(true);

        final ProgressBar prog = new ProgressBar(c, null, android.R.attr.progressBarStyleHorizontal);
        prog.setMax(100);
        prog.setVisibility(View.GONE);

        final WebView wv = new WebView(c);
        // Jede Sitzung bekommt ein eigenes Profil: Cookies und Speicher der Seiten sind danach weg
        final boolean own = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE);
        if (own) {
            String name = "fox-" + System.currentTimeMillis();
            ProfileStore.getInstance().getOrCreateProfile(name);
            WebViewCompat.setProfile(wv, name);
        } else {
            wipeShared();
        }
        final boolean early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
        final List<String> seen = new ArrayList<>(); // besuchte Seiten
        final String js = (own ? "" : FRESH) + guard;
        if (early) WebViewCompat.addDocumentStartJavaScript(wv, js, Collections.singleton("*"));
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String sc = req.getUrl().getScheme();
                return !("http".equals(sc) || "https".equals(sc));
            }

            @Override
            public void onPageStarted(WebView view, String u, android.graphics.Bitmap f) {
                if (!early) view.evaluateJavascript(js, null);
                Uri at = Uri.parse(u);
                String from = at.getScheme() + "://" + at.getAuthority();
                if (from.startsWith("http") && !"localhost".equals(at.getHost()) && !seen.contains(from) && seen.size() < 60) seen.add(from);
                if (!url.hasFocus()) url.setText(u);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail g) {
                d.dismiss(); // sonst stuerzt die ganze App ab
                return true;
            }
        });
        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int n) {
                prog.setProgress(n);
                prog.setVisibility(n < 100 ? View.VISIBLE : View.GONE);
            }
        });

        url.setOnEditorActionListener((v, id, ev) -> {
            String u = url.getText().toString().trim();
            if (u.isEmpty()) return true;
            if (!u.matches("^[a-zA-Z]+://.*")) {
                u = (u.contains(".") && !u.contains(" ")) ? "https://" + u : "https://www.google.com/search?q=" + Uri.encode(u);
            }
            wv.loadUrl(u);
            url.clearFocus();
            return true;
        });
        back.setOnClickListener(v -> { if (wv.canGoBack()) wv.goBack(); });
        reload.setOnClickListener(v -> wv.reload());
        close.setOnClickListener(v -> d.dismiss());
        d.setOnKeyListener((di, code, ev) -> {
            if (code == KeyEvent.KEYCODE_BACK && ev.getAction() == KeyEvent.ACTION_UP && wv.canGoBack()) {
                wv.goBack();
                return true;
            }
            return false;
        });
        d.setOnDismissListener(di -> {
            try {
                wv.stopLoading();
                if (own) {
                    Profile pr = WebViewCompat.getProfile(wv);
                    pr.getCookieManager().removeAllCookies(null);
                    pr.getWebStorage().deleteAllData();
                } else {
                    wv.clearCache(true);
                    wipeShared();
                }
            } catch (Throwable ignored) {}
            try {
                ((ViewGroup) wv.getParent()).removeView(wv);
                if (own) wv.destroy(); else cleanUp(wv, seen);
            } catch (Throwable ignored) {}
            if (station != null) station.stop();
            // Den Proxy erst kurz danach abschalten: was die Seite beim Schliessen noch schickt, ginge sonst mit der echten IP raus
            final int seq = proxySeq;
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                if (seq == proxySeq) try { ProxyController.getInstance().clearProxyOverride(Runnable::run, () -> proxyOn = false); } catch (Exception ignored) {}
            }, 3000);
            if (browser == di) browser = null;
        });

        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(via, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        if (!early) {
            TextView warn = new TextView(c);
            warn.setText("Dein Android-WebView ist alt: Seiten könnten deine echte IP sehen (WebRTC). Bitte „Android System WebView“ im Play Store aktualisieren.");
            warn.setTextSize(13);
            warn.setTextColor(Color.WHITE);
            warn.setBackgroundColor(Color.parseColor("#D0342C"));
            warn.setPadding(dp(12), dp(6), dp(12), dp(6));
            root.addView(warn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }
        root.addView(prog, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        root.addView(wv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        d.setContentView(root);
        if (d.getWindow() != null) {
            SiteBrowser.bars(d.getWindow());
            d.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        }
        browser = d;
        d.show();
        wv.loadUrl(start);
    }

    private TextView btn(Context c, String t) {
        TextView b = new TextView(c);
        b.setText(t);
        b.setTextSize(22);
        b.setTextColor(Color.parseColor("#1C1A17"));
        b.setGravity(Gravity.CENTER);
        b.setMinWidth(dp(44));
        b.setPadding(dp(6), dp(4), dp(6), dp(4));
        return b;
    }

    // ------------------------------------------------------------ Seiten von Anbietern (anmelden, Proxys uebernehmen, neu laden)

    private interface Step { void run(SiteBrowser s, String id) throws Exception; }

    /** Immer direkt, nie ueber einen Proxy: Ist der Proxy-Browser gerade erst zu, kurz warten, bis der Proxy wieder aus ist */
    private void direct(final PluginCall call, final int tries, final Step r) {
        getActivity().runOnUiThread(() -> {
            try {
                String id = call.getString("id", "");
                if (id == null || !id.matches("[a-z0-9]{1,24}")) throw new IOException("Unbekannter Anbieter");
                if (browser != null) throw new IOException("Schließe zuerst den Proxy-Browser");
                if (proxyOn) {
                    if (tries > 25) throw new IOException("Der Proxy-Browser ist noch nicht ganz zu, bitte gleich nochmal");
                    new Handler(Looper.getMainLooper()).postDelayed(() -> direct(call, tries + 1, r), 300);
                    return;
                }
                if (site == null) site = new SiteBrowser(getActivity());
                r.run(site, id);
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    private static boolean web(String u) { return u != null && u.matches("(?i)^https?://.+"); }

    @PluginMethod
    public void siteOpen(final PluginCall call) {
        direct(call, 0, (s, id) -> {
            String u = call.getString("url", "");
            if (!web(u)) throw new IOException("Das ist keine Internet-Adresse");
            s.open(call, id, u, call.getString("name", "Anbieter"));
        });
    }

    @PluginMethod
    public void siteLoad(final PluginCall call) {
        direct(call, 0, (s, id) -> {
            List<String> l = new ArrayList<>();
            for (Object o : call.getArray("urls").toList()) if (web(String.valueOf(o)) && l.size() < 6) l.add(String.valueOf(o));
            if (l.isEmpty()) throw new IOException("Keine Seite eingetragen");
            s.load(call, id, l);
        });
    }

    @PluginMethod
    public void siteForget(final PluginCall call) {
        direct(call, 0, (s, id) -> { s.forget(id); call.resolve(); });
    }

    @PluginMethod
    public void siteKeep(final PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                Set<String> ids = new HashSet<>();
                for (Object o : call.getArray("ids").toList()) ids.add(String.valueOf(o));
                if (site == null) site = new SiteBrowser(getActivity());
                site.keep(ids);
            } catch (Throwable ignored) {}
            call.resolve();
        });
    }

    // ------------------------------------------------------------ Hintergrund-Waechter

    @PluginMethod
    public void setWatch(PluginCall call) {
        Context c = getContext();
        boolean on = call.getBoolean("on", false);
        int hours = Math.max(1, call.getInt("hours", 3));
        try {
            JSONObject cfg = new JSONObject();
            cfg.put("list", call.getArray("list", new com.getcapacitor.JSArray()));
            cfg.put("timeout", call.getInt("timeout", 10000));
            cfg.put("notify", call.getBoolean("notify", true));
            com.getcapacitor.JSArray exp = call.getArray("exp", new com.getcapacitor.JSArray());
            cfg.put("exp", exp);
            cfg.put("abos", call.getArray("abos", new com.getcapacitor.JSArray()));
            SharedPreferences.Editor ed = c.getSharedPreferences(ProxyWorker.PREFS, Context.MODE_PRIVATE).edit();
            try {
                SecretBox.put(c, "watch", cfg.toString());
                ed.remove("cfg").apply();
            } catch (Throwable e) {
                ed.putString("cfg", cfg.toString()).apply(); // sehr altes Android ohne Keystore
            }
            WorkManager wm = WorkManager.getInstance(c);
            if (on) {
                Constraints cons = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
                PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(ProxyWorker.class, hours, TimeUnit.HOURS)
                        .setConstraints(cons).setInitialDelay(hours, TimeUnit.HOURS).build();
                ExistingPeriodicWorkPolicy pol = call.getBoolean("restart", false) ? ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE : ExistingPeriodicWorkPolicy.KEEP;
                wm.enqueueUniquePeriodicWork("fox_watch", pol, req);
            } else {
                wm.cancelUniqueWork("fox_watch");
            }
            if (exp.length() > 0) {
                wm.enqueueUniquePeriodicWork("fox_exp", ExistingPeriodicWorkPolicy.KEEP,
                        new PeriodicWorkRequest.Builder(ExpiryWorker.class, 12, TimeUnit.HOURS).build());
            } else {
                wm.cancelUniqueWork("fox_exp");
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    // ------------------------------------------------------------ Sicherer Speicher

    private final ExecutorService secret = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void secSet(final PluginCall call) {
        secret.execute(() -> {
            try {
                SecretBox.put(getContext(), call.getString("key", ""), call.getString("value", ""));
                call.resolve();
            } catch (Throwable e) {
                call.reject("Sicherer Speicher: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void secGet(final PluginCall call) {
        secret.execute(() -> {
            String k = call.getString("key", "");
            JSObject o = new JSObject();
            boolean has = SecretBox.has(getContext(), k);
            o.put("value", "");
            if (has) {
                try {
                    o.put("value", SecretBox.get(getContext(), k));
                } catch (Throwable e) {
                    SecretBox.setAside(getContext(), k);
                    has = false;
                    o.put("lost", true);
                }
            }
            o.put("has", has);
            call.resolve(o);
        });
    }

    @PluginMethod
    public void watchNow(PluginCall call) {
        try {
            WorkManager.getInstance(getContext()).enqueueUniqueWork("fox_now", ExistingWorkPolicy.KEEP,
                    new OneTimeWorkRequest.Builder(ProxyWorker.class).setInputData(new Data.Builder().putBoolean("hand", true).build()).build());
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void getWatch(PluginCall call) {
        SharedPreferences sp = getContext().getSharedPreferences(ProxyWorker.PREFS, Context.MODE_PRIVATE);
        JSObject o = new JSObject();
        try {
            o.put("res", JSObject.fromJSONObject(new JSONObject(sp.getString("res", "{}"))));
        } catch (Exception e) {
            o.put("res", new JSObject());
        }
        o.put("last", sp.getLong("last", 0));
        call.resolve(o);
    }

    @PluginMethod
    public void notifyPerm(PluginCall call) {
        JSObject o = new JSObject();
        if (Build.VERSION.SDK_INT >= 33) {
            boolean ok = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            if (!ok && call.getBoolean("ask", true)) ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4712);
            o.put("granted", ok);
        } else {
            o.put("granted", true);
        }
        call.resolve(o);
    }

    // ------------------------------------------------------------ Teilen-Ziel

    @Override
    public void load() {
        inst = this;
        if (Build.VERSION.SDK_INT < 26) {
            try (java.io.InputStream in = getContext().getResources().openRawResource(R.raw.isrg_root_x1)) { ProxyCore.certs = OldCerts.with(in); } catch (Exception ignored) {}
        }
        ProxyRunner.I.show(getContext(), this);
        try { sharedText = readShared(getActivity().getIntent()); } catch (Exception ignored) {}
        getActivity().runOnUiThread(this::wipeOld);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String t = readShared(intent);
        if (t != null && !t.isEmpty()) {
            JSObject o = new JSObject();
            o.put("text", t);
            notifyListeners("shared", o, true);
        }
    }

    private String readShared(Intent in) {
        if (in == null) return null;
        String act = in.getAction();
        try {
            if (Intent.ACTION_SEND.equals(act)) {
                String t = in.getStringExtra(Intent.EXTRA_TEXT);
                if (t != null && !t.trim().isEmpty()) { in.removeExtra(Intent.EXTRA_TEXT); return t; }
                Uri u = in.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u != null) { in.removeExtra(Intent.EXTRA_STREAM); return readUri(u); }
            } else if (Intent.ACTION_VIEW.equals(act) && in.getData() != null && "content".equals(in.getData().getScheme())) {
                Uri u = in.getData();
                in.setData(null);
                return readUri(u);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private String readUri(Uri u) throws IOException {
        InputStream is = getContext().getContentResolver().openInputStream(u);
        if (is == null) return null;
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while (b.size() < 8 * 1024 * 1024 && (n = is.read(buf)) > 0) b.write(buf, 0, n);
        is.close();
        return new String(b.toByteArray(), StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void getShared(PluginCall call) {
        JSObject o = new JSObject();
        o.put("text", sharedText == null ? "" : sharedText);
        sharedText = null;
        call.resolve(o);
    }

    // ------------------------------------------------------------ Direkt (ohne Proxy)

    @PluginMethod
    public void myIp(PluginCall call) {
        bg(call, (c, h) -> {
            ProxyCore.Ctx ctx = new ProxyCore.Ctx(null);
            ProxyCore.Env e = ProxyCore.Env.load(ctx);
            ctx.stop();
            return new JSONObject().put("ip", e.ip).put("online", e.online);
        });
    }

    @PluginMethod
    public void fetchText(PluginCall call) {
        bg(call, (c, h) -> new JSONObject().put("text", ProxyCore.fetch(call.getString("url", ""), 20000, 8 * 1024 * 1024)));
    }

    /** Abfrage bei der Schnittstelle eines Anbieters (z. B. Plain Proxies) */
    @PluginMethod
    public void api(PluginCall call) {
        bg(call, (c, h) -> ProxyCore.api(call.getString("url", ""), call.getString("method", "GET"), call.getObject("headers", new JSObject()), call.getString("body", "")));
    }

    // ------------------------------------------------------------ Kleinkram

    @PluginMethod
    public void clip(PluginCall call) {
        JSObject o = new JSObject();
        String t = "";
        try {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip()) {
                ClipData cd = cm.getPrimaryClip();
                if (cd != null && cd.getItemCount() > 0) {
                    CharSequence cs = cd.getItemAt(0).coerceToText(getContext());
                    if (cs != null) t = cs.toString();
                }
            }
        } catch (Exception ignored) {}
        o.put("text", t);
        call.resolve(o);
    }

    @PluginMethod
    public void copy(PluginCall call) {
        try {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            cm.setPrimaryClip(ClipData.newPlainText("Proxys", call.getString("text", "")));
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, call.getString("text", ""));
            Intent ch = Intent.createChooser(i, "Teilen");
            ch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(ch);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void saveText(PluginCall call) {
        String name = call.getString("name", "proxys.txt");
        byte[] data = call.getString("text", "").getBytes(StandardCharsets.UTF_8);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentResolver cr = getContext().getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, name.endsWith(".json") ? "application/json" : "text/plain");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Fox Proxy");
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IOException("Speichern nicht möglich");
                OutputStream os = cr.openOutputStream(uri);
                os.write(data);
                os.close();
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Fox Proxy");
                dir.mkdirs();
                FileOutputStream fo = new FileOutputStream(new File(dir, name));
                fo.write(data);
                fo.close();
            }
            JSObject o = new JSObject();
            o.put("path", "Download/Fox Proxy/" + name);
            call.resolve(o);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(call.getString("url", "")));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Keine App gefunden");
        }
    }
}
