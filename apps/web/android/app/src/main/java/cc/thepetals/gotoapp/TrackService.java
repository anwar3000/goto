package cc.thepetals.gotoapp;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Records journeys while the screen is off or the app is closed. Runs only after the user turned recording on, and
 * always shows a notification. Only movement is stored. While nothing moves, GPS is off and the phone's motion sensor wakes it.
 * Every reading goes straight to the database, so a dead battery loses nothing.
 */
public final class TrackService extends Service implements LocationListener {
    static final String START = "start", STOP = "stop", ADD = "add";
    private static final String CHANNEL = "recording", TAG = "GoTo";
    private static final long SYNC_EVERY = 5 * 60000L, RESUME_WITHIN = 30 * 60000L, BEFORE = 5 * 60000L;

    interface Listener { void onFix(Fix f); void onTrack(String trackId, String ended); }
    static volatile Listener listener;
    static volatile boolean running;
    private static volatile boolean shown;
    static volatile boolean guiding;
    private static volatile TrackService self;
    /** On screen the position must stay live, so there is no sleeping then. */
    static void visible(boolean on) { shown = on; TrackService s = self; if (s != null) s.work.post(s::wake); }

    /** Directions need every second, whatever else is saved. */
    static void guide(boolean on) { guiding = on; TrackService s = self; if (s != null) s.work.post(s::guided); }
    private void guided() { if (!running) return; if (!guiding && !Prefs.tracking(this)) finish(); else { wake(); refresh(); } }
    /** Applies a changed setting to the running service. */
    static void adjust() { TrackService s = self; if (s != null) s.work.post(s::wake); }

    private HandlerThread thread;
    private Handler work;
    private LocationManager gps;
    private JourneySegmenter seg;
    private MoveFilter mover;
    private GotoDb db;
    private Fix last;
    private String trackId;
    private long interval = -1, baseInterval = 1000, awakeUntil;
    private boolean asleep;
    private Assist assist;
    private SensorManager sensors;
    private Sensor motion;
    /** Readings from before a journey was recognized, so its first steps are not lost. */
    private final ArrayDeque<Fix> before = new ArrayDeque<>();
    private Location rested;
    private PowerManager.WakeLock awake;
    private final TriggerEventListener moved = new TriggerEventListener() {
        @Override public void onTrigger(TriggerEvent e) {
            awake.acquire(10000); // until GPS keeps the phone awake itself
            work.post(TrackService.this::wake);
        }
    };
    /** Rough positions from phone masts and Wi-Fi, a second way to notice that the phone went somewhere. */
    private final LocationListener rough = new LocationListener() {
        @Override public void onLocationChanged(@NonNull Location l) { if (rested == null) rested = l; else expire(); if (rested.distanceTo(l) > Math.max(200, 2 * (l.getAccuracy() + rested.getAccuracy()))) wake(); }
        @Override public void onProviderEnabled(@NonNull String p) {}
        @Override public void onProviderDisabled(@NonNull String p) {}
        @SuppressWarnings("deprecation") @Override public void onStatusChanged(String p, int s, Bundle b) {}
    };

    @Override public void onCreate() {
        super.onCreate();
        db = GotoDb.get(this);
        gps = (LocationManager) getSystemService(LOCATION_SERVICE);
        thread = new HandlerThread("goto-recorder"); thread.start();
        work = new Handler(thread.getLooper());
        sensors = getSystemService(SensorManager.class); awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "goto:wake"); awake.setReferenceCounted(false); motion = sensors.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        assist = new Assist(this, l -> { Listener on = listener; heard = SystemClock.elapsedRealtime(); if (running && on != null) on.onFix(new Fix(l)); });
        self = this;
        NotificationChannel c = new NotificationChannel(CHANNEL, "Journey recording", NotificationManager.IMPORTANCE_LOW);
        c.setDescription("Shown while GoTo records your journeys"); c.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(c);
    }

    @Override public int onStartCommand(Intent in, int flags, int id) {
        String action = in == null ? START : in.getAction();
        if (STOP.equals(action)) { work.post(guiding ? this::pause : this::finish); return START_NOT_STICKY; }
        if (!allowed(this)) { Prefs.of(this).edit().putBoolean("tracking", false).apply(); stopSelf(); return START_NOT_STICKY; }
        try {
            ServiceCompat.startForeground(this, 1, notification(), Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0);
        } catch (RuntimeException e) { // the system refuses this from the background; recording resumes when the app is opened
            Log.w(TAG, "cannot start recording now", e); stopSelf(); return START_NOT_STICKY;
        }
        if (!ADD.equals(action) && !guiding && !Prefs.tracking(this)) { work.post(this::finish); return START_NOT_STICKY; } // restarted by the system, with nothing to do
        if (ADD.equals(action)) { work.post(this::addPlace); return START_STICKY; }
        boolean now = in != null && in.getBooleanExtra("immediately", false);
        work.post(() -> begin(now));
        return START_STICKY;
    }

    static boolean allowed(Context c) { return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED; }

    private void begin(boolean immediately) {
        baseInterval = Prefs.of(this).getLong("intervalMs", 1000);
        if (!running) {
            running = true;
            trackId = Prefs.trackId(this);
            mover = new MoveFilter(System.currentTimeMillis());
            try {
                if (trackId != null && (db.getRecord("track", trackId) == null || System.currentTimeMillis() - db.lastPointTime(trackId) > Math.max(RESUME_WITHIN, Prefs.of(this).getLong("splitMs", 0)))) close();
                if (trackId != null) mover = new MoveFilter(db.lastPointTime(trackId));
            } catch (JSONException e) { Log.w(TAG, "could not resume", e); trackId = null; }
            seg = new JourneySegmenter(Prefs.of(this).getLong("splitMs", 30 * 60000L), immediately || trackId != null);
            work.postDelayed(this::syncLoop, 60000);
        } else if (immediately && !seg.isActive()) seg = new JourneySegmenter(Prefs.of(this).getLong("splitMs", 30 * 60000L), true);
        seg.setSplit(Prefs.of(this).getLong("splitMs", 30 * 60000L));
        wake(); refresh();
        tell(null);
    }

    private long rate() { return guiding ? baseInterval : !Prefs.saving(this) ? baseInterval : shown ? 2000 : 5000; }

    /** Looks for movement for a few minutes. */
    private void wake() {
        if (!running) return;
        expire(); if (!running) return;
        if (asleep) { asleep = false; sensors.cancelTriggerSensor(moved, motion); gps.removeUpdates(rough); }
        awakeUntil = SystemClock.elapsedRealtime() + (Prefs.saving(this) ? 60000L : 180000L);
        assist.set(shown || guiding, thread.getLooper());
        listen(rate());
        settle(); watch();
    }
    /** Nothing going on and nobody looking: GPS off until the motion sensor, or a rough position elsewhere, says otherwise. */
    private void settle() {
        work.removeCallbacks(check);
        if (!running || asleep || shown || guiding) return;
        long left = awakeUntil - SystemClock.elapsedRealtime();
        // Parked during a journey: wait longer before sleeping, since most halts are short.
        if (seg.isActive()) left = Math.max(left, mover.movedAt() + (Prefs.saving(this) ? 2 : 10) * 60000L - System.currentTimeMillis());
        if (left > 0) { work.postDelayed(check, left); return; }
        if (motion == null || !sensors.requestTriggerSensor(moved, motion)) { if (!seg.isActive()) listen(15000); return; } // no such sensor: keep looking, less often
        asleep = true; interval = -1; rested = null; gps.removeUpdates(this);
        try { if (gps.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) gps.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 120000, 0, rough, thread.getLooper()); }
        catch (SecurityException | IllegalArgumentException e) { Log.w(TAG, "no rough position", e); }
    }
    private final Runnable check = this::settle;
    /** While someone is looking or being guided, silence from the receiver is not accepted: the request is made again, without stopping the search. */
    private long heard;
    private void watch() { work.removeCallbacks(heart); if (running && (shown || guiding)) { heard = SystemClock.elapsedRealtime(); work.postDelayed(heart, 5000); } }
    private final Runnable heart = this::beat;
    private void beat() {
        if (!running || !(shown || guiding)) return;
        if (SystemClock.elapsedRealtime() - heard > 12000) {
            Log.i(TAG, "position: quiet, asking again"); heard = SystemClock.elapsedRealtime();
            interval = -1; listen(rate()); assist.set(false, null); assist.set(true, thread.getLooper());
        }
        work.postDelayed(heart, 5000);
    }

    /** With GPS asleep nothing reports that a journey has ended, so the time since the last movement decides. */
    private void expire() {
        if (!running || trackId == null || !seg.isActive() || System.currentTimeMillis() - mover.movedAt() < Prefs.of(this).getLong("splitMs", 30 * 60000L)) return;
        try { seg = new JourneySegmenter(Prefs.of(this).getLong("splitMs", 30 * 60000L), false); before.clear(); ended(); } catch (JSONException e) { Log.w(TAG, "could not end the journey", e); }
    }
    private void ended() throws JSONException {
        close(); awakeUntil = 0;
        if (Prefs.auto(this)) return;
        Prefs.of(this).edit().putBoolean("tracking", false).apply(); if (guiding) refresh(); else finish(); tell(null);
    }

    /** Full rate on the move; slower when parked; slowest while waiting for the next journey. */
    private void listen(long ms) {
        if (ms == interval || !allowed(this)) return;
        interval = ms; // a second request from the same listener takes the place of the first
        try { gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, ms, 0, this, thread.getLooper()); }
        catch (SecurityException | IllegalArgumentException e) { Log.w(TAG, "GPS not available", e); interval = -1; }
    }

    @Override public void onLocationChanged(@NonNull Location l) {
        Fix f = new Fix(l);
        Listener on = listener;
        assist.satellite(); heard = SystemClock.elapsedRealtime();
        if (on != null) on.onFix(f);
        if (!Prefs.tracking(this)) { last = f; return; } // directions only: nothing is stored
        boolean waiting = !seg.isActive();
        if (waiting && f.acc != null && f.acc > 35) { last = f; return; } // indoors a weak position wanders: not a journey
        if (waiting) { before.add(f); while (f.t - before.peek().t > BEFORE) before.poll(); }
        try {
            switch (seg.feed(f.t, f.lat, f.lon, f.acc)) {
                case START: start(); break;
                case RECORD: if (trackId == null) open(f); else if (moves(f)) db.addPoint(trackId, f); break;
                case END: ended(); if (!running) return; break;
                default:
            }
        } catch (RuntimeException | JSONException e) { Log.e(TAG, "a reading could not be stored", e); }
        last = f;
        if (seg.isActive()) listen(f.t - mover.movedAt() > 180000 && !shown && !guiding ? 10000 : rate());
        settle();
    }
    private boolean moves(Fix f) { return mover.accept(f.t, f.lat, f.lon, f.speed, f.acc); }
    /** Opens a journey with the readings since the phone left the spot where it lay. */
    private void start() throws JSONException {
        Fix rest = before.peek(), from = rest;
        for (Fix b : before) if (JourneySegmenter.distance(rest.lat, rest.lon, b.lat, b.lon) < 30) from = b;
        open(from);
        for (Fix b : before) if (b.t > from.t && moves(b)) db.addPoint(trackId, b);
        before.clear();
    }
    @Override public void onProviderEnabled(@NonNull String p) {}
    @Override public void onProviderDisabled(@NonNull String p) {}
    @SuppressWarnings("deprecation") @Override public void onStatusChanged(String p, int s, Bundle b) {}

    private void open(Fix f) throws JSONException {
        trackId = UUID.randomUUID().toString();
        JSONObject t = new JSONObject().put("id", trackId).put("startedAt", f.t).put("endedAt", JSONObject.NULL)
            .put("tzOffset", TimeZone.getDefault().getOffset(f.t) / 60000).put("status", "recording").put("source", "android")
            .put("distance", 0).put("movingMs", 0).put("maxSpeed", 0).put("pointCount", 0)
            .put("start", new JSONObject().put("lat", f.lat).put("lon", f.lon));
        db.putRecord("track", trackId, t);
        mover = new MoveFilter(f.t); moves(f);
        db.addPoint(trackId, f);
        Prefs.of(this).edit().putString("trackId", trackId).apply();
        tell(null); refresh();
    }

    private void close() throws JSONException {
        String id = trackId; trackId = null;
        Prefs.of(this).edit().remove("trackId").apply();
        JSONObject t = id == null ? null : db.getRecord("track", id);
        if (t != null) {
            long end = db.lastPointTime(id);
            db.putRecord("track", id, t.put("endedAt", end > 0 ? end : t.getLong("startedAt")).put("status", "raw"));
        }
        tell(id); refresh();
        work.post(() -> NativeSync.push(this));
    }

    /** Recording ends while directions go on. */
    private void pause() {
        try { if (trackId != null) close(); } catch (JSONException e) { Log.w(TAG, "journey will be finished when the app opens", e); }
        seg = new JourneySegmenter(Prefs.of(this).getLong("splitMs", 30 * 60000L), false); before.clear(); refresh();
    }
    private void finish() {
        assist.set(false, null);
        work.removeCallbacks(check); work.removeCallbacks(heart); if (asleep) { asleep = false; sensors.cancelTriggerSensor(moved, motion); gps.removeUpdates(rough); }
        gps.removeUpdates(this); interval = -1;
        try { if (trackId != null) close(); } catch (JSONException e) { Log.w(TAG, "journey will be finished when the app opens", e); }
        running = false;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        work.post(this::stopSelf);
    }

    /** One touch from the notification, without unlocking or opening the app. */
    private void addPlace() {
        if (!running) begin(false);
        Fix f = last;
        if (f == null || System.currentTimeMillis() - f.t > 60000) { say("No GPS position yet. Try again in a moment."); return; }
        try {
            String id = UUID.randomUUID().toString();
            JSONObject p = new JSONObject().put("id", id).put("name", "Important Location").put("lat", f.lat).put("lon", f.lon).put("categoryIds", new JSONArray()).put("tags", new JSONArray())
                .put("favorite", false).put("source", "gps").put("createdAt", System.currentTimeMillis());
            if (f.acc != null) p.put("accuracy", f.acc);
            db.putRecord("poi", id, p);
            say("Place saved at " + android.text.format.DateFormat.getTimeFormat(this).format(new Date()));
        } catch (JSONException e) { Log.e(TAG, "place not saved", e); }
    }

    private void syncLoop() { if (!running) return; NativeSync.push(this); expire(); if (!running) return; work.postDelayed(this::syncLoop, Prefs.saving(this) ? 6 * SYNC_EVERY : SYNC_EVERY); }
    private void tell(String ended) { Listener on = listener; if (on != null) on.onTrack(trackId, ended); }
    private void refresh() { if (running) getSystemService(NotificationManager.class).notify(1, notification()); }
    private void say(String text) { note = text; refresh(); work.postDelayed(() -> { note = null; refresh(); }, 6000); }
    private String note;

    private Notification notification() {
        int f = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent app = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), f);
        PendingIntent add = PendingIntent.getForegroundService(this, 1, new Intent(this, TrackService.class).setAction(ADD), f);
        return new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_stat_goto).setColor(0xFF00603F)
            .setContentTitle(guiding ? "Navigating" : trackId != null ? "Recording your journey" : "Ready to record")
            .setContentText(note != null ? note : guiding && trackId == null ? "Directions go on while you use other apps" : trackId != null ? "Your journey is saved on this phone as you go" : "Starts by itself when you move")
            .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(app).setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "Add place", add).build();
    }

    @Override public void onDestroy() { self = null; assist.set(false, null); if (motion != null) sensors.cancelTriggerSensor(moved, motion); gps.removeUpdates(rough); gps.removeUpdates(this); running = false; thread.quitSafely(); super.onDestroy(); }
    @Override public IBinder onBind(Intent i) { return null; }
}
