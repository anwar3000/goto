package cc.thepetals.gotoapp;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteProgram;
import android.database.sqlite.SQLiteStatement;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The one database on the phone. The recording service and the app screen both use it. */
final class GotoDb extends SQLiteOpenHelper {
    private static GotoDb instance;

    static synchronized GotoDb get(Context c) {
        if (instance == null) instance = new GotoDb(c.getApplicationContext());
        return instance;
    }

    private GotoDb(Context c) { super(c, "goto.db", null, 1); setWriteAheadLoggingEnabled(true); }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE records (type TEXT NOT NULL, id TEXT NOT NULL, updatedAt INTEGER NOT NULL, deleted INTEGER NOT NULL, dirty INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (type, id))");
        db.execSQL("CREATE INDEX records_dirty ON records (dirty) WHERE dirty = 1");
        db.execSQL("CREATE TABLE points (trackId TEXT NOT NULL, t INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, speed REAL, heading REAL, acc REAL, alt REAL, synced INTEGER NOT NULL, PRIMARY KEY (trackId, t)) WITHOUT ROWID");
        db.execSQL("CREATE INDEX points_unsynced ON points (trackId, t) WHERE synced = 0");
        db.execSQL("CREATE TABLE blobs (id TEXT PRIMARY KEY, mime TEXT NOT NULL, synced INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int from, int to) { /* add steps here; never drop tables */ }

    private static Object[] values(JSONArray a) {
        Object[] out = new Object[a == null ? 0 : a.length()];
        for (int i = 0; i < out.length; i++) out[i] = a.isNull(i) ? null : a.opt(i);
        return out;
    }

    void run(JSONArray statements) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            for (int i = 0; i < statements.length(); i++) {
                JSONObject s = statements.getJSONObject(i);
                db.execSQL(s.getString("sql"), values(s.optJSONArray("args")));
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    /** Binds real types: Android's own rawQuery turns every argument into text. */
    JSONArray query(String sql, Object... args) throws JSONException {
        JSONArray rows = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQueryWithFactory((d, driver, table, q) -> { bind(q, args); return new SQLiteCursor(driver, table, q); }, sql, null, "")) {
            String[] names = c.getColumnNames();
            while (c.moveToNext()) {
                JSONObject o = new JSONObject();
                for (int i = 0; i < names.length; i++) {
                    switch (c.getType(i)) {
                        case Cursor.FIELD_TYPE_INTEGER: o.put(names[i], c.getLong(i)); break;
                        case Cursor.FIELD_TYPE_FLOAT: o.put(names[i], c.getDouble(i)); break;
                        case Cursor.FIELD_TYPE_NULL: o.put(names[i], JSONObject.NULL); break;
                        default: o.put(names[i], c.getString(i));
                    }
                }
                rows.put(o);
            }
        }
        return rows;
    }

    JSONArray query(String sql, JSONArray args) throws JSONException { return query(sql, values(args)); }

    private static void bind(SQLiteProgram q, Object[] args) {
        for (int i = 0; i < args.length; i++) {
            Object a = args[i];
            if (a == null) q.bindNull(i + 1);
            else if (a instanceof Double || a instanceof Float) q.bindDouble(i + 1, ((Number) a).doubleValue());
            else if (a instanceof Number) q.bindLong(i + 1, ((Number) a).longValue());
            else q.bindString(i + 1, a.toString());
        }
    }

    void putRecord(String type, String id, JSONObject data) {
        long now = System.currentTimeMillis();
        SQLiteDatabase db = getWritableDatabase();
        try (SQLiteStatement u = db.compileStatement("UPDATE records SET updatedAt=max(?, updatedAt+1), deleted=0, dirty=1, data=? WHERE type=? AND id=?")) {
            u.bindLong(1, now); u.bindString(2, data.toString()); u.bindString(3, type); u.bindString(4, id);
            if (u.executeUpdateDelete() == 0) db.execSQL("INSERT INTO records (type,id,updatedAt,deleted,dirty,data) VALUES (?,?,?,0,1,?)", new Object[] { type, id, now, data.toString() });
        }
    }

    JSONObject getRecord(String type, String id) throws JSONException {
        JSONArray r = query("SELECT data FROM records WHERE type=? AND id=? AND deleted=0", type, id);
        return r.length() == 0 ? null : new JSONObject(r.getJSONObject(0).getString("data"));
    }

    void addPoint(String trackId, Fix f) {
        getWritableDatabase().execSQL("INSERT OR IGNORE INTO points (trackId,t,lat,lon,speed,heading,acc,alt,synced) VALUES (?,?,?,?,?,?,?,?,0)", new Object[] { trackId, f.t, f.lat, f.lon, f.speed, f.heading, f.acc, f.alt });
    }

    long lastPointTime(String trackId) throws JSONException {
        JSONArray r = query("SELECT coalesce(max(t),0) t FROM points WHERE trackId=?", trackId);
        return r.getJSONObject(0).getLong("t");
    }
}
