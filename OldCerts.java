package de.foxproxy.app;

import java.io.InputStream;
import java.security.KeyStore;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/**
 * Handys vor Android 7.1.1 kennen die Zertifikatsstelle von Let's Encrypt (ISRG Root X1) nicht. GitHub liefert seine Dateien
 * aber damit aus, dort liesse sich also kein Update laden. Fuer diese Handys gilt zusaetzlich zu den eigenen Zertifikaten
 * genau dieses eine (isrg-root-x1.pem). Alles andere bleibt streng geprueft, auch der Name der Seite.
 */
final class OldCerts {

    private OldCerts() {}

    static SSLSocketFactory with(InputStream pem) throws Exception {
        final X509TrustManager phone = manager(null), extra = manager(store(pem));
        SSLContext c = SSLContext.getInstance("TLS");
        c.init(null, new TrustManager[] { new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException { phone.checkClientTrusted(chain, type); }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                try { phone.checkServerTrusted(chain, type); } catch (CertificateException e) { extra.checkServerTrusted(chain, type); }
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() { return phone.getAcceptedIssuers(); }
        } }, null);
        return c.getSocketFactory();
    }

    static KeyStore store(InputStream pem) throws Exception {
        KeyStore ks = KeyStore.getInstance(KeyStore.getDefaultType());
        ks.load(null, null);
        ks.setCertificateEntry("isrg-root-x1", CertificateFactory.getInstance("X.509").generateCertificate(pem));
        return ks;
    }

    /** null: die Zertifikate des Handys */
    static X509TrustManager manager(KeyStore ks) throws Exception {
        TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        f.init(ks);
        for (TrustManager m : f.getTrustManagers()) if (m instanceof X509TrustManager) return (X509TrustManager) m;
        throw new IllegalStateException("keine Zertifikatspruefung");
    }
}
