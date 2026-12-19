package com.omnicmd.mobile;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/**
 * Filesystem bridge for the standalone Android app.
 *
 * The packaged web UI talks to this object through {@code window.omniAndroid}.
 * Every method returns a JSON string so the TypeScript adapter can turn it into
 * the same HTTP responses the desktop server used to produce. Paths are limited
 * to the phone's shared storage roots and the app's own private folders; the
 * canonical path is checked so a symlink or `..` cannot escape them.
 */
public class LocalFsBridge {
    private final Context context;
    private final Activity activity;

    public LocalFsBridge(Context context) {
        this.activity = context instanceof Activity ? (Activity) context : null;
        this.context = context.getApplicationContext();
    }

    /** MIME type for a file name; shared with the WebView asset/media serving. */
    public static String mimeForName(String name) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        String ext = dot >= 0 ? lower.substring(dot + 1) : "";
        switch (ext) {
            case "html":
            case "htm":
                return "text/html";
            case "js":
            case "mjs":
                return "application/javascript";
            case "css":
                return "text/css";
            case "json":
            case "webmanifest":
                return "application/json";
            case "svg":
                return "image/svg+xml";
            case "png":
                return "image/png";
            case "jpg":
            case "jpeg":
                return "image/jpeg";
            case "gif":
                return "image/gif";
            case "webp":
                return "image/webp";
            case "bmp":
                return "image/bmp";
            case "ico":
                return "image/x-icon";
            case "avif":
                return "image/avif";
            case "mp4":
            case "m4v":
                return "video/mp4";
            case "webm":
                return "video/webm";
            case "mkv":
                return "video/x-matroska";
            case "mov":
                return "video/quicktime";
            case "avi":
                return "video/x-msvideo";
            case "mp3":
                return "audio/mpeg";
            case "wav":
                return "audio/wav";
            case "ogg":
            case "opus":
                return "audio/ogg";
            case "m4a":
            case "aac":
                return "audio/mp4";
            case "flac":
                return "audio/flac";
            case "woff2":
                return "font/woff2";
            case "woff":
                return "font/woff";
            case "ttf":
                return "font/ttf";
            case "wasm":
                return "application/wasm";
            case "txt":
            case "log":
            case "md":
            case "csv":
                return "text/plain";
            case "pdf":
                return "application/pdf";
            case "zip":
                return "application/zip";
            default:
                if (!ext.isEmpty()) {
                    String mapped = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    if (mapped != null && !mapped.isEmpty()) return mapped;
                }
                return "application/octet-stream";
        }
    }

    private static final class BridgeError extends Exception {
        final int status;

        BridgeError(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private static JSONObject errorObject(int status, String message) {
        JSONObject object = new JSONObject();
        try {
            object.put("ok", false);
            object.put("status", status);
            object.put("error", message == null ? "Error" : message);
        } catch (Exception ignored) {
            // JSONObject only rejects non-finite numbers; strings always fit.
        }
        return object;
    }

    private static String error(int status, String message) {
        return errorObject(status, message).toString();
    }

    private static String messageOf(Throwable error) {
        String message = error.getMessage();
        return message == null || message.isEmpty() ? error.getClass().getSimpleName() : message;
    }

    public boolean hasStoragePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return context.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    private List<File> storageRoots() {
        List<File> roots = new ArrayList<>();
        File primary = Environment.getExternalStorageDirectory();
        if (primary != null) roots.add(primary);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            File[] dirs = context.getExternalFilesDirs(null);
            if (dirs != null) {
                for (File dir : dirs) {
                    if (dir == null) continue;
                    String value = dir.getAbsolutePath();
                    int marker = value.indexOf("/Android/data/");
                    if (marker > 0) value = value.substring(0, marker);
                    File root = new File(value);
                    if (!root.exists()) continue;
                    boolean duplicate = false;
                    for (File existing : roots) {
                        if (sameFile(existing, root)) {
                            duplicate = true;
                            break;
                        }
                    }
                    if (!duplicate) roots.add(root);
                }
            }
        }
        return roots;
    }

    private static boolean sameFile(File left, File right) {
        try {
            return left.getCanonicalPath().equals(right.getCanonicalPath());
        } catch (IOException ignored) {
            return left.getAbsolutePath().equals(right.getAbsolutePath());
        }
    }

    private List<String> allowedPrefixes() throws IOException {
        List<String> prefixes = new ArrayList<>();
        for (File root : storageRoots()) prefixes.add(root.getCanonicalPath());
        File filesDir = context.getFilesDir();
        if (filesDir != null) prefixes.add(filesDir.getCanonicalPath());
        File cacheDir = context.getCacheDir();
        if (cacheDir != null) prefixes.add(cacheDir.getCanonicalPath());
        return prefixes;
    }

    private File resolve(String rawPath) throws Exception {
        if (rawPath == null || rawPath.trim().isEmpty()) {
            throw new BridgeError(400, "Unsafe path: empty");
        }
        String value = rawPath.trim();
        if (!value.startsWith("/")) throw new BridgeError(400, "Unsafe path: " + value);
        if (value.contains("\u0000")) throw new BridgeError(400, "Unsafe path: " + value);
        File candidate = new File(value).getCanonicalFile();
        if (!hasStoragePermission() && !isInsideAppDir(candidate)) {
            throw new BridgeError(403, "Permiso de almacenamiento no concedido");
        }
        String canonical = candidate.getAbsolutePath();
        for (String prefix : allowedPrefixes()) {
            if (canonical.equals(prefix) || canonical.startsWith(prefix + File.separator)) {
                return candidate;
            }
        }
        throw new BridgeError(403, "Unsafe path: " + value);
    }

    private boolean isInsideAppDir(File file) {
        try {
            String canonical = file.getCanonicalPath();
            File filesDir = context.getFilesDir();
            if (filesDir != null) {
                String prefix = filesDir.getCanonicalPath();
                if (canonical.equals(prefix) || canonical.startsWith(prefix + File.separator)) return true;
            }
            File cacheDir = context.getCacheDir();
            if (cacheDir != null) {
                String prefix = cacheDir.getCanonicalPath();
                if (canonical.equals(prefix) || canonical.startsWith(prefix + File.separator)) return true;
            }
        } catch (IOException ignored) {
            // Fall through to the storage roots check.
        }
        return false;
    }

    /** Used by the WebView media interceptor; returns null when the path is not allowed. */
    public File resolveAllowedFile(String rawPath) {
        try {
            File file = resolve(rawPath);
            return file.isFile() ? file : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private boolean isStorageRoot(File file) throws IOException {
        String canonical = file.getCanonicalPath();
        for (File root : storageRoots()) {
            if (canonical.equals(root.getCanonicalPath())) return true;
        }
        return false;
    }

    private static void putStorage(JSONObject object, File path) {
        try {
            File target = path;
            while (target != null && !target.exists()) target = target.getParentFile();
            if (target == null) return;
            StatFs stat = new StatFs(target.getAbsolutePath());
            object.put("totalBytes", stat.getTotalBytes());
            object.put("freeBytes", stat.getAvailableBytes());
        } catch (Exception ignored) {
            // Leave the drive visible with zeroed space when statfs fails.
        }
    }

    @JavascriptInterface
    public String roots() {
        try {
            JSONArray drives = new JSONArray();
            List<File> roots = storageRoots();
            for (int index = 0; index < roots.size(); index++) {
                File root = roots.get(index);
                if (!root.exists()) continue;
                JSONObject drive = new JSONObject();
                String canonicalRoot = root.getCanonicalPath();
                boolean primary = index == 0;
                String name = primary ? "Almacenamiento interno" : "Tarjeta SD";
                drive.put("id", primary ? "real_phone_primary" : "real_phone_" + Integer.toHexString(canonicalRoot.hashCode()));
                drive.put("root", canonicalRoot);
                drive.put("letter", canonicalRoot);
                drive.put("name", name);
                drive.put("type", "local");
                drive.put("driveKind", primary ? "fixed" : "removable");
                drive.put("fileSystem", primary ? "emulated" : "external");
                drive.put("description", name + " (Android)");
                drive.put("isMounted", true);
                drive.put("readOnly", false);
                putStorage(drive, root);
                drives.put(drive);
            }
            return drives.toString();
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    private static String formatDate(long millis) {
        return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date(millis));
    }

    private static String[] splitName(String name, boolean directory) {
        if (directory) return new String[] {name, ""};
        int dot = name.lastIndexOf('.');
        if (dot > 0 && dot < name.length() - 1) {
            return new String[] {name.substring(0, dot), name.substring(dot + 1).toUpperCase(Locale.ROOT)};
        }
        return new String[] {name, ""};
    }

    @JavascriptInterface
    public String list(String rawPath) {
        try {
            File directory = resolve(rawPath);
            if (!directory.exists()) return error(404, "Folder not found");
            if (!directory.isDirectory()) return error(400, "Not a directory");
            if (!directory.canRead()) return error(403, "Permission denied");
            File[] children = directory.listFiles();
            if (children == null) return error(403, "Permission denied");
            JSONArray result = new JSONArray();
            for (File child : children) {
                String fullName = child.getName();
                boolean isDirectory = child.isDirectory();
                String[] split = splitName(fullName, isDirectory);
                JSONObject item = new JSONObject();
                item.put("name", split[0]);
                item.put("ext", split[1]);
                item.put("fullName", fullName);
                item.put("isDirectory", isDirectory);
                item.put("size", isDirectory ? 0 : child.length());
                long modified = child.lastModified();
                item.put("modifiedAt", formatDate(modified));
                item.put("createdAt", formatDate(modified));
                JSONObject attributes = new JSONObject();
                attributes.put("readOnly", !child.canWrite());
                attributes.put("hidden", fullName.startsWith(".") || child.isHidden());
                attributes.put("system", false);
                attributes.put("archive", !isDirectory);
                item.put("attributes", attributes);
                item.put("content", "");
                result.put(item);
            }
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String stat(String rawPath) {
        try {
            File file = resolve(rawPath);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            if (!file.exists()) {
                result.put("exists", false);
                return result.toString();
            }
            result.put("exists", true);
            result.put("path", file.getAbsolutePath());
            result.put("name", file.getName());
            result.put("isDirectory", file.isDirectory());
            result.put("size", file.isDirectory() ? 0 : file.length());
            result.put("modified", file.lastModified());
            result.put("modifiedAt", formatDate(file.lastModified()));
            result.put("createdAt", formatDate(file.lastModified()));
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String mkdir(String rawPath) {
        try {
            File directory = resolve(rawPath);
            if (directory.exists()) {
                if (!directory.isDirectory()) throw new BridgeError(409, "A file with that name already exists");
                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("path", directory.getAbsolutePath());
                return result.toString();
            }
            if (!directory.mkdirs() && !directory.isDirectory()) {
                throw new BridgeError(500, "Could not create folder");
            }
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", directory.getAbsolutePath());
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String writeText(String rawPath, String content) {
        try {
            File target = resolve(rawPath);
            if (target.isDirectory()) throw new BridgeError(400, "Path is a directory");
            File parent = target.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs() && !parent.isDirectory()) {
                throw new BridgeError(500, "Could not create parent folder");
            }
            try (FileOutputStream out = new FileOutputStream(target, false)) {
                out.write((content == null ? "" : content).getBytes("UTF-8"));
            }
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", target.getAbsolutePath());
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String writeBase64(String rawPath, String base64, boolean overwrite) {
        try {
            File target = resolve(rawPath);
            if (target.isDirectory()) throw new BridgeError(400, "Path is a directory");
            if (target.exists() && !overwrite) throw new BridgeError(409, "A file with that name already exists");
            File parent = target.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs() && !parent.isDirectory()) {
                throw new BridgeError(500, "Could not create parent folder");
            }
            byte[] bytes;
            try {
                bytes = android.util.Base64.decode(base64 == null ? "" : base64, android.util.Base64.DEFAULT);
            } catch (IllegalArgumentException error) {
                throw new BridgeError(400, "Invalid base64 payload");
            }
            // Write beside the destination first so an overwrite never leaves a half file.
            File temporary = new File(parent, target.getName() + ".part");
            try (FileOutputStream out = new FileOutputStream(temporary, false)) {
                out.write(bytes);
            }
            if (target.exists() && !target.delete()) {
                // Some Android storage providers refuse delete-then-rename; write directly instead.
                try (FileOutputStream out = new FileOutputStream(target, false)) {
                    out.write(bytes);
                }
                //noinspection ResultOfMethodCallIgnored
                temporary.delete();
            } else if (!temporary.renameTo(target)) {
                try (FileOutputStream out = new FileOutputStream(target, false)) {
                    out.write(bytes);
                }
                //noinspection ResultOfMethodCallIgnored
                temporary.delete();
            }
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", target.getAbsolutePath());
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String readBase64(String rawPath, long maxBytes) {
        try {
            File file = resolve(rawPath);
            if (!file.exists()) throw new BridgeError(404, "File not found");
            if (!file.isFile()) throw new BridgeError(400, "Not a file");
            long length = file.length();
            long wanted = length;
            if (maxBytes > 0 && maxBytes < length) wanted = maxBytes;
            if (wanted > 512L * 1024L * 1024L) {
                throw new BridgeError(413, "File is too large to read");
            }
            ByteArrayOutputStream buffer = new ByteArrayOutputStream((int) Math.min(wanted, 1024 * 1024));
            byte[] chunk = new byte[64 * 1024];
            long remaining = wanted;
            try (InputStream in = new FileInputStream(file)) {
                while (remaining > 0) {
                    int read = in.read(chunk, 0, (int) Math.min(chunk.length, remaining));
                    if (read <= 0) break;
                    buffer.write(chunk, 0, read);
                    remaining -= read;
                }
            }
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("data", android.util.Base64.encodeToString(buffer.toByteArray(), android.util.Base64.NO_WRAP));
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String hash(String rawPath) {
        try {
            File file = resolve(rawPath);
            if (!file.exists()) throw new BridgeError(404, "File not found");
            if (file.isDirectory()) throw new BridgeError(400, "Path is a directory");
            MessageDigest md5 = MessageDigest.getInstance("MD5");
            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[1024 * 1024];
            try (InputStream in = new FileInputStream(file)) {
                int read;
                while ((read = in.read(buffer)) > 0) {
                    md5.update(buffer, 0, read);
                    sha1.update(buffer, 0, read);
                    sha256.update(buffer, 0, read);
                }
            }
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", file.getAbsolutePath());
            result.put("size", file.length());
            result.put("md5", hex(md5.digest()));
            result.put("sha1", hex(sha1.digest()));
            result.put("sha256", hex(sha256.digest()));
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) builder.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        return builder.toString();
    }

    @JavascriptInterface
    public String rename(String rawPath, String newName) {
        try {
            File source = resolve(rawPath);
            if (!source.exists()) throw new BridgeError(404, "File not found");
            if (isStorageRoot(source)) throw new BridgeError(400, "Refusing to rename a storage root");
            String clean = newName == null ? "" : newName.trim();
            if (clean.isEmpty()
                    || clean.equals(".")
                    || clean.equals("..")
                    || clean.contains("/")
                    || clean.contains("\\")
                    || clean.contains("\u0000")) {
                throw new BridgeError(400, "Invalid file name");
            }
            File parent = source.getParentFile();
            if (parent == null) throw new BridgeError(400, "Invalid path");
            File destination = resolve(new File(parent, clean).getAbsolutePath());
            if (destination.exists() && !sameFile(source, destination)) {
                throw new BridgeError(409, "A file with that name already exists");
            }
            if (!source.renameTo(destination)) throw new BridgeError(500, "Could not rename");
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", destination.getAbsolutePath());
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    private static void deleteRecursive(File file, int depth) throws Exception {
        if (depth > 128) throw new IOException("Folder tree is too deep");
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursive(child, depth + 1);
            }
        }
        if (!file.delete() && file.exists()) {
            throw new IOException("Could not delete " + file.getName());
        }
    }

    @JavascriptInterface
    public String deletePath(String rawPath) {
        try {
            File target = resolve(rawPath);
            if (!target.exists()) throw new BridgeError(404, "File not found");
            if (isStorageRoot(target)) throw new BridgeError(400, "Refusing to delete a storage root");
            deleteRecursive(target, 0);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    private static File uniqueDestination(File destination) {
        if (!destination.exists()) return destination;
        File parent = destination.getParentFile();
        String name = destination.getName();
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int index = 1; index < 10000; index++) {
            File candidate = new File(parent, base + " (" + index + ")" + ext);
            if (!candidate.exists()) return candidate;
        }
        return new File(parent, base + " (" + System.currentTimeMillis() + ")" + ext);
    }

    private static void guardNotInside(File source, File destination) throws Exception {
        String sourcePath = source.getCanonicalPath();
        String destinationPath = destination.getCanonicalPath();
        if (destinationPath.equals(sourcePath) || destinationPath.startsWith(sourcePath + File.separator)) {
            throw new BridgeError(400, "Cannot copy or move a folder inside itself");
        }
    }

    /** Returns the final destination after applying the collision mode. */
    private File prepareDestination(File source, File destination, String mode) throws Exception {
        guardNotInside(source, destination);
        if (!destination.exists()) return destination;
        String policy = mode == null ? "error" : mode.toLowerCase(Locale.ROOT);
        if (policy.equals("skip")) return null;
        if (policy.equals("rename")) return uniqueDestination(destination);
        if (policy.equals("error")) throw new BridgeError(409, "A file with that name already exists");
        // overwrite / overwrite-if-different / rename-old: replace the destination.
        if (destination.isDirectory() && !source.isDirectory()) {
            throw new BridgeError(409, "A folder with that name already exists");
        }
        if (source.isDirectory() && destination.isFile()) {
            throw new BridgeError(409, "A file with that name already exists");
        }
        if (!source.isDirectory()) {
            deleteRecursive(destination, 0);
        }
        return destination;
    }

    private static long[] copyRecursive(File source, File destination, boolean overwrite, int depth) throws Exception {
        if (depth > 128) throw new IOException("Folder tree is too deep");
        long[] stats = new long[] {0, 0};
        if (source.isDirectory()) {
            if (!destination.exists() && !destination.mkdirs() && !destination.isDirectory()) {
                throw new IOException("Could not create " + destination.getName());
            }
            File[] children = source.listFiles();
            if (children == null) throw new IOException("Permission denied: " + source.getName());
            for (File child : children) {
                File childTarget = new File(destination, child.getName());
                if (childTarget.exists() && !overwrite) continue;
                if (childTarget.exists() && child.isFile()) deleteRecursive(childTarget, 0);
                long[] childStats = copyRecursive(child, childTarget, overwrite, depth + 1);
                stats[0] += childStats[0];
                stats[1] += childStats[1];
            }
            //noinspection ResultOfMethodCallIgnored
            destination.setLastModified(source.lastModified());
            return stats;
        }
        if (destination.isDirectory()) throw new IOException("Destination is a directory: " + destination.getName());
        File parent = destination.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs() && !parent.isDirectory()) {
            throw new IOException("Could not create " + parent.getName());
        }
        byte[] buffer = new byte[512 * 1024];
        try (InputStream in = new FileInputStream(source);
                FileOutputStream out = new FileOutputStream(destination, false)) {
            int read;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
                stats[0] += read;
            }
        }
        //noinspection ResultOfMethodCallIgnored
        destination.setLastModified(source.lastModified());
        stats[1] = 1;
        return stats;
    }

    private static long[] measureRecursive(File file, int depth) throws Exception {
        if (depth > 128) return new long[] {0, 0};
        long[] stats = new long[] {0, 0};
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    long[] childStats = measureRecursive(child, depth + 1);
                    stats[0] += childStats[0];
                    stats[1] += childStats[1];
                }
            }
            return stats;
        }
        stats[0] = file.length();
        stats[1] = 1;
        return stats;
    }

    @JavascriptInterface
    public String copyPath(String rawSource, String rawDestination, boolean overwrite, String mode) {
        try {
            File source = resolve(rawSource);
            if (!source.exists()) throw new BridgeError(404, "Source not found: " + source.getName());
            if (isStorageRoot(source)) throw new BridgeError(400, "Refusing to copy a storage root");
            File destination = resolve(rawDestination);
            File prepared = prepareDestination(source, destination, mode);
            if (prepared == null) {
                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("path", destination.getAbsolutePath());
                result.put("skipped", true);
                result.put("bytes", 0);
                result.put("items", 0);
                return result.toString();
            }
            long[] stats = copyRecursive(source, prepared, overwrite || "overwrite".equalsIgnoreCase(mode), 0);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", prepared.getAbsolutePath());
            result.put("bytes", stats[0]);
            result.put("items", stats[1]);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String movePath(String rawSource, String rawDestination, boolean overwrite, String mode) {
        try {
            File source = resolve(rawSource);
            if (!source.exists()) throw new BridgeError(404, "Source not found: " + source.getName());
            if (isStorageRoot(source)) throw new BridgeError(400, "Refusing to move a storage root");
            File destination = resolve(rawDestination);
            File prepared = prepareDestination(source, destination, mode);
            if (prepared == null) {
                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("path", destination.getAbsolutePath());
                result.put("skipped", true);
                result.put("bytes", 0);
                result.put("items", 0);
                return result.toString();
            }
            if (source.isDirectory() && prepared.exists() && overwrite) {
                // Merge the source into the existing destination folder.
                long[] stats = copyRecursive(source, prepared, true, 0);
                deleteRecursive(source, 0);
                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("path", prepared.getAbsolutePath());
                result.put("bytes", stats[0]);
                result.put("items", stats[1]);
                return result.toString();
            }
            long[] measured = measureRecursive(source, 0);
            if (source.renameTo(prepared)) {
                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("path", prepared.getAbsolutePath());
                result.put("bytes", measured[0]);
                result.put("items", measured[1]);
                return result.toString();
            }
            // Cross-volume move: copy then delete the source.
            long[] stats = copyRecursive(source, prepared, overwrite || "overwrite".equalsIgnoreCase(mode), 0);
            deleteRecursive(source, 0);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", prepared.getAbsolutePath());
            result.put("bytes", stats[0]);
            result.put("items", stats[1]);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String tree(String rawPath, int maxDepth) {
        try {
            File root = resolve(rawPath);
            if (!root.exists()) throw new BridgeError(404, "Folder not found");
            if (!root.isDirectory()) throw new BridgeError(400, "Not a directory");
            JSONArray entries = new JSONArray();
            JSONArray unreadable = new JSONArray();
            int depth = Math.max(1, Math.min(maxDepth <= 0 ? 2 : maxDepth, 8));
            walkTree(root, 0, depth, entries, unreadable);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", root.getAbsolutePath());
            result.put("entries", entries);
            result.put("unreadable", unreadable);
            result.put("truncated", false);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    private void walkTree(File directory, int level, int maxDepth, JSONArray entries, JSONArray unreadable) {
        if (level >= maxDepth) return;
        File[] children = directory.listFiles();
        if (children == null) {
            unreadable.put(directory.getAbsolutePath());
            return;
        }
        List<File> folders = new ArrayList<>();
        for (File child : children) {
            if (child.isDirectory() && !child.getName().startsWith(".")) folders.add(child);
        }
        Collections.sort(folders, Comparator.comparing(File::getName, String.CASE_INSENSITIVE_ORDER));
        for (File folder : folders) {
            try {
                JSONObject entry = new JSONObject();
                entry.put("name", folder.getName());
                entry.put("depth", level);
                entry.put("path", folder.getAbsolutePath());
                entries.put(entry);
            } catch (Exception ignored) {
                // JSONObject accepts plain strings and ints.
            }
            walkTree(folder, level + 1, maxDepth, entries, unreadable);
        }
    }

    @JavascriptInterface
    public String treeSize(String rawPath) {
        try {
            File root = resolve(rawPath);
            if (!root.exists()) throw new BridgeError(404, "Folder not found");
            List<DiskUsageTopFile> topFiles = new ArrayList<>();
            JSONObject tree = scanTree(root, 0, topFiles);
            Collections.sort(topFiles, (left, right) -> Long.compare(right.size, left.size));
            JSONArray top = new JSONArray();
            for (int index = 0; index < Math.min(topFiles.size(), 50); index++) {
                DiskUsageTopFile file = topFiles.get(index);
                JSONObject item = new JSONObject();
                item.put("path", file.path);
                item.put("fullName", file.fullName);
                item.put("size", file.size);
                top.put(item);
            }
            tree.put("topFiles", top);
            tree.put("truncated", false);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("tree", tree);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    private static final class DiskUsageTopFile {
        final String path;
        final String fullName;
        final long size;

        DiskUsageTopFile(String path, String fullName, long size) {
            this.path = path;
            this.fullName = fullName;
            this.size = size;
        }
    }

    private JSONObject scanTree(File file, int depth, List<DiskUsageTopFile> topFiles) throws Exception {
        JSONObject node = new JSONObject();
        node.put("path", file.getAbsolutePath());
        node.put("name", file.getName().isEmpty() ? "/" : file.getName());
        if (!file.isDirectory()) {
            node.put("sizeBytes", file.length());
            node.put("fileCount", 1);
            node.put("dirCount", 0);
            return node;
        }
        long bytes = 0;
        long files = 0;
        long dirs = 0;
        JSONArray subFolders = new JSONArray();
        if (depth <= 64) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    if (child.isDirectory()) {
                        dirs += 1;
                        JSONObject sub = scanTree(child, depth + 1, topFiles);
                        bytes += sub.optLong("sizeBytes", 0);
                        files += sub.optLong("fileCount", 0);
                        dirs += sub.optLong("dirCount", 0);
                        subFolders.put(sub);
                    } else {
                        long size = child.length();
                        bytes += size;
                        files += 1;
                        topFiles.add(new DiskUsageTopFile(file.getAbsolutePath(), child.getName(), size));
                    }
                }
            }
        }
        node.put("sizeBytes", bytes);
        node.put("fileCount", files);
        node.put("dirCount", dirs);
        node.put("subFolders", subFolders);
        return node;
    }

    @JavascriptInterface
    public String userFolders() {
        try {
            JSONArray result = new JSONArray();
            File primary = Environment.getExternalStorageDirectory();
            if (primary == null) return result.toString();
            String[][] mapping = {
                {"documents", Environment.DIRECTORY_DOCUMENTS},
                {"pictures", Environment.DIRECTORY_PICTURES},
                {"music", Environment.DIRECTORY_MUSIC},
                {"videos", Environment.DIRECTORY_MOVIES},
                {"downloads", Environment.DIRECTORY_DOWNLOADS},
            };
            for (String[] entry : mapping) {
                File folder = new File(primary, entry[1]);
                if (!folder.isDirectory()) continue;
                JSONObject item = new JSONObject();
                item.put("key", entry[0]);
                item.put("path", folder.getAbsolutePath());
                result.put(item);
            }
            return result.toString();
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String systemStats() {
        try {
            JSONObject result = new JSONObject();
            result.put("cores", Runtime.getRuntime().availableProcessors());
            result.put("cpuPercent", JSONObject.NULL);
            ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (manager != null) {
                ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
                manager.getMemoryInfo(info);
                result.put("ramTotalBytes", info.totalMem);
                result.put("ramUsedBytes", Math.max(0, info.totalMem - info.availMem));
            } else {
                result.put("ramTotalBytes", Runtime.getRuntime().maxMemory());
                result.put("ramUsedBytes", Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory());
            }
            result.put("elevated", false);
            return result.toString();
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    /**
     * Opens a chooser on a main-thread post because the WebView bridge runs on
     * its own thread. No handler with a default activity means no app the user
     * can pick, which is reported as NO_APP for the page to translate.
     */
    private void launchChooser(Intent target, String chooserTitle) throws BridgeError {
        List<android.content.pm.ResolveInfo> handlers =
                context.getPackageManager().queryIntentActivities(target, PackageManager.MATCH_DEFAULT_ONLY);
        if (handlers == null || handlers.isEmpty()) {
            throw new BridgeError(404, "NO_APP");
        }
        String title = chooserTitle == null ? "" : chooserTitle.trim();
        Intent chooser = Intent.createChooser(target, title.isEmpty() ? null : title);
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Context launcher = activity != null ? activity : context;
        if (activity == null) chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        new Handler(Looper.getMainLooper())
                .post(
                        () -> {
                            try {
                                launcher.startActivity(chooser);
                            } catch (Exception ignored) {
                                // The target app can vanish between resolve and start.
                            }
                        });
    }

    /** Opens one phone file with another app through Android's chooser. */
    @JavascriptInterface
    public String openWith(String rawPath, String chooserTitle) {
        try {
            File file = resolve(rawPath);
            if (!file.exists()) throw new BridgeError(404, "File not found");
            if (!file.isFile()) throw new BridgeError(400, "Not a file");
            Uri uri = FileContentProvider.uriFor(file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mimeForName(file.getName()));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.setClipData(ClipData.newRawUri(file.getName(), uri));
            launchChooser(intent, chooserTitle);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    /** Sends one or more phone files to Android's Share sheet. */
    @JavascriptInterface
    public String shareFiles(String pathsJson, String chooserTitle) {
        try {
            JSONArray raw = new JSONArray(pathsJson == null || pathsJson.isEmpty() ? "[]" : pathsJson);
            ArrayList<Uri> uris = new ArrayList<>();
            String mime = null;
            for (int index = 0; index < raw.length(); index++) {
                File file = resolve(raw.optString(index));
                if (!file.exists()) throw new BridgeError(404, "File not found: " + file.getName());
                if (!file.isFile()) throw new BridgeError(400, "Not a file: " + file.getName());
                uris.add(FileContentProvider.uriFor(file));
                String fileMime = mimeForName(file.getName());
                if (mime == null) mime = fileMime;
                else if (!mime.equals(fileMime)) mime = "*/*";
            }
            if (uris.isEmpty()) throw new BridgeError(400, "No files to share");
            Intent intent;
            if (uris.size() == 1) {
                intent = new Intent(Intent.ACTION_SEND);
                intent.setType(mime == null ? "*/*" : mime);
                intent.putExtra(Intent.EXTRA_STREAM, uris.get(0));
                intent.setClipData(ClipData.newRawUri("file", uris.get(0)));
            } else {
                intent = new Intent(Intent.ACTION_SEND_MULTIPLE);
                intent.setType(mime == null ? "*/*" : mime);
                intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
                ClipData clip = ClipData.newRawUri("files", uris.get(0));
                for (int index = 1; index < uris.size(); index++) {
                    clip.addItem(new ClipData.Item(uris.get(index)));
                }
                intent.setClipData(clip);
            }
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            launchChooser(intent, chooserTitle);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    /** One file or folder queued to become an entry of the archive being written. */
    private static final class ZipSourceEntry {
        final String name;
        final boolean dir;
        final File file;

        ZipSourceEntry(String name, boolean dir, File file) {
            this.name = name;
            this.dir = dir;
            this.file = file;
        }
    }

    /** Raised inside a worker when the task was cancelled from the page. */
    private static final class ZipCancelledException extends Exception {
        ZipCancelledException() {
            super("cancelled");
        }
    }

    /** Progress and outcome of one background ZIP job, polled by the adapter. */
    private static final class ZipJobState {
        final String id;
        final String op;
        volatile String status = "running";
        volatile long bytesDone;
        volatile long bytesTotal;
        volatile String currentEntry = "";
        volatile String error = "";
        volatile String code = "";
        volatile boolean paused;
        volatile boolean cancelled;

        ZipJobState(String id, String op) {
            this.id = id;
            this.op = op;
        }

        JSONObject toJson() throws Exception {
            JSONObject object = new JSONObject();
            object.put("ok", true);
            object.put("id", id);
            object.put("op", op);
            object.put("status", status);
            object.put("bytesDone", bytesDone);
            object.put("bytesTotal", bytesTotal);
            object.put("currentEntry", currentEntry == null ? "" : currentEntry);
            object.put("error", error == null ? "" : error);
            if (code != null && !code.isEmpty()) object.put("code", code);
            return object;
        }
    }

    private final Map<String, ZipJobState> zipJobs = new ConcurrentHashMap<>();

    private String startZipJob(ZipJobState job, Runnable work, String threadName) throws Exception {
        zipJobs.put(job.id, job);
        if (zipJobs.size() > 96) {
            for (ZipJobState candidate : zipJobs.values()) {
                if (zipJobs.size() <= 64) break;
                if (!"running".equals(candidate.status)) zipJobs.remove(candidate.id, candidate);
            }
        }
        new Thread(work, threadName).start();
        return job.toJson().toString();
    }

    /** Sleeps while the job is paused and stops the worker as soon as it is cancelled. */
    private static void checkZipGate(ZipJobState job) throws ZipCancelledException {
        while (true) {
            if (job.cancelled) throw new ZipCancelledException();
            if (!job.paused) return;
            try {
                Thread.sleep(50L);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new ZipCancelledException();
            }
        }
    }

    private static File tempSibling(File target) {
        File parent = target.getParentFile();
        String name = "." + target.getName() + "." + Long.toString(System.nanoTime(), 36) + ".part";
        return new File(parent, name);
    }

    /** Moves a finished temporary file into place, replacing the destination when asked. */
    private static void replaceZipTemp(File temporary, File target) throws IOException {
        if (target.exists()) {
            if (target.isDirectory()) throw new IOException("Destination is a directory");
            if (!target.delete() && target.exists()) {
                throw new IOException("Could not replace " + target.getName());
            }
        }
        if (temporary.renameTo(target)) return;
        byte[] buffer = new byte[128 * 1024];
        try (InputStream in = new FileInputStream(temporary);
                FileOutputStream out = new FileOutputStream(target, false)) {
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
        }
        //noinspection ResultOfMethodCallIgnored
        temporary.delete();
    }

    private static void cleanupTemp(File temporary) {
        if (temporary != null) {
            //noinspection ResultOfMethodCallIgnored
            temporary.delete();
        }
    }

    private static void finishZipJob(ZipJobState job, String status, String error, String code) {
        job.status = status;
        job.error = error == null ? "" : error;
        job.code = code == null ? "" : code;
        if ("done".equals(status)) job.bytesDone = job.bytesTotal;
    }

    private static void collectZipEntries(
            File source, String name, List<ZipSourceEntry> out, Set<String> excluded, int depth, ZipJobState job)
            throws Exception {
        checkZipGate(job);
        if (depth > 128) throw new IOException("Folder tree is too deep");
        if (excluded.contains(source.getCanonicalPath())) return;
        if (source.isDirectory()) {
            String directoryName = name.endsWith("/") ? name : name + "/";
            out.add(new ZipSourceEntry(directoryName, true, source));
            File[] children = source.listFiles();
            if (children == null) throw new IOException("Permission denied: " + source.getName());
            Arrays.sort(children, Comparator.comparing(File::getName));
            for (File child : children) {
                collectZipEntries(child, directoryName + child.getName(), out, excluded, depth + 1, job);
            }
            return;
        }
        if (!source.isFile()) return;
        out.add(new ZipSourceEntry(name, false, source));
    }

    /** Lists a ZIP's central directory without decompressing any member. */
    @JavascriptInterface
    public String zipList(String rawArchivePath) {
        try {
            File archive = resolve(rawArchivePath);
            if (!archive.exists()) throw new BridgeError(404, "Archive not found");
            if (!archive.isFile()) throw new BridgeError(400, "Not a file");
            JSONArray entries = new JSONArray();
            try (ZipFile zip = new ZipFile(archive)) {
                Enumeration<? extends ZipEntry> iterator = zip.entries();
                while (iterator.hasMoreElements()) {
                    ZipEntry entry = iterator.nextElement();
                    String name = entry.getName();
                    if (name == null || name.isEmpty()) continue;
                    boolean dir = entry.isDirectory() || name.endsWith("/");
                    long modified = entry.getTime();
                    if (modified <= 0) modified = archive.lastModified();
                    JSONObject item = new JSONObject();
                    item.put("name", name);
                    item.put("dir", dir);
                    item.put("size", dir ? 0 : Math.max(0L, entry.getSize()));
                    item.put("modified", modified);
                    entries.put(item);
                }
            }
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("entries", entries);
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (ZipException error) {
            return error(400, "Invalid ZIP archive");
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    /** Starts writing a ZIP from real phone paths on a worker thread. */
    @JavascriptInterface
    public String zipStartCreate(String jobId, String sourcesJson, String rawArchivePath, boolean overwrite) {
        try {
            String id = jobId == null ? "" : jobId.trim();
            if (id.isEmpty()) throw new BridgeError(400, "Missing job id");
            File archive = resolve(rawArchivePath);
            if (archive.isDirectory()) throw new BridgeError(400, "Destination is a directory");
            if (archive.exists() && !overwrite) throw new BridgeError(409, "A file with that name already exists");
            JSONArray rawSources = new JSONArray(sourcesJson == null || sourcesJson.isEmpty() ? "[]" : sourcesJson);
            final List<File> sources = new ArrayList<>();
            for (int index = 0; index < rawSources.length(); index++) {
                File source = resolve(rawSources.optString(index));
                if (!source.exists()) throw new BridgeError(404, "Source not found: " + source.getName());
                sources.add(source);
            }
            if (sources.isEmpty()) throw new BridgeError(400, "No files to compress");
            final ZipJobState job = new ZipJobState(id, "create");
            return startZipJob(
                    job, () -> runZipCreate(job, sources, archive, overwrite), "omni-zip-create");
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(400, messageOf(error));
        }
    }

    private void runZipCreate(ZipJobState job, List<File> sources, File archive, boolean overwrite) {
        File temporary = null;
        try {
            if (archive.exists() && !overwrite) throw new IOException("A file with that name already exists");
            File parent = archive.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs() && !parent.isDirectory()) {
                throw new IOException("Could not create destination folder");
            }
            Set<String> excluded = new HashSet<>();
            excluded.add(archive.getCanonicalPath());
            List<ZipSourceEntry> entries = new ArrayList<>();
            for (File source : sources) {
                String top = source.getName();
                if (top == null || top.isEmpty()) throw new IOException("Invalid file name");
                collectZipEntries(source, top, entries, excluded, 0, job);
            }
            long total = 0;
            for (ZipSourceEntry entry : entries) {
                if (!entry.dir) total += entry.file.length();
            }
            job.bytesTotal = total;
            temporary = tempSibling(archive);
            byte[] buffer = new byte[128 * 1024];
            try (ZipOutputStream out =
                    new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(temporary, false)))) {
                for (ZipSourceEntry entry : entries) {
                    checkZipGate(job);
                    job.currentEntry = entry.name;
                    ZipEntry zipEntry = new ZipEntry(entry.name);
                    long modified = entry.file.lastModified();
                    zipEntry.setTime(modified > 0 ? modified : System.currentTimeMillis());
                    out.putNextEntry(zipEntry);
                    if (!entry.dir) {
                        try (InputStream in = new FileInputStream(entry.file)) {
                            int read;
                            while ((read = in.read(buffer)) > 0) {
                                checkZipGate(job);
                                out.write(buffer, 0, read);
                                job.bytesDone += read;
                            }
                        }
                    }
                    out.closeEntry();
                }
            }
            checkZipGate(job);
            if (archive.exists() && !overwrite) throw new IOException("A file with that name already exists");
            replaceZipTemp(temporary, archive);
            temporary = null;
            job.bytesDone = total;
            job.bytesTotal = total;
            job.currentEntry = "";
            finishZipJob(job, "done", "", "");
        } catch (ZipCancelledException error) {
            cleanupTemp(temporary);
            finishZipJob(job, "cancelled", "", "");
        } catch (ZipException error) {
            cleanupTemp(temporary);
            finishZipJob(job, "error", messageOf(error), "corrupt");
        } catch (Exception error) {
            cleanupTemp(temporary);
            finishZipJob(job, "error", messageOf(error), "");
        }
    }

    /** Starts extracting one ZIP member straight to its phone destination. */
    @JavascriptInterface
    public String zipStartExtractEntry(
            String jobId, String rawArchivePath, String entryName, String rawDestinationPath, boolean overwrite) {
        try {
            String id = jobId == null ? "" : jobId.trim();
            if (id.isEmpty()) throw new BridgeError(400, "Missing job id");
            if (entryName == null || entryName.isEmpty()) throw new BridgeError(400, "Missing archive entry");
            File archive = resolve(rawArchivePath);
            if (!archive.exists()) throw new BridgeError(404, "Archive not found");
            if (!archive.isFile()) throw new BridgeError(400, "Not a file");
            File destination = resolve(rawDestinationPath);
            if (destination.isDirectory()) throw new BridgeError(409, "A folder with that name already exists");
            if (destination.exists() && !overwrite) {
                throw new BridgeError(409, "A file with that name already exists");
            }
            final ZipJobState job = new ZipJobState(id, "extract");
            return startZipJob(
                    job,
                    () -> runZipExtract(job, archive, entryName, destination, overwrite),
                    "omni-zip-extract");
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(400, messageOf(error));
        }
    }

    private void runZipExtract(
            ZipJobState job, File archive, String entryName, File destination, boolean overwrite) {
        File temporary = null;
        try {
            checkZipGate(job);
            File parent = destination.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs() && !parent.isDirectory()) {
                throw new IOException("Could not create destination folder");
            }
            long written = 0;
            try (ZipFile zip = new ZipFile(archive)) {
                ZipEntry entry = zip.getEntry(entryName);
                if (entry == null) throw new BridgeError(404, "Entry not found: " + entryName);
                if (entry.isDirectory()) throw new BridgeError(400, "Entry is a directory");
                job.bytesTotal = Math.max(0L, entry.getSize());
                job.currentEntry = entry.getName();
                temporary = tempSibling(destination);
                CRC32 crc = new CRC32();
                byte[] buffer = new byte[128 * 1024];
                try (InputStream in = zip.getInputStream(entry);
                        FileOutputStream out = new FileOutputStream(temporary, false)) {
                    int read;
                    while ((read = in.read(buffer)) > 0) {
                        checkZipGate(job);
                        out.write(buffer, 0, read);
                        crc.update(buffer, 0, read);
                        written += read;
                        job.bytesDone = written;
                    }
                }
                long expected = entry.getCrc();
                if (expected != -1 && (crc.getValue() & 0xffffffffL) != (expected & 0xffffffffL)) {
                    throw new ZipException("invalid entry CRC");
                }
            }
            checkZipGate(job);
            if (destination.exists() && !overwrite) throw new IOException("A file with that name already exists");
            replaceZipTemp(temporary, destination);
            temporary = null;
            job.bytesDone = written;
            job.bytesTotal = written;
            job.currentEntry = "";
            finishZipJob(job, "done", "", "");
        } catch (ZipCancelledException error) {
            cleanupTemp(temporary);
            finishZipJob(job, "cancelled", "", "");
        } catch (BridgeError error) {
            cleanupTemp(temporary);
            finishZipJob(job, "error", error.getMessage(), "");
        } catch (ZipException error) {
            cleanupTemp(temporary);
            finishZipJob(job, "error", messageOf(error), "corrupt");
        } catch (Exception error) {
            cleanupTemp(temporary);
            finishZipJob(job, "error", messageOf(error), "");
        }
    }

    @JavascriptInterface
    public String zipJob(String jobId) {
        try {
            ZipJobState job = zipJobs.get(jobId == null ? "" : jobId.trim());
            if (job == null) throw new BridgeError(404, "Unknown job");
            return job.toJson().toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String zipCancelJob(String jobId) {
        try {
            String id = jobId == null ? "" : jobId.trim();
            ZipJobState job = zipJobs.get(id);
            if (job == null) {
                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("id", id);
                result.put("status", "cancelled");
                return result.toString();
            }
            if ("running".equals(job.status)) {
                job.cancelled = true;
                job.paused = false;
            }
            return job.toJson().toString();
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String zipPauseJob(String jobId, boolean paused) {
        try {
            String id = jobId == null ? "" : jobId.trim();
            ZipJobState job = zipJobs.get(id);
            if (job == null) {
                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("missing", true);
                return result.toString();
            }
            if (!"running".equals(job.status)) return job.toJson().toString();
            job.paused = paused && !job.cancelled;
            return job.toJson().toString();
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }

    @JavascriptInterface
    public String storageForPath(String rawPath) {
        try {
            File target = resolve(rawPath);
            while (target != null && !target.exists()) target = target.getParentFile();
            if (target == null) throw new BridgeError(404, "Path not found");
            StatFs stat = new StatFs(target.getAbsolutePath());
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("path", target.getAbsolutePath());
            result.put("totalBytes", stat.getTotalBytes());
            result.put("freeBytes", stat.getAvailableBytes());
            return result.toString();
        } catch (BridgeError error) {
            return error(error.status, error.getMessage());
        } catch (Exception error) {
            return error(500, messageOf(error));
        }
    }
}
