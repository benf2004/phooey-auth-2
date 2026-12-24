//! V2 portable metadata, authenticated data and payload grammar.
//! Keys and the authenticated stream stay in the host's libsodium adapter.
use super::*;
use data_encoding::BASE64;
const BAD: &str = "Check the backup format and password.";
const MAX_BOX: usize = 1_500_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Envelope {
    format: String,
    version: u8,
    suite: String,
    backup_id: String,
    vault_id: String,
    salt: String,
    header: String,
    #[serde(rename = "box")]
    ciphertext: String,
}
fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

fn decoded_size(value: &str, max: usize) -> Result<usize> {
    if value.len() > BASE64.encode_len(max) {
        return Err(BAD);
    }
    let bytes = BASE64.decode(value.as_bytes()).map_err(|_| BAD)?;
    if bytes.len() > max {
        return Err(BAD);
    }
    Ok(bytes.len())
}

// Read the original bytes before host JSON parsers can collapse duplicate fields.
// The writer requests associated data before generating its stream header and box.
pub fn context(data: &[u8], writing: bool) -> Result<Vec<u8>> {
    if data.len() > 2_500_000 || data.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
        return Err(BAD);
    }
    let p: Envelope = serde_json::from_slice(data).map_err(|_| BAD)?;
    if p.version != 2
        || p.format != "phooey-encrypted"
        || p.suite != "argon2id13-m65536-t3-p1+secretstream"
        || !uuid(&p.backup_id)
        || !uuid(&p.vault_id)
        || decoded_size(&p.salt, 16)? != 16
    {
        return Err(BAD);
    }
    if writing {
        if !p.header.is_empty() || !p.ciphertext.is_empty() {
            return Err(BAD);
        }
    } else if decoded_size(&p.header, 24)? != 24 || decoded_size(&p.ciphertext, MAX_BOX)? < 19 {
        // The smallest plaintext array, [], is two bytes plus a 17-byte stream tag.
        return Err(BAD);
    }
    Ok([
        p.format,
        "2".into(),
        p.suite,
        p.backup_id,
        p.vault_id,
        p.salt,
    ]
    .join("|")
    .into_bytes())
}

// Keep this ASCII property order for the canonical v2 cloud row.
#[derive(Deserialize, Serialize, ZeroizeOnDrop)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Row {
    account: String,
    algorithm: String,
    digits: u8,
    domains: Vec<String>,
    favorite: bool,
    id: String,
    issuer: String,
    #[serde(
        default,
        deserialize_with = "timestamp",
        skip_serializing_if = "Option::is_none"
    )]
    modified_at: Option<u64>,
    period: u8,
    seed: String,
}

fn timestamp<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Option<u64>, D::Error> {
    u64::deserialize(d).map(Some)
}

pub fn payload(data: &[u8]) -> Result<Vec<u8>> {
    if data.len() > MAX_BOX - 17 {
        return Err(BAD);
    }
    let rows: Vec<Row> = serde_json::from_slice(data).map_err(|_| BAD)?;
    if rows.len() > 3000 {
        return Err(BAD);
    }
    let mut ids = BTreeSet::new();
    for r in &rows {
        if !ids.insert(r.id.to_ascii_lowercase()) {
            return Err(BAD);
        }
        validate(r)?;
    }
    Ok(rows.len().to_string().into_bytes())
}

fn validate(r: &Row) -> Result<()> {
    if !uuid(&r.id)
        || r.modified_at.is_some_and(|n| n > 8_640_000_000_000_000)
        || r.domains.len() > 20
        || domains(r.domains.clone()).map_err(|_| BAD)?.len() != r.domains.len()
    {
        return Err(BAD);
    }
    let entry = Entry {
        issuer: r.issuer.clone(),
        account: r.account.clone(),
        seed: r.seed.clone(),
        algorithm: r.algorithm.clone(),
        period: r.period,
        digits: r.digits,
    }
    .normalize(false)
    .map_err(|_| BAD)?;
    if entry.issuer != r.issuer || entry.account != r.account || entry.seed != r.seed {
        return Err(BAD);
    }

    Ok(())
}

const CLOUD: &str = "Unable to verify the cloud account.";
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Record {
    row: Row,
    vault: String,
}

fn canonical(record: &mut Record) -> Result<Vec<u8>> {
    if !uuid(&record.vault) {
        return Err(CLOUD);
    }
    validate(&record.row).map_err(|_| CLOUD)?;
    record.row.id.make_ascii_lowercase();
    record.row.domains = domains(std::mem::take(&mut record.row.domains)).map_err(|_| CLOUD)?;
    serde_json::to_vec(&(2u8, &record.vault, &record.row)).map_err(|_| CLOUD)
}

pub fn encode_record(input: &[u8]) -> Result<Vec<u8>> {
    let mut record: Record = serde_json::from_slice(input).map_err(|_| CLOUD)?;
    canonical(&mut record)
}

pub fn decode_record(input: &[u8]) -> Result<Vec<u8>> {
    let (version, vault, row): (u8, String, Row) =
        serde_json::from_slice(input).map_err(|_| CLOUD)?;
    let mut record = Record { row, vault };
    if version != 2 || Zeroizing::new(canonical(&mut record)?).as_slice() != input {
        return Err(CLOUD);
    }
    serde_json::to_vec(&record).map_err(|_| CLOUD)
}

pub fn scope(input: &[u8]) -> Result<Vec<u8>> {
    let fields: [String; 9] = serde_json::from_slice(input).map_err(|_| CLOUD)?;
    let [
        owner,
        vault,
        version,
        epoch,
        public_key,
        salt,
        master,
        auth,
        operation,
    ] = &fields;
    for number in [version, epoch] {
        let n = number.parse::<u64>().map_err(|_| CLOUD)?;
        if !(1..=9_007_199_254_740_991).contains(&n) || n.to_string() != *number {
            return Err(CLOUD);
        }
    }
    if ![owner, vault, operation].iter().all(|s| uuid(s)) {
        return Err(CLOUD);
    }
    if master.starts_with("k1.") {
        let (data, signing) = auth.split_once(".k1.").ok_or(CLOUD)?;
        for item in [master.as_str(), data, &format!("k1.{signing}")] {
            let encoded = item.strip_prefix("k1.").ok_or(CLOUD)?;
            if encoded.len() != 199
                || data_encoding::BASE64URL_NOPAD
                    .decode(encoded.as_bytes())
                    .map_err(|_| CLOUD)?
                    .len()
                    != 149
            {
                return Err(CLOUD);
            }
        }
    } else if decoded_size(master, 72).map_err(|_| CLOUD)? != 72
        || decoded_size(auth, 72).map_err(|_| CLOUD)? != 72
    {
        return Err(CLOUD);
    }
    for (s, len) in [(public_key, 32), (salt, 16)] {
        if decoded_size(s, len).map_err(|_| CLOUD)? != len {
            return Err(CLOUD);
        }
    }
    serde_json::to_vec(&("phooey-cloud-2", "secretstream-ed25519-1", fields)).map_err(|_| CLOUD)
}

// Clients send only non-secret metadata to this operation. Keep keys and
// secretbox operations in the platform libsodium adapters.
pub fn key_context(input: &[u8]) -> Result<Vec<u8>> {
    use sha2::{Digest, Sha256};
    let fields: Vec<String> = serde_json::from_slice(input).map_err(|_| CLOUD)?;
    let [purpose, owner, vault, epoch, public, salt, slot @ ..] = fields.as_slice() else {
        return Err(CLOUD);
    };
    let number = |s: &str, limit: u64| -> Result<u64> {
        let n = s.parse::<u64>().map_err(|_| CLOUD)?;
        if n == 0 || n > limit || n.to_string() != s {
            return Err(CLOUD);
        }
        Ok(n)
    };
    let token = |s: &str| {
        s.len() == 64
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    };
    let epoch = number(epoch, 9_007_199_254_740_991)?;
    let kind = match (purpose.as_str(), slot) {
        ("password", []) => 1u8,
        ("auth", []) => 2,
        ("signing", []) => 3,
        ("recovery", [id, generation])
            if uuid(id) && number(generation, u32::MAX as u64).is_ok() =>
        {
            4
        }
        ("device", [profile, binding]) if uuid(profile) && uuid(binding) => 5,
        ("tab", [route, session, handle, until])
            if token(route)
                && token(session)
                && token(handle)
                && number(until, 9_007_199_254_740_991).is_ok() =>
        {
            6
        }
        ("local-master", [revision]) if uuid(revision) => 7,
        ("local-auth", [revision]) if uuid(revision) => 8,
        _ => return Err(CLOUD),
    };
    if kind >= 7 {
        if owner != vault || epoch != 1 || !public.is_empty() || !salt.is_empty() {
            return Err(CLOUD);
        }
    } else if decoded_size(public, 32).map_err(|_| CLOUD)? != 32
        || decoded_size(salt, 16).map_err(|_| CLOUD)? != 16
    {
        return Err(CLOUD);
    }
    let mut context = b"PAK1".to_vec();
    context.push(kind);
    for id in [owner, vault] {
        if !uuid(id) {
            return Err(CLOUD);
        }
        let trimmed = id.replace('-', "").to_ascii_lowercase();
        context.extend(
            data_encoding::HEXLOWER
                .decode(trimmed.as_bytes())
                .map_err(|_| CLOUD)?,
        );
    }
    context.extend(epoch.to_be_bytes());
    let label = serde_json::to_vec(&("phooey-secretbox-1", fields)).map_err(|_| CLOUD)?;
    context.extend(Sha256::digest(label));
    Ok(context)
}
