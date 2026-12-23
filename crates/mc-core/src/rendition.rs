use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Preset {
    pub id: &'static str,
    pub label: &'static str,
    pub bitrate_kbps: u32,
    pub extension: &'static str,
    pub content_type: &'static str,
    pub codec: &'static str,
    pub muxer: &'static str,
}

pub const PRESETS: [Preset; 3] = [
    Preset {
        id: "mp3-320",
        label: "MP3 320",
        bitrate_kbps: 320,
        extension: "mp3",
        content_type: "audio/mpeg",
        codec: "libmp3lame",
        muxer: "mp3",
    },
    Preset {
        id: "mp3-192",
        label: "MP3 192",
        bitrate_kbps: 192,
        extension: "mp3",
        content_type: "audio/mpeg",
        codec: "libmp3lame",
        muxer: "mp3",
    },
    Preset {
        id: "mp3-128",
        label: "MP3 128",
        bitrate_kbps: 128,
        extension: "mp3",
        content_type: "audio/mpeg",
        codec: "libmp3lame",
        muxer: "mp3",
    },
];

impl Preset {
    #[must_use]
    pub fn find(id: &str) -> Option<Self> {
        PRESETS.iter().copied().find(|preset| preset.id == id)
    }

    #[must_use]
    pub fn for_max_bitrate(maximum_kbps: u32) -> Self {
        PRESETS
            .iter()
            .copied()
            .find(|preset| preset.bitrate_kbps <= maximum_kbps)
            .unwrap_or(PRESETS[PRESETS.len() - 1])
    }

    #[must_use]
    pub fn file_name(&self) -> String {
        format!("{}.{}", self.id, self.extension)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TranscodeMode {
    #[default]
    OnDemand,
    OnUpload,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_presets() {
        assert_eq!(Preset::find("mp3-128").unwrap().bitrate_kbps, 128);
        assert!(Preset::find("flac").is_none());
    }

    #[test]
    fn picks_highest_preset_under_limit() {
        assert_eq!(Preset::for_max_bitrate(256).id, "mp3-192");
        assert_eq!(Preset::for_max_bitrate(320).id, "mp3-320");
        assert_eq!(Preset::for_max_bitrate(64).id, "mp3-128");
    }

    #[test]
    fn parses_mode() {
        let mode: TranscodeMode = serde_json::from_str("\"on_upload\"").unwrap();
        assert_eq!(mode, TranscodeMode::OnUpload);
    }
}
