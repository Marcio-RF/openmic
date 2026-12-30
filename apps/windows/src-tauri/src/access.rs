//! Tests which window can call which command of the app. A command that its
//! window is not granted still builds, and only fails when it is called.

use std::collections::BTreeSet;

use tauri::{Context, Wry, ipc::Origin};

use crate::screens::{DIAGNOSTICS, SETTINGS, WIDGET};

const ACCESS: [(&str, &[&str]); 20] = [
    ("interface_language", &[SETTINGS, WIDGET, DIAGNOSTICS]),
    ("saved_groq_key", &[SETTINGS]),
    ("save_groq_key", &[SETTINGS]),
    ("send_http", &[SETTINGS]),
    ("system_language", &[SETTINGS]),
    ("read_document", &[SETTINGS]),
    ("write_document", &[SETTINGS]),
    ("copy_text", &[SETTINGS]),
    ("save_dictionary_file", &[SETTINGS]),
    ("open_dictionary_file", &[SETTINGS]),
    ("apply_settings", &[SETTINGS]),
    ("finish_dictation", &[SETTINGS]),
    ("record_diagnosis", &[SETTINGS]),
    ("widget_state", &[WIDGET]),
    ("finish_recording", &[WIDGET]),
    ("cancel_dictation", &[WIDGET]),
    ("act_on_error", &[WIDGET]),
    ("discard_error", &[WIDGET]),
    ("diagnostics", &[DIAGNOSTICS]),
    ("clear_diagnostics", &[DIAGNOSTICS]),
];

/// The commands that `src/native.ts` calls.
fn called_by_the_webview() -> BTreeSet<String> {
    commands_called_in(include_str!("../../src/native.ts"))
}

/// The text in each `invoke("...")` or `invoke<...>("...")`. Panics at any other
/// use of `invoke`, except its import, so that no command is left out.
fn commands_called_in(source: &str) -> BTreeSet<String> {
    let code = without_comments(source)
        .replacen("import { invoke } from", "", 1)
        // Its `>` does not close a type argument.
        .replace("=>", "");
    let in_a_name = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    code.match_indices("invoke")
        .map(|(at, invoke)| (&code[..at], &code[at + invoke.len()..]))
        .filter(|(before, after)| !before.ends_with(in_a_name) && !after.starts_with(in_a_name))
        .map(|(_, after)| {
            command_of_the_call(after).unwrap_or_else(|| {
                let call: String = after.chars().take(60).collect();
                panic!("the name of a command must be a \"text\" in the call: invoke{call}")
            })
        })
        .collect()
}

/// Takes what comes after `invoke`.
fn command_of_the_call(after: &str) -> Option<String> {
    let mut depth = 0;
    let arguments = after.trim_start().trim_start_matches(|c| {
        let in_the_type = depth > 0 || c == '<';
        match c {
            '<' => depth += 1,
            '>' if in_the_type => depth -= 1,
            _ => {}
        }
        in_the_type
    });
    let name = arguments.trim_start().strip_prefix('(')?.trim_start();
    let (name, rest) = name.strip_prefix('"')?.split_once('"')?;
    rest.trim_start()
        .starts_with([',', ')'])
        .then(|| name.to_owned())
}

fn without_comments(source: &str) -> String {
    let mut code = String::new();
    let mut rest = source;
    while let Some(first) = rest.chars().next() {
        let is_comment = rest.starts_with("//") || rest.starts_with("/*");
        let end = match first {
            '/' if rest.starts_with("//") => rest.find('\n'),
            '/' if is_comment => rest[2..].find("*/").map(|at| at + 4),
            // A `//` in a text is not a comment.
            '"' | '\'' | '`' => rest[1..].find(first).map(|at| at + 2),
            _ => Some(first.len_utf8()),
        };
        let (part, after) = rest.split_at(end.unwrap_or(rest.len()));
        code.push_str(if is_comment { " " } else { part });
        rest = after;
    }
    code
}

/// The commands that `main.rs` registers.
fn handled_by_the_app() -> BTreeSet<String> {
    let main = without_comments(include_str!("main.rs"));
    let (_, list) = main.split_once("generate_handler![").unwrap();
    let (list, _) = list.split_once(']').unwrap();
    list.split(',')
        .filter_map(|path| path.trim().rsplit("::").next())
        .filter(|command| !command.is_empty())
        .map(str::to_owned)
        .collect()
}

/// The commands of the manifest that `build.rs` declares, as it was built.
fn declared_in_the_manifest() -> BTreeSet<String> {
    let manifests = include_str!(concat!(env!("OUT_DIR"), "/acl-manifests.json"));
    let manifests: serde_json::Value = serde_json::from_str(manifests).unwrap();
    manifests["__app-acl__"]["permissions"]
        .as_object()
        .expect("build.rs declares no commands: every window can call them all")
        .values()
        .flat_map(|permission| permission["commands"]["allow"].as_array().unwrap())
        .map(|command| command.as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn the_manifest_has_the_commands_that_the_webview_calls() {
    assert_eq!(declared_in_the_manifest(), called_by_the_webview());
}

#[test]
fn the_app_handles_the_commands_that_the_webview_calls() {
    assert_eq!(handled_by_the_app(), called_by_the_webview());
}

#[test]
fn each_window_can_call_only_its_own_commands() {
    let mut context: Context<Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();

    let commands: BTreeSet<_> = ACCESS
        .iter()
        .map(|(command, _)| (*command).to_owned())
        .collect();
    assert_eq!(commands, called_by_the_webview());
    for (command, expected) in ACCESS {
        let granted: Vec<_> = [SETTINGS, WIDGET, DIAGNOSTICS]
            .into_iter()
            .filter(|window| {
                authority
                    .resolve_access(command, window, window, &Origin::Local)
                    .is_some()
            })
            .collect();
        assert_eq!(granted, expected, "{command}");
    }
}

/// The effects of a Ditado wait for the main thread, a copy waits for other apps,
/// a dialog waits for the user, and in development that thread prints the message
/// of a panic, which could have the Groq key or what the user said.
#[test]
fn the_commands_that_wait_or_take_a_secret_are_not_on_the_main_thread() {
    let sources = [
        include_str!("desktop.rs"),
        include_str!("dictation.rs"),
        include_str!("dictionary_file.rs"),
        include_str!("groq_key.rs"),
    ];
    let on_the_main_thread: Vec<_> = sources
        .iter()
        .flat_map(|source| source.split("#[tauri::command").skip(1))
        .filter(|command| !command.starts_with("(async)]"))
        .map(|command| {
            let (_, name) = command.split_once("fn ").unwrap();
            name.split('(').next().unwrap()
        })
        .collect();
    // It only reads the state.
    assert_eq!(on_the_main_thread, ["widget_state"]);
}

#[test]
fn the_commands_are_found_in_any_form_of_the_call() {
    let source = r#"
        import { invoke } from "@tauri-apps/api/core";
        /* invoke("block") */ // invoke("line")
        const site = "https://a.test"; invoke("plain");
        invoke<Map<string, (a: Array<number>) => void>>(
            // Why.
            "generic",
            { on },
        );
        reinvoke(name); invoked(name);
    "#;
    let expected = ["generic", "plain"].map(str::to_owned);
    assert_eq!(commands_called_in(source), BTreeSet::from(expected));
}

#[test]
fn a_command_without_its_name_in_the_call_is_not_ignored() {
    for source in [
        "invoke(name)",
        "invoke<Key>(name)",
        r#"invoke("a" + b)"#,
        "const call = invoke;",
    ] {
        let found = std::panic::catch_unwind(|| commands_called_in(source));
        assert!(found.is_err(), "{source}: {found:?}");
    }
}
