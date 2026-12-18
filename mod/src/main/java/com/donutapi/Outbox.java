package com.donutapi;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import net.fabricmc.loader.api.FabricLoader;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * Reports that could not be delivered (API down, rate limited), kept in config/donutapi-queue.json and retried.
 * Oldest are dropped past {@link #MAX}. Only touched from the worker thread.
 */
final class Outbox {
    private static final int MAX = 200;
    private static final Gson GSON = new Gson();
    private static final List<Entry> QUEUE = new ArrayList<>();
    private static boolean loaded;

    record Entry(String path, String body) {}

    private Outbox() {}

    private static Path file() { return FabricLoader.getInstance().getConfigDir().resolve("donutapi-queue.json"); }

    private static void load() {
        if (loaded) return;
        loaded = true;
        if (!Files.exists(file())) return;
        try (Reader r = Files.newBufferedReader(file())) {
            List<Entry> l = GSON.fromJson(r, new TypeToken<List<Entry>>() {}.getType());
            if (l != null) QUEUE.addAll(l);
        } catch (IOException | RuntimeException e) {
            Log.warn("could not read the report queue: " + e.getMessage());
        }
    }

    private static void save() {
        try (Writer w = Files.newBufferedWriter(file())) {
            GSON.toJson(QUEUE, w);
        } catch (IOException e) {
            Log.warn("could not write the report queue: " + e.getMessage());
        }
    }

    static synchronized void add(String path, String body) {
        load();
        QUEUE.add(new Entry(path, body));
        while (QUEUE.size() > MAX) QUEUE.remove(0);
        save();
    }

    static synchronized int size() { load(); return QUEUE.size(); }

    /** Sends queued reports oldest first; stops at the first one that cannot be delivered right now. */
    static synchronized void flush(String token) {
        load();
        boolean changed = false;
        while (!QUEUE.isEmpty()) {
            Entry e = QUEUE.get(0);
            try {
                Api.Reply r = Api.postRaw(e.path(), e.body(), token);
                if (r.status() == 401 || r.status() == 429 || r.status() >= 500) break;   // try again later, keep it
                if (r.status() >= 400) Log.warn("dropped a queued report: " + e.path() + " answered " + r.status());
                QUEUE.remove(0);
                changed = true;
            } catch (Exception ex) {
                break;
            }
        }
        if (changed) save();
    }
}
