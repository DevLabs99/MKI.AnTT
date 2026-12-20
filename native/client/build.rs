// Extract just the pure routines from the pinned Rattler checkout.
// Apache-2.0. Keep licenses and the revision notice in the distribution.
use std::{env, fs, path::Path};
fn main() {
    let dir = env::var_os("OUT_DIR").unwrap();
    for (path, target) in [
        ("rattle-build/src/idl.rs", "idl.rs"),
        ("rattle-cli/src/client.rs", "client.rs"),
    ] {
        let src = format!("../../.tools/rattler/crates/{path}");
        println!("cargo:rerun-if-changed={src}");
        let mut code = fs::read_to_string(src).expect("run scripts/native-setup.sh first");
        if target == "client.rs" {
            let start = code.find("pub fn run(args:").unwrap();
            let end = code.find("fn notes(a:").unwrap();
            code.replace_range(start..end, "");
            code = code
                .replace("use crate::Opts;", "")
                .replace("rattle_build::idl", "crate::idl");
        }
        let code = code
            .split("#[cfg(test)]")
            .next()
            .unwrap()
            .replace("//!", "//");
        fs::write(Path::new(&dir).join(target), code).unwrap();
    }
}
