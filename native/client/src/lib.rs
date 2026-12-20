// One isolated Wasm instance per operation. Input and output pointers live
// until the next call to this instance, without touching host memory.
use serde_json::{json, Value};
use std::cell::RefCell;
#[allow(dead_code)]
mod idl {
    include!(concat!(env!("OUT_DIR"), "/idl.rs"));
}
mod client {
    include!(concat!(env!("OUT_DIR"), "/client.rs"));
}

pub fn generate(bytes: &[u8]) -> Result<Value, String> {
    let input: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let name = input["name"].as_str().ok_or("Missing program name")?;
    if name.is_empty()
        || name.len() > 80
        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return Err("Expected a program identifier".into());
    }
    let entry = match input["filename"].as_str() {
        Some(file) if !file.split('/').any(|p| p == ".." || p == "." || p.is_empty()) && file.ends_with(".rt") => format!("examples/{file}"),
        _ => format!("examples/{name}.rt"),
    };
    let source = input["source"].as_str().ok_or("Missing source")?;
    let mut read = |path: &str| input["lib"].get(path)?.as_str().map(String::from);
    let text = rattlec::idl_files(&entry, source, &mut read, name).map_err(|e| e.to_string())?;
    let interface = serde_json::from_str::<Value>(&text).map_err(|e| e.to_string())?;
    let typescript = idl::Idl::parse(&text).map(|v| client::typescript(&v));
    let anchor = rattlec::anchor_idl_files(
        &entry,
        source,
        &mut read,
        name,
        input["address"].as_str().unwrap_or(""),
    )
    .map_err(|e| e.to_string());
    let anchor = anchor.and_then(|s| serde_json::from_str::<Value>(&s).map_err(|e| e.to_string()));
    Ok(
        json!({"idl":interface,"typescript":typescript.as_ref().ok(),"clientError":typescript.err(),
        "anchor":anchor.as_ref().ok(),"anchorError":anchor.err()}),
    )
}

thread_local! {
    static DATA:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}
#[no_mangle]
pub extern "C" fn reserve_input(len: usize) -> *mut u8 {
    if len > 1024 * 1024 {
        return std::ptr::null_mut();
    }
    DATA.with_borrow_mut(|v| {
        v.resize(len, 0);
        v.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn make_client() -> *const u8 {
    DATA.with_borrow_mut(|v| {
        let output = generate(v).unwrap_or_else(|error| json!({"error":error}));
        *v = output.to_string().into_bytes();
        v.as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn output_size() -> usize {
    DATA.with_borrow(Vec::len)
}
