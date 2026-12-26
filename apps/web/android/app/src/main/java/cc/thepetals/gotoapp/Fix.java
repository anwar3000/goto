package cc.thepetals.gotoapp;

import android.location.Location;
import com.getcapacitor.JSObject;
import org.json.JSONObject;

/** One GPS reading. Fields the receiver did not report stay null instead of becoming zero. */
final class Fix {
    final long t; final double lat, lon; final Double speed, heading, acc, alt;

    Fix(Location l) {
        t = l.getTime(); lat = l.getLatitude(); lon = l.getLongitude();
        speed = l.hasSpeed() ? (double) l.getSpeed() : null;
        heading = l.hasBearing() ? (double) l.getBearing() : null;
        acc = l.hasAccuracy() ? (double) l.getAccuracy() : null;
        alt = l.hasAltitude() ? l.getAltitude() : null;
    }

    JSObject json() {
        JSObject o = new JSObject();
        o.put("t", t); o.put("lat", lat); o.put("lon", lon);
        o.put("speed", or(speed)); o.put("heading", or(heading)); o.put("acc", or(acc)); o.put("alt", or(alt));
        return o;
    }
    private static Object or(Double d) { return d == null ? JSONObject.NULL : d; }
}
