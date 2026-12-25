package de.foxproxy.app;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Die eigentliche Proxy-Pruefung (HTTP, SOCKS4, SOCKS5) mit eigenen Sockets. Gleiche Logik wie windows/core.js.
 * Benutzt von der App (ProxyRunner), vom Waechter (ProxyWorker) und vom Proxy-Browser (LocalRelay).
 */
public class ProxyCore {

    static final String UA = "Mozilla/5.0 (Linux; Android 14) FoxProxy";
    // IP, Land, Anbieter und Art der IP; antwortet ip-api nicht, springt Cloudflare ein
    static String GEO = "http://ip-api.com/json/?lang=de&fields=status,country,countryCode,city,isp,query,proxy,hosting,mobile";
    static String TRACE = "http://www.cloudflare.com/cdn-cgi/trace";
    // Seiten, die zeigen, welche Kopfzeilen bei ihnen ankommen
    static String[] JUDGE = {"http://httpbin.org/get?show_env=1", "http://azenv.net/", "http://httpheader.net/azenv.php"};
    static String[] TLS = {"https://www.cloudflare.com/cdn-cgi/trace", "https://checkip.amazonaws.com/"};
    // Feste kleine Seite, die genau fuer den Vergleich "kommt sie unveraendert an?" gedacht ist
    static String HTML = "http://captive.apple.com/hotspot-detect.html";
    static String[] SPEED = {"https://speed.cloudflare.com/__down?bytes=", "http://speed.cloudflare.com/__down?bytes="};
    static String[] ME = {"https://www.cloudflare.com/cdn-cgi/trace", "https://api.ipify.org/", "https://checkip.amazonaws.com/"};
    static String[][] NET = {{"http://cp.cloudflare.com/generate_204", ""}, {"http://www.msftconnecttest.com/connecttest.txt", "Microsoft Connect Test"}, {"http://www.gstatic.com/generate_204", ""}};
    static long GAP = 2500; // so lange auf den ersten Dienst warten, bevor der Ersatz mitlaeuft
    static final String AUTH = "Proxy will Benutzername und Passwort (407)";

    /** Viele kleine Faeden: wenig Stapelspeicher, damit auch 100 Proxys gleichzeitig gehen. */
    static final ExecutorService io = new ThreadPoolExecutor(0, Integer.MAX_VALUE, 20, TimeUnit.SECONDS, new SynchronousQueue<Runnable>(), r -> {
        Thread t = new Thread(null, r, "fox-io", 512 * 1024);
        t.setDaemon(true);
        return t;
    });
    static final ScheduledThreadPoolExecutor clock = new ScheduledThreadPoolExecutor(2, r -> {
        Thread t = new Thread(r, "fox-uhr");
        t.setDaemon(true);
        return t;
    });
    static { clock.setRemoveOnCancelPolicy(true); }

    static long now() { return System.nanoTime() / 1000000; }

    static class Px {
        String type = "auto", host = "", user = "", pass = "";
        int port;

        Px as(String type) {
            Px p = new Px();
            p.type = type; p.host = host; p.port = port; p.user = user; p.pass = pass;
            return p;
        }
    }

    /** fin: ein anderer Weg hilft nicht (z. B. Passwort fehlt) */
    static class PxErr extends IOException {
        final boolean fin;
        PxErr(String m) { this(m, false); }
        PxErr(String m, boolean fin) { super(m); this.fin = fin; }
    }

    static class Resp {
        int code;
        Map<String, String> headers = new HashMap<>();
        String body = "";
        long ms, bytes, bodyMs;
    }

    static class Opt {
        long to = 8000, con = 0, pre = 0; // alles zusammen, nur Verbindungsaufbau, schon verbraucht
        int body = 0, family = 0;
        boolean head, count;              // nur Kopfzeilen; Inhalt nur zaehlen (Tempo)
        Socket sock;                      // schon offene Verbindung
        Runnable heard;                   // der Proxy hat in seiner Sprache geantwortet

        static Opt of(long to, int body) { Opt o = new Opt(); o.to = to; o.body = body; return o; }
        Opt con(long c) { con = c; return this; }
        Opt fam(int f) { family = f; return this; }
        Opt head() { head = true; return this; }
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

    private static void put(JSONObject r, String k, Object v) {
        synchronized (r) {
            try { r.put(k, v); } catch (Exception ignored) {}
        }
    }

    // ------------------------------------------------------------ Abbruch: jeder Test hat seine eigenen Verbindungen

    static class Ctx {
        volatile boolean off;
        private final Ctx parent;
        private final Set<Socket> socks = new HashSet<>();
        private final Set<Ctx> kids = new HashSet<>();

        Ctx(Ctx p) {
            parent = p;
            if (p != null) synchronized (p) { if (p.off) off = true; else p.kids.add(this); }
        }

        synchronized void add(Socket s) throws PxErr {
            if (off) { kill(s); throw new PxErr("Abgebrochen", true); }
            socks.add(s);
        }

        synchronized void del(Socket s) { socks.remove(s); }

        void stop() {
            List<Socket> a;
            List<Ctx> k;
            synchronized (this) {
                off = true;
                a = new ArrayList<>(socks); socks.clear();
                k = new ArrayList<>(kids); kids.clear();
            }
            for (Socket s : a) kill(s);
            for (Ctx c : k) c.stop();
            if (parent != null) synchronized (parent) { parent.kids.remove(this); }
        }
    }

    /** Weckt auch Faeden, die gerade an diesem Socket warten: close allein reicht bei TLS nicht ueberall. */
    static void kill(Socket s) {
        try { s.shutdownInput(); } catch (Exception ignored) {}
        try { s.shutdownOutput(); } catch (Exception ignored) {}
        try { s.close(); } catch (Exception ignored) {}
    }

    /** Verbindung mit festem Gesamt-Ende: auch ein Proxy, der nur troepfchenweise antwortet, haelt nichts auf. */
    static class Conn {
        final Socket raw;
        Socket s;
        InputStream in;
        OutputStream out;
        volatile boolean late;
        private final int ms;
        private final ScheduledFuture<?> t;

        Conn(Socket s, long left) throws IOException {
            raw = this.s = s;
            ms = (int) Math.max(1, left);
            t = clock.schedule(() -> { late = true; kill(raw); }, ms, TimeUnit.MILLISECONDS);
            try {
                s.setSoTimeout(ms + 1000);
                in = s.getInputStream();
                out = s.getOutputStream();
            } catch (IOException e) {
                t.cancel(false);
                throw e;
            }
        }

        void tls(String host, int port) throws IOException {
            SSLSocket ss = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(raw, host, port, true);
            s = ss;
            ss.setSoTimeout(ms + 1000);
            ss.startHandshake();
            if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ss.getSession())) throw new SSLException("Zertifikat passt nicht");
            in = ss.getInputStream();
            out = ss.getOutputStream();
        }

        void close() {
            t.cancel(false);
            kill(raw);
            if (s != raw) try { s.close(); } catch (Exception ignored) {}
        }
    }

    // ------------------------------------------------------------ Verbinden

    private static final Pattern V4 = Pattern.compile("(25[0-5]|2[0-4]\\d|1?\\d?\\d)(\\.(25[0-5]|2[0-4]\\d|1?\\d?\\d)){3}");
    private static final ConcurrentHashMap<String, Object[]> names = new ConcurrentHashMap<>(); // Name -> {Adressen, Zeit}

    /** Namen aufloesen, aber nie laenger als ms warten (Android haengt sonst schon mal 30 s). */
    static InetAddress[] resolve(final String host, long ms) throws Exception {
        if (V4.matcher(host).matches() || host.indexOf(':') >= 0) return new InetAddress[]{InetAddress.getByName(host)};
        Object[] c = names.get(host);
        if (c != null && now() - (Long) c[1] < 60000) return (InetAddress[]) c[0];
        Future<InetAddress[]> f = io.submit(() -> InetAddress.getAllByName(host));
        try {
            InetAddress[] r = f.get(Math.max(1, ms), TimeUnit.MILLISECONDS);
            names.put(host, new Object[]{r, now()});
            return r;
        } catch (TimeoutException e) {
            throw new SocketTimeoutException("DNS");
        } catch (ExecutionException e) {
            throw e.getCause() instanceof Exception ? (Exception) e.getCause() : new UnknownHostException(host);
        }
    }

    static Socket connect(Ctx ctx, String host, int port, long ms, int family) throws Exception {
        long end = now() + Math.max(1, ms);
        List<InetAddress> as = new ArrayList<>();
        for (InetAddress a : resolve(host, ms)) if (family == 0 || (a instanceof Inet4Address) == (family == 4)) as.add(a);
        if (as.isEmpty()) throw new UnknownHostException(host);
        Exception last = null;
        for (InetAddress a : as.subList(0, Math.min(3, as.size()))) {
            long left = end - now();
            if (left <= 0) break;
            Socket s = new Socket();
            ctx.add(s);
            try {
                s.connect(new InetSocketAddress(a, port), (int) left);
                s.setTcpNoDelay(true);
                return s;
            } catch (Exception e) {
                ctx.del(s);
                kill(s);
                if (ctx.off) throw new PxErr("Abgebrochen", true);
                last = e;
            }
        }
        throw last != null ? last : new SocketTimeoutException();
    }

    /** Eine Abfrage ueber den Proxy, oder direkt, wenn p fehlt. o.to gilt fuer alles zusammen. */
    static Resp request(Ctx ctx, Px p, String url, Opt o) throws Exception {
        long t0 = now() - o.pre, end = t0 + o.to;
        URL u = new URL(url);
        boolean tls = "https".equalsIgnoreCase(u.getProtocol());
        String host = u.getHost().replace("[", "").replace("]", "");
        int port = u.getPort() > 0 ? u.getPort() : (tls ? 443 : 80);
        String path = u.getFile() == null || u.getFile().isEmpty() ? "/" : u.getFile().startsWith("/") ? u.getFile() : "/" + u.getFile();
        boolean forward = p != null && !tls && p.type.startsWith("http");
        Socket s = o.sock;
        if (s != null) ctx.add(s);
        else s = connect(ctx, p != null ? p.host : host, p != null ? p.port : port, Math.min(o.con > 0 ? o.con : Long.MAX_VALUE, end - now()), p != null ? 0 : o.family);
        Conn c = null;
        try {
            c = new Conn(s, end - now());
            if (p != null && !forward) tunnel(c.in, c.out, p, host, port, o.heard);
            if (tls) c.tls(host, port);
            StringBuilder q = new StringBuilder("GET ").append(forward ? url : path).append(" HTTP/1.1\r\nHost: ").append(u.getHost())
                    .append(u.getPort() > 0 ? ":" + port : "").append("\r\nUser-Agent: ").append(UA)
                    .append("\r\nAccept: */*\r\nAccept-Language: de-DE,de;q=0.9\r\nConnection: close\r\n");
            if (forward && !p.user.isEmpty()) q.append("Proxy-Authorization: Basic ").append(basic(p)).append("\r\n");
            c.out.write(q.append("\r\n").toString().getBytes(StandardCharsets.ISO_8859_1));
            c.out.flush();
            Resp r = readResp(new BufferedInputStream(c.in, 8192), o);
            if (c.late && !(o.count && r.bytes > 0)) throw new SocketTimeoutException();
            r.ms = now() - t0;
            return r;
        } catch (Exception e) {
            if (ctx.off) throw new PxErr("Abgebrochen", true);
            if (c != null && c.late) throw new SocketTimeoutException();
            throw e;
        } finally {
            if (c != null) c.close(); else kill(s);
            ctx.del(s);
        }
    }

    private static int must(InputStream is) throws IOException {
        int b = is.read();
        if (b < 0) throw new PxErr("Proxy hat die Verbindung geschlossen");
        return b;
    }

    static void tunnel(InputStream is, OutputStream os, Px p, String host, int port, Runnable heard) throws Exception {
        if (p.type.startsWith("http")) {
            String h = host.indexOf(':') >= 0 ? "[" + host + "]" : host;
            String q = "CONNECT " + h + ":" + port + " HTTP/1.1\r\nHost: " + h + ":" + port + "\r\nUser-Agent: " + UA + "\r\n"
                    + (p.user.isEmpty() ? "" : "Proxy-Authorization: Basic " + basic(p) + "\r\n") + "\r\n";
            os.write(q.getBytes(StandardCharsets.ISO_8859_1));
            os.flush();
            String status = readLine(is);
            if (!status.startsWith("HTTP/")) throw new PxErr("Kein HTTP-Proxy");
            if (heard != null) heard.run();
            while (!readLine(is).isEmpty()) { /* Kopfzeilen ueberspringen */ }
            int code = parseCode(status);
            if (code == 407) throw new PxErr(AUTH, true);
            if (code < 200 || code > 299) throw new PxErr("Tunnel abgelehnt (" + code + ")");
        } else if (p.type.equals("socks5")) {
            boolean auth = !p.user.isEmpty();
            os.write(auth ? new byte[]{5, 2, 0, 2} : new byte[]{5, 1, 0});
            os.flush();
            int v = is.read(), m = v < 0 ? -1 : is.read();
            if (v == -1) throw new PxErr(auth ? "Proxy hat die Verbindung geschlossen" : "Proxy hat die Verbindung geschlossen (vielleicht Anmeldung nötig)");
            if (v != 5) throw new PxErr("Kein SOCKS5-Proxy");
            if (heard != null) heard.run();
            if (m == 0xFF && !auth) throw new PxErr("SOCKS5 will Benutzername und Passwort", true);
            if (m == 2) {
                if (!auth) throw new PxErr("SOCKS5 will Benutzername und Passwort", true);
                byte[] u = p.user.getBytes(StandardCharsets.UTF_8), pw = p.pass.getBytes(StandardCharsets.UTF_8);
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                b.write(1); b.write(u.length); b.write(u, 0, u.length); b.write(pw.length); b.write(pw, 0, pw.length);
                os.write(b.toByteArray());
                os.flush();
                must(is);
                if (is.read() != 0) throw new PxErr("SOCKS5: Anmeldung abgelehnt", true);
            } else if (m != 0) {
                throw new PxErr("SOCKS5: keine passende Anmeldeart");
            }
            byte[] h = host.getBytes(StandardCharsets.US_ASCII);
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            b.write(5); b.write(1); b.write(0); b.write(3); b.write(h.length); b.write(h, 0, h.length);
            b.write(port >> 8); b.write(port & 255);
            os.write(b.toByteArray());
            os.flush();
            if (must(is) != 5) throw new PxErr("SOCKS5: falsche Antwort");
            int rep = must(is);
            must(is);
            int atyp = must(is), skip = atyp == 1 ? 4 : atyp == 4 ? 16 : atyp == 3 ? must(is) : 0;
            if (rep != 0) throw new PxErr("SOCKS5: Verbindung abgelehnt (Code " + rep + ")");
            for (int i = 0; i < skip + 2; i++) must(is);
        } else if (p.type.startsWith("socks4")) {
            byte[] u = p.user.getBytes(StandardCharsets.UTF_8), h = host.getBytes(StandardCharsets.US_ASCII);
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            // Klassisches SOCKS4 braucht eine IPv4-Adresse. Die loesen wir selbst auf,
            // weil viele SOCKS4-Proxys keine Namen (SOCKS4a) kennen.
            byte[] ip4 = null;
            try {
                for (InetAddress ia : resolve(host, 5000)) if (ia instanceof Inet4Address) { ip4 = ia.getAddress(); break; }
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
            int v = must(is), st = must(is);
            if (v != 0 || st < 0x5A || st > 0x5D) throw new PxErr("Kein SOCKS4-Proxy");
            if (heard != null) heard.run();
            if (st != 0x5A) throw new PxErr("SOCKS4: Verbindung abgelehnt (Code " + st + ")");
            for (int i = 0; i < 6; i++) must(is);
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

    static Resp readResp(InputStream is, Opt o) throws IOException {
        Resp r = new Resp();
        String status = readLine(is), line;
        if (!status.startsWith("HTTP/")) throw new PxErr("Kein HTTP in der Antwort");
        if (o.heard != null) o.heard.run();
        r.code = parseCode(status);
        while (!(line = readLine(is)).isEmpty()) {
            int i = line.indexOf(':');
            if (i > 0) r.headers.put(line.substring(0, i).trim().toLowerCase(Locale.ROOT), line.substring(i + 1).trim());
        }
        if (o.head) return r;
        long b0 = now(), limit = o.count ? 64L * 1024 * 1024 : o.body;
        Sink b = new Sink(o.count ? 0 : o.body);
        String te = String.valueOf(r.headers.get("transfer-encoding")).toLowerCase(Locale.ROOT), cl = r.headers.get("content-length");
        boolean chunked = te.contains("chunked");
        try {
            if (chunked) {
                while (b.n < limit) {
                    String sz = readLine(is).trim();
                    int semi = sz.indexOf(';'), n;
                    if (semi >= 0) sz = sz.substring(0, semi).trim();
                    try { n = sz.isEmpty() ? 0 : Integer.parseInt(sz, 16); } catch (NumberFormatException e) { n = 0; }
                    if (n <= 0) break;
                    copy(is, b, n);
                    readLine(is);
                }
            } else {
                long n = limit;
                if (cl != null) try { n = Math.min(limit, Long.parseLong(cl.trim())); } catch (NumberFormatException e) { n = 0; }
                copy(is, b, n);
            }
        } catch (IOException e) { // Tempo: was bis zum Zeitlimit ankam, zaehlt. Ohne Laengenangabe reicht auch sonst ein Teil.
            if (b.n == 0 || !(o.count || (cl == null && !chunked))) throw e;
        }
        r.bodyMs = now() - b0;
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

    // ------------------------------------------------------------ Mehrere Wege, der erste Erfolg zaehlt

    interface Job<T> { T run(Ctx c, Runnable heard) throws Exception; }

    interface Check { boolean run() throws Exception; }

    interface Ask { Resp get(Ctx c, String url, Opt o) throws Exception; }

    interface Look { boolean run(Ask ask) throws Exception; }

    /** Welche Fehlermeldung sagt am meisten? */
    static int rank(Exception e) {
        String m = String.valueOf(e.getMessage());
        if (!(e instanceof PxErr)) return e instanceof SocketTimeoutException ? 1 : 2;
        if (m.contains("Benutzername") || m.contains("Anmeldung abgelehnt") || m.startsWith("Kein Proxy, sondern")) return 5;
        if (m.contains("mit Fehler ") || m.contains("abgelehnt (")) return 4;
        return m.equals("Abgebrochen") ? 0 : 3;
    }

    /** Startet die Wege im Abstand gap (oder sofort, wenn einer scheitert). Meldet sich einer mit heard, hoeren die anderen auf. */
    static class Race<T> {
        private final Ctx parent;
        private final long gap;
        private final List<Job<T>> jobs;
        private final List<Ctx> subs = new ArrayList<>();
        private int failed;
        int known = -1;
        private boolean done, over;
        private T val;
        private Exception err;
        private ScheduledFuture<?> timer;

        Race(Ctx parent, long gap, List<Job<T>> jobs) { this.parent = parent; this.gap = gap; this.jobs = jobs; }

        T go() throws Exception {
            int k = begin();
            if (k >= 0) run(k); // der erste Weg laeuft gleich hier, das spart einen Faden
            synchronized (this) {
                while (!done && !over) wait(1000);
                if (done) return val;
                throw err != null ? err : new SocketTimeoutException();
            }
        }

        private synchronized int begin() {
            if (timer != null) timer.cancel(false);
            if (done || over || known >= 0 || subs.size() >= jobs.size()) return -1;
            subs.add(new Ctx(parent));
            if (subs.size() < jobs.size()) timer = clock.schedule(this::more, gap, TimeUnit.MILLISECONDS);
            return subs.size() - 1;
        }

        private void more() {
            final int k = begin();
            if (k < 0) return;
            try { io.execute(() -> run(k)); } catch (Throwable t) { fail(k, new IOException("Zu viele Verbindungen")); }
        }

        private void run(final int k) {
            Ctx c;
            synchronized (this) { c = subs.get(k); }
            T v = null;
            Exception e = null;
            try { v = jobs.get(k).run(c, () -> heard(k)); } catch (Exception x) { e = x; } catch (Throwable x) { e = new IOException(String.valueOf(x)); }
            c.stop();
            if (e != null) { fail(k, e); return; }
            List<Ctx> rest;
            synchronized (this) {
                if (done || over) return;
                done = true;
                val = v;
                rest = finish();
            }
            for (Ctx x : rest) x.stop();
        }

        private List<Ctx> finish() {
            if (timer != null) timer.cancel(false);
            notifyAll();
            return new ArrayList<>(subs);
        }

        private void fail(int k, Exception e) {
            List<Ctx> rest = null;
            synchronized (this) {
                if (done || over || (known >= 0 && known != k)) return;
                if (err == null || rank(e) > rank(err)) err = e;
                failed++;
                if (known == k || (e instanceof PxErr && ((PxErr) e).fin) || failed == jobs.size() || parent.off) { over = true; rest = finish(); }
                else if (failed != subs.size()) return;
            }
            if (rest == null) more(); else for (Ctx x : rest) x.stop();
        }

        private void heard(int k) {
            List<Ctx> rest = new ArrayList<>();
            synchronized (this) {
                if (known >= 0 || done || over) return;
                known = k;
                if (timer != null) timer.cancel(false);
                for (int i = 0; i < subs.size(); i++) if (i != k) rest.add(subs.get(i));
            }
            for (Ctx x : rest) x.stop();
        }
    }

    static <T> T first(Ctx parent, List<Job<T>> jobs) throws Exception { return new Race<>(parent, GAP, jobs).go(); }

    /** Hoechstens n gleichzeitig */
    static void pool(int n, final List<Check> jobs) {
        final AtomicInteger next = new AtomicInteger();
        final Runnable w = () -> {
            int i;
            while ((i = next.getAndIncrement()) < jobs.size()) try { jobs.get(i).run(); } catch (Throwable ignored) {}
        };
        List<Future<?>> fs = new ArrayList<>();
        for (int i = 1; i < Math.min(n, jobs.size()); i++) try { fs.add(io.submit(w)); } catch (Throwable ignored) {}
        w.run();
        for (Future<?> f : fs) try { f.get(); } catch (Exception ignored) {}
    }

    static String fehler(Throwable e) {
        String m = String.valueOf(e.getMessage());
        if (e instanceof PxErr) return m;
        if (e instanceof SocketTimeoutException || m.contains("ETIMEDOUT") || m.contains("timed out")) return "Zeitüberschreitung";
        if (e instanceof UnknownHostException) return "Adresse unbekannt";
        if (e instanceof NoRouteToHostException || m.contains("UNREACH") || m.contains("unreachable")) return "Nicht erreichbar";
        if (e instanceof ConnectException) return "Verbindung abgelehnt";
        if (e instanceof SSLException) return "HTTPS-Fehler";
        if (m.contains("reset") || m.contains("abort") || m.contains("Broken pipe")) return "Verbindung vom Proxy getrennt";
        if (m.contains("closed")) return "Proxy hat die Verbindung geschlossen";
        return m.length() > 80 ? m.substring(0, 80) : m;
    }

    // ------------------------------------------------------------ Antworten der Pruefdienste

    static class Geo {
        String ip = "", country = "", cc = "", city = "", isp = "", kind = "";
        boolean known;
    }

    static Geo parseGeo(Resp r) {
        if (r.code != 200) return null;
        try {
            JSONObject j = new JSONObject(r.body.trim());
            if (j.optString("query").isEmpty() || !"success".equals(j.optString("status", "success"))) return null;
            Geo g = new Geo();
            g.ip = j.optString("query"); g.country = j.optString("country"); g.cc = j.optString("countryCode");
            g.city = j.optString("city"); g.isp = j.optString("isp"); g.known = j.optBoolean("proxy", false);
            g.kind = j.optBoolean("hosting", false) ? "dc" : j.optBoolean("mobile", false) ? "mobil" : j.has("hosting") ? "privat" : "";
            return g;
        } catch (Exception e) {
            return null;
        }
    }

    private static final Pattern T_IP = Pattern.compile("^ip=([0-9a-f.:]+)\\s*$", Pattern.MULTILINE | Pattern.CASE_INSENSITIVE);
    private static final Pattern T_LOC = Pattern.compile("^loc=([A-Z]{2})\\s*$", Pattern.MULTILINE);

    static Geo parseTrace(Resp r) {
        if (r.code != 200) return null;
        Matcher m = T_IP.matcher(r.body), l = T_LOC.matcher(r.body);
        if (!m.find()) return null;
        Geo g = new Geo();
        g.ip = m.group(1);
        if (l.find() && !"XX".equals(l.group(1))) g.cc = l.group(1);
        return g;
    }

    /** Einheitliche Schreibweise, leer wenn es keine IP ist. Fragt nie das DNS. */
    static String norm(String s) {
        s = String.valueOf(s).trim().replace("[", "").replace("]", "").toLowerCase(Locale.ROOT);
        if (s.startsWith("::ffff:") && V4.matcher(s.substring(7)).matches()) return s.substring(7);
        if (V4.matcher(s).matches()) return s;
        if (s.indexOf(':') < 0 || !s.matches("[0-9a-f:]{2,39}")) return "";
        int d = s.indexOf("::");
        if (d >= 0 && s.indexOf("::", d + 1) >= 0) return "";
        List<String> a = new ArrayList<>(), b = new ArrayList<>();
        for (String x : (d < 0 ? s : s.substring(0, d)).split(":", -1)) if (!(d == 0 && x.isEmpty())) a.add(x);
        if (d >= 0) for (String x : s.substring(d + 2).split(":", -1)) if (!(x.isEmpty() && s.length() == d + 2)) b.add(x);
        int n = a.size() + b.size();
        if (d < 0 ? n != 8 : n > 7) return "";
        if (d >= 0) for (int i = n; i < 8; i++) a.add("0");
        a.addAll(b);
        StringBuilder out = new StringBuilder();
        for (String x : a) {
            if (x.isEmpty() || x.length() > 4) return "";
            out.append(out.length() > 0 ? ":" : "").append(Integer.toHexString(Integer.parseInt(x, 16)));
        }
        return out.toString();
    }

    private static final Pattern LOCAL = Pattern.compile("^(10\\.|127\\.|0\\.|192\\.168\\.|169\\.254\\.|172\\.(1[6-9]|2\\d|3[01])\\.|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.|0:0:0:0:0:0:0:[01]$|f[cd]..:|fe[89ab].:).*");

    static List<String> ipsIn(String t) {
        Set<String> out = new LinkedHashSet<>();
        for (String w : t.split("[^0-9a-fA-F:.]+")) {
            String x = norm(w.replaceAll("^\\.+|\\.+$", ""));
            if (x.isEmpty()) x = norm(w.replaceAll(":\\d+$", ""));
            if (!x.isEmpty()) out.add(x);
        }
        return new ArrayList<>(out);
    }

    private static final Pattern FWD = Pattern.compile("via|forwarded(-for)?|x-forwarded(-for)?|x-real-ip|(x-|true-)?client-ip|(x-)?proxy-connection|xroxy-connection|x-proxy-\\w+|x-originating-ip|x-remote-(ip|addr)|x-bluecoat-via|mt-proxy-id");
    private static final Pattern ENV = Pattern.compile("^\\s*(?:<[^>]*>\\s*)*([A-Z][A-Z0-9_]{2,40}) *= *(.*?)\\s*$", Pattern.MULTILINE);

    static class Judge {
        String ip = "";
        final List<String> hdr = new ArrayList<>(); // Werte der Kopfzeilen, die einen Proxy verraten
    }

    /** Was die Zielseite sieht: ihre Gegenstelle und alle Kopfzeilen, die einen Proxy verraten. */
    static Judge parseJudge(Resp r) {
        if (r.code != 200) return null;
        Judge j = new Judge();
        if (r.body.trim().startsWith("{")) {
            try {
                JSONObject o = new JSONObject(r.body), h = o.optJSONObject("headers");
                String xff = "";
                if (h != null) for (Iterator<String> it = h.keys(); it.hasNext(); ) {
                    String k = it.next(), l = k.toLowerCase(Locale.ROOT);
                    if (l.equals("x-forwarded-for")) xff = h.optString(k);
                    else if (FWD.matcher(l).matches()) j.hdr.add(h.optString(k));
                }
                List<String> xs = new ArrayList<>();
                for (String x : (xff.isEmpty() ? o.optString("origin") : xff).split(",")) if (!x.trim().isEmpty()) xs.add(x.trim());
                if (xs.isEmpty()) return null;
                j.ip = norm(xs.remove(xs.size() - 1)); // die letzte Adresse traegt der Lastverteiler der Seite selbst ein
                j.hdr.addAll(xs);
            } catch (Exception e) {
                return null;
            }
        } else {
            Matcher m = ENV.matcher(r.body);
            while (m.find()) {
                String k = m.group(1);
                if (k.equals("REMOTE_ADDR")) j.ip = norm(m.group(2));
                if (k.startsWith("HTTP_") && !m.group(2).isEmpty() && FWD.matcher(k.substring(5).replace('_', '-').toLowerCase(Locale.ROOT)).matches()) j.hdr.add(m.group(2));
            }
        }
        return j.ip.isEmpty() ? null : j;
    }

    static class Anon {
        String level = "";
        List<String> fwd = new ArrayList<>();
    }

    /** Ohne die eigene IP gibt es kein Urteil: lieber "nicht geprueft" als falsch beruhigen. */
    static Anon anonOf(Judge j, List<String> own, String exit) {
        Anon a = new Anon();
        if (own.isEmpty()) return a;
        StringBuilder all = new StringBuilder();
        for (String h : j.hdr) all.append(h).append(' ');
        List<String> seen = ipsIn(all.toString());
        String ex = norm(exit);
        boolean hit = own.contains(j.ip) || own.contains(ex);
        for (String x : seen) if (own.contains(x)) hit = true;
        a.level = hit ? "transparent" : j.hdr.isEmpty() ? "elite" : "anonym";
        if (!hit) for (String x : seen) if (!LOCAL.matcher(x).matches() && !x.equals(j.ip) && !x.equals(ex)) a.fwd.add(x);
        return a;
    }

    private static String flat(String s) { return s.replaceAll("\\s+", "").toLowerCase(Locale.ROOT); }

    static boolean certErr(Throwable e) {
        for (int i = 0; e != null && i < 8; i++, e = e.getCause()) {
            if (e instanceof java.security.cert.CertificateException || e instanceof java.security.cert.CertPathValidatorException
                    || String.valueOf(e.getMessage()).contains("Zertifikat passt nicht")) return true;
        }
        return false;
    }

    // ------------------------------------------------------------ Eigene Verbindung: Internet da? Welche IP?

    private static String ownIp(Ctx ctx, final int family, final long ms) throws Exception {
        final long end = now() + ms;
        List<Job<String>> l = new ArrayList<>();
        for (final String u : ME) l.add((c, h) -> {
            Resp r = request(c, null, u, Opt.of(end - now(), 2048).fam(family));
            Geo t = parseTrace(r);
            String ip = norm(t != null ? t.ip : r.code == 200 ? r.body : "");
            if (ip.isEmpty()) throw new PxErr("Keine IP");
            return ip;
        });
        return new Race<>(ctx, 1200, l).go();
    }

    static boolean online(Ctx ctx) {
        List<Job<Boolean>> l = new ArrayList<>();
        for (final String[] u : NET) l.add((c, h) -> {
            Resp r = request(c, null, u[0], Opt.of(5000, 200));
            if (u[1].isEmpty() ? r.code != 204 : r.code != 200 || !r.body.trim().equals(u[1])) throw new PxErr("Keine echte Antwort"); // z. B. Anmeldeseite im Hotel-WLAN
            return true;
        });
        try { return new Race<>(ctx, 1200, l).go(); } catch (Exception e) { return false; }
    }

    /** Vor dem Test: eigene IPs, Vergleichsseite und ob Zertifikate ohne Proxy stimmen. */
    static class Env {
        final List<String> ips = new CopyOnWriteArrayList<>();
        volatile String ip = "", html = "";
        volatile boolean online, tls = true;
        private volatile long at;
        private final Ctx ctx;

        Env(Ctx ctx) { this.ctx = ctx; }

        static Env load(Ctx ctx) {
            final Env e = new Env(ctx);
            pool(3, Arrays.<Check>asList(
                    () -> { try { e.own(4, 7000); } catch (Exception x) { if (certErr(x)) e.tls = false; } return true; },
                    () -> { e.own(6, 3000); return true; },
                    () -> { Resp r = request(ctx, null, HTML, Opt.of(6000, 65536)); if (r.code == 200) e.html = r.body; return true; }));
            if (e.ip.isEmpty() && !e.ips.isEmpty()) e.ip = e.ips.get(0);
            if (!e.online) e.online = ProxyCore.online(ctx);
            e.at = now();
            return e;
        }

        private void own(int family, long ms) throws Exception {
            String x = ownIp(ctx, family, ms);
            if (!ips.contains(x)) ips.add(x);
            if (family == 4) ip = x;
            online = true;
        }

        /** Nach einem Netzwechsel kann die eigene IP eine andere sein: hoechstens alle 5 s neu fragen. */
        synchronized void refresh(boolean force) {
            if (!force && now() - at < 5000) return;
            pool(2, Arrays.<Check>asList(() -> { own(4, 4000); return true; }, () -> { own(6, 4000); return true; }));
            at = now();
        }

        List<String> own(boolean v6) {
            for (String x : ips) if (x.contains(":") == v6) return ips;
            return Collections.emptyList();
        }
    }

    /** Nur auf alten Handys gesetzt, siehe OldCerts */
    static volatile SSLSocketFactory certs;

    static HttpURLConnection open(URL u) throws IOException {
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        if (certs != null && c instanceof HttpsURLConnection) ((HttpsURLConnection) c).setSSLSocketFactory(certs);
        return c;
    }

    /** Seite ohne Proxy laden; Name und Passwort duerfen im Link stehen. */
    static String fetch(String url, int to, int max) throws IOException {
        URL u = new URL(url);
        HttpURLConnection c = open(u);
        c.setConnectTimeout(to);
        c.setReadTimeout(to);
        c.setRequestProperty("User-Agent", UA);
        if (u.getUserInfo() != null) c.setRequestProperty("Authorization", "Basic " + Base64.encodeToString(java.net.URLDecoder.decode(u.getUserInfo().replace("+", "%2B"), "UTF-8").getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new PxErr("Seite antwortet mit " + code);
            Sink b = new Sink(max);
            try (InputStream is = c.getInputStream()) { copy(is, b, max); }
            return new String(b.out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    /**
     * Schnittstelle eines Anbieters: eigene Kopfzeilen, auch POST, Antwort auch bei Fehlern. Folgt keiner Weiterleitung,
     * damit der Schluessel nur bei dem Anbieter ankommt, fuer den er gedacht ist.
     */
    static JSONObject api(String url, String method, JSONObject head, String body) throws Exception {
        HttpURLConnection c = open(new URL(url));
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(20000);
        c.setReadTimeout(40000);
        c.setRequestMethod("POST".equals(method) ? "POST" : "GET");
        c.setRequestProperty("User-Agent", "FoxProxy (Android)");
        for (Iterator<String> it = head.keys(); it.hasNext(); ) { String k = it.next(); c.setRequestProperty(k, head.getString(k)); }
        try {
            if (!body.isEmpty()) {
                byte[] b = body.getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(b.length);
                try (OutputStream os = c.getOutputStream()) { os.write(b); }
            }
            int code = c.getResponseCode(), max = 8 * 1024 * 1024;
            Sink b = new Sink(max);
            try (InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream()) { if (is != null) copy(is, b, max); }
            return new JSONObject().put("status", code).put("text", new String(b.out.toByteArray(), StandardCharsets.UTF_8));
        } finally {
            c.disconnect();
        }
    }

    // ------------------------------------------------------------ Pruefung eines Proxys

    private static class Hit {
        Px p;
        Geo g;
        long ms;
        String url;
        boolean trace;
    }

    /**
     * In Gratis-Listen stehen viele Adressen grosser Webdienste (z. B. Cloudflare). Sie liefern Seiten, die dort liegen, auch so
     * aus und sehen dabei unsere eigene IP. Das ist kein Proxy. Im eigenen Netz ist dieselbe IP dagegen normal.
     */
    private static boolean direct(Geo g, List<String> own, String peer) {
        return !peer.isEmpty() && !LOCAL.matcher(peer).matches() && own.contains(norm(g.ip)) && !own.contains(peer);
    }

    /** Ueber den Proxy nach IP und Land fragen; heard meldet, sobald er in seiner Sprache antwortet. */
    private static Hit geoVia(Ctx ctx, final Px p, final List<String> own, final String peer, final long end, final long con, final Socket sock, final long pre, final Runnable heard) throws Exception {
        List<Job<Hit>> l = new ArrayList<>();
        for (int i = 0; i < 2; i++) {
            final boolean trace = i == 1;
            l.add((c, h) -> {
                Opt o = Opt.of(end - now(), 16384).con(con);
                o.heard = heard;
                if (!trace && sock != null) { o.sock = sock; o.pre = pre; o.to += pre; } // die schon offene Verbindung nutzt der erste Weg
                Hit x = new Hit();
                x.p = p; x.trace = trace; x.url = trace ? TRACE : GEO;
                Resp r = request(c, p, x.url, o);
                if (r.code == 407) throw new PxErr(AUTH, true);
                x.g = trace ? parseTrace(r) : parseGeo(r);
                if (x.g == null) throw new PxErr(r.code == 200 ? "Unbrauchbare Antwort" : "Proxy antwortet mit Fehler " + r.code);
                if (trace && direct(x.g, own, peer)) throw new PxErr("Kein Proxy, sondern ein Webserver");
                x.ms = r.ms;
                return x;
            });
        }
        return first(ctx, l);
    }

    private static final Pattern SOCKSPORT = Pattern.compile("108\\d|108\\d\\d|414[45]|4153|5678|9050|9150|1337|7497");

    /** Typ unbekannt: den wahrscheinlichsten zuerst, die anderen kurz danach dazu. Meldet sich einer, hoeren die anderen auf. */
    private static Hit detect(Ctx ctx, final Px base, final List<String> own, final String peer, final long to, final long con, final Socket sock, final long pre) throws Exception {
        if (!"auto".equals(base.type)) return geoVia(ctx, base, own, peer, now() - pre + to, con, sock, pre, null);
        String[] types = SOCKSPORT.matcher(String.valueOf(base.port)).matches() ? new String[]{"socks5", "socks4", "http"} : new String[]{"http", "socks5", "socks4"};
        List<Job<Hit>> l = new ArrayList<>();
        for (int i = 0; i < types.length; i++) {
            final Px p = base.as(types[i]);
            final boolean one = i == 0;
            l.add((c, heard) -> geoVia(c, p, own, peer, now() - (one ? pre : 0) + to, con, one ? sock : null, one ? pre : 0, heard));
        }
        Race<Hit> race = new Race<>(ctx, Math.min(1500, to / 4), l);
        try {
            return race.go();
        } catch (Exception e) {
            if (race.known < 0 && rank(e) == 3) throw new PxErr("Kein Proxy an dieser Adresse");
            throw e;
        }
    }

    private static JSONObject bad(JSONObject r, Ctx ctx, String stage, Exception e, int rounds) {
        put(r, "stage", stage);
        put(r, "error", fehler(e));
        if (rounds > 1) put(r, "rel", "0/" + rounds);
        if (ctx.off) put(r, "off", true);
        return r;
    }

    private static void put(JSONObject r, Geo g) {
        String[][] v = {{"ip", g.ip}, {"country", g.country}, {"cc", g.cc}, {"city", g.city}, {"isp", g.isp}, {"kind", g.kind}};
        for (String[] x : v) if (!x[1].isEmpty()) put(r, x[0], x[1]);
        if (g.known) put(r, "known", true);
    }

    /** Eine weitere Pruefung. any: der Proxy hat dabei ueberhaupt geantwortet */
    private static class Task {
        volatile boolean asked, any, done;
        private final Look f;
        private final Px p;

        Task(Px p, Look f) { this.p = p; this.f = f; }

        boolean run() {
            try {
                done = f.run((c, url, o) -> {
                    asked = true;
                    try {
                        Resp x = request(c, p, url, o);
                        any = true;
                        return x;
                    } catch (Exception e) {
                        if (certErr(e) || refused(e)) any = true;
                        throw e;
                    }
                });
            } catch (Throwable ignored) {}
            return done;
        }
    }

    private static boolean refused(Exception e) { return String.valueOf(e.getMessage()).startsWith("Tunnel abgelehnt"); }

    /** a: type, host, port, user, pass, timeout, rounds, anon, https, tamper, speed, sites, target */
    static JSONObject runTest(final Ctx ctx, JSONObject a, final Env env) {
        final Px base = px(a);
        final long to = Math.max(1000, a.optInt("timeout", 8000)), con = Math.min(to, Math.max(2500, to / 2)), t0 = now();
        final int rounds = Math.max(1, Math.min(10, a.optInt("rounds", 1)));
        final JSONObject r = new JSONObject();
        put(r, "ok", false);

        Socket sock;
        final Hit d;
        try { sock = connect(ctx, base.host, base.port, con, 0); } catch (Exception e) { return bad(r, ctx, "connect", e, rounds); }
        long pre = now() - t0;
        put(r, "connectMs", pre);
        ctx.del(sock);
        String peer = sock.getInetAddress() == null ? "" : norm(sock.getInetAddress().getHostAddress());
        try { d = detect(ctx, base, env.ips, peer, to, con, sock, pre); } catch (Exception e) { return bad(r, ctx, "proxy", e, rounds); }
        final Px p = d.p;
        put(r, "ok", true);
        put(r, "type", p.type);
        put(r, d.g);

        // Alles Weitere gleichzeitig, aber hoechstens drei auf einmal: mehr erlauben viele Proxys nicht
        final long[] lim = {Math.min(to, Math.max(4000, d.ms * 5 + 2000))};
        final boolean v6 = base.host.indexOf(':') >= 0;
        final long[] sum = {d.ms, 1};
        List<Task> jobs = new ArrayList<>(); // jede liefert true, wenn ihr Ergebnis feststeht
        if (a.optBoolean("https", true)) jobs.add(new Task(p, ask -> {
            final long end = now() + lim[0];
            List<Job<Boolean>> l = new ArrayList<>();
            for (final String u : TLS) l.add((c, h) -> { Resp x = ask.get(c, u, Opt.of(end - now(), 2048).con(con)); if (x.code != 200) throw new PxErr("Antwort " + x.code); return true; });
            try {
                first(ctx, l);
                put(r, "https", true);
                put(r, "cert", "ok");
                return true;
            } catch (Exception e) {
                if (certErr(e) && env.tls) put(r, "cert", "bad");
                if (e instanceof SocketTimeoutException) return false; // keine Antwort ist kein Nein
                put(r, "https", false);
                return certErr(e) || refused(e);
            }
        }));
        if (a.optBoolean("anon", true)) jobs.add(new Task(p, ask -> {
            Judge j = new Judge(); // SOCKS fasst Kopfzeilen nicht an, und wer schon die eigene IP zeigt, ist durchschaut
            j.ip = norm(r.optString("ip"));
            if (!p.type.startsWith("socks") && !env.ips.contains(j.ip)) {
                final long end = now() + lim[0];
                List<Job<Judge>> l = new ArrayList<>();
                for (final String u : JUDGE) l.add((c, h) -> { Judge x = parseJudge(ask.get(c, u, Opt.of(end - now(), 65536).con(con))); if (x == null) throw new PxErr("Unbrauchbare Antwort"); return x; });
                j = first(ctx, l);
            }
            Anon v = anonOf(j, env.own(v6), r.optString("ip"));
            if (v.level.isEmpty() || !v.fwd.isEmpty()) { env.refresh(false); v = anonOf(j, env.own(v6), r.optString("ip")); }
            if (v.level.isEmpty()) put(r, "anonWhy", "ip"); else put(r, "anon", v.level);
            if (!v.fwd.isEmpty()) {
                StringBuilder s = new StringBuilder();
                for (int i = 0; i < v.fwd.size() && i < 3; i++) s.append(i > 0 ? ", " : "").append(v.fwd.get(i));
                put(r, "fwd", s.toString());
            }
            return true;
        }));
        if (a.optBoolean("tamper", false) && !env.html.isEmpty()) jobs.add(new Task(p, ask -> {
            Resp h = ask.get(ctx, HTML, Opt.of(lim[0], 65536).con(con));
            if (h.code != 200) return false;
            put(r, "html", flat(h.body).equals(flat(env.html)) ? "ok" : "bad");
            return true;
        }));
        if (d.trace) jobs.add(new Task(p, ask -> { // Anbieter und Art nachreichen
            Geo g = parseGeo(ask.get(ctx, GEO, Opt.of(lim[0], 16384).con(con)));
            if (g != null) put(r, g);
            return g != null;
        }));
        if (rounds > 1) jobs.add(new Task(p, ask -> {
            for (int i = 1; i < rounds && !ctx.off; i++) {
                try {
                    Resp x = ask.get(ctx, d.url, Opt.of(to, 16384).con(con));
                    if ((d.trace ? parseTrace(x) : parseGeo(x)) != null) synchronized (sum) { sum[0] += x.ms; sum[1]++; }
                } catch (Exception ignored) {}
            }
            return true;
        }));
        JSONArray sites = a.optJSONArray("sites");
        final JSONObject[] so = new JSONObject[sites == null ? 0 : sites.length()];
        for (int i = 0; i < so.length; i++) {
            final int k = i;
            final JSONObject s = sites.optJSONObject(i);
            if (s != null) jobs.add(new Task(p, ask -> { JSONObject o = site(ask, ctx, s.optString("url"), to, con); put(o, "name", s.optString("name")); so[k] = o; return !o.has("error"); }));
        }
        final String target = a.optString("target", "");
        if (target.startsWith("http")) jobs.add(new Task(p, ask -> { JSONObject t = site(ask, ctx, target, to, con); put(r, "target", t); return !t.has("error"); }));

        List<Check> all = new ArrayList<>();
        for (final Task t : jobs) all.add(t::run);
        pool(3, all);
        lim[0] = Math.min(lim[0], 5000);
        for (Task t : jobs) { // was offen blieb, nochmal: diesmal allein
            if (t.done || !t.asked) continue;
            if (ctx.off || now() - t0 > to * 2) break;
            t.run();
            boolean mute = true;
            for (Task q : jobs) if (q.any) mute = false;
            if (mute) break;
        }
        int asked = 0, got = 0;
        for (Task t : jobs) { if (t.asked) asked++; if (t.any) got++; }
        if (asked > 0) {
            put(r, "asked", asked);
            put(r, "got", got);
            if (got == 0) put(r, "weak", true); // hat einmal geantwortet und dann nie wieder
        }
        if (so.length > 0) {
            JSONArray o = new JSONArray();
            for (JSONObject s : so) if (s != null) o.put(s);
            put(r, "sites", o);
        }
        put(r, "ms", Math.round((double) sum[0] / sum[1]));
        if (rounds > 1) {
            put(r, "rel", sum[1] + "/" + rounds);
            put(r, "relOk", sum[1]);
            put(r, "relN", rounds);
        }
        // Tempo zuletzt und allein, sonst misst man die anderen Abfragen mit
        if (a.optBoolean("speed", false) && !ctx.off) put(r, "speed", speed(ctx, p, 1000000, !r.optBoolean("https", true)));
        if (ctx.off) put(r, "off", true);
        return r;
    }

    private static JSONObject site(Ask ask, Ctx ctx, String url, long to, long con) {
        JSONObject o = new JSONObject();
        try {
            Resp x = ask.get(ctx, url, Opt.of(to, 0).con(con).head());
            put(o, "code", x.code);
            put(o, "ms", x.ms);
            put(o, "ok", x.code >= 200 && x.code < 400);
        } catch (Exception e) {
            put(o, "code", 0);
            put(o, "ok", false);
            put(o, "error", fehler(e));
        }
        return o;
    }

    /** Laedt hoechstens 10 s lang. Auch ein langsamer Proxy bekommt so einen Wert. */
    static JSONObject speed(Ctx ctx, Px p, int bytes, boolean plain) {
        JSONObject o = new JSONObject();
        Exception last = null;
        for (int i = plain ? 1 : 0; i < SPEED.length && !ctx.off; i++) {
            try {
                Opt q = Opt.of(10000, 0);
                q.count = true;
                Resp r = request(ctx, p, SPEED[i] + bytes, q);
                if (r.code != 200 || r.bytes < 8192) { last = new PxErr(r.code != 200 ? "Testdatei nicht bekommen (" + r.code + ")" : "Zu langsam zum Messen"); continue; }
                long ms = Math.max(1, r.bodyMs);
                put(o, "ok", true);
                put(o, "bytes", r.bytes);
                put(o, "ms", ms);
                put(o, "kbs", Math.max(1, Math.round(r.bytes / 1024.0 / (ms / 1000.0))));
                return o;
            } catch (Exception e) {
                last = e;
            }
        }
        put(o, "ok", false);
        put(o, "error", last != null ? fehler(last) : "Fehler");
        return o;
    }
}
