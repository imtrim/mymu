use std::collections::BTreeMap;
use std::time::Duration;

use mc_core::{CoreError, Result};
use reqwest::StatusCode;
use serde::de::DeserializeOwned;
use serde::Deserialize;

use crate::credits;
use crate::musicbrainz::{normalize, strip_extras};

/// Producer and engineer credits from the Genius API, used when
/// MusicBrainz has none; fresh rap releases are usually only there.
pub struct Genius {
    client: reqwest::Client,
    api: String,
    token: String,
}

#[derive(Deserialize)]
struct Envelope<T> {
    response: T,
}

#[derive(Deserialize)]
struct SearchResponse {
    #[serde(default)]
    hits: Vec<Hit>,
}

#[derive(Deserialize)]
struct Hit {
    #[serde(rename = "type", default)]
    kind: String,
    result: SongHit,
}

#[derive(Deserialize)]
struct SongHit {
    id: u64,
    #[serde(default)]
    title: String,
    #[serde(default)]
    artist_names: String,
    primary_artist: Option<Person>,
}

#[derive(Deserialize)]
struct SongResponse {
    song: Song,
}

#[derive(Deserialize)]
struct Song {
    #[serde(default)]
    producer_artists: Vec<Person>,
    #[serde(default)]
    custom_performances: Vec<Performance>,
}

#[derive(Deserialize)]
struct Performance {
    #[serde(default)]
    label: String,
    #[serde(default)]
    artists: Vec<Person>,
}

#[derive(Deserialize)]
struct Person {
    #[serde(default)]
    name: String,
}

impl Genius {
    pub fn new(api: &str, token: &str, agent: &str) -> Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent(agent)
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|error| CoreError::Internal(format!("genius client: {error}")))?;
        Ok(Self {
            client,
            api: api.trim_end_matches('/').to_owned(),
            token: token.trim().to_owned(),
        })
    }

    async fn get<T: DeserializeOwned>(
        &self,
        path: &str,
        query: &[(&str, &str)],
    ) -> Result<Option<T>> {
        let response = self
            .client
            .get(format!("{}{path}", self.api))
            .bearer_auth(&self.token)
            .query(query)
            .send()
            .await
            .map_err(|error| CoreError::Unavailable(format!("Genius is unreachable: {error}")))?;
        match response.status() {
            status if status.is_success() => {}
            StatusCode::NOT_FOUND => return Ok(None),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                return Err(CoreError::Unavailable(
                    "Genius rejected MC_GENIUS_TOKEN".to_owned(),
                ))
            }
            status => {
                return Err(CoreError::Unavailable(format!("Genius answered {status}")));
            }
        }
        let body: Envelope<T> = response
            .json()
            .await
            .map_err(|error| CoreError::Unavailable(format!("Genius: {error}")))?;
        Ok(Some(body.response))
    }

    /// Credits of the song with this title by this artist, empty when
    /// Genius has no such song.
    pub async fn credits(
        &self,
        title: &str,
        artist: &str,
    ) -> Result<BTreeMap<String, Vec<String>>> {
        let artist = credits::primary(artist);
        let title = strip_extras(title);
        if artist.is_empty() || title.is_empty() {
            return Ok(BTreeMap::new());
        }
        let query = format!("{artist} {title}");
        let Some(found) = self
            .get::<SearchResponse>("/search", &[("q", query.as_str())])
            .await?
        else {
            return Ok(BTreeMap::new());
        };
        let Some(id) = pick_song(&found.hits, &title, &artist) else {
            return Ok(BTreeMap::new());
        };
        let Some(song) = self
            .get::<SongResponse>(&format!("/songs/{id}"), &[("text_format", "plain")])
            .await?
        else {
            return Ok(BTreeMap::new());
        };
        Ok(pick_credits(&song.song))
    }
}

fn pick_song(hits: &[Hit], title: &str, artist: &str) -> Option<u64> {
    let title = normalize(title);
    let artist = normalize(artist);
    hits.iter()
        .filter(|hit| hit.kind == "song")
        .map(|hit| &hit.result)
        .find(|song| {
            let by_artist = song
                .primary_artist
                .as_ref()
                .is_some_and(|primary| normalize(&primary.name) == artist)
                || credits::split(&song.artist_names)
                    .iter()
                    .any(|name| normalize(name) == artist);
            by_artist && normalize(&strip_extras(&song.title)) == title
        })
        .map(|song| song.id)
}

const SKIPPED_LABELS: [&str; 11] = [
    "executive",
    "master",
    "assistant",
    "video",
    "artwork",
    "a&r",
    "copyright",
    "publish",
    "label",
    "distribut",
    "photo",
];

/// Genius performance labels kept as credits, by the role they fill.
fn performance_role(label: &str) -> Option<&'static str> {
    let label = label.to_lowercase();
    if SKIPPED_LABELS.iter().any(|skip| label.contains(skip)) {
        return None;
    }
    if label.contains("remix") {
        Some("remixer")
    } else if label.contains("mix") {
        Some("mixer")
    } else if label.contains("arrang") {
        Some("arranger")
    } else if label.contains("engineer") || label.contains("recorded") {
        Some("engineer")
    } else if label.contains("produc") {
        Some("producer")
    } else {
        None
    }
}

/// Drops the note Genius adds to tell namesakes apart, as in "AM (Producer)".
fn plain_name(name: &str) -> &str {
    let name = name.trim();
    match name.strip_suffix(')').and_then(|rest| rest.rfind(" (")) {
        Some(cut) if cut > 0 => name[..cut].trim_end(),
        _ => name,
    }
}

fn pick_credits(song: &Song) -> BTreeMap<String, Vec<String>> {
    let mut credits: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut add = |role: &str, name: &str| {
        let name = plain_name(name);
        let names = credits.entry(role.to_owned()).or_default();
        if !name.is_empty() && !names.iter().any(|known| known.eq_ignore_ascii_case(name)) {
            names.push(name.to_owned());
        }
    };
    for person in &song.producer_artists {
        add("producer", &person.name);
    }
    for performance in &song.custom_performances {
        if let Some(role) = performance_role(&performance.label) {
            for person in &performance.artists {
                add(role, &person.name);
            }
        }
    }
    credits.retain(|_, names| !names.is_empty());
    credits
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEARCH: &str = r#"{"meta":{"status":200},"response":{"hits":[
        {"type":"song","result":{"id":1,"title":"Wrist (Remix)","artist_names":"Ken Carson","primary_artist":{"name":"Ken Carson"}}},
        {"type":"song","result":{"id":2,"title":"wrist","artist_names":"Someone Else","primary_artist":{"name":"Someone Else"}}},
        {"type":"song","result":{"id":3,"title":"Wrist (feat. Destroy Lonely)","artist_names":"Ken Carson (Ft. Destroy Lonely)","primary_artist":{"name":"Ken Carson"}}}
    ]}}"#;

    const SONG: &str = r#"{"meta":{"status":200},"response":{"song":{
        "producer_artists":[{"name":"F1lthy"},{"name":"Outtatown"},{"name":"f1lthy"},{"name":"AM (Producer)"}],
        "writer_artists":[{"name":"Ken Carson"}],
        "custom_performances":[
            {"label":"Mixing Engineer","artists":[{"name":"Mixer"}]},
            {"label":"Assistant Mixing Engineer","artists":[{"name":"Helper"}]},
            {"label":"Recording Engineer","artists":[{"name":"Engineer"}]},
            {"label":"Mastering Engineer","artists":[{"name":"Master"}]},
            {"label":"Executive Producer","artists":[{"name":"Boss"}]},
            {"label":"Co-Producer","artists":[{"name":"Outtatown"},{"name":"Co"}]},
            {"label":"Video Producer","artists":[{"name":"OX (Onex Collective)"}]},
            {"label":"A&R","artists":[{"name":"Someone"}]},
            {"label":"Label","artists":[{"name":"Opium"}]}
        ]}}}"#;

    #[test]
    fn picks_the_same_song_by_the_same_artist() {
        let found: Envelope<SearchResponse> = serde_json::from_str(SEARCH).unwrap();
        assert_eq!(
            pick_song(&found.response.hits, "wrist", "Ken Carson"),
            Some(3)
        );
        assert_eq!(pick_song(&found.response.hits, "truth", "Ken Carson"), None);
    }

    #[test]
    fn keeps_credit_roles() {
        let found: Envelope<SongResponse> = serde_json::from_str(SONG).unwrap();
        let credits = pick_credits(&found.response.song);
        assert_eq!(credits["producer"], ["F1lthy", "Outtatown", "AM", "Co"]);
        assert_eq!(credits["mixer"], ["Mixer"]);
        assert_eq!(credits["engineer"], ["Engineer"]);
        assert_eq!(credits.len(), 3);
    }
}
