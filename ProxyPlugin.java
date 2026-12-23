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
import android.webkit.HttpAuthHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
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
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Bruecke zwischen Oberflaeche und Proxy-Pruefung, plus Browser ueber Proxy,
 * Hintergrund-Waechter, Teilen-Ziel und Kleinkram.
 */
@CapacitorPlugin(name = "Proxy")
public class ProxyPlugin extends Plugin {

    private final ExecutorService pool = Executors.newFixedThreadPool(120);
    private String sharedText = null;
    private Dialog browser = null;
    private LocalRelay relay = null;

    // ------------------------------------------------------------ Test

    @PluginMethod
    public void test(final PluginCall call) {
        final int myGen = ProxyCore.gen;
        final JSObject data = call.getData();
        pool.execute(() -> {
            JSObject out = new JSObject();
            try {
                JSONObject r = ProxyCore.runTest(data, myGen);
                out = JSObject.fromJSONObject(r);
            } catch (Throwable t) {
                out.put("ok", false);
                out.put("error", ProxyCore.fehler(t));
            }
            out.put("id", call.getString("id", ""));
            call.resolve(out);
        });
    }

    @PluginMethod
    public void speed(final PluginCall call) {
        final JSObject data = call.getData();
        pool.execute(() -> {
            try {
                JSONObject r = ProxyCore.speed(ProxyCore.px(data), Math.max(15000, data.optInt("timeout", 15000)), data.optInt("bytes", 1000000));
                call.resolve(JSObject.fromJSONObject(r));
            } catch (Exception e) {
                call.reject(ProxyCore.fehler(e));
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        ProxyCore.stopAll();
        call.resolve();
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
        if (!p.user.isEmpty() && p.type.startsWith("socks")) {
            // WebView kann SOCKS nicht mit Anmeldung: ueber die eigene Zwischenstation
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

    private void showBrowser(final ProxyCore.Px p, String start) {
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
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        final int[] authTries = {0};
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String sc = req.getUrl().getScheme();
                return !("http".equals(sc) || "https".equals(sc));
            }

            @Override
            public void onPageStarted(WebView view, String u, android.graphics.Bitmap f) {
                if (!url.hasFocus()) url.setText(u);
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler h, String host, String realm) {
                if (!p.user.isEmpty() && authTries[0]++ < 3) h.proceed(p.user, p.pass);
                else h.cancel();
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
            try { wv.stopLoading(); wv.destroy(); } catch (Exception ignored) {}
            try { ProxyController.getInstance().clearProxyOverride(Runnable::run, () -> {}); } catch (Exception ignored) {}
            if (relay != null) { relay.stop(); relay = null; }
            browser = null;
            notifyListeners("browserClosed", new JSObject());
        });

        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(via, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(prog, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        root.addView(wv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        d.setContentView(root);
        if (d.getWindow() != null) d.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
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
            WorkManager.getInstance(getContext()).enqueue(new OneTimeWorkRequest.Builder(ProxyWorker.class).build());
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
        try { sharedText = readShared(getActivity().getIntent()); } catch (Exception ignored) {}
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
    public void myIp(final PluginCall call) {
        pool.execute(() -> {
            try {
                String t = get("https://api.ipify.org/?format=json", 10000, 4096);
                JSObject o = new JSObject();
                o.put("ip", new JSONObject(t).optString("ip", ""));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(ProxyCore.fehler(e));
            }
        });
    }

    @PluginMethod
    public void fetchText(final PluginCall call) {
        final String url = call.getString("url", "");
        pool.execute(() -> {
            try {
                JSObject o = new JSObject();
                o.put("text", get(url, 20000, 8 * 1024 * 1024));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(ProxyCore.fehler(e));
            }
        });
    }

    private static String get(String url, int to, int max) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(to);
        c.setReadTimeout(to);
        c.setRequestProperty("User-Agent", ProxyCore.UA);
        c.setInstanceFollowRedirects(true);
        int code = c.getResponseCode();
        if (code != 200) throw new ProxyCore.PxErr("Seite antwortet mit " + code);
        InputStream is = c.getInputStream();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while (b.size() < max && (n = is.read(buf)) > 0) b.write(buf, 0, n);
        is.close();
        c.disconnect();
        return new String(b.toByteArray(), StandardCharsets.UTF_8);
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
