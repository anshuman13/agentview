// Voice input for the composer: Apple's Speech framework on the microphone, on the Mac itself when the language allows.
use std::time::Duration;

#[derive(Debug)]
pub enum Heard {
    // The words of the current stretch; `ended` when a pause closed it.
    Text { text: String, ended: bool },
    Failed(String),
    Done,
}

// Joins the stretches heard: after a pause the recognizer starts over with new words, or repeats all of them.
#[derive(Default)]
pub struct Words {
    before: String,
    ended: String,
    said: String,
    // How many of the said words `before` already holds.
    held: usize,
}

impl Words {
    pub fn after(before: &str) -> Self {
        Self {
            before: before.to_owned(),
            ..Self::default()
        }
    }

    // The text was edited by hand: what is said from now on goes after it.
    pub fn edited(&mut self, text: &str) {
        text.clone_into(&mut self.before);
        self.held = self.said.split_whitespace().count();
    }

    // The composer's text once `text` is heard.
    pub fn hear(&mut self, text: &str, ended: bool) -> String {
        let said = if text.is_empty() || text.starts_with(&self.ended) {
            if text.is_empty() {
                self.ended.clone()
            } else {
                text.to_owned()
            }
        } else {
            join(&self.ended, text)
        };
        if ended {
            self.ended.clone_from(&said);
        }
        let text = join(&self.before, after_words(&said, self.held));
        self.said = said;
        text
    }
}

fn after_words(text: &str, n: usize) -> &str {
    (0..n).fold(text.trim_start(), |rest, _| {
        rest.split_once(char::is_whitespace)
            .map_or("", |(_, rest)| rest.trim_start())
    })
}

// macOS ends recognition by itself, after silence for one, and voice then starts it again. One that keeps ending at once
// is broken.
#[derive(Default)]
pub struct Restarts(u8);

impl Restarts {
    pub fn again(&mut self, lasted: Duration) -> bool {
        self.0 = if lasted < Duration::from_secs(1) { self.0 + 1 } else { 0 };
        self.0 < 3
    }
}

fn join(a: &str, b: &str) -> String {
    let gap = if a.is_empty() || b.is_empty() || a.ends_with(char::is_whitespace) {
        ""
    } else {
        " "
    };
    format!("{a}{gap}{b}")
}

// What the line under the box says when macOS refuses, by the settings pane that allows it again.
pub fn allowed(granted: bool, pane: &str) -> Result<(), String> {
    if granted {
        Ok(())
    } else {
        Err(format!("Allow AgentView in System Settings > {pane}"))
    }
}

#[cfg(target_os = "macos")]
pub use mac::{Listening, ask};

#[cfg(target_os = "macos")]
mod mac {
    use std::ptr::NonNull;

    use async_channel::Sender;
    use block2::RcBlock;
    use objc2::AnyThread;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, Bool};
    use objc2_avf_audio::{AVAudioApplication, AVAudioEngine, AVAudioPCMBuffer, AVAudioTime};
    use objc2_foundation::{NSBundle, NSError, NSLocale, NSString};
    use objc2_speech::{
        SFSpeechAudioBufferRecognitionRequest, SFSpeechRecognitionResult, SFSpeechRecognitionTask, SFSpeechRecognizer,
        SFSpeechRecognizerAuthorizationStatus,
    };

    use super::{Heard, allowed};

    // Asks for speech recognition, then the microphone; macOS prompts the first time. macOS kills an app that asks without the usage text,
    // which only the installed bundle has.
    pub async fn ask() -> Result<(), String> {
        let key = NSString::from_str("NSSpeechRecognitionUsageDescription");
        if NSBundle::mainBundle().objectForInfoDictionaryKey(&key).is_none() {
            return Err("Voice input needs the installed app".into());
        }
        let (tx, rx) = async_channel::bounded(1);
        let answer = RcBlock::new(move |status: SFSpeechRecognizerAuthorizationStatus| {
            let _ = tx.try_send(status == SFSpeechRecognizerAuthorizationStatus::Authorized);
        });
        unsafe { SFSpeechRecognizer::requestAuthorization(&answer) };
        drop(answer);
        allowed(rx.recv().await.unwrap_or(false), "Speech Recognition")?;
        // A refused microphone still starts and records silence. macOS 13 has no such class and asks at the start.
        if AnyClass::get(c"AVAudioApplication").is_none() {
            return Ok(());
        }
        let (tx, rx) = async_channel::bounded(1);
        let answer = RcBlock::new(move |granted: Bool| {
            let _ = tx.try_send(granted.as_bool());
        });
        unsafe { AVAudioApplication::requestRecordPermissionWithCompletionHandler(&answer) };
        drop(answer);
        allowed(rx.recv().await.unwrap_or(false), "Microphone")
    }

    pub struct Listening {
        engine: Retained<AVAudioEngine>,
        request: Retained<SFSpeechAudioBufferRecognitionRequest>,
        task: Retained<SFSpeechRecognitionTask>,
        _recognizer: Retained<SFSpeechRecognizer>,
        on: bool,
    }

    impl Listening {
        // Starts the microphone; macOS asks for it the first time. What it hears goes to `tx`.
        pub fn start(tx: Sender<Heard>) -> Result<Self, String> {
            unsafe {
                let recognizer = SFSpeechRecognizer::init(SFSpeechRecognizer::alloc())
                    .or_else(|| {
                        let en = NSLocale::localeWithLocaleIdentifier(&NSString::from_str("en-US"));
                        SFSpeechRecognizer::initWithLocale(SFSpeechRecognizer::alloc(), &en)
                    })
                    .filter(|r| r.isAvailable())
                    .ok_or("Speech recognition is not available now")?;
                let engine = AVAudioEngine::new();
                let input = engine.inputNode();
                let format = input.outputFormatForBus(0);
                // A tap on a missing microphone throws.
                if format.sampleRate() <= 0. || format.channelCount() == 0 {
                    return Err("No microphone found".into());
                }
                let request = SFSpeechAudioBufferRecognitionRequest::new();
                request.setShouldReportPartialResults(true);
                request.setAddsPunctuation(true);
                request.setRequiresOnDeviceRecognition(recognizer.supportsOnDeviceRecognition());
                let sink = request.clone();
                let tap = RcBlock::new(move |buf: NonNull<AVAudioPCMBuffer>, _: NonNull<AVAudioTime>| {
                    sink.appendAudioPCMBuffer(buf.as_ref());
                });
                input.installTapOnBus_bufferSize_format_block(0, 4096, Some(&format), RcBlock::as_ptr(&tap));
                if let Err(e) = engine.startAndReturnError() {
                    input.removeTapOnBus(0);
                    return Err(format!("The microphone did not start: {}", e.localizedDescription()));
                }
                let heard = RcBlock::new(move |result: *mut SFSpeechRecognitionResult, error: *mut NSError| {
                    if let Some(r) = result.as_ref() {
                        let done = r.isFinal();
                        let _ = tx.try_send(Heard::Text {
                            text: r.bestTranscription().formattedString().to_string(),
                            ended: done || r.speechRecognitionMetadata().is_some(),
                        });
                        if done {
                            let _ = tx.try_send(Heard::Done);
                        }
                    } else if let Some(e) = error.as_ref() {
                        let _ = tx.try_send(Heard::Failed(e.localizedDescription().to_string()));
                    }
                });
                let task = recognizer.recognitionTaskWithRequest_resultHandler(&request, &heard);
                Ok(Self {
                    engine,
                    request,
                    task,
                    _recognizer: recognizer,
                    on: true,
                })
            }
        }

        // Turns the microphone off; the last words still arrive, then `Done`.
        pub fn finish(&mut self) {
            if std::mem::take(&mut self.on) {
                unsafe {
                    self.engine.inputNode().removeTapOnBus(0);
                    self.engine.stop();
                    self.request.endAudio();
                }
            }
        }

        pub fn on(&self) -> bool {
            self.on
        }
    }

    impl Drop for Listening {
        fn drop(&mut self) {
            self.finish();
            unsafe { self.task.cancel() };
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub struct Listening;

#[cfg(not(target_os = "macos"))]
pub async fn ask() -> Result<(), String> {
    Err("Voice input needs a Mac".into())
}

#[cfg(not(target_os = "macos"))]
impl Listening {
    pub fn start(_: async_channel::Sender<Heard>) -> Result<Self, String> {
        Err("Voice input needs a Mac".into())
    }
    pub fn finish(&mut self) {}
    pub fn on(&self) -> bool {
        false
    }
}
