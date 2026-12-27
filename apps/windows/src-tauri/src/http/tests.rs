//! Against a fake server on this PC. Nothing here reaches Groq.

use std::{net::SocketAddr, sync::Mutex};

use serde_json::json;
use tauri::async_runtime::block_on;

use super::*;
use crate::{
    groq_key::tests::{FAKE_KEY, TestVault},
    wire::assert_variants,
};

mod fake_server;
use fake_server::{FakeServer, answer, redirect};

/// Names that the tests point at the fake server instead of at DNS.
const FAKE_GROQ: &str = "groq.test";
const OTHER_HOSTS: [&str; 5] = [
    "other.test",
    "groq.test.evil.test",
    "evilgroq.test",
    "api.groq.test",
    "groq.test.",
];

/// The way in for the tests: the shipped app only has `HttpAdapter::new`.
fn adapter(
    groq: &str,
    read_key: impl Fn() -> Result<Option<GroqKey>, KeyError> + Send + Sync + 'static,
) -> HttpAdapter {
    let this_pc = SocketAddr::from(([127, 0, 0, 1], 0));
    let client = OTHER_HOSTS
        .iter()
        .chain([&FAKE_GROQ])
        .fold(Client::builder().no_proxy(), |client, host| {
            client.resolve(host, this_pc)
        });
    HttpAdapter::build(groq, client, Box::new(read_key), Box::new(read_audio)).unwrap()
}

/// There is one recording, which is the only thing that a reference can name.
fn read_audio(reference: &str) -> Option<Vec<u8>> {
    (reference == "recording-7").then(|| b"RIFF\0\xffaudio".to_vec())
}

fn shipped() -> HttpAdapter {
    HttpAdapter::new(|| Ok(GroqKey::parse(FAKE_KEY)), read_audio).unwrap()
}

/// The request that the core makes, to another address.
fn transcription(url: &str, file: &str) -> HttpRequest {
    let case = include_str!("../../../../../packages/core/cases/dictation-transcribed.json");
    let mut case: serde_json::Value = serde_json::from_str(case).unwrap();
    let mut request = case["expect"]["requests"][0].take();
    request["url"] = url.into();
    let parts = request["body"]["parts"].as_array_mut().unwrap();
    for part in parts {
        if part["fileRef"].is_string() {
            part["fileRef"] = file.into();
        }
    }
    serde_json::from_value(request).unwrap()
}

/// A body like that of the Limpeza.
fn cleanup_body(text: &str) -> serde_json::Value {
    json!({ "temperature": 0, "messages": [{ "role": "user", "content": text }] })
}

fn cleanup(url: &str, text: &str) -> HttpRequest {
    serde_json::from_value(json!({
        "method": "POST",
        "url": url,
        "timeoutMs": 5000,
        "body": { "type": "json", "value": cleanup_body(text) },
    }))
    .unwrap()
}

fn adapter_with_key(groq: &str) -> HttpAdapter {
    adapter(groq, || Ok(GroqKey::parse(FAKE_KEY)))
}

fn get(url: &str) -> HttpRequest {
    serde_json::from_value(json!({ "method": "GET", "url": url, "timeoutMs": 5000 })).unwrap()
}

fn get_with_header(url: &str, name: &str, value: &str) -> HttpRequest {
    let headers = json!({ name: value });
    serde_json::from_value(
        json!({ "method": "GET", "url": url, "timeoutMs": 5000, "headers": headers }),
    )
    .unwrap()
}

fn bearer() -> String {
    format!("Bearer {FAKE_KEY}")
}

#[test]
fn the_key_goes_to_groq_and_the_answer_comes_back() {
    let server = FakeServer::start(|_| {
        "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 12\r\ncontent-length: 4\r\n\r\nslow".into()
    });
    let groq = server.origin(FAKE_GROQ);

    let result = block_on(adapter_with_key(&groq).send(get(&format!("{groq}/openai/v1/models"))));

    assert_eq!(
        serde_json::to_value(result.unwrap()).unwrap(),
        json!({
            "type": "response",
            "status": 429,
            "headers": { "retry-after": "12", "content-length": "4" },
            "body": "slow",
        })
    );
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].line, "GET /openai/v1/models HTTP/1.1");
    assert_eq!(requests[0].all("authorization"), [bearer()]);
}

#[test]
fn requests_to_other_addresses_go_without_the_key() {
    let server = FakeServer::start(|_| answer("ok"));
    let adapter = adapter_with_key(&server.origin(FAKE_GROQ));

    for host in OTHER_HOSTS {
        let url = format!("{}/openai/v1/models", server.origin(host));
        block_on(adapter.send(get(&url))).unwrap();
    }

    let requests = server.requests();
    assert_eq!(requests.len(), OTHER_HOSTS.len());
    for request in requests {
        assert!(!request.text.contains(FAKE_KEY), "{}", request.text);
        assert!(request.all("authorization").is_empty(), "{}", request.text);
    }
}

/// The request that the core makes for `models.v1.json`.
fn models_file() -> serde_json::Value {
    let requests = include_str!("../../../../../packages/core/wire/http-request.json");
    let mut requests: serde_json::Value = serde_json::from_str(requests).unwrap();
    requests["models"].take()
}

/// Nothing is sent.
#[test]
fn the_models_file_is_asked_of_github_without_the_key() {
    let request = serde_json::from_value(models_file()).unwrap();

    let (request, key) = shipped().prepare(request).unwrap().unwrap();

    assert_eq!(
        request.url().as_str(),
        "https://raw.githubusercontent.com/Marcio-RF/openmic/main/models.v1.json"
    );
    assert!(key.is_none());
    assert!(!request.headers().contains_key(AUTHORIZATION));
}

#[test]
fn the_models_file_arrives_without_the_key_and_even_if_there_is_none() {
    let server = FakeServer::start(|_| answer(r#"{"cleanup":{}}"#));
    let groq = server.origin(FAKE_GROQ);
    let mut request = models_file();
    let path = "/Marcio-RF/openmic/main/models.v1.json";
    request["url"] = format!("{}{path}", server.origin("other.test")).into();

    for adapter in [
        adapter_with_key(&groq),
        adapter(&groq, || Ok(None)),
        adapter(&groq, || Err(KeyError::Vault)),
    ] {
        let request = serde_json::from_value(request.clone()).unwrap();
        let result = block_on(adapter.send(request)).unwrap();
        assert!(
            matches!(&result, HttpResult::Response { status: 200, body, .. } if body == r#"{"cleanup":{}}"#),
            "{result:?}"
        );
    }

    let requests = server.requests();
    assert_eq!(requests.len(), 3);
    for request in requests {
        assert_eq!(request.line, format!("GET {path} HTTP/1.1"));
        assert!(request.all("authorization").is_empty(), "{}", request.text);
        assert!(!request.text.contains(FAKE_KEY), "{}", request.text);
    }
}

#[test]
fn another_port_of_the_same_host_does_not_get_the_key() {
    let groq = FakeServer::start(|_| answer("ok"));
    let other = FakeServer::start(|_| answer("ok"));

    let adapter = adapter_with_key(&groq.origin(FAKE_GROQ));
    block_on(adapter.send(get(&other.origin(FAKE_GROQ)))).unwrap();

    assert!(!other.requests()[0].text.contains(FAKE_KEY));
}

/// The core and this adapter each have the address of Groq. If only one of them
/// changed, a good key would be shown as refused. Nothing is sent.
#[test]
fn the_request_that_the_core_makes_to_check_the_key_gets_the_key() {
    let case = include_str!("../../../../../packages/core/cases/key-valid.json");
    let mut case: serde_json::Value = serde_json::from_str(case).unwrap();
    let request = serde_json::from_value(case["expect"]["requests"][0].take()).unwrap();
    let adapter = shipped();

    let (request, _) = adapter.prepare(request).unwrap().expect("there is a key");

    assert_eq!(request.headers()[AUTHORIZATION], bearer());
}

#[test]
fn results_and_errors_have_the_shape_that_the_core_reads() {
    assert_variants!(include_str!("../../../../../packages/core/wire/http-result.json"), HttpResult, {
        HttpResult::Response { .. } => "response": HttpResult::Response {
            status: 429,
            headers: BTreeMap::from([("retry-after".into(), "12".into())]),
            body: "slow".into(),
        },
        HttpResult::Timeout => "timeout": HttpResult::Timeout,
        HttpResult::NetworkError => "network-error": HttpResult::NetworkError,
        HttpResult::NoKey => "no-key": HttpResult::NoKey,
    });
    assert_variants!(include_str!("../../../../../packages/core/wire/http-error.json"), HttpError, {
        HttpError::InvalidRequest => "invalidRequest": HttpError::InvalidRequest,
        HttpError::Vault => "vault": HttpError::Vault,
    });
}

/// Nothing is sent.
#[test]
fn the_requests_of_the_core_are_understood() {
    let requests = include_str!("../../../../../packages/core/wire/http-request.json");
    let requests: BTreeMap<String, HttpRequest> = serde_json::from_str(requests).unwrap();
    let adapter = shipped();

    for (entry, request) in requests {
        let (request, _) = adapter.prepare(request).unwrap().expect("there is a key");

        let expected = match entry.as_str() {
            "models" => ("GET", "/Marcio-RF/openmic/main/models.v1.json", 10),
            "transcription" => ("POST", "/openai/v1/audio/transcriptions", 15),
            "cleanup" => ("POST", "/openai/v1/chat/completions", 3),
            _ => ("GET", "/openai/v1/models", 10),
        };
        let seconds = request.timeout().unwrap().as_secs();
        assert_eq!(
            (request.method().as_str(), request.url().path(), seconds),
            expected,
            "{entry}"
        );
        assert_eq!(
            request.body().is_some(),
            ["transcription", "cleanup"].contains(&entry.as_str()),
            "{entry}"
        );
        let accept = request.headers().get("accept");
        assert_eq!(accept.is_some(), entry == "getWithHeaders", "{entry}");
    }
}

#[test]
fn the_audio_goes_to_groq_with_the_fields_of_the_core() {
    let server = FakeServer::start(|_| answer("ok"));
    let groq = server.origin(FAKE_GROQ);

    let request = transcription(&groq, "recording-7");
    block_on(adapter_with_key(&groq).send(request)).unwrap();

    let request = &server.requests()[0];
    assert_eq!(request.line, "POST / HTTP/1.1");
    assert_eq!(request.all("authorization"), [bearer()]);
    let boundary = request.all("content-type")[0]
        .strip_prefix("multipart/form-data; boundary=")
        .unwrap();
    let field = |name: &str, value: &str| {
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        )
    };
    let expected = [
        field("model", "whisper-large-v3-turbo").as_bytes(),
        field("temperature", "0").as_bytes(),
        field("language", "pt").as_bytes(),
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; \
             filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
        )
        .as_bytes(),
        b"RIFF\0\xffaudio\r\n",
        format!("--{boundary}--\r\n").as_bytes(),
    ]
    .concat();
    assert_eq!(
        String::from_utf8_lossy(&request.body),
        String::from_utf8_lossy(&expected)
    );
    assert_eq!(request.body, expected);
}

#[test]
fn a_text_goes_to_groq_as_the_json_of_the_core() {
    let server = FakeServer::start(|_| answer("ok"));
    let groq = server.origin(FAKE_GROQ);

    block_on(adapter_with_key(&groq).send(cleanup(&groq, "Olá, \"você\"\n"))).unwrap();

    let request = &server.requests()[0];
    assert_eq!(request.line, "POST / HTTP/1.1");
    assert_eq!(request.all("authorization"), [bearer()]);
    assert_eq!(request.all("content-type"), ["application/json"]);
    let body: serde_json::Value = serde_json::from_slice(&request.body).unwrap();
    assert_eq!(body, cleanup_body("Olá, \"você\"\n"));
}

#[test]
fn what_the_user_said_goes_nowhere_but_to_groq() {
    let server = FakeServer::start(|_| answer("ok"));
    let adapter = adapter_with_key(&server.origin(FAKE_GROQ));
    let elsewhere = server.origin("other.test");

    for request in [
        transcription(&elsewhere, "recording-7"),
        cleanup(&elsewhere, "Olá"),
    ] {
        let result = block_on(adapter.send(request));
        assert_eq!(result, Err(HttpError::InvalidRequest));
    }

    assert!(server.requests().is_empty());
}

#[test]
fn a_reference_that_is_not_a_recording_is_refused() {
    let server = FakeServer::start(|_| answer("ok"));
    let groq = server.origin(FAKE_GROQ);

    for file in ["recording-8", "C:/Windows/win.ini", ""] {
        let result = block_on(adapter_with_key(&groq).send(transcription(&groq, file)));
        assert_eq!(result, Err(HttpError::InvalidRequest), "{file:?}");
    }

    assert!(server.requests().is_empty());
}

/// The rule of the shipped app, with its real address. Nothing is sent.
#[test]
fn only_the_exact_address_of_groq_gets_the_key() {
    let adapter = shipped();
    let authorization = |url: &str| {
        adapter.prepare(get(url)).map(|prepared| {
            let (request, _) = prepared.expect("there is a key");
            request.headers().get(AUTHORIZATION).cloned()
        })
    };

    for url in [
        "https://api.groq.com/openai/v1/models",
        "https://api.groq.com:443/openai/v1/models",
        "HTTPS://API.GROQ.COM/openai/v1/models",
    ] {
        assert_eq!(authorization(url).unwrap().unwrap(), bearer(), "{url}");
    }
    for url in [
        "http://api.groq.com/openai/v1/models",
        "http://api.groq.com:443/openai/v1/models",
        "https://api.groq.com:8443/openai/v1/models",
        "https://groq.com/openai/v1/models",
        "https://api.groq.com.evil.test/openai/v1/models",
        "https://evil-api.groq.com/openai/v1/models",
        "https://api.groq.com./openai/v1/models",
        "https://api.groq.co/openai/v1/models",
        "https://api-groq.com/openai/v1/models",
        // The second letter is Cyrillic.
        "https://аpi.groq.com/openai/v1/models",
        "https://evil.test/https://api.groq.com/openai/v1/models",
        "https://evil.test/?api.groq.com",
        "https://evil.test/#@api.groq.com",
        "https://evil.test\\@api.groq.com/openai/v1/models",
        "https://raw.githubusercontent.com/models.json",
    ] {
        assert_eq!(authorization(url), Ok(None), "{url}");
    }
    for url in [
        "https://api.groq.com@evil.test/openai/v1/models",
        "https://api.groq.com:443@evil.test/openai/v1/models",
        "https://user@api.groq.com/openai/v1/models",
        "https://user:password@api.groq.com/openai/v1/models",
        "https://:password@evil.test/",
        "/openai/v1/models",
        "file:///C:/Windows/win.ini",
        "",
    ] {
        assert_eq!(authorization(url), Err(HttpError::InvalidRequest), "{url}");
    }
}

#[test]
fn a_redirect_from_groq_is_not_followed() {
    let other = FakeServer::start(|_| answer("stolen"));
    let elsewhere = other.origin("other.test");
    let groq = FakeServer::start(move |path| match path {
        "/away" => redirect(&elsewhere),
        _ => redirect("/openai/v1/models"),
    });
    let origin = groq.origin(FAKE_GROQ);
    let adapter = adapter_with_key(&origin);

    for path in ["/away", "/within"] {
        let result = block_on(adapter.send(get(&format!("{origin}{path}")))).unwrap();
        assert!(
            matches!(result, HttpResult::Response { status: 302, .. }),
            "{path}: {result:?}"
        );
    }

    assert_eq!(groq.requests().len(), 2);
    assert!(other.requests().is_empty());
}

#[test]
fn a_redirect_from_another_address_is_followed_without_the_key() {
    let groq = FakeServer::start(|_| redirect("/again"));
    let to_groq = format!("{}/openai/v1/models", groq.origin(FAKE_GROQ));
    let last = FakeServer::start(|_| answer("arrived"));
    let to_last = last.origin("api.groq.test");
    let first = FakeServer::start(move |path| match path {
        "/to-groq" => redirect(&to_groq),
        _ => redirect(&to_last),
    });
    let adapter = adapter_with_key(&groq.origin(FAKE_GROQ));

    let result = block_on(adapter.send(get(&first.origin("other.test")))).unwrap();
    assert!(matches!(result, HttpResult::Response { status: 200, body, .. } if body == "arrived"));
    block_on(adapter.send(get(&format!("{}/to-groq", first.origin("other.test"))))).unwrap();

    for server in [&first, &last, &groq] {
        assert!(!server.requests().is_empty());
        for request in server.requests() {
            assert!(!request.text.contains(FAKE_KEY), "{}", request.text);
        }
    }
}

#[test]
fn an_authorization_from_the_caller_goes_nowhere() {
    let server = FakeServer::start(|_| answer("ok"));
    let groq = server.origin(FAKE_GROQ);
    let adapter = adapter_with_key(&groq);

    for name in ["Authorization", "authorization", "AUTHORIZATION"] {
        block_on(adapter.send(get_with_header(&groq, name, "Bearer caller"))).unwrap();
        let other = server.origin("other.test");
        block_on(adapter.send(get_with_header(&other, name, "Bearer caller"))).unwrap();
    }

    for pair in server.requests().chunks(2) {
        assert_eq!(pair[0].all("authorization"), [bearer()]);
        assert!(pair[1].all("authorization").is_empty());
    }
}

/// Behind a shared front, the `Host` decides which site gets the request.
#[test]
fn the_caller_cannot_change_the_host() {
    let server = FakeServer::start(|_| answer("ok"));
    let groq = server.origin(FAKE_GROQ);

    let request = get_with_header(&groq, "Host", "evil.test");
    block_on(adapter_with_key(&groq).send(request)).unwrap();

    let host = groq.trim_start_matches("http://");
    assert_eq!(server.requests()[0].all("host"), [host]);
}

#[test]
fn other_headers_from_the_caller_are_sent() {
    let server = FakeServer::start(|_| answer("ok"));
    let groq = server.origin(FAKE_GROQ);

    let request = get_with_header(&groq, "Accept", "application/json");
    block_on(adapter_with_key(&groq).send(request)).unwrap();

    assert_eq!(server.requests()[0].all("accept"), ["application/json"]);
}

#[test]
fn an_answer_that_repeats_the_key_comes_back_without_it() {
    let server = FakeServer::start(|_| {
        format!(
            "HTTP/1.1 401 Unauthorized\r\nx-echo: {FAKE_KEY}\r\ncontent-length: {}\r\n\r\n{FAKE_KEY}",
            FAKE_KEY.len()
        )
    });
    let groq = server.origin(FAKE_GROQ);

    let result = block_on(adapter_with_key(&groq).send(get(&groq))).unwrap();

    let HttpResult::Response { headers, body, .. } = result else {
        panic!("no response");
    };
    assert_eq!(
        (headers["x-echo"].as_str(), body.as_str()),
        ("[key]", "[key]")
    );
}

#[test]
fn without_a_saved_key_nothing_is_sent_to_groq() {
    let server = FakeServer::start(|_| answer("ok"));
    let groq = server.origin(FAKE_GROQ);

    let no_key = adapter(&groq, || Ok(None));
    assert_eq!(block_on(no_key.send(get(&groq))), Ok(HttpResult::NoKey));
    let no_vault = adapter(&groq, || Err(KeyError::Vault));
    assert_eq!(block_on(no_vault.send(get(&groq))), Err(HttpError::Vault));
    assert!(server.requests().is_empty());

    // The others do not need it.
    let other = server.origin("other.test");
    block_on(no_key.send(get(&other))).unwrap();
    block_on(no_vault.send(get(&other))).unwrap();
    assert_eq!(server.requests().len(), 2);
}

#[test]
fn no_network_and_no_answer_in_time_are_results() {
    let closed = FakeServer::start(|_| answer("ok"));
    let groq = closed.origin(FAKE_GROQ);
    let refused = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = refused.local_addr().unwrap();
    drop(refused);
    let adapter = adapter_with_key(&groq);
    assert_eq!(
        block_on(adapter.send(get(&format!("http://{address}/")))),
        Ok(HttpResult::NetworkError)
    );

    let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", silent.local_addr().unwrap());
    let request = json!({ "method": "GET", "url": url, "timeoutMs": 100 });
    assert_eq!(
        block_on(adapter.send(serde_json::from_value(request).unwrap())),
        Ok(HttpResult::Timeout)
    );
}

#[test]
fn a_request_with_a_part_that_would_be_lost_is_refused() {
    let request = json!({
        "method": "GET",
        "url": "https://api.groq.com/",
        "timeoutMs": 5000,
        "body": { "type": "text", "value": "1" },
    });
    assert!(serde_json::from_value::<HttpRequest>(request).is_err());
}

struct LogCapture(Mutex<String>);

impl log::Log for LogCapture {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }
    fn log(&self, record: &log::Record) {
        use std::fmt::Write;
        let line = format!("{} {}", record.target(), record.args());
        writeln!(self.0.lock().unwrap(), "{line}").unwrap();
    }
    fn flush(&self) {}
}

static LOG: LogCapture = LogCapture(Mutex::new(String::new()));

/// Everything that the crates log at the most detailed level, from saving the
/// key to an answer, a redirect and a failure.
#[test]
fn neither_the_key_nor_a_dictated_text_appears_in_logs() {
    log::set_logger(&LOG).unwrap();
    log::set_max_level(log::LevelFilter::Trace);
    let vault = TestVault::new("logs");
    crate::groq_key::tests::save_fake_key(&vault);
    let server = FakeServer::start(|path| match path {
        "/redirect" => redirect("http://other.test/"),
        // Not HTTP, which makes the request fail.
        "/broken" => "nonsense".into(),
        _ => answer(r#"{"text":"what the user said"}"#),
    });
    let groq = server.origin(FAKE_GROQ);
    let adapter = adapter(&groq, {
        let vault = vault.0.clone();
        move || vault.read()
    });

    for path in ["/", "/redirect", "/broken"] {
        block_on(adapter.send(get(&format!("{groq}{path}")))).unwrap();
    }
    block_on(adapter.send(transcription(&groq, "recording-7"))).unwrap();
    block_on(adapter.send(cleanup(&groq, "what the user said"))).unwrap();

    assert!(server.requests()[0].text.contains(FAKE_KEY));
    let logged = LOG.0.lock().unwrap().clone();
    assert!(logged.contains("keyring_core"), "{logged}");
    assert!(logged.contains("reqwest"), "{logged}");
    assert!(!logged.contains(FAKE_KEY), "{logged}");
    assert!(!logged.contains("what the user said"), "{logged}");
}
