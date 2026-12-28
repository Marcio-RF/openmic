//! The short sounds of the beginning and the end of a recording. They are made
//! here, so there is no audio file in the app.

use std::{f32::consts::TAU, io::Cursor, sync::LazyLock};

use hound::{SampleFormat, WavSpec, WavWriter};
use windows::{
    Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT},
    core::PCWSTR,
};

use crate::{
    log_file::{self, Line},
    session::Sound,
};

const SAMPLE_RATE: u32 = 44_100;
const NOTE_SECONDS: f32 = 0.07;
/// Of the full scale. The microphone may hear it, so it is quiet.
const VOLUME: f32 = 0.15;
/// In Hz: E5 and A5.
const LOW: f32 = 659.3;
const HIGH: f32 = 880.0;

// Windows reads them while they play, so they live for as long as the app.
static STARTED: LazyLock<Vec<u8>> = LazyLock::new(|| wav([LOW, HIGH]));
static FINISHED: LazyLock<Vec<u8>> = LazyLock::new(|| wav([HIGH, LOW]));

/// Returns at once, and takes the place of a sound that is still playing.
pub fn play(sound: Sound) {
    let wav = match sound {
        Sound::RecordingStarted => &*STARTED,
        Sound::RecordingFinished => &*FINISHED,
    };
    // SAFETY: with SND_MEMORY it is the address of a WAV, which is never freed.
    let playing = unsafe {
        PlaySoundW(
            PCWSTR(wav.as_ptr().cast()),
            None,
            SND_MEMORY | SND_ASYNC | SND_NODEFAULT,
        )
    };
    if !playing.as_bool() {
        log_file::log(&Line::SoundNotPlayed);
    }
}

fn wav(notes: [f32; 2]) -> Vec<u8> {
    let spec = WavSpec {
        channels: 1,
        sample_rate: SAMPLE_RATE,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut bytes = Cursor::new(vec![]);
    let mut wav = WavWriter::new(&mut bytes, spec).expect("memory takes a WAV");
    for note in notes {
        for sample in tone(note) {
            wav.write_sample((sample * f32::from(i16::MAX)) as i16)
                .expect("memory takes a WAV");
        }
    }
    wav.finalize().expect("memory takes a WAV");
    bytes.into_inner()
}

/// It begins and ends in silence, so that it does not click.
fn tone(frequency: f32) -> impl Iterator<Item = f32> {
    let samples = (NOTE_SECONDS * SAMPLE_RATE as f32) as u16;
    (0..samples).map(move |sample| {
        let progress = f32::from(sample) / f32::from(samples);
        let seconds = f32::from(sample) / SAMPLE_RATE as f32;
        let fade = (progress * TAU / 2.0).sin();
        VOLUME * fade * (seconds * frequency * TAU).sin()
    })
}

#[cfg(test)]
mod tests {
    use hound::WavReader;

    use super::*;
    use crate::level::Meter;

    /// How loud a recording is with only this sound in it.
    fn loudness_with(sound: &[u8], after_ms: usize, has_sound: bool) -> i16 {
        let mut meter = Meter::new(SAMPLE_RATE, has_sound);
        let silence = |ms: usize| vec![0.0; SAMPLE_RATE as usize * ms / 1_000];
        let sound = WavReader::new(sound).unwrap().into_samples::<i16>();
        let sound = sound.map(|sample| f32::from(sample.unwrap()) / f32::from(i16::MAX));
        let heard = [silence(after_ms), sound.collect(), silence(1_000)].concat();
        meter.push(&heard, |_| {});
        meter.loudness_db()
    }

    #[test]
    fn a_recording_with_only_the_sound_of_the_start_is_silent() {
        for after_ms in [0, 25, 90, 140, 300] {
            assert!(loudness_with(&STARTED, after_ms, true) < -100, "{after_ms}");
            assert!(loudness_with(&STARTED, after_ms, false) > -40, "{after_ms}");
        }
    }

    #[test]
    fn each_sound_is_a_short_and_quiet_wav_of_its_own() {
        for sound in [&*STARTED, &*FINISHED] {
            let mut wav = WavReader::new(sound.as_slice()).unwrap();
            let seconds = wav.duration() as f32 / wav.spec().sample_rate as f32;
            assert!((0.1..0.2).contains(&seconds), "{seconds}");
            let samples: Vec<i16> = wav.samples().map(Result::unwrap).collect();
            let loudest = samples.iter().map(|sample| sample.unsigned_abs()).max();
            assert!((3_000..6_000).contains(&loudest.unwrap()), "{loudest:?}");
        }
        assert_ne!(*STARTED, *FINISHED);
    }
}
