// The design of a chat's build, as GET /api/build/design gives it, and what POST /api/build/design takes: the
// `BuildDesign` fields the window reads.
use serde::{Deserialize, Serialize};

// What a run says of its design: `at` changes with every change of it.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct RunDesign {
    pub path: Option<String>,
    pub at: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DesignStage {
    // The card with the three paths waits.
    Choose,
    Design,
    Spec,
    Build,
    Compare,
    Done,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BuildDesign {
    pub title: String,
    pub step: DesignStage,
    // "design", "picture" or "none"; none when the list of screens could not be read.
    pub path: Option<String>,
    pub reason: String,
    pub screens: Vec<DesignScreen>,
    // The version on show, which the next message changes.
    pub shown: Option<ScreenVersion>,
    // While the run is paused, those its last turn did not finish.
    #[serde(default)]
    pub drawing: Vec<ScreenVersion>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ScreenVersion {
    pub screen: String,
    pub version: u32,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct DesignScreen {
    pub id: String,
    pub name: String,
    // "desktop" or "phone".
    pub app: String,
    // "new", "layout" or "small".
    pub change: String,
    pub reference: Option<DesignReference>,
    // The build designs it; the others have no versions.
    pub designed: bool,
    pub versions: Vec<DesignVersion>,
    pub approved: Option<u32>,
    // Pinned and not sent yet.
    #[serde(default)]
    pub notes: Vec<VersionNotes>,
    // The file name of the reference's picture.
    pub picture: Option<String>,
    // Compare: built without an approved design.
    #[serde(default)]
    pub undesigned: bool,
    // None until the screen was compared, also while one that went back is built again.
    pub built: Option<BuiltScreen>,
    // Your answer is asked.
    #[serde(default)]
    pub waits: bool,
    #[serde(default)]
    pub accepted: bool,
    // Sent back, and not started yet because other screens wait.
    pub back: Option<SentBack>,
    // The screen from before the build, for a change without a design.
    #[serde(default, rename = "beforeBuild")]
    pub before_build: Vec<BeforePicture>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BuiltScreen {
    pub pictures: Vec<BuiltPicture>,
    pub differences: Vec<DesignDifference>,
    // Why pictures are missing.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BuiltPicture {
    pub state: String,
    // "light" or "dark".
    pub theme: String,
    pub file: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BeforePicture {
    pub theme: String,
    pub file: String,
}

// x and y are percent of the built picture.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct DesignDifference {
    pub state: String,
    pub x: f64,
    pub y: f64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SentBack {
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct DesignReference {
    pub name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct DesignVersion {
    pub version: u32,
    pub at: f64,
    pub summary: String,
    // The states that have a button.
    pub states: Vec<String>,
    pub file: String,
    // Why it cannot be shown or approved.
    pub problem: Option<String>,
}

// shared/board/sketch.ts CardSketch: a sketch that a card links, with its versions, oldest first.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct CardSketch {
    pub slug: String,
    pub screen: String,
    pub name: String,
    // "desktop" or "phone".
    pub app: String,
    pub versions: Vec<DesignVersion>,
    // The first session of the chat whose plan drew it.
    pub chat: Option<String>,
    pub drawing: Option<SketchDrawing>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DrawState {
    Drawing,
    Failed,
}

// The next version of a sketch while a chat draws it, or after that failed. `text` and `notes` are what was asked, and
// `waiting` what was asked since, for the version after it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SketchDrawing {
    pub state: DrawState,
    pub version: u32,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub notes: Vec<DesignNote>,
    pub waiting: Option<String>,
    pub why: Option<String>,
}

// shared/board/sketch.ts SketchAct, what POST /api/board/sketch takes beside the card. A change without text and notes
// tries again what failed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum SketchAct {
    Change {
        slug: String,
        screen: String,
        text: String,
        // The one on show, which the notes are pinned on.
        #[serde(skip_serializing_if = "Option::is_none")]
        version: Option<u32>,
        notes: Vec<DesignNote>,
    },
    Newest {
        slug: String,
        screen: String,
        version: u32,
    },
    Draw {
        text: String,
    },
}

// shared/board/sketch.ts LinkableSketch: a screen that a card can link. `title` is its design's, `version` and `at` are
// its newest version's.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct LinkableSketch {
    pub slug: String,
    pub screen: String,
    pub name: String,
    pub title: String,
    pub app: String,
    pub version: u32,
    pub at: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct VersionNotes {
    pub version: u32,
    pub notes: Vec<DesignNote>,
}

// A note on a spot: x and y are percent of the page, `under` the text there, `view` what is chosen in the page.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DesignNote {
    pub state: String,
    pub x: f64,
    pub y: f64,
    pub under: String,
    pub text: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub view: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum DesignAct {
    Path {
        path: &'static str,
    },
    Show {
        screen: String,
        version: u32,
    },
    // In place of the unsent notes of that version.
    Notes {
        screen: String,
        version: u32,
        notes: Vec<DesignNote>,
    },
    // A message about this version; the unsent notes go along.
    Send {
        screen: String,
        version: u32,
        text: String,
    },
    Approve {
        screen: String,
        version: u32,
    },
    // Compare: Looks right, and Send back with your note.
    Accept {
        screen: String,
    },
    Back {
        screen: String,
        text: String,
    },
}
