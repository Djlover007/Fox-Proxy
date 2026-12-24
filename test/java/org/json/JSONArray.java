package org.json;
import java.util.*;
public class JSONArray {
    final ArrayList<Object> l = new ArrayList<>();
    public JSONArray() {}
    public JSONArray(Collection<?> c) { l.addAll(c); }
    public JSONArray(String s) throws JSONException { l.addAll(((JSONArray) new JSONObject.P(s).all()).l); }
    public int length() { return l.size(); }
    public JSONArray put(Object o) { l.add(o); return this; }
    public JSONArray put(int o) { l.add(o); return this; }
    public Object opt(int i) { return i < 0 || i >= l.size() ? null : l.get(i); }
    public Object remove(int i) { return l.remove(i); }
    public String optString(int i) { Object o = opt(i); return o == null ? "" : String.valueOf(o); }
    public JSONObject optJSONObject(int i) { Object o = opt(i); return o instanceof JSONObject ? (JSONObject) o : null; }
    public JSONObject getJSONObject(int i) throws JSONException { Object o = opt(i); if (!(o instanceof JSONObject)) throw new JSONException("kein Objekt"); return (JSONObject) o; }
    public JSONArray getJSONArray(int i) throws JSONException { return (JSONArray) opt(i); }
    public String getString(int i) throws JSONException { return optString(i); }
    public String toString() { StringBuilder b = new StringBuilder(); JSONObject.w(b, this); return b.toString(); }
}
