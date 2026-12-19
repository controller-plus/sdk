package plus.controller.host;

import static plus.controller.host.TestMain.check;
import static plus.controller.host.TestMain.test;

import java.io.InputStream;
import java.net.http.HttpClient;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import plus.controller.host.Harness.NodeHost;
import plus.controller.host.Harness.Phones;
import plus.controller.host.Harness.Watched;

/** wss:// against a real TLS ControllerHost with a throwaway certificate: the chain and the host name are both checked. */
final class SecureTransportTests {
    private SecureTransportTests() {}

    static final String PASS = "test-only";

    static Path keystore() throws Exception {
        Path dir = Files.createDirectories(Harness.OUT.resolve("tls"));
        Path pfx = dir.resolve("localhost.p12");
        Files.deleteIfExists(pfx);
        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();
        Process p = new ProcessBuilder(keytool, "-genkeypair", "-alias", "t", "-keyalg", "RSA", "-keysize", "2048", "-validity", "2",
                "-dname", "CN=localhost", "-ext", "san=dns:localhost", "-storetype", "PKCS12", "-keystore", pfx.toString(),
                "-storepass", PASS, "-keypass", PASS).redirectErrorStream(true).start();
        p.getInputStream().readAllBytes();
        if (p.waitFor() != 0) throw new IllegalStateException("keytool failed");
        return pfx;
    }

    /** An HttpClient that trusts only this certificate. Verification stays on, including the host name. */
    static HttpClient trusting(Path pfx) throws Exception {
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (InputStream in = Files.newInputStream(pfx)) { ks.load(in, PASS.toCharArray()); }
        Certificate cert = ks.getCertificate("t");
        KeyStore trust = KeyStore.getInstance("PKCS12");
        trust.load(null, null);
        trust.setCertificateEntry("t", cert);
        TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tmf.init(trust);
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, tmf.getTrustManagers(), null);
        return HttpClient.newBuilder().sslContext(ctx).connectTimeout(Duration.ofSeconds(3)).build();
    }

    static void register() {
        test("tls: a self-signed host is refused by default; trusting its certificate connects and plays", () -> {
            Path pfx = keystore();
            int port = Harness.PORT + 1;
            Map<String, String> env = Map.of("PORT", String.valueOf(port), "TLS_PFX", pfx.toString(), "TLS_PASS", PASS,
                    "PUBLIC_ORIGIN", "https://localhost:" + port);
            try (NodeHost host = new NodeHost(env)) {
                check(host.credentials.endpoint().toString().startsWith("wss://localhost:"), "endpoint is wss: " + host.credentials);
                // Default trust store: the throwaway certificate is not trusted, so the token must not be sent.
                try (Watched game = new Watched(host.credentials, new HostClient.Options().retryDelay(Duration.ofMillis(200)))) {
                    check(game.until(() -> game.count(HostEvent.Kind.ERROR) >= 2, 8000), "connection errors: " + game.log);
                    check(!game.client.isReady(), "never ready");
                    check(game.log.stream().allMatch(e -> e.kind() == HostEvent.Kind.ERROR && "transport_error".equals(e.code())), "only transport errors: " + game.log);
                    check(game.client.failure() == null, "transport failures are retried");
                }
                // With this certificate trusted (verification on), the whole flow works over wss.
                try (Watched game = new Watched(host.credentials, new HostClient.Options().httpClient(trusting(pfx)))) {
                    game.ready();
                    check(game.client.isReady(), "ready over wss");
                }
            }
        });

        test("tls: a trusted chain for the wrong host name is refused", () -> {
            Path pfx = keystore();
            int port = Harness.PORT + 2;
            Map<String, String> env = Map.of("PORT", String.valueOf(port), "TLS_PFX", pfx.toString(), "TLS_PASS", PASS,
                    "PUBLIC_ORIGIN", "https://localhost:" + port);
            try (NodeHost host = new NodeHost(env)) {
                // The certificate names only "localhost". Connecting by IP must fail the host name check.
                Credentials byIp = new Credentials("wss://127.0.0.1:" + port + "/ws", host.credentials.room(), "x-placeholder-token", null);
                try (Watched game = new Watched(byIp, new HostClient.Options().httpClient(trusting(pfx)).retryDelay(Duration.ofMillis(200)))) {
                    check(game.until(() -> game.count(HostEvent.Kind.ERROR) >= 2, 8000), "errors for the wrong name");
                    check(!game.client.isReady(), "not ready");
                }
                try (Watched game = new Watched(host.credentials, new HostClient.Options().httpClient(trusting(pfx)))) {
                    game.ready();
                    check(game.client.isReady(), "by the right name it connects");
                }
            }
        });
    }
}
