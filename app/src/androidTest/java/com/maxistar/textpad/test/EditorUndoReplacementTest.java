package com.maxistar.textpad.test;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.*;

import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.preference.PreferenceManager;
import android.provider.MediaStore;
import android.text.Editable;
import android.text.SpannableStringBuilder;
import android.text.TextWatcher;
import android.widget.EditText;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.maxistar.textpad.R;
import com.maxistar.textpad.ServiceLocator;
import com.maxistar.textpad.activities.EditorActivity;
import com.maxistar.textpad.recovery.RecoveryKeys;
import com.maxistar.textpad.recovery.RecoveryMetadata;
import com.maxistar.textpad.recovery.RecoveryRepository;
import com.maxistar.textpad.service.SettingsService;
import com.maxistar.textpad.utils.EditTextUndoRedo;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

@RunWith(AndroidJUnit4.class)
public class EditorUndoReplacementTest {
    private Context context;
    private final AtomicInteger historyCopies = new AtomicInteger();

    @Before public void setUp() {
        context = ApplicationProvider.getApplicationContext();
        clearRecovery();
        PreferenceManager.getDefaultSharedPreferences(context).edit()
                .putBoolean(SettingsService.SETTING_OPEN_LAST_FILE, false)
                .putBoolean(SettingsService.SETTING_AUTO_SAVE_CURRENT_FILE, false).commit();
        ServiceLocator.getInstance().getSettingsService(context).reloadSettings(context);
    }

    @After public void tearDown() { clearRecovery(); }

    @Test public void openReloadAndClearSkipHistoryCopiesAndPreserveUserUndo() throws Exception {
        Assume.assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        String content = document(150_000);
        Uri uri = createDocument(content);
        try (ActivityScenario<EditorActivity> scenario = ActivityScenario.launch(EditorActivity.class)) {
            scenario.onActivity(activity -> {
                EditText editor = installCountingEditable(activity);
                EditTextUndoRedo undo = undo(activity);
                editor.setText("old document");
                assertTrue("ordinary edits must be observable", historyCopies.get() > 0);
                historyCopies.set(0);
                invoke(activity, "openNamedFileDirect", Uri.class, uri);
                assertEquals(content, editor.getText().toString());
                assertEquals("opening must not copy undo fragments", 0, historyCopies.get());
                assertFreshHistoryAndUserEdit(editor, undo);

                editor.getText().delete(0, editor.length() - 1);
                assertTrue(((CharSequence) beforeChange(undo)).length() > 100_000);
                historyCopies.set(0);
                invoke(activity, "applyExternalDocument", byte[].class, content.getBytes(StandardCharsets.UTF_8));
                assertEquals("external reload must not copy undo fragments", 0, historyCopies.get());
                assertNull("reload must release the prior large fragment", beforeChange(undo));
                assertFreshHistoryAndUserEdit(editor, undo);

                historyCopies.set(0);
                activity.clearFile();
                assertEquals("clearing must not copy undo fragments", 0, historyCopies.get());
                assertEquals("", editor.getText().toString());
                assertFalse(undo.getCanUndo());
                assertFalse(undo.getCanRedo());
                assertNull("reset must release previous change fragment", beforeChange(undo));
            });
        } finally {
            context.getContentResolver().delete(uri, null, null);
        }
    }

    @Test public void restoringDraftSkipsHistoryCopiesAndAllowsUndo() throws Exception {
        String uri = "content://undo-replacement-test/document/notes.txt";
        String key = RecoveryKeys.forDocumentUri(uri);
        String content = document(150_000);
        RecoveryMetadata metadata = new RecoveryMetadata(key, uri, "notes.txt", false, "UTF-8",
                false, null, null, null, 0, 0, 0, 0, 1);
        new RecoveryRepository(context).write(metadata, content);
        Intent intent = new Intent(context, EditorActivity.class).setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(uri));
        try (ActivityScenario<EditorActivity> scenario = ActivityScenario.launch(intent)) {
            scenario.onActivity(activity -> { installCountingEditable(activity); historyCopies.set(0); });
            onView(withText(R.string.Restore)).perform(click());
            scenario.onActivity(activity -> {
                EditText editor = activity.findViewById(R.id.editText1);
                assertEquals(content, editor.getText().toString());
                assertEquals("recovery must not copy undo fragments", 0, historyCopies.get());
                assertTrue("restored content remains changed", changed(activity));
                assertFreshHistoryAndUserEdit(editor, undo(activity));
                invoke(activity, "flushRecoverySnapshot");
            });
            assertEquals(content + "!", new RecoveryRepository(context).load(key, uri).text);
        }
    }

    @Test public void nestedAndFailingSuppressionRestoresNormalRecording() {
        try (ActivityScenario<EditorActivity> scenario = ActivityScenario.launch(EditorActivity.class)) {
            scenario.onActivity(activity -> {
                EditText editor = installCountingEditable(activity);
                EditTextUndoRedo undo = undo(activity);
                undo.clearHistory();
                historyCopies.set(0);
                undo.withoutRecording(() -> {
                    editor.append("a");
                    try {
                        undo.withoutRecording(() -> { editor.append("b"); throw new IllegalStateException("test"); });
                        fail("expected exception");
                    } catch (IllegalStateException expected) { assertEquals("test", expected.getMessage()); }
                    editor.append("c");
                    assertEquals(0, historyCopies.get());
                    assertFalse(undo.getCanUndo());
                });
                assertEquals("abc", editor.getText().toString());
                editor.append("d");
                assertTrue(undo.getCanUndo());
                undo.undo();
                assertEquals("abc", editor.getText().toString());
                undo.redo();
                assertEquals("abcd", editor.getText().toString());
                try {
                    undo.withoutRecording(() -> { throw new IllegalStateException("outer"); });
                    fail("expected outer exception");
                } catch (IllegalStateException expected) { assertEquals("outer", expected.getMessage()); }
                editor.append("e");
                undo.undo();
                assertEquals("abcd", editor.getText().toString());
            });
        }
    }

    @Test public void failedReplacementRestoresUndoAndRecoveryTracking() {
        try (ActivityScenario<EditorActivity> scenario = ActivityScenario.launch(EditorActivity.class)) {
            scenario.onActivity(activity -> {
                EditText editor = activity.findViewById(R.id.editText1);
                EditTextUndoRedo undo = undo(activity);
                TextWatcher failingWatcher = new TextWatcher() {
                    @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
                    @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                        throw new IllegalStateException("replacement failed");
                    }
                    @Override public void afterTextChanged(Editable s) { }
                };
                editor.addTextChangedListener(failingWatcher);
                try {
                    Method replace = EditorActivity.class.getDeclaredMethod("setEditorText", String.class, boolean.class);
                    replace.setAccessible(true);
                    replace.invoke(activity, "replacement", false);
                    fail("expected replacement to fail");
                } catch (java.lang.reflect.InvocationTargetException expected) {
                    assertTrue(expected.getCause() instanceof IllegalStateException);
                } catch (ReflectiveOperationException error) {
                    throw new AssertionError(error);
                } finally {
                    editor.removeTextChangedListener(failingWatcher);
                }
                editor.append("x");
                assertTrue("undo recording resumes", undo.getCanUndo());
                assertTrue("recovery tracking resumes", changed(activity));
            });
        }
    }

    private EditText installCountingEditable(EditorActivity activity) {
        EditText editor = activity.findViewById(R.id.editText1);
        editor.setEditableFactory(new Editable.Factory() {
            @Override public Editable newEditable(CharSequence source) {
                return new SpannableStringBuilder(source) {
                    @Override public CharSequence subSequence(int start, int end) {
                        for (StackTraceElement frame : Thread.currentThread().getStackTrace()) {
                            if (frame.getClassName().contains("EditTextUndoRedo$EditTextChangeListener")) {
                                historyCopies.incrementAndGet();
                                break;
                            }
                        }
                        return super.subSequence(start, end);
                    }
                };
            }
        });
        return editor;
    }

    private static void assertFreshHistoryAndUserEdit(EditText editor, EditTextUndoRedo undo) {
        assertFalse(undo.getCanUndo());
        assertFalse(undo.getCanRedo());
        String before = editor.getText().toString();
        editor.append("!");
        assertTrue(undo.getCanUndo());
        undo.undo();
        assertEquals(before, editor.getText().toString());
        assertTrue(undo.getCanRedo());
        undo.redo();
        assertEquals(before + "!", editor.getText().toString());
    }

    private Uri createDocument(String content) throws Exception {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, "textpad-undo-test-" + System.nanoTime() + ".txt");
        values.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/TextPadTests");
        Uri uri = context.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        assertNotNull(uri);
        try (OutputStream output = context.getContentResolver().openOutputStream(uri, "wt")) {
            assertNotNull(output);
            output.write(content.getBytes(StandardCharsets.UTF_8));
        }
        return uri;
    }

    private static String document(int size) {
        StringBuilder builder = new StringBuilder(size + 20);
        while (builder.length() < size) builder.append("0123456789abcdef\n");
        return builder.substring(0, size);
    }

    private static EditTextUndoRedo undo(EditorActivity activity) {
        try { Field field = EditorActivity.class.getDeclaredField("editTextUndoRedo"); field.setAccessible(true); return (EditTextUndoRedo) field.get(activity); }
        catch (Exception error) { throw new AssertionError(error); }
    }

    private static Object beforeChange(EditTextUndoRedo undo) {
        try {
            Field listener = EditTextUndoRedo.class.getDeclaredField("mChangeListener"); listener.setAccessible(true);
            Object value = listener.get(undo);
            Field before = value.getClass().getDeclaredField("mBeforeChange"); before.setAccessible(true);
            return before.get(value);
        } catch (Exception error) { throw new AssertionError(error); }
    }

    private static boolean changed(EditorActivity activity) {
        try { Field field = EditorActivity.class.getDeclaredField("changed"); field.setAccessible(true); return field.getBoolean(activity); }
        catch (Exception error) { throw new AssertionError(error); }
    }

    private static void invoke(EditorActivity activity, String name, Class<?> parameter, Object value) {
        try { Method method = EditorActivity.class.getDeclaredMethod(name, parameter); method.setAccessible(true); method.invoke(activity, value); }
        catch (Exception error) { throw new AssertionError(error); }
    }

    private static void invoke(EditorActivity activity, String name) {
        try { Method method = EditorActivity.class.getDeclaredMethod(name); method.setAccessible(true); method.invoke(activity); }
        catch (Exception error) { throw new AssertionError(error); }
    }

    private void clearRecovery() {
        context.getSharedPreferences("editor_recovery", Context.MODE_PRIVATE).edit().clear().commit();
        delete(new RecoveryRepository(context).getDirectoryForTests());
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        file.delete();
    }
}
