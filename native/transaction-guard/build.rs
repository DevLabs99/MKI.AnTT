use std::{env, fs, path::PathBuf};
fn main() {
    // Hash calculated by scripts/transaction-build.mjs over the exact two model sources.
    println!("cargo:rerun-if-env-changed=MKI_MODELS");
    let hex = env::var("MKI_MODELS").expect("Use npm run transactions:build");
    assert_eq!(hex.len(), 64);
    let bytes: Vec<u8> = (0..64)
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    fs::write(
        PathBuf::from(env::var("OUT_DIR").unwrap()).join("models.bin"),
        bytes,
    )
    .unwrap();
}
