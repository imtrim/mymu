//! Artist photos: Deezer first, then the Wikidata image of the artist
//! MusicBrainz links to. Only the artist name leaves the server.

use std::time::Duration;

use mc_core::{CoreError, Result};
use serde::Deserialize;
use tracing::debug;

use crate::musicbrainz::{normalize, MusicBrainz};

const PLACEHOLDERS: [&str; 4] = ["unknown artist", "various artists", "various", "va"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Photo {
    pub data: Vec<u8>,
    pub mime: String,
    pub source: &'static str,
    pub mbid: Option<String>,
}

pub struct Photos {
    client: reqwest::Client,
    deezer: String,
    wikidata: String,
    commons: String,
}

#[derive(Debug, Deserialize)]
struct DeezerSearch {
    #[serde(default)]
    data: Vec<DeezerArtist>,
}

#[derive(Debug, Deserialize)]
struct DeezerArtist {
    name: String,
    #[serde(default)]
    nb_fan: u64,
    picture_xl: Option<String>,
}

impl Photos {
    pub fn new(deezer: &str, wikidata: &str, commons: &str, agent: &str) -> Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent(agent)
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|error| CoreError::Internal(format!("photo client: {error}")))?;
        Ok(Self {
            client,
            deezer: deezer.trim_end_matches('/').to_owned(),
            wikidata: wikidata.trim_end_matches('/').to_owned(),
            commons: commons.trim_end_matches('/').to_owned(),
        })
    }

    pub async fn find(&self, musicbrainz: &MusicBrainz, name: &str) -> Result<Option<Photo>> {
        if !worth_looking(name) {
            return Ok(None);
        }
        let mut failure = None;
        match self.deezer(name).await {
            Ok(Some(photo)) => return Ok(Some(photo)),
            Ok(None) => {}
            Err(error) => {
                debug!(%error, "deezer artist lookup failed");
                failure = Some(error);
            }
        }
        match self.wikimedia(musicbrainz, name).await {
            Ok(found) if found.is_some() || failure.is_none() => Ok(found),
            Ok(_) => Err(failure.unwrap_or_else(|| CoreError::Unavailable("photo".into()))),
            Err(error) => Err(error),
        }
    }

    async fn deezer(&self, name: &str) -> Result<Option<Photo>> {
        let url = format!("{}/search/artist", self.deezer);
        let Some(bytes) = self.fetch(&url, &[("q", name), ("limit", "10")]).await? else {
            return Ok(None);
        };
        let found: DeezerSearch = serde_json::from_slice(&bytes)
            .map_err(|error| CoreError::Unavailable(format!("Deezer: {error}")))?;
        let Some(picture) = pick_deezer(&found.data, name) else {
            return Ok(None);
        };
        Ok(self.image(&picture, &[]).await?.map(|(data, mime)| Photo {
            data,
            mime,
            source: "deezer",
            mbid: None,
        }))
    }

    async fn wikimedia(&self, musicbrainz: &MusicBrainz, name: &str) -> Result<Option<Photo>> {
        let Some(found) = musicbrainz.artist_links(name).await? else {
            return Ok(None);
        };
        let Some(entity) = found.wikidata.as_deref() else {
            return Ok(None);
        };
        let url = format!("{}/wiki/Special:EntityData/{entity}.json", self.wikidata);
        let Some(bytes) = self.fetch(&url, &[]).await? else {
            return Ok(None);
        };
        let Some(file) = wikidata_image(&bytes, entity) else {
            return Ok(None);
        };
        let url = format!(
            "{}/wiki/Special:FilePath/{}",
            self.commons,
            file.replace(' ', "_")
        );
        Ok(self
            .image(&url, &[("width", "1000")])
            .await?
            .map(|(data, mime)| Photo {
                data,
                mime,
                source: "wikimedia",
                mbid: Some(found.mbid),
            }))
    }

    async fn image(&self, url: &str, query: &[(&str, &str)]) -> Result<Option<(Vec<u8>, String)>> {
        let Some(data) = self.fetch(url, query).await? else {
            return Ok(None);
        };
        Ok(image_type(&data).map(|mime| (data, mime.to_owned())))
    }

    async fn fetch(&self, url: &str, query: &[(&str, &str)]) -> Result<Option<Vec<u8>>> {
        let mut delay = Duration::from_secs(1);
        for attempt in 1..=3 {
            match self.client.get(url).query(query).send().await {
                Ok(response) if response.status().is_success() => {
                    let bytes = response
                        .bytes()
                        .await
                        .map_err(|error| CoreError::Unavailable(format!("{url}: {error}")))?;
                    return Ok(Some(bytes.to_vec()));
                }
                Ok(response) if response.status().is_client_error() && response.status() != 429 => {
                    return Ok(None);
                }
                Ok(response) if attempt == 3 => {
                    return Err(CoreError::Unavailable(format!(
                        "{url}: {}",
                        response.status()
                    )));
                }
                Err(error) if attempt == 3 => {
                    return Err(CoreError::Unavailable(format!("{url}: {error}")));
                }
                _ => {}
            }
            tokio::time::sleep(delay).await;
            delay *= 2;
        }
        Ok(None)
    }
}

fn image_type(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if data.starts_with(b"\x89PNG") {
        Some("image/png")
    } else if data.len() > 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

pub fn worth_looking(name: &str) -> bool {
    let name = normalize(name);
    !name.is_empty() && !PLACEHOLDERS.contains(&name.as_str())
}

/// The most followed artist whose name matches exactly and who has a real
/// picture; Deezer serves a blank placeholder under an empty image id.
fn pick_deezer(found: &[DeezerArtist], name: &str) -> Option<String> {
    let name = normalize(name);
    found
        .iter()
        .filter(|artist| normalize(&artist.name) == name)
        .filter_map(|artist| {
            let picture = artist.picture_xl.as_deref()?;
            (!picture.is_empty() && !picture.contains("/artist//"))
                .then_some((artist.nb_fan, picture))
        })
        .max_by_key(|(fans, _)| *fans)
        .map(|(_, picture)| picture.to_owned())
}

fn wikidata_image(bytes: &[u8], entity: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let entities = value.get("entities")?;
    let item = entities
        .get(entity)
        .or_else(|| entities.as_object()?.values().next())?;
    item.pointer("/claims/P18/0/mainsnak/datavalue/value")?
        .as_str()
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::extract::Query;
    use axum::routing::get;
    use axum::Router;
    use std::collections::HashMap;

    const JPEG: &[u8] = &[0xff, 0xd8, 0xff, 0xe0, 0, 16, b'J', b'F', b'I', b'F', 0];

    fn artist(name: &str, fans: u64, picture: &str) -> DeezerArtist {
        DeezerArtist {
            name: name.to_owned(),
            nb_fan: fans,
            picture_xl: Some(picture.to_owned()),
        }
    }

    #[test]
    fn picks_the_most_followed_exact_match() {
        let found = [
            artist("Ken Carson", 10, "https://img/artist/a/1000.jpg"),
            artist("Playboi Carti", 900, "https://img/artist/b/1000.jpg"),
            artist("KEN CARSON", 500, "https://img/artist/c/1000.jpg"),
            artist("Ken Carson", 9000, "https://img/artist//1000.jpg"),
        ];
        assert_eq!(
            pick_deezer(&found, "ken carson").as_deref(),
            Some("https://img/artist/c/1000.jpg")
        );
        assert_eq!(pick_deezer(&found, "Yeat"), None);
    }

    #[test]
    fn reads_the_wikidata_image() {
        let body = br#"{"entities":{"Q1":{"claims":{"P18":[{"mainsnak":{"datavalue":{"value":"Ken Carson 2023.jpg"}}}]}}}}"#;
        assert_eq!(
            wikidata_image(body, "Q1").as_deref(),
            Some("Ken Carson 2023.jpg")
        );
        assert_eq!(
            wikidata_image(br#"{"entities":{"Q1":{"claims":{}}}}"#, "Q1"),
            None
        );
    }

    #[test]
    fn skips_placeholder_names() {
        assert!(!worth_looking("Various Artists"));
        assert!(!worth_looking("  "));
        assert!(worth_looking("Ken Carson"));
    }

    #[tokio::test]
    async fn finds_on_deezer_then_falls_back_to_wikimedia() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let picture = format!("{base}/picture.jpg");
        let app = Router::new()
            .route(
                "/search/artist",
                get(move |Query(query): Query<HashMap<String, String>>| {
                    let picture = picture.clone();
                    async move {
                        if query.get("q").map(String::as_str) == Some("Ken Carson") {
                            format!(r#"{{"data":[{{"name":"Ken Carson","nb_fan":5,"picture_xl":"{picture}"}}]}}"#)
                        } else {
                            r#"{"data":[]}"#.to_owned()
                        }
                    }
                }),
            )
            .route("/picture.jpg", get(|| async { JPEG }))
            .route(
                "/ws/2/artist",
                get(|| async { r#"{"artists":[{"id":"mb-1","name":"Old Band","score":100}]}"# }),
            )
            .route(
                "/ws/2/artist/mb-1",
                get(|| async {
                    r#"{"relations":[{"type":"wikidata","url":{"resource":"https://www.wikidata.org/wiki/Q42"}}]}"#
                }),
            )
            .route(
                "/wiki/Special:EntityData/Q42.json",
                get(|| async {
                    r#"{"entities":{"Q42":{"claims":{"P18":[{"mainsnak":{"datavalue":{"value":"Old Band.jpg"}}}]}}}}"#
                }),
            )
            .route("/wiki/Special:FilePath/Old_Band.jpg", get(|| async { JPEG }));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let musicbrainz = MusicBrainz::new(&base, &base, "test").unwrap();
        let photos = Photos::new(&base, &base, &base, "test").unwrap();

        let photo = photos
            .find(&musicbrainz, "Ken Carson")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            (photo.source, photo.mime.as_str(), photo.data.as_slice()),
            ("deezer", "image/jpeg", JPEG)
        );

        let photo = photos
            .find(&musicbrainz, "Old Band")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(photo.source, "wikimedia");
        assert_eq!(photo.mbid.as_deref(), Some("mb-1"));

        assert!(photos
            .find(&musicbrainz, "Nobody Here")
            .await
            .unwrap()
            .is_none());
        assert!(photos
            .find(&musicbrainz, "Various Artists")
            .await
            .unwrap()
            .is_none());
    }
}
