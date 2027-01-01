package cc.thepetals.gotoapp;

import android.content.Context;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.LocationRequest;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.NonNull;
import java.util.function.Consumer;

/**
 * Stands in while satellites are out of reach: indoors, between high buildings, in the first seconds.
 * Uses the phone's combined position (satellites, Wi-Fi, masts, sensors). For showing only, never for recording.
 */
final class Assist implements LocationListener {
    private final LocationManager gps; private final Consumer<Location> out;
    private boolean on; private volatile long satellite = -60000;
    Assist(Context c, Consumer<Location> out) { gps = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE); this.out = out; }

    /** Satellites answered, so no help is needed for now. */
    void satellite() { satellite = SystemClock.elapsedRealtime(); }
    void set(boolean want, Looper looper) {
        if (want == on) return;
        if (!want) { on = false; gps.removeUpdates(this); return; }
        try {
            if (Build.VERSION.SDK_INT >= 31 && gps.hasProvider(LocationManager.FUSED_PROVIDER)) gps.requestLocationUpdates(LocationManager.FUSED_PROVIDER, new LocationRequest.Builder(1000).setQuality(LocationRequest.QUALITY_HIGH_ACCURACY).build(), new android.os.Handler(looper)::post, this);
            else gps.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 2000, 0, this, looper);
            on = true;
        } catch (SecurityException | IllegalArgumentException e) { Log.w("GoTo", "no combined position", e); }
    }
    @Override public void onLocationChanged(@NonNull Location l) { if (on && SystemClock.elapsedRealtime() - satellite > 4000 && l.hasAccuracy() && l.getAccuracy() <= 150) out.accept(l); }
    @Override public void onProviderEnabled(@NonNull String p) {}
    @Override public void onProviderDisabled(@NonNull String p) {}
    @SuppressWarnings("deprecation") @Override public void onStatusChanged(String p, int s, Bundle b) {}
}
