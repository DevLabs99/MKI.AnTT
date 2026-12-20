// MKI.AnTT · local proof worker. Java 21, no application-server dependencies.
// The listener is for one developer on loopback. Never run it as a public service.
package mki;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;

public final class Workbench {
    private static final int PORT = 41917;
    private static final int MAX_SOURCE = 128 * 1024;
    private static final int MAX_LOG = 64 * 1024;
    private static final Path ROOT = Path.of("").toAbsolutePath().normalize();
    private static final Pattern SYMBOL = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*");
    private static final Set<String> TASKS = Set.of("lean", "antt", "translate", "compile", "rattle");
    private static final Semaphore BUSY = new Semaphore(1);
    private static final String ORIGIN = System.getenv().getOrDefault("MKI_ORIGIN","http://127.0.0.1:5173");
    private static final String TOKEN = makeToken();

    record Step(int status, String text) {}
    record Result(boolean ok, String task, String sourceHash, String log, String binary,
                  String binaryHash, String certificate, String certificateHash, long elapsedMs) {
        String json() {
            return "{\"ok\":" + ok + ",\"task\":" + quote(task)
                + ",\"sourceHash\":" + quote(sourceHash) + ",\"log\":" + quote(log)
                + ",\"binary\":" + quote(binary) + ",\"binaryHash\":" + quote(binaryHash)
                + ",\"certificate\":" + quote(certificate)
                + ",\"certificateHash\":" + quote(certificateHash) + ",\"elapsedMs\":" + elapsedMs + "}";
        }
    }

    private static String makeToken() {
        byte[] bytes = new byte[24];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String quote(String text) {
        var out = new StringBuilder("\"");
        for (int i = 0; i < text.length(); ++i) {
            char c = text.charAt(i);
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 32 || Character.isSurrogate(c)) out.append(String.format("\\u%04x", (int)c));
            else out.append(c);
        }
        return out.append('"').toString();
    }

    static String hash(byte[] data) throws NoSuchAlgorithmException {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    }

    private static Path required(String variable) {
        String value = System.getenv(variable);
        if (value == null || value.isBlank()) throw new IllegalStateException("Set " + variable + " in the worker environment");
        return Path.of(value).toAbsolutePath().normalize();
    }

    private static void cleanup(Path dir) throws IOException {
        try (var tree = Files.walk(dir)) {
            for (var path : tree.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }

    static Step execute(Path dir, Map<String,String> env, int timeout, String... argv) throws Exception {
        var pb = new ProcessBuilder(argv).directory(dir.toFile()).redirectErrorStream(true);
        var processEnv = pb.environment();
        // A proof job needs the toolchain, not wallet credentials or the worker token.
        processEnv.keySet().retainAll(Set.of("PATH","HOME","LANG","LC_ALL","RUSTUP_HOME","CARGO_HOME",
            "RUSTUP_TOOLCHAIN","ANTT","LEAN35","LEANSVM","MKI_TR","LEAN_SYSROOT"));
        processEnv.put("LEAN_NUM_THREADS", "2");
        processEnv.put("JOBS", "2");
        processEnv.putAll(env);
        Process p = pb.start();
        p.getOutputStream().close();
        var log = new ByteArrayOutputStream();
        var reader = Thread.ofVirtual().start(() -> {
            try (InputStream in = p.getInputStream()) {
                byte[] chunk = new byte[4096];
                for (int n; (n = in.read(chunk)) >= 0;) {
                    int take = Math.min(n, MAX_LOG - log.size());
                    if (take > 0) log.write(chunk, 0, take);
                }
            } catch (IOException ignored) { /* closed on timeout */ }
        });
        boolean settled;
        try {
            settled = p.waitFor(timeout, TimeUnit.SECONDS);
        } finally {
            if (p.isAlive()) {
                p.descendants().forEach(ProcessHandle::destroyForcibly);
                p.destroyForcibly();
                p.waitFor(3, TimeUnit.SECONDS);
            }
        }
        reader.join(2500);
        String text = log.toString(StandardCharsets.UTF_8).replace(dir.toString(), ".")
            .replace(ROOT.toString(), ".").replaceAll("/tmp/mki-bridge\\.[a-zA-Z0-9]+","[bridge]");
        for (String key : List.of("ANTT","LEANSVM","LEAN35","LEAN_SYSROOT")){
            String root = System.getenv(key);
            if (root != null && !root.isBlank()) text = text.replace(root,"[" + key + "]");
        }
        if (log.size() == MAX_LOG) text += "\n[Output truncated]";
        return new Step(settled ? p.exitValue() : 124, settled ? text : "Worker timeout. No verdict.\n" + text);
    }

    private static Step checkAnTT(Path dir, String src) throws Exception {
        Path ant = required("ANTT"), lib = ant.resolve("lib");
        Files.createDirectories(dir.resolve("src"));
        Files.writeString(dir.resolve("src/Lib.antt"), src);
        Files.writeString(dir.resolve("antt-project.json"), "{\"name\":\"mki\",\"mounts\":{\"std\":"
            + quote(lib.toString()) + ",\"native\":" + quote(lib.resolve("native").toString())
            + "},\"native-extensions\":[\"nat\"]}");
        return execute(dir, Map.of(), 120, ant.resolve("target/release/antt").toString(), "check","--no-cache","src");
    }

    private static Step compileLean(Path dir, String symbol) throws Exception {
        Path svm = required("LEANSVM");
        Map<String,String> env = Map.of("LEAN_PATH", dir + File.pathSeparator + svm.resolve(".lake/build/lib/lean"));
        Step check = execute(dir, env, 150, "lean","-E","hasSorry","-o","Program.olean","Program.lean");
        if (check.status() != 0) return check;
        Step build = execute(dir, env, 180, svm.resolve(".lake/build/bin/lean-svm").toString(),
            "build","Program",symbol,"-o","output.so","--certify-artifact","output.cert");
        if (build.status() != 0) return new Step(build.status(), check.text() + build.text());
        Step audit = execute(dir, env, 120, svm.resolve(".lake/build/bin/lean-svm").toString(),
            "certify","Program",symbol,"--check-frame-layout","output.so");
        return new Step(audit.status(), check.text() + build.text() + audit.text());
    }

    static Result run(String task, String symbol, byte[] bytes) throws Exception {
        if (!TASKS.contains(task)) throw new IllegalArgumentException("Unknown job");
        if (bytes.length == 0 || bytes.length > MAX_SOURCE) throw new IllegalArgumentException("Use a 1–131072 byte source file");
        if ((task.equals("translate") || task.equals("compile")) && !SYMBOL.matcher(symbol).matches())
            throw new IllegalArgumentException("Specify a valid theorem or entrypoint name");
        String source = new String(bytes, StandardCharsets.UTF_8);
        if (!Arrays.equals(bytes,source.getBytes(StandardCharsets.UTF_8)) || source.indexOf(0) != -1)
            throw new IllegalArgumentException("Expected UTF-8 source");
        var dir = Files.createTempDirectory("mki-proof-");
        var start = Instant.now();
        try {
            Path input = dir.resolve("Program.lean");
            Files.write(input, bytes);
            Step result = switch(task) {
                case "lean" -> execute(dir, Map.of(), 90, "lean","-E","hasSorry","Program.lean");
                case "antt" -> checkAnTT(dir,source);
                case "compile" -> compileLean(dir,symbol);
                case "rattle" -> {
                    Files.writeString(dir.resolve("Program.rt"), source);
                    yield execute(dir, Map.of(), 30, "rattlec","build","Program.rt","-o","output.so");
                }
                case "translate" -> execute(dir, Map.of(), 300, "bash", ROOT.resolve("scripts/bridge.sh").toString(),
                    input.toString(), symbol, dir.resolve("bridge").toString());
                default -> throw new IllegalArgumentException("Unrecognised task");
            };
            String data = "", digest = "", structure = "", certificate = "", certificateHash = "";
            if (result.status() == 0 && (task.equals("compile") || task.equals("rattle"))) {
                var exe = dir.resolve("output.so");
                if (Files.size(exe) > 8*1024*1024) throw new IOException("Binary exceeds the 8 MiB export cap");
                byte[] buf = Files.readAllBytes(exe);
                structure = new ProgramImage(buf).summary();
                data = Base64.getEncoder().encodeToString(buf);
                digest = hash(buf);
                if (task.equals("compile")) {
                    byte[] cert = Files.readAllBytes(dir.resolve("output.cert"));
                    if (cert.length < 8 || !new String(cert,0,7,StandardCharsets.US_ASCII).equals("LSVMART"))
                        throw new IOException("Malformed Lean SVM certificate");
                    certificate = Base64.getEncoder().encodeToString(cert);
                    certificateHash = hash(cert);
                }
            }
            String log = result.text().strip();
            if (!structure.isEmpty()) log = (log + "\n" + structure).strip();
            if (log.isBlank()) log = "Checker exit " + result.status();
            return new Result(result.status()==0,task,hash(bytes),log,data,digest,certificate,certificateHash,Duration.between(start,Instant.now()).toMillis());
        } finally { cleanup(dir); }
    }
    private static void reply(HttpExchange x, int status, String json) throws IOException {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        x.getResponseHeaders().set("Content-Type","application/json; charset=utf-8");
        x.getResponseHeaders().set("Cache-Control","no-store");
        x.getResponseHeaders().set("X-Content-Type-Options","nosniff");
        x.sendResponseHeaders(status, body.length);
        x.getResponseBody().write(body);
    }

    private static boolean known(String task, byte[] data, String symbol) throws IOException {
        if (task.equals("rattle")) return false;
        if (task.equals("compile")) {
            for (String name : List.of("Counter","Noop")) {
                Path f = ROOT.resolve("proofs/programs/" + name + ".lean");
                if (symbol.equals("Examples." + name + ".entrypoint") && Files.exists(f) &&
                    MessageDigest.isEqual(data,Files.readAllBytes(f))) return true;
            }
            return false;
        }
        String suffix = task.equals("antt") ? ".antt" : ".lean";
        for (String name : List.of("Fee","Budget","Liquidity","Escrow")) {
            Path f = ROOT.resolve("proofs/" + name + suffix);
            if (MessageDigest.isEqual(data,Files.readAllBytes(f))) return true;
        }
        return false;
    }

    static void serve(boolean trusted) throws IOException {
        URI origin = URI.create(ORIGIN);
        boolean local = Set.of("localhost", "127.0.0.1").contains(origin.getHost());
        if (!(ORIGIN.equals(origin.getScheme()+"://"+origin.getRawAuthority()) &&
              (origin.getScheme().equals("https") || (local && origin.getScheme().equals("http")))))
            throw new IllegalArgumentException("MKI_ORIGIN needs an exact web origin, no trailing slash");
        if (trusted && !local) throw new IllegalArgumentException("Custom code mode accepts only a local app");
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1",PORT), 6);
        server.createContext("/v1/", x -> {
            try (x) {
                var headers = x.getRequestHeaders();
                if (!ORIGIN.equals(headers.getFirst("Origin")) || !("127.0.0.1:"+PORT).equals(headers.getFirst("Host"))) {
                    reply(x,403,"{\"error\":\"Origin rejected\"}"); return;
                }
                var out = x.getResponseHeaders();
                out.set("Access-Control-Allow-Origin",ORIGIN);
                out.set("Access-Control-Allow-Methods","POST, OPTIONS");
                out.set("Access-Control-Allow-Headers","Authorization, Content-Type, X-MKI-Name");
                out.set("Access-Control-Allow-Private-Network","true");
                if ("OPTIONS".equals(x.getRequestMethod())) { x.sendResponseHeaders(204,-1); return; }
                String auth = Objects.toString(headers.getFirst("Authorization"),"");
                if (!"POST".equals(x.getRequestMethod()) || !MessageDigest.isEqual(
                        auth.getBytes(StandardCharsets.UTF_8), ("Bearer " + TOKEN).getBytes(StandardCharsets.UTF_8))) {
                    reply(x,401,"{\"error\":\"Pair this tab with your running worker\"}"); return;
                }
                String task=x.getRequestURI().getPath().substring(4);
                if (task.equals("health")) {
                    reply(x,200,"{\"ok\":true,\"trusted\":"+trusted+"}"); return;
                }
                if (!TASKS.contains(task)) { reply(x,404,"{\"error\":\"No such task\"}"); return; }
                if (!BUSY.tryAcquire()) { reply(x,429,"{\"error\":\"A job is already running\"}"); return; }
                try {
                    byte[] data=x.getRequestBody().readNBytes(MAX_SOURCE+1);
                    String name=Objects.toString(headers.getFirst("X-MKI-Name"),"");
                    if (!trusted && !known(task,data,name)) {
                        reply(x,403,"{\"error\":\"Bundled files only. Review your edits and use the local CLI to check your own source.\"}"); return;
                    }
                    reply(x,200,run(task,name,data).json());
                } catch (Exception ex) {
                    reply(x,400,"{\"error\":"+quote(ex.getMessage()==null?"Job failed":ex.getMessage())+"}");
                } finally { BUSY.release(); }
            }
        });
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.start();
        System.err.println("MKI.AnTT • local worker for " + ORIGIN + " on 127.0.0.1:" + PORT);
        System.err.println("Pair in this tab only: " + TOKEN);
        System.err.println(trusted ? "Trusted source mode. Your Lean code can perform IO. Only open code you wrote and reviewed."
                                   : "Bundled proof files only. Ctrl+C stops the listener.");
    }

    public static void main(String[] args) throws Exception {
        if (args.length > 0 && args[0].equals("catalogue")) { Catalogue.run(args); return; }
        if (args.length > 0 && args[0].equals("inspect")) {
            if (!ProgramImage.inspect(args)) System.exit(1);
            return;
        }
        if (args.length > 0 && args[0].equals("serve")) {
            serve(args.length == 2 && args[1].equals("--trusted-local-source")); return;
        }
        if (args.length < 2 || !TASKS.contains(args[0])) {
            System.err.println("mki serve | (lean|antt|rattle|translate|compile) FILE [NAME]"); System.exit(2);
        }
        Result r=run(args[0],args.length>2 ? args[2] : "",Files.readAllBytes(Path.of(args[1])));
        System.out.println(r.json());
        if (!r.ok()) System.exit(1);
    }
}
