//! What the core tells of the models: `packages/core/src/diagnosis.ts`. It goes
//! on to the diagnostics window as it came.
//!
//! The types are closed, so that nothing else gets there. It never goes to the
//! log.

use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Diagnosis {
    Dictation { dictation: DictationDiagnosis },
    ModelsFile { models_file: ModelsFileDiagnosis },
}

#[derive(Clone, Deserialize, Serialize)]
pub struct DictationDiagnosis {
    transcription: StepDiagnosis,
    cleanup: StepDiagnosis,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
enum StepDiagnosis {
    NotRun,
    Run {
        default_skipped: Option<SkippedModel>,
        failures: Vec<FailedTry>,
        answered_by: Option<AskedModel>,
    },
}

#[derive(Clone, Deserialize, Serialize)]
struct AskedModel {
    model: String,
    role: Role,
}

#[derive(Clone, Deserialize, Serialize)]
struct SkippedModel {
    model: String,
    because: SkipReason,
}

#[derive(Clone, Deserialize, Serialize)]
struct FailedTry {
    model: String,
    role: Role,
    failure: TryFailure,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Role {
    Default,
    Reserve,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum SkipReason {
    Offline,
    Limit,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum TryFailure {
    Timeout,
    NetworkError,
    NoKey,
    NotSent,
    Status { status: u16 },
    Unusable,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelsFileDiagnosis {
    in_use: ModelsInUse,
    last_read: Option<LastRead>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum ModelsInUse {
    Stored,
    Embedded,
}

#[derive(Clone, Deserialize, Serialize)]
struct LastRead {
    /// Milliseconds since the Unix epoch.
    at: u64,
    outcome: Option<ModelsFileRead>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum ModelsFileRead {
    Valid,
    Invalid,
    Status { status: u16 },
    NetworkError,
    Timeout,
    NotSent,
}

#[cfg(test)]
pub mod tests {
    use std::collections::BTreeMap;

    use serde::de::DeserializeOwned;

    use super::*;
    use crate::wire::assert_variants;

    /// What the core tells, by its type, as `src/native.ts` sends it.
    pub fn told(kind: &str) -> Diagnosis {
        let mut examples = read(include_str!("../../wire/diagnosis.json"));
        examples.remove(kind).unwrap()
    }

    #[track_caller]
    fn read<T: DeserializeOwned>(fixture: &str) -> BTreeMap<String, T> {
        serde_json::from_str(fixture).unwrap()
    }

    /// Compares the samples with the fixture, and reads each entry back.
    macro_rules! assert_crosses {
        ($file:literal, $enum:ty, $samples:tt) => {{
            let fixture = include_str!(concat!("../../wire/", $file, ".json"));
            assert_variants!(fixture, $enum, $samples);
            let sent: serde_json::Value = serde_json::from_str(fixture).unwrap();
            assert_eq!(serde_json::to_value(read::<$enum>(fixture)).unwrap(), sent);
        }};
    }

    #[test]
    fn a_diagnosis_goes_on_as_it_came() {
        assert_crosses!("diagnosis", Diagnosis, {
            Diagnosis::Dictation { .. } => "dictation": told("dictation"),
            Diagnosis::ModelsFile { .. } => "models-file": told("models-file"),
        });
        assert_crosses!("step-diagnosis", StepDiagnosis, {
            StepDiagnosis::NotRun => "not-run": StepDiagnosis::NotRun,
            StepDiagnosis::Run { .. } => "run": StepDiagnosis::Run {
                default_skipped: Some(SkippedModel {
                    model: "qwen/qwen3.8-27b".into(),
                    because: SkipReason::Limit,
                }),
                failures: vec![FailedTry {
                    model: "openai/gpt-oss-120b".into(),
                    role: Role::Reserve,
                    failure: TryFailure::Timeout,
                }],
                answered_by: None,
            },
        });
    }

    #[test]
    fn the_fixed_types_are_those_of_the_core() {
        assert_crosses!("model-role", Role, {
            Role::Default => "default": Role::Default,
            Role::Reserve => "reserve": Role::Reserve,
        });
        assert_crosses!("skip-reason", SkipReason, {
            SkipReason::Offline => "offline": SkipReason::Offline,
            SkipReason::Limit => "limit": SkipReason::Limit,
        });
        assert_crosses!("models-in-use", ModelsInUse, {
            ModelsInUse::Stored => "stored": ModelsInUse::Stored,
            ModelsInUse::Embedded => "embedded": ModelsInUse::Embedded,
        });
        assert_crosses!("try-failure", TryFailure, {
            TryFailure::Timeout => "timeout": TryFailure::Timeout,
            TryFailure::NetworkError => "network-error": TryFailure::NetworkError,
            TryFailure::NoKey => "no-key": TryFailure::NoKey,
            TryFailure::NotSent => "not-sent": TryFailure::NotSent,
            TryFailure::Status { .. } => "status": TryFailure::Status { status: 503 },
            TryFailure::Unusable => "unusable": TryFailure::Unusable,
        });
        assert_crosses!("models-file-read", ModelsFileRead, {
            ModelsFileRead::Valid => "valid": ModelsFileRead::Valid,
            ModelsFileRead::Invalid => "invalid": ModelsFileRead::Invalid,
            ModelsFileRead::Status { .. } => "status": ModelsFileRead::Status { status: 404 },
            ModelsFileRead::NetworkError => "network-error": ModelsFileRead::NetworkError,
            ModelsFileRead::Timeout => "timeout": ModelsFileRead::Timeout,
            ModelsFileRead::NotSent => "not-sent": ModelsFileRead::NotSent,
        });
    }
}
