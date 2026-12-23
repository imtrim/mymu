const JOINERS: [&str; 6] = [" feat. ", " feat ", " ft. ", " ft ", " featuring ", "; "];

const KEEP_WHOLE: [&str; 6] = [
    "tyler, the creator",
    "earth, wind & fire",
    "crosby, stills, nash & young",
    "crosby, stills & nash",
    "emerson, lake & palmer",
    "blood, sweat & tears",
];

/// Splits a credit like "Ken Carson, Young Thug" or "A feat. B" into
/// separate names, keeping well-known names that contain a comma whole.
pub fn split(credit: &str) -> Vec<String> {
    let credit = credit.trim();
    if credit.is_empty() {
        return Vec::new();
    }
    let lower = credit.to_lowercase();
    if KEEP_WHOLE.contains(&lower.as_str()) {
        return vec![credit.to_owned()];
    }

    let mut cut = credit.len();
    for joiner in JOINERS {
        if let Some(index) = lower.find(joiner) {
            cut = cut.min(index);
        }
    }
    let (head, tail) = credit.split_at(cut);
    let mut names = split_commas(head);
    if cut < credit.len() {
        let rest = JOINERS
            .iter()
            .find_map(|joiner| {
                tail.get(..joiner.len())
                    .filter(|start| start.eq_ignore_ascii_case(joiner))
                    .map(|_| &tail[joiner.len()..])
            })
            .unwrap_or(tail);
        names.extend(split(
            rest.trim_start_matches(['(', ' ']).trim_end_matches(')'),
        ));
    }
    let mut seen = Vec::new();
    names.retain(|name| {
        let key = name.to_lowercase();
        let fresh = !name.is_empty() && !seen.contains(&key);
        seen.push(key);
        fresh
    });
    names
}

fn split_commas(text: &str) -> Vec<String> {
    let starts_whole = |lower: &str| {
        let prefix = format!("{lower}, ");
        KEEP_WHOLE.iter().any(|name| name.starts_with(&prefix))
    };
    let mut names = Vec::new();
    let mut pending: Vec<&str> = Vec::new();
    for part in text.split(", ") {
        pending.push(part);
        let joined = pending.join(", ");
        let lower = joined.to_lowercase();
        if KEEP_WHOLE.contains(&lower.as_str()) {
            names.push(joined.trim().to_owned());
            pending.clear();
        } else if !starts_whole(&lower) {
            let last = pending.pop();
            names.extend(pending.drain(..).map(|name| name.trim().to_owned()));
            if let Some(last) = last {
                if starts_whole(&last.to_lowercase()) {
                    pending.push(last);
                } else {
                    names.push(last.trim().to_owned());
                }
            }
        }
    }
    names.extend(pending.into_iter().map(|name| name.trim().to_owned()));
    names
}

/// The artist an album should be filed under when the file has no album
/// artist tag: the first credited name.
pub fn primary(credit: &str) -> String {
    split(credit)
        .into_iter()
        .next()
        .unwrap_or_else(|| credit.trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::{primary, split};

    #[test]
    fn splits_common_credits() {
        assert_eq!(
            split("Ken Carson, Young Thug"),
            ["Ken Carson", "Young Thug"]
        );
        assert_eq!(
            split("Drake feat. Future & Young Thug"),
            ["Drake", "Future & Young Thug"]
        );
        assert_eq!(split("A ft. B, C"), ["A", "B", "C"]);
        assert_eq!(split("Artist (feat. Guest)"), ["Artist (feat. Guest)"]);
        assert_eq!(split("Artist Feat. Guest"), ["Artist", "Guest"]);
        assert_eq!(split("Simon & Garfunkel"), ["Simon & Garfunkel"]);
        assert_eq!(split("A, a"), ["A"]);
        assert!(split("  ").is_empty());
    }

    #[test]
    fn keeps_names_with_commas() {
        assert_eq!(split("Tyler, The Creator"), ["Tyler, The Creator"]);
        assert_eq!(
            split("Tyler, The Creator, Kali Uchis"),
            ["Tyler, The Creator", "Kali Uchis"]
        );
        assert_eq!(primary("Earth, Wind & Fire feat. X"), "Earth, Wind & Fire");
        assert_eq!(primary("Ken Carson, Young Thug"), "Ken Carson");
    }
}
