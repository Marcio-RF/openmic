//! Carries out the effects of the session, and brings back each one that
//! promises to come back: with its result, or with a failure if it panics or if
//! Windows gives no thread for it. One that is stuck does not come back in time,
//! and then the session goes on without it.
//!
//! No message here may have what the user said.

use std::{
    sync::{
        Arc, Mutex, MutexGuard, PoisonError, Weak,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    time::Duration,
};

use crate::{
    cause::Cause,
    gesture::Gesture,
    insertion::{self, Attempt, CopyError, Desktop, Origin, Outcome, Refusal, Window},
    log_file::{self, Line},
    observation::{self, Corrected, Observed},
    recorder::{self, Audio, Audios},
    session::{
        DONE_TIME, DictatedText, Effect, Id, NOTICE_TIME, Session, Sound, Step, Wait, WidgetState,
    },
    threads::{self, ThreadName},
};

/// What a Ditado needs from the app and from Windows.
///
/// Only the methods that say so run with the session locked, and those must not
/// wait for anything. The others may use the session.
pub trait Platform: Send + Sync + 'static {
    type Desktop: Desktop;

    /// The clock of the session.
    fn now(&self) -> Duration;
    /// For the effects that take long.
    fn spawn(&self, name: ThreadName, run: Box<dyn FnOnce() + Send>) -> Result<(), Cause> {
        threads::spawn(name, run).map(drop)
    }

    /// Whether Esc is only for the Ditado. With the session locked.
    fn take_esc(&self, takes: bool);
    /// Shows it in the Widget. With the session locked.
    fn show(&self, state: WidgetState);
    /// There is now an audio to try again, or there no longer is.
    fn follow_kept_audio(&self);

    fn has_key(&self) -> bool;
    fn open_key_settings(&self);
    fn open_microphone_settings(&self);

    /// The recorder tells `on_recorder` what comes of it, as of `stop_recording`.
    fn start_recording(&self, id: Id, has_sound: bool);
    fn stop_recording(&self, id: Id);
    fn discard_recording(&self, id: Id);
    /// It does not wait for Windows, which may take long to begin the sound.
    fn play(&self, sound: Sound);

    fn tell_core_started(&self, id: Id);
    fn tell_core_cancelled(&self, id: Id);
    /// The answer goes to the session as `on_answer`.
    fn ask_core(&self, id: Id, audio: Id, duration: Duration);

    /// The core compares both texts, and nothing comes back.
    fn tell_core_corrected(&self, inserted: DictatedText, field: Corrected);

    /// A new one for each step of an insertion, in the thread of that step, and for
    /// each observation.
    fn desktop(&self) -> Self::Desktop;
    /// This and the next two are only for the diagnostics. They may panic.
    fn on_insertion_started(&self, id: Id);
    /// After the session knows it.
    fn on_insertion_ended(&self, id: Id, attempt: Attempt);
    /// The session no longer waits for it, because it died or because its time is
    /// over. That time also passes for one that ended or was cancelled, and one
    /// that was stuck may still start or end after this.
    fn on_insertion_given_up(&self, id: Id);
    fn copy_for_the_user(&self, text: &str) -> Result<(), CopyError>;
}

/// Something that happens at a time of the clock of the session, which it gets.
type Event<P> = Box<dyn FnOnce(&Arc<Dictation<P>>, Duration) + Send>;

/// The session, and all that carries out what it decides.
pub struct Dictation<P> {
    current: Mutex<Current>,
    platform: P,
    audios: Arc<Audios>,
    /// Each event, and when it is to happen.
    later: Sender<(Duration, Event<P>)>,
}

#[derive(Default)]
struct Current {
    session: Session,
    /// What there is a deadline for.
    awaited: Option<Wait>,
}

impl<P: Platform> Dictation<P> {
    /// Fails if there is no thread for the waits.
    pub fn start(platform: P, audios: Arc<Audios>) -> Result<Arc<Self>, Cause> {
        let (later, events) = channel();
        let dictation = Arc::new(Self {
            current: Mutex::default(),
            platform,
            audios,
            later,
        });
        let weak = Arc::downgrade(&dictation);
        threads::spawn(ThreadName::LATER, move || keep_time(&weak, &events))?;
        Ok(dictation)
    }

    pub fn platform(&self) -> &P {
        &self.platform
    }

    /// The Ditado goes on even if another thread panicked with it.
    fn lock(&self) -> MutexGuard<'_, Current> {
        self.current.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn is_recording(&self) -> bool {
        self.lock().session.is_recording()
    }

    pub fn widget(&self) -> WidgetState {
        self.lock().session.widget()
    }

    /// Whether the audio of a Ditado that failed is there to try again.
    pub fn has_kept_audio(&self) -> bool {
        self.lock().session.has_kept_audio()
    }

    /// `window` is the one in front. It does not take long: the next gesture
    /// waits for it.
    pub fn on_gesture(self: &Arc<Self>, gesture: Gesture, window: Option<Window>) {
        let has_key = self.has_key_if(|session| session.could_start(gesture));
        self.advance(|session| session.on_gesture(gesture, window, has_key));
    }

    /// `window` is as in `on_gesture`.
    pub fn on_fab_click(self: &Arc<Self>, window: Option<Window>) {
        let has_key = self.has_key_if(Session::click_could_start);
        self.advance(|session| session.on_fab_click(window, has_key));
    }

    /// `None` if no Ditado could start, and then the key is not read. The session
    /// is free meanwhile: reading it may wait for Windows, and for the log if it
    /// fails.
    fn has_key_if(&self, could_start: impl FnOnce(&Session) -> bool) -> Option<bool> {
        let could_start = could_start(&self.lock().session);
        could_start.then(|| self.platform.has_key())
    }

    pub fn on_recorder(self: &Arc<Self>, event: recorder::Event) {
        match event {
            recorder::Event::Started(id) => {
                let now = self.platform.now();
                self.advance(|session| session.on_recording_started(id, now));
            }
            recorder::Event::Recorded(id, audio) => {
                let Audio {
                    duration,
                    loudness_db,
                    ref cut_by,
                    ..
                } = audio;
                let is_cut = cut_by.is_some();
                if let Some(cause) = cut_by.clone() {
                    log_file::log(&Line::RecordingCut(cause));
                }
                log_file::log(&Line::Recorded {
                    duration,
                    loudness_db,
                });
                // Before the event, which may delete it.
                self.audios.keep(id, audio);
                self.advance(|session| {
                    if is_cut {
                        session.on_end_missing(id);
                    }
                    session.on_recorded(id, duration, loudness_db)
                });
            }
            recorder::Event::Lost(id, cause) => {
                log_file::log(&Line::RecordingLost(cause));
                self.advance(|session| session.on_recording_lost(id));
            }
            recorder::Event::Failed(id, cause) => {
                log_file::log(&Line::RecordingFailed(cause));
                self.advance(|session| session.on_recording_failed(id));
            }
        }
    }

    /// Gives the event to the session, and carries out its effects, in their
    /// order. They run after the session is free, because some of them wait for
    /// threads that may need it. Neither the event nor an effect panics out of
    /// here.
    pub fn advance(self: &Arc<Self>, event: impl FnOnce(&mut Session) -> Vec<Effect>) {
        let changed = self.change(|session| {
            let had_kept_audio = session.has_kept_audio();
            let effects = event(session);
            (effects, session.has_kept_audio() != had_kept_audio)
        });
        // If the event panicked, the deadline of what the session waits for ends
        // the Ditado.
        let Some((effects, is_tray_late)) = changed else {
            return;
        };
        if is_tray_late {
            threads::catch(|| self.platform.follow_kept_audio());
        }
        let mut failed = vec![];
        for effect in effects {
            let awaited = effect.awaited();
            let is_done = threads::catch(|| self.carry_out(effect)).unwrap_or(false);
            failed.extend(awaited.filter(|_| !is_done));
        }
        for wait in failed {
            self.fail(wait);
        }
    }

    /// The effect that the session waits for will not come back by itself.
    fn fail(self: &Arc<Self>, wait: Wait) {
        let now = self.platform.now();
        self.advance(|session| session.on_failed(wait, now));
        self.give_up(wait);
    }

    /// Tells the diagnostics, even if the session says nothing because the Ditado
    /// was cancelled.
    fn give_up(&self, wait: Wait) {
        if wait.step == Step::Insertion {
            self.tell_diagnostics(|platform| platform.on_insertion_given_up(wait.id));
        }
    }

    /// Whatever happens to them, the Ditado goes on.
    fn tell_diagnostics(&self, tell: impl FnOnce(&P)) {
        threads::catch(|| tell(&self.platform));
    }

    /// The Widget, Esc and the deadline follow the session while nobody else can
    /// change it, so that the last state is the one that stays. None of them
    /// waits. `None` if the event panics.
    fn change<T>(&self, event: impl FnOnce(&mut Session) -> T) -> Option<T> {
        let mut current = self.lock();
        let result = threads::catch(|| event(&mut current.session));
        let session = &current.session;
        threads::catch(|| self.platform.take_esc(session.takes_esc()));
        threads::catch(|| self.platform.show(session.widget()));
        let awaited = session.awaits();
        if awaited != current.awaited {
            current.awaited = awaited;
            if let Some(wait) = awaited {
                self.set_deadline(wait);
            }
        }
        result
    }

    /// On its own because the type of a closure in `change`, which `advance` calls,
    /// would have itself in it.
    fn set_deadline(&self, wait: Wait) {
        let time = self.platform.now() + wait.step.limit();
        self.wake(time, move |dictation, now| {
            dictation.advance(|session| session.on_deadline(wait, now));
            dictation.give_up(wait);
        });
    }

    /// Gives the event to the session after that time.
    fn later(
        &self,
        time: Duration,
        event: impl FnOnce(&mut Session, Duration) -> Vec<Effect> + Send + 'static,
    ) {
        self.at(self.platform.now() + time, event);
    }

    /// Gives the event to the session at that time of its clock.
    fn at(
        &self,
        time: Duration,
        event: impl FnOnce(&mut Session, Duration) -> Vec<Effect> + Send + 'static,
    ) {
        self.wake(time, move |dictation, now| {
            dictation.advance(|session| event(session, now));
        });
    }

    fn wake(&self, time: Duration, event: impl FnOnce(&Arc<Self>, Duration) + Send + 'static) {
        // The thread that receives it lives as long as `self`.
        let _ = self.later.send((time, Box::new(event)));
    }

    /// `false` if the effect could not begin.
    fn carry_out(self: &Arc<Self>, effect: Effect) -> bool {
        let platform = &self.platform;
        let wait = effect.awaited();
        match effect {
            Effect::OpenKeySettings => platform.open_key_settings(),
            Effect::OpenMicrophoneSettings => platform.open_microphone_settings(),
            Effect::StartRecording { id, has_sound } => platform.start_recording(id, has_sound),
            Effect::StopRecording(id) => platform.stop_recording(id),
            Effect::DiscardRecording(id) => platform.discard_recording(id),
            Effect::TellCoreStarted(id) => platform.tell_core_started(id),
            Effect::TellCoreCancelled(id) => platform.tell_core_cancelled(id),
            Effect::AskCore {
                id,
                audio,
                duration,
            } => platform.ask_core(id, audio, duration),
            Effect::FindOrigin { id, window } => {
                return self.apart(
                    wait,
                    move |dictation| {
                        insertion::find_origin(&mut dictation.platform.desktop(), window)
                    },
                    move |dictation, origin| {
                        dictation.advance(|session| session.on_origin(id, origin));
                    },
                );
            }
            Effect::CheckForPassword(id) => {
                return self.apart(
                    wait,
                    |dictation| insertion::is_password_in_focus(&mut dictation.platform.desktop()),
                    move |dictation, is_password| {
                        dictation.advance(|session| session.on_password_check(id, is_password));
                    },
                );
            }
            Effect::Insert {
                id,
                window,
                origin,
                text,
            } => {
                return self.apart(
                    wait,
                    move |dictation| dictation.insert(id, window, &origin, &text),
                    move |dictation, attempt| {
                        let outcome = attempt.outcome.clone();
                        dictation.advance(|session| session.on_inserted(id, Ok(outcome)));
                        dictation.tell_diagnostics(|platform| {
                            platform.on_insertion_ended(id, attempt);
                        });
                    },
                );
            }
            Effect::Copy { id, text } => {
                return self.apart(
                    wait,
                    move |dictation| {
                        let copied = dictation.platform.copy_for_the_user(&text.0);
                        if let Err(error) = &copied {
                            log_file::log(&Line::TextNotCopied(error));
                        }
                        copied.is_ok()
                    },
                    move |dictation, is_copied| {
                        dictation.advance(|session| session.on_copied(id, is_copied));
                    },
                );
            }
            Effect::DeleteAudio(id) => self.audios.delete(id),
            Effect::WakeAt { id, at } => self.at(at, move |session, now| session.on_time(id, now)),
            Effect::KeepDone(id) => {
                self.later(DONE_TIME, move |session, _| session.on_done_seen(id));
            }
            Effect::KeepNotice(id) => {
                self.later(NOTICE_TIME, move |session, _| session.on_notice_seen(id));
            }
            Effect::ObserveField {
                id,
                window,
                field,
                text,
            } => {
                let dictation = self.clone();
                let run = move || dictation.observe(id, window, &field, text);
                // Without a thread, nothing is learned.
                let _ = platform.spawn(ThreadName::OBSERVATION, Box::new(run));
            }
            Effect::PlaySound(sound) => platform.play(sound),
            Effect::ReportNothingHeard => log_file::log(&Line::NothingHeard),
            Effect::Warn(warning) => log_file::log(&Line::Warned(warning)),
            Effect::Report(failure) => log_file::log(&Line::DitadoFailed(failure)),
            Effect::ReportNoAnswer(step) => log_file::log(&Line::NoAnswer(step)),
        }
        true
    }

    /// Runs an effect that may take seconds in a thread of its own. `on_end` gives
    /// its end to the session, which gets a failure instead if it panics. `false`
    /// if there is no thread.
    fn apart<T>(
        self: &Arc<Self>,
        wait: Option<Wait>,
        run: impl FnOnce(&Self) -> T + Send + 'static,
        on_end: impl FnOnce(&Arc<Self>, T) + Send + 'static,
    ) -> bool {
        let dictation = self.clone();
        let run = move || match threads::catch(|| run(&dictation)) {
            Some(end) => on_end(&dictation, end),
            None => wait.into_iter().for_each(|wait| dictation.fail(wait)),
        };
        self.platform
            .spawn(ThreadName::INSERTION, Box::new(run))
            .is_ok()
    }

    fn insert(
        &self,
        id: Id,
        window: Option<Window>,
        origin: &Origin,
        text: &DictatedText,
    ) -> Attempt {
        self.tell_diagnostics(|platform| platform.on_insertion_started(id));
        // Not if the Ditado was cancelled, or went on without this insertion.
        let may_paste = || {
            self.change(|session| session.on_pasting(id))
                .unwrap_or(false)
        };
        let mut desktop = self.platform.desktop();
        let attempt = insertion::insert(&mut desktop, window, origin, &text.0, may_paste);
        if !matches!(
            attempt.outcome,
            Outcome::Inserted | Outcome::Refused(Refusal::Cancelled)
        ) {
            log_file::log(&Line::MaybeNotInserted(&attempt.outcome));
        }
        attempt
    }

    fn observe(&self, id: Id, window: Window, field: &[i32], text: DictatedText) {
        let goes_on = || self.lock().session.is_last(id);
        let mut desktop = self.platform.desktop();
        let Observed { end, corrected } =
            observation::observe(&mut desktop, window, field, goes_on);
        log_file::log(&Line::Observed {
            end,
            is_corrected: corrected.is_some(),
        });
        if let Some(corrected) = corrected {
            self.platform.tell_core_corrected(text, corrected);
        }
    }
}

/// The only thread that waits: gives each event to the session at its time, until
/// the app closes. The effects of an event run here too, so what takes long has a
/// thread of its own. Two things may still hold the next event: a line for the
/// log, up to the limit of its turn, and the disk, which has none.
fn keep_time<P: Platform>(dictation: &Weak<Dictation<P>>, events: &Receiver<(Duration, Event<P>)>) {
    let mut waiting: Vec<(Duration, Event<P>)> = vec![];
    loop {
        let next = waiting.iter().map(|(time, _)| *time).min();
        let received = match next {
            None => events.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(time) => {
                let Some(dictation) = dictation.upgrade() else {
                    return;
                };
                let left = time.saturating_sub(dictation.platform.now());
                drop(dictation);
                events.recv_timeout(left)
            }
        };
        match received {
            Ok(event) => waiting.push(event),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let Some(dictation) = dictation.upgrade() else {
            return;
        };
        let now = dictation.platform.now();
        let mut due: Vec<_> = waiting.extract_if(.., |(time, _)| *time <= now).collect();
        // In the order of their times, even if the PC was asleep.
        due.sort_by_key(|(time, _)| *time);
        for (_, event) in due {
            event(&dictation, now);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::{
        cell::Cell,
        collections::VecDeque,
        ops::Deref,
        sync::{
            OnceLock, TryLockError,
            atomic::{AtomicBool, AtomicUsize, Ordering},
        },
        thread,
        time::Instant,
    };

    use super::*;
    use crate::{
        gesture::{FinishedBy, Modifier},
        insertion::{
            Field, FieldError, Key, Stroke, Target,
            tests::{FakeDesktop, WINDOW},
        },
        recorder::{
            Recorder,
            tests::{FakeMicrophone, half_a_second, recorded},
        },
        session::{Answer, Notice, Problem},
        threads::tests::{is_alone, run_alone},
    };

    const TEXT: &str = "segredo";
    const STARTED: Gesture = Gesture::Started {
        pressed_last: Modifier::Win,
    };
    const FINISHED: Gesture = Gesture::Finished {
        by: FinishedBy::Hold,
        held_ms: 850,
        released_first: Modifier::Win,
    };

    /// How an effect that promises to come back does not.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Trouble {
        /// With the text in the message, as an operation on a string may.
        Panic,
        NoThread,
        /// Until the end of the test, or `release`.
        Stuck,
        /// The same, but only once it is too late to cancel.
        StuckPasting,
        /// The same as `Stuck`, and then it panics.
        StuckThenPanic,
    }

    /// What the diagnostics are told about an insertion.
    #[derive(Clone, Debug, PartialEq)]
    enum Told {
        Started(Id),
        Ended(Id, Outcome),
        GivenUp(Id),
    }

    thread_local! {
        /// Of the effect that this thread is for.
        static TROUBLE: Cell<Option<Trouble>> = const { Cell::new(None) };
    }

    #[derive(Clone, Debug, PartialEq)]
    enum Done {
        Started(Id),
        Stopped(Id),
        Discarded(Id),
        Played(Sound),
        CoreStarted(Id),
        CoreCancelled(Id),
        Asked(Id),
        Inserted(Outcome),
        Copied(String),
        /// The text of the Ditado, and that of the field before and after.
        Corrected(String, String, String),
    }

    /// Records with the real recorder, and pastes into an app that takes the text.
    /// Only the tests move its clock.
    struct FakePlatform {
        dictation: Arc<OnceLock<Weak<Dictation<Self>>>>,
        recorder: Recorder,
        now: Mutex<Duration>,
        done: Mutex<Vec<Done>>,
        takes_esc: AtomicBool,
        /// Each time that the Widget was told.
        shown: Mutex<Vec<WidgetState>>,
        /// For the next threads, in the order in which they are asked for.
        of_threads: Mutex<VecDeque<Option<Trouble>>>,
        /// For the effects that have no thread of their own.
        of_step: Mutex<Option<(Step, Trouble)>>,
        sounds_panic: AtomicBool,
        keys_read: AtomicUsize,
        told: Mutex<Vec<Told>>,
        diagnostics_panic: AtomicBool,
        /// The next ones, before those that take the text.
        desktops: Mutex<VecDeque<FakeDesktop>>,
        running: Arc<AtomicUsize>,
        is_released: Arc<AtomicBool>,
        /// The effects that ran with the wrong lock, or too early.
        broken: Mutex<Vec<&'static str>>,
    }

    impl FakePlatform {
        fn dictation(&self) -> Arc<Dictation<Self>> {
            self.dictation.get().unwrap().upgrade().unwrap()
        }

        /// Another thread must be able to use the session meanwhile.
        fn check_free(&self, name: &'static str) -> bool {
            let dictation = self.dictation();
            let (sender, used) = channel();
            thread::scope(|scope| {
                scope.spawn(move || {
                    let limit = Instant::now() + Duration::from_secs(2);
                    let mut is_free = false;
                    while !is_free && Instant::now() < limit {
                        is_free = !is_locked(&dictation);
                    }
                    sender.send(is_free).unwrap();
                });
            });
            let is_free = used.recv().unwrap();
            if !is_free {
                self.broken.lock().unwrap().push(name);
            }
            is_free
        }

        fn check_locked(&self, name: &'static str) {
            if !is_locked(&self.dictation()) {
                self.broken.lock().unwrap().push(name);
            }
        }

        fn did(&self, name: &'static str, done: Done) {
            self.check_free(name);
            self.done.lock().unwrap().push(done);
        }

        fn tell(&self, told: Told) {
            self.check_free("the diagnostics");
            self.told.lock().unwrap().push(told);
            let panics = self.diagnostics_panic.load(Ordering::SeqCst);
            assert!(!panics, "no diagnostics");
        }

        /// The session goes first.
        fn check_over(&self, id: Id) {
            let step = Step::Insertion;
            // This thread may be the one that has it, and would wait for good.
            let is_free = self.check_free("the diagnostics");
            if is_free && self.dictation().lock().session.awaits() == Some(Wait { id, step }) {
                self.broken.lock().unwrap().push("the session still waits");
            }
        }

        /// Whether the effect of that step goes on.
        fn begins(&self, step: Step) -> bool {
            let trouble = *self.of_step.lock().unwrap();
            match trouble.filter(|(of, _)| *of == step) {
                Some((_, Trouble::Panic)) => panic!("not a char boundary in {TEXT:?}"),
                Some(_) => false,
                None => true,
            }
        }

        /// What happens to a thread that touches the text.
        fn suffer(&self) {
            match TROUBLE.get() {
                Some(Trouble::Panic) => panic!("not a char boundary in {TEXT:?}"),
                Some(Trouble::Stuck) => wait_for(&self.is_released),
                Some(Trouble::StuckThenPanic) => {
                    wait_for(&self.is_released);
                    panic!("not a char boundary in {TEXT:?}");
                }
                _ => {}
            }
        }
    }

    fn is_locked(dictation: &Dictation<FakePlatform>) -> bool {
        matches!(dictation.current.try_lock(), Err(TryLockError::WouldBlock))
    }

    fn wait_for(released: &AtomicBool) {
        while !released.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(1));
        }
    }

    impl Platform for FakePlatform {
        type Desktop = TestDesktop;

        fn now(&self) -> Duration {
            *self.now.lock().unwrap()
        }

        fn spawn(&self, name: ThreadName, run: Box<dyn FnOnce() + Send>) -> Result<(), Cause> {
            let trouble = self.of_threads.lock().unwrap().pop_front().flatten();
            if trouble == Some(Trouble::NoThread) {
                return Err(std::io::Error::from(std::io::ErrorKind::OutOfMemory).into());
            }
            let running = self.running.clone();
            running.fetch_add(1, Ordering::SeqCst);
            let run = move || {
                TROUBLE.set(trouble);
                run();
                running.fetch_sub(1, Ordering::SeqCst);
            };
            threads::spawn(name, run).map(drop)
        }

        fn take_esc(&self, takes: bool) {
            self.check_locked("take_esc");
            self.takes_esc.store(takes, Ordering::SeqCst);
        }

        fn show(&self, state: WidgetState) {
            self.check_locked("show");
            self.shown.lock().unwrap().push(state);
        }

        fn follow_kept_audio(&self) {
            self.check_free("follow_kept_audio");
        }

        fn has_key(&self) -> bool {
            self.check_free("has_key");
            self.keys_read.fetch_add(1, Ordering::SeqCst);
            true
        }

        fn open_key_settings(&self) {
            unreachable!()
        }

        fn open_microphone_settings(&self) {
            unreachable!()
        }

        fn start_recording(&self, id: Id, has_sound: bool) {
            self.did("start_recording", Done::Started(id));
            if self.begins(Step::Microphone) {
                self.recorder.start(id, has_sound);
            }
        }

        fn stop_recording(&self, id: Id) {
            self.did("stop_recording", Done::Stopped(id));
            if self.begins(Step::Recording) {
                self.recorder.stop(id);
            }
        }

        fn discard_recording(&self, id: Id) {
            self.did("discard_recording", Done::Discarded(id));
            self.recorder.discard(id);
        }

        fn play(&self, sound: Sound) {
            self.did("play", Done::Played(sound));
            assert!(!self.sounds_panic.load(Ordering::SeqCst), "no sound");
        }

        fn tell_core_started(&self, id: Id) {
            self.did("tell_core_started", Done::CoreStarted(id));
        }

        fn tell_core_cancelled(&self, id: Id) {
            self.did("tell_core_cancelled", Done::CoreCancelled(id));
        }

        fn ask_core(&self, id: Id, audio: Id, _: Duration) {
            self.did("ask_core", Done::Asked(id));
            let reference = recorder::reference(audio);
            if self.dictation().audios.read(&reference).is_none() {
                self.broken.lock().unwrap().push("the audio is not there");
            }
            if self.begins(Step::Answer) {
                let answer = Answer::Text {
                    text: DictatedText(TEXT.into()),
                    warnings: vec![],
                };
                let now = self.now();
                self.dictation()
                    .advance(|session| session.on_answer(id, now, answer));
            }
        }

        fn tell_core_corrected(&self, inserted: DictatedText, field: Corrected) {
            let Corrected { before, now } = field;
            self.did(
                "tell_core_corrected",
                Done::Corrected(inserted.0, before, now),
            );
        }

        fn desktop(&self) -> TestDesktop {
            self.suffer();
            TestDesktop {
                real: self
                    .desktops
                    .lock()
                    .unwrap()
                    .pop_front()
                    .unwrap_or_default(),
                is_released: self.is_released.clone(),
            }
        }

        fn on_insertion_started(&self, id: Id) {
            self.tell(Told::Started(id));
        }

        fn on_insertion_ended(&self, id: Id, attempt: Attempt) {
            self.check_over(id);
            self.did(
                "on_insertion_ended",
                Done::Inserted(attempt.outcome.clone()),
            );
            self.tell(Told::Ended(id, attempt.outcome));
        }

        fn on_insertion_given_up(&self, id: Id) {
            self.check_over(id);
            self.tell(Told::GivenUp(id));
        }

        fn copy_for_the_user(&self, text: &str) -> Result<(), CopyError> {
            self.suffer();
            self.did("copy_for_the_user", Done::Copied(text.into()));
            Ok(())
        }
    }

    struct TestDesktop {
        real: FakeDesktop,
        is_released: Arc<AtomicBool>,
    }

    impl Desktop for TestDesktop {
        fn foreground(&mut self) -> Option<Window> {
            self.real.foreground()
        }

        fn target(&mut self, window: Window) -> Option<Target> {
            self.real.target(window)
        }

        fn focused_field(&mut self) -> Result<Field, FieldError> {
            self.real.focused_field()
        }

        fn held_modifiers(&mut self) -> Vec<Key> {
            self.real.held_modifiers()
        }

        fn copy(&mut self, text: &str) -> Result<(), CopyError> {
            if TROUBLE.get() == Some(Trouble::StuckPasting) {
                wait_for(&self.is_released);
            }
            self.real.copy(text)
        }

        fn give_back(&mut self) {
            self.real.give_back();
        }

        fn send(&mut self, strokes: &[Stroke]) -> bool {
            self.real.send(strokes)
        }

        fn now(&mut self) -> Duration {
            self.real.now()
        }

        fn wait(&mut self, duration: Duration) {
            self.real.wait(duration);
        }
    }

    struct Fixture(Arc<Dictation<FakePlatform>>);

    impl Deref for Fixture {
        type Target = Arc<Dictation<FakePlatform>>;

        fn deref(&self) -> &Self::Target {
            &self.0
        }
    }

    impl Fixture {
        fn new() -> Self {
            let link = Arc::new(OnceLock::<Weak<Dictation<FakePlatform>>>::new());
            let of_recorder = link.clone();
            let on_event = move |event| {
                if let Some(dictation) = of_recorder.get().and_then(Weak::upgrade) {
                    dictation.on_recorder(event);
                }
            };
            let microphone = FakeMicrophone(Ok(half_a_second()));
            let platform = FakePlatform {
                dictation: link.clone(),
                recorder: Recorder::spawn(microphone, on_event, |_| {}).unwrap(),
                now: Mutex::new(Duration::from_secs(1_000)),
                done: Mutex::default(),
                takes_esc: AtomicBool::default(),
                shown: Mutex::default(),
                of_threads: Mutex::default(),
                of_step: Mutex::default(),
                sounds_panic: AtomicBool::default(),
                keys_read: AtomicUsize::default(),
                told: Mutex::default(),
                diagnostics_panic: AtomicBool::default(),
                desktops: Mutex::default(),
                running: Arc::default(),
                is_released: Arc::default(),
                broken: Mutex::default(),
            };
            let dictation = Dictation::start(platform, Arc::default()).unwrap();
            link.set(Arc::downgrade(&dictation)).unwrap();
            Self(dictation)
        }

        /// Its first Ditado gets to that step, which has that trouble.
        fn with(step: Step, trouble: Trouble) -> Self {
            let fixture = Self::new();
            // The thread of the origin comes first. Then that of the insertion, if
            // there was a field, and that of the copy, if the text did not go in.
            let (threads, desktops) = match step {
                Step::Microphone | Step::Recording | Step::Answer => {
                    *fixture.platform.of_step.lock().unwrap() = Some((step, trouble));
                    (vec![], vec![])
                }
                Step::Origin => (vec![Some(trouble)], vec![]),
                Step::PasswordCheck => {
                    (vec![None, Some(trouble)], vec![FakeDesktop::not_editable()])
                }
                Step::Insertion => (vec![None, Some(trouble)], vec![]),
                Step::Copy => (
                    vec![None, None, Some(trouble)],
                    vec![FakeDesktop::default(), FakeDesktop::without_input()],
                ),
            };
            *fixture.platform.of_threads.lock().unwrap() = threads.into();
            *fixture.platform.desktops.lock().unwrap() = desktops.into();
            fixture
        }

        fn awaits(&self) -> Option<Step> {
            self.lock().session.awaits().map(|wait| wait.step)
        }

        /// Starts a recording, and waits for it to begin.
        #[track_caller]
        fn record(&self) {
            self.on_gesture(STARTED, Some(WINDOW));
            until(|| self.awaits() != Some(Step::Microphone));
        }

        fn finish(&self) {
            self.on_gesture(FINISHED, Some(WINDOW));
        }

        /// Whether the Ditado is over, whatever came of it.
        fn is_over(&self) -> bool {
            !matches!(
                self.widget(),
                WidgetState::Recording
                    | WidgetState::Ending { .. }
                    | WidgetState::Processing { .. }
            )
        }

        /// Moves the clock, and returns once all that was for that time is done.
        fn skip(&self, time: Duration) {
            *self.platform.now.lock().unwrap() += time;
            let (sender, passed) = channel();
            self.later(Duration::ZERO, move |_, _| {
                sender.send(()).unwrap();
                vec![]
            });
            passed.recv_timeout(Duration::from_secs(5)).unwrap();
        }

        fn release(&self) {
            self.platform.is_released.store(true, Ordering::SeqCst);
        }

        fn told(&self) -> Vec<Told> {
            self.platform.told.lock().unwrap().clone()
        }

        fn done(&self) -> Vec<Done> {
            self.platform.done.lock().unwrap().clone()
        }

        /// The next Ditado is as any other.
        #[track_caller]
        fn assert_works(&self) {
            self.platform.done.lock().unwrap().clear();
            *self.platform.of_step.lock().unwrap() = None;
            self.record();
            assert_eq!(self.widget(), WidgetState::Recording);
            self.finish();
            until(|| self.is_over());
            assert_eq!(self.widget(), WidgetState::Done);
            until(|| self.done().contains(&Done::Inserted(Outcome::Inserted)));
            // The Widget shows the end before the clock is asked to wait.
            until(|| {
                self.skip(DONE_TIME);
                self.widget() == WidgetState::Idle
            });
            assert!(!self.platform.takes_esc.load(Ordering::SeqCst));
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            self.release();
            if !thread::panicking() {
                let broken = self.platform.broken.lock().unwrap();
                assert!(broken.is_empty(), "{broken:?}");
            }
        }
    }

    #[track_caller]
    fn until(is_so: impl Fn() -> bool) {
        let limit = Instant::now() + Duration::from_secs(5);
        while !is_so() {
            assert!(Instant::now() < limit, "it never was so");
            thread::sleep(Duration::from_millis(1));
        }
    }

    const COPIED: WidgetState = WidgetState::Notice {
        notice: Notice::Copied,
    };

    const fn error(problem: Problem) -> WidgetState {
        WidgetState::Error { problem }
    }

    /// How a Ditado ends if that step does not come back.
    const ENDS: [(Step, WidgetState); 7] = [
        (Step::Microphone, error(Problem::Microphone)),
        (Step::Recording, error(Problem::RecordingFailed)),
        (Step::Origin, COPIED),
        (Step::PasswordCheck, COPIED),
        (Step::Answer, error(Problem::Unavailable)),
        (Step::Insertion, COPIED),
        (Step::Copy, error(Problem::TextLost)),
    ];

    /// Checks how the Ditado ended, and that the next one works.
    #[track_caller]
    fn assert_ends(fixture: &Fixture, step: Step, end: WidgetState) {
        until(|| fixture.is_over());
        assert_eq!(fixture.widget(), end, "{step:?}");
        assert!(!fixture.platform.takes_esc.load(Ordering::SeqCst));
        assert_eq!(
            fixture.has_kept_audio(),
            matches!(step, Step::Answer | Step::Copy),
            "{step:?}"
        );
        let copied = fixture.done().contains(&Done::Copied(TEXT.into()));
        assert_eq!(copied, end == COPIED, "{step:?}");
        fixture.assert_works();
    }

    #[test]
    fn an_effect_that_panics_comes_back_and_the_next_ditado_works() {
        for (step, end) in ENDS {
            let fixture = Fixture::with(step, Trouble::Panic);
            fixture.record();
            fixture.finish();
            assert_ends(&fixture, step, end);
        }
    }

    #[test]
    fn an_effect_without_a_thread_comes_back_and_the_next_ditado_works() {
        for (step, end) in ENDS {
            if let Step::Microphone | Step::Recording | Step::Answer = step {
                // They ask for none.
                continue;
            }
            let fixture = Fixture::with(step, Trouble::NoThread);
            fixture.record();
            fixture.finish();
            assert_ends(&fixture, step, end);
        }
    }

    #[test]
    fn an_effect_that_is_stuck_is_given_up_at_its_deadline_and_the_next_ditado_works() {
        for (step, end) in ENDS {
            let fixture = Fixture::with(step, Trouble::Stuck);
            fixture.on_gesture(STARTED, Some(WINDOW));
            if step != Step::Microphone {
                until(|| fixture.awaits().is_none());
                fixture.finish();
            }
            until(|| fixture.awaits() == Some(step));
            let instant = Duration::from_millis(1);
            fixture.skip(step.limit() - instant);
            assert_eq!(fixture.awaits(), Some(step));
            fixture.skip(instant);
            assert_ne!(fixture.awaits(), Some(step));
            assert_ends(&fixture, step, end);
        }
    }

    #[test]
    fn a_thread_that_is_no_longer_stuck_does_not_reach_the_next_ditado() {
        for step in [
            Step::Origin,
            Step::PasswordCheck,
            Step::Insertion,
            Step::Copy,
        ] {
            let fixture = Fixture::with(step, Trouble::Stuck);
            fixture.record();
            fixture.finish();
            until(|| fixture.awaits() == Some(step));
            fixture.skip(step.limit());
            until(|| fixture.is_over());
            fixture.platform.done.lock().unwrap().clear();
            fixture.record();

            fixture.release();
            until(|| fixture.platform.running.load(Ordering::SeqCst) == 0);
            assert_eq!(fixture.widget(), WidgetState::Recording, "{step:?}");
            let pasted = Done::Inserted(Outcome::Inserted);
            assert!(!fixture.done().contains(&pasted), "{step:?}");
            fixture.finish();
            until(|| fixture.is_over());
            assert_eq!(fixture.widget(), WidgetState::Done, "{step:?}");
        }
    }

    #[test]
    fn a_paste_that_is_stuck_leaves_the_text_in_the_clipboard_and_gives_esc_back() {
        let fixture = Fixture::with(Step::Insertion, Trouble::StuckPasting);
        fixture.record();
        fixture.finish();
        let too_late = WidgetState::Processing { can_cancel: false };
        until(|| fixture.widget() == too_late);
        assert!(fixture.platform.takes_esc.load(Ordering::SeqCst));

        fixture.skip(Step::Insertion.limit());
        until(|| fixture.is_over());
        assert_eq!(fixture.widget(), COPIED);
        assert!(!fixture.platform.takes_esc.load(Ordering::SeqCst));
        assert_eq!(fixture.done().last(), Some(&Done::Copied(TEXT.into())));

        // The late paste goes in, and changes nothing here.
        fixture.release();
        until(|| fixture.platform.running.load(Ordering::SeqCst) == 0);
        assert_eq!(
            fixture.done().last(),
            Some(&Done::Inserted(Outcome::Inserted))
        );
        assert_eq!(fixture.widget(), COPIED);
        fixture.skip(NOTICE_TIME);
        assert_eq!(fixture.widget(), WidgetState::Idle);
    }

    #[test]
    fn a_panic_in_the_insertion_ends_the_ditado_and_leaves_room_for_another() {
        let fixture = Fixture::with(Step::Insertion, Trouble::Panic);
        fixture.record();
        fixture.finish();
        until(|| fixture.is_over());
        assert_eq!(fixture.widget(), COPIED);
        assert_eq!(fixture.done().last(), Some(&Done::Copied(TEXT.into())));
        until(|| fixture.audios.read(&recorder::reference(1)).is_none());
        fixture.assert_works();
    }

    /// Its first Ditado is over, and its insertion ended with that trouble.
    #[track_caller]
    fn after_insertion_with(trouble: Trouble, diagnostics_panic: bool) -> Fixture {
        let fixture = Fixture::with(Step::Insertion, trouble);
        let panics = &fixture.platform.diagnostics_panic;
        panics.store(diagnostics_panic, Ordering::SeqCst);
        fixture.record();
        fixture.finish();
        if trouble == Trouble::Stuck {
            until(|| fixture.awaits() == Some(Step::Insertion));
            until(|| fixture.told() == [Told::Started(1)]);
            fixture.skip(Step::Insertion.limit());
        }
        until(|| fixture.is_over());
        fixture
    }

    #[test]
    fn the_diagnostics_know_of_an_insertion_that_ends_without_a_result() {
        for (trouble, told) in [
            (Trouble::Panic, vec![Told::Started(1), Told::GivenUp(1)]),
            (Trouble::NoThread, vec![Told::GivenUp(1)]),
            (Trouble::Stuck, vec![Told::Started(1), Told::GivenUp(1)]),
        ] {
            let fixture = after_insertion_with(trouble, false);
            // The text is only copied if the session got the failure.
            assert_eq!(fixture.widget(), COPIED, "{trouble:?}");
            until(|| fixture.told().len() >= told.len());
            assert_eq!(fixture.told(), told, "{trouble:?}");
        }
    }

    #[test]
    fn the_diagnostics_know_of_a_cancelled_insertion_that_ends_without_a_result() {
        for trouble in [Trouble::StuckThenPanic, Trouble::Stuck] {
            let fixture = Fixture::with(Step::Insertion, trouble);
            fixture.record();
            fixture.finish();
            until(|| fixture.told() == [Told::Started(1)]);
            fixture.advance(Session::on_cancel);
            assert_eq!(fixture.widget(), WidgetState::Idle);
            if trouble == Trouble::Stuck {
                fixture.skip(Step::Insertion.limit());
            } else {
                fixture.release();
            }
            until(|| fixture.told().len() >= 2);
            let told = [Told::Started(1), Told::GivenUp(1)];
            assert_eq!(fixture.told(), told, "{trouble:?}");
        }
    }

    #[test]
    fn the_diagnostics_know_which_insertion_ended() {
        let fixture = Fixture::new();
        for id in [1, 2] {
            fixture.platform.told.lock().unwrap().clear();
            fixture.record();
            fixture.finish();
            until(|| fixture.told().len() >= 2);
            let ended = Told::Ended(id, Outcome::Inserted);
            assert_eq!(fixture.told(), [Told::Started(id), ended]);
        }
    }

    #[test]
    fn diagnostics_that_panic_change_no_ditado() {
        for trouble in [Trouble::Panic, Trouble::NoThread, Trouble::Stuck] {
            let fixture = after_insertion_with(trouble, true);
            assert_eq!(fixture.widget(), COPIED, "{trouble:?}");
            // Its insertion works, and only the diagnostics do not.
            fixture.assert_works();
        }
    }

    #[test]
    fn an_effect_that_panics_stops_neither_the_next_ones_nor_the_thread_of_the_event() {
        let fixture = Fixture::new();
        fixture.platform.sounds_panic.store(true, Ordering::SeqCst);
        // The first sound is played in the thread of the recorder, which has to
        // stop the recording afterwards.
        fixture.assert_works();
        let sounds = |done: &Done| matches!(done, Done::Played(_));
        assert_eq!(fixture.done().iter().filter(|done| sounds(done)).count(), 2);
    }

    #[test]
    fn the_effects_of_an_event_come_in_their_order() {
        let fixture = Fixture::new();
        fixture.record();
        until(|| fixture.done().len() == 3);
        assert_eq!(
            fixture.done(),
            [
                Done::Started(1),
                Done::CoreStarted(1),
                Done::Played(Sound::RecordingStarted)
            ]
        );
        fixture.finish();
        until(|| fixture.is_over());
        let place = |wanted: Done| fixture.done().iter().position(|done| *done == wanted);
        let stopped = place(Done::Stopped(1)).unwrap();
        assert!(stopped < place(Done::Played(Sound::RecordingFinished)).unwrap());
    }

    /// Its first Ditado ends in this app, where the user goes on.
    fn followed_by(observed: FakeDesktop, trouble: Option<Trouble>) -> Fixture {
        let fixture = Fixture::new();
        *fixture.platform.of_threads.lock().unwrap() = [None, None, trouble].into();
        *fixture.platform.desktops.lock().unwrap() =
            [FakeDesktop::default(), FakeDesktop::default(), observed].into();
        fixture.record();
        fixture.finish();
        until(|| fixture.is_over());
        assert_eq!(fixture.widget(), WidgetState::Done);
        // The Widget shows the end before the observation gets its thread, and the
        // next Ditado would take a trouble that is still there.
        until(|| fixture.platform.of_threads.lock().unwrap().is_empty());
        fixture
    }

    fn corrections(fixture: &Fixture) -> Vec<Done> {
        let mut done = fixture.done();
        done.retain(|done| matches!(done, Done::Corrected(..)));
        done
    }

    #[test]
    fn the_core_gets_the_text_that_the_user_corrected() {
        let desktop = FakeDesktop::default().then_text(5_000, "Antes. Segredo");
        let fixture = followed_by(desktop, None);
        until(|| fixture.platform.running.load(Ordering::SeqCst) == 0);
        let corrected = Done::Corrected(TEXT.into(), "Antes. ".into(), "Antes. Segredo".into());
        assert_eq!(corrections(&fixture), [corrected]);
    }

    #[test]
    fn another_ditado_ends_the_observation_and_does_not_wait_for_it() {
        let fixture = followed_by(FakeDesktop::default(), Some(Trouble::Stuck));
        // It has its own thread, which is still stuck.
        fixture.assert_works();
        // The next Ditado is observed too. That has to end, or it could be the one
        // that gets the desktop below.
        until(|| fixture.platform.running.load(Ordering::SeqCst) == 1);
        // What it would see from now on.
        let desktop = FakeDesktop::default().then_text(5_000, "Antes. Segredo");
        *fixture.platform.desktops.lock().unwrap() = [desktop].into();
        fixture.release();
        until(|| fixture.platform.running.load(Ordering::SeqCst) == 0);
        assert_eq!(corrections(&fixture), []);
    }

    #[test]
    fn an_observation_that_dies_changes_no_ditado() {
        for trouble in [Trouble::Panic, Trouble::NoThread] {
            let fixture = followed_by(FakeDesktop::default(), Some(trouble));
            assert!(!fixture.has_kept_audio());
            fixture.assert_works();
            assert_eq!(corrections(&fixture), []);
        }
    }

    #[test]
    fn a_recording_that_was_cut_says_so_after_its_text() {
        let fixture = Fixture::with(Step::Recording, Trouble::Stuck);
        // Without the origin, nothing else happens once the audio is there.
        let origin = Some(Trouble::Stuck);
        fixture
            .platform
            .of_threads
            .lock()
            .unwrap()
            .push_back(origin);
        fixture.record();
        fixture.finish();
        until(|| fixture.done().contains(&Done::Stopped(1)));
        fixture.platform.shown.lock().unwrap().clear();

        let mut audio = recorded(1);
        audio.cut_by = Some(Cause::WRITER_PANICKED);
        fixture.on_recorder(recorder::Event::Recorded(1, audio));
        // Both events in one change: nobody sees the audio without its cut.
        assert_eq!(fixture.platform.shown.lock().unwrap().len(), 1);

        fixture.release();
        until(|| fixture.is_over());
        let notice = Notice::EndMissing;
        assert_eq!(fixture.widget(), WidgetState::Notice { notice });

        // The cut is known first: without it, this one would have "nothing heard".
        let fixture = Fixture::with(Step::Recording, Trouble::Stuck);
        fixture.record();
        fixture.finish();
        let mut audio = recorded(1);
        audio.cut_by = Some(Cause::WRITER_PANICKED);
        audio.duration = Duration::from_millis(100);
        fixture.on_recorder(recorder::Event::Recorded(1, audio));
        assert_eq!(fixture.widget(), error(Problem::RecordingFailed));
    }

    #[test]
    fn a_recording_that_nobody_wants_is_deleted() {
        let is_kept = |fixture: &Fixture, id| {
            let reference = recorder::reference(id);
            fixture.audios.read(&reference).is_some()
        };
        let too_short = Fixture::with(Step::Recording, Trouble::Stuck);
        too_short.record();
        too_short.finish();
        let mut audio = recorded(1);
        audio.duration = Duration::from_millis(100);
        too_short.on_recorder(recorder::Event::Recorded(1, audio));
        let notice = Notice::NothingHeard;
        assert_eq!(too_short.widget(), WidgetState::Notice { notice });
        assert!(!is_kept(&too_short, 1));

        let too_late = Fixture::new();
        too_late.on_recorder(recorder::Event::Recorded(1, recorded(1)));
        assert_eq!(too_late.widget(), WidgetState::Idle);
        assert!(!is_kept(&too_late, 1));
    }

    #[test]
    fn a_panic_with_the_session_locked_does_not_stop_the_next_ditado() {
        let fixture = Fixture::new();
        thread::scope(|scope| {
            let dies = scope.spawn(|| {
                let _locked = fixture.lock();
                panic!("with the lock");
            });
            assert!(dies.join().is_err());
        });
        fixture.assert_works();
    }

    #[test]
    fn a_ditado_whose_event_panics_ends_at_the_deadline() {
        let fixture = Fixture::new();
        fixture.record();
        fixture.advance(|session| {
            session.on_finish();
            panic!("before its effects are known");
        });
        assert_eq!(fixture.awaits(), Some(Step::Recording));
        fixture.skip(Step::Recording.limit());
        assert_eq!(fixture.widget(), error(Problem::RecordingFailed));
        fixture.assert_works();
    }

    #[test]
    fn the_key_is_only_read_when_a_ditado_could_start() {
        type Activation = fn(&Fixture);
        const ACTIVATIONS: [Activation; 2] = [
            |fixture| fixture.on_gesture(STARTED, Some(WINDOW)),
            |fixture| fixture.on_fab_click(Some(WINDOW)),
        ];
        for activate in ACTIVATIONS {
            let fixture = Fixture::with(Step::Answer, Trouble::Stuck);
            let keys_read = || fixture.platform.keys_read.load(Ordering::SeqCst);
            activate(&fixture);
            assert_eq!(keys_read(), 1);
            until(|| fixture.awaits().is_none());
            // The shortcut finishes the recording, and the FAB does nothing.
            activate(&fixture);
            fixture.finish();
            until(|| fixture.done().contains(&Done::Asked(1)));
            activate(&fixture);
            assert_eq!(keys_read(), 1);
            fixture.advance(Session::on_cancel);
            activate(&fixture);
            assert_eq!(keys_read(), 2);
        }
    }

    #[test]
    fn a_microphone_that_opens_after_the_cancel_is_closed() {
        let fixture = Fixture::with(Step::Microphone, Trouble::Stuck);
        fixture.on_gesture(STARTED, Some(WINDOW));
        fixture.advance(Session::on_cancel);
        // The order to open it only gets there after the one to discard it.
        fixture.platform.recorder.start(1, true);
        let discards = || {
            let done = fixture.done();
            done.iter()
                .filter(|done| **done == Done::Discarded(1))
                .count()
        };
        until(|| discards() == 2);
        assert_eq!(fixture.widget(), WidgetState::Idle);
        fixture.assert_works();
    }

    #[test]
    fn a_recording_is_counted_down_and_ends_at_5_minutes() {
        let fixture = Fixture::new();
        fixture.record();
        fixture.skip(Duration::from_secs(270));
        let seconds_left = 30;
        until(|| fixture.widget() == WidgetState::Ending { seconds_left });
        fixture.skip(Duration::from_secs(30));
        until(|| fixture.is_over());
        assert_eq!(fixture.widget(), WidgetState::Done);
    }

    /// Each panic of the insertion tells where it was, the first one also ends in
    /// a report, and nothing has the text.
    fn assert_hides_the_text(output: &str) {
        let place = r"OpenMic panicked at src\effects.rs:";
        let panics: Vec<_> = output.lines().filter(|line| line.contains(place)).collect();
        assert_eq!(panics.len(), 2, "{output}");
        for panic in panics {
            assert!(panic.ends_with(", in the thread: insertion"), "{output}");
        }
        let report = "The Ditado failed: InsertionDied";
        assert_eq!(output.matches(report).count(), 1, "{output}");
        assert!(!output.contains(TEXT), "{output}");
    }

    #[test]
    fn a_panic_in_the_insertion_is_printed_without_the_text() {
        assert_hides_the_text(&run_alone("effects::tests::dies_inserting").printed);
    }

    #[test]
    fn a_panic_in_the_insertion_goes_to_the_log_file_without_the_text() {
        assert_hides_the_text(&run_alone("effects::tests::dies_inserting").written);
    }

    /// The copy that comes after it dies too.
    #[test]
    #[ignore = "the tests above run it"]
    fn dies_inserting() {
        if !is_alone() {
            return;
        }
        let fixture = Fixture::with(Step::Insertion, Trouble::Panic);
        let mut threads = fixture.platform.of_threads.lock().unwrap();
        threads.push_back(Some(Trouble::Panic));
        drop(threads);
        fixture.record();
        fixture.finish();
        until(|| fixture.is_over());
        assert_eq!(fixture.widget(), error(Problem::TextLost));
    }
}
