package de.foxproxy.app;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Die eigentliche Proxy-Pruefung (HTTP, SOCKS4, SOCKS5) mit eigenen Sockets.
 * Wird von der App (ProxyPlugin) und von der Hintergrund-Pruefung (ProxyWorker) benutzt.
 */
public class ProxyCore {

    static final String UA = "Mozilla/5.0 (Linux; Android 14) FoxProxy";
    static String GEO = "http://ip-api.com/json/?fields=status,message,country,countryCode,city,isp,query";
    static String GEO2 = "http://api.ipify.org/?format=json";
    static String ANON = "http://httpbin.org/get";
    static String TLS_URL = "https://api.ipify.org/?format=json";
    static String SPEED1 = "https://speed.cloudflare.com/__down?bytes=";
    static String SPEED2 = "http://speedtest.tele2.net/1MB.zip";

    static String HTML = "http://example.com/";

    static final Set<Socket> open = Collections.newSetFromMap(new ConcurrentHashMap<Socket, Boolean>());
    static volatile int gen = 0;
    private static final ExecutorService side = Executors.newCachedThreadPool();

    static class Px {
        String type = "auto", host = "", user = "", pass = "";
        int port;
    }

    static class PxErr extends IOException {
        PxErr(String m) { super(m); }
    }

    static class Resp {
        int code;
        Map<String, String> headers = new HashMap<>();
        String body = "";
        long ms, bytes, bodyMs;
    }

    static Px px(JSONObject a) {
        Px p = new Px();
        p.type = a.optString("type", "auto").toLowerCase(Locale.ROOT);
        p.host = a.optString("host", "");
        p.port = a.optInt("port", 0);
        p.user = a.optString("user", "");
        p.pass = a.optString("pass", "");
        return p;
    }

    static void stopAll() {
        gen++;
        for (Socket s : open) {
            try { s.close(); } catch (Exception ignored) {}
        }
        open.clear();
    }

    // ------------------------------------------------------------ Kompletter Test

    static JSONObject runTest(JSONObject a, int myGen) throws Exception {
        Px p = px(a);
        int to = Math.max(1000, a.optInt("timeout", 8000));
        String realIp = a.optString("realIp", "");
        boolean doAnon = a.optBoolean("anon", true);
        boolean doHttps = a.optBoolean("https", true);
        boolean doSpeed = a.optBoolean("speed", false);
        int rounds = Math.max(1, Math.min(10, a.optInt("rounds", 1)));
        String target = a.optString("target", "");
        JSONArray sites = a.optJSONArray("sites");

        JSONObject r = new JSONObject();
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
            if (rounds > 1) r.put("rel", "0/" + rounds);
            return r;
        } finally {
            open.remove(probe);
            try { probe.close(); } catch (Exception ignored) {}
        }
        r.put("connectMs", (System.nanoTime() - t0) / 1000000);
        if (myGen != gen) { r.put("error", "Abgebrochen"); return r; }

        // 2) IP und Land ueber den Proxy (bei "auto" den Typ ausprobieren)
        String[] types = "auto".equals(p.type) ? new String[]{"http", "socks5", "socks4"} : new String[]{p.type};
        Resp geo = null;
        Exception last = null;
        for (String ty : types) {
            if (myGen != gen) break;
            p.type = ty;
            try {
                geo = geoOnce(p, to);
                if (geo != null) { last = null; break; }
                last = new PxErr("Unbrauchbare Antwort");
            } catch (Exception e) {
                last = e;
                geo = null;
                if (types.length > 1 && String.valueOf(e.getMessage()).contains("407")) break;
            }
        }
        if (geo == null) {
            r.put("stage", "proxy");
            r.put("error", last != null ? fehler(last) : "Abgebrochen");
            if (rounds > 1) r.put("rel", "0/" + rounds);
            return r;
        }
        r.put("ok", true);
        r.put("type", p.type);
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

        // 3) Zuverlaessigkeit: noch ein paar Mal fragen
        long sum = geo.ms;
        int okCount = 1;
        for (int i = 1; i < rounds && myGen == gen; i++) {
            try {
                Resp g = geoOnce(p, to);
                if (g != null) { okCount++; sum += g.ms; }
            } catch (Exception ignored) {}
        }
        r.put("ms", sum / okCount);
        if (rounds > 1) {
            r.put("rel", okCount + "/" + rounds);
            r.put("relOk", okCount);
            r.put("relN", rounds);
        }

        // 4) Anonymitaet (nur HTTP-Proxys koennen Kopfzeilen mit deiner IP anhaengen)
        if (doAnon && myGen == gen && !r.has("anon")) {
            if (p.type.startsWith("socks")) {
                r.put("anon", "elite");
            } else {
                try {
                    Resp an = request(p, ANON, to, 256 * 1024, false);
                    if (an.code == 200) r.put("anon", anonLevel(an.body, realIp));
                } catch (Exception ignored) {}
            }
        }

        // 5) HTTPS
        if (doHttps && myGen == gen) {
            try {
                Resp h = request(p, TLS_URL, to, 4096, false);
                r.put("https", h.code == 200);
                if (h.code == 200) r.put("cert", "ok");
            } catch (Exception e) {
                r.put("https", false);
                if (certErr(e)) r.put("cert", "bad");
            }
        }

        // Manipulations-Check: bekannte einfache Seite muss unveraendert ankommen
        if (a.optBoolean("tamper", false) && myGen == gen) {
            try {
                Resp h = request(p, HTML, to, 65536, false);
                if (h.code == 200) r.put("html", htmlState(h.body));
            } catch (Exception ignored) {}
        }

        // 6) Seiten-Check (parallel, nur Kopfzeilen)
        if (sites != null && sites.length() > 0 && myGen == gen) {
            r.put("sites", checkSites(p, sites, to));
        }

        // 7) Eigene Test-Seite (aeltere Einstellung, bleibt erhalten)
        if (target.startsWith("http") && myGen == gen) {
            JSONObject t = new JSONObject();
            try {
                Resp tr = request(p, target, to, 0, true);
                t.put("code", tr.code);
                t.put("ms", tr.ms);
            } catch (Exception e) {
                t.put("code", 0);
                t.put("error", fehler(e));
            }
            r.put("target", t);
        }

        // 8) Geschwindigkeit
        if (doSpeed && myGen == gen) {
            r.put("speed", speed(p, Math.max(to, 15000), 1000000));
        }
        return r;
    }

    private static Resp geoOnce(Px p, int to) throws Exception {
        Resp g = request(p, GEO, to, 16384, false);
        if (g.code == 200 && g.body.trim().startsWith("{")) return g;
        if (g.code == 407) throw new PxErr("Proxy will Benutzername und Passwort (407)");
        Resp g2 = request(p, GEO2, to, 4096, false);
        if (g2.code == 200 && g2.body.trim().startsWith("{")) return g2;
        if (g.code > 0) throw new PxErr("Proxy antwortet mit Fehler " + g.code);
        return null;
    }

    static boolean certErr(Throwable e) {
        for (int i = 0; e != null && i < 8; i++, e = e.getCause()) {
            if (e instanceof java.security.cert.CertificateException || e instanceof java.security.cert.CertPathValidatorException
                    || String.valueOf(e.getMessage()).contains("Zertifikat passt nicht")) return true;
        }
        return false;
    }

    static String htmlState(String body) {
        String b = body.toLowerCase(Locale.ROOT);
        boolean same = b.matches("(?s).*<h1>\\s*example domain\\s*</h1>.*");
        boolean active = b.matches("(?s).*<(script|iframe|object|embed)\\b.*");
        return same && !active ? "ok" : "bad";
    }

    static JSONArray checkSites(final Px p, JSONArray sites, final int to) {
        JSONArray out = new JSONArray();
        List<Future<JSONObject>> fs = new ArrayList<>();
        for (int i = 0; i < sites.length(); i++) {
            final JSONObject s = sites.optJSONObject(i);
            if (s == null) continue;
            fs.add(side.submit(() -> {
                JSONObject o = new JSONObject();
                o.put("name", s.optString("name"));
                try {
                    Resp rr = request(p, s.optString("url"), to, 0, true);
                    o.put("code", rr.code);
                    o.put("ms", rr.ms);
                    o.put("ok", rr.code >= 200 && rr.code < 400);
                } catch (Exception e) {
                    o.put("code", 0);
                    o.put("ok", false);
                    o.put("error", fehler(e));
                }
                return o;
            }));
        }
        for (Future<JSONObject> f : fs) {
            try { out.put(f.get(to * 3L, TimeUnit.MILLISECONDS)); } catch (Exception ignored) {}
        }
        return out;
    }

    static JSONObject speed(Px p, int to, int bytes) {
        JSONObject o = new JSONObject();
        String[] urls = {SPEED1 + bytes, SPEED2};
        Exception last = null;
        for (String u : urls) {
            try {
                Resp r = request(p, u, to, 0, false, true);
                if (r.code != 200 || r.bytes < 50000) { last = new PxErr("Testdatei nicht bekommen (" + r.code + ")"); continue; }
                long ms = Math.max(1, r.bodyMs);
                o.put("ok", true);
                o.put("bytes", r.bytes);
                o.put("ms", ms);
                o.put("kbs", Math.round(r.bytes / 1024.0 / (ms / 1000.0)));
                return o;
            } catch (Exception e) {
                last = e;
            }
        }
        try {
            o.put("ok", false);
            o.put("error", last != null ? fehler(last) : "Fehler");
        } catch (Exception ignored) {}
        return o;
    }

    static String anonLevel(String body, String realIp) {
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

    static Resp request(Px p, String url, int to, int maxBody, boolean headOnly) throws Exception {
        return request(p, url, to, maxBody, headOnly, false);
    }

    /**
     * maxBody: so viele Bytes Inhalt behalten. headOnly: nach den Kopfzeilen aufhoeren.
     * countOnly: Inhalt nur zaehlen (Geschwindigkeit), nicht behalten.
     */
    static Resp request(Px p, String url, int to, int maxBody, boolean headOnly, boolean countOnly) throws Exception {
        URL u = new URL(url);
        boolean tls = "https".equalsIgnoreCase(u.getProtocol());
        String host = u.getHost();
        int port = u.getPort() > 0 ? u.getPort() : (tls ? 443 : 80);
        String path = (u.getFile() == null || u.getFile().isEmpty()) ? "/" : u.getFile();
        boolean forward = !tls && p.type.startsWith("http");

        long t0 = System.nanoTime();
        Socket s = new Socket();
        open.add(s);
        Socket io = s;
        try {
            s.connect(new InetSocketAddress(p.host, p.port), to);
            s.setSoTimeout(to);
            if (!forward) tunnel(s, p, host, port);
            if (tls) {
                SSLSocket ss = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(s, host, port, true);
                open.add(ss);
                io = ss;
                ss.setSoTimeout(to);
                ss.startHandshake();
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ss.getSession()))
                    throw new SSLException("Zertifikat passt nicht");
            }
            StringBuilder q = new StringBuilder();
            q.append("GET ").append(forward ? url : path).append(" HTTP/1.1\r\n");
            q.append("Host: ").append(host).append(port != 80 && port != 443 ? ":" + port : "").append("\r\n");
            q.append("User-Agent: ").append(UA).append("\r\n");
            q.append("Accept: */*\r\nAccept-Language: de-DE,de;q=0.9\r\nConnection: close\r\n");
            if (forward && !p.user.isEmpty()) q.append("Proxy-Authorization: Basic ").append(basic(p)).append("\r\n");
            q.append("\r\n");
            OutputStream os = io.getOutputStream();
            os.write(q.toString().getBytes(StandardCharsets.ISO_8859_1));
            os.flush();
            Resp r = readResp(io.getInputStream(), maxBody, headOnly, countOnly);
            r.ms = (System.nanoTime() - t0) / 1000000;
            return r;
        } finally {
            if (io != s) { open.remove(io); try { io.close(); } catch (Exception ignored) {} }
            open.remove(s);
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    static void tunnel(Socket s, Px p, String host, int port) throws IOException {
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

    static String basic(Px p) {
        return Base64.encodeToString((p.user + ":" + p.pass).getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
    }

    static int parseCode(String status) {
        try { return Integer.parseInt(status.split(" ")[1].trim()); } catch (Exception e) { return 0; }
    }

    static String readLine(InputStream is) throws IOException {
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

    static Resp readResp(InputStream is, int max, boolean headOnly, boolean countOnly) throws IOException {
        Resp r = new Resp();
        String status = readLine(is);
        if (!status.startsWith("HTTP/")) throw new PxErr("Kein HTTP in der Antwort");
        r.code = parseCode(status);
        String line;
        while (!(line = readLine(is)).isEmpty()) {
            int i = line.indexOf(':');
            if (i > 0) r.headers.put(line.substring(0, i).trim().toLowerCase(Locale.ROOT), line.substring(i + 1).trim());
        }
        if (headOnly) return r;
        long b0 = System.nanoTime();
        Sink b = new Sink(countOnly ? 0 : max);
        String te = r.headers.get("transfer-encoding");
        String cl = r.headers.get("content-length");
        long limit = countOnly ? 64L * 1024 * 1024 : max;
        if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
            while (b.n < limit) {
                String sz = readLine(is).trim();
                int semi = sz.indexOf(';');
                if (semi >= 0) sz = sz.substring(0, semi);
                int n = sz.isEmpty() ? 0 : Integer.parseInt(sz, 16);
                if (n == 0) break;
                copy(is, b, n);
                readLine(is);
            }
        } else if (cl != null) {
            long n = Math.min(limit, Long.parseLong(cl.trim()));
            copy(is, b, n);
        } else {
            byte[] buf = new byte[16384];
            int n;
            try {
                while (b.n < limit && (n = is.read(buf)) > 0) b.write(buf, n);
            } catch (SocketTimeoutException e) {
                if (b.n == 0) throw e;
            }
        }
        r.bodyMs = (System.nanoTime() - b0) / 1000000;
        r.bytes = b.n;
        r.body = new String(b.out.toByteArray(), StandardCharsets.UTF_8);
        return r;
    }

    static class Sink {
        final ByteArrayOutputStream out = new ByteArrayOutputStream();
        final int keep;
        long n;
        Sink(int keep) { this.keep = keep; }
        void write(byte[] buf, int len) {
            n += len;
            int room = keep - out.size();
            if (room > 0) out.write(buf, 0, Math.min(room, len));
        }
    }

    static void copy(InputStream is, Sink b, long n) throws IOException {
        byte[] buf = new byte[16384];
        while (n > 0) {
            int k = is.read(buf, 0, (int) Math.min(buf.length, n));
            if (k < 0) break;
            b.write(buf, k);
            n -= k;
        }
    }

    static String fehler(Throwable e) {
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
}
