//! 只解析 GOdyssey v2 字节流。路径选择、权限及输入上限由本机宿主决定。
use std::{fmt, io::{self, Read}};

use crate::{CheckedV2, DataError, Mode, validate_v2};

#[derive(Debug, PartialEq, Eq)]
pub enum ReadError {
    Cancelled,
    TooLarge,
    Capacity,
    Io(io::ErrorKind),
    Invalid(DataError),
}

impl fmt::Display for ReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(_) => f.write_str("快照校验失败"),
            other => write!(f, "{other:?}"),
        }
    }
}

impl std::error::Error for ReadError {}

/// 从宿主已打开的本机输入读取快照。最多读取上限加一个字节，区分恰好到界和超限。
/// 取消是协作式的，不会中断底层正在阻塞的系统调用。此入口不写入档案。
pub fn read_v2(
    mut input: impl Read,
    expected: Mode,
    max_bytes: usize,
    cancelled: &dyn Fn() -> bool,
) -> Result<CheckedV2, ReadError> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        if cancelled() {
            return Err(ReadError::Cancelled);
        }
        let remaining = max_bytes - bytes.len();
        let limit = chunk.len().min(remaining.saturating_add(1));
        let count = match input.read(&mut chunk[..limit]) {
            Ok(0) => break,
            Ok(count) if count <= limit => count,
            Ok(_) => return Err(ReadError::Io(io::ErrorKind::InvalidData)),
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(ReadError::Io(error.kind())),
        };
        if count > remaining {
            return Err(ReadError::TooLarge);
        }
        bytes.try_reserve(count).map_err(|_| ReadError::Capacity)?;
        bytes.extend_from_slice(&chunk[..count]);
    }
    if cancelled() {
        return Err(ReadError::Cancelled);
    }
    let result = validate_v2(&bytes, expected).map_err(ReadError::Invalid);
    if cancelled() {
        return Err(ReadError::Cancelled);
    }
    result
}
