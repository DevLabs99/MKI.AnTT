// MKI.AnTT optional team catalogue. The web server may only submit for review.
// The local operator must approve each entry from the command line.
package mki;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.HexFormat;
import java.security.MessageDigest;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

final class Catalogue {
    private static final String ROUTE = "/api/catalogue";
    private static final String ORIGIN = System.getenv().getOrDefault("MKI_ORIGIN", "http://127.0.0.1:5173");
    private static final Path STORE = Path.of(System.getenv().getOrDefault("MKI_CATALOGUE_DIR", ".catalogue"));
    private static final Path INBOX = STORE.resolve("pending");
    private static final Path REVIEWED = STORE.resolve("approved");
    private static final int SIZE_LIMIT = 168 * 1024;
    private static final Semaphore ACTIVE = new Semaphore(1);

    private static String verified(Path input) throws Exception {
        Path output = Files.createTempFile(STORE,"check-",".tmp");
        try {
            var builder = new ProcessBuilder("node","scripts/accept.mts",input.toString());
            builder.environment().keySet().retainAll(java.util.Set.of("PATH","LANG","LC_ALL",
                    "SSL_CERT_FILE","NODE_EXTRA_CA_CERTS","HTTPS_PROXY","HTTP_PROXY","NO_PROXY","NODE_USE_ENV_PROXY"));
            builder.redirectOutput(output.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD);
            var p = builder.start();
            p.getOutputStream().close();
            if (!p.waitFor(42,TimeUnit.SECONDS)) {
                p.descendants().forEach(ProcessHandle::destroyForcibly);
                p.destroyForcibly();
                throw new IOException("Check timed out");
            }
            if (p.exitValue()!=0 || Files.size(output)>SIZE_LIMIT+2048) throw new IOException("Check failed");
            return Files.readString(output);
        } finally {
            Files.deleteIfExists(output);
        }
    }

    private static String key(String record) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(record.getBytes(StandardCharsets.UTF_8)));
    }

    private static long count(Path folder) throws IOException {
        try (var entries=Files.list(folder)) {
            return entries.filter(p->p.toString().endsWith(".json")).count();
        }
    }

    private static Path find(Path folder,String id) {
        if (!id.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("Use the full submission digest");
        return folder.resolve(id+".json");
    }

    private static void send(HttpExchange x,int code,String json) throws IOException {
        byte[] payload=json.getBytes(StandardCharsets.UTF_8);
        x.getResponseHeaders().set("Content-Type","application/json; charset=utf-8");
        x.getResponseHeaders().set("Cache-Control","no-store");
        x.getResponseHeaders().set("X-Content-Type-Options","nosniff");
        x.sendResponseHeaders(code,payload.length);
        x.getResponseBody().write(payload);
    }

    private static void readApproved(HttpExchange x) throws IOException {
        var list = new java.util.StringJoiner(",","[","]");
        try(var files=Files.list(REVIEWED)) {
            for(Path file:files.filter(p->p.toString().endsWith(".json")).sorted().limit(64).toList()){
                list.add(Files.readString(file));
            }
        }
        send(x,200,list.toString());
    }

    private static void submit(HttpExchange x) throws IOException {
        if(!ORIGIN.equals(x.getRequestHeaders().getFirst("Origin")) ||
            !"application/json".equalsIgnoreCase(x.getRequestHeaders().getFirst("Content-Type"))){
            send(x,403,"{\"error\":\"Origin or content type rejected\"}");return;
        }
        if(!ACTIVE.tryAcquire()){
            send(x,429,"{\"error\":\"Verifier busy. Retry shortly.\"}");return;
        }
        try{
            byte[] body=x.getRequestBody().readNBytes(SIZE_LIMIT+1);
            if(body.length>SIZE_LIMIT){send(x,413,"{\"error\":\"Submission too large\"}");return;}
            if(count(INBOX)>=64){send(x,429,"{\"error\":\"Review queue full\"}");return;}
            Path input=Files.createTempFile(STORE,"pending-",".tmp");
            String id;
            try{
                Files.write(input,body);
                String safe=verified(input);
                id=key(safe);
                Files.writeString(find(INBOX,id),safe,StandardOpenOption.CREATE_NEW);
            }catch(FileAlreadyExistsException duplicate){
                send(x,409,"{\"error\":\"Already queued\"}");return;
            }catch(Exception e){
                send(x,422,"{\"error\":\"Could not confirm on devnet. Check source or retry later.\"}");return;
            }finally{Files.deleteIfExists(input);}
            send(x,202,"{\"pending\":true,\"id\":\"" + id + "\"}");
        }finally{ACTIVE.release();}
    }

    static void run(String[] args) throws Exception {
        Files.createDirectories(INBOX);
        Files.createDirectories(REVIEWED);
        String mode=args.length>1?args[1]:"help";
        if(mode.equals("serve")){
            URI origin=URI.create(ORIGIN);
            if (origin.getHost()==null || !("https".equals(origin.getScheme()) ||
                 ORIGIN.startsWith("http://127.0.0.1:") || ORIGIN.startsWith("http://localhost:")))
                throw new IllegalArgumentException("Set an HTTPS or local MKI_ORIGIN");
            var server=HttpServer.create(new InetSocketAddress("127.0.0.1",41918),8);
            server.createContext(ROUTE,x->{
                try(x) {
                    if(!ROUTE.equals(x.getRequestURI().getPath())){send(x,404,"{}");return;}
                    switch(x.getRequestMethod()){
                        case "GET" -> readApproved(x);
                        case "POST" -> submit(x);
                        default -> send(x,405,"{}");
                    }
                }
            });
            server.setExecutor(Executors.newFixedThreadPool(4));
            server.start();
            System.err.println("Catalogue listening on 127.0.0.1:41918, submissions from "+ORIGIN);
            return;
        }
        if(mode.equals("list")){
            try(var files=Files.list(INBOX)){
                files.filter(p->p.toString().endsWith(".json")).forEach(System.out::println);
            }
            return;
        }
        if(args.length==3 && mode.equals("approve")){
            Path record=find(INBOX,args[2]);
            if(!key(Files.readString(record)).equals(args[2]))throw new IOException("Changed since review");
            if(count(REVIEWED)>=64)throw new IOException("Catalogue full");
            String checked=verified(record);
            Path out=Files.createTempFile(STORE,"publish-",".tmp");
            try{
                Files.writeString(out,checked);
                Files.move(out,find(REVIEWED,args[2]),StandardCopyOption.ATOMIC_MOVE);
                Files.delete(record);
            }finally{Files.deleteIfExists(out);}
            System.out.println("Approved after a fresh devnet comparison.");
            return;
        }
        System.err.println("scripts/mki catalogue serve | list | approve DIGEST");
    }
}
