package cc.thepetals.gotoapp;

/**
 * Decides, reading by reading, when a journey starts and ends. Same rules as Segmenter in
 * packages/shared/src/journey.ts; keep the two in step. No Android classes, so it is unit tested on a plain JVM.
 */
public final class JourneySegmenter {
    public enum Event { START, RECORD, END, IDLE }

    static final double MAX_USABLE_ACCURACY = 60, RADIUS = 100;
    private long splitMs;
    private boolean active, anchored;
    private double lat, lon;
    private long since;

    public JourneySegmenter(long splitMs, boolean active) { this.splitMs = splitMs; this.active = active; }

    public void setSplit(long ms) { splitMs = ms; }
    public boolean isActive() { return active; }

    /** How long there has been no real movement, in milliseconds. */
    public long stillFor(long t) { return anchored ? t - since : 0; }

    public Event feed(long t, double la, double lo, Double accuracy) {
        if (accuracy != null && accuracy > MAX_USABLE_ACCURACY) return active ? Event.RECORD : Event.IDLE;
        if (!anchored) { anchor(t, la, lo); return active ? Event.RECORD : Event.IDLE; }
        if (distance(lat, lon, la, lo) > Math.max(RADIUS, accuracy == null ? 0 : accuracy * 2)) {
            anchor(t, la, lo);
            if (!active) { active = true; return Event.START; }
            return Event.RECORD;
        }
        if (active && t - since >= splitMs) { active = false; return Event.END; }
        return active ? Event.RECORD : Event.IDLE;
    }

    private void anchor(long t, double la, double lo) { anchored = true; since = t; lat = la; lon = lo; }

    static double distance(double la1, double lo1, double la2, double lo2) {
        double r = Math.PI / 180, a = Math.sin((la2 - la1) * r / 2), b = Math.sin((lo2 - lo1) * r / 2);
        double s = a * a + Math.cos(la1 * r) * Math.cos(la2 * r) * b * b;
        return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)));
    }
}
