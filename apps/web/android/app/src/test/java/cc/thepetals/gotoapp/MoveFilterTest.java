package cc.thepetals.gotoapp;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MoveFilterTest {
    private static final double M = 1 / 111195.0;

    @Test public void keepsMovementOnly() {
        MoveFilter m = new MoveFilter(0);
        assertTrue(m.accept(1000, 8, 76, 0.0, 5.0));
        for (int i = 1; i < 100; i++) assertFalse(m.accept(1000 + i * 1000, 8 + (i % 3) * 3 * M, 76, 0.2, 5.0)); // parked, GPS wandering
        assertEquals(1000, m.movedAt());
        assertTrue(m.accept(200000, 8 + 2 * M, 76, 1.3, 5.0)); // walking off
        assertTrue(m.accept(201000, 8 + 20 * M, 76, null, 5.0)); // no speed, but somewhere else
        assertFalse(m.accept(202000, 8 + 50 * M, 76, 3.0, 45.0)); // a weak reading indoors
    }
}
