//! Changes the sample rate of a sound, as it arrives. It is needed because cpal
//! does not convert the sample rate of WASAPI input.

use std::f64::consts::PI;

/// How many times the filter crosses zero on each side. More is a sharper cut.
const ZERO_CROSSINGS: f64 = 16.0;
/// How much of the band that fits in the new rate is kept.
const KEPT_BAND: f64 = 0.92;

/// A windowed sinc filter. It also removes what the new rate cannot carry,
/// which would otherwise come back as noise over the voice.
pub struct Resampler {
    /// The rates, without their common factor: `from` samples become `to`.
    from: usize,
    to: usize,
    /// One for each position that an output sample can have between two input
    /// samples. Each has `2 * half` weights.
    filters: Vec<Vec<f32>>,
    half: usize,
    /// The input that some output still needs.
    input: Vec<f32>,
    /// Where the filter of the next output starts in `input`, and which it is.
    next: usize,
    filter: usize,
}

impl Resampler {
    pub fn new(from: u32, to: u32) -> Self {
        let common = common_factor(from, to);
        let (from, to) = ((from / common) as usize, (to / common) as usize);
        // In cycles per input sample, twice the highest frequency that is kept.
        let band = KEPT_BAND * (to as f64 / from as f64).min(1.0);
        let half = (ZERO_CROSSINGS / band).ceil() as usize;
        let filters = (0..to)
            .map(|index| filter(index as f64 / to as f64, band, half))
            .collect();
        Self {
            from,
            to,
            filters,
            half,
            // Silence, so that the first output is at the first input.
            input: vec![0.0; half - 1],
            next: 0,
            filter: 0,
        }
    }

    pub fn push(&mut self, samples: &[f32]) -> Vec<f32> {
        self.input.extend(samples);
        let mut output = vec![];
        while let Some(input) = self.input.get(self.next..self.next + 2 * self.half) {
            let weights = &self.filters[self.filter];
            output.push(input.iter().zip(weights).map(|(a, b)| a * b).sum());
            self.filter += self.from;
            self.next += self.filter / self.to;
            self.filter %= self.to;
        }
        let used = self.next.min(self.input.len());
        self.input.drain(..used);
        self.next -= used;
        output
    }

    /// The output that was still waiting for more input.
    pub fn finish(mut self) -> Vec<f32> {
        self.push(&vec![0.0; self.half])
    }
}

/// `position` is that of the output, after the input sample at `half - 1`.
fn filter(position: f64, band: f64, half: usize) -> Vec<f32> {
    let weights: Vec<f64> = (0..2 * half)
        .map(|index| {
            let distance = index as f64 - (half as f64 - 1.0) - position;
            let window = 0.5 + 0.5 * (PI * distance / half as f64).cos();
            sinc(band * distance) * window
        })
        .collect();
    let sum: f64 = weights.iter().sum();
    weights.iter().map(|weight| (weight / sum) as f32).collect()
}

fn sinc(x: f64) -> f64 {
    if x == 0.0 {
        1.0
    } else {
        (PI * x).sin() / (PI * x)
    }
}

fn common_factor(a: u32, b: u32) -> u32 {
    if b == 0 { a } else { common_factor(b, a % b) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(frequency: f64, rate: u32) -> Vec<f32> {
        (0..rate)
            .map(|index| (2.0 * PI * frequency * f64::from(index) / f64::from(rate)).sin() as f32)
            .collect()
    }

    /// One second of a tone at `rate`, brought to 16 kHz in uneven pieces.
    fn resampled(frequency: f64, rate: u32) -> Vec<f32> {
        let mut resampler = Resampler::new(rate, 16_000);
        let mut output = vec![];
        for piece in tone(frequency, rate).chunks(441) {
            output.extend(resampler.push(piece));
        }
        output.extend(resampler.finish());
        output
    }

    /// The largest difference, away from the ends, where the tone is cut.
    fn difference(output: &[f32], expected: &[f32]) -> f32 {
        let pairs = output.iter().zip(expected).skip(100).take(15_800);
        pairs.map(|(a, b)| (a - b).abs()).fold(0.0, f32::max)
    }

    #[test]
    fn a_voice_keeps_its_pitch_its_volume_and_its_length() {
        for rate in [8_000, 16_000, 44_100, 48_000, 96_000] {
            for frequency in [200.0, 3_000.0] {
                let output = resampled(frequency, rate);
                assert!(output.len().abs_diff(16_000) <= 1, "{}", output.len());
                let difference = difference(&output, &tone(frequency, 16_000));
                assert!(difference < 0.01, "{rate}, {frequency}: {difference}");
            }
        }
    }

    #[test]
    fn what_does_not_fit_in_the_new_rate_is_removed() {
        for rate in [44_100, 48_000, 96_000] {
            let left = difference(&resampled(10_000.0, rate), &[0.0; 16_000]);
            assert!(left < 0.01, "{rate}: {left}");
        }
    }
}
