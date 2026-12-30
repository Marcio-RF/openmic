//! Records the speech of a Ditado in a temporary file: WAV, 16 kHz, mono.

use std::{
    collections::HashMap,
    env,
    ffi::OsStr,
    fs::{self, File, OpenOptions},
    io::{self, BufWriter, Seek, Write},
    os::windows::fs::{FileExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process,
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU64, Ordering},
        mpsc::{Receiver, Sender, channel},
    },
    thread::JoinHandle,
    time::Duration,
};

use hound::{SampleFormat, WavSpec, WavWriter};
use windows::Win32::{
    Foundation::ERROR_SHARING_VIOLATION,
    Storage::FileSystem::{FILE_ATTRIBUTE_TEMPORARY, FILE_FLAG_DELETE_ON_CLOSE},
};

use crate::{
    cause::Cause,
    level::Meter,
    log_file::{self, Line},
    resampler::Resampler,
    session::Id,
    threads::{self, ThreadName},
};

const SAMPLE_RATE: u32 = 16_000;
/// How many bytes come before the samples in the WAV that `hound` writes.
const WAV_HEADER: u64 = 44;

pub trait Microphone {
    /// Captures for as long as it lives, and drops the sender when it goes.
    type Capture;
    /// Sends what it hears, with the channels of each moment side by side. The
    /// error is for the log.
    fn open(&self, samples: Sender<Vec<f32>>) -> Result<(Self::Capture, Format), Cause>;
}

#[derive(Clone, Copy)]
pub struct Format {
    pub channels: u16,
    pub sample_rate: u32,
}

pub enum Event {
    Started(Id),
    Recorded(Id, Audio),
    /// The microphone did not open.
    Failed(Id, Cause),
    /// It did, but nothing of the recording can be used.
    Lost(Id, Cause),
}

/// Opening a microphone takes a while, so it has a thread of its own. These
/// only leave an order there, and return at once.
pub struct Recorder(Sender<Order>);

enum Order {
    Start { id: Id, has_sound: bool },
    Stop(Id),
    Discard(Id),
}

impl Recorder {
    /// `on_event` runs in the thread of the recorder. `on_level` gets how loud
    /// the recording is, from 0 to 1, in the thread that writes it.
    pub fn spawn(
        microphone: impl Microphone + Send + 'static,
        on_event: impl Fn(Event) + Send + 'static,
        on_level: impl Fn(f32) + Clone + Send + 'static,
    ) -> Result<Self, Cause> {
        let (sender, orders) = channel();
        let run = move || obey(&orders, &microphone, on_event, &on_level);
        threads::spawn(ThreadName::RECORDER, run)?;
        Ok(Self(sender))
    }

    /// `has_sound` is whether the app makes its sound when the recording starts.
    pub fn start(&self, id: Id, has_sound: bool) {
        self.send(Order::Start { id, has_sound });
    }

    /// Gives `Event::Recorded` or `Event::Lost`, unless the recording had failed.
    pub fn stop(&self, id: Id) {
        self.send(Order::Stop(id));
    }

    pub fn discard(&self, id: Id) {
        self.send(Order::Discard(id));
    }

    fn send(&self, order: Order) {
        // It only fails if the thread is gone, with the app.
        let _ = self.0.send(order);
    }
}

fn obey<M: Microphone>(
    orders: &Receiver<Order>,
    microphone: &M,
    on_event: impl Fn(Event),
    on_level: &(impl Fn(f32) + Clone + Send + 'static),
) {
    let mut current = None;
    for order in orders {
        if threads::catch(|| follow(&order, &mut current, microphone, &on_event, on_level))
            .is_some()
        {
            continue;
        }
        // The microphone goes first: it must not go on recording under an error.
        let open = current.take();
        threads::catch(|| drop(open));
        let event = match order {
            Order::Start { id, .. } => Event::Failed(id, Cause::RECORDER_PANICKED),
            Order::Stop(id) => Event::Lost(id, Cause::RECORDER_PANICKED),
            // Nobody waits for it.
            Order::Discard(_) => continue,
        };
        threads::catch(|| on_event(event));
    }
}

/// `current` is the recording that is open.
fn follow<M: Microphone>(
    order: &Order,
    current: &mut Option<(Id, Recording<M::Capture>)>,
    microphone: &M,
    on_event: impl Fn(Event),
    on_level: &(impl Fn(f32) + Clone + Send + 'static),
) {
    match *order {
        Order::Start { id, has_sound } => {
            match Recording::start(microphone, has_sound, on_level.clone()) {
                Ok(recording) => {
                    *current = Some((id, recording));
                    on_event(Event::Started(id));
                }
                Err(error) => on_event(Event::Failed(id, error)),
            }
        }
        Order::Stop(id) => {
            if let Some((_, recording)) = current.take_if(|(current, _)| *current == id) {
                on_event(match recording.stop() {
                    Ok(audio) => Event::Recorded(id, audio),
                    Err(error) => Event::Lost(id, error),
                });
            }
        }
        Order::Discard(id) => {
            current.take_if(|(current, _)| *current == id);
        }
    }
}

struct Recording<Capture> {
    capture: Capture,
    /// Ends when the capture is gone.
    writer: JoinHandle<Result<Audio, Cause>>,
}

impl<Capture> Recording<Capture> {
    fn start(
        microphone: &impl Microphone<Capture = Capture>,
        has_sound: bool,
        on_level: impl Fn(f32) + Send + 'static,
    ) -> Result<Self, Cause> {
        let (sender, samples) = channel();
        let (capture, format) = microphone.open(sender)?;
        let meter = Meter::new(format.sample_rate, has_sound);
        let run = move || write(&samples, format, meter, on_level);
        let writer = threads::spawn(ThreadName::RECORDING_WRITER, run)?;
        Ok(Self { capture, writer })
    }

    fn stop(self) -> Result<Audio, Cause> {
        drop(self.capture);
        self.writer.join().map_err(|_| Cause::WRITER_PANICKED)?
    }
}

fn write(
    samples: &Receiver<Vec<f32>>,
    format: Format,
    meter: Meter,
    on_level: impl Fn(f32),
) -> Result<Audio, Cause> {
    let (path, file) = temporary_file()?;
    let disk = file.try_clone()?;
    write_to((path, file), disk, samples, format, meter, on_level)
}

/// `disk` writes to the file.
fn write_to(
    (path, file): (PathBuf, File),
    disk: impl Write + Seek,
    samples: &Receiver<Vec<f32>>,
    format: Format,
    mut meter: Meter,
    on_level: impl Fn(f32),
) -> Result<Audio, Cause> {
    let written = write_wav(disk, samples, format, &mut meter, on_level);
    let cut_by = written.err().map(Cause::from);
    let samples = match &cut_by {
        None => samples_in(&file)?,
        Some(cause) => mend(&file).ok().flatten().ok_or(cause.clone())?,
    };
    Ok(Audio {
        path,
        duration: Duration::from_millis(samples * 1000 / u64::from(SAMPLE_RATE)),
        loudness_db: meter.loudness_db(),
        cut_by,
        _file: file,
    })
}

fn samples_in(file: &File) -> io::Result<u64> {
    Ok(file.metadata()?.len().saturating_sub(WAV_HEADER) / 2)
}

/// Makes a valid WAV of what got to the file until a write failed. Gives how
/// many samples it has, or `None` without any. It takes no more room in the
/// disk, which may be full.
fn mend(file: &File) -> io::Result<Option<u64>> {
    let samples = samples_in(file)?;
    if samples == 0 {
        return Ok(None);
    }
    let bytes = samples * 2;
    file.set_len(WAV_HEADER + bytes)?;
    // The two lengths in the header: of all that comes after the first, and of
    // the samples.
    for (place, length) in [(4, WAV_HEADER - 8 + bytes), (WAV_HEADER - 4, bytes)] {
        let length = u32::try_from(length).map_err(io::Error::other)?;
        if file.seek_write(&length.to_le_bytes(), place)? != 4 {
            return Err(io::ErrorKind::WriteZero.into());
        }
    }
    Ok(Some(samples))
}

/// Until the capture is gone.
fn write_wav(
    file: impl Write + Seek,
    samples: &Receiver<Vec<f32>>,
    format: Format,
    meter: &mut Meter,
    on_level: impl Fn(f32),
) -> hound::Result<()> {
    let spec = WavSpec {
        channels: 1,
        sample_rate: SAMPLE_RATE,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut wav = WavWriter::new(BufWriter::new(file), spec)?;
    let mut write = |samples: Vec<f32>| {
        samples.into_iter().try_for_each(|sample| {
            wav.write_sample((sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16)
        })
    };
    let mut resampler = Resampler::new(format.sample_rate, SAMPLE_RATE);
    for samples in samples {
        let samples = mono(&samples, format.channels);
        meter.push(&samples, &on_level);
        write(resampler.push(&samples))?;
    }
    write(resampler.finish())?;
    wav.finalize()
}

fn mono(samples: &[f32], channels: u16) -> Vec<f32> {
    samples
        .chunks(channels.into())
        .map(|moment| moment.iter().sum::<f32>() / f32::from(channels))
        .collect()
}

/// Windows deletes it when its last handle closes, even if the app crashes.
fn temporary_file() -> io::Result<(PathBuf, File)> {
    static CREATED: AtomicU64 = AtomicU64::new(0);
    let number = CREATED.fetch_add(1, Ordering::Relaxed);
    // `is_of_recording` knows it by this name.
    let path = env::temp_dir().join(format!("openmic-{}-{number}.wav", process::id()));
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .custom_flags(FILE_FLAG_DELETE_ON_CLOSE.0)
        .attributes(FILE_ATTRIBUTE_TEMPORARY.0)
        .open(&path)?;
    Ok((path, file))
}

/// Deletes the recordings that nobody can try again: those of a PC that was
/// switched off with the app open. In any other end, Windows deletes them.
pub fn delete_left_behind() {
    // The folder may have many files, and the app does not wait for them. If
    // there is no thread, the next start deletes them.
    let _ = threads::spawn(ThreadName::OLD_RECORDINGS, || {
        delete_left_behind_in(&env::temp_dir());
    });
}

fn delete_left_behind_in(folder: &Path) {
    let files = fs::read_dir(folder).into_iter().flatten().flatten();
    for file in files.filter(|file| is_of_recording(&file.file_name())) {
        // Without sharing, it does not open while an OpenMic has it open: this
        // one, or the other variant. Once open, closing it deletes it.
        let deleted = OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .custom_flags(FILE_FLAG_DELETE_ON_CLOSE.0)
            .open(file.path());
        if let Err(error) = deleted
            && error.raw_os_error() != Some(ERROR_SHARING_VIOLATION.0.cast_signed())
        {
            log_file::log(&Line::AudioLeftBehind(error.into()));
        }
    }
}

/// Whether it is a name that `temporary_file` gives.
fn is_of_recording(name: &OsStr) -> bool {
    let is_number = |text: &str| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());
    name.to_str()
        .and_then(|name| name.strip_prefix("openmic-")?.strip_suffix(".wav"))
        .and_then(|numbers| numbers.split_once('-'))
        .is_some_and(|(process, number)| is_number(process) && is_number(number))
}

/// A finished recording. Its file goes away with it.
pub struct Audio {
    path: PathBuf,
    pub duration: Duration,
    /// How loud the voice in it is, in dBFS.
    pub loudness_db: i16,
    /// Why it has no end, if it broke before that. The disk may be full.
    pub cut_by: Option<Cause>,
    _file: File,
}

/// The recordings that the core may ask for, by reference. The webview never
/// gets a path, and cannot name any other file.
#[derive(Default)]
pub struct Audios(Mutex<HashMap<String, Audio>>);

impl Audios {
    pub fn keep(&self, id: Id, audio: Audio) {
        self.lock().insert(reference(id), audio);
    }

    pub fn delete(&self, id: Id) {
        self.lock().remove(&reference(id));
    }

    /// Each change is whole even if another thread panicked.
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Audio>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn read(&self, reference: &str) -> Option<Vec<u8>> {
        let path = self.lock().get(reference)?.path.clone();
        fs::read(path)
            .map_err(|error| log_file::log(&Line::AudioNotRead(error.into())))
            .ok()
    }
}

/// What the core calls the recording of a Ditado.
pub fn reference(id: Id) -> String {
    format!("recording-{id}")
}

#[cfg(test)]
pub mod tests {
    use std::{sync::Arc, thread};

    use hound::WavReader;

    use super::*;

    /// Hears the same thing each time, at once.
    pub struct FakeMicrophone(pub Result<Vec<f32>, Cause>);

    impl Microphone for FakeMicrophone {
        type Capture = Sender<Vec<f32>>;

        fn open(&self, samples: Sender<Vec<f32>>) -> Result<(Self::Capture, Format), Cause> {
            for piece in self.0.clone()?.chunks(960) {
                samples.send(piece.to_vec()).unwrap();
            }
            let format = Format {
                channels: 2,
                sample_rate: 48_000,
            };
            Ok((samples, format))
        }
    }

    fn recorder(hears: Result<Vec<f32>, Cause>) -> (Recorder, Receiver<Event>) {
        let (recorder, events, _) = recorder_with_levels(hears);
        (recorder, events)
    }

    fn recorder_with_levels(
        hears: Result<Vec<f32>, Cause>,
    ) -> (Recorder, Receiver<Event>, Receiver<f32>) {
        let (sender, events) = channel();
        let (level_sender, levels) = channel();
        let recorder = Recorder::spawn(
            FakeMicrophone(hears),
            move |event| sender.send(event).unwrap(),
            // Most tests do not listen to them.
            move |level| {
                let _ = level_sender.send(level);
            },
        )
        .unwrap();
        (recorder, events, levels)
    }

    fn next(events: &Receiver<Event>) -> Event {
        events.recv_timeout(Duration::from_secs(5)).unwrap()
    }

    /// Half a second in stereo, with a voice only on the left.
    pub fn half_a_second() -> Vec<f32> {
        [0.5, 0.0].repeat(24_000)
    }

    pub fn recorded(id: Id) -> Audio {
        let (recorder, events) = recorder(Ok(half_a_second()));
        recorder.start(id, false);
        assert!(matches!(next(&events), Event::Started(started) if started == id));
        recorder.stop(id);
        match next(&events) {
            Event::Recorded(recorded, audio) if recorded == id => audio,
            _ => panic!("it was not recorded"),
        }
    }

    #[test]
    fn the_file_is_a_mono_wav_at_16_khz_with_all_that_was_heard() {
        let audios = Audios::default();
        let audio = recorded(7);
        assert_eq!(audio.duration, Duration::from_millis(500));
        // 0.25 in mono.
        assert_eq!(audio.loudness_db, -12);

        audios.keep(7, audio);
        let bytes = audios.read("recording-7").unwrap();

        let mut wav = WavReader::new(bytes.as_slice()).unwrap();
        let spec = wav.spec();
        assert_eq!(
            (spec.channels, spec.sample_rate, spec.bits_per_sample),
            (1, 16_000, 16)
        );
        let samples: Vec<i16> = wav.samples().map(Result::unwrap).collect();
        assert_eq!(samples.len(), 8_000);
        let expected = 0.25 * f32::from(i16::MAX);
        assert!((f32::from(samples[4_000]) - expected).abs() < 5.0);
    }

    #[test]
    fn the_levels_follow_the_voice_while_it_is_recorded() {
        let quiet = vec![0.0; 48_000];
        let (recorder, events, levels) =
            recorder_with_levels(Ok([quiet, half_a_second()].concat()));
        recorder.start(1, false);
        assert!(matches!(next(&events), Event::Started(1)));

        let limit = Duration::from_secs(5);
        let levels: Vec<f32> = (0..20)
            .map(|_| levels.recv_timeout(limit).unwrap())
            .collect();
        assert_eq!(levels[..10], [0.0; 10]);
        // The voice has 0.25 in mono, which is -12 dBFS.
        assert_eq!(levels[10..], [1.0; 10]);
    }

    #[test]
    fn the_file_is_gone_when_the_ditado_ends() {
        let audios = Audios::default();
        let audio = recorded(7);
        let path = audio.path.clone();
        audios.keep(7, audio);
        assert!(path.exists());

        audios.delete(8);
        assert!(path.exists());
        audios.delete(7);

        assert!(!path.exists());
        assert_eq!(audios.read("recording-7"), None);
    }

    #[test]
    fn a_panic_with_the_audios_locked_does_not_stop_the_next_use() {
        let audios = Audios::default();
        audios.keep(1, recorded(1));
        thread::scope(|scope| {
            let dies = scope.spawn(|| {
                let _locked = audios.0.lock();
                panic!("with the lock");
            });
            assert!(dies.join().is_err());
        });

        assert!(audios.read("recording-1").is_some());
        audios.keep(2, recorded(2));
        audios.delete(1);
        assert!(audios.read("recording-1").is_none());
        assert!(audios.read("recording-2").is_some());
    }

    #[test]
    fn a_recording_left_behind_is_deleted_and_one_in_use_is_not() {
        let folder = env::temp_dir().join(format!("openmic-left-behind-{}", process::id()));
        fs::create_dir_all(&folder).unwrap();
        let others = [
            "openmic-12.wav",
            "openmic-12-a.wav",
            "openmic--1.wav",
            "openmic-12-0.txt",
            "my-openmic-12-0.wav",
        ];
        for name in others
            .iter()
            .chain(&["openmic-12-0.wav", "openmic-12-1.wav"])
        {
            fs::write(folder.join(name), "a voice").unwrap();
        }
        // As in `temporary_file`, which shares it to be read.
        let in_use = File::open(folder.join("openmic-12-1.wav")).unwrap();

        delete_left_behind_in(&folder);

        assert!(!folder.join("openmic-12-0.wav").exists());
        assert!(folder.join("openmic-12-1.wav").exists());
        for name in others {
            assert!(folder.join(name).exists(), "{name}");
        }
        drop(in_use);
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_file_of_a_recording_has_a_name_that_is_known_when_the_app_opens() {
        let audio = recorded(7);
        assert!(is_of_recording(audio.path.file_name().unwrap()));
        // With the audio in use.
        delete_left_behind_in(audio.path.parent().unwrap());
        assert!(audio.path.exists());
    }

    #[test]
    fn only_a_recording_can_be_read() {
        let audios = Audios::default();
        let audio = recorded(7);
        let path = audio.path.to_str().unwrap().to_owned();
        audios.keep(7, audio);
        for reference in [path.as_str(), "recording-8", "7", ""] {
            assert_eq!(audios.read(reference), None, "{reference}");
        }
    }

    #[test]
    fn a_discarded_recording_gives_nothing() {
        let (recorder, events) = recorder(Ok(half_a_second()));
        recorder.start(1, false);
        recorder.discard(1);
        recorder.stop(1);
        recorder.start(2, false);
        assert!(matches!(next(&events), Event::Started(1)));
        assert!(matches!(next(&events), Event::Started(2)));
    }

    /// A file in a disk that gets full.
    struct FullDisk {
        file: File,
        bytes_left: usize,
    }

    impl Write for FullDisk {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if self.bytes_left == 0 {
                return Err(io::ErrorKind::StorageFull.into());
            }
            let written = self
                .file
                .write(&bytes[..bytes.len().min(self.bytes_left)])?;
            self.bytes_left -= written;
            Ok(written)
        }

        fn flush(&mut self) -> io::Result<()> {
            self.file.flush()
        }
    }

    impl Seek for FullDisk {
        fn seek(&mut self, position: io::SeekFrom) -> io::Result<u64> {
            self.file.seek(position)
        }
    }

    /// Half a second, which takes 16 KB.
    fn record_in_disk_with(bytes_left: usize) -> Result<Audio, Cause> {
        let (sender, samples) = channel();
        sender.send(half_a_second()).unwrap();
        drop(sender);
        let format = Format {
            channels: 2,
            sample_rate: 48_000,
        };
        let (path, file) = temporary_file().unwrap();
        let disk = FullDisk {
            file: file.try_clone().unwrap(),
            bytes_left,
        };
        let meter = Meter::new(format.sample_rate, false);
        write_to((path, file), disk, &samples, format, meter, |_| {})
    }

    #[test]
    fn what_was_recorded_until_the_disk_got_full_is_a_valid_wav() {
        // The last one is full only when the header is written again.
        for (bytes_left, samples) in [(10_001, 4_978), (44 + 3_200, 1_600), (16_044, 8_000)] {
            let audio = record_in_disk_with(bytes_left).unwrap();
            assert_eq!(
                audio.cut_by,
                Some(io::Error::from(io::ErrorKind::StorageFull).into())
            );
            assert_eq!(audio.duration, Duration::from_millis(samples / 16));
            assert_eq!(audio.loudness_db, -12);

            let audios = Audios::default();
            audios.keep(7, audio);
            let bytes = audios.read("recording-7").unwrap();
            assert_eq!(bytes.len() as u64, 44 + samples * 2);
            let mut wav = WavReader::new(bytes.as_slice()).unwrap();
            assert_eq!(wav.spec().sample_rate, 16_000);
            let heard: Vec<i16> = wav.samples().map(Result::unwrap).collect();
            assert_eq!(heard.len() as u64, samples);
            let expected = 0.25 * f32::from(i16::MAX);
            assert!((f32::from(heard[1_000]) - expected).abs() < 5.0);
        }
        assert_eq!(record_in_disk_with(1_000_000).unwrap().cut_by, None);
    }

    #[test]
    fn a_disk_with_no_room_for_a_sample_gives_no_audio() {
        for bytes_left in [0, 20, 44, 45] {
            assert!(record_in_disk_with(bytes_left).is_err(), "{bytes_left}");
        }
    }

    #[derive(Clone, Copy, PartialEq)]
    enum Dies {
        Opening,
        OnStarted,
        OnRecorded,
        Closing,
    }

    /// Its first capture may panic, and it knows how many are open.
    struct DyingMicrophone {
        dies: Dies,
        opened: AtomicU64,
        open: Arc<AtomicU64>,
    }

    struct DyingCapture {
        dies: bool,
        open: Arc<AtomicU64>,
        _samples: Sender<Vec<f32>>,
    }

    impl Microphone for DyingMicrophone {
        type Capture = DyingCapture;

        fn open(&self, samples: Sender<Vec<f32>>) -> Result<(DyingCapture, Format), Cause> {
            let is_first = self.opened.fetch_add(1, Ordering::SeqCst) == 0;
            assert!(!is_first || self.dies != Dies::Opening, "while it opens");
            samples.send(half_a_second()).unwrap();
            self.open.fetch_add(1, Ordering::SeqCst);
            let capture = DyingCapture {
                dies: is_first && self.dies == Dies::Closing,
                open: self.open.clone(),
                _samples: samples,
            };
            let format = Format {
                channels: 2,
                sample_rate: 48_000,
            };
            Ok((capture, format))
        }
    }

    impl Drop for DyingCapture {
        fn drop(&mut self) {
            self.open.fetch_sub(1, Ordering::SeqCst);
            assert!(!self.dies, "while it closes");
        }
    }

    #[test]
    fn after_a_panic_the_microphone_is_closed_and_the_next_recording_works() {
        for dies in [
            Dies::Opening,
            Dies::OnStarted,
            Dies::OnRecorded,
            Dies::Closing,
        ] {
            let open = Arc::new(AtomicU64::new(0));
            let microphone = DyingMicrophone {
                dies,
                opened: AtomicU64::new(0),
                open: open.clone(),
            };
            let (sender, events) = channel();
            let on_event = move |event: Event| {
                let dies_now = match event {
                    Event::Started(1) => dies == Dies::OnStarted,
                    Event::Recorded(1, _) => dies == Dies::OnRecorded,
                    _ => false,
                };
                assert!(!dies_now, "with the event");
                sender.send(event).unwrap();
            };
            let recorder = Recorder::spawn(microphone, on_event, |_| {}).unwrap();

            recorder.start(1, false);
            recorder.stop(1);
            if let Dies::OnRecorded | Dies::Closing = dies {
                assert!(matches!(next(&events), Event::Started(1)));
                assert!(matches!(next(&events), Event::Lost(1, _)));
            } else {
                assert!(matches!(next(&events), Event::Failed(1, _)));
            }
            assert_eq!(open.load(Ordering::SeqCst), 0);

            recorder.start(2, false);
            recorder.stop(2);
            assert!(matches!(next(&events), Event::Started(2)));
            assert!(matches!(next(&events), Event::Recorded(2, _)));
        }
    }

    #[test]
    fn a_microphone_that_does_not_open_is_a_failure() {
        let denied = Cause::from(cpal::Error::new(cpal::ErrorKind::PermissionDenied));
        let (recorder, events) = recorder(Err(denied.clone()));
        recorder.start(1, false);
        assert!(matches!(next(&events), Event::Failed(1, cause) if cause == denied));
    }
}
