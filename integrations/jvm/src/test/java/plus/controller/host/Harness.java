package plus.controller.host;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

/** Test support: real Node child processes (the SDK ControllerHost and Session phones), cleaned up on every exit. */
final class Harness {
    private Harness() {}

    static final List<Process> CHILDREN = Collections.synchronizedList(new ArrayList<>());
    static final Path JVM_DIR = Path.of(System.getProperty("cp.jvm.dir", "."));
    static final Path OUT = Path.of(System.getProperty("cp.out", System.getProperty("java.io.tmpdir")));
    static final int PORT = Integer.parseInt(System.getProperty("cp.port", "49030"));

    static {
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            for (Process p : CHILDREN) p.destroy();
        }));
    }

    static Process spawn(String script, Map<String, String> env, String log) throws IOException {
        ProcessBuilder pb = new ProcessBuilder("node", script).directory(JVM_DIR.toFile());
        pb.environment().putAll(env);
        File logs = OUT.resolve("logs").toFile();
        logs.mkdirs();
        pb.redirectError(ProcessBuilder.Redirect.to(new File(logs, log)));
        Process p = pb.start();
        CHILDREN.add(p);
        return p;
    }

    static void stop(Process p) {
        try {
            p.getOutputStream().close(); // the Node host stops when its stdin closes
        } catch (IOException ignored) { }
        try {
            if (!p.waitFor(5, TimeUnit.SECONDS)) { p.destroy(); p.waitFor(3, TimeUnit.SECONDS); }
            if (p.isAlive()) p.destroyForcibly();
        } catch (InterruptedException e) {
            p.destroyForcibly();
        }
        CHILDREN.remove(p);
    }

    /** A real SDK ControllerHost on a loopback port. Credentials arrive on the child's stdout pipe. */
    static final class NodeHost implements AutoCloseable {
        final Process process;
        final String credentialsJson;
        final Credentials credentials;

        NodeHost(Map<String, String> extra) throws Exception {
            Map<String, String> env = new java.util.HashMap<>(Map.of("PORT", String.valueOf(PORT)));
            env.putAll(extra);
            process = spawn("node/host.mjs", env, "host-" + PORT + ".log");
            BufferedReader r = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8));
            java.util.concurrent.CompletableFuture<String> line = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
                try { return r.readLine(); } catch (IOException e) { throw new IllegalStateException(e); }
            });
            credentialsJson = line.get(15, TimeUnit.SECONDS);
            credentials = Credentials.fromJson(credentialsJson);
        }

        NodeHost() throws Exception { this(Map.of()); }

        String joinUrl() { return credentials.joinUrl(); }

        @Override public void close() { stop(process); }
    }

    /** Real SDK Session phones, driven by JSON lines. */
    static final class Phones implements AutoCloseable {
        final Process process;
        final Writer in;
        final List<JsonObject> events = new CopyOnWriteArrayList<>();
        private int sent, acked;
        private String failure;

        Phones() throws Exception {
            process = spawn("src/test/node/phones.mjs", Map.of(), "phones-" + PORT + ".log");
            in = new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8);
            Thread reader = new Thread(() -> {
                try (BufferedReader r = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                    for (String l; (l = r.readLine()) != null; ) {
                        JsonObject o = JsonParser.parseString(l).getAsJsonObject();
                        synchronized (this) {
                            String ev = o.get("ev").getAsString();
                            if (ev.equals("ack")) acked++;
                            else if (ev.equals("fail")) { acked++; failure = o.get("message").getAsString(); }
                            else events.add(o);
                            notifyAll();
                        }
                    }
                } catch (IOException ignored) { }
            }, "phones-reader");
            reader.setDaemon(true);
            reader.start();
        }

        /** Sends one command and waits until the phone driver finished it. */
        synchronized JsonObject cmd(String cmd, String id, Object... kv) throws Exception {
            JsonObject o = new JsonObject();
            o.addProperty("cmd", cmd);
            if (id != null) o.addProperty("id", id);
            for (int i = 0; i < kv.length; i += 2) {
                String key = (String) kv[i];
                Object v = kv[i + 1];
                if (v instanceof String) o.addProperty(key, (String) v);
                else if (v instanceof Number) o.addProperty(key, (Number) v);
                else if (v instanceof JsonObject) o.add(key, (JsonObject) v);
                else if (v instanceof int[]) { var a = new com.google.gson.JsonArray(); for (int x : (int[]) v) a.add(x); o.add(key, a); }
                else if (v instanceof double[]) { var a = new com.google.gson.JsonArray(); for (double x : (double[]) v) a.add(x); o.add(key, a); }
            }
            sent++;
            failure = null;
            in.write(o + "\n");
            in.flush();
            long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (acked < sent) {
                long left = deadline - System.nanoTime();
                if (left <= 0) throw new IllegalStateException("phone driver did not answer " + cmd);
                TimeUnit.NANOSECONDS.timedWait(this, left);
            }
            if (failure != null) throw new IllegalStateException("phone command " + cmd + " failed: " + failure);
            return o;
        }

        /** Joins a phone; returns {playerId, resume}. */
        JsonObject join(String id, String name, String joinUrl, String resume) throws Exception {
            if (resume == null) cmd("join", id, "name", name, "join", joinUrl);
            else cmd("join", id, "name", name, "join", joinUrl, "resume", resume);
            return last(e -> e.get("ev").getAsString().equals("joined") && e.get("id").getAsString().equals(id));
        }

        JsonObject last(Predicate<JsonObject> test) {
            JsonObject found = null;
            for (JsonObject e : events) if (test.test(e)) found = e;
            return found;
        }

        long count(Predicate<JsonObject> test) { return events.stream().filter(test).count(); }

        boolean waitFor(Predicate<JsonObject> test, long ms) throws InterruptedException {
            return Harness.until(() -> events.stream().anyMatch(test), ms);
        }

        @Override public void close() {
            try { in.write("{\"cmd\":\"quit\"}\n"); in.flush(); } catch (IOException ignored) { }
            stop(process);
        }
    }

    static boolean until(BooleanSupplier condition, long ms) throws InterruptedException {
        long deadline = System.nanoTime() + ms * 1_000_000L;
        while (System.nanoTime() < deadline) {
            if (condition.getAsBoolean()) return true;
            Thread.sleep(10);
        }
        return condition.getAsBoolean();
    }

    /** A client plus the event log, which every poll appends to. */
    static final class Watched implements AutoCloseable {
        final HostClient client;
        final List<HostEvent> log = new ArrayList<>();

        Watched(Credentials c, HostClient.Options o) { client = new HostClient(c, o).start(); }

        void pump() { log.addAll(client.poll()); }

        boolean until(BooleanSupplier condition, long ms) throws InterruptedException {
            return Harness.until(() -> { pump(); return condition.getAsBoolean(); }, ms);
        }

        long count(HostEvent.Kind kind) { return log.stream().filter(e -> e.kind() == kind).count(); }

        boolean saw(HostEvent.Kind kind, String playerId) {
            return log.stream().anyMatch(e -> e.kind() == kind && (playerId == null || playerId.equals(e.playerId())));
        }

        void ready() throws Exception {
            if (!client.awaitReady(Duration.ofSeconds(10))) throw new IllegalStateException("host client not ready");
            pump();
        }

        @Override public void close() { client.close(); }
    }
}
