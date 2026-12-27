package cc.thepetals.gotoapp;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.BatteryManager;

/** What the service must know when the app itself is not running. */
final class Prefs {
    private Prefs() {}
    static SharedPreferences of(Context c) { return c.getSharedPreferences("goto", Context.MODE_PRIVATE); }
    static boolean tracking(Context c) { return of(c).getBoolean("tracking", false); }
    /** Journeys start by themselves. Off: only a drive the user started is recorded, and the service ends with it. */
    static boolean auto(Context c) { return of(c).getBoolean("auto", true); }
    /** Battery charge in percent, or -1. */
    static int battery(Context c) {
        Intent i = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        int level = i == null ? -1 : i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), scale = i == null ? 100 : i.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        return level < 0 || scale <= 0 ? -1 : level * 100 / scale;
    }
    static boolean charging(Context c) {
        Intent i = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return i != null && i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }
    /** Battery saver: off, always on, or from 20 percent down while not charging. */
    static boolean saving(Context c) {
        String m = of(c).getString("saver", "off");
        if ("on".equals(m)) return true;
        int b = "low".equals(m) ? battery(c) : -1;
        return b >= 0 && b <= 20 && !charging(c);
    }
    static String trackId(Context c) { return of(c).getString("trackId", null); }
}
