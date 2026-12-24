//! pptx 高保真预览（format-fidelity-c task3 后端半）：调用用户本机已安装的
//! LibreOffice（`soffice`）把 pptx 转成 PDF，供前端用既有 PDF 查看器打开。
//!
//! 零执行纪律（change format-fidelity-c D3/ADR）：本模块**只检测、不下载、
//! 不打包** LibreOffice；`soffice` 是用户本机已安装的二进制，由用户显式点击
//! 触发转换。应用自身不解析 / 不执行 pptx 内容，也不解析 soffice 的输出内容
//! （PDF 仅作为字节落盘并交给既有查看链路）。
//!
//! 命令以独立参数传给子进程（不经 shell），无注入面；超时后杀子进程。

use std::path::{Path, PathBuf};
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::AppHandle;

use crate::errors::AppError;
use crate::pptx_viewer::detect_pptx;

/// 转换超时（秒）。
const CONVERT_TIMEOUT_SECS: u64 = 120;
/// 缓存目录名（位于系统临时目录下）。
const CACHE_DIR_NAME: &str = "biaoyue-pptx-hifi";
/// 失败时 stderr 摘要的最大字符数。
const STDERR_SUMMARY_MAX_CHARS: usize = 300;

fn validation(message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: "pptx-hifi".into(),
        message: message.into(),
    }
}

fn io(context: &str, source: std::io::Error) -> AppError {
    AppError::Io {
        context: context.into(),
        source,
    }
}

/// 从候选路径中返回第一个「可执行普通文件」。
///
/// 只认普通文件（`is_file()`，不跟随 symlink 到目录），unix 下额外要求
/// 任一执行位；顺序即优先级，先命中先返回。
pub(crate) fn detect_from_candidates(candidates: &[PathBuf]) -> Option<String> {
    for path in candidates {
        let is_file = std::fs::metadata(path).map(|m| m.is_file()).unwrap_or(false);
        if !is_file {
            continue;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let executable = std::fs::metadata(path)
                .map(|m| m.permissions().mode() & 0o111 != 0)
                .unwrap_or(false);
            if !executable {
                continue;
            }
        }
        return Some(path.to_string_lossy().into_owned());
    }
    None
}

/// 构造真实候选列表：PATH 上的 `soffice` / `libreoffice`，加上各 OS 的常见安装位置。
fn real_candidates() -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            candidates.push(dir.join("soffice"));
            candidates.push(dir.join("libreoffice"));
        }
    }

    #[cfg(target_os = "macos")]
    candidates.push(PathBuf::from(
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    ));

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        candidates.push(PathBuf::from("/usr/bin/soffice"));
        candidates.push(PathBuf::from("/usr/bin/libreoffice"));
        candidates.push(PathBuf::from("/snap/bin/libreoffice"));
        // `/opt/libreoffice*/program/soffice`：按 `/opt` 下目录名前缀匹配。
        if let Ok(entries) = std::fs::read_dir("/opt") {
            let mut matched: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("libreoffice"))
                })
                .map(|p| p.join("program").join("soffice"))
                .collect();
            matched.sort();
            candidates.extend(matched);
        }
    }

    #[cfg(target_os = "windows")]
    {
        for key in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(root) = std::env::var_os(key) {
                candidates.push(
                    PathBuf::from(root).join("LibreOffice").join("program").join("soffice.exe"),
                );
            }
        }
    }

    candidates
}

/// 检测本机 LibreOffice：返回第一个可用 `soffice` 可执行文件路径。
pub fn detect_libreoffice_sync() -> Option<String> {
    detect_from_candidates(&real_candidates())
}

/// 计算缓存键：源文件绝对路径字符串 + 修改时间（秒）的 sha256 前 32 个 hex 字符。
fn cache_key(source: &Path, mtime_secs: u64) -> String {
    let abs = std::fs::canonicalize(source).unwrap_or_else(|_| source.to_path_buf());
    let mut hasher = Sha256::new();
    hasher.update(abs.to_string_lossy().as_bytes());
    hasher.update(b"|");
    hasher.update(mtime_secs.to_string().as_bytes());
    let digest = hasher.finalize();
    digest.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

fn source_mtime_secs(source: &Path) -> Option<u64> {
    std::fs::metadata(source)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
}

fn cache_dir() -> Result<PathBuf, AppError> {
    let dir = std::env::temp_dir().join(CACHE_DIR_NAME);
    std::fs::create_dir_all(&dir).map_err(|e| io("创建高保真缓存目录", e))?;
    Ok(dir)
}

/// 同步核心：校验 → 缓存命中则直接返回 → 调 soffice 转换 → 落盘为缓存 PDF。
///
/// 测试注入点：`soffice` / `out_dir` / `timeout` 均可替换，生产走
/// `convert_pptx_hifi`。
pub fn convert_pptx_hifi_sync(
    pptx_path: &Path,
    soffice: &Path,
    out_dir: &Path,
    timeout: Duration,
    env: &[(String, String)],
) -> Result<String, AppError> {
    detect_pptx(pptx_path).map_err(|e| {
        validation(format!(
            "源文件不是有效的 PPT 演示：{}",
            e.to_string()
                .rsplit_once(": ")
                .map(|(_, m)| m.to_string())
                .unwrap_or_else(|| e.to_string())
        ))
    })?;

    let mtime_secs = source_mtime_secs(pptx_path).ok_or_else(|| {
        validation(format!(
            "无法读取源文件修改时间：{}",
            pptx_path.display()
        ))
    })?;
    let key = cache_key(pptx_path, mtime_secs);
    let target = out_dir.join(format!("{key}.pdf"));
    if target.is_file() {
        return Ok(target.to_string_lossy().into_owned());
    }

    std::fs::create_dir_all(out_dir).map_err(|e| io("创建输出目录", e))?;
    let stem = pptx_path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "output".into());

    run_soffice(soffice, pptx_path, out_dir, timeout, env)?;
    let produced = out_dir.join(format!("{stem}.pdf"));
    if !produced.is_file() {
        // soffice 退出码 0 但未产出预期文件：清理可能的空壳并报错。
        let _ = std::fs::remove_file(&produced);
        return Err(validation(format!(
            "转换完成但未生成输出 PDF：{}",
            produced.display()
        )));
    }
    // 立即改名为缓存键名：避免同名 stem 的不同 pptx 相互覆盖。
    if produced != target {
        if target.exists() {
            let _ = std::fs::remove_file(&target);
        }
        std::fs::rename(&produced, &target).map_err(|e| {
            let _ = std::fs::remove_file(&produced);
            io("落盘高保真缓存", e)
        })?;
    }
    Ok(target.to_string_lossy().into_owned())
}

/// 启动 soffice 并等待，超时则杀子进程。
fn run_soffice(
    soffice: &Path,
    pptx_path: &Path,
    out_dir: &Path,
    timeout: Duration,
    env: &[(String, String)],
) -> Result<std::process::Output, AppError> {
    let mut command = std::process::Command::new(soffice);
    command
        .arg("--headless")
        .arg("--convert-to")
        .arg("pdf")
        .arg("--outdir")
        .arg(out_dir)
        .arg(pptx_path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    for (key, value) in env {
        command.env(key, value);
    }
    let child = command
        .spawn()
        .map_err(|e| validation(format!("无法启动 LibreOffice（{}）：{e}", soffice.display())))?;

    let mut child = child;
    let start = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let output = child.wait_with_output().map_err(|e| {
                    io("读取 LibreOffice 输出", e)
                })?;
                if status.success() {
                    return Ok(output);
                }
                let stderr = String::from_utf8_lossy(&output.stderr);
                let summary: String = stderr.chars().take(STDERR_SUMMARY_MAX_CHARS).collect();
                return Err(validation(format!(
                    "LibreOffice 转换失败（退出码 {}）：{}",
                    status.code().unwrap_or(-1),
                    if summary.trim().is_empty() {
                        "无错误输出".to_string()
                    } else {
                        summary.trim().to_string()
                    }
                )));
            }
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(validation(format!(
                        "LibreOffice 转换超时（超过 {} 秒）",
                        timeout.as_secs()
                    )));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(io("等待 LibreOffice 子进程", e));
            }
        }
    }
}

/// 高保真转换：返回缓存 PDF 路径（供前端用既有 PDF 查看链路打开）。
#[tauri::command]
pub async fn convert_pptx_hifi(
    app: AppHandle,
    path: String,
) -> Result<String, AppError> {
    let _ = app;
    let soffice = detect_libreoffice_sync().ok_or_else(|| {
        validation("未检测到 LibreOffice，请先安装后重试（应用不会代为下载）")
    })?;
    let source = PathBuf::from(&path);
    let out_dir = cache_dir()?;
    tokio::task::spawn_blocking(move || {
        convert_pptx_hifi_sync(
            &source,
            Path::new(&soffice),
            &out_dir,
            Duration::from_secs(CONVERT_TIMEOUT_SECS),
            &[],
        )
    })
    .await
    .map_err(|e| validation(format!("高保真转换任务失败：{e}")))?
}

/// 检测本机是否安装了 LibreOffice（只检测，不下载、不打包）。
#[tauri::command]
pub async fn detect_libreoffice() -> Option<String> {
    detect_libreoffice_sync()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::os::unix::fs::PermissionsExt;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_hifi_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn build_pptx(path: &Path) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("ppt/presentation.xml", options).unwrap();
        zip.write_all(b"<p:presentation/>").unwrap();
        zip.start_file("ppt/slides/slide1.xml", options).unwrap();
        zip.write_all(b"<p:sld/>").unwrap();
        zip.finish().unwrap();
    }

    /// 写一个假 soffice（0755 shell 脚本）：解析 `--outdir <dir>` 与末尾的 pptx
    /// 路径，可选自增 `$HIFI_COUNTER` 指向的计数文件，并把 `<stem>.pdf` 写进 outdir。
    fn fake_soffice(dir: &Path, name: &str, body: &str) -> PathBuf {
        let script = dir.join(name);
        std::fs::write(&script, body).unwrap();
        let mut perm = std::fs::metadata(&script).unwrap().permissions();
        perm.set_mode(0o755);
        std::fs::set_permissions(&script, perm).unwrap();
        script
    }

    fn fake_soffice_writes_pdf() -> String {
        r#"#!/bin/sh
outdir=""
src=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--outdir" ]; then outdir="$arg"; fi
  prev="$arg"
  src="$arg"
done
if [ -n "$HIFI_COUNTER" ]; then
  cnt=$(cat "$HIFI_COUNTER" 2>/dev/null || echo 0)
  cnt=$((cnt + 1))
  echo "$cnt" > "$HIFI_COUNTER"
fi
stem=$(basename "$src" .pptx)
printf '%%PDF-1.4\nfake pdf bytes\n' > "$outdir/$stem.pdf"
"#
        .to_string()
    }

    fn counter_env(counter: &Path) -> Vec<(String, String)> {
        vec![(
            "HIFI_COUNTER".to_string(),
            counter.to_string_lossy().into_owned(),
        )]
    }

    #[test]
    fn detect_returns_none_for_missing_candidates() {
        let dir = temp_dir("detect-none");
        let missing = vec![dir.path().join("nope-soffice"), dir.path().join("nope-lo")];
        assert_eq!(detect_from_candidates(&missing), None);
    }

    #[test]
    fn detect_returns_first_existing_executable_in_order() {
        let dir = temp_dir("detect-order");
        let first = fake_soffice(dir.path(), "first-soffice", "#!/bin/sh\nexit 0\n");
        let second = fake_soffice(dir.path(), "second-soffice", "#!/bin/sh\nexit 0\n");
        let got = detect_from_candidates(&[dir.path().join("missing"), first.clone(), second]);
        assert_eq!(got.as_deref(), Some(first.to_string_lossy().as_ref()));
    }

    #[test]
    fn detect_skips_non_executable_file() {
        let dir = temp_dir("detect-nonexec");
        let plain = dir.path().join("plain-soffice");
        std::fs::write(&plain, b"not executable").unwrap();
        let good = fake_soffice(dir.path(), "good-soffice", "#!/bin/sh\nexit 0\n");
        let got = detect_from_candidates(&[plain, good.clone()]);
        assert_eq!(got.as_deref(), Some(good.to_string_lossy().as_ref()));
    }

    #[test]
    fn convert_success_returns_cached_pdf() {
        let dir = temp_dir("convert-ok");
        let pptx = dir.path().join("sample.pptx");
        build_pptx(&pptx);
        let soffice = fake_soffice(dir.path(), "soffice", &fake_soffice_writes_pdf());
        let out_dir = dir.path().join("cache");

        let got = convert_pptx_hifi_sync(&pptx, &soffice, &out_dir, Duration::from_secs(10), &[])
            .expect("转换应成功");
        let got_path = PathBuf::from(&got);
        assert!(got_path.is_file(), "返回路径应存在");
        assert!(
            got_path.starts_with(&out_dir),
            "应落在 biaoyue-pptx-hifi 缓存目录（此处为测试注入的 out_dir）"
        );
        assert_eq!(
            std::fs::read(&got_path).unwrap(),
            b"%PDF-1.4\nfake pdf bytes\n"
        );
    }

    #[test]
    fn convert_cache_hit_skips_soffice() {
        let dir = temp_dir("convert-cache");
        let pptx = dir.path().join("sample.pptx");
        build_pptx(&pptx);
        let counter = dir.path().join("counter.txt");
        std::fs::write(&counter, b"0").unwrap();
        let soffice = fake_soffice(dir.path(), "soffice", &fake_soffice_writes_pdf());
        let out_dir = dir.path().join("cache");
        let env = counter_env(&counter);

        let first = convert_pptx_hifi_sync(
            &pptx,
            &soffice,
            &out_dir,
            Duration::from_secs(10),
            &env,
        )
        .expect("首次转换应成功");
        assert_eq!(std::fs::read_to_string(&counter).unwrap().trim(), "1");

        let second = convert_pptx_hifi_sync(
            &pptx,
            &soffice,
            &out_dir,
            Duration::from_secs(10),
            &env,
        )
        .expect("二次转换应成功");
        assert_eq!(first, second, "缓存命中应返回同一路径");
        assert_eq!(
            std::fs::read_to_string(&counter).unwrap().trim(),
            "1",
            "缓存命中不得再跑 soffice"
        );
    }

    #[test]
    fn convert_cache_invalidated_on_mtime_change() {
        let dir = temp_dir("convert-stale");
        let pptx = dir.path().join("sample.pptx");
        build_pptx(&pptx);
        let counter = dir.path().join("counter.txt");
        std::fs::write(&counter, b"0").unwrap();
        let soffice = fake_soffice(dir.path(), "soffice", &fake_soffice_writes_pdf());
        let out_dir = dir.path().join("cache");
        let env = counter_env(&counter);

        let first = convert_pptx_hifi_sync(
            &pptx,
            &soffice,
            &out_dir,
            Duration::from_secs(10),
            &env,
        )
        .expect("首次转换应成功");
        assert_eq!(std::fs::read_to_string(&counter).unwrap().trim(), "1");

        // 改写源文件（内容与 mtime 都变）→ 缓存失效。
        std::thread::sleep(Duration::from_millis(1100));
        build_pptx(&pptx);
        let second = convert_pptx_hifi_sync(
            &pptx,
            &soffice,
            &out_dir,
            Duration::from_secs(10),
            &env,
        )
        .expect("源变更后应重新转换");
        assert_eq!(
            std::fs::read_to_string(&counter).unwrap().trim(),
            "2",
            "源 mtime 变化后应再跑 soffice"
        );
        assert_ne!(first, second, "键含 mtime，路径应变化");
    }

    #[test]
    fn convert_timeout_is_readable() {
        let dir = temp_dir("convert-timeout");
        let pptx = dir.path().join("sample.pptx");
        build_pptx(&pptx);
        let sleepy = fake_soffice(dir.path(), "soffice", "#!/bin/sh\nsleep 5\n");
        let out_dir = dir.path().join("cache");

        let err = convert_pptx_hifi_sync(&pptx, &sleepy, &out_dir, Duration::from_millis(100), &[])
            .expect_err("超时应报错");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("超时"), "got {err}");
    }

    #[test]
    fn convert_failure_includes_stderr_summary() {
        let dir = temp_dir("convert-fail");
        let pptx = dir.path().join("sample.pptx");
        build_pptx(&pptx);
        let failing = fake_soffice(
            dir.path(),
            "soffice",
            "#!/bin/sh\necho 'boom: 演示损坏' >&2\nexit 3\n",
        );
        let out_dir = dir.path().join("cache");

        let err = convert_pptx_hifi_sync(&pptx, &failing, &out_dir, Duration::from_secs(10), &[])
            .expect_err("非零退出应报错");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("转换失败"), "got {err}");
        assert!(err.to_string().contains("boom"), "got {err}");
    }

    #[test]
    fn convert_rejects_non_pptx() {
        let dir = temp_dir("convert-nonpptx");
        let not_pptx = dir.path().join("plain.txt");
        std::fs::write(&not_pptx, b"hello").unwrap();
        let soffice = fake_soffice(dir.path(), "soffice", &fake_soffice_writes_pdf());
        let out_dir = dir.path().join("cache");

        let err =
            convert_pptx_hifi_sync(&not_pptx, &soffice, &out_dir, Duration::from_secs(10), &[])
                .expect_err("非 pptx 应报错");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("pptx-hifi"), "got {err}");
    }

    #[test]
    fn convert_missing_output_is_rejected() {
        let dir = temp_dir("convert-noout");
        let pptx = dir.path().join("sample.pptx");
        build_pptx(&pptx);
        // 退出码 0 但不产出 PDF。
        let silent = fake_soffice(dir.path(), "soffice", "#!/bin/sh\nexit 0\n");
        let out_dir = dir.path().join("cache");

        let err =
            convert_pptx_hifi_sync(&pptx, &silent, &out_dir, Duration::from_secs(10), &[])
                .expect_err("无输出应报错");
        assert!(err.to_string().contains("未生成"), "got {err}");
    }
}
