package com.omnicmd.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;

/**
 * Read-only content provider that hands phone files to other apps.
 *
 * A file:// URI cannot be granted to another app on modern Android, so "Open
 * with" and the Share sheet point at {@code content://com.omnicmd.mobile.files}
 * instead. The provider is not exported: the activity grants read access to one
 * URI at a time through the intent flags. Every request goes back through
 * LocalFsBridge's resolver, so a path outside the shared storage roots is denied
 * exactly as it is for the app itself.
 */
public class FileContentProvider extends ContentProvider {
    public static final String AUTHORITY = "com.omnicmd.mobile.files";

    /** Stable URI for one file. The absolute path is one encoded segment. */
    public static Uri uriFor(File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath("file")
                .appendPath(file.getAbsolutePath())
                .build();
    }

    private File resolveFile(Uri uri) {
        if (uri == null || !AUTHORITY.equals(uri.getAuthority())) return null;
        List<String> segments = uri.getPathSegments();
        if (segments == null || segments.size() != 2 || !"file".equals(segments.get(0))) return null;
        Context context = getContext();
        if (context == null) return null;
        return new LocalFsBridge(context).resolveAllowedFile(segments.get(1));
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        File file = resolveFile(uri);
        return file == null ? null : LocalFsBridge.mimeForName(file.getName());
    }

    @Override
    public Cursor query(
            Uri uri,
            String[] projection,
            String selection,
            String[] selectionArgs,
            String sortOrder) {
        File file = resolveFile(uri);
        if (file == null) return null;
        String[] requested = projection;
        if (requested == null || requested.length == 0) {
            requested = new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        }
        String[] columns = new String[requested.length];
        Object[] values = new Object[requested.length];
        for (int index = 0; index < requested.length; index++) {
            String column = requested[index];
            columns[index] = column;
            if (OpenableColumns.DISPLAY_NAME.equals(column)) {
                values[index] = file.getName();
            } else if (OpenableColumns.SIZE.equals(column)) {
                values[index] = file.length();
            } else {
                values[index] = null;
            }
        }
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        cursor.addRow(values);
        return cursor;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = resolveFile(uri);
        if (file == null) throw new FileNotFoundException("File not accessible: " + uri);
        int flags =
                mode != null && mode.contains("w")
                        ? ParcelFileDescriptor.MODE_READ_WRITE
                        : ParcelFileDescriptor.MODE_READ_ONLY;
        return ParcelFileDescriptor.open(file, flags);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }
}
