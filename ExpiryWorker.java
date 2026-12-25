package de.foxproxy.app;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Erinnert an ablaufende Proxys: 7 Tage, 3 Tage und 1 Tag vorher sowie nach Ablauf. */
public class ExpiryWorker extends Worker {
    public ExpiryWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        SharedPreferences sp = c.getSharedPreferences(ProxyWorker.PREFS, Context.MODE_PRIVATE);
        try {
            JSONArray list = ProxyWorker.config(c).optJSONArray("exp");
            if (list == null) return Result.success();
            // Reine Kalendertage vergleichen (UTC), damit die Zeitumstellung nicht stoert
            SimpleDateFormat day = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
            String today = day.format(new Date());
            SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
            utc.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONObject told = new JSONObject(sp.getString("told", "{}"));
            for (int i = 0; i < list.length(); i++) {
                JSONObject x = list.getJSONObject(i);
                long d = (utc.parse(x.getString("exp")).getTime() - utc.parse(today).getTime()) / 86400000L;
                String step = d < 0 ? "over" : d <= 1 ? "d1" : d <= 3 ? "d3" : d <= 7 ? "d7" : "";
                String k = x.optString("key") + "|" + x.optString("exp");
                if (step.isEmpty() || step.equals(told.optString(k))) continue;
                told.put(k, step);
                String note = x.optString("note", "");
                String who = x.optBoolean("many") ? "Proxys laufen " : "Proxy läuft ";
                ProxyWorker.show(c, 5000 + i, d < 0 ? (x.optBoolean("many") ? "Proxys abgelaufen" : "Proxy abgelaufen") : who + (d == 0 ? "heute ab" : d == 1 ? "morgen ab" : "in " + d + " Tagen ab"),
                        x.optString("name") + (note.isEmpty() ? "" : " · " + note));
            }
            sp.edit().putString("told", told.toString()).apply();
        } catch (Exception ignored) {}
        return Result.success();
    }
}
