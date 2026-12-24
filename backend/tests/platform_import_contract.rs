//! 在 Rust 侧使用内嵌 `jsonschema` Draft 2020-12 校验器复核四平台统一导入契约与黄金合成判例集。
use std::{collections::BTreeMap, sync::LazyLock};

use serde_json::Value;

static IMPORT_CONTRACT: LazyLock<jsonschema::Validator> = LazyLock::new(|| {
    let schema: Value = serde_json::from_str(include_str!(
        "../../docs/contracts/platform_import.v1.schema.json"
    ))
    .expect("platform_import.v1.schema.json must be valid JSON");
    jsonschema::draft202012::options()
        .should_validate_formats(true)
        .build(&schema)
        .expect("platform_import.v1.schema.json must compile under Draft 2020-12")
});

fn apply_mutation(target: &mut Value, path: &[Value], op: Option<&str>, new_val: Option<&Value>) {
    if path.is_empty() {
        return;
    }
    let mut current = target;
    for step in &path[..path.len() - 1] {
        current = match step {
            Value::String(k) => current.get_mut(k.as_str()).expect("valid object step"),
            Value::Number(n) => current
                .get_mut(n.as_u64().unwrap() as usize)
                .expect("valid array step"),
            _ => panic!("unexpected path step"),
        };
    }
    let last = &path[path.len() - 1];
    if op == Some("delete") {
        match last {
            Value::String(k) => {
                current.as_object_mut().unwrap().remove(k.as_str());
            }
            Value::Number(n) => {
                current
                    .as_array_mut()
                    .unwrap()
                    .remove(n.as_u64().unwrap() as usize);
            }
            _ => panic!("unexpected last step"),
        }
    } else {
        let val = new_val.cloned().unwrap_or(Value::Null);
        match last {
            Value::String(k) => {
                current.as_object_mut().unwrap().insert(k.clone(), val);
            }
            Value::Number(n) => {
                let idx = n.as_u64().unwrap() as usize;
                let arr = current.as_array_mut().unwrap();
                if idx == arr.len() {
                    arr.push(val);
                } else {
                    arr[idx] = val;
                }
            }
            _ => panic!("unexpected last step"),
        }
    }
}

#[test]
fn golden_four_platform_import_fixtures_match_rust_jsonschema_validator() {
    let fixtures: Value = serde_json::from_str(include_str!(
        "../../docs/contracts/fixtures/platform-imports.synthetic.json"
    ))
    .unwrap();

    let valid_cases = fixtures["valid"].as_array().unwrap();
    assert!(valid_cases.len() >= 6);
    let mut base_by_id: BTreeMap<&str, &Value> = BTreeMap::new();
    for item in valid_cases {
        let id = item["id"].as_str().unwrap();
        let envelope = &item["envelope"];
        assert!(
            IMPORT_CONTRACT.is_valid(envelope),
            "expected valid fixture '{id}' to pass platform_import.v1.schema.json"
        );
        base_by_id.insert(id, envelope);
    }

    let invalid_cases = fixtures["invalid"].as_array().unwrap();
    let mut schema_checked = 0usize;
    for item in invalid_cases {
        if item["expectedStage"].as_str() != Some("schema") {
            continue;
        }
        let id = item["id"].as_str().unwrap();
        let base_id = item["mutateFrom"].as_str().unwrap();
        let mut mutated = (*base_by_id.get(base_id).expect("known base fixture")).clone();
        if let Some(del_path) = item.get("deletePath").and_then(Value::as_array) {
            apply_mutation(&mut mutated, del_path, Some("delete"), None);
        }
        if let Some(patch) = item.get("patch") {
            let path = patch["path"].as_array().unwrap();
            let op = patch.get("op").and_then(Value::as_str);
            apply_mutation(&mut mutated, path, op, patch.get("value"));
        } else if let Some(patches) = item.get("patches").and_then(Value::as_array) {
            for patch in patches {
                let path = patch["path"].as_array().unwrap();
                let op = patch.get("op").and_then(Value::as_str);
                apply_mutation(&mut mutated, path, op, patch.get("value"));
            }
        }
        assert!(
            !IMPORT_CONTRACT.is_valid(&mutated),
            "expected schema-stage invalid fixture '{id}' to be rejected by Rust jsonschema"
        );
        schema_checked += 1;
    }
    assert!(schema_checked >= 15);
}
