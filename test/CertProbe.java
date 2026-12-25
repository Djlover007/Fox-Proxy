package de.foxproxy.app;

import java.io.*;
import java.net.*;
import java.security.cert.*;
import javax.net.ssl.*;

/**
 * Prueft OldCerts ohne App, in normalem Java und auf einem echten Android:
 * CLASSPATH=certs.jar app_process /system/bin de.foxproxy.app.CertProbe Ordner Rechner
 * Im Ordner: gut.pem (Testwelt, Port 8243), name.pem (gilt nur fuer example.org, Port 8603), isrg-root-x1.pem
 */
public class CertProbe {
    static String get(String url, SSLSocketFactory f) {
        try {
            HttpsURLConnection c = (HttpsURLConnection) new URL(url).openConnection();
            if (f != null) c.setSSLSocketFactory(f);
            c.setConnectTimeout(20000); c.setReadTimeout(20000); c.setRequestProperty("User-Agent", "FoxProxy");
            int code = c.getResponseCode(); String host = c.getURL().getHost(); c.disconnect(); return code + " " + host;
        } catch (Exception e) { return e.getClass().getSimpleName() + ": " + String.valueOf(e.getMessage()).split("\n")[0]; }
    }
    static void t(String n, boolean ok, String x) { System.out.println((ok ? "ok    " : "FEHLT ") + n + "  | " + x); }
    /** Wirklich wegen des Zertifikats abgelehnt, nicht nur Zeit abgelaufen */
    static boolean nein(String r) { return r.startsWith("SSLHandshakeException") || r.startsWith("SSLPeerUnverifiedException"); }
    static InputStream f(String p) throws IOException { return new FileInputStream(p); }

    public static void main(String[] a) throws Exception {
        String d = a[0] + "/", welt = "https://" + a[1] + ":8243/trace", falsch = "https://" + a[1] + ":8603/", apk = "https://github.com/Djlover007/Fox-Proxy/releases/latest/download/FoxProxy.apk";
        SSLSocketFactory gut = OldCerts.with(f(d + "gut.pem")), name = OldCerts.with(f(d + "name.pem")), x1 = OldCerts.with(f(d + "isrg-root-x1.pem"));
        String r = get(welt, null); t("Geraet kennt die Stelle nicht: abgelehnt", nein(r), r);
        r = get(welt, gut); t("Stelle ist mitgegeben: klappt", r.startsWith("200"), r);
        r = get(welt, x1); t("Weder Geraet noch mitgegebenes Zertifikat kennen sie: abgelehnt", nein(r), r);
        r = get(falsch, name); t("Zertifikat bekannt, gilt aber fuer eine andere Seite: abgelehnt", nein(r), r);
        r = get(apk, null); t("Neueste APK bei GitHub, normal", r.startsWith("200"), r);
        r = get(apk, x1); t("Neueste APK bei GitHub, mit OldCerts", r.startsWith("200"), r);
        r = get(apk, gut); t("Neueste APK bei GitHub, Zertifikate des Geraets gelten weiter", r.startsWith("200"), r);
        // Wie auf Android 7.0: Fuer den Download-Rechner von GitHub zaehlt allein das mitgegebene Zertifikat
        final X509Certificate[][] kette = { null };
        SSLContext c = SSLContext.getInstance("TLS");
        c.init(null, new TrustManager[] { new X509TrustManager() {
            public void checkClientTrusted(X509Certificate[] x, String t) {}
            public void checkServerTrusted(X509Certificate[] x, String t) { kette[0] = x; }
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        } }, null);
        HttpsURLConnection h = (HttpsURLConnection) new URL("https://release-assets.githubusercontent.com/").openConnection(); h.setSSLSocketFactory(c.getSocketFactory()); h.getResponseCode();
        String von = kette[0].length + " Zertifikate, zuletzt von " + kette[0][kette[0].length - 1].getIssuerX500Principal().getName();
        X509TrustManager nur = OldCerts.manager(OldCerts.store(f(d + "isrg-root-x1.pem"))), andere = OldCerts.manager(OldCerts.store(f(d + "gut.pem")));
        try { nur.checkServerTrusted(kette[0], "ECDHE_RSA"); t("Allein mit ISRG Root X1 gilt GitHubs Download-Rechner als echt", true, von); } catch (CertificateException e) { t("Allein mit ISRG Root X1 gilt GitHubs Download-Rechner als echt", false, von + " " + e.getMessage()); }
        try { andere.checkServerTrusted(kette[0], "ECDHE_RSA"); t("Gegenprobe: ohne ISRG Root X1 nicht", false, ""); } catch (CertificateException e) { t("Gegenprobe: ohne ISRG Root X1 nicht", true, String.valueOf(e.getMessage())); }
        System.exit(0);
    }
}
