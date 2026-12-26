package cc.thepetals.gotoapp;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

final class Io {
    private Io() {}
    static byte[] readAll(InputStream in, int max) throws IOException {
        try (InputStream i = in; ByteArrayOutputStream o = new ByteArrayOutputStream()) {
            byte[] b = new byte[16384];
            for (int n; o.size() < max && (n = i.read(b)) > 0; ) o.write(b, 0, n);
            return o.toByteArray();
        }
    }
}
