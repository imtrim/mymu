use std::io::Cursor;
use std::path::Path;

use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFile, TaggedFileExt};
use lofty::picture::{Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::items::Timestamp;
use lofty::tag::{Accessor, ItemKey, Tag};
use mc_core::{CoreError, Result, TagChanges};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default)]
pub struct MediaMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub year: Option<i32>,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub genres: Vec<String>,
    /// `(role, name)` pairs from the credit tags, see `mc_core::CREDIT_ROLES`.
    pub credits: Vec<(String, String)>,
    pub lyrics: Option<String>,
    pub duration_ms: Option<i64>,
    pub bitrate: Option<u32>,
    pub sample_rate: Option<u32>,
    pub format: Option<String>,
    pub artwork: Option<ArtworkData>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ArtworkData {
    pub hash: String,
    pub mime: String,
    pub data: Vec<u8>,
}

pub trait MediaParser: Send + Sync {
    fn parse(&self, data: &[u8]) -> Result<MediaMetadata>;

    fn parse_path(&self, path: &Path) -> Result<MediaMetadata> {
        let data = std::fs::read(path)
            .map_err(|error| CoreError::Validation(format!("read audio file: {error}")))?;
        self.parse(&data)
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct LoftyParser;

impl MediaParser for LoftyParser {
    fn parse(&self, data: &[u8]) -> Result<MediaMetadata> {
        let cursor = Cursor::new(data);
        let tagged = Probe::new(cursor)
            .guess_file_type()
            .map_err(|error| CoreError::Validation(format!("unsupported audio: {error}")))?
            .read()
            .map_err(|error| CoreError::Validation(format!("unsupported audio: {error}")))?;

        Ok(metadata_from_tagged(tagged))
    }

    fn parse_path(&self, path: &Path) -> Result<MediaMetadata> {
        let tagged = lofty::read_from_path(path)
            .map_err(|error| CoreError::Validation(format!("unsupported audio: {error}")))?;
        Ok(metadata_from_tagged(tagged))
    }
}

fn metadata_from_tagged(tagged: TaggedFile) -> MediaMetadata {
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
    let properties = tagged.properties();

    let title = tag
        .and_then(|tag| tag.title())
        .map(|value| value.into_owned())
        .filter(|value| !value.trim().is_empty());
    let artist = tag
        .and_then(|tag| tag.artist())
        .map(|value| value.into_owned())
        .filter(|value| !value.trim().is_empty());
    let album_artist = tag
        .and_then(|tag| tag.get_string(ItemKey::AlbumArtist))
        .map(str::to_owned)
        .filter(|value| !value.trim().is_empty());
    let album = tag
        .and_then(|tag| tag.album())
        .map(|value| value.into_owned())
        .filter(|value| !value.trim().is_empty());
    let year = tag
        .and_then(|tag| tag.date())
        .map(|date| i32::from(date.year));
    let track_no = tag.and_then(|tag| tag.track());
    let disc_no = tag.and_then(|tag| tag.disk());

    let mut genres = tag
        .map(|tag| {
            tag.get_strings(ItemKey::Genre)
                .flat_map(split_genres)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    genres.sort_by_key(|genre| genre.to_lowercase());
    genres.dedup_by(|left, right| left.to_lowercase() == right.to_lowercase());

    let mut credits = Vec::new();
    if let Some(tag) = tag {
        for role in mc_core::CREDIT_ROLES {
            let Some(key) = credit_key(role) else {
                continue;
            };
            for name in tag.get_strings(key).flat_map(split_genres) {
                if !credits.iter().any(|(known, other): &(String, String)| {
                    known == role && other.eq_ignore_ascii_case(&name)
                }) {
                    credits.push((role.to_owned(), name));
                }
            }
        }
    }

    let lyrics = tag
        .and_then(|tag| tag.get_string(ItemKey::Lyrics))
        .map(str::to_owned)
        .filter(|value| !value.trim().is_empty());

    let artwork = tag.and_then(|tag| {
        let picture = tag
            .pictures()
            .iter()
            .find(|picture| picture.pic_type() == PictureType::CoverFront)
            .or_else(|| tag.pictures().first())?;

        Some(ArtworkData {
            hash: blake3::hash(picture.data()).to_hex().to_string(),
            mime: picture
                .mime_type()
                .map_or("application/octet-stream", |mime| mime.as_str())
                .to_owned(),
            data: picture.data().to_vec(),
        })
    });

    MediaMetadata {
        title,
        artist,
        album_artist,
        album,
        year,
        track_no,
        disc_no,
        genres,
        credits,
        lyrics,
        duration_ms: Some(duration_ms(properties.duration())),
        bitrate: properties.audio_bitrate(),
        sample_rate: properties.sample_rate(),
        format: Some(format!("{:?}", tagged.file_type()).to_lowercase()),
        artwork,
    }
}

fn duration_ms(duration: std::time::Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

pub fn write_tags_to_path(path: &Path, changes: &TagChanges, artwork: Option<&[u8]>) -> Result<()> {
    let mut tagged = lofty::read_from_path(path)
        .map_err(|error| CoreError::Validation(format!("read audio tags: {error}")))?;

    apply_changes(&mut tagged, changes, artwork)?;

    tagged
        .save_to_path(path, WriteOptions::default())
        .map_err(|error| {
            CoreError::Unavailable(format!("write audio tags {}: {error}", path.display()))
        })
}

pub fn write_tags_to_bytes(
    data: Vec<u8>,
    changes: &TagChanges,
    artwork: Option<&[u8]>,
) -> Result<Vec<u8>> {
    let mut cursor = Cursor::new(data);
    let mut tagged = Probe::new(&mut cursor)
        .guess_file_type()
        .map_err(|error| CoreError::Validation(format!("read audio tags: {error}")))?
        .read()
        .map_err(|error| CoreError::Validation(format!("read audio tags: {error}")))?;

    apply_changes(&mut tagged, changes, artwork)?;

    tagged
        .save_to(&mut cursor, WriteOptions::default())
        .map_err(|error| CoreError::Unavailable(format!("write audio tags: {error}")))?;

    Ok(cursor.into_inner())
}

fn apply_changes(
    tagged: &mut TaggedFile,
    changes: &TagChanges,
    artwork: Option<&[u8]>,
) -> Result<()> {
    if !changes.clear.is_empty() {
        let types: Vec<_> = tagged.tags().iter().map(Tag::tag_type).collect();
        for tag_type in types {
            if let Some(tag) = tagged.tag_mut(tag_type) {
                clear_tags(tag, &changes.clear);
            }
        }
    }

    if tagged.primary_tag().is_none() && tagged.first_tag().is_none() {
        let tag_type = tagged.primary_tag_type();
        tagged.insert_tag(Tag::new(tag_type));
    }

    let tag = if let Some(tag) = tagged.primary_tag_mut() {
        tag
    } else if let Some(tag) = tagged.first_tag_mut() {
        tag
    } else {
        return Err(CoreError::Validation(
            "audio file has no writable tag".to_owned(),
        ));
    };

    if let Some(title) = &changes.title {
        tag.set_title(title.clone());
    }

    if let Some(artist) = &changes.artist {
        tag.set_artist(artist.clone());
    }

    if let Some(album_artist) = &changes.album_artist {
        tag.insert_text(ItemKey::AlbumArtist, album_artist.clone());
    }

    if let Some(album) = &changes.album {
        tag.set_album(album.clone());
    }

    if let Some(year) = changes.year {
        if year > 0 {
            tag.set_date(Timestamp {
                year: u16::try_from(year).unwrap_or(0),
                ..Timestamp::default()
            });
        } else {
            tag.remove_date();
        }
    }

    if let Some(track_no) = changes.track_no {
        if track_no > 0 {
            tag.set_track(track_no);
        } else {
            tag.remove_track();
        }
    }

    if let Some(disc_no) = changes.disc_no {
        if disc_no > 0 {
            tag.set_disk(disc_no);
        } else {
            tag.remove_disk();
        }
    }

    if let Some(genres) = &changes.genres {
        let value = genres.join("; ");
        if value.is_empty() {
            tag.remove_genre();
        } else {
            tag.set_genre(value);
        }
    }

    if let Some(credits) = &changes.credits {
        for (role, names) in credits {
            let Some(key) = credit_key(role) else {
                continue;
            };
            tag.remove_key(key);
            let names: Vec<&str> = names
                .iter()
                .map(|name| name.trim())
                .filter(|name| !name.is_empty())
                .collect();
            if !names.is_empty() {
                tag.insert_text(key, names.join("; "));
            }
        }
    }

    if let Some(artwork) = artwork {
        let mut picture =
            Picture::from_reader(&mut Cursor::new(artwork.to_vec())).unwrap_or_else(|_| {
                Picture::unchecked(artwork.to_vec())
                    .pic_type(PictureType::CoverFront)
                    .build()
            });
        picture.set_pic_type(PictureType::CoverFront);

        if tag.pictures().is_empty() {
            tag.push_picture(picture);
        } else {
            tag.set_picture(0, picture);
        }
    }

    Ok(())
}

/// The tag that holds a credit role; ID3v2 keeps them all in TIPL.
fn credit_key(role: &str) -> Option<ItemKey> {
    Some(match role {
        "producer" => ItemKey::Producer,
        "mixer" => ItemKey::MixEngineer,
        "engineer" => ItemKey::Engineer,
        "arranger" => ItemKey::Arranger,
        "remixer" => ItemKey::Remixer,
        _ => return None,
    })
}

/// Removes the named tags; see `mc_core::CLEARABLE_TAGS`.
fn clear_tags(tag: &mut Tag, names: &[String]) {
    for name in names {
        match name.as_str() {
            "genre" => tag.remove_genre(),
            "album" => tag.remove_album(),
            "album_artist" => tag.remove_key(ItemKey::AlbumArtist),
            "year" => {
                tag.remove_date();
                tag.remove_key(ItemKey::Year);
                tag.remove_key(ItemKey::RecordingDate);
                tag.remove_key(ItemKey::ReleaseDate);
                tag.remove_key(ItemKey::OriginalReleaseDate);
            }
            "track" => {
                tag.remove_track();
                tag.remove_track_total();
                tag.remove_disk();
                tag.remove_disk_total();
            }
            "cover" => {
                while !tag.pictures().is_empty() {
                    tag.remove_picture(0);
                }
            }
            "lyrics" => tag.remove_key(ItemKey::Lyrics),
            _ => {}
        }
    }
}

/// One genre tag often holds several: "Hip Hop; Rage" from taggers like
/// ours or beets, or NUL-separated ID3v2.4 values. Slashes stay, because
/// store genres such as "Hip-Hop/Rap" name a single genre.
fn split_genres(value: &str) -> impl Iterator<Item = String> + '_ {
    value
        .split([';', '\0'])
        .map(str::trim)
        .filter(|genre| !genre.is_empty())
        .map(str::to_owned)
}

#[cfg(test)]
mod write_tests {
    use super::{write_tags_to_bytes, LoftyParser, MediaParser, TagChanges};

    #[test]
    fn writes_tags_to_bytes() {
        let data = include_bytes!("fixtures/sample.mp3").to_vec();
        let changes = TagChanges {
            title: Some("Rewritten Song".to_owned()),
            artist: Some("Rewritten Artist".to_owned()),
            album_artist: Some("Rewritten Album Artist".to_owned()),
            album: Some("Rewritten Album".to_owned()),
            year: Some(2030),
            track_no: Some(7),
            disc_no: Some(2),
            genres: Some(vec!["Jazz".to_owned(), "Fusion".to_owned()]),
            lookup: false,
            clear: Vec::new(),
            credits: Some(
                [
                    (
                        "producer".to_owned(),
                        vec!["F1lthy".to_owned(), "Outtatown".to_owned()],
                    ),
                    ("mixer".to_owned(), vec!["Some Mixer".to_owned()]),
                ]
                .into(),
            ),
        };

        let updated = write_tags_to_bytes(data, &changes, None).unwrap();
        let metadata = LoftyParser.parse(&updated).unwrap();

        assert_eq!(metadata.title.as_deref(), Some("Rewritten Song"));
        assert_eq!(metadata.artist.as_deref(), Some("Rewritten Artist"));
        assert_eq!(
            metadata.album_artist.as_deref(),
            Some("Rewritten Album Artist")
        );
        assert_eq!(metadata.album.as_deref(), Some("Rewritten Album"));
        assert_eq!(metadata.year, Some(2030));
        assert_eq!(metadata.track_no, Some(7));
        assert_eq!(metadata.disc_no, Some(2));
        assert_eq!(metadata.genres, ["Fusion", "Jazz"]);
        let credit = |role: &str, name: &str| (role.to_owned(), name.to_owned());
        assert_eq!(
            metadata.credits,
            [
                credit("producer", "F1lthy"),
                credit("producer", "Outtatown"),
                credit("mixer", "Some Mixer"),
            ]
        );
    }

    #[test]
    fn clears_chosen_tags() {
        let data = include_bytes!("fixtures/sample.mp3").to_vec();
        let filled = TagChanges {
            album: Some("Some Album".to_owned()),
            year: Some(2001),
            track_no: Some(4),
            genres: Some(vec!["Wrong Genre".to_owned()]),
            ..TagChanges::default()
        };
        let data = write_tags_to_bytes(data, &filled, None).unwrap();
        let clear = TagChanges {
            clear: vec!["genre".to_owned(), "year".to_owned(), "track".to_owned()],
            ..TagChanges::default()
        };
        let data = write_tags_to_bytes(data, &clear, None).unwrap();
        let metadata = LoftyParser.parse(&data).unwrap();
        assert!(metadata.genres.is_empty());
        assert_eq!(metadata.year, None);
        assert_eq!(metadata.track_no, None);
        assert_eq!(metadata.album.as_deref(), Some("Some Album"));
    }

    #[test]
    fn splits_genre_lists() {
        let genres: Vec<String> = super::split_genres("Hip Hop; Rage;; Cloud Rap\0Trap").collect();
        assert_eq!(genres, ["Hip Hop", "Rage", "Cloud Rap", "Trap"]);
        assert_eq!(
            super::split_genres("Hip-Hop/Rap").collect::<Vec<_>>(),
            ["Hip-Hop/Rap"]
        );
    }
}

#[cfg(test)]
mod tests {
    use super::{LoftyParser, MediaParser};

    #[test]
    fn rejects_unknown_data() {
        assert!(LoftyParser.parse(b"not audio").is_err());
    }

    #[test]
    fn reads_tags_and_embedded_artwork() {
        let metadata = LoftyParser
            .parse(include_bytes!("fixtures/sample.mp3"))
            .unwrap();

        assert_eq!(metadata.title.as_deref(), Some("Test Song"));
        assert_eq!(metadata.artist.as_deref(), Some("Test Artist"));
        assert_eq!(metadata.album_artist.as_deref(), Some("Test Artist"));
        assert_eq!(metadata.album.as_deref(), Some("Test Album"));
        assert_eq!(metadata.year, Some(2024));
        assert_eq!(metadata.track_no, Some(1));
        assert_eq!(metadata.genres, vec!["Rock".to_owned()]);
        assert_eq!(metadata.format.as_deref(), Some("mpeg"));
        assert!(metadata.duration_ms.unwrap() >= 900);

        let artwork = metadata.artwork.unwrap();
        assert_eq!(artwork.mime, "image/png");
        assert!(!artwork.data.is_empty());
        assert_eq!(artwork.hash.len(), 64);
    }
}
