package com.donutapi;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/** Blocking HTTP calls to the Community API. Only ever called from the worker thread. */
final class Api {
    private static final int MAX_REPLY = 1_000_000;
    private static final HttpClient CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(6)).followRedirects(HttpClient.Redirect.NORMAL).build();

    record Reply(int status, String body) {
        JsonObject json() {
            try { return JsonParser.parseString(body).getAsJsonObject(); } catch (RuntimeException e) { return new JsonObject(); }
        }
    }

    private Api() {}

    static Reply post(String path, JsonObject body, String bearer) throws IOException, InterruptedException {
        return postRaw(path, body.toString(), bearer);
    }

    /** Throws IOException for a transport failure or a reply bigger than 1 MB (never a silently empty reply). */
    static Reply postRaw(String path, String body, String bearer) throws IOException, InterruptedException {
        String base = Config.get().api();
        if (base.isEmpty()) throw new IOException("no API address set (use /donutapi url <https://...>)");
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(base + path))
                .timeout(Duration.ofSeconds(10))
                .header("Content-Type", "application/json")
                .header("User-Agent", "DonutApiMod/" + Reporter.VERSION)
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        if (bearer != null && !bearer.isEmpty()) b.header("Authorization", "Bearer " + bearer);
        HttpResponse<String> r = CLIENT.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (r.body().length() > MAX_REPLY) throw new IOException("the API's reply was larger than 1 MB (HTTP " + r.statusCode() + ")");
        return new Reply(r.statusCode(), r.body());
    }
}
