use std::{env, fs, path::PathBuf};
fn main() {
    // Hash calculated by scripts/pilot-build.mjs over the exact two model sources.
    println!("cargo:rerun-if-env-changed=MKI_MODELS");
    let hex = env::var("MKI_MODELS").expect("Use npm run pilot:build");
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
    // Test operators must never be propagated to a production binary.
    let main = env::var_os("CARGO_FEATURE_MAINNET").is_some();
    let file = if main {
        "reviewed-mainnet-operators.txt"
    } else {
        "operators.txt"
    };
    println!("cargo:rerun-if-changed={file}");
    let ops = fs::read_to_string(file).expect("No reviewed operator set for this network");
    let keys: Vec<_> = ops.lines().collect();
    assert_eq!(keys.len(), 3);
    let mut src = String::from("[");
    for (i, k) in keys.iter().enumerate() {
        assert!(
            k.len() >= 32
                && k.len() <= 44
                && k.chars().all(|c| c.is_ascii_alphanumeric())
                && !keys[..i].contains(k)
        );
        if main {
            assert!(!include_str!("operators.txt").contains(k));
        }
        src.push_str(&format!("Address::from_str_const(\"{k}\"),"));
    }
    fs::write(
        PathBuf::from(env::var("OUT_DIR").unwrap()).join("operators.rs"),
        src + "]",
    )
    .unwrap();
}
