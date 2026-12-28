//! How loud the user is speaking, for the wave of the Widget.

/// The Widget gets a level this often.
const LEVELS_PER_SECOND: u32 = 20;
/// In dBFS: a quiet room is about the first, and a voice near the microphone
/// about the second.
const SILENCE_DB: f32 = -55.0;
const LOUD_DB: f32 = -15.0;

pub struct Meter {
    /// In samples.
    period: u32,
    heard: u32,
    sum_of_squares: f32,
}

impl Meter {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            period: (sample_rate / LEVELS_PER_SECOND).max(1),
            heard: 0,
            sum_of_squares: 0.0,
        }
    }

    /// Gives the level of each period that these samples complete, from 0
    /// (silence) to 1 (loud).
    pub fn push(&mut self, samples: &[f32], mut on_level: impl FnMut(f32)) {
        for sample in samples {
            self.sum_of_squares += sample * sample;
            self.heard += 1;
            if self.heard == self.period {
                on_level(level((self.sum_of_squares / self.period as f32).sqrt()));
                self.heard = 0;
                self.sum_of_squares = 0.0;
            }
        }
    }
}

/// The ear hears ratios, so the scale is in decibels.
fn level(rms: f32) -> f32 {
    let db = 20.0 * rms.max(f32::MIN_POSITIVE).log10();
    ((db - SILENCE_DB) / (LOUD_DB - SILENCE_DB)).clamp(0.0, 1.0)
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
        let mut meter = Meter::new(48_000);
        let second = vec![0.1; 48_000];
        let count: usize = second
            .chunks(441)
            .map(|piece| levels(&mut meter, piece).len())
            .sum();
        assert_eq!(count, 20);
        assert_eq!(levels(&mut Meter::new(48_000), &second).len(), 20);
    }

    #[test]
    fn a_voice_moves_the_level_between_silence_and_loud() {
        // The voice is at -35 dBFS, halfway.
        for (amplitude, expected) in [(0.0, 0.0), (0.001, 0.0), (0.01778, 0.5), (0.5, 1.0)] {
            let samples: Vec<f32> = [amplitude, -amplitude].repeat(1_200);
            let [level] = levels(&mut Meter::new(48_000), &samples)[..] else {
                panic!("one period");
            };
            assert!((level - expected).abs() < 0.01, "{amplitude}: {level}");
        }
    }
}
