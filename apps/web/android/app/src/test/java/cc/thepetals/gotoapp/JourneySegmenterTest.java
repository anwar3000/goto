package cc.thepetals.gotoapp;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

public class JourneySegmenterTest {
    private static final double M = 1 / 111195.0;

    @Test public void splitsJourneysOnLongStays() {
        JourneySegmenter g = new JourneySegmenter(30 * 60000L, false);
        List<JourneySegmenter.Event> seen = new ArrayList<>();
        long t = 0; double la = 8;
        note(seen, g.feed(t, la, 76, 5.0));
        for (int i = 0; i < 20; i++) { t += 5000; la += 60 * M; note(seen, g.feed(t, la, 76, 5.0)); }
        for (int i = 0; i < 40; i++) { t += 60000; note(seen, g.feed(t, la + (i % 2) * 10 * M, 76, 5.0)); }
        for (int i = 0; i < 5; i++) { t += 5000; la += 60 * M; note(seen, g.feed(t, la, 76, 5.0)); }
        JourneySegmenter.Event I = JourneySegmenter.Event.IDLE, S = JourneySegmenter.Event.START, R = JourneySegmenter.Event.RECORD, E = JourneySegmenter.Event.END;
        assertEquals(Arrays.asList(I, S, R, E, I, S, R), seen);
    }

    @Test public void poorReadingsNeverStartAJourney() {
        JourneySegmenter g = new JourneySegmenter(60000, false);
        g.feed(0, 8, 76, 5.0);
        assertEquals(JourneySegmenter.Event.IDLE, g.feed(1000, 9, 77, 500.0));
    }

    private static void note(List<JourneySegmenter.Event> l, JourneySegmenter.Event e) { if (l.isEmpty() || l.get(l.size() - 1) != e) l.add(e); }
}
