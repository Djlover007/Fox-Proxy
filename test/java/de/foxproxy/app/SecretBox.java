package de.foxproxy.app;
import android.content.Context;
class SecretBox { static java.util.Map<String, String> m = new java.util.concurrent.ConcurrentHashMap<>(); static boolean has(Context c, String k) { return m.containsKey(k); } static String get(Context c, String k) { return m.get(k); } static void put(Context c, String k, String v) { m.put(k, v); } static void delete(Context c, String k) { m.remove(k); } }
