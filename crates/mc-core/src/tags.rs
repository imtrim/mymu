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
    /// Tags to remove from the file before anything else is written, by
    /// the names in [`CLEARABLE_TAGS`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub clear: Vec<String>,
    /// Credited people by role from [`CREDIT_ROLES`]; the roles named here
    /// replace what the file has, and a role with no names is removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credits: Option<BTreeMap<String, Vec<String>>>,
}

/// Roles kept besides the performers, each stored in its own tag.
pub const CREDIT_ROLES: [&str; 5] = ["producer", "mixer", "engineer", "arranger", "remixer"];

/// Tags an upload may ask to wipe so the lookup fills them afresh. Title
/// and artist stay: the lookup needs them to find the track.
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
