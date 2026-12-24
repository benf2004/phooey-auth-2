use super::{Entry, KEY, Result};
use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use std::collections::BTreeMap;
use zeroize::Zeroizing;
const BAD: &str = "Use one complete TOTP setup link per line.";
const ENCODING: &str = "Check the link encoding.";
const SCHEME: &str = "otpauth://totp/";

fn decode(s: &str) -> Result<String> {
    let b = s.as_bytes();
    for (i, c) in b.iter().enumerate() {
        if *c == b'%'
            && !(b.get(i + 1).is_some_and(u8::is_ascii_hexdigit)
                && b.get(i + 2).is_some_and(u8::is_ascii_hexdigit))
        {
            return Err(ENCODING);
        }
    }
    percent_decode_str(s)
        .decode_utf8()
        .map(|v| v.into_owned())
        .map_err(|_| ENCODING)
}
fn query_component(s: &str) -> Result<String> {
    if s.contains('+') {
        decode(&Zeroizing::new(s.replace('+', " ")))
    } else {
        decode(s)
    }
}
pub(super) fn parse(input: &str) -> Result<Entry> {
    let scheme = input.get(..SCHEME.len()).ok_or(BAD)?;
    if scheme.eq_ignore_ascii_case("otpauth://hotp/") {
        return Err("Counter-based HOTP accounts aren’t supported.");
    }
    if !scheme.eq_ignore_ascii_case(SCHEME)
        || input.len() > 2_500_000
        || input.contains('#')
        || input.chars().any(char::is_control)
    {
        return Err(BAD);
    }
    let (encoded, query) = input[SCHEME.len()..].split_once('?').ok_or(BAD)?;
    let decoded = decode(encoded)?;
    let label = decoded.trim();
    let mut params = BTreeMap::new();
    for part in query.split('&').filter(|s| !s.is_empty()) {
        let (name, raw) = part.split_once('=').unwrap_or((part, ""));
        let name = query_component(name)?.to_ascii_lowercase();
        if matches!(
            name.as_str(),
            "counter" | "encoder" | "type" | "offset" | "t0"
        ) {
            return Err("This link uses an unsupported code setting.");
        }
        if params
            .insert(name, Zeroizing::new(query_component(raw)?))
            .is_some()
        {
            return Err("A setup parameter appears twice.");
        }
    }
    let get = |key: &str| params.get(key).map(|s| s.as_str());
    let (prefix, rest) = label
        .split_once(':')
        .map_or((label, ""), |(p, r)| (p.trim(), r));
    let explicit = get("issuer").unwrap_or("").trim();
    let issuer = if explicit.is_empty() {
        prefix
    } else {
        explicit
    };
    let account = if let Some(tail) = label.strip_prefix(issuer).and_then(|s| s.strip_prefix(':')) {
        tail
    } else if label.contains(':') && prefix == issuer {
        rest
    } else if explicit.is_empty() {
        ""
    } else {
        label
    };
    let digits = match get("digits").unwrap_or("6") {
        "6" => 6,
        "7" => 7,
        "8" => 8,
        _ => return Err("Use 6, 7 or 8 digits."),
    };
    let period = match get("period").unwrap_or("").trim() {
        "" => 30,
        text if text.bytes().all(|b| b.is_ascii_digit()) => text.parse::<u8>().unwrap_or(0),
        _ => 0,
    };
    if !(15..=120).contains(&period) {
        return Err("Use a whole number of seconds from 15 to 120.");
    }
    let algorithm = match get("algorithm")
        .unwrap_or("SHA1")
        .to_ascii_uppercase()
        .as_str()
    {
        "SHA1" | "SHA-1" => "SHA1",
        "SHA256" | "SHA-256" => "SHA256",
        "SHA512" | "SHA-512" => "SHA512",
        _ => return Err("Use SHA1, SHA256 or SHA512."),
    };
    Entry {
        issuer: issuer.into(),
        account: account.into(),
        seed: get("secret").ok_or(KEY)?.into(),
        algorithm: algorithm.into(),
        digits,
        period,
    }
    .normalize(true)
}
pub(super) fn export(e: Entry) -> Result<String> {
    let row = e.normalize(false)?;
    const ESCAPE: &percent_encoding::AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    let encode = |s: &str| utf8_percent_encode(s, ESCAPE).to_string();
    let issuer = encode(&row.issuer);
    Ok(format!(
        "{SCHEME}{issuer}%3A{}?secret={}&issuer={issuer}&algorithm={}&digits={}&period={}",
        encode(&row.account),
        row.seed,
        row.algorithm,
        row.digits,
        row.period
    ))
}
