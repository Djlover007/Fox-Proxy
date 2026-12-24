package org.json;
import java.util.*;
/** Nachbau fuer Tests mit dem Verhalten von Android */
public class JSONObject {
    public static final Object NULL = new Object() { public String toString() { return "null"; } };
    final LinkedHashMap<String, Object> m = new LinkedHashMap<>();
    public JSONObject() {}
    public JSONObject(String s) throws JSONException { Object o = new P(s).all(); if (!(o instanceof JSONObject)) throw new JSONException("kein Objekt"); m.putAll(((JSONObject) o).m); }
    public JSONObject put(String k, Object v) throws JSONException { if (v == null) m.remove(k); else m.put(k, v); return this; }
    public JSONObject put(String k, int v) throws JSONException { m.put(k, v); return this; }
    public JSONObject put(String k, long v) throws JSONException { m.put(k, v); return this; }
    public JSONObject put(String k, boolean v) throws JSONException { m.put(k, v); return this; }
    public JSONObject put(String k, double v) throws JSONException { m.put(k, v); return this; }
    public Object opt(String k) { return m.get(k); }
    public Object get(String k) throws JSONException { Object o = m.get(k); if (o == null) throw new JSONException("No value for " + k); return o; }
    public boolean has(String k) { return m.containsKey(k); }
    public int length() { return m.size(); }
    public Iterator<String> keys() { return m.keySet().iterator(); }
    public Object remove(String k) { return m.remove(k); }
    static Double num(Object o) { if (o instanceof Number) return ((Number) o).doubleValue(); if (o instanceof String) try { return Double.valueOf((String) o); } catch (Exception e) {} return null; }
    static Boolean bool(Object o) { if (o instanceof Boolean) return (Boolean) o; if (o instanceof String) { if ("true".equalsIgnoreCase((String) o)) return true; if ("false".equalsIgnoreCase((String) o)) return false; } return null; }
    public String optString(String k) { return optString(k, ""); }
    public String optString(String k, String d) { Object o = m.get(k); return o == null ? d : String.valueOf(o); }
    public int optInt(String k) { return optInt(k, 0); }
    public int optInt(String k, int d) { Double x = num(m.get(k)); return x == null ? d : x.intValue(); }
    public long optLong(String k) { return optLong(k, 0); }
    public long optLong(String k, long d) { Double x = num(m.get(k)); return x == null ? d : x.longValue(); }
    public boolean optBoolean(String k) { return optBoolean(k, false); }
    public boolean optBoolean(String k, boolean d) { Boolean b = bool(m.get(k)); return b == null ? d : b; }
    public JSONObject optJSONObject(String k) { Object o = m.get(k); return o instanceof JSONObject ? (JSONObject) o : null; }
    public JSONArray optJSONArray(String k) { Object o = m.get(k); return o instanceof JSONArray ? (JSONArray) o : null; }
    public String getString(String k) throws JSONException { return String.valueOf(get(k)); }
    public long getLong(String k) throws JSONException { return num(get(k)).longValue(); }
    public int getInt(String k) throws JSONException { return num(get(k)).intValue(); }
    public JSONObject getJSONObject(String k) throws JSONException { return (JSONObject) get(k); }
    public JSONArray getJSONArray(String k) throws JSONException { return (JSONArray) get(k); }
    static void w(StringBuilder b, Object o) {
        if (o instanceof JSONObject) { b.append('{'); int n = 0; for (Map.Entry<String, Object> e : ((JSONObject) o).m.entrySet()) { if (n++ > 0) b.append(','); w(b, e.getKey()); b.append(':'); w(b, e.getValue()); } b.append('}'); }
        else if (o instanceof JSONArray) { b.append('['); int n = 0; for (Object e : ((JSONArray) o).l) { if (n++ > 0) b.append(','); w(b, e); } b.append(']'); }
        else if (o == null || o == NULL) b.append("null");
        else if (o instanceof Number || o instanceof Boolean) b.append(o);
        else { b.append('"'); for (char c : String.valueOf(o).toCharArray()) { if (c == '"' || c == '\\') b.append('\\').append(c); else if (c < 32 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", (int) c)); else b.append(c); } b.append('"'); }
    }
    public String toString() { StringBuilder b = new StringBuilder(); w(b, this); return b.toString(); }
    static class P {
        final String s; int i; P(String s) { this.s = s; }
        JSONException e() { return new JSONException("bei " + i); }
        void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
        Object all() throws JSONException { Object o = v(); return o; }
        Object v() throws JSONException {
            ws(); if (i >= s.length()) throw e(); char c = s.charAt(i);
            if (c == '{') { i++; JSONObject o = new JSONObject(); ws(); if (s.charAt(i) == '}') { i++; return o; } while (true) { ws(); if (i >= s.length() || s.charAt(i) != '"') throw e(); String k = str(); ws(); if (i >= s.length() || s.charAt(i++) != ':') throw e(); o.m.put(k, v()); ws(); if (i >= s.length()) throw e(); char d = s.charAt(i++); if (d == '}') return o; if (d != ',') throw e(); } }
            if (c == '[') { i++; JSONArray a = new JSONArray(); ws(); if (i < s.length() && s.charAt(i) == ']') { i++; return a; } while (true) { a.l.add(v()); ws(); if (i >= s.length()) throw e(); char d = s.charAt(i++); if (d == ']') return a; if (d != ',') throw e(); } }
            if (c == '"') return str();
            int j = i; while (i < s.length() && "+-.0123456789eEtruefalsn".indexOf(s.charAt(i)) >= 0) i++;
            String t = s.substring(j, i); if (t.equals("true")) return true; if (t.equals("false")) return false; if (t.equals("null")) return NULL;
            try { if (t.matches("-?\\d+")) { long l = Long.parseLong(t); return l == (int) l ? (Object) (int) l : (Object) l; } return Double.valueOf(t); } catch (Exception x) { throw e(); }
        }
        String str() throws JSONException { StringBuilder b = new StringBuilder(); i++; while (true) { if (i >= s.length()) throw e(); char c = s.charAt(i++); if (c == '"') return b.toString(); if (c != '\\') { b.append(c); continue; } c = s.charAt(i++); if (c == 'u') { b.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; } else b.append(c == 'n' ? '\n' : c == 't' ? '\t' : c == 'r' ? '\r' : c == 'b' ? '\b' : c == 'f' ? '\f' : c); } }
    }
}
