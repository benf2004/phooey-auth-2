//! Pure TOTP and setup-link operations. Hosts supply time and assign identities.
use data_encoding::BASE32_NOPAD;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use totp_rs::{Algorithm, TOTP};
use unicode_normalization::UnicodeNormalization;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

mod backup;
mod bridge;
mod links;
type Result<T> = std::result::Result<T, &'static str>;
const KEY: &str = "Enter a complete Base32 setup key of 16 to 256 characters.";
const LABEL: &str = "Check the service and account names.";
const TIMING: &str = "Check the algorithm, number of digits and refresh period.";
const HOST: &str = "Use up to 20 exact domains, separated by commas.";
const LIMIT: &str = "Too many accounts. Nothing was changed.";

#[derive(Serialize, Deserialize, ZeroizeOnDrop)]
#[serde(deny_unknown_fields)]
struct Entry {
    issuer: String,
    account: String,
    seed: String,
    algorithm: String,
    digits: u8,
    period: u8,
}

fn valid_settings(name: &str, digits: u8, period: u8) -> Result<Algorithm> {
    if !(6..=8).contains(&digits) || !(15..=120).contains(&period) {
        return Err(TIMING);
    }
    match name {
        "SHA1" => Ok(Algorithm::SHA1),
        "SHA256" => Ok(Algorithm::SHA256),
        "SHA512" => Ok(Algorithm::SHA512),
        _ => Err(TIMING),
    }
}

fn decode(seed: &str) -> Result<Vec<u8>> {
    if !(16..=256).contains(&seed.len()) {
        return Err(KEY);
    }
    BASE32_NOPAD.decode(seed.as_bytes()).map_err(|_| KEY)
}

// Only links may have nonzero unused trailing bits. Keep all complete bytes.
fn normalize_seed(input: &str, link: bool) -> Result<String> {
    let mut buf = Zeroizing::new(Vec::with_capacity(264));
    for b in input.bytes() {
        if b.is_ascii_whitespace() || b == b'-' {
            continue;
        }
        if buf.len() >= 264 {
            return Err(KEY);
        }
        buf.push(b.to_ascii_uppercase());
    }
    let padded = buf.len();
    while buf.last() == Some(&b'=') {
        buf.pop();
    }
    if !(16..=256).contains(&buf.len())
        || (padded != buf.len() && (padded % 8 != 0 || padded - buf.len() > 6))
    {
        return Err(KEY);
    }
    if link {
        let bits = buf.len() * 5 % 8;
        if bits >= 5 {
            return Err(KEY);
        }
        let last = buf.last_mut().ok_or(KEY)?;
        let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        let value = alphabet.iter().position(|c| c == last).ok_or(KEY)?;
        *last = alphabet[(value >> bits) << bits];
    }
    let text = std::str::from_utf8(&buf).map_err(|_| KEY)?;
    decode(text)?.zeroize();
    Ok(text.to_owned())
}

impl Entry {
    fn normalize(mut self, link: bool) -> Result<Self> {
        self.issuer = self.issuer.trim().to_owned();
        self.account = self.account.trim().to_owned();
        if self.issuer.is_empty()
            || self.issuer.encode_utf16().count() > 100
            || self.account.encode_utf16().count() > 200
            || self
                .issuer
                .chars()
                .chain(self.account.chars())
                .any(char::is_control)
        {
            return Err(LABEL);
        }
        valid_settings(&self.algorithm, self.digits, self.period)?;
        let seed = normalize_seed(&self.seed, link)?;
        self.seed.zeroize();
        self.seed = seed;
        Ok(self)
    }
}

#[derive(Deserialize, ZeroizeOnDrop)]
#[serde(deny_unknown_fields)]
struct Code {
    seed: String,
    algorithm: String,
    digits: u8,
    period: u8,
    seconds: u64,
}
impl Code {
    fn generate(&self) -> Result<String> {
        let kind = valid_settings(&self.algorithm, self.digits, self.period)?;
        // The product accepts existing 80-bit setup keys. Check bounds here
        // instead of using the library's 128-bit minimum for new enrollments.
        let otp = TOTP::new_unchecked(
            kind,
            self.digits as usize,
            0,
            self.period.into(),
            decode(&self.seed)?,
        );
        Ok(otp.generate(self.seconds))
    }
}

fn domains(input: Vec<String>) -> Result<Vec<String>> {
    let mut names = BTreeSet::new();
    for raw in input {
        let host = raw.trim().to_ascii_lowercase();
        if !host.is_ascii() {
            return Err("Use ASCII hostnames only.");
        }
        let (_, tld) = host.rsplit_once('.').ok_or(HOST)?;
        if host.len() > 253
            || !(2..=63).contains(&tld.len())
            || !tld.bytes().all(|b| b.is_ascii_lowercase())
            || host.split('.').any(|s| {
                !(1..=63).contains(&s.len())
                    || s.starts_with('-')
                    || s.ends_with('-')
                    || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
        {
            return Err(HOST);
        }
        names.insert(host);
        if names.len() > 20 {
            return Err(HOST);
        }
    }
    Ok(names.into_iter().collect())
}

#[derive(Deserialize, Eq, PartialEq, Ord, PartialOrd, ZeroizeOnDrop)]
struct Identity(String, String, String);
impl Identity {
    fn canonical(mut self) -> Result<Self> {
        self.0 = self.0.nfc().collect();
        self.1 = self.1.nfc().collect();
        decode(&self.2)?.zeroize();
        Ok(self)
    }
}

// Compare only with the pre-import set. Same-source duplicates remain independent.
fn additions((before, incoming): (Vec<Identity>, Vec<Identity>)) -> Result<Vec<usize>> {
    let count = before.len();
    if count > 3000 || incoming.len() > 3000 {
        return Err(LIMIT);
    }
    let known = before
        .into_iter()
        .map(Identity::canonical)
        .collect::<Result<BTreeSet<_>>>()?;
    let mut accept = vec![];
    for (index, row) in incoming.into_iter().enumerate() {
        if !known.contains(&row.canonical()?) {
            accept.push(index)
        }
    }
    if count + accept.len() > 3000 {
        return Err(LIMIT);
    }
    Ok(accept)
}

#[cfg(test)]
mod tests;
