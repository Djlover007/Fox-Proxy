package de.foxproxy.app;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Fuehrt einen ganzen Testlauf aus, unabhaengig von der Oberflaeche: die friert Android nach ein paar Minuten
 * im Hintergrund ein. Gegenstueck zu windows/runner.js.
 */
public class ProxyRunner {

    static final ProxyRunner I = new ProxyRunner();
    static long PULSE = 8000, OFFLINE_MAX = 10 * 60000;

    /** Die gerade sichtbare Oberflaeche */
    interface Ui { void run(JSONObject ev); }

    private static class Entry {
        int i;
        long at, t;         // Uhr fuer Abstaende, Uhrzeit
        JSONObject r;       // null = zurueckgenommen
        boolean hit, undone;
    }

    static class Run {
        String id, state = "start";
        JSONArray items;
        JSONObject opt, goal;
        int par, next, done, ok, bad, hits, sent;
        boolean paused, service;
        long lastOk, lastGood, pausedAt;
        ProxyCore.Env env;
        final ProxyCore.Ctx ctx = new ProxyCore.Ctx(null), net = new ProxyCore.Ctx(null);
        final List<Entry> log = new ArrayList<>();
        final Set<Integer> act = new LinkedHashSet<>();
        final ArrayDeque<Integer> redo = new ArrayDeque<>();
        private boolean pulsing, tailing;
        private ScheduledFuture<?> pulse, timer;

        boolean active() { return state.equals("start") || state.equals("run"); }
        int total() { return items.length(); }
        int goalN() { return goal == null ? 0 : goal.optInt("n"); }
    }

    private Context app;
    private volatile Ui ui;
    private Run cur;

    void show(Context c, Ui u) { app = c.getApplicationContext(); ui = u; }

    void hide(Ui u) { if (ui == u) ui = null; }

    boolean visible() { return ui != null; }

    synchronized Run current() { return cur; }

    /** o: id, items [{key,type,host,port,user,pass}], opt, par, goal {n,max,https,nodc,cc}, service */
    JSONObject start(JSONObject o) throws Exception {
        final Run c = new Run();
        c.id = o.optString("id");
        c.items = o.optJSONArray("items");
        if (c.items == null) c.items = new JSONArray();
        c.opt = o.optJSONObject("opt");
        if (c.opt == null) c.opt = new JSONObject();
        c.goal = o.optJSONObject("goal");
        c.par = Math.max(1, Math.min(200, o.optInt("par", 30)));
        c.service = o.optBoolean("service", false);
        synchronized (this) {
            if (cur != null && cur.active()) throw new Exception("Es läuft schon ein Test.");
            cur = c;
        }
        change(c);
        c.env = ProxyCore.Env.load(c.net);
        boolean off;
        synchronized (this) {
            if (!c.state.equals("start")) return new JSONObject().put("stopped", true);
            off = !c.env.online;
            c.state = off ? "offline" : "run";
            if (off) cur = null;
            c.lastOk = ProxyCore.now();
        }
        if (off) { change(c); return new JSONObject().put("offline", true); }
        c.pulse = ProxyCore.clock.scheduleWithFixedDelay(() -> ProxyCore.io.execute(() -> pulse(c, false)), PULSE, PULSE, TimeUnit.MILLISECONDS);
        fill(c);
        change(c);
        return new JSONObject().put("ok", true).put("ip", c.env.ip);
    }

    private void fill(final Run c) {
        boolean tail;
        synchronized (this) {
            while (c.state.equals("run") && !c.paused && c.act.size() < c.par) {
                final int i;
                if (!c.redo.isEmpty()) i = c.redo.poll();
                else if (c.next < c.total()) i = c.next++;
                else break;
                c.act.add(i);
                try {
                    ProxyCore.io.execute(() -> one(c, i));
                } catch (Throwable t) { // Android gibt keinen Faden mehr her: mit weniger weitermachen
                    c.act.remove(i);
                    c.redo.addFirst(i);
                    c.par = Math.max(1, c.act.size());
                    break;
                }
            }
            tail = c.state.equals("run") && !c.paused && c.act.isEmpty() && c.redo.isEmpty() && c.next >= c.total();
        }
        if (tail) tail(c);
        soon(c);
    }

    private void one(Run c, int i) {
        JSONObject x = c.items.optJSONObject(i), r;
        try {
            JSONObject a = new JSONObject();
            for (Iterator<String> it = c.opt.keys(); it.hasNext(); ) { String k = it.next(); a.put(k, c.opt.get(k)); }
            for (String k : new String[]{"type", "host", "port", "user", "pass"}) a.put(k, x.opt(k));
            r = ProxyCore.runTest(c.ctx, a, c.env);
        } catch (Throwable t) {
            r = new JSONObject();
            try { r.put("ok", false).put("error", ProxyCore.fehler(t)); } catch (JSONException ignored) {}
        }
        boolean end = false, look = false;
        synchronized (this) {
            c.act.remove(i);
            if (!c.state.equals("run")) return;
            boolean ok = r.optBoolean("ok");
            if (!ok && c.paused) { c.redo.add(i); return; } // waehrend das Internet weg war: spaeter nochmal
            if (ok) c.lastGood = c.lastOk = ProxyCore.now();
            else if (ProxyCore.now() - c.lastOk > 3000) look = true; // nur noch Fehlschlaege: liegt es am eigenen Internet?
            Entry e = new Entry();
            e.i = i; e.r = r; e.at = ProxyCore.now(); e.t = System.currentTimeMillis();
            e.hit = ok && c.goal != null && fits(c.goal, r);
            c.log.add(e);
            c.done++;
            if (ok) c.ok++; else c.bad++;
            if (e.hit) end = ++c.hits >= c.goalN();
        }
        if (end) { end(c, "end"); return; }
        fill(c);
        if (look) pulse(c, true); // dieser Faden hat gerade nichts anderes zu tun
    }

    private static boolean fits(JSONObject g, JSONObject r) {
        int max = g.optInt("max");
        String cc = g.optString("cc"), kind = r.optString("kind");
        return !"bad".equals(r.optString("html")) && !"bad".equals(r.optString("cert")) && !r.optBoolean("weak") && (max <= 0 || r.optLong("ms") <= max)
                && (!g.optBoolean("https") || r.optBoolean("https", false)) && (!g.optBoolean("nodc") || (!kind.isEmpty() && !kind.equals("dc")))
                && (cc.isEmpty() || cc.equals(r.optString("cc")));
    }

    /** Ist das eigene Internet noch da? Sonst gaelten ploetzlich alle Proxys als tot. */
    private void pulse(Run c, boolean now) {
        long t = ProxyCore.now();
        synchronized (this) {
            if (c.pulsing || !c.state.equals("run") || (!now && !c.paused && t - c.lastOk < PULSE)) return;
            c.pulsing = true;
        }
        boolean ok = ProxyCore.online(c.net), again = false, off = false;
        synchronized (this) {
            c.pulsing = false;
            if (!c.state.equals("run")) return;
            if (ok) { c.lastOk = t; again = c.paused; }
            else if (!c.paused) pause(c);
            else off = ProxyCore.now() - c.pausedAt > OFFLINE_MAX;
        }
        if (off) { end(c, "offline"); return; }
        if (!again) return;
        c.env.refresh(true);
        synchronized (this) { c.paused = false; }
        fill(c);
        change(c);
    }

    private synchronized void pause(Run c) {
        c.paused = true;
        c.pausedAt = ProxyCore.now();
        for (Entry e : new ArrayList<>(c.log)) {
            if (e.r == null || e.r.optBoolean("ok") || e.undone || e.at <= c.lastOk - 2000) continue;
            e.undone = true; // Fehlschlaege seit der letzten sicheren Verbindung zuruecknehmen
            Entry b = new Entry();
            b.i = e.i;
            c.log.add(b);
            c.done--;
            c.bad--;
            c.redo.add(e.i);
        }
        soon(c);
    }

    /** Die letzten Fehlschlaege nur glauben, wenn das Internet noch da ist. */
    private void tail(Run c) {
        synchronized (this) {
            if (c.tailing) return;
            boolean ask = false;
            for (Entry e : c.log) if (e.r != null && !e.r.optBoolean("ok") && !e.undone && e.at >= c.lastOk) ask = true;
            c.tailing = ask;
        }
        if (c.tailing) {
            boolean ok = ProxyCore.online(c.net);
            synchronized (this) {
                c.tailing = false;
                if (!c.state.equals("run") || c.paused) return;
                if (!ok) { pause(c); return; }
                if (!c.act.isEmpty() || !c.redo.isEmpty()) return; // inzwischen geht es schon weiter
            }
        }
        end(c, "end");
    }

    private void end(final Run c, String state) {
        synchronized (this) {
            if (!c.active()) return;
            c.state = state;
            if (c.pulse != null) c.pulse.cancel(false);
            if (c.timer != null) c.timer.cancel(false);
            c.timer = null;
        }
        c.ctx.stop();
        c.net.stop();
        synchronized (this) { c.act.clear(); }
        if (ui == null) save(c); // Oberflaeche ist zu: Ergebnisse aufheben, bis sie wieder aufgeht
        else ProxyCore.clock.schedule(() -> ProxyCore.io.execute(() -> { if (current() == c) save(c); }), 3, TimeUnit.SECONDS);
        flush(c);
        change(c);
    }

    void stop() {
        Run c = current();
        if (c != null) end(c, "stop");
    }

    private synchronized void soon(final Run c) {
        if (c.timer != null || !c.state.equals("run")) return;
        c.timer = ProxyCore.clock.schedule(() -> {
            synchronized (this) { c.timer = null; }
            flush(c);
            change(c);
        }, 300, TimeUnit.MILLISECONDS);
    }

    private void flush(Run c) {
        Ui u = ui;
        if (u == null) return; // holt sich spaeter alles auf einmal
        JSONObject v;
        synchronized (this) { v = view(c, c.sent, false); c.sent = c.log.size(); }
        u.run(v);
    }

    /** Benachrichtigung mit Fortschritt und Mitteilung am Ende */
    private void change(Run c) { if (app != null) TestService.update(app, c); }

    private synchronized JSONObject view(Run c, int from, boolean keys) {
        JSONObject v = new JSONObject();
        try {
            JSONArray act = new JSONArray(), res = new JSONArray();
            for (int i : c.act) act.put(key(c, i));
            for (int n = from; n < c.log.size(); n++) {
                Entry e = c.log.get(n);
                JSONObject q = new JSONObject().put("k", key(c, e.i));
                if (e.r == null) q.put("back", 1); else q.put("r", e.r).put("t", e.t);
                if (e.hit) q.put("it", c.items.optJSONObject(e.i));
                res.put(q);
            }
            v.put("id", c.id).put("state", c.state).put("wait", c.paused).put("total", c.total()).put("done", c.done).put("ok", c.ok).put("bad", c.bad)
                    .put("hits", c.hits).put("goal", c.goalN()).put("ip", c.env == null ? "" : c.env.ip).put("from", from).put("seq", c.log.size()).put("act", act).put("res", res);
            if (keys) {
                JSONArray a = new JSONArray();
                for (int i = 0; i < c.total(); i++) a.put(key(c, i));
                v.put("keys", a);
            }
        } catch (JSONException ignored) {}
        return v;
    }

    private static String key(Run c, int i) { return c.items.optJSONObject(i).optString("key"); }

    /** Stand ab Eintrag since: holt nach, was verpasst wurde. Auch nach einem Neustart der App. */
    JSONObject status(int since, boolean keys) {
        synchronized (this) {
            Run c = cur;
            if (c != null) {
                int from = Math.max(0, Math.min(c.log.size(), since));
                c.sent = c.log.size();
                return view(c, from, keys);
            }
        }
        try {
            if (app != null && SecretBox.has(app, "run")) return new JSONObject(SecretBox.get(app, "run"));
        } catch (Throwable t) {
            SecretBox.delete(app, "run");
        }
        return new JSONObject();
    }

    private void save(Run c) {
        if (app == null || c.state.equals("stop")) return;
        try { SecretBox.put(app, "run", view(c, 0, true).toString()); } catch (Throwable ignored) {}
    }

    /** Die Oberflaeche hat alles uebernommen. */
    void ack(String id) {
        synchronized (this) {
            if (cur != null && !cur.active() && cur.id.equals(id)) cur = null;
        }
        if (app != null) SecretBox.delete(app, "run");
    }
}
