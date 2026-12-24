package plus.controller.host;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * Which relay a new room opens on: the one that answers this computer fastest. controller.plus lists its
 * relays at https://controller.plus/api/relays. All of them are asked at once, like createRoom in the
 * JavaScript SDK does.
 */
final class Relays {
    /** The relays of this program, measured once. */
    static final Relays SHARED = new Relays(RoomApi.DEFAULT_RELAY, 5);

    private static final Duration LIST_TIME = Duration.ofSeconds(5);
    private static final Duration TRY_TIME = Duration.ofSeconds(2);
    /** Health checks per relay; the fastest counts. */
    private static final int TRIES = 3;
    /** The longest wait for all relays, and how long the others have left once one has answered every check. */
    private static final long MEASURE_MS = 3000, LATE_MS = 100;
    private static final int MOST_RELAYS = 64;
    private static final Pattern ID = Pattern.compile("[a-z0-9-]{1,32}");

    private final URI builtIn;
    private final URI directory;
    private final long tieNanos;
    private List<URI> known = List.of();
    private CompletableFuture<List<URI>> measuring;

    /** @param tieMs this close to the fastest is a tie, and a tie goes to the default relay */
    Relays(URI builtIn, long tieMs) {
        this.builtIn = builtIn;
        this.directory = builtIn.resolve("/api/relays");
        this.tieNanos = TimeUnit.MILLISECONDS.toNanos(tieMs);
    }

    /** Relays for a new room, nearest first; controller.plus alone when nothing answers. */
    synchronized CompletableFuture<List<URI>> order(HttpClient http) {
        if (!known.isEmpty()) return CompletableFuture.completedFuture(known);
        if (measuring == null || measuring.isDone()) measuring = measure(http).handle((found, error) -> measured(error == null ? found : List.of()));
        return measuring;
    }

    private synchronized List<URI> measured(List<URI> found) {
        known = found;
        return found.isEmpty() ? List.of(builtIn) : found;
    }

    /** This relay did not take a room: the next room goes to another one. */
    synchronized void failed(URI relay) {
        List<URI> rest = new ArrayList<>(known);
        rest.remove(relay);
        known = List.copyOf(rest);
    }

    /** Two relays in a row did not answer, so it is probably this computer's connection: the next room measures again. */
    synchronized void forget() {
        known = List.of();
    }

    private CompletableFuture<List<URI>> measure(HttpClient http) {
        return http.sendAsync(get(directory, LIST_TIME), HttpResponse.BodyHandlers.ofInputStream()).thenCompose(answer -> {
            Listed listed;
            try (InputStream body = answer.body()) {
                // Only the list itself: no redirect to another address.
                if (answer.statusCode() != 200 || !answer.uri().equals(directory)) throw new IOException("no relay list");
                listed = parse(RoomApi.read(body), builtIn);
            } catch (IOException e) {
                throw new CompletionException(e);
            }
            if (listed.origins.size() == 1) return CompletableFuture.completedFuture(listed.origins);
            Race race = new Race(listed);
            race.over.completeOnTimeout(null, MEASURE_MS, TimeUnit.MILLISECONDS);
            for (URI relay : listed.origins) check(http, relay, race, 0).whenComplete((done, error) -> race.finished());
            return race.over.thenApply(over -> race.order(tieNanos));
        });
    }

    private static HttpRequest get(URI address, Duration timeout) {
        return HttpRequest.newBuilder(address).timeout(timeout).header("Accept", "application/json").build();
    }

    private static CompletableFuture<Void> check(HttpClient http, URI relay, Race race, int done) {
        if (done == TRIES || race.over.isDone()) return CompletableFuture.completedFuture(null);
        long started = System.nanoTime();
        return http.sendAsync(get(relay.resolve("/relay/health"), TRY_TIME), HttpResponse.BodyHandlers.discarding()).thenCompose(answer -> {
            if (answer.statusCode() == 200) race.answered(relay, System.nanoTime() - started);
            return check(http, relay, race, done + 1);
        });
    }

    /** The relays of a list and its default one. */
    static final class Listed {
        final List<URI> origins;
        final URI standard;

        Listed(List<URI> origins, URI standard) {
            this.origins = origins;
            this.standard = standard;
        }
    }

    private static final class Race {
        final CompletableFuture<Void> over = new CompletableFuture<>();
        private final Listed listed;
        private final Map<URI, Long> best = new HashMap<>();
        private final Map<URI, Integer> answers = new HashMap<>();
        private int running;

        Race(Listed listed) {
            this.listed = listed;
            running = listed.origins.size();
        }

        synchronized void answered(URI relay, long nanos) {
            if (over.isDone()) return;
            best.merge(relay, nanos, Math::min);
            if (answers.merge(relay, 1, Integer::sum) == TRIES) over.completeOnTimeout(null, LATE_MS, TimeUnit.MILLISECONDS);
        }

        void finished() {
            boolean last;
            synchronized (this) { last = --running == 0; }
            if (last) over.complete(null);
        }

        /** Every relay, nearest first and those that did not answer in time last. None when nothing answered. */
        synchronized List<URI> order(long tieNanos) {
            List<URI> order = new ArrayList<>(best.keySet());
            if (order.isEmpty()) return List.of();
            order.sort(Comparator.comparing(best::get));
            Long standard = best.get(listed.standard);
            if (standard != null && standard - best.get(order.get(0)) <= tieNanos) {
                order.remove(listed.standard);
                order.add(0, listed.standard);
            }
            if (standard == null) order.add(listed.standard);
            for (URI relay : listed.origins) if (!order.contains(relay)) order.add(relay);
            return List.copyOf(order);
        }
    }

    static Listed parse(String json, URI builtIn) throws IOException {
        Map<String, URI> listed = new LinkedHashMap<>();
        String standard;
        try {
            JsonObject list = JsonParser.parseString(json).getAsJsonObject();
            if (list.get("v").getAsInt() != 1) throw new IOException("unknown relay list");
            JsonArray relays = list.getAsJsonArray("relays");
            for (int i = 0; i < relays.size() && i < MOST_RELAYS; i++) {
                if (!relays.get(i).isJsonObject()) continue;
                JsonObject relay = relays.get(i).getAsJsonObject();
                String id = RoomApi.text(relay, "id");
                URI origin = origin(RoomApi.text(relay, "origin"), builtIn.getScheme());
                if (id != null && ID.matcher(id).matches() && origin != null && !listed.containsKey(id) && !listed.containsValue(origin)) listed.put(id, origin);
            }
            JsonElement named = list.get("default");
            standard = named == null || !named.isJsonPrimitive() ? "" : named.getAsString();
        } catch (RuntimeException e) {
            throw new IOException("not a relay list", e);
        }
        if (listed.isEmpty()) throw new IOException("no relay in the list");
        List<URI> origins = List.copyOf(listed.values());
        return new Listed(origins, listed.getOrDefault(standard, origins.contains(builtIn) ? builtIn : origins.get(0)));
    }

    /** https://host[:port], the one form a listed relay may have, or null. */
    static URI origin(String value, String scheme) {
        if (value == null || value.length() > 200) return null;
        try {
            URI uri = new URI(value);
            String path = uri.getRawPath();
            if (!scheme.equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null
                    || uri.getRawFragment() != null || !(path == null || path.isEmpty() || path.equals("/"))) return null;
            return new URI(scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (uri.getPort() < 0 ? "" : ":" + uri.getPort()));
        } catch (URISyntaxException e) {
            return null;
        }
    }
}
