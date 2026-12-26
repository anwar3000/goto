package cc.thepetals.gotoapp;

import android.content.Context;
import android.content.SharedPreferences;

/** What the service must know when the app itself is not running. */
final class Prefs {
    private Prefs() {}
    static SharedPreferences of(Context c) { return c.getSharedPreferences("goto", Context.MODE_PRIVATE); }
    static boolean tracking(Context c) { return of(c).getBoolean("tracking", false); }
    static String trackId(Context c) { return of(c).getString("trackId", null); }
}
