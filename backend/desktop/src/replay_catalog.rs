//! 用户在预览中选择“本机补名”后，只查本批 AppID 的公开游戏名。
//! 不接受前端路径，不启动客户端，也不联网。目录缺失或格式变化时留待人工核对。
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Seek, SeekFrom},
};

#[cfg(windows)]
pub(super) fn installed(ids: &BTreeSet<u32>) -> Option<BTreeMap<u32, String>> {
    use std::{
        fs::{self, File}, os::windows::fs::MetadataExt, path::{Component, PathBuf, Prefix},
    };
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};

    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Valve\Steam").ok()?;
    let base: String = key.get_value("SteamPath").ok()?;
    let file = PathBuf::from(base).join("appcache").join("appinfo.vdf");
    let mut components = file.components();
    if !matches!(components.next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
        || !matches!(components.next(), Some(Component::RootDir))
        || components.any(|c| !matches!(c, Component::Normal(s) if !s.to_string_lossy().contains(':')))
    {
        return None;
    }
    // 先核对父目录，拒绝远程路径、设备路径、联接点和符号链接。
    for path in file.ancestors().collect::<Vec<_>>().into_iter().rev() {
        let meta = fs::symlink_metadata(path).ok()?;
        if meta.file_attributes() & 0x400 != 0 || (path == file && !meta.is_file()) {
            return None;
        }
    }
    read_names(&mut File::open(file).ok()?, ids)
}

#[cfg(not(windows))]
pub(super) fn installed(_: &BTreeSet<u32>) -> Option<BTreeMap<u32, String>> { None }

fn read_u32(input: &mut impl Read) -> Option<u32> {
    let mut bytes = [0; 4];
    input.read_exact(&mut bytes).ok()?;
    Some(u32::from_le_bytes(bytes))
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn read_names(input: &mut (impl Read + Seek), ids: &BTreeSet<u32>) -> Option<BTreeMap<u32, String>> {
    let len = input.seek(SeekFrom::End(0)).ok()?;
    input.rewind().ok()?;
    if len > 1024 * 1024 * 1024 || read_u32(input)? != 0x07564429 || read_u32(input)? != 1 {
        return None;
    }
    let mut pos = [0; 8];
    input.read_exact(&mut pos).ok()?;
    let table = u64::from_le_bytes(pos);
    if table < 20 || table >= len || len - table > 16 * 1024 * 1024 { return None; }
    input.seek(SeekFrom::Start(table)).ok()?;
    let count = read_u32(input)? as usize;
    if count > 1_000_000 { return None; }
    let mut bytes = vec![0; (len - table).checked_sub(4)? as usize];
    input.read_exact(&mut bytes).ok()?;
    let mut strings = bytes.split(|b| *b == 0);
    let keys: Vec<_> = strings.by_ref().take(count).collect();
    if keys.len() != count || strings.next() != Some(&[][..]) || strings.next().is_some() {
        return None;
    }

    let mut names = BTreeMap::new();
    let mut seen = BTreeSet::new();
    let mut offset = 16;
    let mut budget = 128 * 1024 * 1024;
    for _ in 0..500_000 {
        if offset + 4 > table { return None; }
        input.seek(SeekFrom::Start(offset)).ok()?;
        let id = read_u32(input)?;
        if id == 0 { return Some(names); }
        let size = u64::from(read_u32(input)?);
        if size < 60 || offset + 8 + size > table { return None; }
        // 直接跳过记录头和不相关的应用，目录外其他文件始终不读。
        if ids.contains(&id) {
            if !seen.insert(id) || size > 8 * 1024 * 1024 || size > budget { return None; }
            budget -= size;
            input.seek(SeekFrom::Start(offset + 68)).ok()?;
            let mut body = vec![0; (size - 60) as usize];
            input.read_exact(&mut body).ok()?;
            if let Some(name) = game_name(&body, &keys) {
                names.insert(id, name);
            }
        }
        offset += size + 8;
    }
    None
}

fn game_name(mut body: &[u8], keys: &[&[u8]]) -> Option<String> {
    // 编号化的二进制 KeyValues。只取 appinfo/common 下的名称与简中本地化名。
    let mut stack: Vec<&[u8]> = Vec::new();
    let mut name = None;
    let mut localized = None;
    for _ in 0..100_000 {
        let (&kind, rest) = body.split_first()?;
        body = rest;
        if kind == 8 {
            if stack.pop()? == b"common" && stack.as_slice() == [b"appinfo" as &[u8]] {
                return localized.or(name);
            }
            continue;
        }
        let key = *keys.get(read_u32(&mut body)? as usize)?;
        match kind {
            0 if stack.len() < 32 => stack.push(key),
            1 => {
                let end = body.iter().position(|b| *b == 0)?;
                let raw = &body[..end];
                body = &body[end + 1..];
                let target = match (stack.as_slice(), key) {
                    ([b"appinfo", b"common"], b"name") => &mut name,
                    ([b"appinfo", b"common", b"name_localized"], b"schinese") => &mut localized,
                    _ => continue,
                };
                let title = std::str::from_utf8(raw).ok()?.trim();
                if title.is_empty() { continue; }
                if target.is_some() || title.chars().count() > 200 || title.chars().any(char::is_control) {
                    return None;
                }
                *target = Some(title.to_owned());
            }
            2..=4 | 6 => body = body.get(4..)?,
            7 | 10 => body = body.get(8..)?,
            _ => return None,
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn fixture() -> Vec<u8> {
        let mut raw = Vec::from(0x07564429u32.to_le_bytes());
        raw.extend(1u32.to_le_bytes());
        raw.extend([0; 8]);
        for id in [6801u32, 6802, 6803] {
            let mut kv = Vec::new();
            for (kind, key) in [(0u8, 0u32), (0, 1), (1, 2)] {
                kv.push(kind);
                kv.extend(key.to_le_bytes());
            }
            kv.extend(b"Example\0");
            if id == 6801 {
                kv.extend([0, 3, 0, 0, 0, 1, 4, 0, 0, 0]);
                kv.extend("合成名称\0".as_bytes());
                kv.push(8);
            }
            kv.extend([8, 8, 8]);
            raw.extend(id.to_le_bytes());
            raw.extend((60 + kv.len() as u32).to_le_bytes());
            raw.extend([0; 60]);
            raw.extend(kv);
        }
        raw.extend([0; 4]);
        let off = raw.len() as u64;
        raw[8..16].copy_from_slice(&off.to_le_bytes());
        raw.extend(5u32.to_le_bytes());
        raw.extend(b"appinfo\0common\0name\0name_localized\0schinese\0");
        raw
    }

    #[test]
    fn names_are_limited_to_requested_ids_and_broken_input_is_discarded() {
        let bytes = fixture();
        let targets = BTreeSet::from([6801, 6803]);
        let lookup = |data: &[u8]| read_names(&mut Cursor::new(data), &targets);
        let names = lookup(&bytes).unwrap();
        assert_eq!(names.len(), 2);
        assert_eq!(names[&6801], "合成名称");
        assert_eq!(names[&6803], "Example");
        for len in 0..bytes.len() { assert!(lookup(&bytes[..len]).is_none()); }
        let mut invalid = bytes.clone();
        invalid[20..24].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(lookup(&invalid).is_none());
        invalid = bytes;
        invalid[0] -= 1;
        assert!(lookup(&invalid).is_none());
    }
}
