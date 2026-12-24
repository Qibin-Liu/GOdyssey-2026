//! GOdyssey 离线快照核心。只接受调用方传入的数据，不访问账号或网络。
#![forbid(unsafe_code)]

mod coverage;
mod input;
mod model;
pub mod store;
mod validate;

pub use input::{ReadError, read_v2};
pub use model::*;

use std::{fmt, io, sync::LazyLock};

use chrono::{DateTime, SecondsFormat, Utc};
use jsonschema::error::ValidationErrorKind;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const SCHEMA: &str = include_str!("../../docs/contracts/library_snapshot.v2.schema.json");

// 构建时内嵌主工程契约。关闭 jsonschema 文件和 HTTP 解析器，不读取外部引用。
static VALIDATOR: LazyLock<jsonschema::Validator> = LazyLock::new(|| {
    let schema = serde_json::from_str(SCHEMA).expect("内嵌 v2 契约必须为 JSON");
    jsonschema::draft202012::options()
        .should_validate_formats(true)
        .build(&schema)
        .expect("内嵌 v2 契约必须可编译")
});

/// 结构和语义错误使用 JSON Pointer，语法错误使用行列号。诊断不附带输入值。
#[derive(Debug, PartialEq, Eq)]
pub struct DataError {
    pub path: String,
    pub reason: &'static str,
}

impl DataError {
    fn new(path: impl Into<String>, reason: &'static str) -> Self {
        Self {
            path: path.into(),
            reason,
        }
    }

    fn json(error: serde_json::Error) -> Self {
        Self::new(
            format!("{}:{}", error.line(), error.column()),
            "JSON 无效、对象字段重复或无法按 v2 读取",
        )
    }
}

impl fmt::Display for DataError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} {}", self.path, self.reason)
    }
}

impl std::error::Error for DataError {}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Wire {
    schema_version: u8,
    generated_at: String,
    #[serde(flatten)]
    view: ReadView,
}

/// 只读的已校验快照。调用方无法绕过校验构造或原地修改。
#[derive(Serialize)]
#[serde(transparent)]
pub struct CheckedV2(Wire);

impl CheckedV2 {
    pub fn view(&self) -> &ReadView {
        &self.0.view
    }

    pub fn generated_at(&self) -> &str {
        &self.0.generated_at
    }

    /// 写到内存或调用方打开的文件。持久化、替换与恢复策略由仓库层负责。
    pub fn write_to(&self, output: impl io::Write) -> io::Result<()> {
        serde_json::to_writer(output, &self.0).map_err(Into::into)
    }
}

/// 读取不可信 JSON 时必须由调用方指定预期模式，不能由文件自行选择档案。
pub fn validate_v2(bytes: &[u8], expected: Mode) -> Result<CheckedV2, DataError> {
    // 先验证原始字段，包括未知字段和显式 null，再从原字节解析以捕获重复键。
    let value = serde_json::from_slice(bytes).map_err(DataError::json)?;
    check_schema(&value)?;
    drop(value);
    let wire: Wire = serde_json::from_slice(bytes).map_err(DataError::json)?;
    if wire.view.mode != expected {
        return Err(DataError::new("/mode", "快照与目标档案模式不符"));
    }
    validate::facts(&wire.view, &wire.generated_at)?;
    Ok(CheckedV2(wire))
}

/// 仅使用输入事实和注入的 UTC 时钟生成 v2，不写入派生的统计量、故事或偏好。
pub fn build_v2(view: &ReadView, at: DateTime<Utc>) -> Result<CheckedV2, DataError> {
    check_wire(Wire {
        schema_version: 2,
        generated_at: at.to_rfc3339_opts(SecondsFormat::AutoSi, true),
        view: view.clone(),
    })
}

// 新建快照与分批拼装共用完整校验。拼装时保留来源提供的原始发布时间。
fn check_wire(wire: Wire) -> Result<CheckedV2, DataError> {
    check_schema(&serde_json::to_value(&wire).map_err(DataError::json)?)?;
    validate::facts(&wire.view, &wire.generated_at)?;
    Ok(CheckedV2(wire))
}

fn pointer_token(field: &str) -> String {
    field.replace('~', "~0").replace('/', "~1")
}

fn check_schema(value: &Value) -> Result<(), DataError> {
    VALIDATOR.validate(value).map_err(|error| {
        let mut path = error.instance_path.to_string();
        let reason = match &error.kind {
            ValidationErrorKind::Required { property: Value::String(name) } => {
                path.push_str(&format!("/{}", pointer_token(name)));
                "缺少必填字段"
            }
            ValidationErrorKind::AdditionalProperties { unexpected } => {
                if let Some(name) = unexpected.first() {
                    path.push_str(&format!("/{}", pointer_token(name)));
                }
                "v2 不允许该字段"
            }
            ValidationErrorKind::Not { .. } if error.instance.get("unlocks").is_some() => {
                path.push_str("/unlocks");
                "Nintendo 不支持成就字段"
            }
            ValidationErrorKind::UniqueItems => "数组中存在重复值",
            _ => "不符合 v2 快照契约",
        };
        DataError::new(path, reason)
    })
}
