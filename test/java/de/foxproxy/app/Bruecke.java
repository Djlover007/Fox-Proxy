package de.foxproxy.app;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
/** Macht die Android-Technik fuer die Node-Tests erreichbar: eine Zeile JSON hinein, eine heraus. */
public class Bruecke implements ProxyRunner.Ui {
    static final Map<Integer, ProxyCore.Ctx> cs = new ConcurrentHashMap<>(); static final Map<Integer, ProxyCore.Env> es = new ConcurrentHashMap<>();
    static PrintStream out = System.out;
    static void say(JSONObject o) { synchronized (out) { out.println(o.toString()); out.flush(); } }
    public void run(JSONObject ev) { try { say(new JSONObject().put("ev", ev)); } catch (Exception e) { e.printStackTrace(); } }
    static String[] arr(JSONArray a) { String[] s = new String[a.length()]; for (int i = 0; i < s.length; i++) s[i] = a.optString(i); return s; }
    public static void main(String[] x) throws Exception {
        javax.net.ssl.HttpsURLConnection.setDefaultHostnameVerifier((h, s) -> true); // Android prueft den Namen selbst, Java hier nicht
        final Bruecke ui = new Bruecke(); final android.content.Context app = new android.content.Context(); ProxyRunner.I.show(app, ui);
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, "UTF-8")); out = new PrintStream(new FileOutputStream(FileDescriptor.out), false, "UTF-8"); String l;
        while ((l = in.readLine()) != null) { final JSONObject q = new JSONObject(l); ProxyCore.io.execute(() -> { JSONObject a = new JSONObject(); try { a.put("id", q.optInt("id")); a.put("r", go(q, app, ui)); } catch (Throwable t) { try { a.put("e", String.valueOf(t)); StringWriter w = new StringWriter(); t.printStackTrace(new PrintWriter(w)); System.err.println(w); } catch (Exception ignored) {} } say(a); }); }
        System.exit(0);
    }
    static ProxyCore.Ctx ctx(int n) { synchronized (cs) { ProxyCore.Ctx c = cs.get(n); if (c == null) cs.put(n, c = new ProxyCore.Ctx(null)); return c; } }
    static Object go(JSONObject q, android.content.Context app, Bruecke ui) throws Exception {
        switch (q.optString("m")) {
            case "set": { JSONObject c = q.getJSONObject("c"); if (c.has("GEO")) ProxyCore.GEO = c.getString("GEO"); if (c.has("TRACE")) ProxyCore.TRACE = c.getString("TRACE"); if (c.has("JUDGE")) ProxyCore.JUDGE = arr(c.getJSONArray("JUDGE")); if (c.has("TLS")) ProxyCore.TLS = arr(c.getJSONArray("TLS")); if (c.has("HTML")) ProxyCore.HTML = c.getString("HTML"); if (c.has("SPEED")) ProxyCore.SPEED = arr(c.getJSONArray("SPEED")); if (c.has("ME")) ProxyCore.ME = arr(c.getJSONArray("ME")); if (c.has("NET")) { JSONArray n = c.getJSONArray("NET"); ProxyCore.NET = new String[n.length()][]; for (int i = 0; i < n.length(); i++) ProxyCore.NET[i] = arr(n.getJSONArray(i)); } if (c.has("GAP")) ProxyCore.GAP = c.getLong("GAP"); if (c.has("PULSE")) ProxyRunner.PULSE = c.getLong("PULSE"); return "ok"; }
            case "env": { ProxyCore.Env e = ProxyCore.Env.load(ctx(q.optInt("ctx"))); es.put(q.optInt("id"), e); return new JSONObject().put("h", q.optInt("id")).put("ip", e.ip).put("ips", new JSONArray(e.ips)).put("html", e.html).put("online", e.online).put("tls", e.tls); }
            case "test": { ProxyCore.Env e = es.get(q.optInt("h")); JSONObject o = q.optJSONObject("env"); if (o != null) { final ProxyCore.Env n = new ProxyCore.Env(new ProxyCore.Ctx(null)); JSONArray ips = o.getJSONArray("ips"); for (int i = 0; i < ips.length(); i++) n.ips.add(ips.getString(i)); n.html = o.optString("html"); n.tls = o.optBoolean("tls", true); if (!o.optBoolean("refresh")) { java.lang.reflect.Field f = ProxyCore.Env.class.getDeclaredField("at"); f.setAccessible(true); f.set(n, ProxyCore.now()); } e = n; } return ProxyCore.runTest(ctx(q.optInt("ctx")), q.getJSONObject("a"), e); }
            case "stop": ctx(q.optInt("ctx")).stop(); return "ok";
            case "online": return ProxyCore.online(ctx(q.optInt("ctx")));
            case "start": return ProxyRunner.I.start(q.getJSONObject("o"));
            case "rstop": ProxyRunner.I.stop(); return "ok";
            case "status": return ProxyRunner.I.status(q.optInt("since"), q.optBoolean("keys"));
            case "ack": ProxyRunner.I.ack(q.optString("run")); return "ok";
            case "hide": ProxyRunner.I.hide(ui); return "ok";
            case "show": ProxyRunner.I.show(app, ui); return "ok";
            case "sec": return SecretBox.m.containsKey("run");
            case "svc": synchronized (TestService.log) { JSONArray a = new JSONArray(); for (String s : TestService.log) if (a.length() == 0 || !a.optString(a.length() - 1).equals(s)) a.put(s); TestService.log.clear(); return a; }
            case "threads": return Thread.activeCount();
            case "norm": return ProxyCore.norm(q.optString("s"));
            case "fetch": return ProxyCore.fetch(q.optString("url"), 5000, 1000);
        }
        throw new Exception("?");
    }
}
