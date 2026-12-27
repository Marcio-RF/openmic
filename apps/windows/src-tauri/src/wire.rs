//! For the tests: compares what goes to the webview with the fixtures that the
//! tests in TypeScript also read.

use serde_json::{Map, Value};

/// The fixture must have exactly these entries.
#[track_caller]
pub fn assert_same<const N: usize>(fixture: &str, sent: [(&str, Value); N]) {
    let fixture: Value = serde_json::from_str(fixture).unwrap();
    let entries: Map<String, Value> = sent
        .into_iter()
        .map(|(name, value)| (name.to_owned(), value))
        .collect();
    assert_eq!(entries.len(), N, "two samples have the same name");
    assert_eq!(Value::Object(entries), fixture);
}

/// Compares a sample of each variant of an enum with its entry in a fixture:
/// `pattern => "entry": sample`. The `match` makes it not compile while a
/// variant has no sample.
macro_rules! assert_variants {
    ($fixture:expr, $enum:ty, { $($variant:pat => $entry:literal: $sample:expr,)+ }) => {{
        let entry = |sample: &$enum| match sample { $($variant => $entry,)+ };
        crate::wire::assert_same(
            $fixture,
            [$({
                let sample: $enum = $sample;
                (entry(&sample), serde_json::to_value(&sample).unwrap())
            }),+],
        );
    }};
}
pub(crate) use assert_variants;
