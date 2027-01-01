package cc.thepetals.gotoapp;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import android.view.WindowManager;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Everything the web side asks of the phone. The TypeScript face of it is apps/web/src/lib/native.ts. */
@CapacitorPlugin(name = "Goto", permissions = {
    @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
    @Permission(alias = "background", strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION }),
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
})
public final class GotoPlugin extends Plugin implements LocationListener, TrackService.Listener {
    private interface Job { void run() throws Exception; }
    /** Database work keeps its order; network work must not hold it up. */
    private final ExecutorService disk = Executors.newSingleThreadExecutor(), net = Executors.newCachedThreadPool();
    private LocationManager gps;
    private Voice voice;
    private Assist assist;
    private boolean wanted, listening;
    private String shared;

    private static void on(ExecutorService e, PluginCall c, Job j) { e.execute(() -> { try { j.run(); } catch (Exception x) { c.reject(x.getMessage() == null ? x.toString() : x.getMessage()); } }); }

    @Override public void load() {
        gps = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        voice = new Voice(getContext(), p -> { JSObject o = new JSObject(); o.put("problem", p); notifyListeners("voice", o); });
        assist = new Assist(getContext(), l -> { if (!TrackService.running) notifyListeners("location", new Fix(l).json()); });
        getActivity().setVolumeControlStream(AudioManager.STREAM_MUSIC); // the volume keys set the loudness of the directions
        TrackService.listener = this; TrackService.visible(true);
        take(getActivity().getIntent());
    }
    @Override protected void handleOnDestroy() { if (TrackService.listener == this) TrackService.listener = null; TrackService.guide(false); TrackService.visible(false); listen(false); voice.close(); disk.shutdown(); net.shutdown(); }

    // ---- storage ----
    @PluginMethod public void dbExec(PluginCall c) { on(disk, c, () -> { GotoDb.get(getContext()).run(c.getArray("statements")); c.resolve(); }); }
    @PluginMethod public void dbQuery(PluginCall c) { on(disk, c, () -> { JSObject o = new JSObject(); o.put("rows", GotoDb.get(getContext()).query(c.getString("sql"), c.getArray("args"))); c.resolve(o); }); }

    private File media(PluginCall c) {
        String id = c.getString("id", "");
        if (!id.matches("[0-9a-fA-F-]{36}")) throw new IllegalArgumentException("bad id");
        File d = new File(getContext().getFilesDir(), "media"); d.mkdirs();
        return new File(d, id);
    }
    @PluginMethod public void mediaWrite(PluginCall c) { on(disk, c, () -> {
        File f = media(c), part = new File(f.getPath() + ".part");
        try (FileOutputStream o = new FileOutputStream(part)) { o.write(Base64.decode(c.getString("base64", ""), Base64.DEFAULT)); o.getFD().sync(); }
        if (!part.renameTo(f)) throw new java.io.IOException("The file could not be saved. Is the phone full?");
        c.resolve();
    }); }
    @PluginMethod public void mediaRead(PluginCall c) { on(disk, c, () -> { File f = media(c); JSObject o = new JSObject(); o.put("base64", f.exists() ? Base64.encodeToString(Io.readAll(new FileInputStream(f), Integer.MAX_VALUE), Base64.NO_WRAP) : org.json.JSONObject.NULL); c.resolve(o); }); }
    @PluginMethod public void mediaDelete(PluginCall c) { on(disk, c, () -> { media(c).delete(); c.resolve(); }); }

    // ---- permissions ----
    private boolean has(String p) { return ContextCompat.checkSelfPermission(getContext(), p) == PackageManager.PERMISSION_GRANTED; }
    @PluginMethod public void requestLocation(PluginCall c) { if (has(Manifest.permission.ACCESS_FINE_LOCATION)) location(c); else requestPermissionForAlias("location", c, "location"); }
    @PermissionCallback private void location(PluginCall c) {
        JSObject o = new JSObject(); boolean fine = has(Manifest.permission.ACCESS_FINE_LOCATION);
        o.put("granted", fine || has(Manifest.permission.ACCESS_COARSE_LOCATION)); o.put("precise", fine); c.resolve(o);
    }
    static boolean backgroundAllowed(Context c) { return Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED; }
    @PluginMethod public void requestBackground(PluginCall c) { if (backgroundAllowed(getContext())) background(c); else requestPermissionForAlias("background", c, "background"); }
    @PermissionCallback private void background(PluginCall c) { JSObject o = new JSObject(); o.put("granted", backgroundAllowed(getContext())); c.resolve(o); }
    @SuppressLint("BatteryLife") @PluginMethod public void batterySettings(PluginCall c) { getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); c.resolve(); }

    // ---- live position while the app is on screen ----
    @PluginMethod public void startLocation(PluginCall c) { wanted = true; getActivity().runOnUiThread(() -> { listen(true); c.resolve(); }); }
    @PluginMethod public void stopLocation(PluginCall c) { wanted = false; getActivity().runOnUiThread(() -> { listen(false); c.resolve(); }); }
    private void listen(boolean on) {
        if (listening == on) return;
        if (!on) { gps.removeUpdates(this); assist.set(false, null); listening = false; return; }
        if (!has(Manifest.permission.ACCESS_COARSE_LOCATION)) return;
        try {
            boolean fine = has(Manifest.permission.ACCESS_FINE_LOCATION);
            String quick = Build.VERSION.SDK_INT >= 31 && gps.hasProvider(LocationManager.FUSED_PROVIDER) ? LocationManager.FUSED_PROVIDER : LocationManager.NETWORK_PROVIDER;
            Location known = gps.getLastKnownLocation(quick);
            if (known != null && System.currentTimeMillis() - known.getTime() < 60000) onLocationChanged(known);
            gps.requestLocationUpdates(fine ? LocationManager.GPS_PROVIDER : quick, 1000, 0, this, Looper.getMainLooper());
            if (fine) assist.set(true, Looper.getMainLooper());
            listening = true;
        } catch (SecurityException | IllegalArgumentException e) { android.util.Log.w("GoTo", "no location provider", e); }
    }
    @Override protected void handleOnResume() { TrackService.visible(true); if (wanted) listen(true); }
    /** In the background only the recording service, with its notification, may use GPS. */
    @Override protected void handleOnPause() { TrackService.visible(false); listen(false); }
    @Override public void onLocationChanged(@NonNull Location l) { if (LocationManager.GPS_PROVIDER.equals(l.getProvider())) assist.satellite(); if (!TrackService.running) notifyListeners("location", new Fix(l).json()); }
    @Override public void onProviderEnabled(@NonNull String p) {}
    @Override public void onProviderDisabled(@NonNull String p) {}
    @SuppressWarnings("deprecation") @Override public void onStatusChanged(String p, int s, Bundle b) {}

    // ---- recording ----
    @Override public void onFix(Fix f) { notifyListeners("location", f.json()); }
    @Override public void onTrack(String id, String ended) { JSObject o = new JSObject(); o.put("trackId", id == null ? org.json.JSONObject.NULL : id); o.put("ended", ended == null ? org.json.JSONObject.NULL : ended); notifyListeners("track", o); }

    @PluginMethod public void startTracking(PluginCall c) {
        if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) { c.reject("Recording needs precise location. Allow it in the app permissions."); return; }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) requestPermissionForAlias("notifications", c, "begin"); else begin(c);
    }
    /** Recording works without the notification permission too; Android then lists it under active apps instead. */
    @PermissionCallback private void begin(PluginCall c) {
        Prefs.of(getContext()).edit().putBoolean("tracking", true).putBoolean("auto", c.getBoolean("auto", true)).putLong("splitMs", c.getInt("splitMinutes", 30) * 60000L).putLong("intervalMs", c.getInt("intervalMs", 1000)).apply();
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), TrackService.class).setAction(TrackService.START).putExtra("immediately", c.getBoolean("immediately", false)));
        trackingStatus(c);
    }
    @PluginMethod public void stopTracking(PluginCall c) {
        Prefs.of(getContext()).edit().putBoolean("tracking", false).apply();
        if (!TrackService.running) { trackingStatus(c); return; }
        getContext().startService(new Intent(getContext(), TrackService.class).setAction(TrackService.STOP));
        on(net, c, () -> { for (int i = 0; i < 60 && TrackService.running && (!TrackService.guiding || Prefs.trackId(getContext()) != null); i++) Thread.sleep(50); trackingStatus(c); });
    }
    @PluginMethod public void trackingStatus(PluginCall c) {
        Context x = getContext(); JSObject o = new JSObject(); String id = Prefs.trackId(x); boolean on = Prefs.tracking(x);
        // Recording was on but the system ended the service: start it again now that the app is open.
        if (on && !TrackService.running && TrackService.allowed(x)) { try { ContextCompat.startForegroundService(x, new Intent(x, TrackService.class).setAction(TrackService.START)); } catch (RuntimeException e) { android.util.Log.w("GoTo", "will retry", e); } }
        o.put("battery", Prefs.battery(x)); o.put("saving", Prefs.saving(x));
        o.put("on", on); o.put("trackId", on && id != null ? id : org.json.JSONObject.NULL); o.put("background", backgroundAllowed(x));
        o.put("batteryExempt", ((PowerManager) x.getSystemService(Context.POWER_SERVICE)).isIgnoringBatteryOptimizations(x.getPackageName())); c.resolve(o);
    }
    @PluginMethod public void configurePower(PluginCall c) { Prefs.of(getContext()).edit().putString("saver", c.getString("saver", "off")).apply(); TrackService.adjust(); trackingStatus(c); }
    @PluginMethod public void configureSync(PluginCall c) { Prefs.of(getContext()).edit().putString("syncUrl", c.getString("url", "")).putString("syncToken", c.getString("token", "")).putString("deviceId", c.getString("deviceId", "")).apply(); c.resolve(); }

    // ---- links, sharing, voice ----
    @PluginMethod public void resolveRedirect(PluginCall c) { on(net, c, () -> {
        URL u = new URL(c.getString("url", "")); String body = "";
        for (int hop = 0; hop < 7; hop++) {
            if ("http".equals(u.getProtocol())) u = new URL("https", u.getHost(), u.getFile());
            if (!"https".equals(u.getProtocol())) throw new IllegalArgumentException("Only web links can be opened.");
            HttpURLConnection h = (HttpURLConnection) u.openConnection();
            try {
                h.setInstanceFollowRedirects(false); h.setConnectTimeout(10000); h.setReadTimeout(10000); h.setRequestProperty("User-Agent", "Mozilla/5.0 (compatible; GoTo/1.0)"); h.setRequestProperty("Accept-Language", "en");
                int s = h.getResponseCode(); String next = h.getHeaderField("Location");
                if (s >= 300 && s < 400 && next != null) { u = new URL(u, next); continue; }
                if (s == 200) body = new String(Io.readAll(h.getInputStream(), 1_500_000), StandardCharsets.UTF_8);
                break;
            } finally { h.disconnect(); }
        }
        JSObject o = new JSObject(); o.put("url", u.toString()); o.put("body", body); c.resolve(o);
    }); }

    @PluginMethod public void speak(PluginCall c) { voice.say(c.getString("text", "")); c.resolve(); }
    @PluginMethod public void voiceSettings(PluginCall c) { try { getActivity().startActivity(new Intent("com.android.settings.TTS_SETTINGS")); } catch (ActivityNotFoundException e) { getActivity().startActivity(new Intent(Settings.ACTION_SETTINGS)); } c.resolve(); }
    /** Directions go on with another app in front or the screen off. For that Android wants the service, also when nothing is recorded. */
    private void guide(boolean on) {
        TrackService.guide(on); Context x = getContext();
        if (on && !TrackService.running && TrackService.allowed(x)) try { ContextCompat.startForegroundService(x, new Intent(x, TrackService.class).setAction(TrackService.START)); } catch (RuntimeException e) { android.util.Log.w("GoTo", "directions only while on screen", e); }
    }
    @PluginMethod public void keepAwake(PluginCall c) { boolean on = c.getBoolean("on", false); if (on) voice.prepare(); guide(on); getActivity().runOnUiThread(() -> { if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); c.resolve(); }); }
    @PluginMethod public void openUrl(PluginCall c) {
        Uri u = Uri.parse(c.getString("url", "")); JSObject o = new JSObject(); boolean ok = false;
        if ("https".equals(u.getScheme()) || "geo".equals(u.getScheme())) try {
            Intent i = new Intent(Intent.ACTION_VIEW, u);
            // GoTo opens geo: links as well, so ask which app instead of opening itself.
            if ("geo".equals(u.getScheme())) { i = Intent.createChooser(i, "Navigate with"); i.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new android.content.ComponentName[] { new android.content.ComponentName(getContext(), MainActivity.class) }); }
            // GoTo may be set to open map links too, so hand Google's to Google Maps by name.
            String host = String.valueOf(u.getHost());
            if (host.endsWith("google.com") && String.valueOf(u.getPath()).startsWith("/maps")) try { getActivity().startActivity(new Intent(i).setPackage("com.google.android.apps.maps")); ok = true; } catch (ActivityNotFoundException e) { i = Intent.createChooser(i, null); i.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new android.content.ComponentName[] { new android.content.ComponentName(getContext(), MainActivity.class) }); }
            if (!ok) { getActivity().startActivity(i); ok = true; }
        } catch (ActivityNotFoundException e) { /* reported to the caller */ }
        o.put("opened", ok); c.resolve(o);
    }
    @PluginMethod public void shareText(PluginCall c) { getActivity().startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, c.getString("title", "")).putExtra(Intent.EXTRA_TEXT, c.getString("text", "")), null)); c.resolve(); }
    @PluginMethod public void shareFile(PluginCall c) { on(net, c, () -> {
        File d = new File(getContext().getCacheDir(), "share"); d.mkdirs();
        File f = new File(d, c.getString("name", "GoTo").replaceAll("[/\\\\\\x00-\\x1f]", " "));
        try (FileOutputStream o = new FileOutputStream(f)) { o.write(c.getString("text", "").getBytes(StandardCharsets.UTF_8)); }
        Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
        Intent i = new Intent(Intent.ACTION_SEND).setType(c.getString("mime", "application/octet-stream")).putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.setClipData(android.content.ClipData.newRawUri(null, u));
        getActivity().startActivity(Intent.createChooser(i, "Save or send")); c.resolve();
    }); }

    private void take(Intent i) {
        if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        if (Intent.ACTION_SEND.equals(i.getAction())) { String s = i.getStringExtra(Intent.EXTRA_SUBJECT), t = i.getStringExtra(Intent.EXTRA_TEXT); shared = t == null ? null : s == null || t.contains(s) ? t : s + "\n" + t; }
        else if (Intent.ACTION_PROCESS_TEXT.equals(i.getAction())) { CharSequence t = i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT); shared = t == null ? null : t.toString(); }
        else if (Intent.ACTION_VIEW.equals(i.getAction()) && i.getData() != null) shared = i.getDataString();
    }
    @Override protected void handleOnNewIntent(Intent i) { super.handleOnNewIntent(i); take(i); if (shared != null) notifyListeners("shared", new JSObject()); }
    @PluginMethod public void takeShared(PluginCall c) { JSObject o = new JSObject(); o.put("text", shared == null ? org.json.JSONObject.NULL : shared); shared = null; c.resolve(o); }
    @PluginMethod public void appInfo(PluginCall c) { on(net, c, () -> { PackageInfo p = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0); JSObject o = new JSObject(); o.put("version", p.versionName); o.put("build", PackageInfoCompat.getLongVersionCode(p)); c.resolve(o); }); }
}
