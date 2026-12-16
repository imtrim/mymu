use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{bail, Context, Result};

use crate::envfile;

pub fn command(dir: &Path) -> Command {
    let mut command = Command::new("docker");
    command.arg("compose");
    for file in files(dir) {
        command.arg("-f").arg(file);
    }
    command.arg("--env-file").arg(dir.join(".env"));
    command
}

fn files(dir: &Path) -> Vec<PathBuf> {
    let mut files = vec![dir.join("compose.yml")];
    let tls = dir.join("compose.tls.yml");
    if tls.is_file() && tls_enabled(dir) {
        files.push(tls);
    }
    files
}

fn tls_enabled(dir: &Path) -> bool {
    let Ok(env) = envfile::load(dir) else {
        return false;
    };
    envfile::get_value(&env, "MC_TLS").is_some_and(|value| value.trim() == "on")
}

pub fn run(command: &mut Command) -> Result<()> {
    let status = command.status().context("run docker compose")?;
    if !status.success() {
        bail!("docker compose exited with {status}");
    }
    Ok(())
}

pub fn capture(command: &mut Command) -> Result<String> {
    let output = command.output().context("run docker compose")?;
    if !output.status.success() {
        bail!(
            "docker compose exited with {}: {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

pub fn ghcr_login(user: Option<&str>) -> Result<()> {
    let Ok(token) = std::env::var("GHCR_TOKEN") else {
        return Ok(());
    };
    let token = token.trim();
    if token.is_empty() {
        return Ok(());
    }
    let user = user.context("--ghcr-user is required when GHCR_TOKEN is set")?;
    login(user, token)
}

fn login(user: &str, token: &str) -> Result<()> {
    let mut child = Command::new("docker")
        .args(["login", "ghcr.io", "-u", user, "--password-stdin"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .context("run docker login")?;

    child
        .stdin
        .take()
        .context("docker login stdin")?
        .write_all(token.as_bytes())
        .context("write docker login token")?;

    let output = child.wait_with_output().context("wait for docker login")?;
    if !output.status.success() {
        bail!(
            "docker login failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }

    println!("logged in to ghcr.io as {user}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn install_dir(name: &str, env: Option<&str>, tls_file: bool) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mc-cli-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("compose.yml"), "services: {}\n").unwrap();
        if tls_file {
            fs::write(dir.join("compose.tls.yml"), "services: {}\n").unwrap();
        }
        if let Some(env) = env {
            fs::write(dir.join(".env"), env).unwrap();
        }
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        files(dir)
            .iter()
            .map(|file| file.file_name().unwrap().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn tls_override_only_with_tls_on() {
        let on = install_dir("tls-on", Some("MC_TLS=on\n"), true);
        let off = install_dir("tls-off", Some("MC_TLS=off\n"), true);
        let missing_env = install_dir("tls-no-env", None, true);
        let old_install = install_dir("tls-old", Some("MC_TLS=on\n"), false);

        assert_eq!(names(&on), ["compose.yml", "compose.tls.yml"]);
        assert_eq!(names(&off), ["compose.yml"]);
        assert_eq!(names(&missing_env), ["compose.yml"]);
        assert_eq!(names(&old_install), ["compose.yml"]);

        for dir in [on, off, missing_env, old_install] {
            fs::remove_dir_all(dir).unwrap();
        }
    }
}
