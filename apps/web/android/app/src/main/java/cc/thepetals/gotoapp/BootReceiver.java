package cc.thepetals.gotoapp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import androidx.core.content.ContextCompat;

/** Picks recording up again after a restart or an app update, if it was on and "all the time" location is allowed. */
public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        String a = i.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        if (!Prefs.tracking(c) || !GotoPlugin.backgroundAllowed(c)) return;
        try { ContextCompat.startForegroundService(c, new Intent(c, TrackService.class).setAction(TrackService.START)); }
        catch (RuntimeException e) { Log.w("GoTo", "recording resumes when the app is opened", e); }
    }
}
