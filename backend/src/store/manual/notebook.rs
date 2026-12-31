//! 不参与游玩统计的个人回忆与作品归组。不会进入公开快照、同步游标或手填撤销栈。
use std::{
    collections::BTreeSet,
    fs::File,
    io::{Read, Write},
    path::Path,
};

use super::{ManualError, ManualStore, Result, digest, files};
use serde::{Deserialize, Serialize};

pub(crate) const FILE: &str = "memories.v1.json";
const LIMIT: usize = 4 * 1024 * 1024;

#[derive(Deserialize, Serialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
struct Page {
    period: String,
    text: String,
    game: String,
    completion: String,
    character: String,
    regret: String,
}

#[derive(Default, Deserialize, Serialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct NotebookContent {
    pages: Vec<Page>,
    links: Vec<Vec<String>>,
}

#[derive(Serialize)]
pub struct Notebook {
    pub revision: String,
    #[serde(flatten)]
    pub content: NotebookContent,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Document {
    format: u8,
    generation: u64,
    content: NotebookContent,
    checksum: String,
}

fn period(value: &str) -> bool {
    let Some(year) = value.get(..4) else {
        return false;
    };
    if !year.bytes().all(|c| c.is_ascii_digit()) || year == "0000" {
        return false;
    }
    value.len() == 4
        || (value.len() == 7
            && value.as_bytes()[4] == b'-'
            && value[5..].bytes().all(|c| c.is_ascii_digit())
            && value[5..]
                .parse::<u8>()
                .is_ok_and(|n| (1..=12).contains(&n)))
}

fn clean(text: &str, max: usize, multi: bool) -> bool {
    text.chars().count() <= max
        && !text
            .chars()
            .any(|c| c.is_control() && !(multi && matches!(c, '\n' | '\r' | '\t')))
}

impl NotebookContent {
    pub(super) fn counts(&self) -> (usize, usize) {
        (self.pages.len(), self.links.len())
    }

    pub fn validate(&self) -> Result<()> {
        let invalid = ManualError::invalid("notebook");
        if self.pages.len() > 2048 || self.links.len() > 4096 {
            return Err(invalid);
        }
        let mut periods = BTreeSet::new();
        let mut works = BTreeSet::new();
        for page in &self.pages {
            let awards = [&page.game, &page.completion, &page.character, &page.regret];
            let max = if page.period.len() == 4 { 200 } else { 0 };
            if !period(&page.period)
                || !periods.insert(&page.period)
                || !clean(&page.text, 2000, true)
                || !awards.iter().all(|s| clean(s, max, false))
                || (page.text.trim().is_empty() && awards.iter().all(|s| s.trim().is_empty()))
            {
                return Err(invalid);
            }
        }
        for group in &self.links {
            if !(2..=64).contains(&group.len()) {
                return Err(invalid);
            }
            for id in group {
                if id.len() > 320
                    || !id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
                    || !id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
                    || !works.insert(id)
                {
                    return Err(invalid);
                }
            }
        }
        if serde_json::to_vec(self)?.len() > LIMIT {
            return Err(invalid);
        }
        Ok(())
    }
}

fn revision(instance: &[u8; 16], generation: u64, content: &NotebookContent) -> Result<String> {
    digest(("memories.v1", instance, generation, content))
}

fn load(directory: &Path, instance: &[u8; 16]) -> Result<Document> {
    let path = directory.join(FILE);
    files::check_directories(directory)?;
    files::check_file(&path)?;
    if !path.try_exists()? {
        let content = NotebookContent::default();
        let checksum = revision(instance, 0, &content)?;
        return Ok(Document {
            format: 1,
            generation: 0,
            content,
            checksum,
        });
    }
    let mut bytes = Vec::new();
    File::open(path)?
        .take((LIMIT + 1024) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() >= LIMIT + 1024 {
        return Err(ManualError::Unavailable);
    }
    let doc: Document = serde_json::from_slice(&bytes)?;
    if doc.format != 1
        || doc.generation == 0
        || doc.content.validate().is_err()
        || doc.checksum != revision(instance, doc.generation, &doc.content)?
    {
        return Err(ManualError::Unavailable);
    }
    Ok(doc)
}

impl ManualStore {
    pub fn notebook(&self) -> Result<Notebook> {
        self.archive.verify_live(&self.instance)?;
        let doc = load(&self.archive.directory, &self.instance)?;
        Ok(Notebook {
            revision: doc.checksum,
            content: doc.content,
        })
    }

    pub fn save_notebook(&self, expected: &str, content: NotebookContent) -> Result<Notebook> {
        content.validate()?;
        let dir = &self.archive.directory;
        self.archive.verify_live(&self.instance)?;
        let _guard = files::lock_file(dir, "memories.lock", false)?;
        let before = load(dir, &self.instance)?;
        if before.checksum != expected {
            return Err(ManualError::VersionConflict);
        }
        let generation = before
            .generation
            .checked_add(1)
            .ok_or(ManualError::Unavailable)?;
        let checksum = revision(&self.instance, generation, &content)?;
        let doc = Document {
            format: 1,
            generation,
            content,
            checksum,
        };
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        tmp.write_all(&serde_json::to_vec(&doc)?)?;
        tmp.as_file().sync_all()?;
        self.archive.verify_live(&self.instance)?;
        if before.checksum != load(dir, &self.instance)?.checksum {
            return Err(ManualError::VersionConflict);
        }
        tmp.persist(dir.join(FILE)).map_err(|err| err.error)?;
        #[cfg(unix)]
        File::open(dir)?.sync_all()?;
        Ok(Notebook {
            revision: doc.checksum,
            content: doc.content,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> NotebookContent {
        serde_json::from_value(json!({
            "pages": [{"period":"2026","text":"合成手记\n第二行","game":"小岛","completion":"","character":"","regret":""}],
            "links": [["p-a","w-b"]]
        })).unwrap()
    }

    #[test]
    fn roundtrip_conflict_corruption_and_isolation() {
        let tmp = tempfile::tempdir().unwrap();
        let first = ManualStore::open(tmp.path(), "a").unwrap();
        let second = ManualStore::open(tmp.path(), "a").unwrap();
        let before = first.notebook().unwrap();
        assert!(!first.archive.directory.join(FILE).exists());
        first.save_notebook(&before.revision, sample()).unwrap();
        assert!(matches!(
            second.save_notebook(&before.revision, NotebookContent::default()),
            Err(ManualError::VersionConflict)
        ));
        drop(first);
        drop(second);
        let mut store = ManualStore::open(tmp.path(), "a").unwrap();
        assert!(store.notebook().unwrap().content == sample());
        assert!(store.list(None).unwrap().entries.is_empty());
        let other = ManualStore::open(tmp.path(), "b").unwrap();
        let path = store.archive.directory.join(FILE);
        std::fs::copy(&path, other.archive.directory.join(FILE)).unwrap();
        assert!(other.notebook().is_err());
        std::fs::write(&path, b"{}").unwrap();
        assert!(store.save_notebook(&before.revision, sample()).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"{}");
    }

    #[test]
    fn refuse_invalid_notes_and_ambiguous_links() {
        for p in [
            "2026-00",
            "2026-13",
            "0000",
            "26-01",
            "2026中",
            "2026-+2",
            "2034-03\n",
        ] {
            let mut val = sample();
            val.pages[0].period = p.to_owned();
            assert!(val.validate().is_err());
        }
        let mut val = sample();
        val.pages[0].period = "2026-12".to_owned();
        assert!(val.validate().is_err(), "年度奖项不能写入月份");
        val.pages[0].game.clear();
        val.validate().unwrap();
        val.links.push(vec!["w-c".to_owned(), "p-a".to_owned()]);
        assert!(val.validate().is_err());
        val.links.clear();
        val.pages[0].text = "文".repeat(2001);
        assert!(val.validate().is_err());
        assert!(
            serde_json::from_value::<NotebookContent>(json!({"pages":[],"links":[],"path":"x"}))
                .is_err()
        );
    }
}
