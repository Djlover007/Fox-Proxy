package de.foxproxy.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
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
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Waechter: prueft die gemerkten Proxys im Hintergrund und meldet sich, wenn einer ausfaellt oder wieder geht.
 * Gemeldet wird nur, was sicher ist. Gegenstueck zu windows/watcher.js.
 */
public class ProxyWorker extends Worker {

    static final String PREFS = "fox_watch";
    static final String CHANNEL = "fox_watch";
    static long PAUSE = 15000;

    private final ProxyCore.Ctx ctx = new ProxyCore.Ctx(null);

    public ProxyWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    @Override
    public void onStopped() { // z. B. WLAN weg: Abgebrochenes zaehlt nicht
        ProxyCore.io.execute(ctx::stop);
    }

    static class Out {
        boolean offline;
        final Map<String, JSONObject> res = new ConcurrentHashMap<>();
        final List<String> down = new ArrayList<>(), up = new ArrayList<>();
    }

    private static void round(final ProxyCore.Ctx ctx, List<JSONObject> items, final int to, final ProxyCore.Env env, final Out o) {
        List<ProxyCore.Check> jobs = new ArrayList<>();
        for (final JSONObject x : items) jobs.add(() -> {
            JSONObject a = new JSONObject(x.toString()).put("timeout", to).put("anon", false).put("https", false);
            JSONObject r = ProxyCore.runTest(ctx, a, env);
            if (!r.has("off")) o.res.put(x.optString("key"), r.put("t", System.currentTimeMillis()));
            return true;
        });
        ProxyCore.pool(20, jobs);
    }

    private static List<JSONObject> dead(List<JSONObject> items, Out o) {
        List<JSONObject> l = new ArrayList<>();
        for (JSONObject x : items) { JSONObject r = o.res.get(x.optString("key")); if (r == null || !r.optBoolean("ok")) l.add(x); }
        return l;
    }

    static Out check(ProxyCore.Ctx ctx, JSONArray list, int to, JSONObject prev, JSONArray abos) throws Exception {
        Out o = new Out();
        ProxyCore.Env env = ProxyCore.Env.load(ctx);
        if (!env.online) { o.offline = true; return o; }
        List<JSONObject> all = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) if (list.optJSONObject(i) != null) all.add(list.optJSONObject(i));
        round(ctx, all, to, env, o);
        List<JSONObject> bad = dead(all, o);
        if (!bad.isEmpty()) { // Ausfall erst glauben, wenn auch der zweite Versuch scheitert und das eigene Internet da ist
            Thread.sleep(PAUSE);
            if (ProxyCore.online(ctx)) {
                round(ctx, bad, to, env, o);
                bad = dead(bad, o);
                o.offline = !bad.isEmpty() && !ProxyCore.online(ctx);
            } else {
                o.offline = true;
            }
            if (o.offline) for (JSONObject x : bad) o.res.remove(x.optString("key"));
        }
        Map<String, String> lists = new ConcurrentHashMap<>();
        for (JSONObject x : all) {
            String key = x.optString("key"), name = x.optString("host") + ":" + x.optInt("port") + x.optString("tag");
            JSONObject r = o.res.get(key), p = prev.optJSONObject(key);
            if (r == null) continue;
            boolean ok = r.optBoolean("ok"), known = true, was;
            if (p != null && p.optLong("t") >= x.optLong("lastT")) was = p.optBoolean("ok", true);
            else { known = x.has("lastOk"); was = x.optBoolean("lastOk"); }
            if (!known || ok == was || x.optBoolean("quiet")) continue;
            if (ok) { o.up.add(name); continue; }
            String url = "", abo = x.optString("abo");
            for (int i = 0; abos != null && i < abos.length(); i++) if (!abo.isEmpty() && abo.equals(abos.getJSONObject(i).optString("id"))) url = abos.getJSONObject(i).optString("url");
            if (!url.isEmpty()) { // Anbieter hat den Proxy ausgetauscht: kein Grund fuer Alarm
                if (!lists.containsKey(abo)) {
                    String t = "";
                    try { t = ProxyCore.fetch(url, 20000, 8 * 1024 * 1024); } catch (Exception ignored) {}
                    lists.put(abo, t);
                }
                if (lists.get(abo).length() > 6 && !lists.get(abo).contains(x.optString("host"))) { r.put("gone", true); continue; }
            }
            o.down.add(name);
        }
        return o;
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean hand = getInputData().getBoolean("hand", false);
        try {
            JSONObject cfg = config(c);
            JSONArray list = cfg.optJSONArray("list");
            if (list == null || list.length() == 0) return Result.success();
            JSONObject res = new JSONObject(sp.getString("res", "{}"));
            Out o = check(ctx, list, cfg.optInt("timeout", 10000), res, cfg.optJSONArray("abos"));
            if (ctx.off) return Result.retry();
            Set<String> keys = new HashSet<>();
            for (int i = 0; i < list.length(); i++) {
                String key = list.getJSONObject(i).optString("key");
                keys.add(key);
                JSONObject r = o.res.get(key), prev = res.optJSONObject(key);
                if (r == null) continue;
                // Verlauf fuer die Kurve in der App
                JSONArray hist = prev != null && prev.optJSONArray("hist") != null ? prev.optJSONArray("hist") : new JSONArray();
                hist.put(new JSONObject().put("t", r.optLong("t")).put("ok", r.optBoolean("ok")).put("ms", r.optLong("ms", 0)));
                while (hist.length() > 30) hist.remove(0);
                res.put(key, r.put("hist", hist));
            }
            for (Iterator<String> it = res.keys(); it.hasNext(); ) if (!keys.contains(it.next())) it.remove();
            SharedPreferences.Editor ed = sp.edit().putString("res", res.toString());
            if (!o.offline) ed.putLong("last", System.currentTimeMillis());
            ed.apply();
            if (cfg.optBoolean("notify", true) && (!o.down.isEmpty() || !o.up.isEmpty())) notifyUser(c, o.down, o.up);
            ProxyPlugin.watchDone(o.offline);
            if (o.offline && !hand) return Result.retry(); // spaeter nochmal, wenn wieder Internet da ist
        } catch (InterruptedException e) {
            return Result.retry();
        } catch (Exception e) {
            return hand ? Result.failure() : Result.retry();
        } finally {
            ctx.stop();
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
            NotificationManagerCompat.from(c).notify(id, new NotificationCompat.Builder(c, CHANNEL)
                    .setSmallIcon(R.drawable.ic_fox)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                    .setContentIntent(TestService.openApp(c))
                    .setAutoCancel(true).build());
        } catch (SecurityException ignored) {
            // Keine Erlaubnis fuer Mitteilungen
        }
    }
}
