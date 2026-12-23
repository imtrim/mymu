use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use mc_core::{CoreError, Result, TagChanges};
use reqwest::StatusCode;
use serde::Deserialize;
use tokio::sync::Mutex;
use tracing::debug;

use crate::credits;

const SPACING: Duration = Duration::from_millis(1100);
const ATTEMPTS: u32 = 5;
const LENGTH_DRIFT_MS: i64 = 7000;
const MIN_SCORE: u32 = 80;
const UNKNOWN_ALBUM: &str = "Unknown Album";

pub struct MusicBrainz {
    client: reqwest::Client,
    api: String,
    covers: String,
    next: Mutex<Instant>,
    genres: Mutex<std::collections::HashMap<String, Vec<String>>>,
}

/// What the file already says about itself; only empty fields get filled.
#[derive(Clone, Debug, Default)]
pub struct Known {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<i32>,
    pub track_no: Option<u32>,
    pub duration_ms: Option<i64>,
    pub has_artwork: bool,
    pub genres: Vec<String>,
    pub has_credits: bool,
    pub library_albums: Vec<String>,
}

/// Which release a track should end up in when it appears on several.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Choice {
    /// The most recently released album or EP that has the track, even if
    /// the file already names an older one.
    #[default]
    Latest,
    /// Only fill empty fields, preferring albums already in the library.
    Keep,
}

impl Choice {
    pub fn parse(value: &str) -> Self {
        if value == "keep" {
            Self::Keep
        } else {
            Self::Latest
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Release {
    pub id: String,
    pub recording: String,
    pub group: Option<String>,
    pub album: String,
    pub album_artist: String,
    pub year: Option<i32>,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub titles: Vec<String>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ArtistLinks {
    pub mbid: String,
    pub wikidata: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct ArtistSearch {
    #[serde(default)]
    artists: Vec<ArtistHit>,
}

#[derive(Debug, Deserialize)]
struct ArtistHit {
    id: String,
    name: String,
    #[serde(default)]
    score: u32,
}

#[derive(Debug, Default, Deserialize)]
struct ArtistRelations {
    #[serde(default)]
    relations: Vec<Relation>,
}

#[derive(Debug, Deserialize)]
struct Relation {
    #[serde(rename = "type")]
    kind: String,
    url: Option<RelationUrl>,
    artist: Option<RelationArtist>,
    #[serde(default)]
    attributes: Vec<String>,
    #[serde(default, rename = "target-credit")]
    target_credit: String,
}

#[derive(Debug, Deserialize)]
struct RelationArtist {
    name: String,
}

#[derive(Debug, Deserialize)]
struct RelationUrl {
    resource: String,
}

#[derive(Debug, Default)]
pub struct Filled {
    pub changes: TagChanges,
    pub artwork: Option<Vec<u8>>,
}

impl MusicBrainz {
    pub fn new(api: &str, covers: &str, agent: &str) -> Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent(agent)
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|error| CoreError::Internal(format!("musicbrainz client: {error}")))?;
        Ok(Self {
            client,
            api: api.trim_end_matches('/').to_owned(),
            covers: covers.trim_end_matches('/').to_owned(),
            next: Mutex::new(Instant::now()),
            genres: Mutex::default(),
        })
    }

    async fn pace(&self) {
        let mut next = self.next.lock().await;
        let now = Instant::now();
        if *next > now {
            tokio::time::sleep(*next - now).await;
        }
        *next = Instant::now() + SPACING;
    }

    async fn get(&self, url: &str, query: &[(&str, &str)]) -> Result<Option<reqwest::Response>> {
        let mut delay = Duration::from_secs(2);
        for attempt in 1..=ATTEMPTS {
            self.pace().await;
            let response = self.client.get(url).query(query).send().await;
            match response {
                Ok(response) if response.status().is_success() => return Ok(Some(response)),
                Ok(response) if response.status() == StatusCode::NOT_FOUND => return Ok(None),
                Ok(response)
                    if attempt < ATTEMPTS
                        && matches!(response.status().as_u16(), 429 | 500 | 502 | 503 | 504) =>
                {
                    debug!(status = %response.status(), attempt, "musicbrainz busy, retrying");
                }
                Ok(response) => {
                    return Err(CoreError::Unavailable(format!(
                        "MusicBrainz answered {}",
                        response.status()
                    )));
                }
                Err(error) if attempt < ATTEMPTS => {
                    debug!(%error, attempt, "musicbrainz request failed")
                }
                Err(error) => {
                    return Err(CoreError::Unavailable(format!(
                        "MusicBrainz is unreachable: {error}"
                    )))
                }
            }
            tokio::time::sleep(delay).await;
            delay *= 2;
        }
        Err(CoreError::Unavailable("MusicBrainz is busy".to_owned()))
    }

    pub async fn find(&self, known: &Known, choice: Choice) -> Result<Option<Release>> {
        let artist = credits::primary(&known.artist);
        if artist.is_empty() || known.title.trim().is_empty() {
            return Ok(None);
        }
        let query = format!(
            "recording:\"{}\" AND artist:\"{}\"",
            escape(&strip_extras(&known.title)),
            escape(&artist)
        );
        let url = format!("{}/ws/2/recording", self.api);
        let Some(response) = self
            .get(&url, &[("query", &query), ("fmt", "json"), ("limit", "25")])
            .await?
        else {
            return Ok(None);
        };
        let found: Search = response
            .json()
            .await
            .map_err(|error| CoreError::Unavailable(format!("MusicBrainz: {error}")))?;
        Ok(choose(&found.recordings, known, &artist, choice))
    }

    /// The artist with exactly this name and the Wikidata item it links to.
    pub async fn artist_links(&self, name: &str) -> Result<Option<ArtistLinks>> {
        let query = format!("artist:\"{}\"", escape(name));
        let url = format!("{}/ws/2/artist", self.api);
        let Some(response) = self
            .get(&url, &[("query", &query), ("fmt", "json"), ("limit", "5")])
            .await?
        else {
            return Ok(None);
        };
        let found: ArtistSearch = response
            .json()
            .await
            .map_err(|error| CoreError::Unavailable(format!("MusicBrainz: {error}")))?;
        let wanted = normalize(name);
        let Some(hit) = found
            .artists
            .into_iter()
            .find(|hit| hit.score >= 90 && normalize(&hit.name) == wanted)
        else {
            return Ok(None);
        };
        let url = format!("{}/ws/2/artist/{}", self.api, hit.id);
        let Some(response) = self
            .get(&url, &[("inc", "url-rels"), ("fmt", "json")])
            .await?
        else {
            return Ok(None);
        };
        let links: ArtistRelations = response
            .json()
            .await
            .map_err(|error| CoreError::Unavailable(format!("MusicBrainz: {error}")))?;
        let wikidata = links
            .relations
            .into_iter()
            .filter(|relation| relation.kind == "wikidata")
            .filter_map(|relation| relation.url)
            .find_map(|url| {
                let entity = url.resource.rsplit('/').next()?.to_owned();
                (entity.len() > 1
                    && entity.starts_with('Q')
                    && entity[1..].bytes().all(|byte| byte.is_ascii_digit()))
                .then_some(entity)
            });
        Ok(Some(ArtistLinks {
            mbid: hit.id,
            wikidata,
        }))
    }

    pub async fn cover(&self, release: &Release) -> Option<Vec<u8>> {
        let mut places = vec![format!("{}/release/{}/front-500", self.covers, release.id)];
        if let Some(group) = &release.group {
            places.push(format!("{}/release-group/{group}/front-500", self.covers));
        }
        for url in places {
            match self.get(&url, &[]).await {
                Ok(Some(response)) => match response.bytes().await {
                    Ok(bytes) if !bytes.is_empty() => return Some(bytes.to_vec()),
                    _ => {}
                },
                Ok(None) => {}
                Err(error) => {
                    debug!(%error, "cover art lookup failed");
                    return None;
                }
            }
        }
        None
    }

    /// Looks the track up and returns the tags to write: the empty ones,
    /// or with `Choice::Latest` also an older album the track appears on.
    pub async fn fill(&self, known: &Known, choice: Choice) -> Result<Option<Filled>> {
        if !needs_lookup(known, choice) {
            return Ok(None);
        }
        let Some(release) = self.find(known, choice).await? else {
            return Ok(None);
        };
        let moved = choice == Choice::Latest && moves(known, &release);
        let mut changes = if moved {
            replace(known, &release)
        } else {
            missing(known, &release)
        };
        let same_album = changes.album.is_some()
            || album_of(known).is_some_and(|album| normalize(album) == normalize(&release.album));
        let artwork = if same_album && (moved || !known.has_artwork) {
            self.cover(&release).await
        } else {
            None
        };
        if genres_missing(known) {
            if let Some(group) = &release.group {
                match self.genres(group).await {
                    Ok(found) if !found.is_empty() => changes.genres = Some(found),
                    Ok(_) => {}
                    Err(error) => debug!(%error, "genre lookup failed"),
                }
            }
        }
        if !known.has_credits && !release.recording.is_empty() {
            match self.credits(&release.recording).await {
                Ok(found) if !found.is_empty() => changes.credits = Some(found),
                Ok(_) => {}
                Err(error) => debug!(%error, "credit lookup failed"),
            }
        }
        if changes.is_empty() && artwork.is_none() {
            return Ok(None);
        }
        Ok(Some(Filled { changes, artwork }))
    }

    /// Producers, mixers and other people credited on the recording.
    pub async fn credits(&self, recording: &str) -> Result<BTreeMap<String, Vec<String>>> {
        let url = format!("{}/ws/2/recording/{recording}", self.api);
        let Some(response) = self
            .get(&url, &[("inc", "artist-rels"), ("fmt", "json")])
            .await?
        else {
            return Ok(BTreeMap::new());
        };
        let found: ArtistRelations = response
            .json()
            .await
            .map_err(|error| CoreError::Unavailable(format!("MusicBrainz: {error}")))?;
        Ok(pick_credits(&found.relations))
    }

    /// Genres of the release group, or of its first artist when the group
    /// has none yet; cached because a whole album asks for the same group.
    pub async fn genres(&self, group: &str) -> Result<Vec<String>> {
        if let Some(found) = self.genres.lock().await.get(group) {
            return Ok(found.clone());
        }
        let url = format!("{}/ws/2/release-group/{group}", self.api);
        let found = match self
            .get(&url, &[("inc", "genres+artist-credits"), ("fmt", "json")])
            .await?
        {
            Some(response) => {
                let details: GroupGenres = response
                    .json()
                    .await
                    .map_err(|error| CoreError::Unavailable(format!("MusicBrainz: {error}")))?;
                pick_genres(&details)
            }
            None => Vec::new(),
        };
        let mut cache = self.genres.lock().await;
        if cache.len() >= 500 {
            cache.clear();
        }
        cache.insert(group.to_owned(), found.clone());
        Ok(found)
    }
}

const JUNK_GENRES: [&str; 8] = [
    "music", "other", "others", "unknown", "genre", "misc", "none", "various",
];
const GENRE_ACRONYMS: [&str; 6] = ["edm", "idm", "ebm", "r&b", "uk", "us"];
const MAX_GENRES: usize = 3;

/// True when the file has no genre worth keeping, such as an empty one or
/// a placeholder like "Music" that some stores write.
pub fn genres_missing(known: &Known) -> bool {
    known.genres.iter().all(|genre| junk_genre(genre))
}

/// Empty or a placeholder such as "Music" that stores write instead of a genre.
pub fn junk_genre(genre: &str) -> bool {
    let genre = normalize(genre);
    genre.is_empty() || JUNK_GENRES.contains(&genre.as_str())
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "kebab-case")]
struct GroupGenres {
    genres: Vec<Genre>,
    artist_credit: Vec<GenreCredit>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct GenreCredit {
    artist: GenreArtist,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct GenreArtist {
    genres: Vec<Genre>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Genre {
    name: String,
    count: i64,
}

fn pick_genres(details: &GroupGenres) -> Vec<String> {
    let source = if details.genres.iter().any(|genre| genre.count > 0) {
        &details.genres
    } else {
        match details.artist_credit.first() {
            Some(credit) => &credit.artist.genres,
            None => return Vec::new(),
        }
    };
    let mut ranked: Vec<&Genre> = source
        .iter()
        .filter(|genre| genre.count > 0 && !genre.name.trim().is_empty())
        .collect();
    ranked.sort_by(|left, right| {
        right
            .count
            .cmp(&left.count)
            .then(left.name.cmp(&right.name))
    });
    ranked
        .into_iter()
        .take(MAX_GENRES)
        .map(|genre| genre_name(&genre.name))
        .collect()
}

fn genre_name(name: &str) -> String {
    name.trim()
        .split(' ')
        .map(|word| {
            word.split('-')
                .map(|part| {
                    if GENRE_ACRONYMS.contains(&part) {
                        part.to_uppercase()
                    } else {
                        let mut chars = part.chars();
                        chars.next().map_or_else(String::new, |first| {
                            first.to_uppercase().chain(chars).collect()
                        })
                    }
                })
                .collect::<Vec<_>>()
                .join("-")
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// MusicBrainz relation types kept as credits, by the role they fill.
fn credit_role(relation: &Relation) -> Option<&'static str> {
    match relation.kind.as_str() {
        "producer"
            if !relation
                .attributes
                .iter()
                .any(|attribute| attribute == "executive") =>
        {
            Some("producer")
        }
        "mix" => Some("mixer"),
        "engineer" | "recording" => Some("engineer"),
        "arranger" => Some("arranger"),
        "remixer" => Some("remixer"),
        _ => None,
    }
}

fn pick_credits(relations: &[Relation]) -> BTreeMap<String, Vec<String>> {
    let mut credits: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for relation in relations {
        let (Some(role), Some(artist)) = (credit_role(relation), &relation.artist) else {
            continue;
        };
        let name = if relation.target_credit.trim().is_empty() {
            artist.name.trim()
        } else {
            relation.target_credit.trim()
        };
        let names = credits.entry(role.to_owned()).or_default();
        if !name.is_empty() && !names.iter().any(|known| known.eq_ignore_ascii_case(name)) {
            names.push(name.to_owned());
        }
    }
    credits
}

pub fn needs_lookup(known: &Known, choice: Choice) -> bool {
    choice == Choice::Latest
        || album_of(known).is_none()
        || known.year.is_none()
        || known.track_no.is_none()
        || !known.has_artwork
        || genres_missing(known)
}

fn album_of(known: &Known) -> Option<&str> {
    known
        .album
        .as_deref()
        .map(str::trim)
        .filter(|album| !album.is_empty() && *album != UNKNOWN_ALBUM)
}

/// True when the file names another release of the same recording, so the
/// track should move to the chosen one.
fn moves(known: &Known, release: &Release) -> bool {
    album_of(known).is_some_and(|album| {
        let album = normalize(album);
        album != normalize(&release.album) && release.titles.contains(&album)
    })
}

fn replace(known: &Known, release: &Release) -> TagChanges {
    let mut changes = missing(
        &Known {
            album: None,
            ..known.clone()
        },
        release,
    );
    changes.year = release.year;
    changes.track_no = release.track_no;
    changes.disc_no = release.disc_no.filter(|disc| *disc > 1);
    changes
}

pub fn missing(known: &Known, release: &Release) -> TagChanges {
    let mut changes = TagChanges::default();
    let fits = match album_of(known) {
        None => {
            changes.album = Some(release.album.clone());
            true
        }
        Some(album) => normalize(album) == normalize(&release.album),
    };
    if !fits {
        return changes;
    }
    if known
        .album_artist
        .as_deref()
        .is_none_or(|artist| artist.trim().is_empty())
    {
        changes.album_artist = Some(release.album_artist.clone());
    }
    if known.year.is_none() {
        changes.year = release.year;
    }
    if known.track_no.is_none() {
        changes.track_no = release.track_no;
        changes.disc_no = release.disc_no.filter(|disc| *disc > 1);
    }
    changes
}

#[derive(Debug, Default, Deserialize)]
struct Search {
    #[serde(default)]
    recordings: Vec<Recording>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "kebab-case")]
struct Recording {
    id: String,
    score: u32,
    title: String,
    length: Option<i64>,
    artist_credit: Vec<Credit>,
    releases: Vec<ReleaseEntry>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "kebab-case")]
struct Credit {
    name: String,
    joinphrase: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "kebab-case")]
struct ReleaseEntry {
    id: String,
    title: String,
    status: Option<String>,
    date: Option<String>,
    artist_credit: Vec<Credit>,
    release_group: Group,
    media: Vec<Medium>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "kebab-case")]
struct Group {
    id: Option<String>,
    primary_type: Option<String>,
    secondary_types: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "kebab-case")]
struct Medium {
    position: Option<u32>,
    track_offset: Option<u32>,
}

fn credit_text(credits: &[Credit]) -> String {
    credits
        .iter()
        .map(|credit| format!("{}{}", credit.name, credit.joinphrase))
        .collect::<String>()
        .trim()
        .to_owned()
}

struct Candidate<'a> {
    recording: &'a Recording,
    entry: &'a ReleaseEntry,
}

impl Candidate<'_> {
    fn kind(&self) -> u8 {
        match self.entry.release_group.primary_type.as_deref() {
            Some("Album") => 0,
            Some("EP") => 1,
            Some("Single") => 2,
            _ => 3,
        }
    }

    fn plain(&self) -> bool {
        self.entry.release_group.secondary_types.is_empty()
    }

    fn date(&self) -> Option<&str> {
        self.entry.date.as_deref().filter(|date| !date.is_empty())
    }

    fn release(&self, titles: Vec<String>) -> Release {
        let medium = self.entry.media.first();
        let album_artist = credit_text(&self.entry.artist_credit);
        let album_artist = if album_artist.is_empty() {
            self.recording
                .artist_credit
                .first()
                .map(|credit| credit.name.clone())
                .unwrap_or_default()
        } else {
            album_artist
        };
        Release {
            id: self.entry.id.clone(),
            recording: self.recording.id.clone(),
            group: self.entry.release_group.id.clone(),
            album: self.entry.title.trim().to_owned(),
            album_artist,
            year: self
                .date()
                .and_then(|date| date.get(..4))
                .and_then(|year| year.parse().ok()),
            track_no: medium
                .and_then(|medium| medium.track_offset)
                .map(|offset| offset + 1),
            disc_no: medium.and_then(|medium| medium.position),
            titles,
        }
    }
}

fn choose(
    recordings: &[Recording],
    known: &Known,
    artist: &str,
    choice: Choice,
) -> Option<Release> {
    let title = normalize(&strip_extras(&known.title));
    let artist = normalize(artist);
    let mut candidates = Vec::new();
    for recording in recordings {
        let close = recording.score >= MIN_SCORE
            && normalize(&strip_extras(&recording.title)) == title
            && normalize(&credit_text(&recording.artist_credit)).contains(&artist)
            && match (recording.length, known.duration_ms) {
                (Some(length), Some(duration)) => (length - duration).abs() <= LENGTH_DRIFT_MS,
                _ => true,
            };
        if !close {
            continue;
        }
        for entry in &recording.releases {
            let official = entry
                .status
                .as_deref()
                .is_none_or(|status| status == "Official");
            if official && !entry.title.trim().is_empty() {
                candidates.push(Candidate { recording, entry });
            }
        }
    }
    let mut titles: Vec<String> = candidates
        .iter()
        .map(|candidate| normalize(&candidate.entry.title))
        .collect();
    titles.sort();
    titles.dedup();

    if choice == Choice::Latest {
        if let Some(latest) = latest(&candidates) {
            return Some(latest.release(titles));
        }
    }

    let owned: Vec<String> = known
        .library_albums
        .iter()
        .map(|album| normalize(album))
        .collect();
    let current = album_of(known).map(normalize);
    let rank = |candidate: &Candidate| {
        let name = normalize(&candidate.entry.title);
        let mine = if current.as_deref() == Some(name.as_str()) {
            0
        } else if owned.contains(&name) {
            1
        } else {
            2
        };
        let date = candidate.date().map(str::to_owned);
        (
            mine,
            u8::from(!candidate.plain()),
            candidate.kind(),
            date.is_none(),
            date,
        )
    };
    candidates
        .iter()
        .min_by_key(|candidate| rank(candidate))
        .map(|candidate| candidate.release(titles))
}

/// The album whose first edition came out last, so a deluxe or expanded
/// reissue wins over the original; EPs only when no album has the track.
/// Within it the earliest edition, so track numbers follow the original.
fn latest<'a>(candidates: &'a [Candidate<'a>]) -> Option<&'a Candidate<'a>> {
    let plain: Vec<&Candidate> = candidates
        .iter()
        .filter(|candidate| candidate.plain() && candidate.kind() <= 1)
        .collect();
    let kind = plain.iter().map(|candidate| candidate.kind()).min()?;
    let albums: Vec<&Candidate> = plain
        .into_iter()
        .filter(|candidate| candidate.kind() == kind)
        .collect();
    let title = |candidate: &Candidate| normalize(&candidate.entry.title);
    let first = |name: &str| {
        albums
            .iter()
            .filter(|candidate| title(candidate) == name)
            .filter_map(|candidate| candidate.date())
            .min()
            .map(str::to_owned)
    };
    let newest = albums
        .iter()
        .map(|candidate| title(candidate))
        .max_by_key(|name| first(name))?;
    albums
        .into_iter()
        .filter(|candidate| title(candidate) == newest)
        .min_by_key(|candidate| {
            (
                candidate.date().is_none(),
                candidate.date().map(str::to_owned),
            )
        })
}

fn escape(text: &str) -> String {
    text.replace('\\', "\\\\").replace('"', "\\\"")
}

pub fn strip_extras(title: &str) -> String {
    let lower = title.to_lowercase();
    let cut = ["(feat", "[feat", " feat.", " ft.", "(with ", "(prod"]
        .iter()
        .filter_map(|marker| lower.find(marker))
        .min()
        .unwrap_or(title.len());
    title[..cut].trim().to_owned()
}

pub fn normalize(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .map(|symbol| {
            if symbol.is_alphanumeric() {
                symbol
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::{Path, Query};
    use axum::http::{header, StatusCode};
    use axum::response::IntoResponse;
    use axum::routing::get;
    use axum::Router;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Arc;

    const SEARCH: &str = include_str!("fixtures/musicbrainz-truth.json");

    fn known(title: &str, artist: &str) -> Known {
        Known {
            title: title.to_owned(),
            artist: artist.to_owned(),
            duration_ms: Some(146_500),
            ..Known::default()
        }
    }

    fn recordings() -> Vec<Recording> {
        serde_json::from_str::<Search>(SEARCH).unwrap().recordings
    }

    #[test]
    fn keeps_credit_roles() {
        let relations: ArtistRelations = serde_json::from_str(
            r#"{"relations": [
                {"type": "producer", "attributes": [], "target-credit": "", "artist": {"name": "F1lthy"}},
                {"type": "producer", "attributes": ["co"], "target-credit": "Outtatown", "artist": {"name": "Outta Town"}},
                {"type": "producer", "attributes": ["executive"], "artist": {"name": "Boss"}},
                {"type": "mix", "artist": {"name": "Mixer"}},
                {"type": "recording", "artist": {"name": "Engineer"}},
                {"type": "instrument", "attributes": ["guitar"], "artist": {"name": "Guitarist"}},
                {"type": "wikidata", "url": {"resource": "https://www.wikidata.org/wiki/Q1"}}
            ]}"#,
        )
        .unwrap();
        let credits = pick_credits(&relations.relations);
        assert_eq!(credits["producer"], ["F1lthy", "Outtatown"]);
        assert_eq!(credits["mixer"], ["Mixer"]);
        assert_eq!(credits["engineer"], ["Engineer"]);
        assert_eq!(credits.len(), 3);
    }

    #[test]
    fn picks_the_original_album_and_track_number() {
        let release = choose(
            &recordings(),
            &known("truth", "Ken Carson"),
            "Ken Carson",
            Choice::Keep,
        )
        .unwrap();
        assert_eq!(release.album, "xperiment");
        assert_eq!(release.album_artist, "Ken Carson");
        assert_eq!(release.year, Some(2026));
        assert_eq!(release.track_no, Some(7));
        assert_eq!(release.disc_no, Some(1));
    }

    #[test]
    fn prefers_an_album_already_in_the_library() {
        let mut track = known("truth (feat. Someone)", "Ken Carson, Young Thug");
        track.library_albums = vec!["XPERIMENT - Cartunez".to_owned()];
        let release = choose(&recordings(), &track, "Ken Carson", Choice::Keep).unwrap();
        assert_eq!(release.album, "xperiment - cartunez");
        assert_eq!(release.track_no, Some(7));
    }

    #[test]
    fn rejects_other_songs_and_lengths() {
        assert!(choose(
            &recordings(),
            &known("lie", "Ken Carson"),
            "Ken Carson",
            Choice::Latest
        )
        .is_none());
        assert!(choose(
            &recordings(),
            &known("truth", "Other"),
            "Other",
            Choice::Latest
        )
        .is_none());
        let mut long = known("truth", "Ken Carson");
        long.duration_ms = Some(300_000);
        assert!(choose(&recordings(), &long, "Ken Carson", Choice::Latest).is_none());
    }

    #[test]
    fn latest_takes_the_newest_album_by_first_release() {
        let release = choose(
            &recordings(),
            &known("truth", "Ken Carson"),
            "Ken Carson",
            Choice::Latest,
        )
        .unwrap();
        assert_eq!(release.album, "xperiment - cartunez");
        assert_eq!((release.year, release.track_no), (Some(2026), Some(7)));
        assert_eq!(release.titles, ["xperiment", "xperiment cartunez"]);

        let old = Known {
            genres: vec!["Hip Hop".into()],
            album: Some("xperiment".into()),
            album_artist: Some("Ken Carson".into()),
            year: Some(2026),
            track_no: Some(3),
            has_artwork: true,
            ..known("truth", "Ken Carson")
        };
        assert!(moves(&old, &release));
        let changes = replace(&old, &release);
        assert_eq!(changes.album.as_deref(), Some("xperiment - cartunez"));
        assert_eq!(
            (changes.year, changes.track_no, changes.disc_no),
            (Some(2026), Some(7), None)
        );
        assert_eq!(changes.album_artist, None);

        let custom = Known {
            album: Some("My Mix".into()),
            ..old.clone()
        };
        assert!(!moves(&custom, &release));
        let current = Known {
            album: Some("XPERIMENT - cartunez".into()),
            ..old
        };
        assert!(!moves(&current, &release));
        assert!(needs_lookup(&current, Choice::Latest));
        assert!(!needs_lookup(&current, Choice::Keep));
    }

    #[test]
    fn fills_only_empty_fields() {
        let release = choose(
            &recordings(),
            &known("truth", "Ken Carson"),
            "Ken Carson",
            Choice::Keep,
        )
        .unwrap();
        let empty = missing(
            &Known {
                album: Some("Unknown Album".into()),
                ..known("truth", "Ken Carson")
            },
            &release,
        );
        assert_eq!(empty.album.as_deref(), Some("xperiment"));
        assert_eq!(empty.album_artist.as_deref(), Some("Ken Carson"));
        assert_eq!(
            (empty.year, empty.track_no, empty.disc_no),
            (Some(2026), Some(7), None)
        );

        let tagged = Known {
            album: Some("xperiment".into()),
            year: Some(2025),
            ..known("truth", "Ken Carson")
        };
        let changes = missing(&tagged, &release);
        assert_eq!(
            (changes.album, changes.year, changes.track_no),
            (None, None, Some(7))
        );

        let other = Known {
            album: Some("Something else".into()),
            ..known("truth", "Ken Carson")
        };
        assert!(missing(&other, &release).is_empty());
    }

    #[test]
    fn names_and_ranks_genres() {
        assert_eq!(genre_name("hip hop"), "Hip Hop");
        assert_eq!(genre_name("r&b"), "R&B");
        assert_eq!(genre_name("lo-fi edm"), "Lo-Fi EDM");
        let details: GroupGenres = serde_json::from_str(
            r#"{"genres":[{"name":"jazz","count":2},{"name":"bebop","count":5}],
                "artist-credit":[{"artist":{"genres":[{"name":"rock","count":9}]}}]}"#,
        )
        .unwrap();
        assert_eq!(pick_genres(&details), ["Bebop", "Jazz"]);
        let empty = Known::default();
        assert!(genres_missing(&empty));
        assert!(genres_missing(&Known {
            genres: vec!["Music".into()],
            ..Known::default()
        }));
        assert!(!genres_missing(&Known {
            genres: vec!["Rock".into()],
            ..Known::default()
        }));
    }

    #[test]
    fn normalizes_titles() {
        assert_eq!(normalize("Xperiment — Cartunez!"), "xperiment cartunez");
        assert_eq!(strip_extras("drug kit (feat. Young Thug)"), "drug kit");
        assert_eq!(escape(r#"a "b" \c"#), r#"a \"b\" \\c"#);
    }

    #[tokio::test]
    async fn retries_busy_answers_and_fetches_cover() {
        let calls = Arc::new(AtomicU32::new(0));
        let counter = calls.clone();
        let app = Router::new()
            .route(
                "/ws/2/recording",
                get(move |Query(query): Query<HashMap<String, String>>| {
                    let counter = counter.clone();
                    async move {
                        assert_eq!(
                            query["query"],
                            r#"recording:"truth" AND artist:"Ken Carson""#
                        );
                        if counter.fetch_add(1, Ordering::SeqCst) == 0 {
                            return (StatusCode::SERVICE_UNAVAILABLE, "busy").into_response();
                        }
                        ([(header::CONTENT_TYPE, "application/json")], SEARCH).into_response()
                    }
                }),
            )
            .route(
                "/release/{id}/front-500",
                get(|Path(id): Path<String>| async move {
                    assert!(!id.is_empty());
                    StatusCode::NOT_FOUND
                }),
            )
            .route(
                "/release-group/{id}/front-500",
                get(|| async { b"group".to_vec() }),
            )
            .route(
                "/ws/2/release-group/{id}",
                get(|| async {
                    r#"{"genres":[],"artist-credit":[{"artist":{"genres":[
                        {"name":"cloud rap","count":1},{"name":"hip hop","count":3},
                        {"name":"rage","count":2},{"name":"trap","count":1},{"name":"pop","count":0}]}}]}"#
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let client = MusicBrainz::new(&base, &base, "mymu-test/0").unwrap();
        let mut track = known("truth", "Ken Carson");
        track.album = Some("Unknown Album".into());
        let filled = client.fill(&track, Choice::Keep).await.unwrap().unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert_eq!(filled.changes.album.as_deref(), Some("xperiment"));
        assert_eq!(filled.artwork.as_deref(), Some(b"group".as_slice()));
        assert_eq!(
            filled.changes.genres,
            Some(vec!["Hip Hop".into(), "Rage".into(), "Cloud Rap".into()])
        );

        track.genres = vec!["Music".into()];
        track.has_artwork = true;
        track.album = Some("xperiment".into());
        track.year = Some(2026);
        track.track_no = Some(7);
        let filled = client.fill(&track, Choice::Keep).await.unwrap().unwrap();
        assert_eq!(filled.changes.genres.map(|genres| genres.len()), Some(3));
        assert!(filled.changes.album.is_none());

        track.genres = vec!["Hip Hop".into()];
        track.has_artwork = true;
        track.album = Some("xperiment".into());
        track.year = Some(2026);
        track.track_no = Some(7);
        assert!(client.fill(&track, Choice::Keep).await.unwrap().is_none());
    }

    #[tokio::test]
    #[ignore = "needs the internet"]
    async fn finds_a_real_recording() {
        let client = MusicBrainz::new(
            "https://musicbrainz.org",
            "https://coverartarchive.org",
            "mymu-test/0.1 ( self-hosted music server )",
        )
        .unwrap();
        let mut track = known("Never Gonna Give You Up", "Rick Astley");
        track.duration_ms = Some(213_000);
        let release = client.find(&track, Choice::Latest).await.unwrap().unwrap();
        assert!(release.year.is_some_and(|year| year >= 1987), "{release:?}");
        assert!(release.track_no.is_some(), "{release:?}");
        assert!(client.cover(&release).await.is_some());
    }
}
