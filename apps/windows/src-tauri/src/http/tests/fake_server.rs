//! A server on this PC that answers what the test says and keeps what it got.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
    thread,
};

#[derive(Clone)]
pub struct Received {
    pub line: String,
    /// The whole head, as it came.
    pub text: String,
    pub body: Vec<u8>,
}

impl Received {
    /// Every value of a header, so that a repeated one is noticed.
    pub fn all(&self, name: &str) -> Vec<&str> {
        self.text
            .lines()
            .filter_map(|line| line.split_once(": "))
            .filter(|(found, _)| found.eq_ignore_ascii_case(name))
            .map(|(_, value)| value)
            .collect()
    }
}

pub struct FakeServer {
    port: u16,
    received: Arc<Mutex<Vec<Received>>>,
}

impl FakeServer {
    /// `respond` gets the path and gives the whole response, as text.
    #[expect(clippy::disallowed_methods, reason = "a thread of the test")]
    pub fn start(respond: impl Fn(&str) -> String + Send + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let received = Arc::new(Mutex::new(Vec::new()));
        let log = received.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(&stream);
                let text: String = reader
                    .by_ref()
                    .lines()
                    .map_while(Result::ok)
                    .take_while(|line| !line.is_empty())
                    .map(|line| line + "\n")
                    .collect();
                let line = text.lines().next().unwrap_or_default().to_owned();
                let path = line.split(' ').nth(1).unwrap_or_default().to_owned();
                let mut received = Received {
                    line,
                    text,
                    body: vec![],
                };
                let length = received
                    .all("content-length")
                    .first()
                    .map_or(0, |length| length.parse().unwrap());
                let _ = reader.take(length).read_to_end(&mut received.body);
                log.lock().unwrap().push(received);
                let _ = stream.write_all(respond(&path).as_bytes());
            }
        });
        Self { port, received }
    }

    pub fn origin(&self, host: &str) -> String {
        format!("http://{host}:{}", self.port)
    }

    pub fn requests(&self) -> Vec<Received> {
        self.received.lock().unwrap().clone()
    }
}

pub fn answer(body: &str) -> String {
    let length = body.len();
    format!("HTTP/1.1 200 OK\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n{body}")
}

pub fn redirect(location: &str) -> String {
    format!(
        "HTTP/1.1 302 Found\r\nlocation: {location}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
    )
}
