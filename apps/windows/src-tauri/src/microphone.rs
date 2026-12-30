//! The default microphone of Windows.

use std::sync::mpsc::{Sender, channel};

use cpal::{
    Device, Error, ErrorKind, FromSample, SampleFormat, SizedSample, Stream, SupportedStreamConfig,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};

use crate::{
    cause::Cause,
    log_file::{self, Line},
    recorder::{Format, Microphone},
    threads::{self, ThreadName},
};

pub struct DefaultMicrophone;

impl Microphone for DefaultMicrophone {
    /// Dropping it stops the capture and, with it, the sender of the samples.
    type Capture = Stream;

    fn open(&self, samples: Sender<Vec<f32>>) -> Result<(Stream, Format), Cause> {
        open(samples).map_err(Cause::from)
    }
}

fn open(samples: Sender<Vec<f32>>) -> Result<(Stream, Format), Error> {
    let device = cpal::default_host()
        .default_input_device()
        .ok_or(ErrorKind::DeviceNotAvailable)?;
    // The one in which Windows already has the sound: it converts no other.
    let config = device.default_input_config()?;
    let format = Format {
        channels: config.channels(),
        sample_rate: config.sample_rate(),
    };
    let stream = match config.sample_format() {
        SampleFormat::F32 => capture::<f32>(&device, config, samples),
        SampleFormat::I16 => capture::<i16>(&device, config, samples),
        SampleFormat::I24 => capture::<cpal::I24>(&device, config, samples),
        SampleFormat::I32 => capture::<i32>(&device, config, samples),
        _ => Err(ErrorKind::UnsupportedConfig.into()),
    }?;
    stream.play()?;
    Ok((stream, format))
}

fn capture<T>(
    device: &Device,
    config: SupportedStreamConfig,
    samples: Sender<Vec<f32>>,
) -> Result<Stream, Error>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    // The log may wait for the disk, and the thread of the capture would lose
    // audio meanwhile. This one ends when the capture is gone. Without it, only
    // those lines of the log are lost.
    let (failed, causes) = channel();
    let _ = threads::spawn(ThreadName::MICROPHONE_LOG, move || {
        for cause in causes {
            log_file::log(&Line::MicrophoneFailed(cause));
        }
    });
    device.build_input_stream(
        config.into(),
        move |data: &[T], _: &_| {
            // It only fails if the recording is gone.
            let _ = samples.send(data.iter().map(|sample| sample.to_sample()).collect());
        },
        // What was heard until then is still used.
        move |error| {
            let _ = failed.send(Cause::from(error));
        },
        None,
    )
}
