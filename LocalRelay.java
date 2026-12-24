package de.foxproxy.app;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Zwischenstation auf 127.0.0.1 fuer den Proxy-Browser: nimmt HTTP-Proxy-Anfragen ohne
 * Passwort an und leitet sie ueber einen Proxy mit Anmeldung (z. B. SOCKS5) weiter.
 */
public class LocalRelay {
    private final ProxyCore.Px p;
    private final ServerSocket srv;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Set<Socket> socks = Collections.newSetFromMap(new ConcurrentHashMap<Socket, Boolean>());

    LocalRelay(ProxyCore.Px p) throws IOException {
        this.p = p;
        srv = new ServerSocket(0, 100, InetAddress.getByName("127.0.0.1"));
        pool.execute(() -> {
            while (!srv.isClosed()) {
                try {
                    final Socket c = srv.accept();
                    socks.add(c);
                    pool.execute(() -> serve(c));
                } catch (Exception e) {
                    if (srv.isClosed()) return;
                }
            }
        });
    }

    int port() { return srv.getLocalPort(); }

    void stop() {
        try { srv.close(); } catch (Exception ignored) {}
        for (Socket s : socks) close(s);
        pool.shutdownNow();
    }

    private void close(Socket s) {
        if (s == null) return;
        socks.remove(s);
        try { s.close(); } catch (Exception ignored) {}
    }

    private void serve(Socket c) {
        Socket up = null;
        boolean answered = false;
        try {
            c.setSoTimeout(30000);
            InputStream in = c.getInputStream();
            OutputStream out = c.getOutputStream();
            String[] rq = ProxyCore.readLine(in).split(" ");
            List<String> head = new ArrayList<>();
            String l;
            while (!(l = ProxyCore.readLine(in)).isEmpty()) {
                String k = l.toLowerCase(Locale.ROOT);
                if (!k.startsWith("proxy-connection:") && !k.startsWith("connection:") && !k.startsWith("keep-alive:")
                        && !k.startsWith("proxy-authorization:")) head.add(l);
            }
            if (rq.length < 2) throw new IOException("Ungültige Anfrage");
            boolean connect = "CONNECT".equals(rq[0]);
            String host, path = "";
            int port;
            if (connect) {
                int i = rq[1].lastIndexOf(':');
                host = rq[1].substring(0, i);
                port = Integer.parseInt(rq[1].substring(i + 1));
            } else {
                URL u = new URL(rq[1]);
                host = u.getHost();
                port = u.getPort() > 0 ? u.getPort() : 80;
                path = u.getFile().isEmpty() ? "/" : u.getFile();
            }
            host = host.replace("[", "").replace("]", "");
            up = new Socket();
            socks.add(up);
            up.connect(new InetSocketAddress(ProxyCore.resolve(p.host, 15000)[0], p.port), 15000);
            up.setSoTimeout(20000);
            up.setTcpNoDelay(true);
            boolean forward = !connect && p.type.startsWith("http"); // einfache Seiten reicht ein HTTP-Proxy ohne Tunnel weiter
            if (!forward) ProxyCore.tunnel(up.getInputStream(), up.getOutputStream(), p, host, port, null);
            up.setSoTimeout(0);
            c.setSoTimeout(0);
            answered = true;
            if (connect) {
                out.write("HTTP/1.1 200 Connection established\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
                out.flush();
            } else {
                StringBuilder q = new StringBuilder(rq[0] + " " + (forward ? rq[1] : path) + " HTTP/1.1\r\n");
                if (forward && !p.user.isEmpty()) q.append("Proxy-Authorization: Basic ").append(ProxyCore.basic(p)).append("\r\n");
                for (String h : head) q.append(h).append("\r\n");
                q.append("Connection: close\r\n\r\n");
                up.getOutputStream().write(q.toString().getBytes(StandardCharsets.ISO_8859_1));
            }
            final Socket u2 = up;
            pool.execute(() -> pipe(c, u2));
            pipe(u2, c);
            close(up);
            close(c);
        } catch (Exception e) {
            if (!answered) {
                try {
                    byte[] b = ("Fox Proxy: " + ProxyCore.fehler(e)).getBytes(StandardCharsets.UTF_8);
                    OutputStream o = c.getOutputStream();
                    o.write(("HTTP/1.1 502 Fox Proxy\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: " + b.length
                            + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                    o.write(b);
                    o.flush();
                } catch (Exception ignored) {}
            }
            close(up);
            close(c);
        }
    }

    private void pipe(Socket a, Socket b) {
        byte[] buf = new byte[16384];
        int n;
        try {
            InputStream is = a.getInputStream();
            OutputStream os = b.getOutputStream();
            while ((n = is.read(buf)) > 0) {
                os.write(buf, 0, n);
                os.flush();
            }
            b.shutdownOutput(); // Gegenrichtung darf noch zu Ende laufen
            return;
        } catch (Exception ignored) {}
        close(a);
        close(b);
    }
}
