use super::*;

const SEED: &str = "JBSWY3DPEHPK3PXP";

#[test]
fn all_base32_lengths_and_padding() {
    for n in 10..=160 {
        let bytes = vec![0xff; n];
        let padded = data_encoding::BASE32.encode(&bytes);
        let text = BASE32_NOPAD.encode(&bytes);
        assert_eq!(normalize_seed(&padded.to_lowercase(), false).unwrap(), text);
        assert_eq!(decode(&text).unwrap(), bytes);
        assert!(normalize_seed(&(padded + "="), false).is_err());
        if n % 5 != 0 {
            let changed = format!("{}7", &text[..text.len() - 1]);
            assert!(normalize_seed(&changed, false).is_err());
            assert_eq!(normalize_seed(&changed, true).unwrap(), text);
        }
    }
}
#[test]
fn invalid_sizes_and_alphabets() {
    for n in 0..=265 {
        let expected = (16..=256).contains(&n) && matches!(n % 8, 0 | 2 | 4 | 5 | 7);
        assert_eq!(normalize_seed(&"A".repeat(n), true).is_ok(), expected);
    }
    for input in [
        format!("{SEED}="),
        format!("{SEED}========"),
        "ZBSWY3DPEH0K3PXP".into(),
        "JBSWY3DPEHPK3PXP".into(),
    ] {
        assert!(normalize_seed(&input, false).is_err());
    }
}

#[test]
fn rfc6238_appendix_b() {
    let times = [
        59,
        1111111109,
        1111111111,
        1234567890,
        2000000000,
        20000000000,
    ];
    for (algorithm, size, answers) in [
        (
            "SHA1",
            20,
            [
                "94287082", "07081804", "14050471", "89005924", "69279037", "65353130",
            ],
        ),
        (
            "SHA256",
            32,
            [
                "46119246", "68084774", "67062674", "91819424", "90698825", "77737706",
            ],
        ),
        (
            "SHA512",
            64,
            [
                "90693936", "25091201", "99943326", "93441116", "38618901", "47863826",
            ],
        ),
    ] {
        let seed = BASE32_NOPAD.encode(&b"1234567890".repeat(7)[..size]);
        for (seconds, answer) in times.into_iter().zip(answers) {
            let row = Code {
                seed: seed.clone(),
                digits: 8,
                period: 30,
                algorithm: algorithm.into(),
                seconds,
            };
            assert_eq!(row.generate().unwrap(), answer);
        }
    }
}

#[test]
fn invalid_links_have_only_fixed_messages() {
    let link = format!("otpauth://totp/Example?secret={SEED}");
    for extra in [
        "&issuer=%",
        "&issuer=%c0%80",
        "&issuer=A%00B",
        "&type=hotp",
        "&s%65cret=none",
        "&digits=9",
        "&period=0",
        "#extra",
    ] {
        assert!(
            matches!(links::parse(&(link.clone()+extra)),Err(reason) if !reason.contains(SEED))
        );
    }
}
#[test]
fn restricted_exact_domains_and_no_implicit_trust() {
    let values = domains(vec![" Auth.Example.com ".into(), "auth.example.com".into()]).unwrap();
    assert_eq!(values, vec!["auth.example.com"]);
    for host in [
        "*.example.com",
        "https://example.com",
        "localhost",
        "127.0.0.1",
        "K.test",
        "example.com.",
        "example.com:443",
    ] {
        assert!(domains(vec![host.into()]).is_err());
    }
    assert!(domains((0..21).map(|i| format!("t{i}.test")).collect()).is_err());
}
#[test]
fn import_uses_original_destination_only() {
    let id = |name: &str| Identity(name.into(), "one".into(), SEED.into());
    assert_eq!(
        additions((
            vec![id("Café")],
            vec![id("Cafe\u{301}"), id("Other"), id("Other")]
        ))
        .unwrap(),
        vec![1, 2]
    );
}
#[test]
fn bridge_bounds_and_input_erasure() {
    let mut buf = [0x37; 128];
    let ptr = buf.as_mut_ptr();
    assert_eq!(unsafe { bridge::pa_invoke(2, ptr, 129, 128) }, 0);
    let result = unsafe { bridge::pa_invoke(2, ptr, 128, 128) };
    assert!(result < 0);
    assert!(buf[(-result) as usize..].iter().all(|b| *b == 0));
}

#[test]
fn backup_contract() {
    let id = "2ff52699-27b8-4722-829d-38f76515bcc2";
    let suite = "argon2id13-m65536-t3-p1+secretstream";
    let salt = data_encoding::BASE64.encode(&[0; 16]);
    let mut p = serde_json::json!({"format":"phooey-encrypted","version":2,"suite":suite,
       "salt":salt,"backupId":id,"vaultId":id,"header":"","box":""});
    let expected = format!("phooey-encrypted|2|{suite}|{id}|{id}|{salt}");
    assert_eq!(
        backup::context(p.to_string().as_bytes(), true).unwrap(),
        expected.as_bytes()
    );
    assert!(backup::context(p.to_string().as_bytes(), false).is_err());
    p["header"] = data_encoding::BASE64.encode(&[0; 24]).into();
    p["box"] = data_encoding::BASE64.encode(&[0; 19]).into();
    let valid = p.to_string();
    assert_eq!(
        backup::context(valid.as_bytes(), false).unwrap(),
        expected.as_bytes()
    );
    assert!(backup::context(valid.as_bytes(), true).is_err());
    for key in [
        "format", "version", "suite", "backupId", "vaultId", "salt", "header", "box",
    ] {
        let mut broken = p.clone();
        broken[key] = "".into();
        assert!(backup::context(broken.to_string().as_bytes(), false).is_err());
        let duplicate = format!(r#"{{"{key}":{},{}"#, p[key], &valid[1..]);
        assert!(backup::context(duplicate.as_bytes(), false).is_err());
    }
    p["box"] = data_encoding::BASE64.encode(&vec![0; 1_500_000]).into();
    assert!(backup::context(p.to_string().as_bytes(), false).is_ok());
    p["box"] = data_encoding::BASE64.encode(&vec![0; 1_500_001]).into();
    assert!(backup::context(p.to_string().as_bytes(), false).is_err());
}
#[test]
fn portable_payload() {
    let row = serde_json::json!({"id":"2ff52699-27b8-4722-829d-38f76515bcc2","seed":SEED,
        "issuer":"Example","account":"","favorite":false,"domains":[],"digits":6,"period":30,"algorithm":"SHA1"});
    let check = |v: serde_json::Value| backup::payload(v.to_string().as_bytes());
    assert!(check(serde_json::json!([row])).is_ok());
    assert!(check(serde_json::json!([row, row])).is_err());
    assert_eq!(backup::payload(b"[]").unwrap(), b"0");
    for key in [
        "modifiedAt",
        "seed",
        "unknown",
        "id",
        "favorite",
        "domains",
        "algorithm",
    ] {
        let mut bad = row.clone();
        bad[key] = serde_json::Value::Null;
        assert!(check(serde_json::json!([bad])).is_err());
    }
}

#[test]
fn canonical_cloud_record() {
    let id = "12345678-1234-1234-1234-1234567890ab";
    let value = serde_json::json!({"vault":id,"row":{"id":id.to_uppercase(),"issuer":"A / 🧊","account":"test",
        "digits":7,"algorithm":"SHA256","seed":SEED,"favorite":true,"period":120,"domains":["Z.example","a.example"]}});
    let data = backup::encode_record(value.to_string().as_bytes()).unwrap();
    let decoded = backup::decode_record(&data).unwrap();
    let parsed: serde_json::Value = serde_json::from_slice(&decoded).unwrap();
    assert_eq!(parsed["row"]["id"], id);
    assert_eq!(
        parsed["row"]["domains"],
        serde_json::json!(["a.example", "z.example"])
    );
    assert_eq!(backup::encode_record(&decoded).unwrap(), data);
    let text = String::from_utf8(data).unwrap();
    for item in [
        text.replace("[2,", "[3,"),
        text.replace("[2,", "[2, "),
        text.replace("\"digits\":7", "\"digits\":7,\"digits\":7"),
        text.replace("120", "121"),
        text.replace("🧊", "\\ud83e\\uddca"),
    ] {
        assert!(backup::decode_record(item.as_bytes()).is_err());
    }
}

#[test]
fn cloud_scope() {
    let id = "12345678-1234-1234-1234-1234567890ab";
    let b64 = |n| data_encoding::BASE64.encode(&vec![1; n]);
    let mut fields = serde_json::json!([id, id, "1", "1", b64(32), b64(16), b64(72), b64(72), id]);
    assert!(backup::scope(fields.to_string().as_bytes()).is_ok());
    for i in 0..9 {
        let mut bad = fields.clone();
        bad[i] = "".into();
        assert!(backup::scope(bad.to_string().as_bytes()).is_err());
    }
    for n in ["0", "01", "-1", "9007199254740992"] {
        fields[2] = n.into();
        assert!(backup::scope(fields.to_string().as_bytes()).is_err());
    }
}

#[test]
fn slot_binding() {
    let id = "12345678-1234-1234-1234-1234567890ab";
    let pk = data_encoding::BASE64.encode(&[9; 32]);
    let salt = data_encoding::BASE64.encode(&[7; 16]);
    let context = |fields: Vec<&str>| backup::key_context(&serde_json::to_vec(&fields).unwrap());
    let base = context(vec!["password", id, id, "1", &pk, &salt]).unwrap();
    assert_eq!(base.len(), 77);
    assert_eq!(&base[0..5], b"PAK1\x01");
    for other in ["auth", "signing"] {
        assert_ne!(base, context(vec![other, id, id, "1", &pk, &salt]).unwrap());
    }
    let recovery = |generation| context(vec!["recovery", id, id, "1", &pk, &salt, id, generation]);
    assert_ne!(recovery("1").unwrap(), recovery("2").unwrap());
    for n in ["0", "01", "-1", "4294967296"] {
        assert!(recovery(n).is_err());
    }
    assert!(context(vec!["device", id, id, "1", &pk, &salt, id]).is_err());
    assert!(context(vec!["local-master", id, id, "1", "", "", id]).is_ok());
    assert!(context(vec!["password", id, id, "1", "", ""]).is_err());
    assert!(context(vec!["unknown", id, id, "1", &pk, &salt]).is_err());
}
