package de.foxproxy.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Prueft die gemerkten Proxys im Hintergrund und meldet sich,
 * wenn einer ausfaellt oder wieder geht.
 */
public class ProxyWorker extends Worker {

    static final String PREFS = "fox_watch";
    static final String CHANNEL = "fox_watch";

    public ProxyWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            JSONObject cfg = config(c);
            JSONArray list = cfg.optJSONArray("list");
            if (list == null || list.length() == 0) return Result.success();
            final int to = cfg.optInt("timeout", 10000);
            JSONObject res = new JSONObject(sp.getString("res", "{}"));

            ExecutorService pool = Executors.newFixedThreadPool(Math.min(10, list.length()));
            List<Future<JSONObject>> fs = new ArrayList<>();
            for (int i = 0; i < list.length(); i++) {
                final JSONObject px = list.getJSONObject(i);
                fs.add(pool.submit(() -> {
                    JSONObject a = new JSONObject(px.toString());
                    a.put("timeout", to);
                    a.put("anon", false);
                    a.put("https", false);
                    try {
                        return ProxyCore.runTest(a, ProxyCore.gen);
                    } catch (Exception e) {
                        JSONObject o = new JSONObject();
                        o.put("ok", false);
                        o.put("error", ProxyCore.fehler(e));
                        return o;
                    }
                }));
            }
            List<String> down = new ArrayList<>(), up = new ArrayList<>();
            long now = System.currentTimeMillis();
            for (int i = 0; i < fs.size(); i++) {
                JSONObject px = list.getJSONObject(i);
                String key = px.optString("key");
                JSONObject r;
                try { r = fs.get(i).get(to * 4L + 20000, TimeUnit.MILLISECONDS); } catch (Exception e) {
                    r = new JSONObject();
                    r.put("ok", false);
                    r.put("error", "Zeitüberschreitung");
                }
                JSONObject prev = res.optJSONObject(key);
                boolean wasOk = prev != null ? prev.optBoolean("ok", true) : px.optBoolean("lastOk", true);
                boolean ok = r.optBoolean("ok", false);
                String name = px.optString("host") + ":" + px.optInt("port");
                if (wasOk && !ok) down.add(name);
                if (!wasOk && ok) up.add(name);
                r.put("t", now);
                // Verlauf fuer die Kurve in der App
                JSONArray hist = prev != null && prev.optJSONArray("hist") != null ? prev.optJSONArray("hist") : new JSONArray();
                JSONObject h = new JSONObject();
                h.put("t", now);
                h.put("ok", ok);
                h.put("ms", r.optLong("ms", 0));
                hist.put(h);
                while (hist.length() > 30) hist.remove(0);
                r.put("hist", hist);
                res.put(key, r);
            }
            pool.shutdownNow();
            sp.edit().putString("res", res.toString()).putLong("last", now).apply();
            if (cfg.optBoolean("notify", true) && (!down.isEmpty() || !up.isEmpty())) notifyUser(c, down, up);
        } catch (Exception e) {
            return Result.retry();
        }
        return Result.success();
    }

    /** Einstellungen des Waechters, verschluesselt; alte Fassung lag offen in den Prefs. */
    static JSONObject config(Context c) throws Exception {
        if (SecretBox.has(c, "watch")) return new JSONObject(SecretBox.get(c, "watch"));
        return new JSONObject(c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("cfg", "{}"));
    }

    private static String join(List<String> l) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < l.size() && i < 4; i++) sb.append(i > 0 ? ", " : "").append(l.get(i));
        if (l.size() > 4) sb.append(" und ").append(l.size() - 4).append(" weitere");
        return sb.toString();
    }

    static void notifyUser(Context c, List<String> down, List<String> up) {
        String title, text;
        if (!down.isEmpty()) {
            title = down.size() == 1 ? "Ein gemerkter Proxy geht nicht mehr" : down.size() + " gemerkte Proxys gehen nicht mehr";
            text = join(down) + (up.isEmpty() ? "" : " · Wieder da: " + join(up));
        } else {
            title = up.size() == 1 ? "Ein Proxy geht wieder" : up.size() + " Proxys gehen wieder";
            text = join(up);
        }
        show(c, 4711, title, text);
    }

    static void show(Context c, int id, String title, String text) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "Proxy-Wächter", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("Meldet Ausfälle und ablaufende Proxys");
                c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
            }
            Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
            PendingIntent pi = open == null ? null : PendingIntent.getActivity(c, 7, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
            NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                    .setSmallIcon(c.getApplicationInfo().icon)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                    .setAutoCancel(true);
            if (pi != null) b.setContentIntent(pi);
            NotificationManagerCompat.from(c).notify(id, b.build());
        } catch (SecurityException ignored) {
            // Keine Erlaubnis fuer Mitteilungen
        }
    }
}
