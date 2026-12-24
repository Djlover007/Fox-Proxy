package de.foxproxy.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import java.text.NumberFormat;
import java.util.Locale;

/** Haelt einen laufenden Test bei ausgeschaltetem Bildschirm am Leben (Vordergrund-Dienst mit Fortschritt). */
public class TestService extends Service {

    private static final String CH_RUN = "fox_test_run", CH_DONE = "fox_test_done", ACT_STOP = "fox.test.STOP";
    private static final int NOTI = 4300, NOTI_DONE = 4301;

    private static boolean running;
    private static volatile TestService inst;
    private static long last;
    private static String shown = "", told = "";
    private volatile boolean foreground;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    private static NotificationManager nm(Context c) { return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); }

    private static String num(int n) { return NumberFormat.getIntegerInstance(Locale.GERMANY).format(n); }

    private static Notification.Builder builder(Context c, String ch, String name, int importance) {
        if (Build.VERSION.SDK_INT < 26) return new Notification.Builder(c);
        NotificationChannel q = new NotificationChannel(ch, name, importance);
        q.setShowBadge(false);
        nm(c).createNotificationChannel(q);
        return new Notification.Builder(c, ch);
    }

    private static int flags() { return PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0); }

    static PendingIntent openApp(Context c) {
        Intent i = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        return PendingIntent.getActivity(c, 7, i == null ? new Intent() : i, flags());
    }

    private static Notification build(Context c, ProxyRunner.Run r) {
        Notification.Builder b = builder(c, CH_RUN, "Laufender Test", NotificationManager.IMPORTANCE_LOW);
        boolean on = r != null && r.state.equals("run");
        String title = !on ? "Fox Proxy testet" : r.paused ? "Kein Internet, warte …" : r.goal != null ? "Suche gute Proxys: " + r.hits + " von " + r.goalN() : "Teste Proxys: " + num(r.done) + " von " + num(r.total());
        String text = !on ? "Prüfe die Verbindung …" : (r.ok == 1 ? "1 geht" : num(r.ok) + " gehen") + (r.goal != null ? ", " + num(r.done) + " getestet" : "");
        b.setSmallIcon(R.drawable.ic_fox).setContentTitle(title).setContentText(text).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setContentIntent(openApp(c));
        int max = !on ? 0 : r.goal != null ? r.goalN() : r.total();
        b.setProgress(max, !on ? 0 : r.goal != null ? r.hits : r.done, !on || r.paused);
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        Intent i = new Intent(c, TestService.class).setAction(ACT_STOP);
        b.addAction(new Notification.Action.Builder(0, "Stopp", PendingIntent.getService(c, 8, i, flags())).build());
        return b.build();
    }

    /** Vom Testlauf aufgerufen: Dienst starten, Fortschritt zeigen, beenden. */
    static synchronized void update(Context c, ProxyRunner.Run r) {
        try {
            if (r.active() && r.service) {
                if (!running) {
                    running = true;
                    nm(c).cancel(NOTI_DONE);
                    Intent i = new Intent(c, TestService.class);
                    try {
                        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
                    } catch (Exception e) {
                        running = false; // ohne Dienst laeuft der Test weiter, solange die App offen ist
                        r.service = false;
                    }
                    return;
                }
                TestService s = inst;
                String key = r.state + r.paused + r.hits;
                if (s != null && s.foreground && (System.currentTimeMillis() - last > 900 || !key.equals(shown))) {
                    last = System.currentTimeMillis();
                    shown = key;
                    nm(c).notify(NOTI, build(c, r));
                }
                return;
            }
            if (r.active()) return;
            TestService s = inst;
            if (s != null && s.foreground) s.finish(); // sonst beendet er sich in onStartCommand
            if (!r.id.equals(told) && !ProxyRunner.I.visible() && !r.state.equals("stop") && r.total() > 5) {
                told = r.id;
                done(c, r);
            }
        } catch (Throwable ignored) {
            // ohne Erlaubnis eben ohne Mitteilung
        }
    }

    private static void done(Context c, ProxyRunner.Run r) {
        String title = r.state.equals("offline") ? "Test abgebrochen: kein Internet" : r.goal != null ? (r.hits == 0 ? "Keine guten Proxys gefunden" : r.hits == 1 ? "1 guter Proxy gefunden" : r.hits + " gute Proxys gefunden") : "Test fertig";
        String text = (r.ok == 1 ? "1 Proxy geht" : num(r.ok) + " Proxys gehen") + ", " + num(r.done) + " von " + num(r.total()) + " getestet.";
        nm(c).notify(NOTI_DONE, builder(c, CH_DONE, "Fertige Tests", NotificationManager.IMPORTANCE_DEFAULT)
                .setSmallIcon(R.drawable.ic_fox).setContentTitle(title).setContentText(text).setAutoCancel(true).setContentIntent(openApp(c)).build());
    }

    @Override
    public void onCreate() {
        super.onCreate();
        inst = this;
        try {
            wake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FoxProxy:test");
            wake.setReferenceCounted(false);
            wake.acquire(3 * 60 * 60 * 1000L);
            wifi = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "FoxProxy:test");
            wifi.setReferenceCounted(false);
            wifi.acquire();
        } catch (Throwable ignored) {
            // dann eben ohne
        }
    }

    @Override
    public int onStartCommand(Intent in, int flags, int id) {
        ProxyRunner.Run r = ProxyRunner.I.current();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTI, build(this, r), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTI, build(this, r));
            foreground = true;
        } catch (Throwable t) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (in != null && ACT_STOP.equals(in.getAction())) ProxyCore.io.execute(() -> ProxyRunner.I.stop());
        else if (r == null || !r.active()) finish();
        return START_NOT_STICKY;
    }

    private void finish() {
        synchronized (TestService.class) { // nie gleichzeitig mit einem neuen Start, sonst stuerzt Android ab
            foreground = false;
            running = false;
            try {
                if (Build.VERSION.SDK_INT >= 24) stopForeground(Service.STOP_FOREGROUND_REMOVE); else stopForeground(true);
            } catch (Throwable ignored) {
                // egal
            }
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        if (inst == this) inst = null;
        synchronized (TestService.class) { running = false; }
        try { if (wake != null) wake.release(); } catch (Throwable ignored) {}
        try { if (wifi != null) wifi.release(); } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent i) { return null; }
}
