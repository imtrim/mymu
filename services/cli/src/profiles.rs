use std::path::Path;

use anyhow::{bail, Result};

use crate::envfile;

const VALID_PROFILES: &[&str] = &["tls", "home"];

pub fn list(dir: &Path) -> Result<()> {
    let content = envfile::load(dir)?;
    println!("profiles: {}", current(&content).join(","));
    Ok(())
}

pub fn enable(dir: &Path, profile: &str) -> Result<()> {
    validate(profile)?;
    let content = envfile::load(dir)?;
    let mut profiles = current(&content);
    if !profiles.iter().any(|item| item == profile) {
        profiles.push(profile.to_owned());
    }
    save(dir, &content, &profiles)
}

pub fn disable(dir: &Path, profile: &str) -> Result<()> {
    validate(profile)?;
    let content = envfile::load(dir)?;
    let profiles = current(&content)
        .into_iter()
        .filter(|item| item != profile)
        .collect::<Vec<_>>();
    save(dir, &content, &profiles)
}

pub fn normalize(content: &str) -> String {
    apply(content, &current(content))
}

pub fn parse(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|profile| VALID_PROFILES.contains(profile))
        .map(str::to_owned)
        .collect()
}

pub fn apply(content: &str, profiles: &[String]) -> String {
    let secure_cookie = if profiles.iter().any(|profile| profile == "home") {
        "true"
    } else {
        "false"
    };
    envfile::set_value(
        &envfile::set_value(content, "COMPOSE_PROFILES", &profiles.join(",")),
        "MC_COOKIE_SECURE",
        secure_cookie,
    )
}

fn current(content: &str) -> Vec<String> {
    parse(envfile::get_value(content, "COMPOSE_PROFILES").unwrap_or(""))
}

fn save(dir: &Path, content: &str, profiles: &[String]) -> Result<()> {
    envfile::write_secure(&dir.join(".env"), &apply(content, profiles))?;
    println!("profiles: {}", profiles.join(","));
    Ok(())
}

fn validate(profile: &str) -> Result<()> {
    if VALID_PROFILES.contains(&profile) {
        Ok(())
    } else {
        bail!(
            "unknown profile {profile}; expected one of {}",
            VALID_PROFILES.join(", ")
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_drops_component_profiles() {
        let content = "COMPOSE_PROFILES=worker,monitoring,home\n";
        let normalized = normalize(content);
        assert_eq!(
            envfile::get_value(&normalized, "COMPOSE_PROFILES"),
            Some("home")
        );
        assert_eq!(
            envfile::get_value(&normalized, "MC_COOKIE_SECURE"),
            Some("true")
        );
    }
}
