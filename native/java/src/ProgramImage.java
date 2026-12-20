// Lightweight, offline structural checks for the sBPF v3 files our compilers produce.
// These are not a replacement for the VM loader or a program proof.
package mki;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;

final class ProgramImage {
    private static final int LIMIT = 8 * 1024 * 1024;
    private final ByteBuffer data;
    private final byte[] bytes;
    private final long entry;
    private final int codeBytes;
    private final int segments;
    private final String digest;

    private static void require(boolean condition, String why) throws IOException {
        if (!condition) throw new IOException(why);
    }

    private int shortAt(int offset) {
        return Short.toUnsignedInt(data.getShort(offset));
    }

    private void range(long offset, long length) throws IOException {
        require(offset >= 0 && offset <= bytes.length && length >= 0 &&
                length <= bytes.length - offset, "Truncated ELF data");
    }

    ProgramImage(byte[] raw) throws IOException, NoSuchAlgorithmException {
        require(raw.length >= 64 && raw.length <= LIMIT, "Invalid executable size");
        bytes = raw;
        data = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN);
        require(data.getInt(0) == 0x464c457f && data.get(4) == 2 && data.get(5) == 1 &&
                data.get(6) == 1 && data.getInt(20) == 1, "Expected a little-endian ELF64 file");
        require(shortAt(16) == 3 && shortAt(18) == 247 && data.getInt(48) == 3,
                "Expected an sBPF v3 shared object");
        require(shortAt(52) == 64 && shortAt(54) == 56, "Unexpected header lengths");
        entry = data.getLong(24);
        long start = data.getLong(32);
        int count = shortAt(56);
        require(count > 0 && count <= 128, "Invalid segment count");
        range(start, 56L * count);
        boolean mapsEntry = false;
        int loaded = 0, instructions = 0;
        for (int i=0; i<count; ++i) {
            int base = (int) start + 56 * i;
            if (data.getInt(base) != 1) continue;
            ++loaded;
            int flags = data.getInt(base + 4);
            long offset = data.getLong(base + 8);
            long address = data.getLong(base + 16);
            long size = data.getLong(base + 32);
            long memorySize = data.getLong(base + 40);
            range(offset, size);
            require(address >= 0 && size <= memorySize, "Invalid loadable segment");
            if ((flags & 1) == 0) continue;
            require((flags & 2) == 0 && size % 8 == 0 && address % 8 == 0,
                    "Invalid executable segment permissions or alignment");
            instructions = Math.addExact(instructions, (int) size);
            if (entry >= address && entry - address < size && entry % 8 == 0) mapsEntry = true;
        }
        require(mapsEntry, "Entry is outside executable data");
        codeBytes = instructions;
        segments = loaded;
        digest = Workbench.hash(bytes);
    }

    String summary(){
        return "ELF64 sBPF v3 · " + segments + " loadable segments · " + codeBytes +
                " code bytes · entry 0x" + Long.toHexString(entry);
    }

    private String json(){
        return "{\"format\":\"sBPF-v3\",\"sha256\":\"" + digest + "\",\"entry\":\"" +
               Long.toUnsignedString(entry) + "\",\"bytes\":" + bytes.length +
               ",\"codeBytes\":" + codeBytes + ",\"segments\":" + segments + "}";
    }

    static byte[] read(String path) throws IOException {
        Path file = Path.of(path);
        require(Files.isRegularFile(file) && Files.size(file) <= LIMIT, "Expected a file up to 8 MiB");
        return Files.readAllBytes(file);
    }

    static boolean inspect(String[] args) throws Exception {
        if (args.length != 2 && args.length != 3) {
            throw new IllegalArgumentException("mki inspect compiled.so [program-data-without-header.bin]");
        }
        var image = new ProgramImage(read(args[1]));
        if (args.length == 2) {
            System.out.println(image.json());
            return true;
        }
        byte[] deployed = read(args[2]);
        int at = Arrays.mismatch(image.bytes, deployed);
        if (at == image.bytes.length) {
            while (at < deployed.length && deployed[at] == 0) ++at;
            if (at == deployed.length) at = -1;
        }
        System.out.println("{\"image\":" + image.json() + ",\"comparedHash\":\"" + Workbench.hash(deployed)
                + "\",\"equivalentWithPadding\":" + (at < 0) + ",\"firstDifference\":"
                + (at >= 0 ? Integer.toString(at) : "null") + "}");
        return at < 0;
    }
}
