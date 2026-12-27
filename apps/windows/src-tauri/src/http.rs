//! The HTTP port of the core. It is the only place that sends the Groq key, and
//! only in requests to the fixed address of Groq. Besides this, only
//! `groq_key.rs` reads the key: to show its last 4 characters, to confirm a save
//! and to tell whether there is one.

use std::{
    collections::{BTreeMap, HashMap},
    time::Duration,
};

use reqwest::{
    Client, ClientBuilder, Request, Response, Url,
    header::{AUTHORIZATION, HOST, HeaderMap},
    multipart::{Form, Part},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::groq_key::{GroqKey, KeyError};

const GROQ: &str = "https://api.groq.com";

/// `HttpRequest` in `packages/core/src/ports.ts`, without what no operation of
/// the core uses yet: such a request is refused, not sent without a part.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HttpRequest {
    method: Method,
    url: String,
    timeout_ms: u64,
    #[serde(default)]
    headers: HashMap<String, String>,
    body: Option<Body>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum Method {
    Get,
    Post,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Body {
    Json { value: serde_json::Value },
    Multipart { parts: Vec<BodyPart> },
}

#[derive(Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase", deny_unknown_fields)]
enum BodyPart {
    Text { name: String, value: String },
    File { name: String, file_ref: String },
}

/// `HttpResult` in `packages/core/src/ports.ts`.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum HttpResult {
    Response {
        status: u16,
        headers: BTreeMap<String, String>,
        body: String,
    },
    Timeout,
    NetworkError,
    NoKey,
}

/// `HttpError` in `packages/core/src/ports.ts`. The request was not sent, which
/// says nothing about the request itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HttpError {
    InvalidRequest,
    Vault,
}

type ReadKey = Box<dyn Fn() -> Result<Option<GroqKey>, KeyError> + Send + Sync>;
/// Gives the audio of a recording by its reference. `None` if there is none.
type ReadAudio = Box<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

pub struct HttpAdapter {
    client: Client,
    groq: Url,
    read_key: ReadKey,
    read_audio: ReadAudio,
}

impl HttpAdapter {
    pub fn new(
        read_key: impl Fn() -> Result<Option<GroqKey>, KeyError> + Send + Sync + 'static,
        read_audio: impl Fn(&str) -> Option<Vec<u8>> + Send + Sync + 'static,
    ) -> reqwest::Result<Self> {
        Self::build(
            GROQ,
            Client::builder(),
            Box::new(read_key),
            Box::new(read_audio),
        )
    }

    fn build(
        groq: &str,
        client: ClientBuilder,
        read_key: ReadKey,
        read_audio: ReadAudio,
    ) -> reqwest::Result<Self> {
        let groq = Url::parse(groq).expect("the address of Groq is valid");
        let client = client
            .user_agent("OpenMic")
            .redirect(redirects_except_from(groq.clone()))
            .build()?;
        Ok(Self {
            client,
            groq,
            read_key,
            read_audio,
        })
    }

    pub async fn send(&self, request: HttpRequest) -> Result<HttpResult, HttpError> {
        let Some((request, key)) = self.prepare(request)? else {
            return Ok(HttpResult::NoKey);
        };
        let received = match self.client.execute(request).await {
            Ok(response) => receive(response, key.as_ref()).await,
            Err(error) => Err(error),
        };
        Ok(received.unwrap_or_else(|error| {
            if error.is_timeout() {
                HttpResult::Timeout
            } else {
                HttpResult::NetworkError
            }
        }))
    }

    /// The request as it goes out, with the key that it carries. `None` if it
    /// needs a key and there is none.
    fn prepare(
        &self,
        request: HttpRequest,
    ) -> Result<Option<(Request, Option<GroqKey>)>, HttpError> {
        let url = Url::parse(&request.url).map_err(|_| HttpError::InvalidRequest)?;
        // They would become an `Authorization` header.
        if !url.username().is_empty() || url.password().is_some() {
            return Err(HttpError::InvalidRequest);
        }
        let to_groq = url.origin() == self.groq.origin();
        let method = match request.method {
            Method::Get => reqwest::Method::GET,
            Method::Post => reqwest::Method::POST,
        };
        let mut prepared = self
            .client
            .request(method, url)
            .timeout(Duration::from_millis(request.timeout_ms))
            .headers(caller_headers(&request.headers)?);
        // What the user said only goes to Groq, whatever the webview asks for.
        if request.body.is_some() && !to_groq {
            return Err(HttpError::InvalidRequest);
        }
        prepared = match request.body {
            Some(Body::Json { value }) => prepared.json(&value),
            Some(Body::Multipart { parts }) => prepared.multipart(self.form(parts)?),
            None => prepared,
        };
        let mut prepared = prepared.build().map_err(|_| HttpError::InvalidRequest)?;
        if !to_groq {
            return Ok(Some((prepared, None)));
        }
        let Some(key) = (self.read_key)().map_err(|_| HttpError::Vault)? else {
            return Ok(None);
        };
        prepared
            .headers_mut()
            .insert(AUTHORIZATION, key.authorization());
        Ok(Some((prepared, Some(key))))
    }

    fn form(&self, parts: Vec<BodyPart>) -> Result<Form, HttpError> {
        parts.into_iter().try_fold(Form::new(), |form, part| {
            Ok(match part {
                BodyPart::Text { name, value } => form.text(name, value),
                BodyPart::File { name, file_ref } => {
                    let audio = (self.read_audio)(&file_ref).ok_or(HttpError::InvalidRequest)?;
                    // Groq tells the format by the extension.
                    let part = Part::bytes(audio)
                        .file_name("audio.wav")
                        .mime_str("audio/wav")
                        .expect("the type is valid");
                    form.part(name, part)
                }
            })
        })
    }
}

/// Without those that decide who asks and which site answers.
fn caller_headers(headers: &HashMap<String, String>) -> Result<HeaderMap, HttpError> {
    let mut headers = HeaderMap::try_from(headers).map_err(|_| HttpError::InvalidRequest)?;
    headers.remove(AUTHORIZATION);
    headers.remove(HOST);
    Ok(headers)
}

/// A redirect from Groq comes back as the answer. The API has none, and
/// following one would take the request, with its text or audio, elsewhere.
fn redirects_except_from(groq: Url) -> Policy {
    Policy::custom(move |attempt| {
        let from_groq = |url: &Url| url.origin() == groq.origin();
        if attempt.previous().iter().any(from_groq) {
            attempt.stop()
        } else if attempt.previous().len() > 5 {
            attempt.error("too many redirects")
        } else {
            attempt.follow()
        }
    })
}

/// If the answer repeats the key, it stops here: what this returns goes to the
/// webview.
async fn receive(response: Response, key: Option<&GroqKey>) -> reqwest::Result<HttpResult> {
    let redact = |text: String| match key {
        Some(key) => key.redact(text),
        None => text,
    };
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| {
            let value = String::from_utf8_lossy(value.as_bytes()).into_owned();
            (name.to_string(), redact(value))
        })
        .collect();
    let body = redact(response.text().await?);
    Ok(HttpResult::Response {
        status,
        headers,
        body,
    })
}

#[tauri::command]
pub async fn send_http(
    http: State<'_, HttpAdapter>,
    request: HttpRequest,
) -> Result<HttpResult, HttpError> {
    http.send(request).await
}

#[cfg(test)]
mod tests;
