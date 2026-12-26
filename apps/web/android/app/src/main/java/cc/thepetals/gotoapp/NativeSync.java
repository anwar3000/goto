package cc.thepetals.gotoapp;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Uploads what the service recorded while the app is closed. Upload only: merging the other direction is the app's job.
 * Every request can be repeated safely, so a dropped connection just means trying again later.
 */
final class NativeSync {
    private NativeSync() {}
    private static final Object LOCK = new Object();

    static void push(Context c) {
        SharedPreferences p = Prefs.of(c);
        String url = p.getString("syncUrl", ""), token = p.getString("syncToken", "");
        if (url.isEmpty() || token.isEmpty()) return;
        synchronized (LOCK) {
            GotoDb db = GotoDb.get(c);
            try {
                JSONArray rows = db.query("SELECT * FROM records WHERE dirty=1 AND type IN ('track','poi') LIMIT 200");
                if (rows.length() > 0) {
                    JSONArray changes = new JSONArray();
                    for (int i = 0; i < rows.length(); i++) {
                        JSONObject r = rows.getJSONObject(i);
                        changes.put(new JSONObject().put("type", r.getString("type")).put("id", r.getString("id")).put("updatedAt", r.getLong("updatedAt")).put("deleted", r.getLong("deleted") == 1).put("data", new JSONObject(r.getString("data"))));
                    }
                    // "since" beyond any revision: nothing comes back, because only the app may merge.
                    JSONObject res = post(url + "/api/sync", token, new JSONObject().put("deviceId", p.getString("deviceId", UUID.randomUUID().toString())).put("since", 9007199254740991L).put("changes", changes));
                    String accepted = res.getJSONArray("accepted").toString();
                    for (int i = 0; i < rows.length(); i++) {
                        JSONObject r = rows.getJSONObject(i);
                        if (accepted.contains("\"" + r.getString("type") + ":" + r.getString("id") + "\"")) db.getWritableDatabase().execSQL("UPDATE records SET dirty=0 WHERE type=? AND id=? AND updatedAt=?", new Object[] { r.getString("type"), r.getString("id"), r.getLong("updatedAt") });
                    }
                }
                for (int round = 0; round < 50; round++) {
                    JSONArray first = db.query("SELECT trackId FROM points WHERE synced=0 LIMIT 1");
                    if (first.length() == 0) break;
                    String track = first.getJSONObject(0).getString("trackId");
                    JSONArray pts = db.query("SELECT t,lat,lon,speed,heading,acc,alt FROM points WHERE synced=0 AND trackId=? ORDER BY t LIMIT 2000", track), out = new JSONArray();
                    for (int i = 0; i < pts.length(); i++) { JSONObject q = pts.getJSONObject(i); JSONArray a = new JSONArray(); for (String k : new String[] { "t", "lat", "lon", "speed", "heading", "acc", "alt" }) a.put(q.get(k)); out.put(a); }
                    post(url + "/api/points", token, new JSONObject().put("trackId", track).put("points", out));
                    db.getWritableDatabase().execSQL("UPDATE points SET synced=1 WHERE synced=0 AND trackId=? AND t<=?", new Object[] { track, pts.getJSONObject(pts.length() - 1).getLong("t") });
                }
            } catch (IOException | JSONException | RuntimeException e) { Log.i("GoTo", "upload postponed: " + e.getMessage()); }
        }
    }

    private static JSONObject post(String url, String token, JSONObject body) throws IOException, JSONException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setRequestMethod("POST"); h.setConnectTimeout(15000); h.setReadTimeout(60000); h.setDoOutput(true); h.setInstanceFollowRedirects(false);
            h.setRequestProperty("Content-Type", "application/json"); h.setRequestProperty("Authorization", "Bearer " + token);
            byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
            h.setFixedLengthStreamingMode(b.length);
            try (OutputStream o = h.getOutputStream()) { o.write(b); }
            if (h.getResponseCode() != 200) throw new IOException("server answered " + h.getResponseCode());
            return new JSONObject(new String(Io.readAll(h.getInputStream(), 20_000_000), StandardCharsets.UTF_8));
        } finally { h.disconnect(); }
    }
}
