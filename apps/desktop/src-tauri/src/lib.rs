pub mod agent_installer;
pub mod clipboard;
pub mod integrations;
pub mod vault;
pub mod ws_bridge;

use agent_installer::{
    detect_targets, install_targets_with_resource_dir, AgentTarget, AgentTargetStatus,
    InstallReport,
};
use base64::Engine as _;
use integrations::{
    execute_llm_request, execute_notion_request, execute_public_file_request, IntegrationState,
    LlmApiRequest, LlmApiResponse, NotionApiRequest, NotionApiResponse, PublicFileRequest,
    PublicFileResponse,
};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use vault::{VaultFileEntry, WorkspaceVault};
use ws_bridge::{
    allowed_origin_patterns, default_desktop_runtime_path, generate_handoff_token,
    HandoffFocusCallback, WsBridgeConfig, WsBridgeHandle, WsBridgeStatus, DEFAULT_WS_HOST,
    DEFAULT_WS_PORT, MAX_WS_CLIENTS,
};

pub const MAX_OPENED_FILE_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFileEntry {
    pub path: String,
    pub name: String,
}

/// A project file opened or saved lately: the welcome window and File ▸ Open Recent list them.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentProjectEntry {
    /// The file's full path, as Panelwise itself resolved it when the file was opened or saved.
    pub path: String,
    pub name: String,
    /// The folder it is in, for showing.
    pub folder: String,
    /// When it was last opened or saved (ms since 1970).
    pub used_at: u64,
}

/// How many recent projects are kept.
pub const MAX_RECENT_PROJECTS: usize = 8;
/// The list is a small file in the app's own data folder; a larger one is not read.
const MAX_RECENT_PROJECTS_FILE_BYTES: u64 = 256 * 1024;
const RECENT_PROJECTS_FILE: &str = "recent-projects.json";

/// A path as people read it: Windows' long-path prefix taken off.
fn display_path(path: &Path) -> String {
    let text = path.display().to_string();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    text.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(text)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HandoffRuntimeInfo {
    pub running: bool,
    pub ws_url: String,
    pub runtime_file_path: String,
}

fn default_vault_root() -> PathBuf {
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        PathBuf::from(home).join(".sigcurve").join("vault")
    } else {
        std::env::temp_dir().join("sigcurve-vault")
    }
}

/// Strips Windows verbatim path prefixes (`\\?\`, `\\?\UNC\`, `//?/`, `//?/UNC/`) so
/// canonicalized Windows paths compare cleanly against policy rules.
pub(crate) fn strip_windows_verbatim_prefix(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed
        .strip_prefix(r"\\?\UNC\")
        .or_else(|| trimmed.strip_prefix(r"\\?\unc\"))
        .or_else(|| trimmed.strip_prefix("//?/UNC/"))
        .or_else(|| trimmed.strip_prefix("//?/unc/"))
    {
        return format!("//{rest}");
    }
    if let Some(rest) = trimmed
        .strip_prefix(r"\\?\")
        .or_else(|| trimmed.strip_prefix("//?/"))
    {
        return rest.to_string();
    }
    trimmed.to_string()
}

fn normalize_policy_path(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return None;
    }
    let unprefixed = strip_windows_verbatim_prefix(trimmed);
    let normalized = unprefixed.replace('\\', "/");
    let stripped = normalized.trim_end_matches('/');
    if stripped.is_empty() {
        return None;
    }
    Some(stripped.to_ascii_lowercase())
}

fn candidate_home_roots_lower() -> Vec<String> {
    let mut roots = Vec::new();
    for var in ["HOME", "USERPROFILE"] {
        if let Some(val) = std::env::var_os(var) {
            let p = PathBuf::from(&val);
            if let Some(norm) = normalize_policy_path(&p.to_string_lossy()) {
                if !roots.contains(&norm) {
                    roots.push(norm);
                }
            }
            if let Ok(canon) = fs::canonicalize(&p) {
                if let Some(norm) = normalize_policy_path(&canon.to_string_lossy()) {
                    if !roots.contains(&norm) {
                        roots.push(norm);
                    }
                }
            }
        }
    }
    roots
}

/// Checks whether a normalized path string refers to filesystem root, `$HOME`, broad shared roots
/// (`/Users`, `/tmp`, `/var`), sensitive dotfiles (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.config`),
/// or a protected OS directory.
fn is_forbidden_vault_root_str(raw: &str) -> bool {
    let lower = match normalize_policy_path(raw) {
        Some(s) => s,
        // Empty, NUL, or bare Unix root "/"
        None => return true,
    };

    // Windows bare drive roots like "C:" / "C:/" / "C:\" / "\\?\C:\"
    if lower.len() == 2
        && lower.as_bytes()[0].is_ascii_alphabetic()
        && lower.as_bytes()[1] == b':'
    {
        return true;
    }

    const FORBIDDEN_EXACT_ROOTS: &[&str] = &[
        "~",
        "/users",
        "/home",
        "/tmp",
        "/private/tmp",
        "/var",
        "/private/var",
        "/private",
        "/opt",
    ];
    if FORBIDDEN_EXACT_ROOTS.contains(&lower.as_str()) {
        return true;
    }

    const FORBIDDEN_SENSITIVE_SUBDIRS: &[&str] = &[
        ".ssh", ".gnupg", ".aws", ".config", ".kube", ".docker", ".claude", ".cursor", ".codex",
        ".gemini", "library", "appdata",
    ];
    for sub in FORBIDDEN_SENSITIVE_SUBDIRS {
        let tilde_prefix = format!("~/{sub}");
        if lower == tilde_prefix || lower.starts_with(&format!("{tilde_prefix}/")) {
            return true;
        }
    }

    for home in candidate_home_roots_lower() {
        if lower == home {
            return true;
        }
        for sub in FORBIDDEN_SENSITIVE_SUBDIRS {
            let sensitive = format!("{home}/{sub}");
            if lower == sensitive || lower.starts_with(&format!("{sensitive}/")) {
                return true;
            }
        }
    }

    const FORBIDDEN_UNIX_PREFIXES: &[&str] = &[
        "/system",
        "/etc",
        "/private/etc",
        "/usr",
        "/bin",
        "/sbin",
        "/lib",
        "/lib64",
        "/boot",
        "/dev",
        "/proc",
        "/run",
        "/srv",
        "/snap",
        "/sys",
        "/root",
        "/library",
        "/applications",
        "/windows",
        "/var/log",
        "/var/db",
        "/var/run",
        "/var/root",
        "/var/spool",
        "/var/lib",
        "/var/mail",
        "/var/backups",
        "/private/var/log",
        "/private/var/db",
        "/private/var/run",
        "/private/var/root",
        "/private/var/spool",
        "/private/var/lib",
        "/private/var/mail",
        "/private/var/backups",
    ];
    for prefix in FORBIDDEN_UNIX_PREFIXES {
        if lower == *prefix || lower.starts_with(&format!("{prefix}/")) {
            return true;
        }
    }

    if lower.len() >= 3
        && lower.as_bytes()[0].is_ascii_alphabetic()
        && lower.as_bytes()[1] == b':'
        && lower.as_bytes()[2] == b'/'
    {
        let drive_rel = &lower[2..];
        if drive_rel == "/users" {
            return true;
        }
        const FORBIDDEN_WIN_PREFIXES: &[&str] = &[
            "/windows",
            "/program files",
            "/program files (x86)",
            "/programdata",
            "/system volume information",
        ];
        for prefix in FORBIDDEN_WIN_PREFIXES {
            if drive_rel == *prefix || drive_rel.starts_with(&format!("{prefix}/")) {
                return true;
            }
        }
    }

    false
}

/// Validates that a candidate vault root is an existing canonical directory and is NOT `/` or a
/// protected OS/system directory.
pub fn validate_vault_root(path: impl AsRef<Path>) -> Result<PathBuf, String> {
    let raw = path.as_ref();
    let raw_str = raw.to_string_lossy();
    if is_forbidden_vault_root_str(&raw_str) {
        return Err(format!(
            "refusing unsafe or system directory as vault root: {raw_str}"
        ));
    }

    if !raw.exists() {
        return Err(format!("vault root does not exist: {}", raw.display()));
    }

    let canon = fs::canonicalize(raw)
        .map_err(|e| format!("failed to canonicalize vault root {}: {e}", raw.display()))?;

    if !canon.is_dir() {
        return Err(format!(
            "vault root is not a directory: {}",
            canon.display()
        ));
    }

    if canon.parent().is_none() || is_forbidden_vault_root_str(&canon.to_string_lossy()) {
        return Err(format!(
            "refusing unsafe or system directory as vault root: {}",
            canon.display()
        ));
    }

    Ok(canon)
}

/// Checks whether a file has a supported Panelwise extension for OS file-open allowlisting.
pub fn is_supported_sigcurve_file(path: &Path) -> bool {
    let name = match path.file_name().and_then(|s| s.to_str()) {
        Some(n) => n.to_ascii_lowercase(),
        None => return false,
    };
    name.ends_with(".panelwise.json")
        || name.ends_with(".panelwise")
        || name.ends_with(".sigcurve.json")
        || name.ends_with(".sigcurve-handoff.json")
        || name.ends_with(".sigcurve")
        // Projects that Panelwise 1.1.0 saved as .zip by mistake.
        || name.ends_with(".zip")
        || name.ends_with(".pzfx")
        || name.ends_with(".prism")
        || name.ends_with(".csv")
        || name.ends_with(".tsv")
        || name.ends_with(".xlsx")
        || name.ends_with(".xlsm")
        || name.ends_with(".txt")
        || name.ends_with(".xml")
}

/// Panelwise project files: the only files File ▸ Save may overwrite in place.
pub fn is_sigcurve_project_file(path: &Path) -> bool {
    let name = match path.file_name().and_then(|s| s.to_str()) {
        Some(n) => n.to_ascii_lowercase(),
        None => return false,
    };
    name.ends_with(".panelwise.json")
        || name.ends_with(".panelwise")
        || name.ends_with(".sigcurve.json")
        || name.ends_with(".sigcurve")
}

/// The file a project is written to once a name is chosen in the Save As dialog: always one that
/// Panelwise can open again, so any other ending gets `.panelwise` added. Never picks a file that
/// is already there, since the dialog did not ask about replacing that one.
pub fn project_save_target(chosen: &Path) -> Result<PathBuf, String> {
    if is_sigcurve_project_file(chosen) {
        return Ok(chosen.to_path_buf());
    }
    let name = chosen
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "the project needs a file name".to_string())?;
    let lower = name.to_ascii_lowercase();
    let base = if lower.ends_with(".zip") { &name[..name.len() - 4] } else { name };
    let target = chosen.with_file_name(format!("{base}.panelwise"));
    if target.exists() {
        return Err(format!(
            "\"{base}.panelwise\" is already in that folder. Save again and pick it to replace it, or use another name."
        ));
    }
    Ok(target)
}

/// True when a save carries a project (rather than an exported figure, table or script).
fn is_project_payload(filename: &str, mime_type: &str) -> bool {
    mime_type.eq_ignore_ascii_case("application/vnd.sigcurve+zip") || is_sigcurve_project_file(Path::new(filename))
}

static EXPORT_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// Sanitizes a suggested filename for native OS Save-As dialogs by stripping path separators,
/// NUL bytes, and control characters.
pub fn sanitize_suggested_filename(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control() && *c != '\0' && *c != ':' && *c != '*' && *c != '?' && *c != '"' && *c != '<' && *c != '>' && *c != '|')
        .collect::<String>();
    let trimmed = base.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        "panelwise-export".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Atomically writes exported bytes to a user-chosen destination path, refusing paths containing
/// NUL bytes, symlink targets (live or dangling), and directories.
pub fn write_export_file_safe(target: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    let raw_str = target.to_string_lossy();
    if raw_str.is_empty() || raw_str.contains('\0') {
        return Err("refusing export path that is empty or contains NUL bytes".to_string());
    }
    if (bytes.len() as u64) > MAX_OPENED_FILE_BYTES {
        return Err(format!(
            "export payload exceeds maximum allowed size of {MAX_OPENED_FILE_BYTES} bytes"
        ));
    }

    match fs::symlink_metadata(target) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "refusing to write export to symlink target: {}",
                    target.display()
                ));
            }
            if !meta.file_type().is_file() {
                return Err(format!(
                    "refusing to write export to non-regular file: {}",
                    target.display()
                ));
            }
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => {
            return Err(format!(
                "failed to inspect export destination {}: {e}",
                target.display()
            ))
        }
    }

    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| format!("export path has no parent directory: {}", target.display()))?;
    if !parent.exists() {
        return Err(format!(
            "export destination folder does not exist: {}",
            parent.display()
        ));
    }
    if matches!(fs::symlink_metadata(parent), Ok(m) if !m.file_type().is_dir() && !m.file_type().is_symlink()) {
        return Err(format!(
            "export parent is not a directory: {}",
            parent.display()
        ));
    }

    let file_name = target
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("export");
    let pid = std::process::id();

    let (tmp_path, mut tmp_file) = loop {
        let seq = EXPORT_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".{file_name}.{pid}.{seq}.tmp"));
        match fs::symlink_metadata(&candidate) {
            Ok(_) => continue,
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(format!("failed to stage export file: {e}")),
        }
        match OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(f) => break (candidate, f),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("failed to create staging export file: {e}")),
        }
    };

    let write_res = (|| -> Result<(), std::io::Error> {
        tmp_file.write_all(bytes)?;
        tmp_file.flush()?;
        tmp_file.sync_all()?;
        Ok(())
    })();
    drop(tmp_file);

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("failed writing export file: {err}"));
    }

    // Re-check target is not a symlink right before rename.
    if let Ok(meta) = fs::symlink_metadata(target) {
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!(
                "refusing to replace symlink or non-regular file: {}",
                target.display()
            ));
        }
    }

    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("failed to finalize export file: {err}"));
    }

    Ok(fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf()))
}

fn export_dialog_filters(filename: &str, mime_type: &str) -> Vec<(&'static str, Vec<&'static str>)> {
    let lower = filename.to_ascii_lowercase();
    let mime = mime_type.to_ascii_lowercase();
    if is_project_payload(filename, mime_type) {
        return vec![("Panelwise project", vec!["panelwise", "json", "sigcurve"])];
    }
    if lower.ends_with(".svg") || mime.contains("svg") {
        vec![("SVG Vector Image", vec!["svg"])]
    } else if lower.ends_with(".pdf") || mime.contains("pdf") {
        vec![("PDF Document", vec!["pdf"])]
    } else if lower.ends_with(".eps") || mime.contains("postscript") {
        vec![("EPS Vector Image", vec!["eps"])]
    } else if lower.ends_with(".png") || mime.contains("png") {
        vec![("PNG Image", vec!["png"])]
    } else if lower.ends_with(".tif") || lower.ends_with(".tiff") || mime.contains("tiff") {
        vec![("TIFF Image", vec!["tiff", "tif"])]
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") || mime.contains("jpeg") {
        vec![("JPEG Image", vec!["jpg", "jpeg"])]
    } else if lower.ends_with(".pzfx") {
        vec![("GraphPad Prism XML", vec!["pzfx"])]
    } else if lower.ends_with(".prism") {
        vec![("GraphPad Prism Archive", vec!["prism"])]
    } else if lower.ends_with(".xlsx") || mime.contains("spreadsheetml") {
        vec![("Excel Workbook", vec!["xlsx"])]
    } else if lower.ends_with(".csv") || mime.contains("text/csv") {
        vec![("CSV Table", vec!["csv"])]
    } else if lower.ends_with(".tsv") || mime.contains("tab-separated") {
        vec![("TSV Table", vec!["tsv"])]
    } else if lower.ends_with(".eln") {
        vec![("RO-Crate ELN Archive", vec!["eln"])]
    } else if lower.ends_with(".zip") || mime.contains("zip") {
        vec![("ZIP Archive", vec!["zip"])]
    } else if lower.ends_with(".md") || mime.contains("markdown") {
        vec![("Markdown Document", vec!["md"])]
    } else if lower.ends_with(".tex") {
        vec![("LaTeX Source", vec!["tex"])]
    } else if lower.ends_with(".ipynb") {
        vec![("Jupyter Notebook", vec!["ipynb"])]
    } else if lower.ends_with(".qmd") {
        vec![("Quarto Document", vec!["qmd"])]
    } else if lower.ends_with(".json") || mime.contains("json") {
        vec![("JSON File", vec!["json"])]
    } else {
        vec![]
    }
}

pub struct DesktopState {
    ws_bridge: Mutex<Option<WsBridgeHandle>>,
    vault_root: Mutex<PathBuf>,
    /// Files the page may read (and, for projects, save over) this session.
    opened_files: Mutex<Vec<PathBuf>>,
    /// Files handed over by the system that the page has not picked up yet.
    files_to_open: Mutex<Vec<OpenedFileEntry>>,
    last_export_dir: Mutex<Option<PathBuf>>,
    /// Where the list of recent projects is kept (the app's own data folder). None: no list.
    recent_projects_file: Mutex<Option<PathBuf>>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            ws_bridge: Mutex::new(None),
            vault_root: Mutex::new(default_vault_root()),
            opened_files: Mutex::new(Vec::new()),
            files_to_open: Mutex::new(Vec::new()),
            last_export_dir: Mutex::new(None),
            recent_projects_file: Mutex::new(None),
        }
    }
}

impl DesktopState {
    pub fn with_vault_root(root: PathBuf) -> Result<Self, String> {
        let valid = validate_vault_root(&root)?;
        Ok(Self {
            ws_bridge: Mutex::new(None),
            vault_root: Mutex::new(valid),
            opened_files: Mutex::new(Vec::new()),
            files_to_open: Mutex::new(Vec::new()),
            last_export_dir: Mutex::new(None),
            recent_projects_file: Mutex::new(None),
        })
    }

    pub fn get_last_export_dir(&self) -> Option<PathBuf> {
        self.last_export_dir
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .filter(|p| p.is_dir())
    }

    pub fn set_last_export_dir(&self, dir: PathBuf) {
        if dir.is_dir() {
            if let Ok(mut guard) = self.last_export_dir.lock() {
                *guard = Some(dir);
            }
        }
    }

    pub fn get_vault_root(&self) -> Result<String, String> {
        let guard = self
            .vault_root
            .lock()
            .map_err(|_| "failed to lock vault_root state".to_string())?;
        Ok(guard.display().to_string())
    }

    pub fn set_vault_root(&self, path: impl AsRef<Path>) -> Result<String, String> {
        let valid = validate_vault_root(path)?;
        let mut guard = self
            .vault_root
            .lock()
            .map_err(|_| "failed to lock vault_root state".to_string())?;
        *guard = valid.clone();
        Ok(valid.display().to_string())
    }

    fn open_pinned_vault(&self, create_if_missing: bool) -> Result<WorkspaceVault, String> {
        let root = {
            let guard = self
                .vault_root
                .lock()
                .map_err(|_| "failed to lock vault_root state".to_string())?;
            guard.clone()
        };
        if is_forbidden_vault_root_str(&root.to_string_lossy()) {
            return Err(format!(
                "pinned vault root is not allowed: {}",
                root.display()
            ));
        }
        let vault = if create_if_missing {
            WorkspaceVault::open_or_create(&root).map_err(|e| e.to_string())?
        } else {
            WorkspaceVault::open(&root).map_err(|e| e.to_string())?
        };
        if vault.root().parent().is_none()
            || is_forbidden_vault_root_str(&vault.root().to_string_lossy())
        {
            return Err(format!(
                "pinned vault root resolves to a forbidden directory: {}",
                vault.root().display()
            ));
        }
        Ok(vault)
    }

    pub fn read_workspace(&self, relative_path: &str) -> Result<serde_json::Value, String> {
        let vault = self.open_pinned_vault(false)?;
        vault
            .read_workspace(relative_path)
            .map_err(|e| e.to_string())
    }

    pub fn write_workspace(
        &self,
        relative_path: &str,
        workspace: &serde_json::Value,
    ) -> Result<String, String> {
        let vault = self.open_pinned_vault(true)?;
        let written = vault
            .write_workspace(relative_path, workspace)
            .map_err(|e| e.to_string())?;
        Ok(written.display().to_string())
    }

    pub fn read_vault_bytes(&self, relative_path: &str) -> Result<Vec<u8>, String> {
        let vault = self.open_pinned_vault(false)?;
        vault.read_bytes(relative_path).map_err(|e| e.to_string())
    }

    pub fn write_vault_bytes(&self, relative_path: &str, bytes: &[u8]) -> Result<String, String> {
        let vault = self.open_pinned_vault(true)?;
        let written = vault
            .write_bytes_atomic(relative_path, bytes)
            .map_err(|e| e.to_string())?;
        Ok(written.display().to_string())
    }

    pub fn list_data_files(&self) -> Result<Vec<VaultFileEntry>, String> {
        let vault = self.open_pinned_vault(false)?;
        vault.list_data_files().map_err(|e| e.to_string())
    }

    /// Allowlists a file opened via OS `RunEvent::Opened` or startup CLI arguments.
    /// Canonicalizes FIRST and validates the supported extension AFTER canonicalization
    /// so symlinks like `fake.pzfx -> /etc/passwd` can never be allowlisted.
    pub fn allowlist_opened_file(&self, path: impl AsRef<Path>) -> Result<OpenedFileEntry, String> {
        let p = path.as_ref();
        let canon = fs::canonicalize(p)
            .map_err(|e| format!("failed to canonicalize opened file {}: {e}", p.display()))?;
        if !canon.is_file() {
            return Err(format!("opened path is not a file: {}", canon.display()));
        }
        if !is_supported_sigcurve_file(&canon) {
            return Err(format!(
                "unsupported file type for OS open: {}",
                canon.display()
            ));
        }
        let name = canon
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("unknown")
            .to_string();

        let mut guard = self
            .opened_files
            .lock()
            .map_err(|_| "failed to lock opened_files state".to_string())?;
        if !guard.contains(&canon) {
            guard.push(canon.clone());
        }

        Ok(OpenedFileEntry {
            path: canon.display().to_string(),
            name,
        })
    }

    /// Queues a file the system asked Panelwise to open (double-click, startup argument).
    pub fn queue_file_to_open(&self, entry: OpenedFileEntry) {
        if let Ok(mut guard) = self.files_to_open.lock() {
            guard.push(entry);
        }
    }

    /// Files waiting to be opened, each handed over once: when the page reloads, the project
    /// comes back as it was left, not as the file was when it was opened or last saved.
    pub fn take_files_to_open(&self) -> Result<Vec<OpenedFileEntry>, String> {
        let mut guard = self
            .files_to_open
            .lock()
            .map_err(|_| "failed to lock files_to_open state".to_string())?;
        Ok(std::mem::take(&mut *guard))
    }

    /// Reads bytes of a file ONLY if it was explicitly allowlisted via OS open events or startup args.
    /// Canonicalizes first, validates extension after canonicalization, opens once, and caps reads
    /// at `MAX_OPENED_FILE_BYTES` via `Read::take`.
    pub fn get_handoff_runtime_info(&self) -> Result<HandoffRuntimeInfo, String> {
        let guard = self
            .ws_bridge
            .lock()
            .map_err(|_| "failed to lock ws_bridge state".to_string())?;
        if let Some(handle) = guard.as_ref() {
            let st = handle.status();
            let rt_path = handle
                .runtime_file_path()
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| default_desktop_runtime_path().display().to_string());
            Ok(HandoffRuntimeInfo {
                running: st.running,
                ws_url: st.url,
                runtime_file_path: rt_path,
            })
        } else {
            Ok(HandoffRuntimeInfo {
                running: false,
                ws_url: format!("ws://{DEFAULT_WS_HOST}:{DEFAULT_WS_PORT}"),
                runtime_file_path: default_desktop_runtime_path().display().to_string(),
            })
        }
    }

    pub fn shutdown_ws_bridge(&self) {
        if let Ok(mut guard) = self.ws_bridge.lock() {
            if let Some(mut handle) = guard.take() {
                handle.shutdown();
            }
        }
    }

    pub fn read_opened_file(&self, path: &str) -> Result<Vec<u8>, String> {
        self.read_opened_file_with_limit(path, MAX_OPENED_FILE_BYTES)
    }

    /// Keep the list of recent projects in this file (in the app's own data folder).
    pub fn set_recent_projects_file(&self, file: PathBuf) {
        if let Ok(mut guard) = self.recent_projects_file.lock() {
            *guard = Some(file);
        }
    }

    fn recent_projects_path(&self) -> Option<PathBuf> {
        self.recent_projects_file.lock().ok().and_then(|g| g.clone())
    }

    /// The recent projects, newest first. A list that is missing, too large or not readable is
    /// an empty list; an entry that is not a Panelwise project file is left out.
    pub fn list_recent_projects(&self) -> Vec<RecentProjectEntry> {
        let Some(file) = self.recent_projects_path() else {
            return Vec::new();
        };
        let Ok(meta) = fs::metadata(&file) else {
            return Vec::new();
        };
        if !meta.is_file() || meta.len() > MAX_RECENT_PROJECTS_FILE_BYTES {
            return Vec::new();
        }
        let Ok(text) = fs::read_to_string(&file) else {
            return Vec::new();
        };
        let mut list: Vec<RecentProjectEntry> = serde_json::from_str(&text).unwrap_or_default();
        list.retain(|e| !e.path.is_empty() && is_sigcurve_project_file(Path::new(&e.path)));
        list.truncate(MAX_RECENT_PROJECTS);
        list
    }

    fn store_recent_projects(&self, list: &[RecentProjectEntry]) -> Result<(), String> {
        let file = self
            .recent_projects_path()
            .ok_or_else(|| "there is no place to keep the recent projects".to_string())?;
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
        }
        let text = serde_json::to_string_pretty(list)
            .map_err(|e| format!("failed to write the recent projects: {e}"))?;
        // Written beside the list and moved over it, so a stop half-way leaves the old list.
        let tmp = file.with_extension("json.tmp");
        fs::write(&tmp, text).map_err(|e| format!("failed to write {}: {e}", tmp.display()))?;
        fs::rename(&tmp, &file).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("failed to write {}: {e}", file.display())
        })
    }

    /// Put a project file on the list of recent projects. Only a Panelwise project file that was
    /// opened or saved through a native dialog or by the system this session qualifies: the page
    /// cannot put a path of its own making on the list.
    pub fn remember_recent_project(&self, path: &str, now_ms: u64) -> Result<(), String> {
        let canon = fs::canonicalize(path)
            .map_err(|e| format!("project file not accessible ({path}): {e}"))?;
        if !is_sigcurve_project_file(&canon) {
            return Err(format!(
                "only Panelwise project files are listed as recent: {}",
                canon.display()
            ));
        }
        let allowed = {
            let guard = self
                .opened_files
                .lock()
                .map_err(|_| "failed to lock opened_files state".to_string())?;
            guard.contains(&canon)
        };
        if !allowed {
            return Err(format!(
                "access denied: {} was not opened or saved through Panelwise this session",
                canon.display()
            ));
        }
        let key = canon.display().to_string();
        let mut list = self.list_recent_projects();
        list.retain(|e| e.path != key);
        list.insert(
            0,
            RecentProjectEntry {
                name: canon
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("unknown")
                    .to_string(),
                folder: canon.parent().map(display_path).unwrap_or_default(),
                path: key,
                used_at: now_ms,
            },
        );
        list.truncate(MAX_RECENT_PROJECTS);
        self.store_recent_projects(&list)
    }

    /// Let the page read (and save over) a project from the list of recent projects again.
    /// The path must be on the list as Panelwise wrote it, and must still lead to that same
    /// project file: a link put in its place leads elsewhere and is refused.
    pub fn reopen_recent_project(&self, path: &str) -> Result<OpenedFileEntry, String> {
        if !self.list_recent_projects().iter().any(|e| e.path == path) {
            return Err("access denied: this file is not on the list of recent projects".to_string());
        }
        let canon = fs::canonicalize(path).map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                format!("not found: {path}")
            } else {
                format!("project file not accessible ({path}): {e}")
            }
        })?;
        if canon.display().to_string() != path || !is_sigcurve_project_file(&canon) {
            return Err(format!(
                "access denied: {path} no longer leads to the project file that was listed"
            ));
        }
        self.allowlist_opened_file(&canon)
    }

    /// Take one file off the list of recent projects.
    pub fn forget_recent_project(&self, path: &str) -> Result<(), String> {
        let list = self.list_recent_projects();
        let kept: Vec<RecentProjectEntry> = list.iter().filter(|e| e.path != path).cloned().collect();
        if kept.len() == list.len() {
            return Ok(());
        }
        self.store_recent_projects(&kept)
    }

    /// Empty the list of recent projects.
    pub fn clear_recent_projects(&self) -> Result<(), String> {
        let Some(file) = self.recent_projects_path() else {
            return Ok(());
        };
        match fs::remove_file(&file) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("failed to clear the recent projects: {e}")),
        }
    }

    /// File ▸ Save: overwrite a project in place. Only Panelwise project files that the user
    /// opened or saved through a native dialog / OS file association this session qualify.
    pub fn save_project_in_place(&self, path: &str, bytes: &[u8]) -> Result<String, String> {
        let canon = fs::canonicalize(path)
            .map_err(|e| format!("project file not accessible ({path}): {e}"))?;
        if !is_sigcurve_project_file(&canon) {
            return Err(format!(
                "only Panelwise project files can be saved in place: {}",
                canon.display()
            ));
        }
        let allowed = {
            let guard = self
                .opened_files
                .lock()
                .map_err(|_| "failed to lock opened_files state".to_string())?;
            guard.contains(&canon)
        };
        if !allowed {
            return Err(format!(
                "access denied: {} was not opened or saved through Panelwise this session",
                canon.display()
            ));
        }
        let written = write_export_file_safe(&canon, bytes)?;
        Ok(written.display().to_string())
    }

    pub(crate) fn read_opened_file_with_limit(
        &self,
        path: &str,
        max_bytes: u64,
    ) -> Result<Vec<u8>, String> {
        let canon = fs::canonicalize(path)
            .map_err(|e| format!("opened file not accessible ({path}): {e}"))?;
        if !is_supported_sigcurve_file(&canon) {
            return Err(format!(
                "unsupported file type after canonicalization: {}",
                canon.display()
            ));
        }
        let allowed = {
            let guard = self
                .opened_files
                .lock()
                .map_err(|_| "failed to lock opened_files state".to_string())?;
            guard.contains(&canon)
        };
        if !allowed {
            return Err(format!(
                "access denied: file was not opened via OS file association or startup args: {path}"
            ));
        }

        let file =
            File::open(&canon).map_err(|e| format!("failed to open allowlisted file: {e}"))?;
        let meta = file
            .metadata()
            .map_err(|e| format!("failed to inspect allowlisted file: {e}"))?;
        if !meta.is_file() {
            return Err(format!(
                "opened path is not a regular file: {}",
                canon.display()
            ));
        }
        if meta.len() > max_bytes {
            return Err(format!(
                "opened file exceeds maximum allowed size of {max_bytes} bytes (got {} bytes)",
                meta.len()
            ));
        }

        let cap = usize::try_from(meta.len().min(max_bytes)).unwrap_or(0);
        let mut buf = Vec::with_capacity(cap);
        let mut limited = file.take(max_bytes.saturating_add(1));
        limited
            .read_to_end(&mut buf)
            .map_err(|e| format!("failed to read opened file: {e}"))?;
        if (buf.len() as u64) > max_bytes {
            return Err(format!(
                "opened file exceeds maximum allowed size of {max_bytes} bytes"
            ));
        }
        Ok(buf)
    }
}

/// Scans startup CLI args (e.g. Windows / Linux double-click launches) and allowlists any valid
/// Panelwise / Prism / tabular files in `DesktopState`.
pub fn register_startup_file_args(state: &DesktopState, args: &[String]) -> Vec<OpenedFileEntry> {
    let mut opened = Vec::new();
    for arg in args {
        if arg.starts_with('-') || arg.trim().is_empty() {
            continue;
        }
        let path = PathBuf::from(arg);
        if let Ok(entry) = state.allowlist_opened_file(&path) {
            state.queue_file_to_open(entry.clone());
            opened.push(entry);
        }
    }
    opened
}

/// Windows of drawings are named `drawing-…`; the main window is `main`.
const DRAWING_WINDOW_PREFIX: &str = "drawing-";
/// The smallest a window of a drawing gets, in logical pixels.
const DRAWING_WINDOW_MIN: (f64, f64) = (900.0, 600.0);
/// How long a window of a drawing that is being closed has to store what is being typed.
const DRAWING_WINDOW_GOODBYE: std::time::Duration = std::time::Duration::from_millis(1500);

pub fn is_drawing_window(label: &str) -> bool {
    label.starts_with(DRAWING_WINDOW_PREFIX)
}

/// A name as the page makes them: letters, digits and hyphens.
fn checked_window_name(name: &str) -> Result<&str, String> {
    let plain = !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if plain {
        Ok(name)
    } else {
        Err("not a name of a window".to_string())
    }
}
fn drawing_window_label(name: &str) -> Result<String, String> {
    Ok(format!("{DRAWING_WINDOW_PREFIX}{}", checked_window_name(name)?))
}
fn drawing_window_page(name: &str, project: &str) -> Result<String, String> {
    Ok(format!(
        "index.html?drawing={}&project={}",
        checked_window_name(name)?,
        checked_window_name(project)?
    ))
}

/// The screen the main window is on, in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
struct ScreenArea {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
#[derive(Debug, Clone, Copy, PartialEq)]
struct WindowPlace {
    width: f64,
    height: f64,
    /// None: in the middle of the screen.
    at: Option<(f64, f64)>,
}

/// Where a window of a drawing opens: a little right of and below the corner of the main window, so that both
/// are seen, a step further for each one that is open, and never off the screen or larger than it.
fn drawing_window_place(
    screen: Option<ScreenArea>,
    main_at: Option<(f64, f64)>,
    asked: (f64, f64),
    others: usize,
) -> WindowPlace {
    let wanted = |v: f64, least: f64| if v.is_finite() { v.max(least) } else { least };
    let (mut width, mut height) = (
        wanted(asked.0, DRAWING_WINDOW_MIN.0),
        wanted(asked.1, DRAWING_WINDOW_MIN.1),
    );
    let (Some(screen), Some((x, y))) = (screen, main_at) else {
        return WindowPlace { width, height, at: None };
    };
    // room for the title bar and the bar of the system
    const BARS: f64 = 90.0;
    width = width.min((screen.width - 20.0).max(DRAWING_WINDOW_MIN.0));
    height = height.min((screen.height - BARS).max(DRAWING_WINDOW_MIN.1));
    let step = 28.0 * (others % 6) as f64;
    let inside = |v: f64, from: f64, room: f64| v.min(from + room.max(0.0)).max(from);
    let at = (
        inside(x + 120.0 + step, screen.x, screen.width - width - 16.0),
        inside(y + 64.0 + step, screen.y, screen.height - height - BARS),
    );
    WindowPlace { width, height, at: Some(at) }
}

/// What the main window is told of a window of a drawing: it is about to be closed, or it is closed.
#[derive(Debug, Clone, Serialize)]
struct DrawingWindowNews {
    window: String,
    closed: bool,
}

/// Closing a window of a drawing closes nothing else. The first request is passed on, so that the page can store
/// what is being typed; the window goes when the page is done, and after a moment in any case. Closing the main
/// window closes the program, with the drawings it has open.
#[cfg(has_tauri_context)]
fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    use tauri::{Emitter, Manager};
    let app = window.app_handle();
    let label = window.label();
    if let Some(name) = label.strip_prefix(DRAWING_WINDOW_PREFIX) {
        let tell = |closed: bool| {
            let news = DrawingWindowNews { window: name.to_string(), closed };
            let _ = app.emit_to("main", "panelwise:drawing-window", news);
        };
        match event {
            tauri::WindowEvent::CloseRequested { api, .. } if app.get_webview_window("main").is_some() => {
                api.prevent_close();
                tell(false);
                let (app, label) = (app.clone(), label.to_string());
                std::thread::spawn(move || {
                    std::thread::sleep(DRAWING_WINDOW_GOODBYE);
                    if let Some(open) = app.get_webview_window(&label) {
                        let _ = open.destroy();
                    }
                });
            }
            tauri::WindowEvent::Destroyed => tell(true),
            _ => {}
        }
    } else if label == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
        for (other, open) in app.webview_windows() {
            if is_drawing_window(&other) {
                let _ = open.destroy();
            }
        }
    }
}

pub mod commands {
    use super::*;

    pub fn ensure_main_window_label(label: &str) -> Result<(), String> {
        if label != "main" {
            return Err(format!(
                "command is restricted to the main window (caller: '{label}')"
            ));
        }
        Ok(())
    }

    /// Native file dialog attached to the main window, so it cannot end up hidden behind it.
    fn file_dialog(window: &tauri::WebviewWindow) -> rfd::AsyncFileDialog {
        let dialog = rfd::AsyncFileDialog::new();
        #[cfg(windows)]
        let dialog = dialog.set_parent(window);
        #[cfg(not(windows))]
        let _ = window;
        dialog
    }

    fn require_main_window(window: &tauri::WebviewWindow) -> Result<(), String> {
        ensure_main_window_label(window.label())
    }

    /// A drawing in a window of its own: the same page with an address that says which drawing it shows.
    /// The main window opens it, brings it to the front and closes it, and talks to it inside the page. It
    /// may use none of the commands here, so files, the switch for the internet and every request stay with
    /// the main window.
    #[tauri::command]
    pub async fn drawing_window_open(
        app_handle: tauri::AppHandle,
        window: tauri::WebviewWindow,
        name: String,
        project: String,
        width: f64,
        height: f64,
    ) -> Result<(), String> {
        use tauri::Manager;
        require_main_window(&window)?;
        let label = drawing_window_label(&name)?;
        let page = drawing_window_page(&name, &project)?;
        if let Some(open) = app_handle.get_webview_window(&label) {
            let _ = open.unminimize();
            return open.set_focus().map_err(|e| e.to_string());
        }
        let others = app_handle
            .webview_windows()
            .keys()
            .filter(|l| is_drawing_window(l))
            .count();
        let scale = window.scale_factor().unwrap_or(1.0);
        let screen = window.current_monitor().ok().flatten().map(|m| {
            let (size, at) = (m.size().to_logical::<f64>(scale), m.position().to_logical::<f64>(scale));
            ScreenArea { x: at.x, y: at.y, width: size.width, height: size.height }
        });
        let main_at = window
            .outer_position()
            .ok()
            .map(|p| p.to_logical::<f64>(scale))
            .map(|p| (p.x, p.y));
        let place = drawing_window_place(screen, main_at, (width, height), others);
        let mut builder = tauri::WebviewWindowBuilder::new(
            &app_handle,
            &label,
            tauri::WebviewUrl::App(page.into()),
        )
        .title("Schematic \u{2014} Panelwise")
        .inner_size(place.width, place.height)
        .min_inner_size(DRAWING_WINDOW_MIN.0, DRAWING_WINDOW_MIN.1)
        .resizable(true)
        .disable_drag_drop_handler()
        .on_document_title_changed(|w, title| {
            let _ = w.set_title(&title);
        });
        builder = match place.at {
            Some((x, y)) => builder.position(x, y),
            None => builder.center(),
        };
        builder.build().map(|_| ()).map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn drawing_window_front(
        app_handle: tauri::AppHandle,
        window: tauri::WebviewWindow,
        name: String,
    ) -> Result<(), String> {
        use tauri::Manager;
        require_main_window(&window)?;
        if let Some(open) = app_handle.get_webview_window(&drawing_window_label(&name)?) {
            let _ = open.unminimize();
            open.set_focus().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Closes it at once: the page has stored what was being typed.
    #[tauri::command]
    pub fn drawing_window_close(
        app_handle: tauri::AppHandle,
        window: tauri::WebviewWindow,
        name: String,
    ) -> Result<(), String> {
        use tauri::Manager;
        require_main_window(&window)?;
        if let Some(open) = app_handle.get_webview_window(&drawing_window_label(&name)?) {
            open.destroy().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    #[tauri::command]
    pub fn main_window_front(window: tauri::WebviewWindow) -> Result<(), String> {
        require_main_window(&window)?;
        let _ = window.unminimize();
        window.set_focus().map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn vault_get_root(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
    ) -> Result<String, String> {
        require_main_window(&window)?;
        state.get_vault_root()
    }

    #[tauri::command]
    pub fn vault_set_root(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        path: String,
    ) -> Result<String, String> {
        require_main_window(&window)?;
        state.set_vault_root(path)
    }

    #[tauri::command]
    pub fn vault_read_workspace(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        relative_path: String,
    ) -> Result<serde_json::Value, String> {
        require_main_window(&window)?;
        state.read_workspace(&relative_path)
    }

    #[tauri::command]
    pub fn vault_write_workspace(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        relative_path: String,
        workspace: serde_json::Value,
    ) -> Result<String, String> {
        require_main_window(&window)?;
        state.write_workspace(&relative_path, &workspace)
    }

    #[tauri::command]
    pub fn vault_read_bytes(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        relative_path: String,
    ) -> Result<Vec<u8>, String> {
        require_main_window(&window)?;
        state.read_vault_bytes(&relative_path)
    }

    #[tauri::command]
    pub fn vault_write_bytes(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        relative_path: String,
        bytes: Vec<u8>,
    ) -> Result<String, String> {
        require_main_window(&window)?;
        state.write_vault_bytes(&relative_path, &bytes)
    }

    #[tauri::command]
    pub fn vault_list_files(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
    ) -> Result<Vec<VaultFileEntry>, String> {
        require_main_window(&window)?;
        state.list_data_files()
    }

    pub fn install_agent_configs_ipc(
        targets: Vec<AgentTarget>,
        config_dir: Option<String>,
        dry_run: Option<bool>,
    ) -> Result<Vec<InstallReport>, String> {
        install_agent_configs_ipc_with_resource_dir(targets, config_dir, dry_run, None)
    }

    pub fn install_agent_configs_ipc_with_resource_dir(
        targets: Vec<AgentTarget>,
        config_dir: Option<String>,
        dry_run: Option<bool>,
        resource_dir: Option<&Path>,
    ) -> Result<Vec<InstallReport>, String> {
        if config_dir.is_some() {
            return Err("custom config_dir override is not permitted over IPC".to_string());
        }
        install_targets_with_resource_dir(&targets, dry_run.unwrap_or(false), resource_dir)
            .map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn install_agent_configs(
        app_handle: tauri::AppHandle,
        window: tauri::WebviewWindow,
        targets: Vec<AgentTarget>,
        config_dir: Option<String>,
        dry_run: Option<bool>,
    ) -> Result<Vec<InstallReport>, String> {
        use tauri::Manager;
        require_main_window(&window)?;
        let resource_dir = app_handle.path().resource_dir().ok();
        install_agent_configs_ipc_with_resource_dir(
            targets,
            config_dir,
            dry_run,
            resource_dir.as_deref(),
        )
    }

    /// Native OS "Save As..." file picker command.
    /// Opens inside `DesktopState::last_export_dir` (when set), writes bytes atomically while
    /// refusing symlinks and NUL bytes, remembers the chosen parent folder, and returns
    /// `Ok(Some(saved_absolute_path))` or `Ok(None)` if the user cancelled.
    #[tauri::command]
    pub async fn save_file_with_dialog(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        suggested_filename: String,
        mime_type: String,
        base64_content: String,
    ) -> Result<Option<String>, String> {
        require_main_window(&window)?;
        let clean_name = sanitize_suggested_filename(&suggested_filename);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(base64_content.trim())
            .map_err(|e| format!("invalid base64 export payload: {e}"))?;
        if (bytes.len() as u64) > MAX_OPENED_FILE_BYTES {
            return Err(format!(
                "export payload exceeds maximum allowed size of {MAX_OPENED_FILE_BYTES} bytes"
            ));
        }

        let is_project = is_project_payload(&clean_name, &mime_type);
        let mut dialog = file_dialog(&window).set_file_name(&clean_name);
        if let Some(last_dir) = state.get_last_export_dir() {
            dialog = dialog.set_directory(last_dir);
        }
        for (label, exts) in export_dialog_filters(&clean_name, &mime_type) {
            dialog = dialog.add_filter(label, &exts);
        }

        let picked = dialog.save_file().await;
        let Some(file_handle) = picked else {
            return Ok(None);
        };

        let mut target_path = file_handle.path().to_path_buf();
        if is_project {
            target_path = project_save_target(&target_path)?;
        }
        let written = write_export_file_safe(&target_path, &bytes)?;
        if let Some(parent) = written.parent() {
            state.set_last_export_dir(parent.to_path_buf());
        }
        // A project saved here may be overwritten by later File ▸ Save calls.
        if is_sigcurve_project_file(&written) {
            if let Ok(entry) = state.allowlist_opened_file(&written) {
                return Ok(Some(entry.path));
            }
        }
        Ok(Some(written.display().to_string()))
    }

    /// File ▸ Save for a project already opened or saved this session: overwrite it in place.
    /// Off the main thread, so the window keeps answering while a large project is written.
    #[tauri::command(async)]
    pub fn save_project_to_path(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        path: String,
        base64_content: String,
    ) -> Result<String, String> {
        require_main_window(&window)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(base64_content.trim())
            .map_err(|e| format!("invalid base64 project payload: {e}"))?;
        state.save_project_in_place(&path, &bytes)
    }

    /// Native OS "Open" dialog (File ▸ Open, Import Excel). The picked file is allowlisted so
    /// `read_opened_file` can read it and, for Panelwise projects, File ▸ Save can overwrite it.
    #[tauri::command]
    pub async fn open_file_with_dialog(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        kind: Option<String>,
    ) -> Result<Option<OpenedFileEntry>, String> {
        require_main_window(&window)?;
        let mut dialog = file_dialog(&window);
        if let Some(last_dir) = state.get_last_export_dir() {
            dialog = dialog.set_directory(last_dir);
        }
        dialog = match kind.as_deref() {
            Some("spreadsheet") => dialog.add_filter("Spreadsheets", &["xlsx", "xlsm", "csv", "tsv", "txt"]),
            _ => dialog
                .add_filter(
                    "Panelwise projects & data",
                    &["panelwise", "sigcurve", "json", "zip", "pzfx", "prism", "xlsx", "csv", "tsv", "txt", "xml"],
                )
                .add_filter("Panelwise project", &["panelwise", "sigcurve", "json"]),
        };
        let Some(picked) = dialog.pick_file().await else {
            return Ok(None);
        };
        let path = picked.path().to_path_buf();
        if let Some(parent) = path.parent() {
            state.set_last_export_dir(parent.to_path_buf());
        }
        state.allowlist_opened_file(&path).map(Some)
    }

    #[tauri::command]
    pub fn detect_agent_configs(
        window: tauri::WebviewWindow,
    ) -> Result<Vec<AgentTargetStatus>, String> {
        require_main_window(&window)?;
        detect_targets().map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn ws_bridge_status(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
    ) -> Result<WsBridgeStatus, String> {
        require_main_window(&window)?;
        let guard = state
            .ws_bridge
            .lock()
            .map_err(|_| "failed to lock ws_bridge state".to_string())?;
        if let Some(handle) = guard.as_ref() {
            Ok(handle.status())
        } else {
            Ok(WsBridgeStatus {
                running: false,
                host: DEFAULT_WS_HOST.to_string(),
                port: DEFAULT_WS_PORT,
                url: format!("ws://{DEFAULT_WS_HOST}:{DEFAULT_WS_PORT}"),
                connected_clients: 0,
                allowed_origins: allowed_origin_patterns(),
            })
        }
    }

    #[tauri::command]
    pub fn ws_bridge_broadcast(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        payload: String,
    ) -> Result<(), String> {
        require_main_window(&window)?;
        let guard = state
            .ws_bridge
            .lock()
            .map_err(|_| "failed to lock ws_bridge state".to_string())?;
        let handle = guard
            .as_ref()
            .ok_or_else(|| "WS bridge is not currently running".to_string())?;
        handle.broadcast(payload)
    }

    #[tauri::command]
    pub fn get_handoff_runtime_info(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
    ) -> Result<HandoffRuntimeInfo, String> {
        require_main_window(&window)?;
        state.get_handoff_runtime_info()
    }

    #[tauri::command]
    pub fn get_strict_offline(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, IntegrationState>,
    ) -> Result<bool, String> {
        require_main_window(&window)?;
        Ok(state.is_strict_offline())
    }

    #[tauri::command]
    pub fn set_strict_offline(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, IntegrationState>,
        enabled: bool,
    ) -> Result<bool, String> {
        require_main_window(&window)?;
        Ok(state.set_strict_offline(enabled))
    }

    #[tauri::command]
    pub async fn notion_api_request(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, IntegrationState>,
        req: NotionApiRequest,
    ) -> Result<NotionApiResponse, String> {
        require_main_window(&window)?;
        execute_notion_request(&state, req).await
    }

    #[tauri::command]
    pub async fn llm_api_request(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, IntegrationState>,
        req: LlmApiRequest,
    ) -> Result<LlmApiResponse, String> {
        require_main_window(&window)?;
        execute_llm_request(&state, req).await
    }

    /// One GET of one public file the user asked for by its accession, ID, entry number, icon
    /// or drawing (UniProt, the Protein Data Bank, NIH BioArt Source, Bioicons, SciDraw).
    /// Refused while Strict Offline Mode is on.
    #[tauri::command]
    pub async fn public_file_request(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, IntegrationState>,
        req: PublicFileRequest,
    ) -> Result<PublicFileResponse, String> {
        require_main_window(&window)?;
        execute_public_file_request(&state, req).await
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
    #[serde(rename_all = "camelCase")]
    pub struct PlatformInfo {
        pub os: String,
        pub arch: String,
        pub version: String,
        pub display_server: String,
    }

    pub fn detect_display_server() -> String {
        if let Ok(session) = std::env::var("XDG_SESSION_TYPE") {
            let trimmed = session.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            return "wayland".to_string();
        }
        if std::env::var_os("DISPLAY").is_some() {
            return "x11".to_string();
        }
        #[cfg(target_os = "macos")]
        {
            return "cocoa".to_string();
        }
        #[cfg(target_os = "windows")]
        {
            return "win32".to_string();
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            "headless".to_string()
        }
    }

    /// The kinds of vector drawing on the clipboard, best first (the page asks on paste).
    #[tauri::command(async)]
    pub fn clipboard_drawing_formats(
        window: tauri::WebviewWindow,
    ) -> Result<Vec<&'static str>, String> {
        require_main_window(&window)?;
        Ok(crate::clipboard::formats()
            .into_iter()
            .map(|d| d.name())
            .collect())
    }

    /// One of those drawings, as the other program wrote it; empty when it is gone.
    /// Off the main thread: the other program may take a moment to hand it over.
    #[tauri::command(async)]
    pub fn read_clipboard_drawing(
        window: tauri::WebviewWindow,
        format: String,
    ) -> Result<tauri::ipc::Response, String> {
        require_main_window(&window)?;
        let kind = crate::clipboard::Drawing::from_name(&format).ok_or("Unknown drawing format")?;
        Ok(tauri::ipc::Response::new(
            crate::clipboard::read(kind).unwrap_or_default(),
        ))
    }

    #[tauri::command]
    pub fn get_platform_info() -> PlatformInfo {
        PlatformInfo {
            os: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            display_server: detect_display_server(),
        }
    }

    #[tauri::command]
    pub fn get_opened_files(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
    ) -> Result<Vec<OpenedFileEntry>, String> {
        require_main_window(&window)?;
        state.take_files_to_open()
    }

    /// The file's own bytes, not a list of numbers written out as text (four times the size),
    /// and off the main thread: a project full of pictures opens without a pause.
    #[tauri::command(async)]
    pub fn read_opened_file(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        path: String,
    ) -> Result<tauri::ipc::Response, String> {
        require_main_window(&window)?;
        state.read_opened_file(&path).map(tauri::ipc::Response::new)
    }

    /// The project files opened or saved lately, newest first.
    #[tauri::command]
    pub fn recent_projects_list(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
    ) -> Result<Vec<RecentProjectEntry>, String> {
        require_main_window(&window)?;
        Ok(state.list_recent_projects())
    }

    /// A project was opened from, or saved to, this file.
    #[tauri::command]
    pub fn recent_projects_remember(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        path: String,
    ) -> Result<(), String> {
        require_main_window(&window)?;
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        state.remember_recent_project(&path, now_ms)
    }

    /// Make a listed project readable again; `read_opened_file` then reads it.
    #[tauri::command]
    pub fn recent_projects_reopen(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        path: String,
    ) -> Result<OpenedFileEntry, String> {
        require_main_window(&window)?;
        state.reopen_recent_project(&path)
    }

    #[tauri::command]
    pub fn recent_projects_forget(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
        path: String,
    ) -> Result<(), String> {
        require_main_window(&window)?;
        state.forget_recent_project(&path)
    }

    #[tauri::command]
    pub fn recent_projects_clear(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, DesktopState>,
    ) -> Result<(), String> {
        require_main_window(&window)?;
        state.clear_recent_projects()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(has_tauri_context)]
    {
        use tauri::{Emitter, Manager};
        let app = tauri::Builder::default()
            .manage(DesktopState::default())
            .manage(IntegrationState::new())
            .setup(|app| {
                let state = app.state::<DesktopState>();

                // Pin default vault root to app_data_dir/vault
                if let Ok(app_data) = app.path().app_data_dir() {
                    let vault_dir = app_data.join("vault");
                    let _ = fs::create_dir_all(&vault_dir);
                    let _ = state.set_vault_root(&vault_dir);
                    // The list of recent projects lives beside it, in the app's own folder.
                    state.set_recent_projects_file(app_data.join(RECENT_PROJECTS_FILE));
                }

                // Start embedded localhost WS bridge on :47841 with authenticated handoff token,
                // foreground focus callback, and owner-only ~/.sigcurve/desktop-runtime.json discovery file.
                let focus_app = app.handle().clone();
                let on_handoff_focus: HandoffFocusCallback = Arc::new(move || {
                    if let Some(win) = focus_app.get_webview_window("main") {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                });
                let bridge_config = WsBridgeConfig {
                    max_clients: MAX_WS_CLIENTS,
                    handoff_token: generate_handoff_token(),
                    on_handoff_focus: Some(on_handoff_focus),
                    runtime_file_path: Some(default_desktop_runtime_path()),
                };
                let handle = tauri::async_runtime::block_on(WsBridgeHandle::start_with_config(
                    DEFAULT_WS_PORT,
                    bridge_config,
                ));
                if let Ok(bridge) = handle {
                    if let Ok(mut guard) = state.ws_bridge.lock() {
                        *guard = Some(bridge);
                    };
                }

                // Allowlist and emit any supported files passed via OS startup args
                let startup_args: Vec<String> = std::env::args().skip(1).collect();
                for entry in register_startup_file_args(&state, &startup_args) {
                    let _ = app.emit("sigcurve:open-file", &entry);
                }

                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                commands::vault_get_root,
                commands::vault_set_root,
                commands::vault_read_workspace,
                commands::vault_write_workspace,
                commands::vault_read_bytes,
                commands::vault_write_bytes,
                commands::vault_list_files,
                commands::install_agent_configs,
                commands::detect_agent_configs,
                commands::ws_bridge_status,
                commands::ws_bridge_broadcast,
                commands::get_handoff_runtime_info,
                commands::get_strict_offline,
                commands::set_strict_offline,
                commands::notion_api_request,
                commands::llm_api_request,
                commands::public_file_request,
                commands::get_opened_files,
                commands::read_opened_file,
                commands::recent_projects_list,
                commands::recent_projects_remember,
                commands::recent_projects_reopen,
                commands::recent_projects_forget,
                commands::recent_projects_clear,
                commands::save_file_with_dialog,
                commands::save_project_to_path,
                commands::open_file_with_dialog,
                commands::get_platform_info,
                commands::clipboard_drawing_formats,
                commands::read_clipboard_drawing,
                commands::drawing_window_open,
                commands::drawing_window_front,
                commands::drawing_window_close,
                commands::main_window_front,
            ])
            .on_window_event(on_window_event)
            .build(tauri::generate_context!())
            .expect("error while building Panelwise desktop application");

        app.run(|app_handle, event| {
            match event {
                tauri::RunEvent::Exit => {
                    let state = app_handle.state::<DesktopState>();
                    state.shutdown_ws_bridge();
                }
                #[cfg(any(target_os = "macos", target_os = "ios"))]
                tauri::RunEvent::Opened { urls } => {
                    let state = app_handle.state::<DesktopState>();
                    for url in urls {
                        if let Ok(path) = url.to_file_path() {
                            if let Ok(entry) = state.allowlist_opened_file(&path) {
                                state.queue_file_to_open(entry.clone());
                                let _ = app_handle.emit("sigcurve:open-file", &entry);
                            }
                        }
                    }
                    if let Some(win) = app_handle.get_webview_window("main") {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
                _ => {}
            }
        });
    }

    #[cfg(not(has_tauri_context))]
    {
        eprintln!(
            "Panelwise desktop binary compiled without bundled desktop resources; run `npm run build && npm run build:desktop-resources` before launching."
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tauri_conf_enforces_bundle_id_csp_resources_dragdrop_icons_and_file_associations() {
        let raw = include_str!("../tauri.conf.json");
        let conf: serde_json::Value = serde_json::from_str(raw).unwrap();

        assert_eq!(conf["productName"].as_str(), Some("Panelwise"));
        assert_eq!(conf["version"].as_str(), Some("2.0.0"));
        assert_eq!(conf["identifier"].as_str(), Some("org.panelwise.desktop"));

        assert_eq!(
            conf["build"]["beforeBuildCommand"].as_str(),
            Some("npm --prefix ../.. run build && npm --prefix ../.. run build:desktop-resources")
        );
        assert_eq!(
            conf["build"]["frontendDist"].as_str(),
            Some("../../web/dist")
        );

        // 'wasm-unsafe-eval' lets the app compile WebAssembly (RDKit draws chemical structures from
        // SMILES / MOL); it does not allow eval() of JavaScript.
        let expected_csp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:47841 ws://localhost:47841 http://127.0.0.1:47842 http://localhost:47842 ipc: http://ipc.localhost; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none';";
        assert_eq!(conf["app"]["security"]["csp"].as_str(), Some(expected_csp));

        let main_win = &conf["app"]["windows"][0];
        assert_eq!(main_win["label"].as_str(), Some("main"));
        assert_eq!(main_win["dragDropEnabled"].as_bool(), Some(false));

        let resources: Vec<&str> = conf["bundle"]["resources"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        // The license and the notices of the open-source parts travel with every installer.
        assert_eq!(
            resources,
            vec![
                "resources/cli/index.mjs",
                "resources/mcp/index.mjs",
                "resources/LICENSE.txt",
                "resources/THIRD_PARTY_NOTICES.md"
            ]
        );

        let icons: Vec<&str> = conf["bundle"]["icon"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        for required in [
            "icons/32x32.png",
            "icons/128x128.png",
            "icons/128x128@2x.png",
            "icons/icon.png",
            "icons/icon.icns",
            "icons/icon.ico",
        ] {
            assert!(icons.contains(&required), "missing icon {required}");
        }

        assert_eq!(
            conf["bundle"]["macOS"]["minimumSystemVersion"].as_str(),
            Some("11.0")
        );
        assert!(conf["bundle"]["windows"]["nsis"].is_object());
        assert!(conf["bundle"]["windows"]["wix"].is_object());
        assert!(conf["bundle"]["linux"]["deb"]["depends"].is_array());
        assert!(conf["bundle"]["linux"]["rpm"].is_object());
        assert!(conf["bundle"]["linux"]["appimage"].is_object());

        let exts: Vec<&str> = conf["bundle"]["fileAssociations"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|fa| fa["ext"].as_array().unwrap())
            .map(|v| v.as_str().unwrap())
            .collect();
        for required_ext in ["panelwise", "sigcurve", "pzfx", "prism", "csv", "tsv", "xlsx"] {
            assert!(
                exts.contains(&required_ext),
                "missing file association {required_ext}"
            );
        }
        for ext in &exts {
            assert!(
                !ext.contains('.'),
                "file association extension '{ext}' must not contain dots"
            );
        }

        let default_cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert_eq!(default_cap["windows"], serde_json::json!(["main"]));
    }

    #[test]
    fn strips_windows_verbatim_prefixes_for_policy_comparison() {
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\C:\Windows\System32"),
            r"C:\Windows\System32"
        );
        assert_eq!(strip_windows_verbatim_prefix(r"\\?\C:\"), r"C:\");
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\server\share\vault"),
            r"//server\share\vault"
        );
        assert_eq!(strip_windows_verbatim_prefix("/tmp/vault"), "/tmp/vault");
    }

    #[test]
    fn pinned_vault_root_rejects_forbidden_dirs_and_supports_workspace_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let state = DesktopState::default();

        let mut forbidden_paths: Vec<String> = vec![
            "/",
            "/System",
            "/System/Library",
            "/etc",
            "/usr",
            "/usr/local",
            "/run",
            "/srv",
            "/snap",
            "/Users",
            "/tmp",
            "/private/tmp",
            "/var",
            "/private/var",
            "/var/log",
            "~",
            "~/.ssh",
            "~/.ssh/keys",
            "~/.gnupg",
            "~/.aws",
            "~/.config",
            "~/.config/gcloud",
            "/Windows",
            "C:\\Windows",
            "C:\\Windows\\System32",
            "C:\\Users",
            "C:\\",
            r"\\?\C:\",
            r"\\?\C:\Windows",
            r"\\?\C:\Windows\System32",
            r"\\?\C:\Users",
            "",
        ]
        .into_iter()
        .map(String::from)
        .collect();

        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            let home_pb = PathBuf::from(home);
            forbidden_paths.push(home_pb.display().to_string());
            forbidden_paths.push(home_pb.join(".ssh").display().to_string());
            forbidden_paths.push(home_pb.join(".gnupg").display().to_string());
            forbidden_paths.push(home_pb.join(".aws").display().to_string());
            forbidden_paths.push(home_pb.join(".config").display().to_string());
        }

        for forbidden in &forbidden_paths {
            assert!(
                state.set_vault_root(forbidden).is_err(),
                "set_vault_root MUST reject forbidden path '{forbidden}'"
            );
        }

        let missing = dir.path().join("does_not_exist");
        assert!(state.set_vault_root(&missing).is_err());
        let regular_file = dir.path().join("not_a_dir.txt");
        fs::write(&regular_file, b"hello").unwrap();
        assert!(state.set_vault_root(&regular_file).is_err());

        // Accept valid canonical directory and pin it in DesktopState.
        let pinned = state.set_vault_root(dir.path()).unwrap();
        assert_eq!(pinned, state.get_vault_root().unwrap());

        let ws = serde_json::json!({ "name": "IC50 Smoke Test", "schemaVersion": "1.0.0" });
        let written = state.write_workspace("smoke.sigcurve.json", &ws).unwrap();
        assert!(written.ends_with("smoke.sigcurve.json"));

        let loaded = state.read_workspace("smoke.sigcurve.json").unwrap();
        assert_eq!(loaded, ws);

        // Plain .json files must be rejected for workspace read/write.
        assert!(state.write_workspace("plain.json", &ws).is_err());
        assert!(state.read_workspace("plain.json").is_err());

        // Traversal through pinned vault must fail.
        assert!(state.read_workspace("../escape.sigcurve.json").is_err());
        assert!(state.read_workspace("/etc/passwd").is_err());

        // Contained bytes read/write & list_data_files.
        state
            .write_vault_bytes("imports/plate.csv", b"conc,resp\n1,10\n")
            .unwrap();
        assert_eq!(
            state.read_vault_bytes("imports/plate.csv").unwrap(),
            b"conc,resp\n1,10\n"
        );
        let listed = state.list_data_files().unwrap();
        assert_eq!(listed.len(), 2);

        // IPC agent installer must reject custom config_dir and empty targets.
        let install_dir = tempfile::tempdir().unwrap();
        assert!(commands::install_agent_configs_ipc(
            vec![AgentTarget::ClaudeCode],
            Some(install_dir.path().display().to_string()),
            Some(true),
        )
        .is_err());
        assert!(commands::install_agent_configs_ipc(vec![], None, Some(true)).is_err());
    }

    #[test]
    fn windows_of_drawings_are_named_plainly_and_open_beside_the_main_window() {
        assert_eq!(drawing_window_label("w1a2b3").unwrap(), "drawing-w1a2b3");
        assert_eq!(
            drawing_window_page("w1a2b3", "p9").unwrap(),
            "index.html?drawing=w1a2b3&project=p9"
        );
        for bad in ["", "a b", "a&b", "../x", "ä", &"x".repeat(65)] {
            assert!(drawing_window_label(bad).is_err(), "{bad}");
            assert!(drawing_window_page("w1", bad).is_err(), "{bad}");
        }
        assert!(is_drawing_window("drawing-w1"));
        assert!(!is_drawing_window("main"));
        // a window of a drawing may use no command of the program
        assert!(commands::ensure_main_window_label("drawing-w1").is_err());

        let screen = ScreenArea { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
        let first = drawing_window_place(Some(screen), Some((-8.0, -8.0)), (1280.0, 860.0), 0);
        assert_eq!(first, WindowPlace { width: 1280.0, height: 860.0, at: Some((112.0, 56.0)) });
        let second = drawing_window_place(Some(screen), Some((-8.0, -8.0)), (1280.0, 860.0), 1);
        assert_eq!(second.at, Some((140.0, 84.0)));
        // never off the screen, and never larger than it
        let far = drawing_window_place(Some(screen), Some((1700.0, 900.0)), (1280.0, 860.0), 0);
        assert_eq!(far.at, Some((624.0, 130.0)));
        let small = ScreenArea { x: 1920.0, y: 0.0, width: 1366.0, height: 768.0 };
        let fitted = drawing_window_place(Some(small), Some((1920.0, 0.0)), (1900.0, 1000.0), 0);
        assert_eq!(fitted, WindowPlace { width: 1346.0, height: 678.0, at: Some((1924.0, 0.0)) });
        // a size that makes no sense, and no screen to go by
        assert_eq!(
            drawing_window_place(None, None, (f64::NAN, 10.0), 0),
            WindowPlace { width: 900.0, height: 600.0, at: None }
        );
    }

    #[test]
    fn window_label_guards_restrict_privileged_commands_to_main() {
        assert!(commands::ensure_main_window_label("main").is_ok());
        assert!(commands::ensure_main_window_label("secondary").is_err());
        assert!(commands::ensure_main_window_label("evil").is_err());
        assert!(commands::ensure_main_window_label("").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn open_pinned_vault_rejects_symlinked_forbidden_directory_and_toctou_swap() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let etc_link = dir.path().join("etc_link");
        symlink("/etc", &etc_link).unwrap();

        let root_link = dir.path().join("root_link");
        symlink("/", &root_link).unwrap();

        assert!(DesktopState::with_vault_root(etc_link.clone()).is_err());
        assert!(DesktopState::with_vault_root(root_link.clone()).is_err());

        let raw_etc_state = DesktopState {
            ws_bridge: Mutex::new(None),
            vault_root: Mutex::new(etc_link),
            opened_files: Mutex::new(Vec::new()),
            files_to_open: Mutex::new(Vec::new()),
            last_export_dir: Mutex::new(None),
            recent_projects_file: Mutex::new(None),
        };
        assert!(raw_etc_state.open_pinned_vault(false).is_err());
        assert!(raw_etc_state.open_pinned_vault(true).is_err());
        assert!(raw_etc_state.list_data_files().is_err());

        // TOCTOU swap: valid dir pinned via set_vault_root, then replaced with symlink to /etc.
        let toctou_dir = dir.path().join("vault");
        fs::create_dir(&toctou_dir).unwrap();
        let state = DesktopState::with_vault_root(toctou_dir.clone()).unwrap();
        fs::remove_dir(&toctou_dir).unwrap();
        symlink("/etc", &toctou_dir).unwrap();

        assert!(state.open_pinned_vault(false).is_err());
        assert!(state.open_pinned_vault(true).is_err());
        assert!(state.read_workspace("ws.sigcurve.json").is_err());
    }

    #[test]
    fn opened_files_allowlist_blocks_arbitrary_reads_symlinks_and_oversized_reads() {
        let dir = tempfile::tempdir().unwrap();
        let pzfx_path = dir.path().join("dose_response.pzfx");
        let txt_path = dir.path().join("quantstudio_qpcr.txt");
        let xml_path = dir.path().join("tapestation_run.xml");
        let secret_path = dir.path().join("other.pzfx");
        let unsupported_path = dir.path().join("notes.exe");

        fs::write(&pzfx_path, b"<GraphPadPrismFile/>").unwrap();
        fs::write(&txt_path, b"Well\tTarget\tCT\nA1\tGAPDH\t18.2\n").unwrap();
        fs::write(&xml_path, b"<TapeStation/>").unwrap();
        fs::write(&secret_path, b"UNOPENED_SECRET").unwrap();
        fs::write(&unsupported_path, b"not supported").unwrap();

        assert!(is_supported_sigcurve_file(&txt_path));
        assert!(is_supported_sigcurve_file(&xml_path));
        assert!(!is_supported_sigcurve_file(&unsupported_path));

        let state = DesktopState::default();

        assert!(state
            .read_opened_file(&secret_path.display().to_string())
            .is_err());
        assert!(state.allowlist_opened_file(&unsupported_path).is_err());
        assert!(state.allowlist_opened_file(&txt_path).is_ok());
        assert!(state.allowlist_opened_file(&xml_path).is_ok());

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let spoofed_link = dir.path().join("spoofed.pzfx");
            symlink(&unsupported_path, &spoofed_link).unwrap();
            assert!(
                state.allowlist_opened_file(&spoofed_link).is_err(),
                "symlink to unsupported extension must be rejected after canonicalization"
            );
            assert!(state
                .read_opened_file(&spoofed_link.display().to_string())
                .is_err());
        }

        let state_startup = DesktopState::default();
        let registered = register_startup_file_args(
            &state_startup,
            &[
                "--debug".to_string(),
                unsupported_path.display().to_string(),
                pzfx_path.display().to_string(),
            ],
        );
        assert_eq!(registered.len(), 1);
        assert_eq!(registered[0].name, "dose_response.pzfx");

        let list = state_startup.take_files_to_open().unwrap();
        assert_eq!(list.len(), 1);
        // Handed over once: a page reload must not open the file again over newer work.
        assert!(state_startup.take_files_to_open().unwrap().is_empty());

        let bytes = state_startup.read_opened_file(&list[0].path).unwrap();
        assert_eq!(bytes, b"<GraphPadPrismFile/>");
        assert!(state_startup
            .read_opened_file(&secret_path.display().to_string())
            .is_err());

        // Size limit cap rejects files exceeding max_bytes.
        assert!(state_startup
            .read_opened_file_with_limit(&list[0].path, 4)
            .is_err());
        assert_eq!(
            state_startup
                .read_opened_file_with_limit(&list[0].path, 64)
                .unwrap(),
            b"<GraphPadPrismFile/>"
        );
    }

    #[test]
    fn recent_projects_list_only_reopens_project_files_that_were_opened_before() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("app-data");
        let project = dir.path().join("plate-3.panelwise.json");
        let second = dir.path().join("plate-4.panelwise");
        let never_opened = dir.path().join("other.panelwise.json");
        let table = dir.path().join("readings.pzfx");
        fs::write(&project, b"{\"one\":1}").unwrap();
        fs::write(&second, b"{\"two\":2}").unwrap();
        fs::write(&never_opened, b"NOT_OPENED").unwrap();
        fs::write(&table, b"<data/>").unwrap();

        // First run: two projects and a data file are opened through Panelwise.
        let first = DesktopState::default();
        // No place for the list yet: nothing is listed and nothing breaks.
        assert!(first.list_recent_projects().is_empty());
        first.set_recent_projects_file(data.join(RECENT_PROJECTS_FILE));
        assert!(first.list_recent_projects().is_empty());

        let opened = first.allowlist_opened_file(&project).unwrap();
        let opened_second = first.allowlist_opened_file(&second).unwrap();
        let opened_table = first.allowlist_opened_file(&table).unwrap();
        first.remember_recent_project(&opened.path, 1_000).unwrap();
        first.remember_recent_project(&opened_second.path, 2_000).unwrap();
        // A data file is not a project, and a file never opened here is not listed by asking.
        assert!(first.remember_recent_project(&opened_table.path, 3_000).is_err());
        assert!(first
            .remember_recent_project(&never_opened.display().to_string(), 3_000)
            .is_err());

        let list = first.list_recent_projects();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "plate-4.panelwise");
        assert_eq!(list[0].used_at, 2_000);
        assert_eq!(list[1].name, "plate-3.panelwise.json");
        assert!(!list[1].folder.is_empty());
        assert!(!list[1].folder.starts_with(r"\\?\"));

        // Used again: it moves to the top, and is listed once.
        first.remember_recent_project(&opened.path, 5_000).unwrap();
        let list = first.list_recent_projects();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "plate-3.panelwise.json");
        assert_eq!(list[0].used_at, 5_000);

        // A later run: nothing is readable until it is reopened from the list.
        let later = DesktopState::default();
        later.set_recent_projects_file(data.join(RECENT_PROJECTS_FILE));
        let listed = later.list_recent_projects();
        assert_eq!(listed.len(), 2);
        assert!(later.read_opened_file(&listed[0].path).is_err());
        // Only a path on the list, exactly as listed.
        assert!(later
            .reopen_recent_project(&never_opened.display().to_string())
            .is_err());
        assert!(later
            .reopen_recent_project(&fs::canonicalize(&never_opened).unwrap().display().to_string())
            .is_err());
        assert!(later.read_opened_file(&never_opened.display().to_string()).is_err());

        let again = later.reopen_recent_project(&listed[0].path).unwrap();
        assert_eq!(again.name, "plate-3.panelwise.json");
        assert_eq!(later.read_opened_file(&again.path).unwrap(), b"{\"one\":1}");
        // File > Save writes back into it.
        later.save_project_in_place(&again.path, b"{\"one\":11}").unwrap();
        assert_eq!(fs::read(&project).unwrap(), b"{\"one\":11}");

        // A file that is gone says so, and stays unreadable.
        fs::remove_file(&second).unwrap();
        let gone = later.reopen_recent_project(&listed[1].path).unwrap_err();
        assert!(gone.starts_with("not found"), "{gone}");

        // Forget one, then clear.
        later.forget_recent_project(&listed[1].path).unwrap();
        assert_eq!(later.list_recent_projects().len(), 1);
        later.forget_recent_project("no such entry").unwrap();
        later.clear_recent_projects().unwrap();
        assert!(later.list_recent_projects().is_empty());
        later.clear_recent_projects().unwrap();
        assert!(later.reopen_recent_project(&listed[0].path).is_err());
    }

    #[test]
    fn recent_projects_list_is_bounded_and_survives_a_damaged_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("app-data").join(RECENT_PROJECTS_FILE);
        let state = DesktopState::default();
        state.set_recent_projects_file(file.clone());

        for i in 0..(MAX_RECENT_PROJECTS + 3) {
            let project = dir.path().join(format!("run-{i}.panelwise.json"));
            fs::write(&project, b"{}").unwrap();
            let opened = state.allowlist_opened_file(&project).unwrap();
            state.remember_recent_project(&opened.path, i as u64).unwrap();
        }
        let list = state.list_recent_projects();
        assert_eq!(list.len(), MAX_RECENT_PROJECTS);
        assert_eq!(list[0].name, format!("run-{}.panelwise.json", MAX_RECENT_PROJECTS + 2));

        // A list someone edited by hand: entries that are not project files are left out, so
        // the list cannot be used to make another kind of file readable.
        let secret = dir.path().join("notes.txt");
        fs::write(&secret, b"SECRET").unwrap();
        let secret_path = fs::canonicalize(&secret).unwrap().display().to_string();
        let edited = serde_json::json!([
            { "path": secret_path, "name": "notes.txt", "folder": "x", "usedAt": 9 },
            { "path": list[0].path, "name": list[0].name, "folder": "x", "usedAt": 8 }
        ]);
        fs::write(&file, edited.to_string()).unwrap();
        let read = state.list_recent_projects();
        assert_eq!(read.len(), 1);
        assert_eq!(read[0].path, list[0].path);
        assert!(state.reopen_recent_project(&secret_path).is_err());

        // Not JSON, or far too large: an empty list, and the next project starts a new one.
        fs::write(&file, b"{ not json").unwrap();
        assert!(state.list_recent_projects().is_empty());
        fs::write(&file, vec![b' '; (MAX_RECENT_PROJECTS_FILE_BYTES + 1) as usize]).unwrap();
        assert!(state.list_recent_projects().is_empty());
        state.remember_recent_project(&list[0].path, 77).unwrap();
        assert_eq!(state.list_recent_projects().len(), 1);
    }

    #[test]
    fn save_export_helper_remembers_last_dir_and_blocks_symlinks_and_nul_paths() {
        let dir = tempfile::tempdir().unwrap();
        let out_file = dir.path().join("figure1.svg");
        let written = write_export_file_safe(&out_file, b"<svg/>").unwrap();
        assert_eq!(fs::read(&written).unwrap(), b"<svg/>");

        let state = DesktopState::default();
        assert!(state.get_last_export_dir().is_none());
        state.set_last_export_dir(written.parent().unwrap().to_path_buf());
        assert_eq!(
            state.get_last_export_dir().unwrap(),
            written.parent().unwrap()
        );

        assert_eq!(
            sanitize_suggested_filename("../../evil/fig\0ure.svg"),
            "figure.svg"
        );
        assert!(write_export_file_safe(Path::new("/tmp/bad\0name.svg"), b"x").is_err());

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let outside = tempfile::tempdir().unwrap();
            let victim = outside.path().join("victim.svg");
            fs::write(&victim, b"KEEP").unwrap();
            let link_path = dir.path().join("link.svg");
            symlink(&victim, &link_path).unwrap();
            assert!(write_export_file_safe(&link_path, b"PWN").is_err());
            assert_eq!(fs::read(&victim).unwrap(), b"KEEP");
        }
    }

    #[test]
    fn a_project_is_always_saved_as_a_file_panelwise_opens_again() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name);

        // Good names stay; every other ending gets .panelwise.
        for (chosen, saved) in [
            ("My figure.panelwise", "My figure.panelwise"),
            ("old.sigcurve.json", "old.sigcurve.json"),
            ("panelwise-export.zip", "panelwise-export.panelwise"),
            ("Figure 1", "Figure 1.panelwise"),
            ("Figure v1.2", "Figure v1.2.panelwise"),
        ] {
            let target = project_save_target(&at(chosen)).unwrap();
            assert_eq!(target, at(saved));
            assert!(is_sigcurve_project_file(&target));
        }

        // A file the dialog did not ask about is never replaced.
        fs::write(at("Figure 1.panelwise"), b"KEEP").unwrap();
        assert!(project_save_target(&at("Figure 1")).is_err());
        assert_eq!(project_save_target(&at("Figure 1.panelwise")).unwrap(), at("Figure 1.panelwise"));

        // The dialog offers the project type even when the name has no ending.
        let mime = "application/vnd.sigcurve+zip";
        assert_eq!(export_dialog_filters("panelwise-export", mime)[0].0, "Panelwise project");
        assert_eq!(export_dialog_filters("p.panelwise.json", "application/json")[0].0, "Panelwise project");
        assert_eq!(export_dialog_filters("figures.zip", "application/zip")[0].0, "ZIP Archive");
        assert_eq!(export_dialog_filters("figure-1.jpg", "image/jpeg")[0], ("JPEG Image", vec!["jpg", "jpeg"]));
        assert_eq!(export_dialog_filters("figure-1.tif", "image/tiff")[0].0, "TIFF Image");

        // A project saved as .zip by 1.1.0 can be opened, but is not saved over in place.
        let zip = at("panelwise-export.zip");
        fs::write(&zip, b"PK").unwrap();
        let state = DesktopState::default();
        let entry = state.allowlist_opened_file(&zip).unwrap();
        assert_eq!(state.read_opened_file(&entry.path).unwrap(), b"PK");
        assert!(state.save_project_in_place(&entry.path, b"NEW").is_err());
        // Opened from the dialog, so it is not queued to open again when the page reloads.
        assert!(state.take_files_to_open().unwrap().is_empty());
    }

    #[test]
    fn allows_sigcurve_handoff_json_and_exposes_safe_runtime_info_without_token() {
        let dir = tempfile::tempdir().unwrap();
        let handoff_file = dir.path().join("flowcyto-study.sigcurve-handoff.json");
        let plain_json = dir.path().join("random.json");
        fs::write(
            &handoff_file,
            br#"{"protocol":"sigcurve-handoff-v1","sourceApp":"FlowCyto"}"#,
        )
        .unwrap();
        fs::write(&plain_json, b"{}").unwrap();

        assert!(is_supported_sigcurve_file(&handoff_file));
        assert!(is_supported_sigcurve_file(Path::new(
            "/Users/lab/.sigcurve/inbox/FLOWCYTO-01.SIGCURVE-HANDOFF.JSON"
        )));
        assert!(!is_supported_sigcurve_file(&plain_json));

        let state = DesktopState::default();
        let entry = state.allowlist_opened_file(&handoff_file).unwrap();
        assert_eq!(entry.name, "flowcyto-study.sigcurve-handoff.json");
        assert!(state.allowlist_opened_file(&plain_json).is_err());

        let bytes = state.read_opened_file(&entry.path).unwrap();
        assert!(std::str::from_utf8(&bytes)
            .unwrap()
            .contains("sigcurve-handoff-v1"));

        let info = state.get_handoff_runtime_info().unwrap();
        assert!(!info.running);
        assert!(info.ws_url.starts_with("ws://127.0.0.1:"));
        let json = serde_json::to_value(&info).unwrap();
        assert!(json.get("running").is_some());
        assert!(json.get("wsUrl").is_some());
        assert!(json.get("runtimeFilePath").is_some());
        assert!(
            json.get("handoffToken").is_none(),
            "get_handoff_runtime_info must never expose raw handoffToken"
        );
    }
}
