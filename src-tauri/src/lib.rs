mod place;
mod roster;
mod server;
mod settings;
mod shape;
mod signal;

use serde_json::Value;
use settings::{hooks_snippet, Store};
use signal::Signal;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State, WebviewWindow, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_window_state::StateFlags;

const SWITCH_SHORTCUT: &str = "CmdOrCtrl+Alt+O";

/// Signals that arrive before the page is ready. `None` once it is.
struct Early(Mutex<Option<Vec<Signal>>>);

#[tauri::command]
fn ready(early: State<Early>) -> Vec<Signal> {
    early.0.lock().unwrap().take().unwrap_or_default()
}

#[tauri::command]
fn load_ui(store: State<Mutex<Store>>) -> Value {
    store.lock().unwrap().settings.ui.clone()
}

#[tauri::command]
fn save_ui(store: State<Mutex<Store>>, ui: Value) -> Result<(), String> {
    let mut store = store.lock().unwrap();
    store.settings.ui = ui;
    store.save()
}

#[tauri::command]
fn snippet(store: State<Mutex<Store>>) -> String {
    hooks_snippet(&store.lock().unwrap().settings.token)
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

/// Resizes the widget, lets only the open office take the keyboard, and keeps all of it on the screen it is on.
#[tauri::command]
fn resize(window: WebviewWindow, width: f64, height: f64, resizable: bool) -> tauri::Result<()> {
    let size = if resizable {
        shape::fit(width, height)
    } else {
        LogicalSize::new(width, height)
    };
    window.set_resizable(true)?;
    shape::lock(&window, resizable)?;
    window.set_size(size)?;
    window.set_resizable(resizable)?;
    window.set_focusable(resizable)?;
    if resizable {
        window.set_focus()?;
    }
    let (Some(monitor), Ok(at)) = (window.current_monitor()?, window.outer_position()) else {
        return Ok(());
    };
    let size = size.to_physical::<i32>(monitor.scale_factor());
    let (origin, area) = (monitor.position(), monitor.size());
    let x =
        at.x.min(origin.x + area.width as i32 - size.width)
            .max(origin.x);
    let y =
        at.y.min(origin.y + area.height as i32 - size.height)
            .max(origin.y);
    if (x, y) != (at.x, at.y) {
        window.set_position(PhysicalPosition::new(x, y))?;
    }
    Ok(())
}

/// The tray icon, or opening the app again, brings it back.
#[tauri::command]
fn hide(window: WebviewWindow) -> tauri::Result<()> {
    window.hide()
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
    }
}

/// Test data for the reducer, without titles or task descriptions. On only when AGENT_OFFICE_RECORD names a file.
fn recorder() -> impl FnMut(&Signal) {
    let mut file = std::env::var_os("AGENT_OFFICE_RECORD").and_then(|path| {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .ok()
    });
    move |signal| {
        let Some(file) = file.as_mut() else { return };
        let mut signal = signal.clone();
        match &mut signal {
            Signal::Hook(hook) => {
                hook.title = None;
                hook.file = None;
                hook.target = None;
                hook.message = None;
                hook.result = None;
                hook.todos = None;
                if let Some(plan) = hook.plan.as_mut() {
                    plan.items = None;
                }
                if let Some(task) = hook.task.as_mut() {
                    task.text = None;
                }
                if let Some(spawn) = hook.spawn.as_mut() {
                    spawn.description = None;
                    spawn.name = None;
                }
            }
            Signal::Meta(meta) => meta.description = None,
            Signal::Roster(roster) => roster.sessions.iter_mut().for_each(|s| s.name = None),
        }
        if let Ok(line) = serde_json::to_string(&signal) {
            let _ = writeln!(file, "{line}");
        }
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("switch", "Switch between strip and office")?,
            &item("visible", "Show or hide")?,
            &item("private", "Private names on or off")?,
            &item("setup", "Set up hooks")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "Quit Agent Office")?,
        ],
    )?;
    let mut builder = TrayIconBuilder::new().menu(&menu).tooltip("Agent Office");
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => app.exit(0),
            "close" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "visible" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = if window.is_visible().unwrap_or(true) {
                        window.hide()
                    } else {
                        window.show()
                    };
                }
            }
            id => {
                show(app);
                let _ = app.emit("menu", id);
            }
        })
        .build(app)?;
    Ok(())
}

/// The standard menu closes windows in a way that does nothing for one without a title bar.
#[cfg(target_os = "macos")]
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use tauri::menu::Submenu;
    let main = Submenu::with_items(
        app,
        "Agent Office",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[&MenuItem::with_id(app, "close", "Close Window", true, Some("Cmd+W"))?],
    )?;
    Menu::with_items(app, &[&main, &window])
}

pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu);
    builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::POSITION).build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        let hidden = app
                            .get_webview_window("main")
                            .is_some_and(|window| !window.is_visible().unwrap_or(true));
                        if hidden {
                            show(app);
                        } else {
                            let _ = app.emit("menu", "switch");
                        }
                    }
                })
                .build(),
        )
        // Cmd+W and Alt+F4 would destroy the only window and the state in it.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .manage(Early(Mutex::new(Some(Vec::new()))))
        .invoke_handler(tauri::generate_handler![ready, load_ui, save_ui, snippet, notify, resize, hide])
        .setup(|app| {
            let store = Store::open(&app.path().app_config_dir()?)?;
            let token = store.settings.token.clone();
            app.manage(Mutex::new(store));
            tray(app.handle())?;
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                shape::watch(&window)?;
            }
            // Another app may own the shortcut. The widget works without it.
            if let Err(error) = app.global_shortcut().register(SWITCH_SHORTCUT) {
                eprintln!("shortcut {SWITCH_SHORTCUT} is taken: {error}");
            }

            let (signals, inbox) = channel();
            let alert = Arc::new(AtomicBool::new(false));
            if let Err(error) = server::start(token, signals.clone()) {
                eprintln!("cannot listen on port {}: {error}", server::PORT);
                let _ = app.notification().builder().title("Agent Office cannot hear Claude Code").body(format!("Port {} is in use by another app.", server::PORT)).show();
            }
            roster::start(alert.clone(), signals);

            let handle = app.handle().clone();
            thread::spawn(move || {
                let mut record = recorder();
                for signal in inbox {
                    record(&signal);
                    if matches!(&signal, Signal::Hook(h) if h.event == "PermissionRequest" || h.event == "Notification") {
                        alert.store(true, Ordering::Relaxed);
                    }
                    let early = handle.state::<Early>();
                    let mut early = early.0.lock().unwrap();
                    match early.as_mut() {
                        Some(waiting) => waiting.push(signal),
                        None => {
                            let _ = handle.emit("signal", &signal);
                        }
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Agent Office could not start")
        .run(|_app, _event| {
            // macOS tells the running app when it is opened again, instead of starting a second one.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show(_app);
            }
        });
}
