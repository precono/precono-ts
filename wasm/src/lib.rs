//! WebAssembly ABI for the Rust Precono core.
//!
//! Every function takes NUL-terminated UTF-8 JSON strings in linear memory
//! and returns a heap-allocated JSON envelope in linear memory:
//! `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`.
//! Callers allocate input buffers with [`precono_alloc`], release them with
//! [`precono_buffer_free`], and release result pointers with
//! [`precono_string_free`].

use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::ptr::slice_from_raw_parts_mut;

use serde_json::{json, Value};

fn cstr(ptr: *const c_char) -> Result<String, String> {
    if ptr.is_null() {
        return Err("null string pointer".to_string());
    }
    // SAFETY: callers pass a valid NUL-terminated UTF-8 string.
    let value = unsafe { CStr::from_ptr(ptr) };
    value
        .to_str()
        .map(str::to_owned)
        .map_err(|error| format!("invalid UTF-8: {error}"))
}

fn alloc_json(value: &Value) -> *mut c_char {
    let text = serde_json::to_string(value).unwrap_or_else(|error| {
        json!({"ok": false, "error": format!("serialization error: {error}")}).to_string()
    });
    // JSON output never contains NUL bytes.
    CString::new(text)
        .unwrap_or_else(|_| CString::new("{\"ok\":false,\"error\":\"NUL byte in result\"}").unwrap())
        .into_raw()
}

fn ok(result: Value) -> *mut c_char {
    alloc_json(&json!({"ok": true, "result": result}))
}

fn err(message: impl Into<String>) -> *mut c_char {
    alloc_json(&json!({"ok": false, "error": message.into()}))
}

fn parse(value: &str) -> Result<Value, String> {
    serde_json::from_str(value).map_err(|error| format!("invalid JSON: {error}"))
}

/// Allocate `len + 1` zero-initialised bytes for a NUL-terminated UTF-8 string.
#[no_mangle]
pub extern "C" fn precono_alloc(len: usize) -> *mut u8 {
    let buffer = vec![0u8; len.saturating_add(1)].into_boxed_slice();
    Box::into_raw(buffer) as *mut u8
}

/// Release a buffer returned by [`precono_alloc`].
#[no_mangle]
pub extern "C" fn precono_buffer_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: ptr was allocated by precono_alloc with len + 1 bytes.
    unsafe {
        drop(Box::from_raw(slice_from_raw_parts_mut(
            ptr,
            len.saturating_add(1),
        )));
    }
}

#[no_mangle]
pub extern "C" fn precono_schema_version() -> *mut c_char {
    ok(json!(precono::SCHEMA_VERSION))
}

#[no_mangle]
pub extern "C" fn precono_validate(target: *const c_char, input: *const c_char) -> *mut c_char {
    let target = match cstr(target) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let input = match cstr(input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let value = match parse(&input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    ok(json!(precono::validate(&target, &value)))
}

#[no_mangle]
pub extern "C" fn precono_validate_profile(input: *const c_char) -> *mut c_char {
    let input = match cstr(input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let value = match parse(&input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    ok(json!(precono::validate_profile(&value)))
}

#[no_mangle]
pub extern "C" fn precono_validate_with_registry(
    target: *const c_char,
    input: *const c_char,
    profiles: *const c_char,
    strict: u8,
) -> *mut c_char {
    let target = match cstr(target) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let input = match cstr(input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let profiles = match cstr(profiles) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let value = match parse(&input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let profiles: Vec<Value> = match parse(&profiles) {
        Ok(Value::Array(items)) => items,
        Ok(_) => return err("profiles must be a JSON array"),
        Err(message) => return err(message),
    };
    let errors = if strict != 0 {
        precono::validate_with_registry_strict(&target, &value, &profiles)
    } else {
        precono::validate_with_registry(&target, &value, &profiles)
    };
    ok(json!(errors))
}

#[no_mangle]
pub extern "C" fn precono_canonical_json(input: *const c_char) -> *mut c_char {
    let input = match cstr(input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    let value = match parse(&input) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    ok(json!(precono::canonical_json(&value)))
}

#[no_mangle]
pub extern "C" fn precono_schema_document(name: *const c_char) -> *mut c_char {
    let name = match cstr(name) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    match precono::embedded_schema_source(&name) {
        Some(source) => match parse(source) {
            Ok(value) => ok(value),
            Err(message) => err(message),
        },
        None => err(format!("unknown schema target: {name}")),
    }
}

#[no_mangle]
pub extern "C" fn precono_schema_targets() -> *mut c_char {
    ok(json!(precono::EMBEDDED_SCHEMA_TARGETS))
}

#[no_mangle]
pub extern "C" fn precono_enum_values(name: *const c_char) -> *mut c_char {
    let name = match cstr(name) {
        Ok(value) => value,
        Err(message) => return err(message),
    };
    ok(json!(precono::schema().enum_values(&name)))
}

/// Release a string returned by any `precono_*` function.
#[no_mangle]
pub extern "C" fn precono_string_free(ptr: *mut c_char) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: pointer was allocated by CString::into_raw in this library.
    unsafe {
        let _ = CString::from_raw(ptr);
    }
}
