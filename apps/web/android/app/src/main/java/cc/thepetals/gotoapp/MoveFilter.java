package cc.thepetals.gotoapp;

/** Lets through only readings of real movement. Same rules as MoveFilter in packages/shared/src/journey.ts; keep the two in step. */
public final class MoveFilter {
    private boolean any;
    private double lat, lon;
    private long movedAt;

    public MoveFilter(long movedAt) { this.movedAt = movedAt; }
    /** When the phone last really moved. */
    public long movedAt() { return movedAt; }

    public boolean accept(long t, double la, double lo, Double speed, Double acc) {
        double a = acc == null ? 0 : acc;
        boolean moving = !any || (speed != null && speed > 0.8 && a <= 30) || JourneySegmenter.distance(lat, lon, la, lo) > Math.max(12, a);
        if (moving) { any = true; lat = la; lon = lo; movedAt = t; }
        return moving;
    }
}
