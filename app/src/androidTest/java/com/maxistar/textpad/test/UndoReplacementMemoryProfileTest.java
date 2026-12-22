package com.maxistar.textpad.test;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.assertEquals;

import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Debug;
import android.preference.PreferenceManager;
import android.provider.MediaStore;
import android.widget.EditText;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.maxistar.textpad.R;
import com.maxistar.textpad.ServiceLocator;
import com.maxistar.textpad.activities.EditorActivity;
import com.maxistar.textpad.recovery.RecoveryKeys;
import com.maxistar.textpad.recovery.RecoveryMetadata;
import com.maxistar.textpad.recovery.RecoveryRepository;
import com.maxistar.textpad.service.SettingsService;

import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/** Opt-in comparison of real file opening and recovery restoration. */
@RunWith(AndroidJUnit4.class)
public class UndoReplacementMemoryProfileTest {
    @Test
    public void profileLargeFileOpeningAndRestoration() throws Exception {
        Assume.assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        Assume.assumeTrue("true".equals(InstrumentationRegistry.getArguments()
                .getString("profileUndoReplacement")));
        Context context = ApplicationProvider.getApplicationContext();
        PreferenceManager.getDefaultSharedPreferences(context).edit()
                .putBoolean(SettingsService.SETTING_OPEN_LAST_FILE, false)
                .putBoolean(SettingsService.SETTING_AUTO_SAVE_CURRENT_FILE, false)
                .putBoolean(SettingsService.SETTING_USE_SIMPLE_SCROLLING, true).commit();
        ServiceLocator.getInstance().getSettingsService(context).reloadSettings(context);
        clearRecovery(context);

        StringBuilder builder = new StringBuilder(1_048_600);
        while (builder.length() < 1_048_576) builder.append("0123456789abcdef\n");
        String content = builder.substring(0, 1_048_576);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, "textpad-undo-profile-" + System.nanoTime() + ".txt");
        values.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/TextPadTests");
        Uri uri = context.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IllegalStateException("Could not create profile file");
        try {
            try (OutputStream output = context.getContentResolver().openOutputStream(uri, "wt")) {
                if (output == null) throw new IllegalStateException("Could not write profile file");
                output.write(content.getBytes(StandardCharsets.UTF_8));
            }
            Intent intent = new Intent(context, EditorActivity.class).setAction(Intent.ACTION_VIEW).setData(uri);
            System.gc();
            try (HeapSample sample = new HeapSample("open");
                 ActivityScenario<EditorActivity> scenario = ActivityScenario.launch(intent)) {
                scenario.onActivity(activity -> assertEquals(content.length(),
                        ((EditText) activity.findViewById(R.id.editText1)).length()));
                sample.report();
            }

            clearRecovery(context);
            String key = RecoveryKeys.forDocumentUri(uri.toString());
            RecoveryMetadata metadata = new RecoveryMetadata(key, uri.toString(), "profile.txt",
                    false, "UTF-8", false, null, null, null, 0, 0, 0, 0, 1);
            new RecoveryRepository(context).write(metadata, content);
            try (ActivityScenario<EditorActivity> scenario = ActivityScenario.launch(intent)) {
                System.gc();
                try (HeapSample sample = new HeapSample("restore")) {
                    onView(withText(R.string.Restore)).perform(click());
                    scenario.onActivity(activity -> assertEquals(content.length(),
                            ((EditText) activity.findViewById(R.id.editText1)).length()));
                    sample.report();
                }
            }
        } finally {
            clearRecovery(context);
            context.getContentResolver().delete(uri, null, null);
        }
    }

    private static void clearRecovery(Context context) {
        context.getSharedPreferences("editor_recovery", Context.MODE_PRIVATE).edit().clear().commit();
        delete(new RecoveryRepository(context).getDirectoryForTests());
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        file.delete();
    }

    private static final class HeapSample implements AutoCloseable {
        private final String label;
        private final long baseline = used();
        private final long allocations = stat("art.gc.bytes-allocated");
        private final AtomicBoolean running = new AtomicBoolean(true);
        private final AtomicLong peak = new AtomicLong(baseline);
        private final Thread sampler = new Thread(() -> {
            while (running.get()) {
                peak.accumulateAndGet(used(), Math::max);
                try { Thread.sleep(2); } catch (InterruptedException ignored) { return; }
            }
        }, "undo-replacement-heap-sampler");

        HeapSample(String label) { this.label = label; sampler.start(); }

        void report() {
            peak.accumulateAndGet(used(), Math::max);
            String value = "UndoMemoryProfile " + label + " baseline=" + baseline
                    + " peak=" + peak.get() + " allocated="
                    + (stat("art.gc.bytes-allocated") - allocations);
            android.util.Log.i("UndoMemoryProfile", value);
            Bundle status = new Bundle();
            status.putString("stream", value + "\n");
            InstrumentationRegistry.getInstrumentation().sendStatus(0, status);
        }

        @Override public void close() throws InterruptedException { running.set(false); sampler.join(); }
        private static long used() { Runtime r = Runtime.getRuntime(); return r.totalMemory() - r.freeMemory(); }
        private static long stat(String name) {
            String value = Debug.getRuntimeStat(name);
            return value == null ? 0 : Long.parseLong(value);
        }
    }
}
