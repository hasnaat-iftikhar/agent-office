//! Which project a folder belongs to. Reads .git directly, so git does not have to be installed.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct ProjectRef {
    pub key: String,
    pub name: String,
    pub parent: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Place {
    pub project: ProjectRef,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

/// Resolves `..` without touching links, so the same folder always gives the same key.
fn tidy(path: PathBuf) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

/// The checkout's own git folder, and the one shared by all its worktrees.
fn git_dirs(root: &Path) -> Option<(PathBuf, PathBuf)> {
    let dot_git = root.join(".git");
    let own = if dot_git.is_dir() {
        dot_git
    } else {
        let text = fs::read_to_string(&dot_git).ok()?;
        tidy(root.join(text.strip_prefix("gitdir:")?.trim()))
    };
    let common = match fs::read_to_string(own.join("commondir")) {
        Ok(text) => tidy(own.join(text.trim())),
        Err(_) => own.clone(),
    };
    Some((own, common))
}

fn branch(git_dir: &Path) -> Option<String> {
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    head.trim()
        .strip_prefix("ref: refs/heads/")
        .map(str::to_owned)
}

fn project(folder: &Path, key: &Path) -> ProjectRef {
    ProjectRef {
        key: key.to_string_lossy().into_owned(),
        name: file_name(folder).trim_end_matches(".git").to_owned(),
        parent: folder.parent().map(file_name).unwrap_or_default(),
    }
}

pub fn locate(cwd: &str) -> Place {
    let cwd = Path::new(cwd);
    for root in cwd.ancestors() {
        let Some((own, common)) = git_dirs(root) else {
            continue;
        };
        let main_checkout = match (own == common, file_name(&common) == ".git") {
            (true, _) => root,
            (false, true) => common.parent().unwrap_or(root),
            (false, false) => &common,
        };
        let sub = cwd
            .strip_prefix(root)
            .ok()
            .filter(|rest| !rest.as_os_str().is_empty());
        return Place {
            project: project(main_checkout, &common),
            sub: sub.map(|rest| rest.to_string_lossy().replace('\\', "/")),
            branch: branch(&own),
        };
    }
    Place {
        project: project(cwd, cwd),
        sub: None,
        branch: None,
    }
}
