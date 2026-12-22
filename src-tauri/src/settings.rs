//! One small JSON file: a token for the hooks, plus whatever the interface wants to remember.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub token: String,
    pub ui: Value,
}

pub struct Store {
    file: PathBuf,
    pub settings: Settings,
}

impl Store {
    pub fn open(folder: &Path) -> Result<Store, String> {
        fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        let file = folder.join("settings.json");
        let settings = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let mut store = Store { file, settings };
        if store.settings.token.is_empty() {
            let mut bytes = [0u8; 24];
            getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
            store.settings.token = bytes.iter().map(|b| format!("{b:02x}")).collect();
            store.save()?;
        }
        Ok(store)
    }

    pub fn save(&self) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&self.settings).map_err(|e| e.to_string())?;
        let next = self.file.with_extension("tmp");
        fs::write(&next, bytes).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&next, fs::Permissions::from_mode(0o600))
                .map_err(|e| e.to_string())?;
        }
        fs::rename(&next, &self.file).map_err(|e| e.to_string())
    }
}

/// What the user pastes into Claude Code's settings.json.
pub fn hooks_snippet(token: &str) -> String {
    let hook = json!([{ "hooks": [{
        "type": "http",
        "url": format!("http://127.0.0.1:{}/hook", crate::server::PORT),
        "headers": { "Authorization": format!("Bearer {token}") },
        "timeout": 1
    }] }]);
    let hooks: Map<String, Value> = crate::signal::EVENTS
        .iter()
        .map(|e| ((*e).to_owned(), hook.clone()))
        .collect();
    serde_json::to_string_pretty(&json!({ "hooks": hooks })).unwrap_or_default()
}
