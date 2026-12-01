//! The saved meeting: `meeting.json` in the recording folder.
//!
//! Speakers are kept by id. `you` is the microphone; the call's voices are
//! `p1`, `p2`, ... in the order they first speak, or `others` when the call
//! track could not be split into voices. A name the user gives a speaker is
//! stored on the speaker, so it survives the notes being written again.

use serde::{Deserialize, Serialize};

/// The file name in the recording folder.
pub const FILE: &str = "meeting.json";
/// The notes as Markdown, next to it, for anyone opening the folder.
pub const NOTES_FILE: &str = "meeting-notes.md";
/// Bumped when the shape of `meeting.json` changes.
pub const VERSION: u32 = 1;

pub const YOU: &str = "you";
pub const OTHERS: &str = "others";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Speaker {
    pub id: String,
    /// The name the user gave, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// A name heard in the meeting ("I'm Priya"), offered but never applied
    /// by itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggested_name: Option<String>,
    /// True for the microphone.
    #[serde(default)]
    pub is_self: bool,
}

impl Speaker {
    pub fn new(id: impl Into<String>) -> Self {
        let id = id.into();
        Self {
            is_self: id == YOU,
            id,
            name: None,
            suggested_name: None,
        }
    }

    /// The name shown and given to the model: the user's name for it, else
    /// "You", "Others" or "Person n".
    pub fn label(&self) -> String {
        if let Some(name) = self
            .name
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty())
        {
            return name.to_string();
        }
        match self.id.as_str() {
            YOU => "You".into(),
            OTHERS => "Others".into(),
            id => match id.strip_prefix('p').and_then(|n| n.parse::<u32>().ok()) {
                Some(n) => format!("Person {n}"),
                None => id.to_string(),
            },
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Utterance {
    pub start_ms: u64,
    pub end_ms: u64,
    pub speaker: String,
    pub text: String,
}

/// A line of the notes and the transcript lines it came from.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    /// The line's index among the notes' list items and paragraphs
    /// ([`crate::notes::Parsed::lines`]).
    pub line: usize,
    pub start_ms: u64,
    pub end_ms: u64,
    /// The first and last utterance (inclusive) the line came from.
    pub first: usize,
    pub last: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    pub task: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due: Option<String>,
    #[serde(default)]
    pub done: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notes {
    /// The notes as the model wrote them (after checks), Markdown.
    pub markdown: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default)]
    pub decisions: Vec<String>,
    #[serde(default)]
    pub action_items: Vec<ActionItem>,
    #[serde(default)]
    pub sources: Vec<Source>,
    /// "Ollama (localhost)" and the like: where the transcript was sent.
    pub written_by: String,
    pub written_at_ms: u64,
}

/// Where the notes stand.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum NotesState {
    /// No notes yet; the transcript is there.
    #[default]
    None,
    Writing,
    Ready,
    /// Why there are no notes, in words the user can act on.
    Failed {
        message: String,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meeting {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The app the call was in, when Clipy knows it ("Zoom").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    pub duration_ms: u64,
    pub speakers: Vec<Speaker>,
    pub utterances: Vec<Utterance>,
    /// Microphone lines left out because they were the call's own audio
    /// heard through the speakers.
    #[serde(default)]
    pub echo_dropped: usize,
    /// True when the call track was split into voices on this computer.
    #[serde(default)]
    pub voices_split: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Notes>,
    #[serde(default)]
    pub notes_state: NotesState,
}

impl Meeting {
    pub fn speaker(&self, id: &str) -> Option<&Speaker> {
        self.speakers.iter().find(|s| s.id == id)
    }

    /// The speaker's label, or the id when the speaker is unknown.
    pub fn label(&self, id: &str) -> String {
        self.speaker(id)
            .map(Speaker::label)
            .unwrap_or_else(|| id.to_string())
    }

    /// Names a speaker. An empty name clears it. Returns false for an unknown
    /// id.
    pub fn rename(&mut self, id: &str, name: &str) -> bool {
        let name = name.trim();
        match self.speakers.iter_mut().find(|s| s.id == id) {
            Some(speaker) => {
                speaker.name = (!name.is_empty()).then(|| name.chars().take(80).collect());
                true
            }
            None => false,
        }
    }

    /// Names a speaker, and changes the label the notes already use for them
    /// ("Person 2") to the new one wherever it stands as a whole name.
    /// Returns false for an unknown id.
    pub fn rename_everywhere(&mut self, id: &str, name: &str) -> bool {
        let before = self.label(id);
        if !self.rename(id, name) {
            return false;
        }
        let after = self.label(id);
        if before == after {
            return true;
        }
        if let Some(notes) = self.notes.as_mut() {
            notes.markdown = replace_name(&notes.markdown, &before, &after);
            for d in &mut notes.decisions {
                *d = replace_name(d, &before, &after);
            }
            for a in &mut notes.action_items {
                if a.owner.as_deref() == Some(before.as_str()) {
                    a.owner = Some(after.clone());
                }
                a.task = replace_name(&a.task, &before, &after);
            }
        }
        true
    }

    /// Ticks or unticks the `index`th action item, in the list and in the
    /// notes' Markdown. Returns false when there is no such item.
    pub fn set_action_done(&mut self, index: usize, done: bool) -> bool {
        let Some(notes) = self.notes.as_mut() else {
            return false;
        };
        let Some(item) = notes.action_items.get_mut(index) else {
            return false;
        };
        item.done = done;
        // The index-th checkbox line under the action items heading.
        let mut in_actions = false;
        let mut seen = 0usize;
        let mut lines: Vec<String> = notes.markdown.lines().map(str::to_string).collect();
        for line in &mut lines {
            let trimmed = line.trim_start();
            if let Some(heading) = trimmed.strip_prefix("## ") {
                let h = heading.to_lowercase();
                in_actions = h.contains("action") || h.contains("next step") || h.contains("to-do");
                continue;
            }
            if !in_actions {
                continue;
            }
            let indent = line.len() - trimmed.len();
            for marker in ["- [ ] ", "- [x] ", "- [X] ", "* [ ] ", "* [x] ", "* [X] "] {
                if let Some(rest) = trimmed.strip_prefix(marker) {
                    if seen == index {
                        let bullet = &marker[..2];
                        let check = if done { "[x]" } else { "[ ]" };
                        *line = format!("{}{bullet}{check} {rest}", &line[..indent]);
                    }
                    seen += 1;
                    break;
                }
            }
        }
        notes.markdown = lines.join("\n");
        true
    }

    pub fn from_json(bytes: &[u8]) -> Result<Self, serde_json::Error> {
        serde_json::from_slice(bytes)
    }

    pub fn to_json(&self) -> Vec<u8> {
        serde_json::to_vec_pretty(self).expect("a meeting always serializes")
    }
}

/// `before` replaced by `after` where it stands as a whole name (not inside
/// a longer word: "Person 1" is not part of "Person 10").
fn replace_name(text: &str, before: &str, after: &str) -> String {
    if before.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(before) {
        let prev = rest[..at].chars().next_back();
        let next = rest[at + before.len()..].chars().next();
        let whole =
            !prev.is_some_and(char::is_alphanumeric) && !next.is_some_and(char::is_alphanumeric);
        out.push_str(&rest[..at]);
        out.push_str(if whole { after } else { before });
        rest = &rest[at + before.len()..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_notes() -> Meeting {
        Meeting {
            version: VERSION,
            title: None,
            app: None,
            duration_ms: 0,
            speakers: vec![Speaker::new("you"), Speaker::new("p1"), Speaker::new("p10")],
            utterances: vec![],
            echo_dropped: 0,
            voices_split: true,
            notes: Some(Notes {
                markdown: "## Decisions\n- Person 1 owns launch.\n\n## Action items\n- [ ] **Person 1**: Ship it\n- [ ] **Person 10**: Review with Person 1\n".into(),
                title: None,
                decisions: vec!["Person 1 owns launch.".into()],
                action_items: vec![
                    ActionItem { owner: Some("Person 1".into()), task: "Ship it".into(), due: None, done: false },
                    ActionItem { owner: Some("Person 10".into()), task: "Review with Person 1".into(), due: None, done: false },
                ],
                sources: vec![],
                written_by: "test".into(),
                written_at_ms: 0,
            }),
            notes_state: NotesState::Ready,
        }
    }

    #[test]
    fn renaming_updates_the_notes_but_not_a_longer_name() {
        let mut m = with_notes();
        assert!(m.rename_everywhere("p1", "Maya"));
        let notes = m.notes.as_ref().unwrap();
        assert_eq!(notes.markdown, "## Decisions\n- Maya owns launch.\n\n## Action items\n- [ ] **Maya**: Ship it\n- [ ] **Person 10**: Review with Maya\n");
        assert_eq!(notes.decisions, ["Maya owns launch."]);
        assert_eq!(notes.action_items[0].owner.as_deref(), Some("Maya"));
        assert_eq!(notes.action_items[1].owner.as_deref(), Some("Person 10"));
        assert!(!m.rename_everywhere("p9", "X"));
    }

    #[test]
    fn ticking_an_action_item_updates_the_markdown() {
        let mut m = with_notes();
        assert!(m.set_action_done(1, true));
        let notes = m.notes.as_ref().unwrap();
        assert!(notes.action_items[1].done);
        assert!(notes.markdown.contains("- [x] **Person 10**"));
        assert!(notes.markdown.contains("- [ ] **Person 1**: Ship it"));
        assert!(!m.set_action_done(5, true));
    }

    #[test]
    fn labels_fall_back_to_you_others_and_person_n() {
        assert_eq!(Speaker::new("you").label(), "You");
        assert_eq!(Speaker::new("others").label(), "Others");
        assert_eq!(Speaker::new("p3").label(), "Person 3");
        let mut named = Speaker::new("p1");
        named.name = Some("  Priya ".into());
        assert_eq!(named.label(), "Priya");
        named.name = Some("   ".into());
        assert_eq!(named.label(), "Person 1");
    }

    #[test]
    fn rename_sets_and_clears() {
        let mut m = Meeting {
            version: VERSION,
            title: None,
            app: None,
            duration_ms: 0,
            speakers: vec![Speaker::new("you"), Speaker::new("p1")],
            utterances: vec![],
            echo_dropped: 0,
            voices_split: true,
            notes: None,
            notes_state: NotesState::None,
        };
        assert!(m.rename("p1", "Ben"));
        assert_eq!(m.label("p1"), "Ben");
        assert!(m.rename("p1", ""));
        assert_eq!(m.label("p1"), "Person 1");
        assert!(!m.rename("p9", "X"));
        let back = Meeting::from_json(&m.to_json()).unwrap();
        assert_eq!(back, m);
    }

    #[test]
    fn notes_state_round_trips_with_a_tag() {
        let s = NotesState::Failed {
            message: "No model provider".into(),
        };
        let json = serde_json::to_string(&s).unwrap();
        assert_eq!(json, r#"{"state":"failed","message":"No model provider"}"#);
        assert_eq!(serde_json::from_str::<NotesState>(&json).unwrap(), s);
    }
}
