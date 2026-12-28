//! How loud the user is speaking, for the wave of the Widget.

use std::mem;

/// The Widget gets a level this often.
const LEVELS_PER_SECOND: u32 = 20;
/// A voice lasts at least this many periods. A click of a key or of the mouse
/// does not, and must not pass for one.
const VOICE_PERIODS: usize = 3;
/// The sound of the start lasts 140 ms, so it is in at most this many periods.
const SOUND_PERIODS: usize = 4;
/// The microphone hears the sound this early in the recording, in periods. How
/// long Windows takes to play it depends on the PC.
const PERIODS_WITH_SOUND: u32 = 10;
/// In dBFS, and only for the wave: a quiet room is about the first, and a voice
/// near the microphone about the second.
const SILENCE_DB: f32 = -55.0;
const LOUD_DB: f32 = -15.0;

pub struct Meter {
    /// In samples.
    period: u32,
    heard: u32,
    sum_of_squares: f32,
    /// The loudest periods until now, from the loudest on.
    loudest: [f32; VOICE_PERIODS],
    /// The loudest of the periods that may have the sound of the start. They do
    /// not count as a voice, which lasts longer than the sound.
    set_aside: [f32; SOUND_PERIODS],
    /// How many of the next periods may have that sound.
    with_sound: u32,
}

impl Meter {
    /// `has_sound` is whether the app makes its sound when the recording starts.
    pub fn new(sample_rate: u32, has_sound: bool) -> Self {
        Self {
            period: (sample_rate / LEVELS_PER_SECOND).max(1),
            heard: 0,
            sum_of_squares: 0.0,
            loudest: [0.0; VOICE_PERIODS],
            set_aside: [0.0; SOUND_PERIODS],
            with_sound: if has_sound { PERIODS_WITH_SOUND } else { 0 },
        }
    }

    fn keep_if_loud(&mut self, mut rms: f32) {
        if self.with_sound > 0 {
            self.with_sound -= 1;
            // Whichever is left over is not of the sound.
            for aside in &mut self.set_aside {
                if rms > *aside {
                    mem::swap(&mut rms, aside);
                }
            }
        }
        let quietest = &mut self.loudest[VOICE_PERIODS - 1];
        *quietest = quietest.max(rms);
        self.loudest.sort_by(|one, other| other.total_cmp(one));
    }

    /// How loud the voice got in all that was heard, in dBFS.
    pub fn loudness_db(&self) -> i16 {
        decibels(self.loudest[VOICE_PERIODS - 1]).round() as i16
    }

    /// Gives the level of each period that these samples complete, from 0
    /// (silence) to 1 (loud).
    pub fn push(&mut self, samples: &[f32], mut on_level: impl FnMut(f32)) {
        for sample in samples {
            self.sum_of_squares += sample * sample;
            self.heard += 1;
            if self.heard == self.period {
                let rms = (self.sum_of_squares / self.period as f32).sqrt();
                on_level(level(rms));
                self.keep_if_loud(rms);
                self.heard = 0;
                self.sum_of_squares = 0.0;
            }
        }
    }
}

/// The ear hears ratios, so the scale is in decibels.
fn level(rms: f32) -> f32 {
    ((decibels(rms) - SILENCE_DB) / (LOUD_DB - SILENCE_DB)).clamp(0.0, 1.0)
}

fn decibels(rms: f32) -> f32 {
    20.0 * rms.max(f32::MIN_POSITIVE).log10()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn levels(meter: &mut Meter, samples: &[f32]) -> Vec<f32> {
        let mut levels = vec![];
        meter.push(samples, |level| levels.push(level));
        levels
    }

    #[test]
    fn there_are_twenty_levels_in_a_second_whatever_the_size_of_the_pieces() {
        let mut meter = Meter::new(48_000, false);
        let second = vec![0.1; 48_000];
        let count: usize = second
            .chunks(441)
            .map(|piece| levels(&mut meter, piece).len())
            .sum();
        assert_eq!(count, 20);
        assert_eq!(levels(&mut Meter::new(48_000, false), &second).len(), 20);
    }

    #[test]
    fn the_loudness_is_that_of_the_voice_and_not_of_the_silence_around_it_nor_of_a_click() {
        // One period of each amplitude: 0.01 is -40 dBFS, and 0.001 is -60.
        let loudness = |amplitudes: &[f32]| {
            let mut meter = Meter::new(48_000, false);
            for amplitude in amplitudes {
                levels(&mut meter, &[*amplitude, -amplitude].repeat(1_200));
            }
            meter.loudness_db()
        };
        let quiet = [0.001; 40];
        assert_eq!(loudness(&quiet), -60);
        assert_eq!(loudness(&[&quiet[..], &[0.01; 3], &quiet].concat()), -40);
        // It is not all in one piece, nor always as loud.
        assert_eq!(loudness(&[0.01, 0.001, 0.1, 0.001, 0.01]), -40);
        assert_eq!(loudness(&[&quiet[..], &[0.5; 2], &quiet].concat()), -60);
        assert!(loudness(&[0.0; 40]) <= -100);
        assert!(loudness(&[]) <= -100);
    }

    #[test]
    fn the_sound_of_the_start_is_no_voice_but_a_short_word_near_it_is() {
        // One period of each amplitude: 0.1 is -20 dBFS.
        let loudness = |has_sound, amplitudes: &[f32]| {
            let mut meter = Meter::new(48_000, has_sound);
            for amplitude in amplitudes {
                levels(&mut meter, &[*amplitude, -amplitude].repeat(1_200));
            }
            meter.loudness_db()
        };
        let quiet = [0.001; 40];
        let after = |periods: usize, sound: &[f32]| [&quiet[..periods], sound, &quiet].concat();
        for periods in [0, 2, 6] {
            assert_eq!(loudness(true, &after(periods, &[0.1; 4])), -60);
        }
        // Without the sound, nothing is left out.
        assert_eq!(loudness(false, &after(2, &[0.1; 4])), -20);
        // A word of 350 ms, said while the sound plays.
        assert_eq!(loudness(true, &after(1, &[0.01; 7])), -40);
        // One of 150 ms, after it.
        assert_eq!(
            loudness(
                true,
                &[&[0.1; 4][..], &quiet[..6], &[0.01; 3], &quiet].concat()
            ),
            -40
        );
    }

    #[test]
    fn a_voice_moves_the_level_between_silence_and_loud() {
        // The voice is at -35 dBFS, halfway.
        for (amplitude, expected) in [(0.0, 0.0), (0.001, 0.0), (0.01778, 0.5), (0.5, 1.0)] {
            let samples: Vec<f32> = [amplitude, -amplitude].repeat(1_200);
            let [level] = levels(&mut Meter::new(48_000, false), &samples)[..] else {
                panic!("one period");
            };
            assert!((level - expected).abs() < 0.01, "{amplitude}: {level}");
        }
    }
}
