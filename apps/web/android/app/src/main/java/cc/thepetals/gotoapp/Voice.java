package cc.thepetals.gotoapp;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import java.util.Locale;
import java.util.function.Consumer;

/**
 * Spoken directions. The engine takes a moment to load, so the latest text waits for it instead of being lost,
 * and an engine that stopped answering is loaded again. Music is turned down while GoTo speaks.
 */
final class Voice {
    private static final AudioAttributes GUIDE = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private final Context context; private final Consumer<String> problem; private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioManager audio;
    private AudioFocusRequest focus;
    private TextToSpeech tts;
    private boolean ready; private int failed; private String waiting;

    Voice(Context c, Consumer<String> problem) { context = c.getApplicationContext(); this.problem = problem; audio = c.getSystemService(AudioManager.class); }

    void prepare() { main.post(this::load); }
    void say(String text) { main.post(() -> { if (ready) speak(text); else { waiting = text; load(); } }); }
    void close() { main.post(() -> { drop(); waiting = null; }); }

    private void drop() { quiet(); ready = false; if (tts != null) tts.shutdown(); tts = null; }
    private void load() {
        if (tts != null) return;
        TextToSpeech[] mine = new TextToSpeech[1];
        // Always answered later, never from inside the constructor.
        mine[0] = tts = new TextToSpeech(context, s -> main.post(() -> { if (tts == mine[0] && tts != null) loaded(s); }));
    }
    private void loaded(int status) {
        if (status != TextToSpeech.SUCCESS) { trouble("engine did not load"); return; }
        // The directions are in English. Without such a voice, whatever the phone speaks is better than silence.
        Locale own = Locale.getDefault(); boolean ok = false;
        for (Locale l : new Locale[] { "en".equals(own.getLanguage()) ? own : Locale.ENGLISH, Locale.US, Locale.UK, own }) if (tts.setLanguage(l) >= TextToSpeech.LANG_AVAILABLE) { ok = true; break; }
        if (!ok) { trouble("no voice installed"); return; }
        tts.setAudioAttributes(GUIDE);
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) { Log.i("GoTo", "voice: speaking"); failed = 0; }
            @Override public void onDone(String id) { Log.i("GoTo", "voice: done"); main.post(Voice.this::quiet); }
            @SuppressWarnings("deprecation") @Override public void onError(String id) { main.post(() -> trouble("engine error")); }
        });
        ready = true; Log.i("GoTo", "voice: ready");
        String t = waiting; waiting = null; if (t != null) speak(t);
    }
    private void speak(String text) {
        if (audio.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) problem.accept("volume");
        if (focus == null) { focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(GUIDE).build(); audio.requestAudioFocus(focus); }
        if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "goto") == TextToSpeech.SUCCESS) return;
        drop(); waiting = text; trouble("engine gone");
    }
    /** Tries once more with a fresh engine, then says so on the screen. */
    private void trouble(String why) {
        Log.w("GoTo", "voice: " + why); drop();
        if (++failed <= 2) main.postDelayed(this::load, 500); else problem.accept("engine");
    }
    private void quiet() { if (focus != null) { audio.abandonAudioFocusRequest(focus); focus = null; } }
}
