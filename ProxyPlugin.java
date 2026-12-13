package de.foxproxy.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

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
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Testet HTTP-, SOCKS4- und SOCKS5-Proxys. Alles mit eigenen Sockets,
 * damit Anmeldung, Typ-Erkennung und Zeitmessung genau stimmen.
 */
@CapacitorPlugin(name = "Proxy")
public class ProxyPlugin extends Plugin {

    private static final String UA = "Mozilla/5.0 (Linux; Android 14) FoxProxy";
    private static final String GEO = "http://ip-api.com/json/?fields=status,message,country,countryCode,city,isp,query";
    private static final String GEO2 = "http://api.ipify.org/?format=json";
    private static final String ANON = "http://httpbin.org/get";
    private static final String TLS_HOST = "api.ipify.org";

    private final ExecutorService pool = Executors.newFixedThreadPool(120);
    private final Set<Socket> open = Collections.newSetFromMap(new ConcurrentHashMap<Socket, Boolean>());
    private volatile int gen = 0;

    static class Px {
        String type, host, user, pass;
        int port;
    }

    static class PxErr extends IOException {
        PxErr(String m) { super(m); }
    }

    static class Resp {
        int code;
        Map<String, String> headers = new HashMap<>();
        String body = "";
        long ms;
    }

    // ------------------------------------------------------------ Test

    @PluginMethod
    public void test(final PluginCall call) {
        final int myGen = gen;
        pool.execute(() -> {
            JSObject r = new JSObject();
            try {
                r = runTest(call, myGen);
            } catch (Throwable t) {
                r.put("ok", false);
                r.put("error", fehler(t));
            }
            r.put("id", call.getString("id", ""));
            call.resolve(r);
        });
    }

    private JSObject runTest(PluginCall call, int myGen) throws Exception {
        Px p = new Px();
        p.type = call.getString("type", "auto").toLowerCase(Locale.ROOT);
        p.host = call.getString("host", "");
        p.port = call.getInt("port", 0);
        p.user = call.getString("user", "");
        p.pass = call.getString("pass", "");
        int to = Math.max(1000, call.getInt("timeout", 8000));
        String realIp = call.getString("realIp", "");
        boolean doAnon = call.getBoolean("anon", true);
        boolean doHttps = call.getBoolean("https", true);
        String target = call.getString("target", "");

        JSObject r = new JSObject();
        r.put("ok", false);

        // 1) Erreicht man den Proxy ueberhaupt?
        long t0 = System.nanoTime();
        Socket probe = new Socket();
        open.add(probe);
        try {
            probe.connect(new InetSocketAddress(p.host, p.port), to);
        } catch (Exception e) {
            r.put("stage", "connect");
            r.put("error", fehler(e));
            return r;
        } finally {
            open.remove(probe);
            try { probe.close(); } catch (Exception ignored) {}
        }
        r.put("connectMs", (System.nanoTime() - t0) / 1000000);
        if (myGen != gen) { r.put("error", "Abgebrochen"); return r; }

        // 2) IP und Land ueber den Proxy abfragen (bei "auto" Typ ausprobieren)
        String[] types = "auto".equals(p.type) ? new String[]{"http", "socks5", "socks4"} : new String[]{p.type};
        Resp geo = null;
        Exception last = null;
        for (String ty : types) {
            if (myGen != gen) break;
            p.type = ty;
            try {
                geo = request(p, GEO, to);
                if (geo.code == 200 && geo.body.trim().startsWith("{")) { last = null; break; }
                // ip-api blockiert/limitiert? Zweite Seite probieren
                Resp g2 = request(p, GEO2, to);
                if (g2.code == 200 && g2.body.trim().startsWith("{")) { geo = g2; last = null; break; }
                last = new PxErr(geo.code == 407 ? "Proxy will Benutzername und Passwort (407)"
                        : geo.code > 0 ? "Proxy antwortet mit Fehler " + geo.code : "Unbrauchbare Antwort");
                geo = null;
                if (geo == null && types.length > 1 && last.getMessage().contains("407")) break;
            } catch (Exception e) {
                last = e;
                geo = null;
            }
        }
        if (geo == null) {
            r.put("stage", "proxy");
            r.put("error", last != null ? fehler(last) : "Abgebrochen");
            return r;
        }
        r.put("ok", true);
        r.put("type", p.type);
        r.put("ms", geo.ms);
        try {
            JSONObject j = new JSONObject(geo.body.trim());
            String ip = j.optString("query", j.optString("ip", ""));
            r.put("ip", ip);
            r.put("country", j.optString("country", ""));
            r.put("cc", j.optString("countryCode", ""));
            r.put("city", j.optString("city", ""));
            r.put("isp", j.optString("isp", ""));
            if (!realIp.isEmpty() && realIp.equals(ip)) r.put("anon", "transparent");
        } catch (Exception ignored) {}

        // 3) Anonymitaet (nur HTTP-Proxys koennen Kopfzeilen mit deiner IP anhaengen)
        if (doAnon && myGen == gen && !r.has("anon")) {
            if (p.type.startsWith("socks")) {
                r.put("anon", "elite");
            } else {
                try {
                    Resp a = request(p, ANON, to);
                    if (a.code == 200) r.put("anon", anonLevel(a.body, realIp));
                } catch (Exception ignored) {}
            }
        }

        // 4) HTTPS durch den Proxy?
        if (doHttps && myGen == gen) {
            try {
                Resp h = request(p, "https://" + TLS_HOST + "/?format=json", to);
                r.put("https", h.code == 200);
            } catch (Exception e) {
                r.put("https", false);
            }
        }

        // 5) Eigene Test-Seite
        if (target != null && target.startsWith("http") && myGen == gen) {
            JSObject t = new JSObject();
            try {
                Resp tr = request(p, target, to);
                t.put("code", tr.code);
                t.put("ms", tr.ms);
            } catch (Exception e) {
                t.put("code", 0);
                t.put("error", fehler(e));
            }
            r.put("target", t);
        }
        return r;
    }

    private static String anonLevel(String body, String realIp) {
        try {
            JSONObject j = new JSONObject(body);
            String origin = j.optString("origin", "");
            JSONObject h = j.optJSONObject("headers");
            String all = origin + " " + (h != null ? h.toString() : "");
            if (!realIp.isEmpty() && all.contains(realIp)) return "transparent";
            if (origin.contains(",")) return "anonym";
            if (h != null) {
                java.util.Iterator<String> it = h.keys();
                while (it.hasNext()) {
                    String k = it.next().toLowerCase(Locale.ROOT);
                    if (k.equals("via") || k.equals("forwarded") || k.equals("x-forwarded-for") || k.equals("x-real-ip")
                            || k.equals("proxy-connection") || k.startsWith("x-proxy") || k.equals("client-ip")) return "anonym";
                }
            }
            return "elite";
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------ HTTP ueber Proxy

    private Resp request(Px p, String url, int to) throws Exception {
        URL u = new URL(url);
        boolean tls = "https".equalsIgnoreCase(u.getProtocol());
        String host = u.getHost();
        int port = u.getPort() > 0 ? u.getPort() : (tls ? 443 : 80);
        String path = (u.getFile() == null || u.getFile().isEmpty()) ? "/" : u.getFile();
        boolean forward = !tls && p.type.startsWith("http");

        long t0 = System.nanoTime();
        Socket s = new Socket();
        open.add(s);
        try {
            s.connect(new InetSocketAddress(p.host, p.port), to);
            s.setSoTimeout(to);
            if (!forward) tunnel(s, p, host, port);
            Socket io = s;
            if (tls) {
                SSLSocket ss = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(s, host, port, true);
                open.add(ss);
                ss.setSoTimeout(to);
                ss.startHandshake();
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ss.getSession()))
                    throw new SSLException("Zertifikat passt nicht");
                io = ss;
            }
            StringBuilder q = new StringBuilder();
            q.append("GET ").append(forward ? url : path).append(" HTTP/1.1\r\n");
            q.append("Host: ").append(host).append(port != 80 && port != 443 ? ":" + port : "").append("\r\n");
            q.append("User-Agent: ").append(UA).append("\r\n");
            q.append("Accept: */*\r\nConnection: close\r\n");
            if (forward && !p.user.isEmpty()) q.append("Proxy-Authorization: Basic ").append(basic(p)).append("\r\n");
            q.append("\r\n");
            OutputStream os = io.getOutputStream();
            os.write(q.toString().getBytes(StandardCharsets.ISO_8859_1));
            os.flush();
            Resp r = readResp(io.getInputStream(), 512 * 1024);
            r.ms = (System.nanoTime() - t0) / 1000000;
            if (io != s) { open.remove(io); try { io.close(); } catch (Exception ignored) {} }
            return r;
        } finally {
            open.remove(s);
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    private void tunnel(Socket s, Px p, String host, int port) throws IOException {
        OutputStream os = s.getOutputStream();
        InputStream is = s.getInputStream();
        if (p.type.startsWith("http")) {
            String q = "CONNECT " + host + ":" + port + " HTTP/1.1\r\nHost: " + host + ":" + port + "\r\nUser-Agent: " + UA + "\r\n"
                    + (p.user.isEmpty() ? "" : "Proxy-Authorization: Basic " + basic(p) + "\r\n") + "\r\n";
            os.write(q.getBytes(StandardCharsets.ISO_8859_1));
            os.flush();
            String status = readLine(is);
            if (!status.startsWith("HTTP/")) throw new PxErr("Kein HTTP-Proxy");
            String line;
            while (!(line = readLine(is)).isEmpty()) { /* Kopfzeilen ueberspringen */ }
            int code = parseCode(status);
            if (code == 407) throw new PxErr("Proxy will Benutzername und Passwort (407)");
            if (code < 200 || code > 299) throw new PxErr("Tunnel abgelehnt (" + code + ")");
        } else if (p.type.equals("socks5")) {
            boolean auth = !p.user.isEmpty();
            os.write(auth ? new byte[]{5, 2, 0, 2} : new byte[]{5, 1, 0});
            os.flush();
            int v = is.read(), m = is.read();
            if (v == -1) throw new PxErr(auth ? "Proxy hat die Verbindung geschlossen" : "Proxy hat die Verbindung geschlossen (vielleicht Anmeldung nötig)");
            if (v != 5) throw new PxErr("Kein SOCKS5-Proxy");
            if (m == 0xFF && !auth) throw new PxErr("SOCKS5 will Benutzername und Passwort");
            if (m == 2) {
                if (!auth) throw new PxErr("SOCKS5 will Benutzername und Passwort");
                byte[] u = p.user.getBytes(StandardCharsets.UTF_8), pw = p.pass.getBytes(StandardCharsets.UTF_8);
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                b.write(1); b.write(u.length); b.write(u, 0, u.length); b.write(pw.length); b.write(pw, 0, pw.length);
                os.write(b.toByteArray());
                os.flush();
                is.read();
                if (is.read() != 0) throw new PxErr("SOCKS5: Anmeldung abgelehnt");
            } else if (m != 0) {
                throw new PxErr("SOCKS5: keine passende Anmeldeart");
            }
            byte[] h = host.getBytes(StandardCharsets.US_ASCII);
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            b.write(5); b.write(1); b.write(0); b.write(3); b.write(h.length); b.write(h, 0, h.length);
            b.write(port >> 8); b.write(port & 255);
            os.write(b.toByteArray());
            os.flush();
            if (is.read() != 5) throw new PxErr("SOCKS5: falsche Antwort");
            int rep = is.read();
            is.read();
            int atyp = is.read();
            int skip = atyp == 1 ? 4 : atyp == 4 ? 16 : atyp == 3 ? is.read() : 0;
            for (int i = 0; i < skip + 2; i++) is.read();
            if (rep != 0) throw new PxErr("SOCKS5: Verbindung abgelehnt (Code " + rep + ")");
        } else if (p.type.startsWith("socks4")) {
            byte[] u = p.user.getBytes(StandardCharsets.UTF_8), h = host.getBytes(StandardCharsets.US_ASCII);
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            // Klassisches SOCKS4 braucht eine IPv4-Adresse. Die loesen wir selbst auf,
            // weil viele SOCKS4-Proxys keine Namen (SOCKS4a) kennen.
            byte[] ip4 = null;
            try {
                for (java.net.InetAddress ia : java.net.InetAddress.getAllByName(host)) {
                    if (ia instanceof java.net.Inet4Address) { ip4 = ia.getAddress(); break; }
                }
            } catch (Exception ignored) {}
            b.write(4); b.write(1); b.write(port >> 8); b.write(port & 255);
            if (ip4 != null) {
                b.write(ip4, 0, 4);
                b.write(u, 0, u.length); b.write(0);
            } else {
                b.write(0); b.write(0); b.write(0); b.write(1); // SOCKS4a: Name statt IP
                b.write(u, 0, u.length); b.write(0);
                b.write(h, 0, h.length); b.write(0);
            }
            os.write(b.toByteArray());
            os.flush();
            int v = is.read(), st = is.read();
            for (int i = 0; i < 6; i++) is.read();
            if (v != 0) throw new PxErr("Kein SOCKS4-Proxy");
            if (st != 0x5A) throw new PxErr("SOCKS4: Verbindung abgelehnt (Code " + st + ")");
        } else {
            throw new PxErr("Unbekannter Typ " + p.type);
        }
    }

    private static String basic(Px p) {
        return Base64.encodeToString((p.user + ":" + p.pass).getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
    }

    private static int parseCode(String status) {
        try { return Integer.parseInt(status.split(" ")[1].trim()); } catch (Exception e) { return 0; }
    }

    private static String readLine(InputStream is) throws IOException {
        StringBuilder sb = new StringBuilder();
        int c;
        while ((c = is.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') sb.append((char) c);
            if (sb.length() > 8192) throw new PxErr("Zeile zu lang");
        }
        if (c == -1 && sb.length() == 0) throw new PxErr("Proxy hat die Verbindung geschlossen");
        return sb.toString();
    }

    private static Resp readResp(InputStream is, int max) throws IOException {
        Resp r = new Resp();
        String status = readLine(is);
        if (!status.startsWith("HTTP/")) throw new PxErr("Kein HTTP in der Antwort");
        r.code = parseCode(status);
        String line;
        while (!(line = readLine(is)).isEmpty()) {
            int i = line.indexOf(':');
            if (i > 0) r.headers.put(line.substring(0, i).trim().toLowerCase(Locale.ROOT), line.substring(i + 1).trim());
        }
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        String te = r.headers.get("transfer-encoding");
        String cl = r.headers.get("content-length");
        if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
            while (b.size() < max) {
                String sz = readLine(is).trim();
                int semi = sz.indexOf(';');
                if (semi >= 0) sz = sz.substring(0, semi);
                int n = sz.isEmpty() ? 0 : Integer.parseInt(sz, 16);
                if (n == 0) break;
                copy(is, b, n);
                readLine(is);
            }
        } else if (cl != null) {
            int n = Math.min(max, Integer.parseInt(cl.trim()));
            copy(is, b, n);
        } else {
            byte[] buf = new byte[8192];
            int n;
            try {
                while (b.size() < max && (n = is.read(buf)) > 0) b.write(buf, 0, n);
            } catch (SocketTimeoutException e) {
                if (b.size() == 0) throw e;
            }
        }
        r.body = new String(b.toByteArray(), StandardCharsets.UTF_8);
        return r;
    }

    private static void copy(InputStream is, ByteArrayOutputStream b, int n) throws IOException {
        byte[] buf = new byte[8192];
        while (n > 0) {
            int k = is.read(buf, 0, Math.min(buf.length, n));
            if (k < 0) break;
            b.write(buf, 0, k);
            n -= k;
        }
    }

    private static String fehler(Throwable e) {
        if (e instanceof SocketTimeoutException) return "Zeitüberschreitung";
        if (e instanceof UnknownHostException) return "Adresse unbekannt";
        if (e instanceof ConnectException) {
            String m = String.valueOf(e.getMessage());
            return m.contains("timed out") ? "Zeitüberschreitung" : "Verbindung abgelehnt";
        }
        if (e instanceof NoRouteToHostException) return "Nicht erreichbar";
        if (e instanceof SSLException) return "HTTPS-Fehler";
        if (e instanceof PxErr) return e.getMessage();
        String m = String.valueOf(e.getMessage());
        if (m.contains("reset")) return "Verbindung vom Proxy getrennt";
        if (m.contains("closed")) return "Proxy hat die Verbindung geschlossen";
        return m.length() > 80 ? m.substring(0, 80) : m;
    }

    @PluginMethod
    public void stop(PluginCall call) {
        gen++;
        for (Socket s : open) {
            try { s.close(); } catch (Exception ignored) {}
        }
        open.clear();
        call.resolve();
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
                call.reject(fehler(e));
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
                call.reject(fehler(e));
            }
        });
    }

    private static String get(String url, int to, int max) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(to);
        c.setReadTimeout(to);
        c.setRequestProperty("User-Agent", UA);
        c.setInstanceFollowRedirects(true);
        int code = c.getResponseCode();
        if (code != 200) throw new PxErr("Seite antwortet mit " + code);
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
                v.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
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
