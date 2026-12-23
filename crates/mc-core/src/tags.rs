use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct TagChanges {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub year: Option<i32>,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub genres: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub lookup: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub clear: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credits: Option<BTreeMap<String, Vec<String>>>,
}

pub const CREDIT_ROLES: [&str; 5] = ["producer", "mixer", "engineer", "arranger", "remixer"];

pub const CLEARABLE_TAGS: [&str; 7] = [
    "genre",
    "album",
    "album_artist",
    "year",
    "track",
    "cover",
    "lyrics",
];

impl TagChanges {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.title.is_none()
            && self.artist.is_none()
            && self.album_artist.is_none()
            && self.album.is_none()
            && self.year.is_none()
            && self.track_no.is_none()
            && self.disc_no.is_none()
            && self.genres.is_none()
            && self.clear.is_empty()
            && self.credits.is_none()
    }
}
