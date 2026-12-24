package de.foxproxy.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Verschluesselt Zugangsdaten (AES-GCM). Der Datenschluessel ist mit einem Schluessel
 * aus dem Android-Keystore verpackt, der das Geraet nie verlaesst.
 */
public class SecretBox {
    private static final String ALIAS = "fox_proxy_key";
    private static final String PREFS = "fox_sec";
    private static SecretKey dataKey;

    private static synchronized SecretKey key(Context c) throws Exception {
        if (dataKey != null) return dataKey;
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey master = (SecretKey) ks.getKey(ALIAS, null);
        SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String wrapped = sp.getString("dk", "");
        if (master != null && !wrapped.isEmpty()) {
            try {
                dataKey = new SecretKeySpec(crypt(false, master, Base64.decode(wrapped, Base64.NO_WRAP)), "AES");
                return dataKey;
            } catch (javax.crypto.AEADBadTagException e) {
                master = null; // z. B. Sicherung von einem anderen Handy: neu anfangen
            }
        }
        if (master == null) {
            KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
            master = g.generateKey();
        }
        KeyGenerator g = KeyGenerator.getInstance("AES");
        g.init(256);
        SecretKey dk = g.generateKey();
        if (!sp.edit().putString("dk", Base64.encodeToString(crypt(true, master, dk.getEncoded()), Base64.NO_WRAP)).commit())
            throw new IOException("Schlüssel ließ sich nicht speichern");
        dataKey = dk;
        return dk;
    }

    /** Ergebnis bzw. Eingabe: 12 Byte IV, dann Daten. */
    private static byte[] crypt(boolean enc, SecretKey k, byte[] in) throws Exception {
        Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
        if (!enc) {
            ci.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, in, 0, 12));
            return ci.doFinal(in, 12, in.length - 12);
        }
        ci.init(Cipher.ENCRYPT_MODE, k);
        byte[] iv = ci.getIV(), body = ci.doFinal(in);
        byte[] out = Arrays.copyOf(iv, 12 + body.length);
        System.arraycopy(body, 0, out, 12, body.length);
        return out;
    }

    private static File file(Context c, String key) {
        return new File(c.getFilesDir(), "sec_" + key.replaceAll("[^A-Za-z0-9-]", "") + ".bin");
    }

    static boolean has(Context c, String key) {
        return file(c, key).exists();
    }

    static synchronized void put(Context c, String key, String value) throws Exception {
        byte[] data = crypt(true, key(c), value.getBytes(StandardCharsets.UTF_8));
        File f = file(c, key), tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream o = new FileOutputStream(tmp)) {
            o.write(data);
            o.getFD().sync();
        }
        if (!tmp.renameTo(f)) throw new IOException("Speichern nicht möglich");
    }

    static synchronized String get(Context c, String key) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        try (InputStream is = new FileInputStream(file(c, key))) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
        }
        return new String(crypt(false, key(c), b.toByteArray()), StandardCharsets.UTF_8);
    }

    static synchronized void delete(Context c, String key) {
        file(c, key).delete();
    }

    /** Unlesbare Datei beiseitelegen statt ueberschreiben. */
    static void setAside(Context c, String key) {
        File f = file(c, key);
        f.renameTo(new File(f.getPath() + ".bad"));
    }
}
