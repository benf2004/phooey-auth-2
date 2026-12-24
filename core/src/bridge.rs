use super::*;
const BAD: &str = "Check the account details.";
const MAX: usize = 12_000_000;
fn read<T: serde::de::DeserializeOwned>(data: &[u8]) -> Result<T> {
    serde_json::from_slice(data).map_err(|_| BAD)
}
fn encode(value: impl Serialize) -> Result<Vec<u8>> {
    serde_json::to_vec(&value).map_err(|_| BAD)
}
fn run(action: u32, input: &[u8]) -> Result<Vec<u8>> {
    match action {
        1 => encode(read::<Entry>(input)?.normalize(false)?),
        2 => encode(links::parse(std::str::from_utf8(input).map_err(|_| BAD)?)?),
        3 => Ok(links::export(read(input)?)?.into_bytes()),
        4 => encode(additions(read(input)?)?),
        5 => encode(domains(read(input)?)?),
        6 => Ok(read::<Code>(input)?.generate()?.into_bytes()),
        7 => backup::context(input, false),
        8 => backup::context(input, true),
        9 => backup::payload(input),
        10 => backup::encode_record(input),
        11 => backup::decode_record(input),
        12 => backup::scope(input),
        13 => backup::key_context(input),
        _ => Err(BAD),
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn pa_version() -> u32 {
    1
}

/// # Safety
/// The caller owns a writable buffer of capacity bytes throughout the call.
/// Returns bytes written, negative for a safe message, zero on ABI failure.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pa_invoke(action: u32, ptr: *mut u8, len: u32, capacity: u32) -> i32 {
    if ptr.is_null() || len > capacity || capacity as usize > MAX {
        return 0;
    }
    let buf = unsafe { std::slice::from_raw_parts_mut(ptr, capacity as usize) };
    let result = run(action, &buf[..len as usize]);
    buf[..len as usize].zeroize();
    let (bytes, sign) = match result {
        Ok(data) => (Zeroizing::new(data), 1),
        Err(reason) => (Zeroizing::new(reason.as_bytes().to_vec()), -1),
    };
    if bytes.len() > buf.len() {
        return 0;
    }
    buf[..bytes.len()].copy_from_slice(&bytes);
    sign * bytes.len() as i32
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn pa_alloc(n: usize) -> *mut u8 {
    if n == 0 || n > MAX {
        return std::ptr::null_mut();
    }
    Box::into_raw(vec![0u8; n].into_boxed_slice()).cast()
}
/// # Safety
/// Release exactly once using the original address and size from pa_alloc.
#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pa_release(ptr: *mut u8, n: usize) {
    let mut buffer = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, n)) };
    buffer.zeroize();
}
